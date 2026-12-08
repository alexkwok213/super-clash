use super::{InstalledApplication, RunningApplication, RunningApplications, macos_application_bundle};
use objc2::rc::autoreleasepool;
use objc2_app_kit::{NSApplicationActivationPolicy, NSWorkspace};
use objc2_foundation::{NSBundle, NSFileManager, NSString};
use std::{collections::BTreeSet, fs, path::PathBuf};

pub(super) fn installed_applications() -> Vec<InstalledApplication> {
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
        bundles
            .into_iter()
            .filter_map(|path| {
                let path = path.to_str()?;
                let native_path = NSString::from_str(path);
                NSBundle::bundleWithPath(&native_path)?.executablePath()?;
                let name = files.displayNameAtPath(&native_path).to_string();
                Some(InstalledApplication {
                    name: name.strip_suffix(".app").unwrap_or(&name).to_owned(),
                    path: path.to_owned(),
                    system: path.starts_with("/System/"),
                    ..Default::default()
                })
            })
            .collect()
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
