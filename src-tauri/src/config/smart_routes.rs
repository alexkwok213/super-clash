use super::network_routes::{NetworkRule, NetworkSelector, NetworkTarget, reserve_proxy_name};
use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_yaml_ng::{Mapping, Value};
use std::{
    borrow::Cow,
    collections::{HashMap, HashSet},
    sync::LazyLock,
};

// Keep legacy members available so Mihomo can restore a previously selected exit.
pub(crate) const QUICK_MAIN_REGIONS: &[&str] = &["any", "noHk", "us", "jp", "sg"];

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Deserialize, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum SmartProbe {
    Web,
    Chatgpt,
    Claude,
    Gemini,
    Website,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub(crate) enum CustomGroupStrategy {
    UrlTest,
    Fallback,
}

#[derive(Debug, Clone, PartialEq, Eq, Hash, Deserialize, Serialize, specta::Type)]
#[serde(tag = "kind", content = "value", rename_all = "camelCase")]
pub(crate) enum ProbeTarget {
    Builtin(String),
    Url(String),
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CustomSmartGroup {
    pub id: String,
    pub name: String,
    pub strategy: CustomGroupStrategy,
    pub probe: SmartProbe,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub custom_probe_url: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub test_targets: Vec<ProbeTarget>,
    pub proxies: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Hash, Deserialize, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SmartRoute {
    pub region: String,
    pub probe: SmartProbe,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub allow_fallback: bool,
}

#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ResolvedSmartRoute {
    pub effective: Option<SmartRoute>,
    pub fallback_from: Option<String>,
    pub candidate_count: usize,
}

#[derive(Debug, Serialize, specta::Type)]
pub(crate) struct SmartCandidate {
    pub(crate) name: String,
    pub(crate) region: Option<String>,
    ai: bool,
}

#[allow(clippy::expect_used, reason = "region patterns are assembled from fixed literals")]
static REGION_NAMES: LazyLock<Vec<(&str, Regex)>> = LazyLock::new(|| {
    [
        ("hk", "香港|港岛|港島", "hong[ -]?kong|hkg"),
        (
            "us",
            "美国|美國|洛杉矶|洛杉磯|西雅图|西雅圖|圣何塞|硅谷|纽约",
            "united states|los angeles|seattle|san jose|new york|usa",
        ),
        ("sg", "新加坡|狮城|獅城", "singapore|sin"),
        ("jp", "日本|东京|東京|大阪", "japan|tokyo|osaka|nrt|kix"),
        ("tw", "台湾|台灣|臺灣|台北|臺北", "taiwan|taipei|tpe"),
        ("kr", "韩国|韓國|韩國|韓国|首尔|首爾", "korea|seoul|icn"),
        ("gb", "英国|英國|伦敦|倫敦", "united kingdom|london|uk"),
        ("de", "德国|德國|法兰克福", "germany|frankfurt"),
        ("fr", "法国|法國|巴黎", "france|paris"),
        ("th", "泰国|泰國|曼谷", "thailand|bangkok"),
        ("ca", "加拿大|温哥华|多伦多", "canada|vancouver|toronto"),
        ("au", "澳大利亚|澳大利亞|澳洲|悉尼", "australia|sydney"),
        ("id", "印尼|印度尼西亚", "indonesia"),
        ("my", "马来西亚|馬來西亞|吉隆坡", "malaysia"),
        ("mo", "澳门|澳門", "macau|macao"),
        ("nl", "荷兰|荷蘭|阿姆斯特丹", "netherlands|amsterdam"),
        ("in", "印度(?:$|[^尼])|孟买", "india|mumbai"),
        ("vn", "越南", "vietnam"),
        ("ph", "菲律宾|菲律賓", "philippines"),
        ("ru", "俄罗斯|俄羅斯|莫斯科", "russia|moscow"),
        ("br", "巴西", "brazil"),
        ("tr", "土耳其", "turkey|türkiye"),
    ]
    .into_iter()
    .map(|(code, local, aliases)| {
        let pattern = format!(r"(?i){local}|(?:^|[^a-z])(?:{code}|{aliases})(?:$|[^a-z])");
        (code, Regex::new(&pattern).expect("valid region pattern"))
    })
    .collect()
});
#[allow(clippy::expect_used, reason = "the flag pattern is a fixed literal")]
static FLAG: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"[🇦-🇿]{2}").expect("valid flag pattern"));

