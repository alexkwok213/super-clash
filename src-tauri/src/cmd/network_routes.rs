use crate::utils::application_inventory::{
    ApplicationLinks, InstalledApplication, RunningApplications, running_applications,
};
#[cfg(windows)]
use crate::utils::application_inventory::{application_catalog, run_application_script};
use crate::{
    cmd::{CmdResult, CommandFailure, proxy_aware_error},
    config::{
        AppRegionClass, Config, IVerge, RoutingDefaults,
        network_routes::{
            APPLICATION_ROUTE_TEST_URL, APPLICATION_ROUTE_TIMEOUT, NetworkRule, NetworkSelector, NetworkTarget,
            RouteAdapter, is_rule_mode, list_route_adapters,
        },
        routing_presets::{self, RoutingPresetsSnapshot},
        smart_routes::{self, CustomSmartGroup, ResolvedSmartRoute, SmartCandidate, SmartProbe, SmartRoute},
    },
    feat::{self, network_routes::NetworkRuleMutation},
};
use std::collections::BTreeMap;

// A connection transition can arrive from either desktop webview.
static NETWORK_MANAGEMENT: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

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
    pub smart_candidates: Vec<SmartCandidate>,
    pub custom_smart_groups: Vec<CustomSmartGroup>,
    pub custom_group_names: BTreeMap<String, String>,
    pub routing_defaults: RoutingDefaults,
    pub app_region_overrides: BTreeMap<String, AppRegionClass>,
    pub presets: RoutingPresetsSnapshot,
    pub resolved_smart_rules: BTreeMap<String, ResolvedSmartRoute>,
}

const fn smart_probe_key(probe: SmartProbe) -> &'static str {
    match probe {
        SmartProbe::Web => "web",
        SmartProbe::Chatgpt => "chatgpt",
        SmartProbe::Claude => "claude",
        SmartProbe::Gemini => "gemini",
        SmartProbe::Website => "website",
    }
}

fn smart_route_key(route: &SmartRoute) -> String {
    format!(
        "smart:{}:{}:{}",
        smart_probe_key(route.probe),
        route.region,
        route.allow_fallback
    )
}

fn collect_resolved_smart_rules(
    smart_candidates: &[SmartCandidate],
    rules: &[NetworkRule],
    defaults: &RoutingDefaults,
) -> BTreeMap<String, ResolvedSmartRoute> {
    let mut resolved = BTreeMap::new();
    let mut insert = |route: &SmartRoute| {
        let key = smart_route_key(route);
        resolved.entry(key).or_insert_with(|| {
            smart_routes::resolve_smart_route(smart_candidates, route, defaults.smart_region_fallback)
        });
    };

    for rule in rules {
        for target in rule.targets() {
            if let NetworkTarget::Smart(route) = target {
                insert(route);
            }
        }
    }

    for &region in smart_routes::QUICK_MAIN_REGIONS {
        insert(&SmartRoute {
            region: region.to_owned(),
            probe: SmartProbe::Web,
            allow_fallback: false,
        });
    }

    for region in [&defaults.default_smart_region, &defaults.default_ai_region] {
        for probe in [
            SmartProbe::Web,
            SmartProbe::Chatgpt,
            SmartProbe::Claude,
            SmartProbe::Gemini,
            SmartProbe::Website,
        ] {
            for allow_fallback in [true, false] {
                insert(&SmartRoute {
                    region: region.clone(),
                    probe,
                    allow_fallback,
                });
            }
        }
    }

    resolved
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
    let smart_candidates = if let Some(config) = &runtime.config {
        smart_routes::candidates(config)
    } else {
        Config::profiles()
            .await
            .data_arc()
            .current_mapping()
            .await
            .map(|config| smart_routes::candidates(&config))
            .unwrap_or_default()
    };
    let routing_defaults = verge.routing_defaults.clone().unwrap_or_default();
    let app_region_overrides = verge.app_region_overrides.clone();
    let presets = routing_presets::presets_snapshot();
    let resolved_smart_rules = collect_resolved_smart_rules(&smart_candidates, &rules, &routing_defaults);
    Ok(NetworkRoutesView {
        smart_candidates,
        custom_smart_groups: verge.custom_smart_groups.clone().unwrap_or_default(),
        custom_group_names: runtime.custom_group_names.clone().into_iter().collect(),
        active,
        system_proxy: verge.enable_system_proxy.unwrap_or_default(),
        application_test_url: APPLICATION_ROUTE_TEST_URL,
        application_timeout_ms: APPLICATION_ROUTE_TIMEOUT,
        rules,
        application_links: verge.application_links.clone(),
        adapters: list_route_adapters().map_err(CommandFailure::plain)?,
        routing_defaults,
        app_region_overrides,
        presets,
        resolved_smart_rules,
    })
}

#[tauri::command]
#[specta::specta]
pub(crate) fn start_node_probe(
    window: tauri::WebviewWindow,
    request: feat::node_probe::NodeProbeRequest,
    on_event: tauri::ipc::Channel<feat::node_probe::NodeProbeEvent>,
) -> CmdResult<u64> {
    feat::node_probe::start(window.label(), request, on_event).map_err(CommandFailure::plain)
}

