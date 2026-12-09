use std::{
    collections::{BTreeMap, HashMap, HashSet},
    path::{Path, PathBuf},
    sync::Arc,
    time::{Duration, Instant},
};

#[cfg(target_os = "macos")]
mod macos;
#[cfg(target_os = "macos")]
pub(crate) use macos::macos_process_icons;

#[derive(Clone, Default, serde::Deserialize, serde::Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub(crate) struct InstalledApplication {
    pub name: String,
    pub path: String,
    pub icon_png: Option<String>,
    pub system: bool,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub background_service: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub install_root: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub service_roots: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bundle_id: Option<String>,
}

pub(crate) async fn installed_applications(include_icons: bool) -> anyhow::Result<Vec<InstalledApplication>> {
    #[cfg(target_os = "macos")]
    {
        static MACOS_CACHE: tokio::sync::Mutex<Option<(Instant, bool, Vec<InstalledApplication>)>> =
            tokio::sync::Mutex::const_new(None);
        let mut cache = MACOS_CACHE.lock().await;
        if let Some((time, cached_icons, apps)) = &*cache
            && time.elapsed() < Duration::from_secs(300)
            && (*cached_icons || !include_icons)
        {
            return Ok(apps.clone());
        }
        let apps = tokio::task::spawn_blocking(move || macos::installed_applications(include_icons)).await?;
        *cache = Some((Instant::now(), include_icons, apps.clone()));
        Ok(apps)
    }
    #[cfg(windows)]
    {
        let script = concat!(
            include_str!("../cmd/application-icon.ps1"),
            "\n",
            include_str!("../cmd/installed-applications.ps1")
        );
        if include_icons {
            run_application_script(script, &[]).await
        } else {
            let script = format!("$skipApplicationIcons = $true; {script}");
            run_application_script(&script, &[]).await
        }
    }
    #[cfg(not(any(windows, target_os = "macos")))]
    {
        let _ = include_icons;
        Ok(Vec::new())
    }
}

#[cfg(windows)]
pub(crate) async fn run_application_script<T: serde::de::DeserializeOwned>(
    code: &str,
    input: &[u8],
) -> anyhow::Result<T> {
    use anyhow::{Context as _, ensure};
    use std::{ffi::OsString, os::windows::ffi::OsStringExt as _, path::PathBuf, process::Stdio, time::Duration};
    use tokio::io::AsyncWriteExt as _;
    use windows_sys::Win32::System::{SystemInformation::GetSystemDirectoryW, Threading::CREATE_NO_WINDOW};

    let mut system_path = [0_u16; 260];
    // The API writes no more than the supplied buffer length, including its terminator.
    let len = unsafe { GetSystemDirectoryW(system_path.as_mut_ptr(), system_path.len() as u32) } as usize;
    ensure!(
        len != 0 && len < system_path.len(),
        "Windows system directory is unavailable"
    );
    let powershell =
        PathBuf::from(OsString::from_wide(&system_path[..len])).join(r"WindowsPowerShell\v1.0\powershell.exe");
    let mut command = tokio::process::Command::new(powershell);
    command
        .creation_flags(CREATE_NO_WINDOW)
        .kill_on_drop(true)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .args(["-NoLogo", "-NoProfile", "-NonInteractive", "-Sta", "-Command"])
        .arg(code);
    let output = tokio::time::timeout(Duration::from_secs(12), async {
        let mut child = command.spawn()?;
        let mut stdin = child.stdin.take().context("Opening Windows application reader input")?;
        stdin.write_all(input).await?;
        drop(stdin);
        Ok::<_, anyhow::Error>(child.wait_with_output().await?)
    })
    .await
    .context("Reading Windows application information timed out")??;
    ensure!(
        output.status.success(),
        "Windows could not read application information"
    );
    serde_json::from_slice(&output.stdout).context("Windows returned invalid application information")
}

#[derive(Default, serde::Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub(crate) struct RunningApplications {
    pub windows_directory: String,
    pub entries: Vec<RunningApplication>,
    pub members: BTreeMap<String, String>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub applications: Vec<InstalledApplication>,
    #[serde(skip_serializing_if = "BTreeMap::is_empty")]
    pub path_aliases: BTreeMap<String, String>,
}

