use crate::{
    config::{
        AppRegionClass, Config, IVerge,
        network_routes::{
            NetworkRule, NetworkSelector, NetworkTarget, RouteAdapter, inherited_rules, list_route_adapters,
        },
        smart_routes::{self, CustomSmartGroup, SmartProbe, first_manual_group_member, is_smart_group_member},
        snapshot::{capture_files, restore_files},
    },
    constants::files,
    core::{CoreManager, handle::Handle, manager::RunningMode, proxy_control},
    utils::{
        application_inventory::{
            ApplicationLinks, application_catalog, application_key, macos_application_bundle, replace_directory,
            running_applications,
        },
        dirs,
    },
};
use anyhow::{Result, ensure};
use clash_verge_draft::DraftTransaction;
use serde::Deserialize;
use std::{
    collections::{BTreeMap, HashSet},
    time::Duration,
};
use tauri_plugin_mihomo::models::Connection;
use tokio::sync::MutexGuard;

#[derive(Debug, Clone, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub(crate) struct NetworkRuleMutation {
    pub selector: NetworkSelector,
    pub target: Option<NetworkTarget>,
    pub fallbacks: Option<Vec<NetworkTarget>>,
}

pub(crate) async fn set_network_rule(
    selector: NetworkSelector,
    target: Option<NetworkTarget>,
    fallbacks: Option<Vec<NetworkTarget>>,
) -> Result<Vec<NetworkRule>> {
    set_network_rules(vec![selector], target, fallbacks).await
}

pub(crate) async fn set_network_rules(
    selectors: Vec<NetworkSelector>,
    target: Option<NetworkTarget>,
    fallbacks: Option<Vec<NetworkTarget>>,
) -> Result<Vec<NetworkRule>> {
    let mutations = selectors
        .into_iter()
        .map(|selector| NetworkRuleMutation {
            selector,
            target: target.clone(),
            fallbacks: fallbacks.clone(),
        })
        .collect();
    set_network_rules_batch(mutations).await
}

fn validate_and_normalize_mutations(mutations: Vec<NetworkRuleMutation>) -> Result<Vec<NetworkRuleMutation>> {
    mutations
        .into_iter()
        .map(|mutation| {
            let selector = mutation.selector.normalized()?;
            ensure!(
                mutation.fallbacks.is_none()
                    || matches!(
                        selector,
                        NetworkSelector::Application(_) | NetworkSelector::ApplicationGroup(_)
                    ),
                "Only applications support ordered fallback routes"
            );
            if let NetworkSelector::Group { name, .. } = &selector {
                ensure!(
                    !name.eq_ignore_ascii_case("GLOBAL"),
                    "Global group does not support automatic routing"
                );
                ensure!(
                    matches!(
                        mutation.target,
                        None | Some(NetworkTarget::Smart(_) | NetworkTarget::CustomGroup(_))
                    ),
                    "Groups only accept automatic routing"
                );
            }
            if let Some(NetworkTarget::Smart(policy)) = mutation.target.as_ref() {
                ensure!(
                    mutation.fallbacks.is_none(),
                    "Automatic routes cannot have fallback routes"
                );
                ensure!(
                    matches!(policy.region.as_str(), "any" | "noHk")
                        || (policy.region.len() == 2 && policy.region.bytes().all(|b| b.is_ascii_lowercase())),
                    "Select a valid region"
                );
                if policy.probe == SmartProbe::Website {
                    ensure!(
                        matches!(&selector, NetworkSelector::Website(domain) if domain.contains('.')),
                        "Select a website domain to test"
                    );
                }
            }
            ensure!(
                !mutation
                    .fallbacks
                    .iter()
                    .flatten()
                    .any(|t| matches!(t, NetworkTarget::Smart(_))),
                "Automatic routes cannot be used as fallbacks"
            );
            Ok(NetworkRuleMutation {
                selector,
                target: mutation.target,
                fallbacks: mutation.fallbacks,
            })
        })
        .collect()
}

fn selector_identity(selector: &NetworkSelector, aliases: &BTreeMap<String, String>) -> NetworkSelector {
    if aliases.is_empty() {
        return selector.clone();
    }
    match selector {
        NetworkSelector::Application(path) => NetworkSelector::Application(replace_directory(path, aliases)),
        NetworkSelector::ApplicationGroup(path) => NetworkSelector::ApplicationGroup(replace_directory(path, aliases)),
        _ => selector.clone(),
    }
}

fn apply_rule_mutations(
    config: &mut IVerge,
    mutations: &[NetworkRuleMutation],
    aliases: &BTreeMap<String, String>,
) -> Vec<NetworkRule> {
    let rules = config.network_rules.get_or_insert_default();
    for mutation in mutations {
        let key = selector_identity(&mutation.selector, aliases);
        rules.retain(|rule| !selector_identity(&rule.selector, aliases).matches(&key));
        if let Some(target) = &mutation.target {
            rules.push(NetworkRule {
                selector: mutation.selector.clone(),
                target: target.clone(),
                fallbacks: mutation.fallbacks.clone(),
            });
        }
    }
    rules.clone()
}

