use super::{
    routing_presets,
    verge::{AppRegionClass, RoutingDefaults, SystemDefaultPolicy},
};
use crate::utils::application_inventory::{
    ApplicationLinks, InstalledApplication, application_catalog, application_key, installed_applications,
    macos_application_bundle, replace_directory, running_applications,
};
use anyhow::{Result, bail};
use serde::{Deserialize, Serialize};
use serde_yaml_ng::{Mapping, Value};
use std::{
    collections::{BTreeMap, BTreeSet, HashMap, HashSet},
    path::Path,
    sync::LazyLock,
};

const CHATGPT_PROCESS_PATHS: &str = r"(?:\\\\\?\\)?[a-z]:\\(?:[^\\]+\\)*windowsapps\\openai\.codex_[^\\]+_2p2nqsd0c76g0\\app\\(?:chatgpt\.exe|resources\\codex\.exe)";
static CHATGPT_PROCESS: LazyLock<Option<regex::Regex>> =
    LazyLock::new(|| regex::Regex::new(&format!("(?i)^{CHATGPT_PROCESS_PATHS}$")).ok());

pub(crate) fn is_chatgpt_process(path: &str) -> bool {
    CHATGPT_PROCESS.as_ref().is_some_and(|pattern| pattern.is_match(path))
}

#[cfg(windows)]
pub(crate) const TUN_DEVICE: &str = "SuperClash";
pub(crate) const APPLICATION_ROUTE_TEST_URL: &str = "https://www.apple.com/library/test/success.html";
pub(crate) const APPLICATION_ROUTE_TIMEOUT: u16 = 2_000;

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize, specta::Type)]
#[serde(tag = "kind", content = "value", rename_all = "camelCase")]
pub(crate) enum NetworkSelector {
    Application(String),
    ApplicationGroup(String),
    Website(String),
    Group { profile: String, name: String },
}

fn escape_mihomo_regex_literal(input: &str) -> String {
    regex::escape(input)
        .replace(',', r"\x2c")
        .replace(r"\(", r"\x28")
        .replace(r"\)", r"\x29")
}

impl NetworkSelector {
    pub(crate) fn normalized(self) -> Result<Self> {
        match self {
            Self::Group { profile, name } => {
                if profile.is_empty() || name.is_empty() {
                    bail!("Select a profile and group");
                }
                Ok(Self::Group { profile, name })
            }
            Self::Application(ref path) | Self::ApplicationGroup(ref path) => {
                let path = path.trim();
                let path = if cfg!(target_os = "macos") {
                    let path = path.trim_end_matches('/');
                    if !Path::new(path).is_absolute()
                        || Path::new(path).file_name().is_none()
                        || path.contains(['\0', '\n', '\r'])
                    {
                        bail!("Select a macOS application or executable with an absolute path");
                    }
                    let path = macos_application_bundle(path).unwrap_or(path);
                    std::fs::canonicalize(path)
                        .ok()
                        .and_then(|path| path.into_os_string().into_string().ok())
                        .unwrap_or_else(|| path.to_owned())
                } else {
                    let path = path.replace('/', "\\");
                    if !Path::new(&path).is_absolute() || !path.to_ascii_lowercase().ends_with(".exe") {
                        bail!("Select a Windows executable with an absolute path");
                    }
                    path
                };
                Ok(if matches!(self, Self::ApplicationGroup(_)) {
                    Self::ApplicationGroup(path)
                } else {
                    Self::Application(path)
                })
            }
            Self::Website(input) => {
                let input = input.trim();
                let url = if input.contains("://") {
                    reqwest::Url::parse(input)?
                } else {
                    reqwest::Url::parse(&format!("https://{input}"))?
                };
                let host = url
                    .domain()
                    .map(|domain| domain.trim_end_matches('.'))
                    .unwrap_or_default();
                if !matches!(url.scheme(), "http" | "https")
                    || host.is_empty()
                    || !host.split('.').all(|label| {
                        !label.is_empty()
                            && label.len() <= 63
                            && label.bytes().all(|byte| byte.is_ascii_alphanumeric() || byte == b'-')
                    })
                {
                    bail!("Enter a website domain");
                }
                Ok(Self::Website(host.to_owned()))
            }
        }
    }

    pub(crate) fn matches(&self, other: &Self) -> bool {
        match (self, other) {
            (Self::Application(first), Self::Application(second))
            | (Self::ApplicationGroup(first), Self::ApplicationGroup(second)) => {
                application_key(first) == application_key(second)
            }
            _ => self == other,
        }
    }

    fn mihomo_matcher(&self) -> String {
        match self {
            Self::Application(path) if is_chatgpt_process(path) => {
                format!("PROCESS-PATH-REGEX,(?i)^{CHATGPT_PROCESS_PATHS}$")
            }
            Self::Application(path) if path.starts_with('/') => {
                let escaped = escape_mihomo_regex_literal(path);
                let contents = if macos_application_bundle(path) == Some(path) {
                    "/Contents/.+"
                } else {
                    ""
                };
                format!("PROCESS-PATH-REGEX,^{escaped}{contents}$")
            }
            Self::Application(path) if path.contains(',') => {
                let escaped = escape_mihomo_regex_literal(path);
                format!("PROCESS-PATH-REGEX,(?i)^{escaped}$")
            }
            Self::Application(path) => format!("PROCESS-PATH,{path}"),
            Self::Website(domain) => format!("DOMAIN-SUFFIX,{domain}"),
            Self::Group { .. } | Self::ApplicationGroup(_) => {
                unreachable!("group policies are resolved before network rules")
            }
        }
    }

    fn website_depth(&self) -> u32 {
        match self {
            Self::Website(domain) => 1 + domain.as_bytes().iter().filter(|&&byte| byte == b'.').count() as u32,
            _ => 0,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize, specta::Type)]
#[serde(tag = "kind", content = "value", rename_all = "camelCase")]
pub(crate) enum NetworkTarget {
    Direct,
    Subscription,
    Proxy(String),
    Adapter(String),
    Smart(super::smart_routes::SmartRoute),
    CustomGroup(String),
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize, specta::Type)]
pub(crate) struct NetworkRule {
    pub selector: NetworkSelector,
    pub target: NetworkTarget,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fallbacks: Option<Vec<NetworkTarget>>,
}