#[derive(serde::Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub(crate) struct RunningApplication {
    pub name: String,
    pub path: Option<String>,
    pub background: bool,
    pub started_at: Option<u64>,
    pub pid: u32,
    pub parent_pid: u32,
}

pub(crate) async fn running_applications() -> anyhow::Result<RunningApplications> {
    #[cfg(windows)]
    {
        Ok(tokio::task::spawn_blocking(windows_running_applications).await??)
    }
    #[cfg(target_os = "macos")]
    {
        Ok(tokio::task::spawn_blocking(macos::running_applications).await?)
    }
    #[cfg(not(any(windows, target_os = "macos")))]
    {
        Ok(RunningApplications::default())
    }
}

#[cfg(windows)]
fn windows_running_applications() -> std::io::Result<RunningApplications> {
    use std::os::windows::io::{AsRawHandle as _, FromRawHandle as _, OwnedHandle};
    use windows_sys::Win32::{
        Foundation::{ERROR_NO_MORE_FILES, FILETIME, INVALID_HANDLE_VALUE},
        System::{
            Diagnostics::ToolHelp::{
                CreateToolhelp32Snapshot, PROCESSENTRY32W, Process32FirstW, Process32NextW, TH32CS_SNAPPROCESS,
            },
            RemoteDesktop::ProcessIdToSessionId,
            SystemInformation::GetWindowsDirectoryW,
            Threading::{GetProcessTimes, OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION, QueryFullProcessImageNameW},
        },
    };

    let mut path = vec![0u16; 32_768];
    // These APIs write at most the supplied buffer length.
    let len = unsafe { GetWindowsDirectoryW(path.as_mut_ptr(), path.len() as u32) } as usize;
    let windows_directory = if len > 0 && len < path.len() {
        String::from_utf16_lossy(&path[..len])
    } else {
        String::new()
    };
    // A successful snapshot and OpenProcess return handles owned by the caller.
    let snapshot = unsafe { CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) };
    if snapshot == INVALID_HANDLE_VALUE {
        return Err(std::io::Error::last_os_error());
    }
    let snapshot = unsafe { OwnedHandle::from_raw_handle(snapshot) };
    let mut entry = PROCESSENTRY32W {
        dwSize: size_of::<PROCESSENTRY32W>() as u32,
        ..Default::default()
    };
    if unsafe { Process32FirstW(snapshot.as_raw_handle(), &mut entry) } == 0 {
        return Err(std::io::Error::last_os_error());
    }

    let mut entries = Vec::new();
    loop {
        let end = entry
            .szExeFile
            .iter()
            .position(|&unit| unit == 0)
            .unwrap_or(entry.szExeFile.len());
        let name = String::from_utf16_lossy(&entry.szExeFile[..end]);
        if name
            .rsplit_once('.')
            .is_some_and(|(_, ext)| ext.eq_ignore_ascii_case("exe"))
        {
            let pid = entry.th32ProcessID;
            let mut session = 0;
            let background = unsafe { ProcessIdToSessionId(pid, &mut session) } != 0 && session == 0;
            let handle = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid) };
            let (path, started_at) = if handle.is_null() {
                (None, None)
            } else {
                let handle = unsafe { OwnedHandle::from_raw_handle(handle) };
                let mut len = path.len() as u32;
                let image_path =
                    (unsafe { QueryFullProcessImageNameW(handle.as_raw_handle(), 0, path.as_mut_ptr(), &mut len) }
                        != 0)
                        .then(|| String::from_utf16_lossy(&path[..len as usize]));
                let [mut creation, mut exit, mut kernel, mut user] = [FILETIME::default(); 4];
                let started_at = if unsafe {
                    GetProcessTimes(handle.as_raw_handle(), &mut creation, &mut exit, &mut kernel, &mut user)
                } != 0
                {
                    let ticks = (u64::from(creation.dwHighDateTime) << 32) | u64::from(creation.dwLowDateTime);
                    ticks.checked_sub(116_444_736_000_000_000).map(|ticks| ticks / 10_000)
                } else {
                    None
                };
                (image_path, started_at)
            };
            entries.push(RunningApplication {
                name,
                path,
                background,
                started_at,
                pid,
                parent_pid: entry.th32ParentProcessID,
            });
        }
        if unsafe { Process32NextW(snapshot.as_raw_handle(), &mut entry) } == 0 {
            let error = std::io::Error::last_os_error();
            if error.raw_os_error() != Some(ERROR_NO_MORE_FILES as i32) {
                return Err(error);
            }
            break;
        }
    }
    Ok(RunningApplications {
        windows_directory,
        entries,
        members: BTreeMap::new(),
        applications: Vec::new(),
        path_aliases: BTreeMap::new(),
    })
}