fn region_of(name: &str) -> Option<String> {
    let mut matches = REGION_NAMES
        .iter()
        .filter(|(_, pattern)| pattern.is_match(name))
        .map(|(code, _)| *code);
    let label = matches.next();
    if matches.next().is_some() {
        return None;
    }
    let mut flags = FLAG.find_iter(name);
    let flag = flags.next().map(|m| {
        m.as_str()
            .chars()
            .map(|c| (b'a' + (c as u32 - '🇦' as u32) as u8) as char)
            .collect::<String>()
    });
    if flags.next().is_some() {
        return None;
    }
    match (label, flag.as_deref()) {
        // Some subscriptions use the CN flag for their Taiwan endpoints.
        (Some("tw"), Some("cn")) => Some("tw".into()),
        (Some(code), Some(other)) if code != other => None,
        (Some(code), _) => Some(code.into()),
        _ => flag,
    }
}

pub(crate) fn candidates(config: &Mapping) -> Vec<SmartCandidate> {
    let ai_group = config
        .get("proxy-groups")
        .and_then(Value::as_sequence)
        .into_iter()
        .flatten()
        .find(|g| {
            g.get("name").and_then(Value::as_str).is_some_and(|n| {
                let label = n.to_lowercase().replace(' ', "");
                label.contains("ai专用") || label.contains("ai專用") || label == "ai"
            })
        });
    let ai_names: HashSet<_> = ai_group
        .and_then(|g| g.get("proxies"))
        .and_then(Value::as_sequence)
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .collect();
    config
        .get("proxies")
        .and_then(Value::as_sequence)
        .into_iter()
        .flatten()
        .filter_map(|node| {
            let name = node.get("name")?.as_str()?;
            let kind = node.get("type")?.as_str()?;
            if matches!(kind, "direct" | "reject" | "pass" | "dns") || node.get("dialer-proxy").is_some() {
                return None;
            }
            Some(SmartCandidate {
                name: name.to_owned(),
                region: region_of(name),
                ai: ai_group.is_none() || ai_names.contains(name),
            })
        })
        .collect()
}

impl SmartRoute {
    fn accepts(&self, node: &SmartCandidate) -> bool {
        let ai = matches!(
            self.probe,
            SmartProbe::Chatgpt | SmartProbe::Claude | SmartProbe::Gemini
        );
        (!ai || node.ai)
            && match self.region.as_str() {
                "any" => true,
                "noHk" => node.region.as_deref().is_some_and(|code| code != "hk"),
                code => node.region.as_deref() == Some(code),
            }
    }

    fn url(&self, selector: &NetworkSelector) -> Option<String> {
        Some(match self.probe {
            SmartProbe::Web => "https://www.gstatic.com/generate_204".to_owned(),
            SmartProbe::Chatgpt => "https://chatgpt.com/robots.txt".to_owned(),
            SmartProbe::Claude => "https://claude.ai/robots.txt".to_owned(),
            SmartProbe::Gemini => "https://gemini.google.com/robots.txt".to_owned(),
            SmartProbe::Website => {
                let NetworkSelector::Website(domain) = selector else {
                    return None;
                };
                format!("https://{domain}/")
            }
        })
    }
}

pub(crate) fn resolve_smart_route(
    nodes: &[SmartCandidate],
    route: &SmartRoute,
    fallback_enabled: bool,
) -> ResolvedSmartRoute {
    let count_for = |candidate: &SmartRoute| nodes.iter().filter(|node| candidate.accepts(node)).count();
    let primary_count = count_for(route);
    if primary_count > 0 || !(route.allow_fallback && fallback_enabled) {
        return ResolvedSmartRoute {
            effective: Some(route.clone()),
            fallback_from: None,
            candidate_count: primary_count,
        };
    }

    let fallbacks = match route.region.as_str() {
        "any" => [None, None],
        "noHk" => [Some("any"), None],
        _ => [Some("noHk"), Some("any")],
    };
    for region in fallbacks.into_iter().flatten() {
        let candidate = SmartRoute {
            region: region.into(),
            probe: route.probe,
            allow_fallback: route.allow_fallback,
        };
        let count = count_for(&candidate);
        if count > 0 {
            return ResolvedSmartRoute {
                effective: Some(candidate),
                fallback_from: Some(route.region.clone()),
                candidate_count: count,
            };
        }
    }

    ResolvedSmartRoute {
        effective: None,
        fallback_from: Some(route.region.clone()),
        candidate_count: 0,
    }
}

pub(crate) fn smart_group_name(route: &SmartRoute) -> String {
    let service = match route.probe {
        SmartProbe::Web => "Web",
        SmartProbe::Chatgpt => "ChatGPT",
        SmartProbe::Claude => "Claude",
        SmartProbe::Gemini => "Gemini",
        SmartProbe::Website => "Website",
    };
    let region = match route.region.as_str() {
        "any" => "All".to_owned(),
        "noHk" => "Exclude HK".to_owned(),
        code => format!("{} only", code.to_ascii_uppercase()),
    };
    format!("Smart · {service} · {region}")
}