impl NetworkRule {
    pub(crate) fn targets(&self) -> impl Iterator<Item = &NetworkTarget> {
        std::iter::once(&self.target).chain(self.fallbacks.iter().flatten())
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub(crate) struct RouteAdapter {
    pub id: String,
    pub name: String,
    pub online: bool,
    pub clash_tunnel: bool,
    pub physical: bool,
}

pub(crate) fn is_rule_mode(config: &Mapping) -> bool {
    config
        .get("mode")
        .and_then(Value::as_str)
        .is_some_and(|mode| mode.eq_ignore_ascii_case("rule"))
}

#[allow(clippy::too_many_arguments)]
pub(crate) async fn apply_network_rules(
    config: &mut Mapping,
    rules: &[NetworkRule],
    profile: Option<&str>,
    links: &ApplicationLinks,
    defaults: &RoutingDefaults,
    region_overrides: &BTreeMap<String, AppRegionClass>,
    custom_groups: &[super::smart_routes::CustomSmartGroup],
) -> HashMap<String, String> {
    #[cfg(windows)]
    if let Some(tun) = config.get_mut("tun").and_then(Value::as_mapping_mut) {
        tun.insert("device".into(), TUN_DEVICE.into());
    }
    config.insert("find-process-mode".into(), "always".into());
    let sniffer = config
        .entry("sniffer".into())
        .or_insert_with(|| Value::Mapping(Mapping::new()));
    if let Some(sniffer) = sniffer.as_mapping_mut() {
        sniffer.entry("enable".into()).or_insert(Value::Bool(true));
        sniffer.entry("sniff".into()).or_insert_with(|| {
            Value::Mapping(
                ["HTTP", "TLS", "QUIC"]
                    .into_iter()
                    .map(|protocol| (protocol.into(), Value::Mapping(Mapping::new())))
                    .collect(),
            )
        });
    }

    let adapters = if rules
        .iter()
        .flat_map(NetworkRule::targets)
        .any(|target| matches!(target, NetworkTarget::Adapter(_)))
    {
        list_route_adapters().unwrap_or_default()
    } else {
        Vec::new()
    };
    let catalog = if cfg!(windows) {
        match application_catalog().await {
            Ok(catalog) => Some(catalog),
            Err(error) => {
                tracing::warn!(%error, "Could not read installed applications for default routing");
                None
            }
        }
    } else {
        None
    };
    let installed_apps = load_installed_apps_for_rules(catalog.as_deref()).await;
    let mut effective: Vec<_> = rules
        .iter()
        .filter(|rule| !matches!(rule.selector, NetworkSelector::ApplicationGroup(_)))
        .cloned()
        .collect();
    if rules
        .iter()
        .any(|rule| matches!(rule.selector, NetworkSelector::ApplicationGroup(_)))
    {
        let members = if let Some(catalog) = &catalog {
            catalog.members(&running_applications().await.unwrap_or_default())
        } else {
            Default::default()
        };
        let empty = BTreeMap::new();
        let aliases = catalog.as_ref().map_or(&empty, |catalog| &catalog.path_aliases);
        effective.extend(inherited_rules(rules, &members, links, aliases));
    }
    let windows_desktop_paths = catalog.as_ref().map(|catalog| {
        expand_rule_aliases(&mut effective, &catalog.path_aliases);
        let reverse = catalog
            .path_aliases
            .iter()
            .map(|(physical, logical)| (logical.clone(), physical.clone()))
            .collect();
        catalog
            .desktop_paths
            .iter()
            .flat_map(|path| [path.clone(), replace_directory(path, &reverse)])
            .collect::<Vec<_>>()
    });
    compile_layered_rules_for_profile(
        config,
        &effective,
        profile,
        &adapters,
        &installed_apps,
        defaults,
        region_overrides,
        windows_desktop_paths.as_deref(),
        custom_groups,
    )
}

async fn load_installed_apps_for_rules(
    catalog: Option<&crate::utils::application_inventory::ApplicationCatalog>,
) -> Vec<InstalledApplication> {
    #[cfg(windows)]
    {
        let _ = catalog;
        if let Some(catalog) = catalog {
            return catalog.applications.clone();
        }
        return installed_applications(false).await.unwrap_or_default();
    }
    #[cfg(target_os = "macos")]
    {
        let _ = catalog;
        let mut apps = installed_applications(false).await.unwrap_or_default();
        if let Ok(running) = running_applications().await {
            let mut index_by_key: HashMap<String, usize> = apps
                .iter()
                .enumerate()
                .map(|(idx, app)| (normalized_app_key(&app.path), idx))
                .collect();
            for app in running.applications {
                let key = normalized_app_key(&app.path);
                if let Some(&idx) = index_by_key.get(&key) {
                    if apps[idx].bundle_id.is_none() {
                        apps[idx].bundle_id = app.bundle_id;
                    }
                    apps[idx].system |= app.system;
                    apps[idx].background_service |= app.background_service;
                } else {
                    index_by_key.insert(key, apps.len());
                    apps.push(app);
                }
            }
        }
        apps
    }
    #[cfg(not(any(windows, target_os = "macos")))]
    {
        let _ = catalog;
        let _ = installed_applications(false).await;
        Vec::new()
    }
}

fn expand_rule_aliases(rules: &mut Vec<NetworkRule>, aliases: &BTreeMap<String, String>) {
    if aliases.is_empty() {
        return;
    }
    let reverse = aliases
        .iter()
        .map(|(physical, logical)| (logical.clone(), physical.clone()))
        .collect();
    let mut paired = BTreeMap::new();
    rules.retain(|rule| {
        let NetworkSelector::Application(path) = &rule.selector else {
            return true;
        };
        let logical = replace_directory(path, aliases);
        let physical = replace_directory(&logical, &reverse);
        if logical == physical {
            return true;
        }
        paired.insert(logical, (physical, rule.clone()));
        false
    });
    for (logical, (physical, rule)) in paired {
        rules.push(NetworkRule {
            selector: NetworkSelector::Application(logical),
            ..rule.clone()
        });
        rules.push(NetworkRule {
            selector: NetworkSelector::Application(physical),
            ..rule
        });
    }
}

pub(crate) fn inherited_rules(
    rules: &[NetworkRule],
    members: &std::collections::BTreeMap<String, String>,
    links: &ApplicationLinks,
    aliases: &BTreeMap<String, String>,
) -> Vec<NetworkRule> {
    let identity = |path: &str| application_key(&replace_directory(path, aliases));
    let normalized_links: ApplicationLinks = links
        .iter()
        .map(|(source, target)| (identity(source), target.as_deref().map(identity)))
        .collect();
    let mut assigned: HashSet<_> = rules
        .iter()
        .filter_map(|rule| match &rule.selector {
            NetworkSelector::Application(path) => Some(identity(path)),
            _ => None,
        })
        .collect();
    let mut inherited = Vec::new();
    for rule in rules {
        let NetworkSelector::ApplicationGroup(main) = &rule.selector else {
            continue;
        };
        let owner = identity(main);
        if normalized_links.get(&owner).is_some_and(Option::is_some) {
            continue;
        }
        let automatic = members.iter().filter_map(|(path, group)| {
            (identity(group) == owner && !normalized_links.contains_key(&identity(path))).then_some(path)
        });
        let manual = links
            .iter()
            .filter_map(|(path, target)| (target.as_deref().map(identity).as_ref() == Some(&owner)).then_some(path));
        for path in std::iter::once(main).chain(automatic).chain(manual) {
            if assigned.insert(identity(path)) {
                inherited.push(NetworkRule {
                    selector: NetworkSelector::Application(path.clone()),
                    target: rule.target.clone(),
                    fallbacks: rule.fallbacks.clone(),
                });
            }
        }
    }
    inherited
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum RuleLayer {
    Group,
    L1UserWebsite,
    L2DomesticWebsite,
    L3UserApp,
    L4PresetApp,
    L5PresetWebsite,
}

fn normalized_app_key(path: &str) -> String {
    let base = macos_application_bundle(path).unwrap_or(path).trim_end_matches('/');
    application_key(base)
}

fn process_path_regex_branch(path: &str) -> String {
    if is_chatgpt_process(path) {
        return format!("(?i:^{CHATGPT_PROCESS_PATHS}$)");
    }
    if path.starts_with('/') {
        let escaped = escape_mihomo_regex_literal(path);
        let contents = if macos_application_bundle(path) == Some(path) {
            "/Contents/.+"
        } else {
            ""
        };
        format!("^{escaped}{contents}$")
    } else {
        let escaped = escape_mihomo_regex_literal(&path.to_lowercase());
        format!("(?i:^{escaped}$)")
    }
}

fn is_excluded_system_app(app: &InstalledApplication) -> bool {
    if app.bundle_id.as_deref().is_some_and(|id| {
        id.eq_ignore_ascii_case("com.apple.Safari")
            || id.eq_ignore_ascii_case("com.apple.SafariTechnologyPreview")
            || id.eq_ignore_ascii_case("com.apple.AppStore")
    }) {
        return true;
    }
    let base = macos_application_bundle(&app.path).unwrap_or(&app.path);
    let name = base.trim_end_matches('/').rsplit('/').next().unwrap_or("");
    name.eq_ignore_ascii_case("Safari.app")
        || name.eq_ignore_ascii_case("Safari Technology Preview.app")
        || name.eq_ignore_ascii_case("App Store.app")
}

fn collect_l3_apps(user_rules: &[NetworkRule]) -> (Vec<NetworkRule>, HashSet<String>, Option<String>) {
    let chatgpt_rule = user_rules
        .iter()
        .rfind(|rule| matches!(&rule.selector, NetworkSelector::Application(path) if is_chatgpt_process(path)));
    let mut l3_rules = Vec::new();
    let mut l3_app_keys = HashSet::new();
    let mut subscription_branches = BTreeSet::new();

    for rule in user_rules {
        let NetworkSelector::Application(path) = &rule.selector else {
            continue;
        };
        if is_chatgpt_process(path) && !chatgpt_rule.is_some_and(|selected| std::ptr::eq(rule, selected)) {
            continue;
        }
        l3_app_keys.insert(normalized_app_key(path));
        if rule.target == NetworkTarget::Subscription {
            subscription_branches.insert(process_path_regex_branch(path));
        }
        l3_rules.push(rule.clone());
    }

    let exclusion_pattern = (!subscription_branches.is_empty()).then(|| {
        format!(
            "(?:{})",
            subscription_branches.into_iter().collect::<Vec<_>>().join("|")
        )
    });
    (l3_rules, l3_app_keys, exclusion_pattern)
}

fn collect_l4_preset_apps(
    installed_apps: &[InstalledApplication],
    l3_app_keys: &HashSet<String>,
    defaults: &RoutingDefaults,
    region_overrides: &BTreeMap<String, AppRegionClass>,
) -> Vec<NetworkRule> {
    let mut seen = HashSet::new();
    let mut rules = Vec::new();
    for app in installed_apps {
        let trimmed = if app.path.starts_with('/') {
            app.path.trim_end_matches('/')
        } else {
            app.path.as_str()
        };
        let selector_path = macos_application_bundle(trimmed).unwrap_or(trimmed).to_owned();
        let app_key = normalized_app_key(&selector_path);
        if l3_app_keys.contains(&app_key) || !seen.insert(app_key.clone()) {
            continue;
        }
        let preset = routing_presets::match_app_preset(app);
        let override_region = region_overrides.get(&app_key).copied();
        let effective_region = override_region.or_else(|| preset.map(|entry| entry.region_class));
        let probe_hint = preset.and_then(|entry| entry.probe_hint);
        let target = if let Some(region) = effective_region {
            routing_presets::resolve_app_preset_target(region, probe_hint, defaults)
        } else if defaults.system_background_default == SystemDefaultPolicy::Direct
            && macos_application_bundle(trimmed).is_some()
            && ((app.system && !is_excluded_system_app(app)) || app.background_service)
        {
            Some(NetworkTarget::Direct)
        } else {
            None
        };
        if let Some(target) = target {
            rules.push(NetworkRule {
                selector: NetworkSelector::Application(selector_path),
                target,
                fallbacks: None,
            });
        }
    }
    rules
}

fn collect_windows_fallback_rule(
    desktop_paths: &[String],
    l3_rules: &[NetworkRule],
    l4_rules: &[NetworkRule],
) -> String {
    let exceptions = desktop_paths
        .iter()
        .chain(
            l3_rules
                .iter()
                .chain(l4_rules.iter())
                .filter_map(|rule| match &rule.selector {
                    NetworkSelector::Application(path) => Some(path),
                    _ => None,
                }),
        )
        .map(|path| {
            if is_chatgpt_process(path) {
                CHATGPT_PROCESS_PATHS.to_owned()
            } else {
                escape_mihomo_regex_literal(&path.to_lowercase())
            }
        })
        .collect::<BTreeSet<_>>();
    let patterns = exceptions.into_iter().collect::<Vec<_>>().join("|");
    if patterns.is_empty() {
        "PROCESS-PATH-REGEX,.+,DIRECT".to_owned()
    } else {
        format!("AND,((PROCESS-PATH-REGEX,.+),(NOT,((PROCESS-PATH-REGEX,(?i)^(?:{patterns})$)))),DIRECT")
    }
}

fn append_yaml_list(config: &mut Mapping, key: &str, mut items: Vec<Value>) {
    if items.is_empty() {
        return;
    }
    if let Some(existing) = config.get_mut(key).and_then(Value::as_sequence_mut) {
        existing.append(&mut items);
    } else {
        config.insert(key.into(), Value::Sequence(items));
    }
}

fn collect_proxy_names(config: &Mapping) -> HashSet<String> {
    let mut proxy_names: HashSet<String> = ["GLOBAL".to_owned()].into();
    for key in ["proxies", "proxy-groups"] {
        if let Some(entries) = config.get(key).and_then(Value::as_sequence) {
            proxy_names.extend(
                entries
                    .iter()
                    .filter_map(|entry| entry.get("name")?.as_str().map(str::to_owned)),
            );
        }
    }
    proxy_names
}

#[allow(clippy::too_many_arguments)]
fn compile_layered_rules_for_profile(
    config: &mut Mapping,
    user_rules: &[NetworkRule],
    profile: Option<&str>,
    adapters: &[RouteAdapter],
    installed_apps: &[InstalledApplication],
    defaults: &RoutingDefaults,
    region_overrides: &BTreeMap<String, AppRegionClass>,
    windows_desktop_paths: Option<&[String]>,
    custom_groups: &[super::smart_routes::CustomSmartGroup],
) -> HashMap<String, String> {
    let mut custom_names = HashMap::new();
    let mut l1_rules = Vec::new();
    let mut l1_domains = HashSet::new();
    let mut group_rules = Vec::new();
    for rule in user_rules {
        match &rule.selector {
            NetworkSelector::Website(domain) => {
                l1_domains.insert(domain.to_ascii_lowercase());
                l1_rules.push(rule.clone());
            }
            NetworkSelector::Group { .. } => group_rules.push(rule.clone()),
            NetworkSelector::Application(_) | NetworkSelector::ApplicationGroup(_) => {}
        }
    }
    l1_rules.sort_by_key(|rule| std::cmp::Reverse(rule.selector.website_depth()));

    let (raw_l2, raw_l5) = routing_presets::preset_website_rules(defaults);
    let mut l2_rules: Vec<_> = raw_l2
        .into_iter()
        .filter(|rule| match &rule.selector {
            NetworkSelector::Website(domain) => !l1_domains.contains(&domain.to_ascii_lowercase()),
            _ => false,
        })
        .collect();
    l2_rules.sort_by_key(|rule| std::cmp::Reverse(rule.selector.website_depth()));

    let (l3_rules, l3_app_keys, l5_exclusion_pattern) = collect_l3_apps(user_rules);
    let l4_rules = collect_l4_preset_apps(installed_apps, &l3_app_keys, defaults, region_overrides);

    let mut l5_rules: Vec<_> = raw_l5
        .into_iter()
        .filter(|rule| match &rule.selector {
            NetworkSelector::Website(domain) => !l1_domains.contains(&domain.to_ascii_lowercase()),
            _ => false,
        })
        .collect();
    l5_rules.sort_by_key(|rule| std::cmp::Reverse(rule.selector.website_depth()));

    let has_proxy_groups = config
        .get("proxy-groups")
        .and_then(Value::as_sequence)
        .is_some_and(|groups| !groups.is_empty());
    let windows_fallback =
        windows_desktop_paths.filter(|_| defaults.system_background_default == SystemDefaultPolicy::Direct);
    if custom_groups.is_empty()
        && !has_proxy_groups
        && group_rules.is_empty()
        && l1_rules.is_empty()
        && l2_rules.is_empty()
        && l3_rules.is_empty()
        && l4_rules.is_empty()
        && l5_rules.is_empty()
        && windows_fallback.is_none()
    {
        return custom_names;
    }

    let staged: Vec<(RuleLayer, NetworkRule)> = group_rules
        .into_iter()
        .map(|rule| (RuleLayer::Group, rule))
        .chain(l1_rules.into_iter().map(|rule| (RuleLayer::L1UserWebsite, rule)))
        .chain(l2_rules.into_iter().map(|rule| (RuleLayer::L2DomesticWebsite, rule)))
        .chain(l3_rules.iter().cloned().map(|rule| (RuleLayer::L3UserApp, rule)))
        .chain(l4_rules.iter().cloned().map(|rule| (RuleLayer::L4PresetApp, rule)))
        .chain(l5_rules.into_iter().map(|rule| (RuleLayer::L5PresetWebsite, rule)))
        .collect();

    let expanded = super::smart_routes::expand_tagged(
        config,
        staged,
        profile,
        defaults.smart_region_fallback,
        custom_groups,
        &mut custom_names,
    );

    let mut proxy_names = collect_proxy_names(config);
    let mut bindings = HashMap::new();
    let mut checked_exits = HashMap::new();
    let mut generated_proxies = Vec::new();
    let mut generated_groups = Vec::new();
    let mut generated_rules = Vec::new();

    for (layer, rule, was_smart) in expanded {
        if rule.target == NetworkTarget::Subscription || matches!(rule.selector, NetworkSelector::Group { .. }) {
            continue;
        }
        let selector = rule.selector.mihomo_matcher();
        let mut resolve = |target: &NetworkTarget| match target {
            NetworkTarget::Direct => Some("DIRECT".to_owned()),
            NetworkTarget::Subscription => None,
            NetworkTarget::Proxy(name) if !name.contains(',') && proxy_names.contains(name) => Some(name.clone()),
            NetworkTarget::CustomGroup(id) => custom_names.get(id).cloned(),
            NetworkTarget::Proxy(_) | NetworkTarget::Smart(_) => None,
            NetworkTarget::Adapter(id) => {
                let adapter = adapters
                    .iter()
                    .find(|adapter| adapter.id == *id && adapter.online && !adapter.clash_tunnel)?;
                Some(
                    bindings
                        .entry(id.clone())
                        .or_insert_with(|| {
                            let base = format!("super-clash-adapter-{}", id.trim_matches(['{', '}']));
                            let name = reserve_proxy_name(&mut proxy_names, base);
                            generated_proxies.push(Value::Mapping(Mapping::from_iter([
                                ("name".into(), name.as_str().into()),
                                ("type".into(), "direct".into()),
                                ("udp".into(), Value::Bool(true)),
                                ("interface-name".into(), adapter.name.as_str().into()),
                            ])));
                            name
                        })
                        .clone(),
                )
            }
        };
        let has_fallbacks = rule.fallbacks.as_ref().is_some_and(|list| !list.is_empty());
        if has_fallbacks && matches!(rule.selector, NetworkSelector::Application(_)) {
            let mut seen = HashSet::new();
            let candidates: Vec<_> = rule
                .targets()
                .filter_map(&mut resolve)
                .filter(|name| {
                    !matches!(
                        name.as_str(),
                        "GLOBAL" | "PASS" | "PASS-RULE" | "REJECT" | "REJECT-DROP"
                    )
                })
                .filter(|name| seen.insert(name.clone()))
                .collect();
            // Separate rules let Mihomo continue past either a failed probe or a UDP-incompatible exit.
            for candidate in candidates {
                let group = checked_exits.entry(candidate.clone()).or_insert_with(|| {
                    let base = format!("super-clash-app-routes-{}", generated_groups.len() + 1);
                    let name = reserve_proxy_name(&mut proxy_names, base);
                    // PASS fails the probe, but Mihomo picks the first member when every probe fails.
                    generated_groups.push(Value::Mapping(Mapping::from_iter([
                        ("name".into(), name.as_str().into()),
                        ("type".into(), "fallback".into()),
                        ("proxies".into(), Value::Sequence(vec!["PASS".into(), candidate.into()])),
                        (
                            "url".into(),
                            format!("{APPLICATION_ROUTE_TEST_URL}#super-clash-application-routes").into(),
                        ),
                        ("timeout".into(), APPLICATION_ROUTE_TIMEOUT.into()),
                        ("interval".into(), 30.into()),
                        ("expected-status".into(), 200.into()),
                        ("lazy".into(), false.into()),
                        ("hidden".into(), true.into()),
                    ])));
                    name
                });
                generated_rules.push(Value::String(format!("{selector},{group}")));
            }
            continue;
        }
        let Some(target) = resolve(&rule.target) else {
            // Preserve subscription fallback when an application rule's explicit proxy was removed.
            if rule.fallbacks.is_some() && matches!(rule.selector, NetworkSelector::Application(_)) {
                continue;
            }
            let target = "REJECT".to_owned();
            if layer == RuleLayer::L5PresetWebsite
                && let Some(excluded) = &l5_exclusion_pattern
            {
                generated_rules.push(Value::String(format!(
                    "AND,(({selector}),(NOT,((PROCESS-PATH-REGEX,{excluded})))),{target}"
                )));
                continue;
            }
            generated_rules.push(Value::String(format!("{selector},{target}")));
            continue;
        };
        if layer == RuleLayer::L5PresetWebsite
            && let Some(excluded) = &l5_exclusion_pattern
        {
            generated_rules.push(Value::String(format!(
                "AND,(({selector}),(NOT,((PROCESS-PATH-REGEX,{excluded})))),{target}"
            )));
            continue;
        }
        generated_rules.push(Value::String(format!("{selector},{target}")));
        if !was_smart && matches!(rule.target, NetworkTarget::Proxy(_)) && target != "REJECT" {
            // Mihomo continues matching after a proxy that does not support UDP.
            generated_rules.push(Value::String(format!("{selector},REJECT")));
        }
    }

    append_yaml_list(config, "proxies", generated_proxies);
    append_yaml_list(config, "proxy-groups", generated_groups);

    if generated_rules.is_empty() && windows_fallback.is_none() {
        return custom_names;
    }
    if let Some(desktop_paths) = windows_fallback {
        generated_rules.push(collect_windows_fallback_rule(desktop_paths, &l3_rules, &l4_rules).into());
    }
    if let Some(upstream) = config.get("rules").and_then(Value::as_sequence) {
        generated_rules.extend(upstream.iter().cloned());
    } else {
        generated_rules.push("MATCH,DIRECT".into());
    }
    config.insert("rules".into(), Value::Sequence(generated_rules));
    custom_names
}

#[cfg(test)]
fn compile_layered_rules(
    config: &mut Mapping,
    user_rules: &[NetworkRule],
    adapters: &[RouteAdapter],
    installed_apps: &[InstalledApplication],
    defaults: &RoutingDefaults,
    region_overrides: &BTreeMap<String, AppRegionClass>,
    windows_desktop_paths: Option<&[String]>,
) {
    compile_layered_rules_for_profile(
        config,
        user_rules,
        None,
        adapters,
        installed_apps,
        defaults,
        region_overrides,
        windows_desktop_paths,
        &[],
    );
}

#[cfg(test)]
fn compile_rules(config: &mut Mapping, rules: &[NetworkRule], adapters: &[RouteAdapter], installed: Option<&[String]>) {
    let defaults = RoutingDefaults {
        preset_domestic_apps_direct: false,
        preset_domestic_websites_direct: false,
        preset_ai_smart: false,
        preset_overseas_independent_smart: false,
        system_background_default: SystemDefaultPolicy::Direct,
        ..Default::default()
    };
    compile_layered_rules(config, rules, adapters, &[], &defaults, &BTreeMap::new(), installed);
}

pub(super) fn reserve_proxy_name(names: &mut HashSet<String>, base: String) -> String {
    let mut name = base.clone();
    let mut suffix = 1;
    while !names.insert(name.clone()) {
        name = format!("{base}-{suffix}");
        suffix += 1;
    }
    name
}

#[cfg(windows)]
pub(crate) fn list_route_adapters() -> Result<Vec<RouteAdapter>> {
    use std::{ffi::CStr, ptr, slice};
    use windows_sys::Win32::{
        Foundation::ERROR_BUFFER_OVERFLOW,
        NetworkManagement::{
            IpHelper::{GetAdaptersAddresses, GetIfEntry2, IP_ADAPTER_ADDRESSES_LH, MIB_IF_ROW2},
            Ndis::IfOperStatusUp,
        },
        Networking::WinSock::AF_UNSPEC,
    };

    let mut size = 15_000u32;
    for _ in 0..3 {
        let mut buffer = vec![0usize; (size as usize).div_ceil(size_of::<usize>())];
        let mut adapter = buffer.as_mut_ptr().cast::<IP_ADAPTER_ADDRESSES_LH>();
        // The aligned buffer holds the entire Windows adapter list and all strings it points to.
        let status = unsafe { GetAdaptersAddresses(AF_UNSPEC.into(), 0, ptr::null(), adapter, &mut size) };
        if status == ERROR_BUFFER_OVERFLOW {
            continue;
        }
        if status != 0 {
            bail!("Windows adapter enumeration failed ({status})");
        }
        let mut result = Vec::new();
        // Windows returns a terminated linked list and terminated strings within the live buffer.
        unsafe {
            while let Some(row) = adapter.as_ref() {
                adapter = row.Next;
                if row.IfType == 24 || row.AdapterName.is_null() || row.FriendlyName.is_null() {
                    continue;
                }
                let id = CStr::from_ptr(row.AdapterName.cast()).to_string_lossy().into_owned();
                let wide = |ptr: *const u16| {
                    let len = (0..).take_while(|&index| *ptr.add(index) != 0).count();
                    String::from_utf16_lossy(slice::from_raw_parts(ptr, len))
                };
                let name = wide(row.FriendlyName);
                if !name.eq_ignore_ascii_case(TUN_DEVICE) {
                    let description = if row.Description.is_null() {
                        String::new()
                    } else {
                        wide(row.Description)
                    };
                    let mut interface = MIB_IF_ROW2 {
                        InterfaceLuid: row.Luid,
                        ..Default::default()
                    };
                    if GetIfEntry2(&mut interface) != 0 {
                        continue;
                    }
                    let flags = interface.InterfaceAndOperStatusFlags._bitfield;
                    let clash_tunnel = description.contains("Meta Tunnel");
                    // NDIS filter modules and endpoint interfaces cannot serve as outbound adapters.
                    if !clash_tunnel && (flags & 0x82 != 0 || description.starts_with("WAN Miniport")) {
                        continue;
                    }
                    result.push(RouteAdapter {
                        id,
                        name,
                        online: row.OperStatus == IfOperStatusUp && !row.FirstUnicastAddress.is_null(),
                        clash_tunnel,
                        physical: flags & 1 != 0,
                    });
                }
            }
        }
        result.sort_by(|first, second| first.id.cmp(&second.id));
        return Ok(result);
    }
    bail!("Windows adapter information was changing; try again")
}

#[cfg(not(windows))]
pub(crate) fn list_route_adapters() -> Result<Vec<RouteAdapter>> {
    Ok(Vec::new())
}

#[cfg(test)]
#[allow(
    clippy::unwrap_used,
    clippy::expect_used,
    reason = "test fixtures and assertions fail by panicking"
)]
mod tests {
    use super::*;