pub(crate) async fn set_network_rules_batch(mutations: Vec<NetworkRuleMutation>) -> Result<Vec<NetworkRule>> {
    let mutations = validate_and_normalize_mutations(mutations)?;
    if mutations.is_empty() {
        return Ok(Config::verge()
            .await
            .latest_arc()
            .network_rules
            .clone()
            .unwrap_or_default());
    }

    let needs_catalog = cfg!(windows)
        && mutations.iter().any(|m| {
            matches!(
                m.selector,
                NetworkSelector::Application(_) | NetworkSelector::ApplicationGroup(_)
            )
        });
    let catalog = if needs_catalog {
        application_catalog().await.ok()
    } else {
        None
    };
    let empty_aliases = BTreeMap::new();
    let aliases = catalog.as_ref().map_or(&empty_aliases, |c| &c.path_aliases);

    let mutated_selectors: Vec<NetworkSelector> = mutations.iter().map(|m| m.selector.clone()).collect();
    let mut group_targets: Vec<(String, String, Option<NetworkTarget>)> = Vec::new();
    for mutation in &mutations {
        if let NetworkSelector::Group { profile, name } = &mutation.selector {
            group_targets.retain(|(p, n, _)| !(p == profile && n == name));
            let next_route = match &mutation.target {
                Some(target @ (NetworkTarget::Smart(_) | NetworkTarget::CustomGroup(_))) => Some(target.clone()),
                None => None,
                Some(_) => continue,
            };
            group_targets.push((profile.clone(), name.clone(), next_route));
        }
    }

    let saved = try_update_network_config(|config| {
        for target in mutations
            .iter()
            .flat_map(|mutation| mutation.target.iter().chain(mutation.fallbacks.iter().flatten()))
        {
            if let NetworkTarget::CustomGroup(id) = target {
                ensure!(
                    config.custom_smart_groups.iter().flatten().any(|group| group.id == *id),
                    "Custom group does not exist"
                );
            }
        }
        Ok(apply_rule_mutations(config, &mutations, aliases))
    })
    .await?;

    if !group_targets.is_empty() {
        sync_mutated_group_selections(&group_targets).await;
    }

    let auto_close = Config::verge()
        .await
        .data_arc()
        .routing_defaults
        .as_ref()
        .is_none_or(|defaults| defaults.auto_close_target_connections);
    if auto_close && let Err(error) = close_connections_for_selectors(&mutated_selectors).await {
        tracing::debug!(%error, "could not close target connections after route update");
    }

    Ok(saved)
}

fn resolve_mutated_group_selections(
    active: bool,
    current_uid: Option<&str>,
    runtime_config: Option<&serde_yaml_ng::Mapping>,
    live_proxies: Option<&tauri_plugin_mihomo::models::Proxies>,
    group_targets: &[(String, String, Option<NetworkTarget>)],
    fallback_enabled: bool,
    custom_group_names: &std::collections::HashMap<String, String>,
) -> Vec<(String, String)> {
    if !active {
        return Vec::new();
    }
    let (Some(current_uid), Some(runtime_config)) = (current_uid, runtime_config) else {
        return Vec::new();
    };
    let nodes = smart_routes::candidates(runtime_config);
    let mut resolved_targets = Vec::new();
    for (profile, group_name, route) in group_targets {
        if profile != current_uid {
            continue;
        }
        match route {
            Some(NetworkTarget::CustomGroup(id)) => {
                let target = custom_group_names.get(id).cloned().or_else(|| {
                    let members = live_proxies
                        .and_then(|proxies| proxies.proxies.get(group_name.as_str()))
                        .and_then(|group| group.all.as_deref());
                    first_manual_group_member(members, runtime_config, group_name)
                });
                if let Some(target) = target {
                    resolved_targets.push((group_name.clone(), target));
                }
            }
            Some(NetworkTarget::Smart(route)) => {
                let resolved = smart_routes::resolve_smart_route(&nodes, route, fallback_enabled);
                let Some(effective) = resolved.effective else {
                    continue;
                };
                let target_node = if resolved.candidate_count == 0 {
                    "REJECT".to_owned()
                } else {
                    smart_routes::smart_group_name(&effective)
                };
                resolved_targets.push((group_name.clone(), target_node));
            }
            None => {
                let (currently_on_smart, live_members) = match live_proxies {
                    Some(proxies) => match proxies.proxies.get(group_name.as_str()) {
                        Some(group) => (
                            group.now.as_deref().is_none_or(is_smart_group_member),
                            group.all.as_deref(),
                        ),
                        None => continue,
                    },
                    None => (true, None),
                };
                if currently_on_smart
                    && let Some(manual_member) = first_manual_group_member(live_members, runtime_config, group_name)
                {
                    resolved_targets.push((group_name.clone(), manual_member));
                }
            }
            Some(_) => {}
        }
    }
    resolved_targets
}

async fn sync_mutated_group_selections(group_targets: &[(String, String, Option<NetworkTarget>)]) {
    let active = !matches!(*CoreManager::global().get_running_mode(), RunningMode::NotRunning);
    if !active {
        return;
    }
    let current_uid = Config::profiles().await.latest_arc().current.clone();
    let runtime = Config::runtime().await.data_arc();
    let fallback_enabled = Config::verge()
        .await
        .data_arc()
        .routing_defaults
        .as_ref()
        .is_none_or(|defaults| defaults.smart_region_fallback);
    let live_proxies = if group_targets.iter().any(|(_, _, route)| match route {
        None => true,
        Some(NetworkTarget::CustomGroup(id)) => !runtime.custom_group_names.contains_key(id),
        Some(_) => false,
    }) {
        Handle::mihomo().get_proxies().await.ok()
    } else {
        None
    };

    let targets = resolve_mutated_group_selections(
        active,
        current_uid.as_deref(),
        runtime.config.as_ref(),
        live_proxies.as_ref(),
        group_targets,
        fallback_enabled,
        &runtime.custom_group_names,
    );
    if targets.is_empty() {
        return;
    }

    let mut switched = false;
    for (group_name, target_node) in targets {
        if let Err(error) = Handle::mihomo().select_node_for_group(&group_name, &target_node).await {
            tracing::warn!(
                %error,
                group = %group_name,
                node = %target_node,
                "could not select smart group node after reload"
            );
        } else {
            switched = true;
        }
        if let Err(error) = crate::config::profiles::record_selected_node(&group_name, &target_node).await {
            tracing::warn!(
                %error,
                group = %group_name,
                node = %target_node,
                "could not record smart group node selection"
            );
        }
    }
    if switched {
        crate::core::notify::announce(crate::core::notify::Refresh::Proxies);
        let _ = crate::core::tray::Tray::global().update_menu().await;
    }
}

pub(crate) async fn sync_active_group_smart_selection(group_name: &str, proxy_name: &str) {
    let Some(uid) = Config::profiles().await.latest_arc().current.clone() else {
        return;
    };
    if let Err(error) =
        sync_group_smart_selection(uid.as_str().to_owned(), group_name.to_owned(), proxy_name.to_owned()).await
    {
        tracing::debug!(
            %error,
            group = %group_name,
            node = %proxy_name,
            "could not sync group smart selection rule"
        );
    }
}