pub(crate) fn parse_smart_group_name(name: &str) -> Option<SmartRoute> {
    let rest = name.strip_prefix("Smart · ")?;
    let (service, region_label) = rest.split_once(" · ")?;
    let probe = match service {
        "Web" => SmartProbe::Web,
        "ChatGPT" => SmartProbe::Chatgpt,
        "Claude" => SmartProbe::Claude,
        "Gemini" => SmartProbe::Gemini,
        "Website" => SmartProbe::Website,
        _ => return None,
    };
    let region = match region_label {
        "All" => "any".to_owned(),
        "Exclude HK" => "noHk".to_owned(),
        other => {
            let code = other.strip_suffix(" only")?;
            if code.len() != 2 || !code.bytes().all(|b| b.is_ascii_alphabetic()) {
                return None;
            }
            code.to_ascii_lowercase()
        }
    };
    Some(SmartRoute {
        region,
        probe,
        allow_fallback: false,
    })
}

fn region_display_zh(code: &str) -> Cow<'static, str> {
    match code {
        "any" => "不限地区".into(),
        "noHk" => "排除香港".into(),
        "hk" => "仅香港".into(),
        "us" => "仅美国".into(),
        "sg" => "仅新加坡".into(),
        "jp" => "仅日本".into(),
        "tw" => "仅台湾".into(),
        "kr" => "仅韩国".into(),
        "gb" => "仅英国".into(),
        "de" => "仅德国".into(),
        "fr" => "仅法国".into(),
        "th" => "仅泰国".into(),
        "ca" => "仅加拿大".into(),
        "au" => "仅澳大利亚".into(),
        "id" => "仅印度尼西亚".into(),
        "my" => "仅马来西亚".into(),
        "mo" => "仅澳门".into(),
        "nl" => "仅荷兰".into(),
        "in" => "仅印度".into(),
        "vn" => "仅越南".into(),
        "ph" => "仅菲律宾".into(),
        "ru" => "仅俄罗斯".into(),
        "br" => "仅巴西".into(),
        "tr" => "仅土耳其".into(),
        "ch" => "仅瑞士".into(),
        other => format!("仅{}", other.to_ascii_uppercase()).into(),
    }
}

pub(crate) fn custom_group_mihomo_name(group: &CustomSmartGroup) -> String {
    format!("Custom · {}", group.name)
}

pub(crate) fn parse_custom_group_name(name: &str) -> Option<&str> {
    name.strip_prefix("Custom · ").filter(|name| !name.is_empty())
}

pub(crate) fn is_smart_group_member(name: &str) -> bool {
    parse_custom_group_name(name).is_some() || name.starts_with("Smart · ") || parse_smart_group_name(name).is_some()
}

pub(crate) fn first_manual_group_member(
    live_members: Option<&[String]>,
    runtime_config: &serde_yaml_ng::Mapping,
    group_name: &str,
) -> Option<String> {
    if let Some(members) = live_members
        && let Some(member) = members.iter().find(|member| !is_smart_group_member(member))
    {
        return Some(member.clone());
    }
    runtime_config
        .get("proxy-groups")
        .and_then(serde_yaml_ng::Value::as_sequence)
        .and_then(|groups| {
            groups
                .iter()
                .find(|group| group.get("name").and_then(serde_yaml_ng::Value::as_str) == Some(group_name))
        })
        .and_then(|group| group.get("proxies"))
        .and_then(serde_yaml_ng::Value::as_sequence)
        .and_then(|proxies| {
            proxies
                .iter()
                .filter_map(serde_yaml_ng::Value::as_str)
                .find(|member| !is_smart_group_member(member))
                .map(str::to_owned)
        })
}

pub(crate) fn smart_group_display_label(name: &str) -> Option<String> {
    if let Some(name) = parse_custom_group_name(name) {
        return Some(format!("★ {name}"));
    }
    let route = parse_smart_group_name(name)?;
    let prefix = match route.probe {
        SmartProbe::Web | SmartProbe::Website => "智能",
        SmartProbe::Chatgpt => "ChatGPT",
        SmartProbe::Claude => "Claude",
        SmartProbe::Gemini => "Gemini",
    };
    Some(format!("{prefix} · {}", region_display_zh(&route.region)))
}

fn build_smart_group(
    nodes: &[SmartCandidate],
    policy: &SmartRoute,
    url: Option<String>,
    names: &mut HashSet<String>,
    generated: &mut Vec<Value>,
) -> String {
    let pool: Vec<Value> = nodes
        .iter()
        .filter(|node| policy.accepts(node))
        .map(|node| node.name.as_str().into())
        .collect();
    // Never let an empty filtered group inherit the core's DIRECT fallback.
    let Some(url) = url.filter(|_| !pool.is_empty()) else {
        return "REJECT".to_owned();
    };
    let name = reserve_proxy_name(names, smart_group_name(policy));
    generated.push(build_test_group(
        &name,
        pool,
        url,
        policy.probe,
        CustomGroupStrategy::UrlTest,
    ));
    name
}