    #[cfg(target_os = "macos")]
    #[test]
    fn macos_application_rule_matches_the_bundle_and_its_helpers_after_website_rules() {
        let bundle = "/Applications/Test (Work), Inc.app";
        let helper = format!("{bundle}/Contents/Frameworks/Helper.app/Contents/MacOS/Helper");
        let application = NetworkSelector::Application(helper.clone()).normalized().unwrap();
        assert_eq!(application, NetworkSelector::Application(bundle.into()));
        assert!(
            NetworkSelector::Application("relative.app".into())
                .normalized()
                .is_err()
        );

        let rules = [
            NetworkRule {
                selector: application,
                target: NetworkTarget::Direct,
                fallbacks: None,
            },
            NetworkRule {
                selector: NetworkSelector::Website("test.example".into()),
                target: NetworkTarget::Direct,
                fallbacks: None,
            },
        ];
        let mut config = Mapping::new();
        compile_rules(&mut config, &rules, &[], None);
        assert_eq!(config["rules"][0], "DOMAIN-SUFFIX,test.example,DIRECT");
        let rule = config["rules"][1].as_str().unwrap();
        let pattern = rule
            .strip_prefix("PROCESS-PATH-REGEX,")
            .unwrap()
            .strip_suffix(",DIRECT")
            .unwrap();
        assert!(!pattern.contains(','));
        let matcher = regex::Regex::new(pattern).unwrap();
        assert!(matcher.is_match(&format!("{bundle}/Contents/MacOS/Test")));
        assert!(matcher.is_match(&helper));
        assert!(!matcher.is_match(&format!("{bundle}.old/Contents/MacOS/Test")));
    }