#[cfg(test)]
fn apply_group_smart_selection(config: &mut IVerge, profile: &str, group_name: &str, proxy_name: &str) -> bool {
    apply_group_selection(
        config,
        profile,
        group_name,
        smart_routes::parse_smart_group_name(proxy_name).map(NetworkTarget::Smart),
    )
}

fn apply_group_selection(config: &mut IVerge, profile: &str, group_name: &str, target: Option<NetworkTarget>) -> bool {
    if group_name == "GLOBAL" || profile.is_empty() || group_name.is_empty() {
        return false;
    }
    let selector = NetworkSelector::Group {
        profile: profile.to_owned(),
        name: group_name.to_owned(),
    };
    match target {
        Some(target) => {
            let next_rule = NetworkRule {
                selector: selector.clone(),
                target,
                fallbacks: None,
            };
            let rules = config.network_rules.get_or_insert_default();
            if rules.iter().any(|rule| rule == &next_rule)
                && rules.iter().filter(|rule| rule.selector == selector).count() == 1
            {
                return false;
            }
            rules.retain(|rule| rule.selector != selector);
            rules.push(next_rule);
            true
        }
        None => {
            let Some(rules) = config.network_rules.as_mut() else {
                return false;
            };
            let before = rules.len();
            rules.retain(|rule| rule.selector != selector);
            rules.len() != before
        }
    }
}

pub(crate) async fn sync_group_smart_selection(profile: String, group_name: String, proxy_name: String) -> Result<()> {
    if group_name == "GLOBAL" || profile.is_empty() || group_name.is_empty() {
        return Ok(());
    }
    let _write = Config::lock_config_write().await;
    let verge = Config::verge().await;
    let transaction = DraftTransaction::begin(vec![&verge])?;
    let runtime = Config::runtime().await.data_arc();
    let target = runtime
        .custom_group_names
        .iter()
        .find_map(|(id, name)| (name == &proxy_name).then(|| NetworkTarget::CustomGroup(id.clone())))
        .or_else(|| smart_routes::parse_smart_group_name(&proxy_name).map(NetworkTarget::Smart));
    let changed = verge.edit_draft(|config| apply_group_selection(config, &profile, &group_name, target));
    if !changed {
        return Ok(());
    }
    if let Err(error) = verge.latest_arc().save_file().await {
        transaction.rollback();
        return Err(error);
    }
    transaction.commit();
    Handle::refresh_verge();
    Ok(())
}

fn normalized_app_route_key(path: &str, aliases: &BTreeMap<String, String>) -> String {
    let base = macos_application_bundle(path).unwrap_or(path).trim_end_matches('/');
    application_key(&replace_directory(base, aliases))
}

fn normalized_override_key(path: String, aliases: &BTreeMap<String, String>) -> Result<String> {
    let NetworkSelector::Application(normalized) = NetworkSelector::Application(path).normalized()? else {
        unreachable!("application selector normalizes to Application");
    };
    Ok(normalized_app_route_key(&normalized, aliases))
}

fn apply_app_region_override_key(
    config: &mut IVerge,
    key: String,
    region: Option<AppRegionClass>,
) -> BTreeMap<String, AppRegionClass> {
    match region {
        Some(class) => {
            config.app_region_overrides.insert(key, class);
        }
        None => {
            config.app_region_overrides.remove(&key);
        }
    }
    config.app_region_overrides.clone()
}

pub(crate) async fn set_app_region_override(
    path: String,
    region: Option<AppRegionClass>,
) -> Result<BTreeMap<String, AppRegionClass>> {
    let catalog = if cfg!(windows) {
        application_catalog().await.ok()
    } else {
        None
    };
    let empty_aliases = BTreeMap::new();
    let aliases = catalog.as_ref().map_or(&empty_aliases, |c| &c.path_aliases);
    let key = normalized_override_key(path, aliases)?;
    update_network_config(|config| apply_app_region_override_key(config, key, region)).await
}

fn clear_network_routing_overrides(config: &mut IVerge) {
    if let Some(rules) = config.network_rules.as_mut() {
        rules.retain(|rule| matches!(rule.selector, NetworkSelector::Group { .. }));
        if rules.is_empty() {
            config.network_rules = None;
        }
    }
    config.app_region_overrides.clear();
}

pub(crate) async fn reset_network_routing_overrides() -> Result<()> {
    update_network_config(clear_network_routing_overrides).await
}

fn host_matches_domain(raw_host: &str, domain: &str) -> bool {
    let host = raw_host.trim().trim_end_matches('.').to_ascii_lowercase();
    if host.is_empty() {
        return false;
    }
    host == domain
        || (host.len() > domain.len()
            && host.ends_with(domain)
            && host.as_bytes()[host.len() - domain.len() - 1] == b'.')
}

fn expand_application_group_keys(
    main: &str,
    members: &BTreeMap<String, String>,
    links: &ApplicationLinks,
    aliases: &BTreeMap<String, String>,
) -> HashSet<String> {
    let identity = |path: &str| normalized_app_route_key(path, aliases);
    let owner = identity(main);
    let normalized_links: ApplicationLinks = links
        .iter()
        .map(|(source, target)| (identity(source), target.as_deref().map(identity)))
        .collect();
    let mut keys = HashSet::from([owner.clone()]);
    for (path, group) in members {
        let member_key = identity(path);
        if identity(group) == owner && !normalized_links.contains_key(&member_key) {
            keys.insert(member_key);
        }
    }
    for (path, target) in &normalized_links {
        if target.as_deref() == Some(owner.as_str()) {
            keys.insert(path.clone());
        }
    }
    keys
}