fn build_test_group(
    name: &str,
    pool: Vec<Value>,
    url: String,
    probe: SmartProbe,
    strategy: CustomGroupStrategy,
) -> Value {
    let is_ai_probe = matches!(probe, SmartProbe::Chatgpt | SmartProbe::Claude | SmartProbe::Gemini);
    // Keep AI sessions sticky across minor latency jitter to avoid mid-stream IP hops.
    let (interval, tolerance) = if is_ai_probe { (600, 80) } else { (300, 50) };
    let url_test = strategy == CustomGroupStrategy::UrlTest;
    let mut group = Mapping::from_iter([
        ("name".into(), name.into()),
        ("type".into(), if url_test { "url-test" } else { "fallback" }.into()),
        ("proxies".into(), Value::Sequence(pool)),
        ("url".into(), url.into()),
        ("interval".into(), if url_test { interval } else { 300 }.into()),
        ("timeout".into(), 5000.into()),
        ("expected-status".into(), "200-399".into()),
        ("lazy".into(), true.into()),
        ("hidden".into(), true.into()),
    ]);
    if url_test {
        group.insert("tolerance".into(), tolerance.into());
    }
    Value::Mapping(group)
}

fn find_select_group<'a>(config: &'a mut Mapping, name: &str) -> Option<&'a mut Value> {
    config
        .get_mut("proxy-groups")
        .and_then(Value::as_sequence_mut)
        .and_then(|list| {
            list.iter_mut().find(|g| {
                g.get("name").and_then(Value::as_str) == Some(name)
                    && g.get("type").and_then(Value::as_str) == Some("select")
            })
        })
}

fn primary_select_group_name(config: &Mapping) -> Option<String> {
    config
        .get("proxy-groups")
        .and_then(Value::as_sequence)?
        .iter()
        .find_map(|g| {
            let is_select = g.get("type").and_then(Value::as_str) == Some("select");
            let is_hidden = g.get("hidden").and_then(Value::as_bool) == Some(true);
            let name = g.get("name").and_then(Value::as_str)?;
            (is_select && !is_hidden && name != "GLOBAL").then(|| name.to_owned())
        })
}

fn prepend_group_proxies(parent: &mut Value, additions: &[String]) {
    if additions.is_empty() {
        return;
    }
    let mut seen = HashSet::new();
    let mut merged = Vec::new();
    for name in additions {
        if seen.insert(name.clone()) {
            merged.push(Value::String(name.clone()));
        }
    }
    if let Some(existing) = parent.get("proxies").and_then(Value::as_sequence) {
        for item in existing {
            match item.as_str() {
                Some(name) if !seen.insert(name.to_owned()) => {}
                _ => merged.push(item.clone()),
            }
        }
    }
    parent["proxies"] = Value::Sequence(merged);
}