    #[test]
    fn relocated_application_uses_the_same_explicit_rule_for_both_paths() {
        let logical = r"c:\apps\viewer\";
        let physical = r"d:\moved\viewer\";
        let aliases = BTreeMap::from([(physical.into(), logical.into())]);
        let main = format!("{logical}viewer.exe");
        let relocated = format!("{physical}viewer.exe");
        let mut rules = vec![
            NetworkRule {
                selector: NetworkSelector::ApplicationGroup(main.clone()),
                target: NetworkTarget::Direct,
                fallbacks: None,
            },
            NetworkRule {
                selector: NetworkSelector::Application(relocated.clone()),
                target: NetworkTarget::Subscription,
                fallbacks: None,
            },
        ];
        assert!(inherited_rules(&rules, &BTreeMap::new(), &ApplicationLinks::new(), &aliases).is_empty());
        rules.remove(0);
        expand_rule_aliases(&mut rules, &aliases);
        assert_eq!(
            rules
                .iter()
                .map(|rule| (&rule.selector, &rule.target))
                .collect::<Vec<_>>(),
            vec![
                (&NetworkSelector::Application(main), &NetworkTarget::Subscription),
                (&NetworkSelector::Application(relocated), &NetworkTarget::Subscription),
            ]
        );
    }

    #[test]
    fn application_group_defaults_cover_new_members_and_preserve_overrides() -> Result<()> {
        use std::collections::BTreeMap;
        let main = r"C:\Apps\Viewer\Viewer.exe";
        let server = r"C:\Apps\Viewer\bin\ViewerServer.exe";
        let explicit = r"C:\Apps\Viewer\bin\Worker.exe";
        let split = r"C:\Apps\Viewer\bin\Standalone.exe";
        let custom = r"C:\Extras\ViewerHelper.exe";
        let new = r"C:\Apps\Viewer\bin\NewHelper.exe";
        let owner = application_key(main);
        let raw = vec![
            NetworkRule {
                selector: NetworkSelector::Application(explicit.into()),
                target: NetworkTarget::Subscription,
                fallbacks: None,
            },
            NetworkRule {
                selector: NetworkSelector::ApplicationGroup(main.into()),
                target: NetworkTarget::Direct,
                fallbacks: None,
            },
        ];
        let mut members: BTreeMap<String, String> = [server, explicit, split]
            .into_iter()
            .map(|path| (path.into(), owner.clone()))
            .collect();
        let links = ApplicationLinks::from([(application_key(split), None), (custom.into(), Some(owner.clone()))]);
        let mut expected = vec![main, server, custom];
        let selectors = |members: &BTreeMap<String, String>| {
            inherited_rules(&raw, members, &links, &BTreeMap::new())
                .into_iter()
                .map(|rule| rule.selector)
                .collect::<Vec<_>>()
        };
        assert_eq!(
            selectors(&members),
            expected
                .iter()
                .map(|path| NetworkSelector::Application((*path).into()))
                .collect::<Vec<_>>()
        );
        members.insert(new.into(), owner);
        expected.insert(1, new);
        let mut effective = vec![raw[0].clone()];
        effective.extend(inherited_rules(&raw, &members, &links, &BTreeMap::new()));
        assert_eq!(effective.len(), expected.len() + 1);
        let mut config = Mapping::new();
        compile_rules(&mut config, &effective, &[], Some(&[main.into()]));
        let yaml = serde_yaml_ng::to_string(&config)?;
        for path in expected {
            assert!(yaml.contains(&format!("PROCESS-PATH,{path},DIRECT")));
        }
        assert!(!yaml.contains(&format!("PROCESS-PATH,{explicit},DIRECT")));
        assert!(!yaml.contains(&format!("PROCESS-PATH,{split},DIRECT")));
        assert!(config.get("rules").unwrap().as_sequence().unwrap().iter().any(|rule| {
            rule.as_str()
                .is_some_and(|rule| rule.contains(r"worker\.exe") && rule.ends_with(",DIRECT"))
        }));
        Ok(())
    }