fn matching_connection_ids(
    connections: &[Connection],
    selectors: &[NetworkSelector],
    members: &BTreeMap<String, String>,
    links: &ApplicationLinks,
    aliases: &BTreeMap<String, String>,
) -> Vec<String> {
    let mut app_keys = HashSet::new();
    let mut domains = Vec::new();
    for selector in selectors {
        match selector {
            NetworkSelector::Application(path) => {
                app_keys.insert(normalized_app_route_key(path, aliases));
            }
            NetworkSelector::ApplicationGroup(main) => {
                app_keys.extend(expand_application_group_keys(main, members, links, aliases));
            }
            NetworkSelector::Website(domain) => {
                let normalized = domain.trim().trim_end_matches('.').to_ascii_lowercase();
                if !normalized.is_empty() {
                    domains.push(normalized);
                }
            }
            NetworkSelector::Group { .. } => {}
        }
    }
    if app_keys.is_empty() && domains.is_empty() {
        return Vec::new();
    }

    connections
        .iter()
        .filter(|conn| {
            let app_match = !app_keys.is_empty()
                && !conn.metadata.process_path.is_empty()
                && app_keys.contains(&normalized_app_route_key(&conn.metadata.process_path, aliases));
            let domain_match = !domains.is_empty()
                && domains.iter().any(|domain| {
                    host_matches_domain(&conn.metadata.host, domain)
                        || host_matches_domain(&conn.metadata.sniff_host, domain)
                });
            app_match || domain_match
        })
        .map(|conn| conn.id.clone())
        .collect()
}

pub(crate) async fn close_connections_for_selectors(selectors: &[NetworkSelector]) -> Result<usize> {
    if !selectors.iter().any(|selector| {
        matches!(
            selector,
            NetworkSelector::Application(_) | NetworkSelector::ApplicationGroup(_) | NetworkSelector::Website(_)
        )
    }) {
        return Ok(0);
    }
    if matches!(*CoreManager::global().get_running_mode(), RunningMode::NotRunning) {
        return Ok(0);
    }
    let has_app_group = selectors
        .iter()
        .any(|selector| matches!(selector, NetworkSelector::ApplicationGroup(_)));
    let catalog = if cfg!(windows)
        && selectors.iter().any(|selector| {
            matches!(
                selector,
                NetworkSelector::Application(_) | NetworkSelector::ApplicationGroup(_)
            )
        }) {
        application_catalog().await.ok()
    } else {
        None
    };
    let empty_aliases = BTreeMap::new();
    let aliases = catalog.as_ref().map_or(&empty_aliases, |c| &c.path_aliases);
    let members = if has_app_group && let Some(catalog) = &catalog {
        running_applications()
            .await
            .map(|running| catalog.members(&running))
            .unwrap_or_default()
    } else {
        BTreeMap::new()
    };
    let links = if has_app_group {
        Config::verge().await.data_arc().application_links.clone()
    } else {
        ApplicationLinks::new()
    };

    let snapshot = Handle::mihomo().get_connections().await?;
    let Some(connections) = snapshot.connections else {
        return Ok(0);
    };
    let ids = matching_connection_ids(&connections, selectors, &members, &links, aliases);
    let mut closed = 0usize;
    for id in ids {
        match Handle::mihomo().close_connection(&id).await {
            Ok(()) => closed += 1,
            Err(error) => tracing::debug!(%error, connection_id = %id, "failed to close target connection"),
        }
    }
    Ok(closed)
}

pub(crate) async fn update_application_links(
    links: ApplicationLinks,
    reset: Option<String>,
) -> Result<ApplicationLinks> {
    let catalog = application_catalog().await.ok();
    let identity = |path: &str| match &catalog {
        Some(catalog) => application_key(&replace_directory(path, &catalog.path_aliases)),
        None => application_key(path),
    };
    update_network_config(|config| {
        config.application_links = std::mem::take(&mut config.application_links)
            .into_iter()
            .chain(links)
            .map(|(path, target)| (identity(&path), target.as_deref().map(identity)))
            .collect();
        if let Some(path) = reset {
            config.application_links.remove(&identity(&path));
        }
        config.application_links.clone()
    })
    .await
}

pub(crate) async fn save_custom_smart_group(mut group: CustomSmartGroup) -> Result<()> {
    group.test_targets = super::node_probe::normalize_targets(group.test_targets)?;
    group.name = group.name.trim().to_owned();
    ensure!(!group.id.trim().is_empty(), "Custom group ID is required");
    ensure!(
        !group.name.is_empty() && !group.name.contains(',') && !group.name.chars().any(char::is_control),
        "Invalid custom group name"
    );
    group.custom_probe_url = group
        .custom_probe_url
        .map(|input| {
            let url = reqwest::Url::parse(input.trim())?;
            ensure!(
                matches!(url.scheme(), "http" | "https") && url.host().is_some(),
                "Invalid custom probe URL"
            );
            Ok::<_, anyhow::Error>(String::from(url))
        })
        .transpose()?;
    let mut seen = HashSet::new();
    group
        .proxies
        .retain(|name| !name.is_empty() && seen.insert(name.clone()));
    ensure!(!group.proxies.is_empty(), "Select at least one node");

    let targets = try_update_network_config(|config| {
        let groups = config.custom_smart_groups.get_or_insert_default();
        ensure!(
            !groups
                .iter()
                .any(|existing| existing.id != group.id && existing.name == group.name),
            "Custom group name already exists"
        );
        let targets = custom_group_selections(config.network_rules.as_deref().unwrap_or_default(), &group.id);
        if let Some(existing) = groups.iter_mut().find(|existing| existing.id == group.id) {
            *existing = group;
        } else {
            groups.push(group);
        }
        Ok(targets)
    })
    .await?;
    sync_mutated_group_selections(&targets).await;
    Ok(())
}

fn custom_group_selections(rules: &[NetworkRule], id: &str) -> Vec<(String, String, Option<NetworkTarget>)> {
    rules
        .iter()
        .filter_map(|rule| {
            let NetworkSelector::Group { profile, name } = &rule.selector else {
                return None;
            };
            matches!(&rule.target, NetworkTarget::CustomGroup(value) if value == id)
                .then(|| (profile.clone(), name.clone(), Some(rule.target.clone())))
        })
        .collect()
}