pub(crate) fn expand_tagged<T>(
    config: &mut Mapping,
    items: impl IntoIterator<Item = (T, NetworkRule)>,
    profile: Option<&str>,
    fallback_enabled: bool,
    custom_groups: &[CustomSmartGroup],
    custom_names: &mut HashMap<String, String>,
) -> Vec<(T, NetworkRule, bool)> {
    let nodes = candidates(config);
    let mut names: HashSet<_> = ["proxies", "proxy-groups"]
        .iter()
        .filter_map(|key| config.get(*key)?.as_sequence())
        .flatten()
        .filter_map(|item| item.get("name")?.as_str().map(str::to_owned))
        .collect();
    let mut generated = Vec::new();
    let mut groups: HashMap<(SmartProbe, String, Option<String>), String> = HashMap::new();
    let mut group_prepends: HashMap<String, Vec<String>> = HashMap::new();
    let mut prepend_order: Vec<String> = Vec::new();
    let mut output = Vec::new();

    let mut queue_group_prepend = |target_group: &str, smart_group: String| {
        if !group_prepends.contains_key(target_group) {
            prepend_order.push(target_group.to_owned());
        }
        group_prepends
            .entry(target_group.to_owned())
            .or_default()
            .push(smart_group);
    };

    let primary = primary_select_group_name(config);
    if let Some(primary) = &primary {
        let dummy_selector = NetworkSelector::Group {
            profile: String::new(),
            name: primary.clone(),
        };
        for &region in QUICK_MAIN_REGIONS {
            let policy = SmartRoute {
                region: region.to_owned(),
                probe: SmartProbe::Web,
                allow_fallback: false,
            };
            if !nodes.iter().any(|node| policy.accepts(node)) {
                continue;
            }
            let url = policy.url(&dummy_selector);
            let group = groups
                .entry((policy.probe, policy.region.clone(), url.clone()))
                .or_insert_with(|| build_smart_group(&nodes, &policy, url, &mut names, &mut generated))
                .clone();
            queue_group_prepend(primary, group);
        }
    }

    let available: HashSet<_> = nodes.iter().map(|node| node.name.as_str()).collect();
    for group in custom_groups {
        let mut seen = HashSet::new();
        let pool: Vec<Value> = group
            .proxies
            .iter()
            .map(String::as_str)
            .filter(|name| available.contains(name) && seen.insert(*name))
            .map(Value::from)
            .collect();
        if pool.is_empty() {
            continue;
        }
        let name = reserve_proxy_name(&mut names, custom_group_mihomo_name(group));
        let url = group
            .custom_probe_url
            .as_deref()
            .and_then(|url| reqwest::Url::parse(url).ok())
            .filter(|url| matches!(url.scheme(), "https" | "http") && url.host().is_some())
            .map(String::from)
            .unwrap_or_else(|| {
                let probe = if group.probe == SmartProbe::Website {
                    SmartProbe::Web
                } else {
                    group.probe
                };
                SmartRoute {
                    region: "any".into(),
                    probe,
                    allow_fallback: false,
                }
                .url(&NetworkSelector::Application(String::new()))
                .unwrap_or_default()
            });
        generated.push(build_test_group(&name, pool, url, group.probe, group.strategy));
        if let Some(primary) = &primary {
            queue_group_prepend(primary, name.clone());
        }
        custom_names.insert(group.id.clone(), name);
    }

    for (tag, rule) in items {
        if let (NetworkSelector::Group { profile: owner, name }, NetworkTarget::CustomGroup(id)) =
            (&rule.selector, &rule.target)
        {
            if profile == Some(owner.as_str())
                && primary.as_ref() != Some(name)
                && let Some(group) = custom_names.get(id)
            {
                queue_group_prepend(name, group.clone());
            }
            continue;
        }
        let NetworkTarget::Smart(policy) = &rule.target else {
            output.push((tag, rule, false));
            continue;
        };
        let resolved = resolve_smart_route(&nodes, policy, fallback_enabled);
        let Some(effective) = resolved.effective else {
            // Only possible when allow_fallback && fallback_enabled with zero candidates: skip instead of REJECT.
            continue;
        };
        let target_group = if let NetworkSelector::Group { profile: owner, name } = &rule.selector {
            if profile != Some(owner.as_str()) {
                continue;
            }
            if find_select_group(config, name).is_none() {
                continue;
            }
            Some(name.as_str())
        } else {
            None
        };
        let url = effective.url(&rule.selector);
        let group = groups
            .entry((effective.probe, effective.region.clone(), url.clone()))
            .or_insert_with(|| build_smart_group(&nodes, &effective, url, &mut names, &mut generated))
            .clone();
        if let Some(target_group) = target_group {
            queue_group_prepend(target_group, group);
        } else {
            output.push((
                tag,
                NetworkRule {
                    selector: rule.selector.clone(),
                    target: NetworkTarget::Proxy(group),
                    fallbacks: None,
                },
                true,
            ));
        }
    }
    for group_name in prepend_order {
        if let Some(additions) = group_prepends.get(&group_name)
            && let Some(parent) = find_select_group(config, &group_name)
        {
            prepend_group_proxies(parent, additions);
        }
    }
    if !generated.is_empty() {
        if let Some(existing) = config.get_mut("proxy-groups").and_then(Value::as_sequence_mut) {
            existing.extend(generated);
        } else {
            config.insert("proxy-groups".into(), Value::Sequence(generated));
        }
    }
    output
}

#[cfg_attr(not(test), allow(dead_code))]
pub(crate) fn expand(
    config: &mut Mapping,
    rules: &[NetworkRule],
    profile: Option<&str>,
    fallback_enabled: bool,
) -> Vec<NetworkRule> {
    expand_tagged(
        config,
        rules.iter().cloned().map(|rule| ((), rule)),
        profile,
        fallback_enabled,
        &[],
        &mut HashMap::new(),
    )
    .into_iter()
    .map(|(_, rule, _)| rule)
    .collect()
}

#[cfg(test)]
#[allow(clippy::unwrap_used, reason = "test fixtures and assertions fail by panicking")]
mod tests {
    use super::*;