    #[tokio::test]
    async fn mixed_port_rules_are_loaded_with_tun_disabled() -> Result<()> {
        let mut config = serde_yaml_ng::from_str::<Mapping>(
            "mode: rule\nmixed-port: 17897\ntun: {enable: false}\nrules: ['MATCH,DIRECT']",
        )?;
        let rules = [
            NetworkRule {
                selector: NetworkSelector::Application(r"C:\Tools\app.exe".into()),
                target: NetworkTarget::Direct,
                fallbacks: None,
            },
            NetworkRule {
                selector: NetworkSelector::Website("example.com".into()),
                target: NetworkTarget::Direct,
                fallbacks: None,
            },
        ];
        let defaults = RoutingDefaults {
            preset_domestic_apps_direct: false,
            preset_domestic_websites_direct: false,
            preset_ai_smart: false,
            preset_overseas_independent_smart: false,
            system_background_default: SystemDefaultPolicy::Subscription,
            ..Default::default()
        };
        apply_network_rules(
            &mut config,
            &rules,
            None,
            &ApplicationLinks::new(),
            &defaults,
            &BTreeMap::new(),
            &[],
        )
        .await;
        assert!(is_rule_mode(&config));
        assert_eq!(config["tun"]["enable"], false);
        assert_eq!(config["find-process-mode"], "always");
        assert_eq!(config["rules"][0], "DOMAIN-SUFFIX,example.com,DIRECT");
        assert_eq!(config["rules"][1], r"PROCESS-PATH,C:\Tools\app.exe,DIRECT");
        Ok(())
    }