fn remove_custom_smart_group(config: &mut IVerge, id: &str) -> Vec<(String, String, Option<NetworkTarget>)> {
    if let Some(groups) = &mut config.custom_smart_groups {
        groups.retain(|group| group.id != id);
    }
    let mut selections = Vec::new();
    if let Some(rules) = &mut config.network_rules {
        selections = custom_group_selections(rules, id);
        rules.retain_mut(|rule| {
            if matches!(&rule.target, NetworkTarget::CustomGroup(value) if value == id) {
                return false;
            }
            if let Some(fallbacks) = &mut rule.fallbacks {
                fallbacks.retain(|target| !matches!(target, NetworkTarget::CustomGroup(value) if value == id));
            }
            true
        });
    }
    selections
}

pub(crate) async fn delete_custom_smart_group(id: String) -> Result<()> {
    let targets = update_network_config(|config| remove_custom_smart_group(config, &id)).await?;
    sync_mutated_group_selections(&targets).await;
    Ok(())
}

async fn update_network_config<T>(edit: impl FnOnce(&mut IVerge) -> T) -> Result<T> {
    try_update_network_config(|config| Ok(edit(config))).await
}

async fn try_update_network_config<T>(edit: impl FnOnce(&mut IVerge) -> Result<T>) -> Result<T> {
    let write = Config::lock_config_write().await;
    let manager = CoreManager::global();
    let update = manager.claim_config_update(&write)?;
    let verge = Config::verge().await;
    let runtime = Config::runtime().await;
    let active = !matches!(*manager.get_running_mode(), RunningMode::NotRunning);
    let transaction = DraftTransaction::begin(vec![&verge, &runtime])?;
    let mut paths = vec![dirs::verge_path()?];
    if active {
        paths.push(dirs::app_home_dir()?.join(files::RUNTIME_CONFIG));
    }
    let snapshots = capture_files(&paths).await?;
    let updated = verge.edit_draft(edit)?;

    let result = async {
        verge.latest_arc().save_file().await?;
        if active {
            manager.reload_network_rules(&update).await?;
        }
        Ok(())
    }
    .await;

    if let Err(error) = result {
        transaction.rollback();
        return match restore_files(&snapshots).await {
            Ok(()) => Err(error),
            Err(rollback_error) => Err(proxy_control::rollback_failure(error, rollback_error)),
        };
    }
    transaction.commit();
    Handle::refresh_verge();
    if active {
        Handle::refresh_clash();
    }
    drop(update);
    drop(write);
    Ok(updated)
}

pub(crate) async fn monitor_adapters() {
    let mut previous: Option<Vec<RouteAdapter>> = None;
    let mut inherited = Vec::new();
    let mut timer = tokio::time::interval(Duration::from_secs(2));
    timer.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
    while !Handle::global().is_exiting() {
        timer.tick().await;
        if let Err(error) = reconcile_adapters(&mut previous).await {
            tracing::debug!(%error, "could not refresh network adapter rules");
        }
        if cfg!(windows)
            && let Err(error) = reconcile_application_groups(&mut inherited).await
        {
            tracing::debug!(%error, "could not refresh application group rules");
        }
    }
}

async fn reconcile_application_groups(previous: &mut Vec<NetworkRule>) -> Result<()> {
    let verge = Config::verge().await.data_arc();
    let rules = verge.network_rules.as_deref().unwrap_or_default();
    if matches!(*CoreManager::global().get_running_mode(), RunningMode::NotRunning)
        || !rules
            .iter()
            .any(|rule| matches!(rule.selector, NetworkSelector::ApplicationGroup(_)))
    {
        previous.clear();
        return Ok(());
    }
    let snapshot = running_applications().await?;
    let catalog = application_catalog().await?;
    let groups = catalog.members(&snapshot);
    let current = inherited_rules(rules, &groups, &verge.application_links, &catalog.path_aliases);
    if *previous != current {
        let write = Config::try_lock_config_write()?;
        reload_rules(&write).await?;
        *previous = current;
    }
    Ok(())
}

async fn reconcile_adapters(previous: &mut Option<Vec<RouteAdapter>>) -> Result<()> {
    let verge = Config::verge().await.data_arc();
    if matches!(*CoreManager::global().get_running_mode(), RunningMode::NotRunning) {
        *previous = None;
        return Ok(());
    }
    let rules = verge.network_rules.as_deref().unwrap_or_default();
    let ids: std::collections::HashSet<_> = rules
        .iter()
        .flat_map(NetworkRule::targets)
        .filter_map(|target| match target {
            NetworkTarget::Adapter(id) => Some(id.as_str()),
            _ => None,
        })
        .collect();
    if ids.is_empty() {
        *previous = None;
        return Ok(());
    }
    let current: Vec<_> = list_route_adapters()?
        .into_iter()
        .filter(|adapter| ids.contains(adapter.id.as_str()))
        .collect();
    if previous.as_ref() == Some(&current) {
        return Ok(());
    }

    let write = Config::try_lock_config_write()?;
    reload_rules(&write).await?;
    *previous = Some(current);
    Ok(())
}

async fn reload_rules(write: &MutexGuard<'_, ()>) -> Result<()> {
    let manager = CoreManager::global();
    let update = manager.claim_config_update(write)?;
    let runtime = Config::runtime().await;
    let transaction = DraftTransaction::begin(vec![&runtime])?;
    let snapshots = capture_files(&[dirs::app_home_dir()?.join(files::RUNTIME_CONFIG)]).await?;
    if let Err(error) = manager.reload_network_rules(&update).await {
        transaction.rollback();
        return match restore_files(&snapshots).await {
            Ok(()) => Err(error),
            Err(rollback_error) => Err(proxy_control::rollback_failure(error, rollback_error)),
        };
    }
    transaction.commit();
    Handle::refresh_clash();
    Ok(())
}

#[cfg(test)]
#[allow(clippy::unwrap_used, reason = "test fixtures and assertions fail by panicking")]
mod tests {
    use super::*;
    use crate::config::{
        AppRegionClass,
        smart_routes::{SmartProbe, SmartRoute},
    };
    use std::collections::{BTreeMap, HashMap};
    use tauri_plugin_mihomo::models::{Connection, ConnectionMetaData, Proxies, Proxy};