    fn config() -> Mapping {
        serde_yaml_ng::from_str(
            r"
proxies:
  - {name: '🇭🇰香港 1', type: http}
  - {name: 'US-01', type: socks5}
  - {name: '美国硅谷', type: http}
  - {name: 'HK-US', type: http}
  - {name: '🇸🇬新加坡', type: http}
  - {name: 'Unknown', type: http}
  - {name: 'US direct', type: direct}
proxy-groups:
  - {name: Main, type: select, proxies: [Auto, US-01], include-all: true}
  - {name: Auto, type: url-test, proxies: ['🇭🇰香港 1', US-01]}
  - {name: AI专用, type: url-test, proxies: [US-01, '🇸🇬新加坡']}
",
        )
        .unwrap()
    }

    #[test]
    fn regional_pools_never_reintroduce_nested_groups_or_unknown_exits() {
        let nodes = candidates(&config());
        let pool = |region: &str, probe| {
            nodes
                .iter()
                .filter(|n| {
                    SmartRoute {
                        region: region.into(),
                        probe,
                        allow_fallback: false,
                    }
                    .accepts(n)
                })
                .map(|n| n.name.as_str())
                .collect::<Vec<_>>()
        };
        assert_eq!(pool("noHk", SmartProbe::Web), ["US-01", "美国硅谷", "🇸🇬新加坡"]);
        assert_eq!(pool("us", SmartProbe::Web), ["US-01", "美国硅谷"]);
        assert_eq!(pool("us", SmartProbe::Chatgpt), ["US-01"]);
        assert_eq!(pool("sg", SmartProbe::Web), ["🇸🇬新加坡"]);
        assert_eq!(pool("hk", SmartProbe::Web), ["🇭🇰香港 1"]);
        assert!(pool("jp", SmartProbe::Web).is_empty());
    }

    #[test]
    fn regions_follow_names_codes_and_flags_without_guessing_ambiguous_routes() {
        for (name, code) in [
            ("🇯🇵 日本[CM]", "jp"),
            ("Tokyo 02", "jp"),
            ("美国ISP", "us"),
            ("日本IPLC", "jp"),
            ("JP-01", "jp"),
            ("新加坡3", "sg"),
            ("SG02", "sg"),
            ("🇨🇳 台湾", "tw"),
            ("🇨🇭 01", "ch"),
            ("🇰🇷韩國", "kr"),
            ("🇮🇩 印尼", "id"),
        ] {
            assert_eq!(region_of(name).as_deref(), Some(code), "{name}");
        }
        for name in ["🇭🇰 US 1", "HK-US", "Unknown", "🇯🇵 🇸🇬", "business"] {
            assert!(region_of(name).is_none(), "{name}");
        }
    }

    #[test]
    fn main_group_pre_injects_available_quick_smart_groups_and_preserves_manual_nodes() {
        let mut data = config(); // has HK, US, SG (no JP)
        expand(&mut data, &[], Some("a"), true);
        let groups = data["proxy-groups"].as_sequence().unwrap();
        let main_proxies: Vec<&str> = groups[0]["proxies"]
            .as_sequence()
            .unwrap()
            .iter()
            .filter_map(Value::as_str)
            .collect();
        // Pre-injected available smart groups at top: All, Exclude HK, US only, SG only (JP skipped because pool is empty)
        assert_eq!(main_proxies.first().copied(), Some("Smart · Web · All"));
        assert!(main_proxies.contains(&"Smart · Web · Exclude HK"));
        assert!(main_proxies.contains(&"Smart · Web · US only"));
        assert!(main_proxies.contains(&"Smart · Web · SG only"));
        assert!(!main_proxies.contains(&"Smart · Web · JP only"));
        // Smart presets appear before manual nodes, and original manual nodes + include-all are preserved!
        let pos_auto = main_proxies.iter().position(|n| *n == "Auto").unwrap();
        let pos_us = main_proxies.iter().position(|n| *n == "US-01").unwrap();
        let pos_smart_all = main_proxies.iter().position(|n| *n == "Smart · Web · All").unwrap();
        assert!(pos_smart_all < pos_auto && pos_auto < pos_us);
        assert_eq!(groups[0].get("include-all"), Some(&Value::Bool(true)));
    }