    #[test]
    fn chatgpt_and_bundled_codex_share_the_latest_route_and_subscription_default() -> Result<()> {
        let main = r"C:\Program Files\WindowsApps\OpenAI.Codex_1.0.0.0_x64__2p2nqsd0c76g0\app\ChatGPT.exe";
        let helper = r"C:\Program Files\WindowsApps\OpenAI.Codex_2.0.0.0_x64__2p2nqsd0c76g0\app\resources\codex.exe";
        let standalone = r"C:\Tools\codex.exe";
        let main_selector = NetworkSelector::Application(main.into());
        let helper_selector = NetworkSelector::Application(helper.into());
        assert!(main_selector.matches(&helper_selector));
        assert!(!main_selector.matches(&NetworkSelector::Application(standalone.into())));

        let test_config = "rules: ['MATCH,DIRECT']";
        let installed = [main.into()];
        let mut config = serde_yaml_ng::from_str::<Mapping>(test_config)?;
        compile_rules(&mut config, &[], &[], Some(&installed));
        assert!(
            config["rules"][0]
                .as_str()
                .unwrap_or_default()
                .contains(CHATGPT_PROCESS_PATHS)
        );

        let mut rules = [
            NetworkRule {
                selector: main_selector.clone(),
                target: NetworkTarget::Direct,
                fallbacks: None,
            },
            NetworkRule {
                selector: helper_selector,
                target: NetworkTarget::Subscription,
                fallbacks: None,
            },
        ];
        let mut config = serde_yaml_ng::from_str::<Mapping>(test_config)?;
        compile_rules(&mut config, &rules, &[], Some(&installed));
        assert_eq!(config["rules"].as_sequence().map(Vec::len), Some(2));

        rules.reverse();
        let mut config = serde_yaml_ng::from_str::<Mapping>(test_config)?;
        compile_rules(&mut config, &rules, &[], Some(&installed));
        assert_eq!(config["rules"][0], format!("{},DIRECT", main_selector.mihomo_matcher()));
        Ok(())
    }

    #[test]
    fn background_default_keeps_installed_and_explicit_subscription_paths_out() -> Result<()> {
        let mut config = serde_yaml_ng::from_str::<Mapping>("rules: ['MATCH,DIRECT']")?;
        let installed = [r"C:\Apps (x86)\browser.exe".into()];
        let rules = [NetworkRule {
            selector: NetworkSelector::Application(r"C:\Tools\client.exe".into()),
            target: NetworkTarget::Subscription,
            fallbacks: None,
        }];
        compile_rules(&mut config, &rules, &[], Some(&installed));
        assert_eq!(
            config["rules"][0],
            r"AND,((PROCESS-PATH-REGEX,.+),(NOT,((PROCESS-PATH-REGEX,(?i)^(?:c:\\apps \x28x86\x29\\browser\.exe|c:\\tools\\client\.exe)$)))),DIRECT"
        );
        assert_eq!(config["rules"][1], "MATCH,DIRECT");
        Ok(())
    }

    #[test]
    fn specific_website_wins_and_an_offline_adapter_keeps_its_rule() -> Result<()> {
        let mut config = serde_yaml_ng::from_str::<Mapping>("rules: ['MATCH,DIRECT']")?;
        let rules = [
            NetworkRule {
                selector: NetworkSelector::Application(r"C:\Tools\app.exe".into()),
                target: NetworkTarget::Adapter("{test}".into()),
                fallbacks: None,
            },
            NetworkRule {
                selector: NetworkSelector::Website("example.com".into()),
                target: NetworkTarget::Direct,
                fallbacks: None,
            },
            NetworkRule {
                selector: NetworkSelector::Website("https://Docs.Example.com/path".into()).normalized()?,
                target: NetworkTarget::Adapter("{test}".into()),
                fallbacks: None,
            },
        ];
        let mut adapter = RouteAdapter {
            id: "{test}".into(),
            name: "VPN".into(),
            online: false,
            clash_tunnel: false,
            physical: false,
        };
        compile_rules(&mut config, &rules, std::slice::from_ref(&adapter), None);
        let effective = config["rules"].as_sequence().cloned().unwrap_or_default();
        assert_eq!(
            effective,
            [
                "DOMAIN-SUFFIX,docs.example.com,REJECT",
                "DOMAIN-SUFFIX,example.com,DIRECT",
                r"PROCESS-PATH,C:\Tools\app.exe,REJECT",
                "MATCH,DIRECT"
            ]
            .into_iter()
            .map(Value::from)
            .collect::<Vec<_>>(),
        );

        adapter.online = true;
        let mut config = serde_yaml_ng::from_str::<Mapping>("rules: ['MATCH,DIRECT']")?;
        compile_rules(&mut config, &rules, &[adapter], None);
        assert_eq!(config["proxies"][0]["interface-name"], "VPN");
        assert_eq!(
            config["rules"][0],
            "DOMAIN-SUFFIX,docs.example.com,super-clash-adapter-test"
        );
        assert_eq!(config["proxies"].as_sequence().map(Vec::len), Some(1));
        Ok(())
    }

    #[test]
    fn ordered_application_routes_skip_missing_exits_and_keep_subscription_rules() -> Result<()> {
        let mut config = serde_yaml_ng::from_str::<Mapping>(
            "proxies: [{name: fast}, {name: slow}]\nrules: ['DOMAIN,example.com,fast', 'MATCH,slow']",
        )?;
        let rules: Vec<NetworkRule> = serde_yaml_ng::from_str(
            r"
- selector: { kind: application, value: 'C:\Tools\priority.exe' }
  target: { kind: proxy, value: missing }
  fallbacks: [{ kind: proxy, value: fast }, { kind: adapter, value: vpn }, { kind: proxy, value: slow }]
- selector: { kind: application, value: 'C:\Tools\unavailable.exe' }
  target: { kind: proxy, value: missing }
  fallbacks: []
- selector: { kind: application, value: 'C:\Tools\shared.exe' }
  target: { kind: proxy, value: fast }
  fallbacks: []
- selector: { kind: application, value: 'C:\Tools\legacy.exe' }
  target: { kind: direct }
",
        )?;
        let adapters = [RouteAdapter {
            id: "vpn".into(),
            name: "VPN".into(),
            online: true,
            clash_tunnel: false,
            physical: false,
        }];
        compile_rules(&mut config, &rules, &adapters, None);
        let groups = config["proxy-groups"].as_sequence().expect("generated fallback groups");
        let members: Vec<_> = groups.iter().map(|group| group["proxies"].clone()).collect();
        assert_eq!(
            members,
            serde_yaml_ng::from_str::<Vec<Value>>("[[PASS, fast], [PASS, super-clash-adapter-vpn], [PASS, slow]]")?
        );
        assert_eq!(config["proxy-groups"][0]["timeout"].as_u64(), Some(2_000));
        assert_eq!(
            config["rules"],
            serde_yaml_ng::from_str::<Value>(
                r"[
                    'PROCESS-PATH,C:\Tools\priority.exe,super-clash-app-routes-1',
                    'PROCESS-PATH,C:\Tools\priority.exe,super-clash-app-routes-2',
                    'PROCESS-PATH,C:\Tools\priority.exe,super-clash-app-routes-3',
                    'PROCESS-PATH,C:\Tools\shared.exe,fast',
                    'PROCESS-PATH,C:\Tools\shared.exe,REJECT',
                    'PROCESS-PATH,C:\Tools\legacy.exe,DIRECT',
                    'DOMAIN,example.com,fast',
                    'MATCH,slow'
                ]"
            )?
        );
        Ok(())
    }