    #[test]
    fn deleting_custom_group_clears_primary_and_fallback_references() -> Result<()> {
        let mut config: IVerge = serde_yaml_ng::from_str(
            r#"
custom_smart_groups:
  - {id: picked, name: Picked, strategy: urlTest, probe: web, proxies: [US-01]}
  - {id: backup, name: Backup, strategy: fallback, probe: gemini, proxies: [JP-01]}
network_rules:
  - selector: {kind: group, value: {profile: profile-1, name: Main}}
    target: {kind: customGroup, value: picked}
  - selector: {kind: website, value: example.com}
    target: {kind: customGroup, value: picked}
  - selector: {kind: application, value: /Applications/Test.app}
    target: {kind: direct}
    fallbacks: [{kind: customGroup, value: picked}, {kind: customGroup, value: backup}]
"#,
        )?;
        let switches = remove_custom_smart_group(&mut config, "picked");
        assert_eq!(
            switches,
            vec![(
                "profile-1".into(),
                "Main".into(),
                Some(NetworkTarget::CustomGroup("picked".into()))
            )]
        );
        let rules = config.network_rules.unwrap();
        assert_eq!(rules.len(), 1);
        assert_eq!(
            rules[0].fallbacks,
            Some(vec![NetworkTarget::CustomGroup("backup".into())])
        );
        let groups = config.custom_smart_groups.unwrap();
        assert_eq!(groups.len(), 1);
        assert_eq!(groups[0].id, "backup");
        Ok(())
    }

    #[test]
    fn batch_mutations_validate_dedupe_and_clear_atomically() {
        let mut verge = IVerge::default();
        let aliases = BTreeMap::new();
        let mutations = validate_and_normalize_mutations(vec![
            NetworkRuleMutation {
                selector: NetworkSelector::Website("https://ChatGPT.com/c/1".into()),
                target: Some(NetworkTarget::Direct),
                fallbacks: None,
            },
            NetworkRuleMutation {
                selector: NetworkSelector::Website("chatgpt.com".into()),
                target: Some(NetworkTarget::Smart(SmartRoute {
                    region: "us".into(),
                    probe: SmartProbe::Chatgpt,
                    allow_fallback: false,
                })),
                fallbacks: None,
            },
            NetworkRuleMutation {
                selector: NetworkSelector::Website("example.com".into()),
                target: Some(NetworkTarget::Direct),
                fallbacks: None,
            },
        ])
        .unwrap();

        let saved = apply_rule_mutations(&mut verge, &mutations, &aliases);
        assert_eq!(saved.len(), 2);
        assert_eq!(saved[0].selector, NetworkSelector::Website("chatgpt.com".into()));
        assert!(matches!(saved[0].target, NetworkTarget::Smart(_)));
        assert_eq!(saved[1].selector, NetworkSelector::Website("example.com".into()));

        // Clearing via target: None removes matching rule
        let clear = validate_and_normalize_mutations(vec![NetworkRuleMutation {
            selector: NetworkSelector::Website("example.com".into()),
            target: None,
            fallbacks: None,
        }])
        .unwrap();
        let after = apply_rule_mutations(&mut verge, &clear, &aliases);
        assert_eq!(after.len(), 1);
        assert_eq!(after[0].selector, NetworkSelector::Website("chatgpt.com".into()));

        // Group rule rejects non-Smart target
        assert!(
            validate_and_normalize_mutations(vec![NetworkRuleMutation {
                selector: NetworkSelector::Group {
                    profile: "a".into(),
                    name: "Main".into(),
                },
                target: Some(NetworkTarget::Direct),
                fallbacks: None,
            }])
            .is_err()
        );

        // GLOBAL group does not support automatic routing (case-insensitive)
        for global_name in ["GLOBAL", "global"] {
            assert!(
                validate_and_normalize_mutations(vec![NetworkRuleMutation {
                    selector: NetworkSelector::Group {
                        profile: "a".into(),
                        name: global_name.into(),
                    },
                    target: Some(NetworkTarget::Smart(SmartRoute {
                        region: "us".into(),
                        probe: SmartProbe::Web,
                        allow_fallback: false,
                    })),
                    fallbacks: None,
                }])
                .is_err()
            );
            assert!(
                validate_and_normalize_mutations(vec![NetworkRuleMutation {
                    selector: NetworkSelector::Group {
                        profile: "a".into(),
                        name: global_name.into(),
                    },
                    target: None,
                    fallbacks: None,
                }])
                .is_err()
            );
        }
    }

    #[test]
    fn group_smart_selection_syncs_smart_and_clears_manual_without_affecting_global() {
        let mut verge = IVerge::default();
        assert!(!apply_group_smart_selection(
            &mut verge,
            "p1",
            "GLOBAL",
            "Smart · Web · US only"
        ));
        assert!(verge.network_rules.is_none());

        assert!(apply_group_smart_selection(
            &mut verge,
            "p1",
            "Main",
            "Smart · Web · Exclude HK"
        ));
        assert_eq!(
            verge.network_rules.as_deref(),
            Some(
                [NetworkRule {
                    selector: NetworkSelector::Group {
                        profile: "p1".into(),
                        name: "Main".into(),
                    },
                    target: NetworkTarget::Smart(SmartRoute {
                        region: "noHk".into(),
                        probe: SmartProbe::Web,
                        allow_fallback: false,
                    }),
                    fallbacks: None,
                }]
                .as_slice()
            )
        );

        // Idempotent repeat does not dirty verge
        assert!(!apply_group_smart_selection(
            &mut verge,
            "p1",
            "Main",
            "Smart · Web · Exclude HK"
        ));

        // Switching to a manual node clears the Group rule for p1/Main
        assert!(apply_group_smart_selection(&mut verge, "p1", "Main", "🇺🇸 US-01"));
        assert!(verge.network_rules.as_deref().unwrap().is_empty());

        // Switching again to another manual node is a no-op
        assert!(!apply_group_smart_selection(&mut verge, "p1", "Main", "🇸🇬 SG-01"));

        // Re-inserting smart selection and clearing via empty proxy_name (forget_selected_node)
        assert!(apply_group_smart_selection(
            &mut verge,
            "p1",
            "Main",
            "Smart · Web · US only"
        ));
        assert!(apply_group_smart_selection(&mut verge, "p1", "Main", ""));
        assert!(verge.network_rules.as_deref().unwrap().is_empty());
    }