    #[test]
    fn custom_groups_compile_in_order_and_skip_missing_pools() {
        let mut yaml: Mapping = serde_yaml_ng::from_str(
            "proxies: [{name: US-01, type: ss}, {name: JP-02, type: ss}]\nproxy-groups: [{name: Main, type: select, proxies: [US-01, JP-02]}]",
        ).unwrap();
        let groups: Vec<CustomSmartGroup> = serde_yaml_ng::from_str(
            "- {id: ai, name: AI, strategy: urlTest, probe: gemini, proxies: [US-01]}\n- {id: web, name: Web, strategy: fallback, probe: web, proxies: [JP-02, missing, US-01]}\n- {id: empty, name: Empty, strategy: urlTest, probe: web, proxies: [missing]}",
        ).unwrap();
        let mut names = HashMap::new();
        expand_tagged(
            &mut yaml,
            Vec::<((), NetworkRule)>::new(),
            None,
            true,
            &groups,
            &mut names,
        );
        assert_eq!(names["ai"], "Custom · AI");
        assert_eq!(parse_custom_group_name(&names["ai"]), Some("AI"));
        assert!(!names.contains_key("empty"));
        let groups = yaml.get("proxy-groups").unwrap().as_sequence().unwrap();
        let ai = groups.iter().find(|group| group["name"] == "Custom · AI").unwrap();
        assert_eq!(ai["interval"], 600);
        assert_eq!(ai["tolerance"], 80);
        let web = groups.iter().find(|group| group["name"] == "Custom · Web").unwrap();
        assert_eq!(web["type"], "fallback");
        assert_eq!(web["interval"], 300);
        assert_eq!(web["proxies"], Value::Sequence(vec!["JP-02".into(), "US-01".into()]));
        let members = groups[0]["proxies"].as_sequence().unwrap();
        assert_eq!(
            &members[members.len() - 4..],
            &["Custom · AI", "Custom · Web", "US-01", "JP-02"].map(Value::from)
        );
    }

    #[test]
    fn parses_and_localizes_smart_group_names() {
        let parsed = parse_smart_group_name("Smart · Web · Exclude HK").unwrap();
        assert_eq!(parsed.probe, SmartProbe::Web);
        assert_eq!(parsed.region, "noHk");
        assert_eq!(
            smart_group_display_label("Smart · Web · Exclude HK").as_deref(),
            Some("智能 · 排除香港")
        );
        assert_eq!(
            smart_group_display_label("Smart · Web · US only").as_deref(),
            Some("智能 · 仅美国")
        );
        assert_eq!(
            smart_group_display_label("Smart · Web · All").as_deref(),
            Some("智能 · 不限地区")
        );
        assert_eq!(
            smart_group_display_label("Smart · ChatGPT · JP only").as_deref(),
            Some("ChatGPT · 仅日本")
        );
        assert!(parse_smart_group_name("🇺🇸 US-01").is_none());
        assert!(smart_group_display_label("🇺🇸 US-01").is_none());
    }

    #[test]
    fn apply_only_to_selected_profile_and_do_not_fall_back_outside_region() {
        let rules = [NetworkRule {
            selector: NetworkSelector::Group {
                profile: "a".into(),
                name: "Main".into(),
            },
            target: NetworkTarget::Smart(SmartRoute {
                region: "hk".into(),
                probe: SmartProbe::Web,
                allow_fallback: false,
            }),
            fallbacks: None,
        }];
        let mut other = config();
        expand(&mut other, &rules, Some("b"), false);
        let other_proxies: Vec<&str> = other["proxy-groups"][0]["proxies"]
            .as_sequence()
            .unwrap()
            .iter()
            .filter_map(Value::as_str)
            .collect();
        // Profile "b" pre-injects quick smart presets & preserves manual nodes/include-all, without applying "a"'s HK rule.
        assert!(other_proxies.contains(&"Smart · Web · Exclude HK"));
        assert!(!other_proxies.contains(&"Smart · Web · HK only"));
        assert!(other_proxies.contains(&"Auto"));
        assert!(other_proxies.contains(&"US-01"));
        assert_eq!(other["proxy-groups"][0].get("include-all"), Some(&Value::Bool(true)));

        let mut data = config();
        expand(&mut data, &rules, Some("a"), false);
        let groups = data["proxy-groups"].as_sequence().unwrap();
        let main_proxies: Vec<&str> = groups[0]["proxies"]
            .as_sequence()
            .unwrap()
            .iter()
            .filter_map(Value::as_str)
            .collect();
        assert!(main_proxies.contains(&"Smart · Web · HK only"));
        assert!(main_proxies.contains(&"Auto"));
        assert!(main_proxies.contains(&"US-01"));
        assert_eq!(groups[0].get("include-all"), Some(&Value::Bool(true)));
        let hk_group = groups
            .iter()
            .find(|g| g.get("name").and_then(Value::as_str) == Some("Smart · Web · HK only"))
            .unwrap();
        assert_eq!(hk_group["type"], "url-test");
        assert_eq!(hk_group["proxies"].as_sequence().unwrap().len(), 1);

        let mut empty = config();
        empty.remove("proxies");
        expand(&mut empty, &rules, Some("a"), false);
        assert_eq!(empty["proxy-groups"][0]["proxies"][0], "REJECT");
    }