#[tauri::command]
#[specta::specta]
pub(crate) fn cancel_node_probe(window: tauri::WebviewWindow, run_id: u64) -> CmdResult<()> {
    feat::node_probe::cancel_run(run_id, window.label());
    Ok(())
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn save_custom_smart_group(group: CustomSmartGroup) -> CmdResult<NetworkRoutesView> {
    feat::network_routes::save_custom_smart_group(group)
        .await
        .map_err(|error| proxy_aware_error(&error))?;
    get_network_routes().await
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn delete_custom_smart_group(id: String) -> CmdResult<NetworkRoutesView> {
    feat::network_routes::delete_custom_smart_group(id)
        .await
        .map_err(|error| proxy_aware_error(&error))?;
    get_network_routes().await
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
pub(crate) async fn save_network_rules_batch(mutations: Vec<NetworkRuleMutation>) -> CmdResult<Vec<NetworkRule>> {
    feat::network_routes::set_network_rules_batch(mutations)
        .await
        .map_err(|error| proxy_aware_error(&error))
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn sync_group_smart_selection(
    profile: String,
    group_name: String,
    proxy_name: String,
) -> CmdResult<()> {
    feat::network_routes::sync_group_smart_selection(profile, group_name, proxy_name)
        .await
        .map_err(|error| proxy_aware_error(&error))
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn set_app_region_override(
    path: String,
    region: Option<AppRegionClass>,
) -> CmdResult<BTreeMap<String, AppRegionClass>> {
    feat::network_routes::set_app_region_override(path, region)
        .await
        .map_err(|error| proxy_aware_error(&error))
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn reset_network_routing_overrides() -> CmdResult<()> {
    feat::network_routes::reset_network_routing_overrides()
        .await
        .map_err(|error| proxy_aware_error(&error))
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
pub(crate) async fn set_network_management(enabled: bool, tun_enabled: Option<bool>) -> CmdResult<()> {
    let _management = NETWORK_MANAGEMENT.lock().await;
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
    let set_system_proxy = || {
        super::verge::patch_verge_config(IVerge {
            enable_system_proxy: Some(enabled),
            ..IVerge::default()
        })
    };
    let Some(tun_enabled) = tun_enabled else {
        return set_system_proxy().await;
    };

    let current = Config::verge().await.data_arc();
    if enabled {
        set_system_proxy().await?;
    }
    let tun_result = if current.enable_tun_mode.unwrap_or_default() == tun_enabled {
        Ok(())
    } else if !tun_enabled
        && crate::core::runstate::RUN_STATE.state().mode == crate::core::manager::RunningMode::NotRunning
    {
        let _config_write = Config::lock_config_write().await;
        Config::disable_tun_and_persist().await.map_err(CommandFailure::plain)
    } else {
        super::verge::patch_verge_config(IVerge {
            enable_tun_mode: Some(tun_enabled),
            ..IVerge::default()
        })
        .await
    };
    if !enabled && (!tun_enabled || tun_result.is_ok()) && current.enable_system_proxy.unwrap_or_default() {
        let system_result = set_system_proxy().await;
        tun_result.and(system_result)
    } else {
        tun_result
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used, reason = "test fixtures and assertions fail by panicking")]
mod resolved_smart_rules_tests {
    use super::*;
    use serde_yaml_ng::Mapping;

    #[test]
    fn resolved_smart_rules_uses_canonical_keys_for_explicit_routes_and_legacy_selectors() {
        let runtime: Mapping = serde_yaml_ng::from_str("proxies:\n  - {name: '🇸🇬 SG1', type: http}\n").unwrap();
        let candidates = smart_routes::candidates(&runtime);
        let rules = vec![NetworkRule {
            selector: NetworkSelector::Website("example.com".into()),
            target: NetworkTarget::Smart(SmartRoute {
                region: "jp".into(),
                probe: SmartProbe::Website,
                allow_fallback: false,
            }),
            fallbacks: None,
        }];
        let defaults = RoutingDefaults::default();

        let resolved = collect_resolved_smart_rules(&candidates, &rules, &defaults);

        let legacy_chatgpt_route = &resolved["smart:chatgpt:us:true"];
        assert_eq!(
            legacy_chatgpt_route.effective.as_ref().map(|r| r.region.as_str()),
            Some("noHk")
        );
        assert_eq!(legacy_chatgpt_route.fallback_from.as_deref(), Some("us"));
        assert_eq!(legacy_chatgpt_route.candidate_count, 1);

        let user_rule = &resolved["smart:website:jp:false"];
        assert_eq!(user_rule.effective.as_ref().map(|r| r.region.as_str()), Some("jp"));
        assert_eq!(user_rule.candidate_count, 0);

        assert!(resolved.contains_key("smart:web:noHk:false"));
        assert!(resolved.contains_key("smart:website:us:true"));
    }
}