    #[test]
    fn app_region_override_and_reset_update_verge_cleanly() {
        let mut verge = IVerge::default();
        let aliases = BTreeMap::new();
        #[cfg(target_os = "macos")]
        let app_path = "/Applications/Custom.app/Contents/MacOS/Custom";
        #[cfg(windows)]
        let app_path = r"C:\Apps\Custom\Custom.exe";
        #[cfg(not(any(windows, target_os = "macos")))]
        let app_path = "/usr/bin/custom";

        let key = normalized_override_key(app_path.into(), &aliases).unwrap();
        let overrides = apply_app_region_override_key(&mut verge, key.clone(), Some(AppRegionClass::Ai));
        assert_eq!(overrides.len(), 1);

        let cleared = apply_app_region_override_key(&mut verge, key.clone(), None);
        assert!(cleared.is_empty());

        apply_app_region_override_key(&mut verge, key.clone(), Some(AppRegionClass::Domestic));
        verge.network_rules = Some(vec![NetworkRule {
            selector: NetworkSelector::Website("example.com".into()),
            target: NetworkTarget::Direct,
            fallbacks: None,
        }]);
        clear_network_routing_overrides(&mut verge);
        assert!(verge.network_rules.is_none());
        assert!(verge.app_region_overrides.is_empty());

        // Clearing overrides preserves Group smart rules while removing app/website rules and region overrides.
        let group_rule = NetworkRule {
            selector: NetworkSelector::Group {
                profile: "p1".into(),
                name: "Main".into(),
            },
            target: NetworkTarget::Smart(SmartRoute {
                region: "noHk".into(),
                probe: SmartProbe::Web,
                allow_fallback: false,
            }),
            fallbacks: None,
        };
        apply_app_region_override_key(&mut verge, key, Some(AppRegionClass::Ai));
        verge.network_rules = Some(vec![
            group_rule.clone(),
            NetworkRule {
                selector: NetworkSelector::Application(app_path.into()),
                target: NetworkTarget::Direct,
                fallbacks: None,
            },
            NetworkRule {
                selector: NetworkSelector::ApplicationGroup(app_path.into()),
                target: NetworkTarget::Subscription,
                fallbacks: None,
            },
            NetworkRule {
                selector: NetworkSelector::Website("example.com".into()),
                target: NetworkTarget::Direct,
                fallbacks: None,
            },
        ]);
        clear_network_routing_overrides(&mut verge);
        assert_eq!(verge.network_rules.as_deref(), Some([group_rule].as_slice()));
        assert!(verge.app_region_overrides.is_empty());
    }

    #[test]
    fn matching_connection_ids_scopes_to_mutated_app_bundles_and_domains() {
        let conn = |id: &str, process_path: &str, host: &str, sniff_host: &str| Connection {
            id: id.into(),
            metadata: ConnectionMetaData {
                process_path: process_path.into(),
                host: host.into(),
                sniff_host: sniff_host.into(),
                ..Default::default()
            },
            ..Default::default()
        };
        let connections = vec![
            conn(
                "c1",
                "/Applications/ChatGPT.app/Contents/MacOS/ChatGPT",
                "chatgpt.com",
                "",
            ),
            conn(
                "c2",
                "/Applications/ChatGPT.app/Contents/Frameworks/Helper.app/Contents/MacOS/Helper",
                "api.openai.com",
                "",
            ),
            conn(
                "c3",
                "/Applications/Safari.app/Contents/MacOS/Safari",
                "ws.claude.ai",
                "",
            ),
            conn(
                "c4",
                "/Applications/Safari.app/Contents/MacOS/Safari",
                "notclaude.ai",
                "",
            ),
            conn("c5", "/Applications/Zoom.app/Contents/MacOS/Zoom", "", "zoom.us"),
            conn(
                "c6",
                "/Applications/Safari.app/Contents/MacOS/Safari",
                "1.1.1.1",
                "claude.ai",
            ),
        ];
        let selectors = vec![
            NetworkSelector::Application("/Applications/ChatGPT.app".into()),
            NetworkSelector::Website("claude.ai".into()),
        ];
        let ids = matching_connection_ids(
            &connections,
            &selectors,
            &BTreeMap::new(),
            &ApplicationLinks::new(),
            &BTreeMap::new(),
        );
        assert_eq!(ids, vec!["c1", "c2", "c3", "c6"]);
    }

    #[test]
    fn matching_connection_ids_expands_application_group_links_and_members() {
        let conn = |id: &str, process_path: &str| Connection {
            id: id.into(),
            metadata: ConnectionMetaData {
                process_path: process_path.into(),
                ..Default::default()
            },
            ..Default::default()
        };
        let main = r"C:\Apps\Viewer\Viewer.exe";
        let auto_member = r"C:\Apps\Viewer\bin\ViewerServer.exe";
        let split_member = r"C:\Apps\Viewer\bin\Standalone.exe";
        let linked_child = r"C:\Extras\ViewerHelper.exe";
        let unrelated = r"C:\Apps\Other\Other.exe";
        let owner = application_key(main);

        let members = BTreeMap::from([
            (auto_member.into(), owner.clone()),
            (split_member.into(), owner.clone()),
        ]);
        let links = ApplicationLinks::from([
            (application_key(split_member), None),
            (linked_child.into(), Some(owner)),
        ]);
        let connections = vec![
            conn("main", main),
            conn("auto", auto_member),
            conn("split", split_member),
            conn("linked", linked_child),
            conn("other", unrelated),
        ];
        let selectors = vec![NetworkSelector::ApplicationGroup(main.into())];
        let ids = matching_connection_ids(&connections, &selectors, &members, &links, &BTreeMap::new());
        assert_eq!(ids, vec!["main", "auto", "linked"]);
    }