    #[test]
    fn dedicated_test_urls_are_scoped_to_the_selected_application_or_domain() {
        let rule = |selector, probe| NetworkRule {
            selector,
            target: NetworkTarget::Smart(SmartRoute {
                region: "any".into(),
                probe,
                allow_fallback: false,
            }),
            fallbacks: None,
        };
        let rules = [
            rule(NetworkSelector::Application("ChatGPT.exe".into()), SmartProbe::Chatgpt),
            rule(NetworkSelector::Website("example.com".into()), SmartProbe::Website),
        ];
        let mut data = config();
        let mapped = expand(&mut data, &rules, None, false);
        let groups = data["proxy-groups"].as_sequence().unwrap();
        let group_url = |target: &NetworkTarget| {
            let NetworkTarget::Proxy(name) = target else {
                panic!("expected proxy target");
            };
            groups
                .iter()
                .find(|g| g.get("name").and_then(Value::as_str) == Some(name.as_str()))
                .and_then(|g| g.get("url").and_then(Value::as_str))
                .unwrap()
        };
        assert_eq!(group_url(&mapped[0].target), "https://chatgpt.com/robots.txt");
        assert_eq!(group_url(&mapped[1].target), "https://example.com/");
        assert_ne!(mapped[0].target, mapped[1].target);
        assert_eq!(mapped[0].selector, rules[0].selector);
    }

    #[test]
    fn allow_fallback_degrades_missing_region_and_keeps_strict_routes_locked() {
        // Nodes containing only HK and SG (no US)
        let nodes = candidates(
            &serde_yaml_ng::from_str::<Mapping>(
                "proxies:\n  - {name: '🇭🇰 HK1', type: http}\n  - {name: '🇸🇬 SG1', type: http}\n",
            )
            .unwrap(),
        );
        let fallback_route = SmartRoute {
            region: "us".into(),
            probe: SmartProbe::Chatgpt,
            allow_fallback: true,
        };
        let res = resolve_smart_route(&nodes, &fallback_route, true);
        assert_eq!(res.effective.as_ref().map(|r| r.region.as_str()), Some("noHk"));
        assert_eq!(res.fallback_from.as_deref(), Some("us"));
        assert_eq!(res.candidate_count, 1);

        // HK-only pool degrades us -> noHk (0) -> any (1)
        let hk_only =
            candidates(&serde_yaml_ng::from_str::<Mapping>("proxies:\n  - {name: '🇭🇰 HK1', type: http}\n").unwrap());
        let res_any = resolve_smart_route(&hk_only, &fallback_route, true);
        assert_eq!(res_any.effective.as_ref().map(|r| r.region.as_str()), Some("any"));

        // Empty pool returns effective: None (never REJECT for fallback-allowed routes)
        let res_empty = resolve_smart_route(&[], &fallback_route, true);
        assert!(res_empty.effective.is_none());

        // Strict route (allow_fallback = false) never degrades
        let strict_route = SmartRoute {
            region: "us".into(),
            probe: SmartProbe::Chatgpt,
            allow_fallback: false,
        };
        let res_strict = resolve_smart_route(&nodes, &strict_route, true);
        assert_eq!(res_strict.effective.as_ref().map(|r| r.region.as_str()), Some("us"));
        assert_eq!(res_strict.candidate_count, 0);
    }

    #[test]
    fn expand_falls_back_dedupes_effective_groups_and_skips_empty_pool_for_fallback_routes() {
        let mut data = serde_yaml_ng::from_str::<Mapping>(
            "proxies:\n  - {name: '🇸🇬 SG1', type: http}\n  - {name: '🇭🇰 HK1', type: http}\n",
        )
        .unwrap();
        let rules = [
            NetworkRule {
                selector: NetworkSelector::Application("ChatGPT.exe".into()),
                target: NetworkTarget::Smart(SmartRoute {
                    region: "us".into(),
                    probe: SmartProbe::Chatgpt,
                    allow_fallback: true,
                }),
                fallbacks: None,
            },
            NetworkRule {
                selector: NetworkSelector::Website("chatgpt.com".into()),
                target: NetworkTarget::Smart(SmartRoute {
                    region: "noHk".into(),
                    probe: SmartProbe::Chatgpt,
                    allow_fallback: false,
                }),
                fallbacks: None,
            },
        ];
        let expanded = expand(&mut data, &rules, None, true);
        assert_eq!(expanded.len(), 2);
        // Fallback-allowed (us -> noHk) and strict (noHk) share the exact same generated group.
        assert_eq!(expanded[0].target, expanded[1].target);
        assert_eq!(
            expanded[0].target,
            NetworkTarget::Proxy("Smart · ChatGPT · Exclude HK".into())
        );
        let groups = data["proxy-groups"].as_sequence().unwrap();
        assert_eq!(groups.len(), 1);

        // Empty pool omits fallback-allowed rule instead of emitting REJECT.
        let mut empty = Mapping::new();
        let omitted = expand(&mut empty, &rules[..1], None, true);
        assert!(omitted.is_empty());
        assert!(empty.get("proxy-groups").is_none());
    }
}
