use crate::utils::application_inventory::{
    ApplicationLinks, InstalledApplication, RunningApplications, running_applications,
};
#[cfg(windows)]
use crate::utils::application_inventory::{application_catalog, run_application_script};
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

#[cfg(all(test, target_os = "macos"))]
mod tests {
    use super::*;
    use base64::{Engine as _, engine::general_purpose::STANDARD};

    #[tokio::test]
    async fn macos_applications_return_distinct_png_thumbnails() {
        const TERMINAL: &str = "/System/Applications/Utilities/Terminal.app";
        const TEXT_EDIT: &str = "/System/Applications/TextEdit.app";
        const MISSING: &str = "/System/Applications/Super Clash Missing Icon Fixture.app";

        let apps = list_installed_applications().await.unwrap();
        let terminal_app = apps
            .iter()
            .find(|app| app.path == TERMINAL)
            .expect("Terminal.app should be listed in installed applications");
        assert_eq!(terminal_app.bundle_id.as_deref(), Some("com.apple.Terminal"));

        let icons = read_process_icons(vec![TERMINAL.into(), TEXT_EDIT.into(), MISSING.into()])
            .await
            .unwrap();
        let terminal = icons[TERMINAL].as_deref().expect("Terminal is missing its app icon");
        let text_edit = icons[TEXT_EDIT].as_deref().expect("TextEdit is missing its app icon");
        assert_ne!(terminal, text_edit);
        assert!(icons.get(MISSING).is_none_or(Option::is_none));
        for icon in [terminal, text_edit] {
            let png = STANDARD.decode(icon).unwrap();
            assert!(png.starts_with(b"\x89PNG\r\n\x1a\n"));
            assert_eq!(&png[16..24], &[0, 0, 0, 72, 0, 0, 0, 72]);
        }
    }
}

#[derive(serde::Serialize, specta::Type)]
pub(crate) struct NetworkRoutesView {
    pub active: bool,
    pub system_proxy: bool,
    pub application_test_url: &'static str,
    pub application_timeout_ms: u16,
    pub rules: Vec<NetworkRule>,
    pub application_links: ApplicationLinks,
    pub adapters: Vec<RouteAdapter>,
    pub smart_candidates: Vec<crate::config::smart_routes::SmartCandidate>,
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn list_running_applications() -> CmdResult<RunningApplications> {
    let snapshot = running_applications().await.map_err(CommandFailure::plain)?;
    #[cfg(windows)]
    {
        let mut snapshot = snapshot;
        if let Ok(catalog) = application_catalog().await {
            snapshot.members = catalog.members(&snapshot);
            snapshot.applications = catalog.applications.clone();
            snapshot.path_aliases = catalog.path_aliases.clone();
        }
        Ok(snapshot)
    }
    #[cfg(not(windows))]
    Ok(snapshot)
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn list_installed_applications() -> CmdResult<Vec<InstalledApplication>> {
    #[cfg(target_os = "macos")]
    let include_icons = false;
    #[cfg(not(target_os = "macos"))]
    let include_icons = true;
    crate::utils::application_inventory::installed_applications(include_icons)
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
    #[cfg(target_os = "macos")]
    {
        crate::utils::application_inventory::macos_process_icons(paths)
            .await
            .map_err(CommandFailure::plain)
    }
    #[cfg(not(any(windows, target_os = "macos")))]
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
        application_links: verge.application_links.clone(),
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
pub(crate) async fn update_application_links(
    links: ApplicationLinks,
    reset: Option<String>,
) -> CmdResult<ApplicationLinks> {
    feat::network_routes::update_application_links(links, reset)
        .await
        .map_err(CommandFailure::plain)
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn save_application_strategy(
    paths: Vec<String>,
    target: NetworkTarget,
    fallbacks: Option<Vec<NetworkTarget>>,
) -> CmdResult<Vec<NetworkRule>> {
    let selectors = paths.into_iter().map(NetworkSelector::Application).collect();
    feat::network_routes::set_network_rules(selectors, Some(target), fallbacks)
        .await
        .map_err(CommandFailure::plain)
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn set_network_management(enabled: bool) -> CmdResult<()> {
    #[cfg(any(windows, target_os = "macos"))]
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