    #[test]
    fn first_manual_group_member_skips_smart_entries_across_live_and_runtime_configs() {
        let runtime: serde_yaml_ng::Mapping = serde_yaml_ng::from_str(
            "proxy-groups:\n  - name: Main\n    type: select\n    proxies: ['Smart · Web · Exclude HK', 'Smart · Web · US only', '🇺🇸 US-01', '🇸🇬 SG-01']\n  - name: ProviderGroup\n    type: select\n    proxies: ['Smart · Web · Exclude HK']\n    include-all: true\n  - name: OnlySmart\n    type: select\n    proxies: ['Smart · Web · Exclude HK']\n",
        )
        .unwrap();

        // Runtime config fallback finds first non-Smart member
        assert_eq!(
            first_manual_group_member(None, &runtime, "Main"),
            Some("🇺🇸 US-01".to_owned())
        );

        // Live Mihomo members handle include-all/provider-backed groups whose YAML proxies only contain Smart entries
        let live_provider_members = vec!["Smart · Web · Exclude HK".to_owned(), "🇯🇵 JP-01".to_owned()];
        assert_eq!(
            first_manual_group_member(Some(&live_provider_members), &runtime, "ProviderGroup"),
            Some("🇯🇵 JP-01".to_owned())
        );

        // All-smart group returns None
        assert_eq!(first_manual_group_member(None, &runtime, "OnlySmart"), None);
    }

    #[test]
    fn resolve_mutated_group_selections_skips_not_running_or_missing_runtime_config() {
        let targets = vec![
            (
                "p1".to_owned(),
                "Main".to_owned(),
                Some(NetworkTarget::Smart(SmartRoute {
                    region: "us".to_owned(),
                    probe: SmartProbe::Web,
                    allow_fallback: false,
                })),
            ),
            (
                "other".to_owned(),
                "Backup".to_owned(),
                Some(NetworkTarget::Smart(SmartRoute {
                    region: "jp".to_owned(),
                    probe: SmartProbe::Web,
                    allow_fallback: false,
                })),
            ),
        ];
        let empty_runtime: serde_yaml_ng::Mapping = serde_yaml_ng::from_str("proxies: []\n").unwrap();
        let populated_runtime: serde_yaml_ng::Mapping = serde_yaml_ng::from_str(
            "proxies:\n  - {name: 'US-01', type: http}\nproxy-groups:\n  - name: Main\n    type: select\n    proxies: ['Smart · Web · Exclude HK', 'US-01', 'SG-01']\n",
        )
        .unwrap();

        // NotRunning must skip even when runtime config is missing or empty (never emit REJECT)
        assert!(
            resolve_mutated_group_selections(false, Some("p1"), None, None, &targets, true, &Default::default())
                .is_empty()
        );
        assert!(
            resolve_mutated_group_selections(
                false,
                Some("p1"),
                Some(&empty_runtime),
                None,
                &targets,
                true,
                &Default::default()
            )
            .is_empty()
        );
        assert!(
            resolve_mutated_group_selections(
                false,
                Some("p1"),
                Some(&populated_runtime),
                None,
                &targets,
                true,
                &Default::default()
            )
            .is_empty()
        );

        // Active core with missing runtime config must also skip rather than writing REJECT
        assert!(
            resolve_mutated_group_selections(true, Some("p1"), None, None, &targets, true, &Default::default())
                .is_empty()
        );
        assert!(
            resolve_mutated_group_selections(
                true,
                None,
                Some(&populated_runtime),
                None,
                &targets,
                true,
                &Default::default()
            )
            .is_empty()
        );

        // Active core with populated runtime config resolves only current profile
        assert_eq!(
            resolve_mutated_group_selections(
                true,
                Some("p1"),
                Some(&populated_runtime),
                None,
                &targets,
                true,
                &Default::default()
            ),
            vec![("Main".to_owned(), "Smart · Web · US only".to_owned())]
        );

        // Active core with genuine empty proxies on strict route still resolves to REJECT
        assert_eq!(
            resolve_mutated_group_selections(
                true,
                Some("p1"),
                Some(&empty_runtime),
                None,
                &targets,
                true,
                &Default::default()
            ),
            vec![("Main".to_owned(), "REJECT".to_owned())]
        );

        // Clearing a Group smart rule switches off a Smart member to the first manual member
        let clear_targets = vec![("p1".to_owned(), "Main".to_owned(), None)];
        let smart_live_proxies = Proxies {
            proxies: HashMap::from([(
                "Main".to_owned(),
                Proxy {
                    name: "Main".to_owned(),
                    now: Some("Smart · Web · US only".to_owned()),
                    all: Some(vec![
                        "Smart · Web · Exclude HK".to_owned(),
                        "Smart · Web · US only".to_owned(),
                        "US-01".to_owned(),
                        "SG-01".to_owned(),
                    ]),
                    ..Proxy::default()
                },
            )]),
        };
        assert_eq!(
            resolve_mutated_group_selections(
                true,
                Some("p1"),
                Some(&populated_runtime),
                Some(&smart_live_proxies),
                &clear_targets,
                true,
                &Default::default(),
            ),
            vec![("Main".to_owned(), "US-01".to_owned())]
        );

        // Clearing a Group smart rule when already on a manual node preserves that manual choice
        let manual_live_proxies = Proxies {
            proxies: HashMap::from([(
                "Main".to_owned(),
                Proxy {
                    name: "Main".to_owned(),
                    now: Some("SG-01".to_owned()),
                    all: Some(vec![
                        "Smart · Web · Exclude HK".to_owned(),
                        "US-01".to_owned(),
                        "SG-01".to_owned(),
                    ]),
                    ..Proxy::default()
                },
            )]),
        };
        assert!(
            resolve_mutated_group_selections(
                true,
                Some("p1"),
                Some(&populated_runtime),
                Some(&manual_live_proxies),
                &clear_targets,
                true,
                &Default::default(),
            )
            .is_empty()
        );
    }
}