    #[test]
    fn six_layer_precedence_protects_domestic_sites_user_apps_and_subscription_exclusions() {
        use super::super::smart_routes::{SmartProbe, SmartRoute};
        use super::super::verge::{AppRegionClass, RoutingDefaults};
        use crate::utils::application_inventory::InstalledApplication;

        let mut config = serde_yaml_ng::from_str::<Mapping>(
            "proxies:\n  - {name: 'US-01', type: http}\n  - {name: 'US-SanJose', type: http}\n  - {name: '🇯🇵 JP-01', type: http}\nrules:\n  - 'MATCH,US-01'\n",
        )
        .unwrap();
        let installed = vec![
            InstalledApplication {
                name: "WeChat".into(),
                path: "/Applications/WeChat.app".into(),
                bundle_id: Some("com.tencent.xinWeChat".into()),
                ..Default::default()
            },
            InstalledApplication {
                name: "ChatGPT".into(),
                path: "/Applications/ChatGPT.app".into(),
                bundle_id: Some("com.openai.chat".into()),
                ..Default::default()
            },
            InstalledApplication {
                name: "Google Chrome".into(),
                path: "/Applications/Google Chrome.app".into(),
                bundle_id: Some("com.google.Chrome".into()),
                ..Default::default()
            },
            InstalledApplication {
                name: "CustomCN".into(),
                path: "/Applications/CustomCN.app".into(),
                ..Default::default()
            },
            InstalledApplication {
                name: "Finder".into(),
                path: "/System/Library/CoreServices/Finder.app".into(),
                system: true,
                ..Default::default()
            },
        ];
        let rules = vec![
            // L1: user manually overrides taobao.com to JP-01
            NetworkRule {
                selector: NetworkSelector::Website("taobao.com".into()),
                target: NetworkTarget::Proxy("🇯🇵 JP-01".into()),
                fallbacks: None,
            },
            // L3: user pins Chrome to Smart(noHk)
            NetworkRule {
                selector: NetworkSelector::Application("/Applications/Google Chrome.app".into()),
                target: NetworkTarget::Smart(SmartRoute {
                    region: "noHk".into(),
                    probe: SmartProbe::Web,
                    allow_fallback: false,
                }),
                fallbacks: None,
            },
            // L3: user explicitly sets ChatGPT.app to Subscription (must bypass L5 chatgpt.com)
            NetworkRule {
                selector: NetworkSelector::Application("/Applications/ChatGPT.app".into()),
                target: NetworkTarget::Subscription,
                fallbacks: None,
            },
        ];
        let overrides = BTreeMap::from([(application_key("/Applications/CustomCN.app"), AppRegionClass::Domestic)]);
        let defaults = RoutingDefaults::default();
        compile_layered_rules(&mut config, &rules, &[], &installed, &defaults, &overrides, None);
        let out: Vec<&str> = config["rules"]
            .as_sequence()
            .unwrap()
            .iter()
            .filter_map(Value::as_str)
            .collect();

        // L1 taobao.com -> JP-01 appears before L2 domestic preset (e.g. bilibili.com -> DIRECT)
        let pos_l1 = out
            .iter()
            .position(|r| r.contains("DOMAIN-SUFFIX,taobao.com,🇯🇵 JP-01"))
            .unwrap();
        let pos_l2 = out
            .iter()
            .position(|r| r.contains("DOMAIN-SUFFIX,bilibili.com,DIRECT"))
            .unwrap();
        // L2 domestic preset appears before L3 Chrome smart rule
        let pos_l3_chrome = out
            .iter()
            .position(|r| r.contains("Google Chrome") && r.contains("Smart · Web · Exclude HK"))
            .unwrap();
        // L4 WeChat & CustomCN (via region override) & Finder (/System/) -> DIRECT appear after L3
        let pos_l4_wechat = out
            .iter()
            .position(|r| r.contains("WeChat") && r.ends_with(",DIRECT"))
            .unwrap();
        let pos_l4_custom = out
            .iter()
            .position(|r| r.contains("CustomCN") && r.ends_with(",DIRECT"))
            .unwrap();
        let pos_l4_finder = out
            .iter()
            .position(|r| r.contains("Finder") && r.ends_with(",DIRECT"))
            .unwrap();
        // L5 chatgpt.com excludes ChatGPT.app because user set ChatGPT.app to Subscription at L3
        let pos_l5_gpt = out
            .iter()
            .position(|r| {
                r.contains("DOMAIN-SUFFIX,chatgpt.com")
                    && r.contains("NOT,((PROCESS-PATH-REGEX")
                    && r.contains("ChatGPT")
            })
            .unwrap();
        let pos_l6 = out.iter().position(|r| *r == "MATCH,US-01").unwrap();

        assert!(pos_l1 < pos_l2 && pos_l2 < pos_l3_chrome);
        assert!(pos_l3_chrome < pos_l4_wechat && pos_l3_chrome < pos_l4_custom && pos_l3_chrome < pos_l4_finder);
        assert!(pos_l4_wechat < pos_l5_gpt && pos_l5_gpt < pos_l6);
        // macOS never emits blanket NOT(installed) DIRECT rule that breaks git/curl/claude CLI
        assert!(!out.iter().any(|r| r.starts_with("AND,((PROCESS-PATH-REGEX,.+),(NOT")));
    }

    #[test]
    fn preset_ai_app_degrades_gracefully_without_us_nodes_and_never_emits_reject() {
        use super::super::verge::RoutingDefaults;
        use crate::utils::application_inventory::InstalledApplication;

        let mut config = serde_yaml_ng::from_str::<Mapping>(
            "proxies:\n  - {name: '🇯🇵 JP-01', type: http}\nrules:\n  - 'MATCH,🇯🇵 JP-01'\n",
        )
        .unwrap();
        let installed = vec![InstalledApplication {
            name: "Claude".into(),
            path: "/Applications/Claude.app".into(),
            bundle_id: Some("com.anthropic.claudefordesktop".into()),
            ..Default::default()
        }];
        compile_layered_rules(
            &mut config,
            &[],
            &[],
            &installed,
            &RoutingDefaults::default(),
            &BTreeMap::new(),
            None,
        );
        let out: Vec<&str> = config["rules"]
            .as_sequence()
            .unwrap()
            .iter()
            .filter_map(Value::as_str)
            .collect();
        assert!(!out.iter().any(|r| r.ends_with(",REJECT")));
        assert!(
            out.iter()
                .any(|r| r.contains("Claude") && r.contains("Smart · Claude · Exclude HK"))
        );
    }

    #[test]
    fn website_default_smart_probe_sanitizes_app_rules_without_reject() {
        use super::super::smart_routes::SmartProbe;
        use super::super::verge::{AppRegionClass, RoutingDefaults};
        use crate::utils::application_inventory::InstalledApplication;

        let mut config = serde_yaml_ng::from_str::<Mapping>(
            "proxies:\n  - {name: 'US-01', type: http}\nrules:\n  - 'MATCH,US-01'\n",
        )
        .unwrap();
        let installed = vec![
            InstalledApplication {
                name: "Claude".into(),
                path: "/Applications/Claude.app".into(),
                bundle_id: Some("com.anthropic.claudefordesktop".into()),
                ..Default::default()
            },
            InstalledApplication {
                name: "Telegram".into(),
                path: "/Applications/Telegram.app".into(),
                bundle_id: Some("ru.keepcoder.Telegram".into()),
                ..Default::default()
            },
            InstalledApplication {
                name: "CustomAI".into(),
                path: "/Applications/CustomAI.app".into(),
                ..Default::default()
            },
        ];
        let overrides = BTreeMap::from([(application_key("/Applications/CustomAI.app"), AppRegionClass::Ai)]);
        let defaults = RoutingDefaults {
            auto_ai_probe: false,
            default_smart_probe: SmartProbe::Website,
            preset_overseas_independent_smart: true,
            ..Default::default()
        };
        compile_layered_rules(&mut config, &[], &[], &installed, &defaults, &overrides, None);
        let out: Vec<&str> = config["rules"]
            .as_sequence()
            .unwrap()
            .iter()
            .filter_map(Value::as_str)
            .collect();
        assert!(!out.iter().any(|r| r.ends_with(",REJECT")));
        assert!(
            out.iter()
                .any(|r| r.contains("Claude") && r.contains("Smart · Web · US only"))
        );
        assert!(
            out.iter()
                .any(|r| r.contains("Telegram") && r.contains("Smart · Web · US only"))
        );
        assert!(
            out.iter()
                .any(|r| r.contains("CustomAI") && r.contains("Smart · Web · US only"))
        );
    }

