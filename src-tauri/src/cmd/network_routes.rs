use crate::utils::application_inventory::InstalledApplication;
#[cfg(windows)]
use crate::utils::application_inventory::run_application_script;
use crate::{
    cmd::{CmdResult, CommandFailure},
    config::{
        Config, IVerge,
        network_routes::{
            APPLICATION_ROUTE_TEST_URL, APPLICATION_ROUTE_TIMEOUT, NetworkRule, NetworkSelector, NetworkTarget,
            RouteAdapter, is_rule_mode, list_route_adapters,
        },
    },
    feat,
};
use std::collections::BTreeMap;

type ProcessIcons = BTreeMap<String, Option<String>>;

#[derive(serde::Serialize, specta::Type)]
pub(crate) struct NetworkRoutesView {
    pub active: bool,
    pub system_proxy: bool,
    pub application_test_url: &'static str,
    pub application_timeout_ms: u16,
    pub rules: Vec<NetworkRule>,
    pub adapters: Vec<RouteAdapter>,
    pub smart_candidates: Vec<crate::config::smart_routes::SmartCandidate>,
}

#[derive(Default, serde::Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub(crate) struct RunningApplications {
    windows_directory: String,
    entries: Vec<RunningApplication>,
}

#[derive(serde::Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub(crate) struct RunningApplication {
    name: String,
    path: Option<String>,
    background: bool,
    started_at: Option<u64>,
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn list_running_applications() -> CmdResult<RunningApplications> {
    #[cfg(windows)]
    {
        tokio::task::spawn_blocking(windows_running_applications)
            .await
            .map_err(CommandFailure::plain)?
            .map_err(CommandFailure::plain)
    }
    #[cfg(not(windows))]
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
    })
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn list_installed_applications() -> CmdResult<Vec<InstalledApplication>> {
    crate::utils::application_inventory::installed_applications(true)
        .await
        .map_err(CommandFailure::plain)
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn read_process_icons(paths: Vec<String>) -> CmdResult<ProcessIcons> {
    #[cfg(windows)]
    {
        windows_process_icons(paths).await.map_err(CommandFailure::plain)
    }
    #[cfg(not(windows))]
    {
        let _ = paths;
        Ok(BTreeMap::new())
    }
}

#[cfg(windows)]
async fn windows_process_icons(paths: Vec<String>) -> anyhow::Result<ProcessIcons> {
    use std::{
        collections::BTreeSet,
        path::{Component, Path, Prefix},
    };
    use tokio::sync::Mutex;

    static CACHE: Mutex<ProcessIcons> = Mutex::const_new(BTreeMap::new());

    let paths: BTreeSet<_> = paths
        .into_iter()
        .filter(|value| {
            let path = Path::new(value);
            let local_drive = matches!(
                path.components().next(),
                Some(Component::Prefix(prefix)) if matches!(prefix.kind(), Prefix::Disk(_) | Prefix::VerbatimDisk(_))
            );
            local_drive
                && path.is_absolute()
                && path
                    .extension()
                    .is_some_and(|extension| extension.eq_ignore_ascii_case("exe"))
        })
        .collect();
    if paths.is_empty() {
        return Ok(ProcessIcons::new());
    }

    let mut cache = CACHE.lock().await;
    if cache.len() > 512 {
        cache.retain(|path, _| paths.contains(path));
    }
    let missing: Vec<_> = paths.iter().filter(|path| !cache.contains_key(*path)).collect();
    if !missing.is_empty() {
        let input = serde_json::to_vec(&missing)?;
        let icons: ProcessIcons = run_application_script(
            concat!(
                include_str!("application-icon.ps1"),
                "\n",
                include_str!("process-icons.ps1")
            ),
            &input,
        )
        .await?;
        cache.extend(icons);
    }
    let icons = paths
        .into_iter()
        .filter_map(|path| cache.get(&path).cloned().map(|icon| (path, icon)))
        .collect();
    drop(cache);
    Ok(icons)
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn get_network_routes() -> CmdResult<NetworkRoutesView> {
    let verge = Config::verge().await.data_arc();
    let rules = verge.network_rules.to_owned().unwrap_or_default();
    let active = is_rule_mode(&Config::clash().await.data_arc().0);
    let runtime = Config::runtime().await.data_arc();
    let smart_candidates = runtime
        .config
        .as_ref()
        .map(crate::config::smart_routes::candidates)
        .unwrap_or_default();
    Ok(NetworkRoutesView {
        smart_candidates,
        active,
        system_proxy: verge.enable_system_proxy.unwrap_or_default(),
        application_test_url: APPLICATION_ROUTE_TEST_URL,
        application_timeout_ms: APPLICATION_ROUTE_TIMEOUT,
        rules,
        adapters: list_route_adapters().map_err(CommandFailure::plain)?,
    })
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn save_network_rule(
    selector: NetworkSelector,
    target: Option<NetworkTarget>,
    fallbacks: Option<Vec<NetworkTarget>>,
) -> CmdResult<Vec<NetworkRule>> {
    feat::network_routes::set_network_rule(selector, target, fallbacks)
        .await
        .map_err(CommandFailure::plain)
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn save_application_strategy(paths: Vec<String>, direct: bool) -> CmdResult<Vec<NetworkRule>> {
    let selectors = paths.into_iter().map(NetworkSelector::Application).collect();
    let target = if direct {
        NetworkTarget::Direct
    } else {
        NetworkTarget::Subscription
    };
    feat::network_routes::set_network_rules(selectors, Some(target), None)
        .await
        .map_err(CommandFailure::plain)
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn set_network_management(enabled: bool) -> CmdResult<()> {
    #[cfg(windows)]
    if enabled
        && crate::core::sysopt::Sysopt::global()
            .has_external_proxy()
            .await
            .map_err(CommandFailure::plain)?
    {
        return Err(CommandFailure::coded(
            "networkRouteProxyConflict",
            "Turn off the system proxy managed by the other client first.",
        ));
    }
    super::verge::patch_verge_config(IVerge {
        enable_system_proxy: Some(enabled),
        ..IVerge::default()
    })
    .await
}