pub(crate) type ApplicationLinks = BTreeMap<String, Option<String>>;

pub(crate) fn macos_application_bundle(path: &str) -> Option<&str> {
    if !path.starts_with('/') {
        return None;
    }
    Path::new(path)
        .ancestors()
        .filter(|ancestor| ancestor.extension().is_some_and(|ext| ext.eq_ignore_ascii_case("app")))
        .filter_map(Path::to_str)
        .filter(|bundle| {
            path.strip_prefix(bundle)
                .is_some_and(|rest| rest.is_empty() || rest.starts_with("/Contents/"))
        })
        .last()
}

pub(crate) fn path_key(path: &str) -> String {
    if path.starts_with('/') {
        return path.to_owned();
    }
    let path = path.replace('/', "\\");
    path.strip_prefix(r"\\?\").unwrap_or(&path).to_lowercase()
}

pub(crate) fn application_key(path: &str) -> String {
    let path = path_key(path);
    if crate::config::network_routes::is_chatgpt_process(&path) {
        "openai.codex_2p2nqsd0c76g0".into()
    } else {
        path
    }
}

pub(crate) fn replace_directory(path: &str, aliases: &BTreeMap<String, String>) -> String {
    let path = path_key(path);
    aliases
        .iter()
        .filter_map(|(source, target)| path.strip_prefix(source).map(|suffix| (source.len(), target, suffix)))
        .max_by_key(|(length, _, _)| *length)
        .map_or_else(|| path.clone(), |(_, target, suffix)| target.to_owned() + suffix)
}

struct ApplicationRoot {
    key: String,
    path: String,
    directory: String,
    scan: bool,
    unique: bool,
    authoritative: bool,
    read_directory: Option<PathBuf>,
}

pub(crate) struct ApplicationCatalog {
    pub desktop_paths: Vec<String>,
    #[cfg(windows)]
    pub applications: Vec<InstalledApplication>,
    pub path_aliases: BTreeMap<String, String>,
    installed: Vec<String>,
    roots: Vec<ApplicationRoot>,
    offline: BTreeMap<String, String>,
}

fn file_name(path: &str) -> &str {
    path.rsplit('\\').next().unwrap_or(path)
}

fn product_name(name: &str) -> String {
    name.chars()
        .filter(|c| c.is_alphanumeric())
        .flat_map(char::to_lowercase)
        .collect()
}

fn directory<'a>(path: &'a str, app: &InstalledApplication) -> Option<&'a str> {
    let (mut directory, binary) = path.rsplit_once('\\')?;
    if !app.background_service {
        let stem = product_name(binary.trim_end_matches(".exe"));
        let name = product_name(&app.name);
        let mut candidate = directory;
        for _ in 0..3 {
            let folder = product_name(file_name(candidate));
            if folder.len() >= 4 && (folder == stem || folder == name) {
                directory = candidate;
                break;
            }
            let Some((parent, _)) = candidate.rsplit_once('\\') else {
                break;
            };
            candidate = parent;
        }
    }
    valid_directory(directory).then(|| &path[..directory.len() + 1])
}

fn valid_directory(directory: &str) -> bool {
    let folder = file_name(directory);
    !(directory.len() <= 3
        || directory.as_bytes().get(1) != Some(&b':')
        || directory.contains("\\common files\\")
        || matches!(
            folder,
            "windows"
                | "system32"
                | "syswow64"
                | "program files"
                | "program files (x86)"
                | "programdata"
                | "users"
                | "appdata"
                | "local"
                | "roaming"
                | "programs"
                | "desktop"
                | "download"
                | "downloads"
                | "temp"
                | "tools"
                | "apps"
                | "software"
                | "common files"
        ))
}

