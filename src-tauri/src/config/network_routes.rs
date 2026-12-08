use crate::utils::application_inventory::{
    ApplicationLinks, application_catalog, application_key, macos_application_bundle, replace_directory,
    running_applications,
};
use anyhow::{Result, bail};
use serde::{Deserialize, Serialize};
use serde_yaml_ng::{Mapping, Value};
use std::{
    collections::{BTreeMap, HashMap, HashSet},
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
                let escaped = regex::escape(path)
                    .replace(',', r"\x2c")
                    .replace(r"\(", r"\x28")
                    .replace(r"\)", r"\x29");
                let contents = if macos_application_bundle(path) == Some(path) {
                    "/Contents/.+"
                } else {
                    ""
                };
                format!("PROCESS-PATH-REGEX,^{escaped}{contents}$")
            }
            Self::Application(path) if path.contains(',') => {
                let escaped = regex::escape(path).replace(',', r"\x2c");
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

pub(crate) async fn apply_network_rules(
    config: &mut Mapping,
    rules: &[NetworkRule],
    profile: Option<&str>,
    links: &ApplicationLinks,
) {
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
    let installed = catalog.as_ref().map(|catalog| {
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
    let rules = &effective[..];
    let expanded;
    let rules = if rules.iter().any(|r| matches!(r.target, NetworkTarget::Smart(_))) {
        expanded = super::smart_routes::expand(config, rules, profile);
        &expanded[..]
    } else {
        rules
    };
    compile_rules(config, rules, &adapters, installed.as_deref());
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

fn compile_rules(config: &mut Mapping, rules: &[NetworkRule], adapters: &[RouteAdapter], installed: Option<&[String]>) {
    if rules.is_empty() && installed.is_none() {
        return;
    }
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
    let mut bindings = HashMap::new();
    let mut checked_exits = HashMap::new();
    let mut generated_proxies = Vec::new();
    let mut generated_groups = Vec::new();
    let mut generated_rules = Vec::new();
    let chatgpt_rule = rules
        .iter()
        .rfind(|rule| matches!(&rule.selector, NetworkSelector::Application(path) if is_chatgpt_process(path)));
    let mut ordered: Vec<_> = rules
        .iter()
        .filter(|rule| {
            !matches!(&rule.selector, NetworkSelector::Application(path) if is_chatgpt_process(path))
                || chatgpt_rule.is_some_and(|selected| std::ptr::eq(*rule, selected))
        })
        .collect();
    ordered.sort_by_key(|rule| std::cmp::Reverse(rule.selector.website_depth()));

    for rule in ordered {
        if rule.target == NetworkTarget::Subscription || matches!(rule.selector, NetworkSelector::Group { .. }) {
            continue;
        }
        let selector = rule.selector.mihomo_matcher();
        let mut resolve = |target: &NetworkTarget| match target {
            NetworkTarget::Direct => Some("DIRECT".to_owned()),
            NetworkTarget::Subscription => None,
            NetworkTarget::Proxy(name) if !name.contains(',') && proxy_names.contains(name) => Some(name.clone()),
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
        if rule.fallbacks.is_some() && matches!(rule.selector, NetworkSelector::Application(_)) {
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
        let target = resolve(&rule.target).unwrap_or_else(|| "REJECT".to_owned());
        generated_rules.push(Value::String(format!("{selector},{target}")));
        if matches!(rule.target, NetworkTarget::Proxy(_)) && target != "REJECT" {
            // Mihomo continues matching after a proxy that does not support UDP.
            generated_rules.push(Value::String(format!("{selector},REJECT")));
        }
    }

    if !generated_proxies.is_empty() {
        if let Some(proxies) = config.get_mut("proxies").and_then(Value::as_sequence_mut) {
            proxies.append(&mut generated_proxies);
        } else {
            config.insert("proxies".into(), Value::Sequence(generated_proxies));
        }
    }
    if !generated_groups.is_empty() {
        if let Some(groups) = config.get_mut("proxy-groups").and_then(Value::as_sequence_mut) {
            groups.append(&mut generated_groups);
        } else {
            config.insert("proxy-groups".into(), Value::Sequence(generated_groups));
        }
    }
    if let Some(installed) = installed {
        let exceptions = installed
            .iter()
            .chain(rules.iter().filter_map(|rule| match &rule.selector {
                NetworkSelector::Application(path) => Some(path),
                _ => None,
            }));
        let exceptions = exceptions
            .map(|path| {
                if is_chatgpt_process(path) {
                    return CHATGPT_PROCESS_PATHS.to_owned();
                }
                regex::escape(&path.to_lowercase())
                    .replace(',', r"\x2c")
                    .replace(r"\(", r"\x28")
                    .replace(r"\)", r"\x29")
            })
            .collect::<std::collections::BTreeSet<_>>();
        let patterns = exceptions.into_iter().collect::<Vec<_>>().join("|");
        let default_rule = if patterns.is_empty() {
            "PROCESS-PATH-REGEX,.+,DIRECT".to_owned()
        } else {
            format!("AND,((PROCESS-PATH-REGEX,.+),(NOT,((PROCESS-PATH-REGEX,(?i)^(?:{patterns})$)))),DIRECT")
        };
        generated_rules.push(default_rule.into());
    }
    if let Some(upstream) = config.get("rules").and_then(Value::as_sequence) {
        generated_rules.extend(upstream.iter().cloned());
    } else {
        generated_rules.push("MATCH,DIRECT".into());
    }
    config.insert("rules".into(), Value::Sequence(generated_rules));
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
        apply_network_rules(&mut config, &rules, None, &ApplicationLinks::new()).await;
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
                    'PROCESS-PATH,C:\Tools\shared.exe,super-clash-app-routes-1',
                    'PROCESS-PATH,C:\Tools\legacy.exe,DIRECT',
                    'DOMAIN,example.com,fast',
                    'MATCH,slow'
                ]"
            )?
        );
        Ok(())
    }
}