    #[test]
    fn l5_subscription_exclusion_escapes_special_chars_and_omits_not_when_empty() {
        use super::super::verge::RoutingDefaults;

        let mut plain_config = serde_yaml_ng::from_str::<Mapping>(
            "proxies:\n  - {name: 'US-01', type: http}\nrules:\n  - 'MATCH,US-01'\n",
        )
        .unwrap();
        compile_layered_rules(
            &mut plain_config,
            &[],
            &[],
            &[],
            &RoutingDefaults::default(),
            &BTreeMap::new(),
            None,
        );
        let plain_rules: Vec<&str> = plain_config["rules"]
            .as_sequence()
            .unwrap()
            .iter()
            .filter_map(Value::as_str)
            .collect();
        assert!(plain_rules.contains(&"DOMAIN-SUFFIX,chatgpt.com,Smart · ChatGPT · US only"));
        assert!(!plain_rules.iter().any(|r| r.contains("NOT,((PROCESS-PATH-REGEX")));

        let mut excluded_config = serde_yaml_ng::from_str::<Mapping>(
            "proxies:\n  - {name: 'US-01', type: http}\nrules:\n  - 'MATCH,US-01'\n",
        )
        .unwrap();
        let special_bundle = "/Applications/Test (Work), Inc.app";
        let rules = vec![
            NetworkRule {
                selector: NetworkSelector::Application("/Applications/ChatGPT.app".into()),
                target: NetworkTarget::Subscription,
                fallbacks: None,
            },
            NetworkRule {
                selector: NetworkSelector::Application(special_bundle.into()),
                target: NetworkTarget::Subscription,
                fallbacks: None,
            },
        ];
        compile_layered_rules(
            &mut excluded_config,
            &rules,
            &[],
            &[],
            &RoutingDefaults::default(),
            &BTreeMap::new(),
            None,
        );
        let out: Vec<&str> = excluded_config["rules"]
            .as_sequence()
            .unwrap()
            .iter()
            .filter_map(Value::as_str)
            .collect();
        let gpt_rule = out
            .iter()
            .find(|r| r.starts_with("AND,((DOMAIN-SUFFIX,chatgpt.com),(NOT,((PROCESS-PATH-REGEX,"))
            .expect("L5 chatgpt.com should wrap L3 Subscription apps in NOT");
        let pattern = gpt_rule
            .strip_prefix("AND,((DOMAIN-SUFFIX,chatgpt.com),(NOT,((PROCESS-PATH-REGEX,")
            .unwrap()
            .strip_suffix(")))),Smart · ChatGPT · US only")
            .unwrap();
        assert!(!pattern.contains(','));
        let matcher = regex::Regex::new(pattern).unwrap();
        assert!(matcher.is_match("/Applications/ChatGPT.app/Contents/MacOS/ChatGPT"));
        assert!(matcher.is_match(&format!("{special_bundle}/Contents/MacOS/Test")));
        assert!(!matcher.is_match("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"));
    }

    #[test]
    fn macos_system_direct_excludes_safari_and_app_store_and_honors_policy_toggle() {
        use super::super::verge::{RoutingDefaults, SystemDefaultPolicy};
        use crate::utils::application_inventory::InstalledApplication;

        let installed = vec![
            InstalledApplication {
                name: "Safari".into(),
                path: "/System/Applications/Safari.app".into(),
                bundle_id: Some("com.apple.Safari".into()),
                system: true,
                ..Default::default()
            },
            InstalledApplication {
                name: "App Store".into(),
                path: "/System/Applications/App Store.app".into(),
                bundle_id: Some("com.apple.AppStore".into()),
                system: true,
                ..Default::default()
            },
            InstalledApplication {
                name: "HelperAgent".into(),
                path: "/Applications/HelperAgent.app".into(),
                background_service: true,
                ..Default::default()
            },
            InstalledApplication {
                name: "Finder".into(),
                path: "/System/Library/CoreServices/Finder.app".into(),
                system: true,
                ..Default::default()
            },
        ];

        let mut direct_cfg = serde_yaml_ng::from_str::<Mapping>(
            "proxies:\n  - {name: 'US-01', type: http}\nrules:\n  - 'MATCH,US-01'\n",
        )
        .unwrap();
        compile_layered_rules(
            &mut direct_cfg,
            &[],
            &[],
            &installed,
            &RoutingDefaults::default(),
            &BTreeMap::new(),
            None,
        );
        let direct_rules: Vec<&str> = direct_cfg["rules"]
            .as_sequence()
            .unwrap()
            .iter()
            .filter_map(Value::as_str)
            .collect();
        assert!(!direct_rules.iter().any(|r| r.contains("Safari")));
        assert!(!direct_rules.iter().any(|r| r.contains("App Store")));
        assert!(
            direct_rules
                .iter()
                .any(|r| r.contains("HelperAgent") && r.ends_with(",DIRECT"))
        );
        assert!(
            direct_rules
                .iter()
                .any(|r| r.contains("Finder") && r.ends_with(",DIRECT"))
        );
        assert!(
            !direct_rules
                .iter()
                .any(|r| r.starts_with("AND,((PROCESS-PATH-REGEX,.+)"))
        );

        let mut sub_cfg = serde_yaml_ng::from_str::<Mapping>(
            "proxies:\n  - {name: 'US-01', type: http}\nrules:\n  - 'MATCH,US-01'\n",
        )
        .unwrap();
        let sub_defaults = RoutingDefaults {
            system_background_default: SystemDefaultPolicy::Subscription,
            ..Default::default()
        };
        compile_layered_rules(
            &mut sub_cfg,
            &[],
            &[],
            &installed,
            &sub_defaults,
            &BTreeMap::new(),
            None,
        );
        let sub_rules: Vec<&str> = sub_cfg["rules"]
            .as_sequence()
            .unwrap()
            .iter()
            .filter_map(Value::as_str)
            .collect();
        assert!(!sub_rules.iter().any(|r| r.contains("HelperAgent")));
        assert!(!sub_rules.iter().any(|r| r.contains("Finder")));
    }

    #[test]
    fn macos_system_direct_never_emits_direct_for_non_bundle_cli_or_daemons() {
        use super::super::verge::RoutingDefaults;
        use crate::utils::application_inventory::InstalledApplication;

        let installed = vec![
            InstalledApplication {
                name: "git".into(),
                path: "/usr/bin/git".into(),
                system: true,
                ..Default::default()
            },
            InstalledApplication {
                name: "claude".into(),
                path: "/opt/homebrew/bin/claude".into(),
                background_service: true,
                ..Default::default()
            },
            InstalledApplication {
                name: "nsurlsessiond".into(),
                path: "/usr/libexec/nsurlsessiond".into(),
                system: true,
                background_service: true,
                ..Default::default()
            },
            InstalledApplication {
                name: "Finder".into(),
                path: "/System/Library/CoreServices/Finder.app".into(),
                system: true,
                ..Default::default()
            },
        ];

        let mut config = serde_yaml_ng::from_str::<Mapping>(
            "proxies:\n  - {name: 'US-01', type: http}\nrules:\n  - 'MATCH,US-01'\n",
        )
        .unwrap();
        compile_layered_rules(
            &mut config,
            &[],
            &[],
            &installed,
            &RoutingDefaults::default(),
            &BTreeMap::new(),
            None,
        );
        let rules: Vec<&str> = config["rules"]
            .as_sequence()
            .unwrap()
            .iter()
            .filter_map(Value::as_str)
            .collect();
        assert!(!rules.iter().any(|r| r.contains("/usr/bin/git")));
        assert!(!rules.iter().any(|r| r.contains("/opt/homebrew/bin/claude")));
        assert!(!rules.iter().any(|r| r.contains("/usr/libexec/nsurlsessiond")));
        assert!(
            rules
                .iter()
                .any(|r| r.contains(r"Finder\.app") && r.ends_with(",DIRECT"))
        );
    }

    #[test]
    fn compile_layered_rules_pre_injects_quick_smart_groups_even_without_smart_rules() {
        use super::super::verge::{RoutingDefaults, SystemDefaultPolicy};

        let mut config = serde_yaml_ng::from_str::<Mapping>(
            "proxies:\n  - {name: 'US-01', type: http}\n  - {name: '🇸🇬 SG-01', type: http}\nproxy-groups:\n  - {name: Main, type: select, proxies: [US-01], include-all: true}\n",
        )
        .unwrap();
        let defaults = RoutingDefaults {
            preset_domestic_apps_direct: false,
            preset_domestic_websites_direct: false,
            preset_ai_smart: false,
            preset_overseas_independent_smart: false,
            system_background_default: SystemDefaultPolicy::Subscription,
            ..Default::default()
        };
        compile_layered_rules(&mut config, &[], &[], &[], &defaults, &BTreeMap::new(), None);
        let main_proxies: Vec<&str> = config["proxy-groups"][0]["proxies"]
            .as_sequence()
            .unwrap()
            .iter()
            .filter_map(Value::as_str)
            .collect();
        assert!(main_proxies.contains(&"Smart · Web · Exclude HK"));
        assert!(main_proxies.contains(&"Smart · Web · US only"));
        assert!(main_proxies.contains(&"Smart · Web · All"));
        assert!(main_proxies.contains(&"Smart · Web · SG only"));
        assert!(main_proxies.contains(&"US-01"));
        assert_eq!(config["proxy-groups"][0].get("include-all"), Some(&Value::Bool(true)));
        assert!(config.get("rules").is_none());
    }
}
