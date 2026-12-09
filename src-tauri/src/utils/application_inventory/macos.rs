use super::{InstalledApplication, RunningApplication, RunningApplications, macos_application_bundle};
use objc2::{AnyThread as _, rc::autoreleasepool};
use objc2_app_kit::{
    NSApplicationActivationPolicy, NSBitmapImageFileType, NSBitmapImageRep, NSCompositingOperation,
    NSDeviceRGBColorSpace, NSGraphicsContext, NSRectFillUsingOperation, NSWorkspace,
};
use objc2_foundation::{
    NSBundle, NSDataBase64EncodingOptions, NSDictionary, NSFileManager, NSPoint, NSRect, NSSize, NSString,
};
use std::{
    collections::{BTreeMap, BTreeSet},
    fs,
    path::{Path, PathBuf},
};

pub(super) fn installed_applications(include_icons: bool) -> Vec<InstalledApplication> {
    let mut directories: Vec<_> = [
        "/Applications",
        "/System/Applications",
        "/System/Library/CoreServices/Applications",
    ]
    .into_iter()
    .map(PathBuf::from)
    .chain(dirs::home_dir().map(|home| home.join("Applications")))
    .collect();
    let mut bundles = BTreeSet::new();
    while let Some(directory) = directories.pop() {
        let Ok(entries) = fs::read_dir(directory) else { continue };
        for entry in entries.flatten() {
            let path = entry.path();
            if path.extension().is_some_and(|ext| ext.eq_ignore_ascii_case("app")) {
                if let Ok(bundle) = path.canonicalize() {
                    bundles.insert(bundle);
                }
            } else if !entry.file_name().to_string_lossy().starts_with('.')
                && entry.file_type().is_ok_and(|kind| kind.is_dir())
            {
                directories.push(path);
            }
        }
    }
    autoreleasepool(|_| {
        let files = NSFileManager::defaultManager();
        let workspace = include_icons.then(NSWorkspace::sharedWorkspace);
        bundles
            .into_iter()
            .filter_map(|path| {
                let path = path.to_str()?;
                let native_path = NSString::from_str(path);
                let bundle = NSBundle::bundleWithPath(&native_path)?;
                bundle.executablePath()?;
                let bundle_id = bundle.bundleIdentifier().map(|id| id.to_string());
                let name = files.displayNameAtPath(&native_path).to_string();
                Some(InstalledApplication {
                    name: name.strip_suffix(".app").unwrap_or(&name).to_owned(),
                    path: path.to_owned(),
                    icon_png: workspace
                        .as_deref()
                        .and_then(|workspace| icon_png(workspace, &native_path)),
                    system: path.starts_with("/System/"),
                    bundle_id,
                    ..Default::default()
                })
            })
            .collect()
    })
}

pub(crate) async fn macos_process_icons(paths: Vec<String>) -> anyhow::Result<BTreeMap<String, Option<String>>> {
    static ICON_CACHE: tokio::sync::Mutex<BTreeMap<String, Option<String>>> =
        tokio::sync::Mutex::const_new(BTreeMap::new());

    let unique_paths: BTreeSet<String> = paths.into_iter().filter(|value| !value.is_empty()).collect();
    if unique_paths.is_empty() {
        return Ok(BTreeMap::new());
    }

    let missing: Vec<String> = {
        let mut cache = ICON_CACHE.lock().await;
        if cache.len() > 512 {
            cache.retain(|path, _| unique_paths.contains(path));
        }
        unique_paths
            .iter()
            .filter(|path| !cache.contains_key(*path))
            .cloned()
            .collect()
    };

    if !missing.is_empty() {
        let extracted: BTreeMap<String, Option<String>> = tokio::task::spawn_blocking(move || {
            autoreleasepool(|_| {
                let workspace = NSWorkspace::sharedWorkspace();
                missing
                    .into_iter()
                    .map(|path| {
                        let icon_path = macos_application_bundle(&path).unwrap_or(&path);
                        let file = Path::new(icon_path);
                        let icon = (file.is_absolute() && file.exists())
                            .then(|| icon_png(&workspace, &NSString::from_str(icon_path)))
                            .flatten();
                        (path, icon)
                    })
                    .collect()
            })
        })
        .await?;

        let mut cache = ICON_CACHE.lock().await;
        cache.extend(extracted);
    }

    let cache = ICON_CACHE.lock().await;
    Ok(unique_paths
        .into_iter()
        .filter_map(|path| cache.get(&path).cloned().map(|icon| (path, icon)))
        .collect())
}

fn icon_png(workspace: &NSWorkspace, path: &NSString) -> Option<String> {
    autoreleasepool(|_| {
        const SIZE: isize = 72;
        let icon = workspace.iconForFile(path);
        // Null planes let AppKit allocate and own the thumbnail's storage.
        let thumbnail = unsafe {
            NSBitmapImageRep::initWithBitmapDataPlanes_pixelsWide_pixelsHigh_bitsPerSample_samplesPerPixel_hasAlpha_isPlanar_colorSpaceName_bytesPerRow_bitsPerPixel(
                NSBitmapImageRep::alloc(), std::ptr::null_mut(), SIZE, SIZE, 8, 4, true, false, NSDeviceRGBColorSpace, 0, 0,
            )
        }?;
        let context = NSGraphicsContext::graphicsContextWithBitmapImageRep(&thumbnail)?;
        let previous = NSGraphicsContext::currentContext();
        let bounds = NSRect::new(NSPoint::ZERO, NSSize::new(SIZE as f64, SIZE as f64));
        NSGraphicsContext::setCurrentContext(Some(&context));
        NSRectFillUsingOperation(bounds, NSCompositingOperation::Clear);
        icon.drawInRect(bounds);
        NSGraphicsContext::setCurrentContext(previous.as_deref());

        // An empty property dictionary uses the default PNG encoder options.
        let png =
            unsafe { thumbnail.representationUsingType_properties(NSBitmapImageFileType::PNG, &NSDictionary::new()) }?;
        Some(
            png.base64EncodedStringWithOptions(NSDataBase64EncodingOptions::empty())
                .to_string(),
        )
    })
}

pub(super) fn running_applications() -> RunningApplications {
    autoreleasepool(|_| {
        let mut snapshot = RunningApplications::default();
        let mut bundles = BTreeSet::new();
        for app in NSWorkspace::sharedWorkspace().runningApplications().iter() {
            if app.isTerminated() {
                continue;
            }
            let Some(raw) = app.bundleURL().and_then(|url| url.path()) else {
                continue;
            };
            let raw = raw.to_string();
            let Some(bundle) = macos_application_bundle(&raw) else {
                continue;
            };
            if bundle != raw {
                continue;
            }
            let path = fs::canonicalize(bundle)
                .ok()
                .and_then(|path| path.into_os_string().into_string().ok())
                .unwrap_or(raw);
            let Some(name) = app.localizedName() else { continue };
            let name = name.to_string();
            if bundles.insert(path.clone()) {
                snapshot.applications.push(InstalledApplication {
                    name: name.clone(),
                    path: path.clone(),
                    system: path.starts_with("/System/"),
                    bundle_id: app.bundleIdentifier().map(|id| id.to_string()),
                    ..Default::default()
                });
            }
            snapshot.entries.push(RunningApplication {
                name,
                path: Some(path),
                background: app.activationPolicy() != NSApplicationActivationPolicy::Regular,
                started_at: app
                    .launchDate()
                    .map(|date| (date.timeIntervalSince1970() * 1_000.0) as u64),
                pid: u32::try_from(app.processIdentifier()).unwrap_or_default(),
                parent_pid: 0,
            });
        }
        snapshot
    })
}