fn executable(path: &str) -> bool {
    let name = file_name(path);
    name.ends_with(".exe")
        && !name.starts_with("unins")
        && name != "bcuninstaller.exe"
        && name != "setup.exe"
        && name != "installer.exe"
}

fn owned_path(root: &ApplicationRoot, path: &str) -> bool {
    if path.starts_with(&root.directory) {
        return true;
    }
    if root.key == "openai.codex_2p2nqsd0c76g0" {
        return path
            .split('\\')
            .any(|part| part.starts_with("openai.codexprimaryruntime.") && part.ends_with("_3k8sg7r9htsxt"))
            && path.contains("\\windowsapps\\");
    }
    let folder = file_name(root.directory.trim_end_matches('\\'));
    let Some((_, data)) = path.split_once("\\appdata\\") else {
        return false;
    };
    let Some((kind, rest)) = data.split_once('\\') else {
        return false;
    };
    if !matches!(kind, "roaming" | "local" | "locallow") {
        return false;
    }
    let Some((data_folder, subpath)) = rest.split_once('\\') else {
        return false;
    };
    data_folder == folder
        || (folder == "feishu" && data_folder == "larkshell" && subpath.starts_with("sandbox_runtime\\bases\\"))
}

impl ApplicationCatalog {
    fn new(apps: Vec<InstalledApplication>) -> Self {
        let installed = apps
            .iter()
            .filter(|app| !app.system)
            .map(|app| app.path.clone())
            .collect();
        let desktop_paths = apps
            .iter()
            .filter(|app| !app.system && !app.background_service)
            .map(|app| app.path.clone())
            .collect();
        let mut roots = Vec::new();
        let mut path_aliases = BTreeMap::new();
        let mut directories = HashMap::<String, HashSet<String>>::new();
        let mut seen = HashSet::new();
        for app in apps.iter().filter(|app| !app.system) {
            let path = path_key(&app.path);
            if !seen.insert(path.clone()) {
                continue;
            }
            let key = application_key(&path);
            let registered = app.install_root.as_ref().filter(|root| {
                let root = path_key(root);
                let root = root.trim_end_matches('\\');
                valid_directory(root) && path.starts_with(&(root.to_owned() + "\\"))
            });
            let inferred = directory(&path, app).and_then(|root| {
                Path::new(&app.path).ancestors().skip(1).find_map(|parent| {
                    parent
                        .to_str()
                        .filter(|parent| path_key(parent) == root.trim_end_matches('\\'))
                })
            });
            let primary = match (registered, inferred) {
                (Some(registered), Some(inferred))
                    if path_key(registered).starts_with(&(path_key(inferred) + "\\")) =>
                {
                    Some(inferred)
                }
                (Some(registered), _) => Some(registered.as_str()),
                (None, inferred) => inferred,
            };
            let locations = primary
                .into_iter()
                .map(|dir| (dir, registered.is_some() || app.background_service))
                .chain(app.service_roots.iter().map(|dir| (dir.as_str(), true)));
            for (root, authoritative) in locations {
                let logical = path_key(root).trim_end_matches('\\').to_owned();
                if !valid_directory(&logical) {
                    continue;
                }
                let folder = product_name(file_name(&logical));
                let stem = file_name(&path).trim_end_matches(".exe");
                let scan = authoritative
                    || (folder.len() >= 4 && (folder == product_name(stem) || folder == product_name(&app.name)))
                    || key == "openai.codex_2p2nqsd0c76g0";
                let actual = std::fs::canonicalize(root)
                    .ok()
                    .and_then(|resolved| {
                        let root = resolved.to_str()?;
                        let physical = root.strip_prefix(r"\\?\").unwrap_or(root);
                        valid_directory(&path_key(physical)).then(|| physical.to_owned())
                    })
                    .unwrap_or_else(|| root.to_owned());
                let physical = path_key(&actual).trim_end_matches('\\').to_owned();
                if physical != logical {
                    path_aliases.insert(physical.clone() + "\\", logical.clone() + "\\");
                }
                for directory in [Some(&logical), (physical != logical).then_some(&physical)]
                    .into_iter()
                    .flatten()
                {
                    let directory = directory.to_owned() + "\\";
                    directories.entry(directory.clone()).or_default().insert(key.clone());
                    roots.push(ApplicationRoot {
                        key: key.clone(),
                        path: path.clone(),
                        scan,
                        unique: true,
                        authoritative,
                        read_directory: (scan && directory.trim_end_matches('\\') == physical)
                            .then(|| PathBuf::from(&actual)),
                        directory,
                    });
                }
            }
        }
        for root in &mut roots {
            root.unique = directories.get(&root.directory).is_some_and(|owners| owners.len() == 1);
        }
        path_aliases.retain(|source, target| {
            [source, target]
                .into_iter()
                .all(|prefix| directories.get(prefix).is_some_and(|owners| owners.len() == 1))
        });
        let mut catalog = Self {
            desktop_paths,
            #[cfg(windows)]
            applications: apps,
            path_aliases,
            installed,
            roots,
            offline: BTreeMap::new(),
        };
        for root in &catalog.roots {
            if let Some(parent) = root.read_directory.as_ref().filter(|_| root.unique) {
                collect_executables(parent, &mut catalog.offline, &root.key, &catalog.roots);
            }
        }
        if let Some(root) = catalog
            .roots
            .iter()
            .find(|root| root.unique && file_name(root.directory.trim_end_matches('\\')) == "feishu")
            && let Some(data) = std::env::var_os("APPDATA")
        {
            let path = PathBuf::from(data).join(r"LarkShell\sandbox_runtime\bases");
            collect_executables(&path, &mut catalog.offline, &root.key, &catalog.roots);
        }
        catalog
    }

    pub(crate) fn members(&self, snapshot: &RunningApplications) -> BTreeMap<String, String> {
        let identity = |path: &str| application_key(&replace_directory(path, &self.path_aliases));
        let installed: HashSet<_> = self.installed.iter().map(|path| identity(path)).collect();
        let mut owners: HashMap<_, _> = self
            .offline
            .iter()
            .map(|(path, owner)| (identity(path), (path.clone(), Some(owner.as_str()))))
            .collect();
        let pids: HashMap<_, _> = snapshot.entries.iter().map(|entry| (entry.pid, entry)).collect();
        let system = path_key(&snapshot.windows_directory) + "\\";
        let known_roots = |path: &str| {
            self.roots
                .iter()
                .filter(|root| path.starts_with(&root.directory))
                .max_by_key(|root| root.directory.len())
        };
        for entry in &snapshot.entries {
            let Some(original) = &entry.path else { continue };
            let path = path_key(original);
            let key = identity(&path);
            if installed.contains(&key) || path.starts_with(&system) || !executable(&path) {
                continue;
            }
            let private = known_roots(&path);
            let mut current = entry;
            let mut ancestry = None;
            let mut visited = HashSet::new();
            while visited.insert(current.pid) {
                let Some(parent) = pids.get(&current.parent_pid) else {
                    break;
                };
                if !matches!((parent.started_at, current.started_at), (Some(parent), Some(child)) if parent <= child) {
                    break;
                }
                if let Some(parent_path) = &parent.path {
                    let parent_path = path_key(parent_path);
                    let parent_key = identity(&parent_path);
                    if installed.contains(&parent_key) || known_roots(&parent_path).is_some() {
                        ancestry = Some(
                            self.roots
                                .iter()
                                .find(|root| root.key == parent_key)
                                .or_else(|| known_roots(&parent_path)),
                        );
                        break;
                    }
                }
                current = parent;
            }
            let owner = if let Some(root) = private.filter(|root| root.unique && root.authoritative) {
                Some(root.key.as_str())
            } else {
                match ancestry {
                    Some(root) => root
                        .filter(|root| {
                            root.unique && private.is_none_or(|other| other.key == root.key) && owned_path(root, &path)
                        })
                        .map(|root| root.key.as_str()),
                    None => {
                        let Some(root) = private
                            .filter(|root| root.unique && (root.scan || file_name(&path) == file_name(&root.path)))
                        else {
                            continue;
                        };
                        Some(root.key.as_str())
                    }
                }
            };
            let previous = owners.entry(key).or_insert_with(|| (original.clone(), owner));
            if previous.1 != owner {
                previous.1 = None;
            }
        }
        owners
            .into_values()
            .filter_map(|(path, owner)| {
                let owner = owner?;
                (!installed.contains(&identity(&path)) && !path_key(&path).starts_with(&system))
                    .then(|| (path, owner.to_owned()))
            })
            .collect()
    }
}

fn collect_executables(dir: &Path, members: &mut BTreeMap<String, String>, owner: &str, roots: &[ApplicationRoot]) {
    let mut pending = vec![dir.to_path_buf()];
    while let Some(directory) = pending.pop() {
        let Ok(entries) = std::fs::read_dir(directory) else {
            continue;
        };
        for entry in entries.flatten() {
            let Ok(metadata) = entry.metadata() else { continue };
            #[cfg(windows)]
            {
                use std::os::windows::fs::MetadataExt;
                if metadata.file_attributes() & 0x400 != 0 {
                    continue;
                }
            }
            if metadata.is_symlink() {
                continue;
            }
            let source = entry.path();
            let Some(source) = source.to_str() else { continue };
            let path = path_key(source);
            if roots
                .iter()
                .filter(|root| path == root.directory.trim_end_matches('\\') || path.starts_with(&root.directory))
                .max_by_key(|root| root.directory.len())
                .is_some_and(|root| root.key != owner)
            {
                continue;
            }
            if metadata.is_dir()
                && !matches!(
                    file_name(&path),
                    "cache" | "download" | "downloads" | "log" | "logs" | "setup" | "temp" | "node_modules"
                )
            {
                pending.push(entry.path());
            } else if metadata.is_file() && executable(&path) {
                members.insert(source.to_owned(), owner.to_owned());
            }
        }
    }
}

pub(crate) async fn application_catalog() -> anyhow::Result<Arc<ApplicationCatalog>> {
    static CACHE: tokio::sync::Mutex<Option<(Instant, Arc<ApplicationCatalog>)>> = tokio::sync::Mutex::const_new(None);
    let mut cache = CACHE.lock().await;
    if let Some((time, catalog)) = &*cache
        && time.elapsed() < Duration::from_secs(30)
    {
        return Ok(Arc::clone(catalog));
    }
    let apps = match installed_applications(false).await {
        Ok(apps) => apps,
        Err(error) => return cache.as_ref().map(|(_, catalog)| Arc::clone(catalog)).ok_or(error),
    };
    let catalog = Arc::new(tokio::task::spawn_blocking(move || ApplicationCatalog::new(apps)).await?);
    *cache = Some((Instant::now(), Arc::clone(&catalog)));
    Ok(catalog)
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;

    #[test]
    fn desktop_and_service_products_group_their_own_helpers() {
        let main = r"C:\TestApps\Example Vendor\Example App\CEF\Example App.exe";
        let overlay = r"C:\TestApps\Example Vendor\Example App\Overlay\helper.exe";
        let sdk = r"C:\TestApps\Example Vendor\MetricsSDK\metrics_service.exe";
        let collector = r"C:\TestApps\Example Vendor\MetricsSDK\Collector\collector.exe";
        let shared = r"C:\TestApps\Example Vendor\Shared\container.exe";
        let app = |name: &str, path: &str, background_service| InstalledApplication {
            name: name.into(),
            path: path.into(),
            background_service,
            ..Default::default()
        };
        let catalog = ApplicationCatalog::new(vec![app("Example App", main, false), app("Metrics SDK", sdk, true)]);
        let process = |path: &str, pid: u32, parent_pid| RunningApplication {
            name: file_name(path).into(),
            path: Some(path.into()),
            background: false,
            started_at: Some(pid.into()),
            pid,
            parent_pid,
        };
        let members = catalog.members(&RunningApplications {
            entries: vec![
                process(shared, 1_u32, 0),
                process(overlay, 2, 1),
                process(sdk, 3, 0),
                process(collector, 4, 3),
            ],
            ..Default::default()
        });
        assert_eq!(members.get(overlay), Some(&application_key(main)));
        assert_eq!(members.get(collector), Some(&application_key(sdk)));
        assert!(!members.contains_key(shared));
        assert_eq!(catalog.desktop_paths, vec![main]);
    }

    #[test]
    fn registered_directories_cover_service_and_package_paths_across_launchers() {
        let desktop = r"C:\Apps\Viewer\Viewer.exe";
        let service = r"C:\ProgramData\viewer-service\bin\viewer-service.exe";
        let child = r"C:\ProgramData\viewer-service\cores\viewer-core.exe";
        let package = r"C:\WindowsApps\Example.Store_1_x64__example";
        let package_entry = format!(r"{package}\Host\example.exe");
        let package_helper = format!(r"{package}\Plugins\host.exe");
        let catalog = ApplicationCatalog::new(vec![
            InstalledApplication {
                path: desktop.into(),
                name: "Viewer".into(),
                service_roots: vec![r"C:\ProgramData\viewer-service".into()],
                ..Default::default()
            },
            InstalledApplication {
                path: package_entry.clone(),
                name: "Example".into(),
                install_root: Some(package.into()),
                ..Default::default()
            },
        ]);
        let process = |path: &str, pid: u32, parent_pid| RunningApplication {
            path: Some(path.into()),
            pid,
            parent_pid,
            started_at: Some(pid.into()),
            name: file_name(path).into(),
            background: false,
        };
        let members = catalog.members(&RunningApplications {
            entries: vec![
                process(desktop, 1, 0),
                process(service, 2, 0),
                process(child, 3, 2),
                process(&package_helper, 4, 1),
            ],
            ..Default::default()
        });
        assert_eq!(members.get(service), Some(&application_key(desktop)));
        assert_eq!(members.get(child), Some(&application_key(desktop)));
        assert_eq!(members.get(&package_helper), Some(&application_key(&package_entry)));
    }

    #[test]
    fn catalog_finds_stopped_programs_and_services_without_a_launcher_process() -> anyhow::Result<()> {
        let base = std::env::temp_dir().join(format!("super-clash-app-test-{}", nanoid::nanoid!()));
        let root = base.join("GameViewer");
        let main = root.join("GameViewer.exe");
        let service = root.join("GameViewerService.exe");
        let server = root.join(r"bin\GameViewerServer.exe");
        let offline = root.join(r"bin\GameViewerHealthd.exe");
        std::fs::create_dir_all(root.join("bin"))?;
        for file in [&main, &service, &server, &offline, &root.join("Uninstall.exe")] {
            std::fs::write(file, [])?;
        }
        let path = |path: &Path| path.to_string_lossy().into_owned();
        let catalog = ApplicationCatalog::new(vec![InstalledApplication {
            name: "UU Remote".into(),
            path: path(&main),
            ..Default::default()
        }]);
        let arrival = root.join(r"bin\NewHelper.exe");
        let mut snapshot = RunningApplications {
            windows_directory: r"C:\Windows".into(),
            ..Default::default()
        };
        let initial = catalog.members(&snapshot);
        snapshot.entries = [(&service, 1, 0), (&server, 2, 1), (&arrival, 3, 1)]
            .into_iter()
            .map(|(exe, pid, parent_pid)| RunningApplication {
                name: exe.file_name().unwrap().to_string_lossy().into_owned(),
                path: Some(path(exe)),
                background: pid == 1,
                started_at: Some(pid.into()),
                pid,
                parent_pid,
            })
            .collect();
        let current = catalog.members(&snapshot);
        std::fs::remove_dir_all(&base)?;

        let owner = application_key(&path(&main));
        assert_eq!(initial.len(), 3);
        let find = |members: &BTreeMap<String, String>, exe: &Path| {
            members
                .iter()
                .find(|(path, _)| replace_directory(path, &catalog.path_aliases) == path_key(&exe.to_string_lossy()))
                .map(|(_, app)| app.clone())
        };
        assert_eq!(find(&initial, &offline), Some(owner.clone()));
        assert_eq!(current.len(), 4);
        assert_eq!(find(&current, &server), Some(owner.clone()));
        assert_eq!(find(&current, &arrival), Some(owner));
        Ok(())
    }
}
