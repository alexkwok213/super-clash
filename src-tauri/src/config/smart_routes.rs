use super::network_routes::{NetworkRule, NetworkSelector, NetworkTarget, reserve_proxy_name};
use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_yaml_ng::{Mapping, Value};
use std::{
    collections::{HashMap, HashSet},
    sync::LazyLock,
};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Deserialize, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum SmartProbe {
    Web,
    Chatgpt,
    Claude,
    Gemini,
    Website,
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
    name: String,
    region: Option<String>,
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
    let service = match policy.probe {
        SmartProbe::Web => "Web",
        SmartProbe::Chatgpt => "ChatGPT",
        SmartProbe::Claude => "Claude",
        SmartProbe::Gemini => "Gemini",
        SmartProbe::Website => "Website",
    };
    let region = match policy.region.as_str() {
        "any" => "All".to_owned(),
        "noHk" => "Exclude HK".to_owned(),
        code => format!("{} only", code.to_ascii_uppercase()),
    };
    let name = reserve_proxy_name(names, format!("Smart · {service} · {region}"));
    generated.push(Value::Mapping(Mapping::from_iter([
        ("name".into(), name.as_str().into()),
        ("type".into(), "url-test".into()),
        ("proxies".into(), Value::Sequence(pool)),
        ("url".into(), url.into()),
        ("interval".into(), 300.into()),
        ("tolerance".into(), 0.into()),
        ("timeout".into(), 5000.into()),
        ("expected-status".into(), "200-399".into()),
        ("lazy".into(), true.into()),
        ("hidden".into(), true.into()),
    ])));
    name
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

pub(crate) fn expand_tagged<T>(
    config: &mut Mapping,
    items: impl IntoIterator<Item = (T, NetworkRule)>,
    profile: Option<&str>,
    fallback_enabled: bool,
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
    let mut output = Vec::new();
    for (tag, rule) in items {
        let NetworkTarget::Smart(policy) = &rule.target else {
            output.push((tag, rule, false));
            continue;
        };
        let resolved = resolve_smart_route(&nodes, policy, fallback_enabled);
        let Some(effective) = resolved.effective else {
            // Only possible when allow_fallback && fallback_enabled with zero candidates: skip instead of REJECT.
            continue;
        };
        let parent = if let NetworkSelector::Group { profile: owner, name } = &rule.selector {
            if profile != Some(owner.as_str()) {
                continue;
            }
            let Some(parent) = find_select_group(config, name) else {
                continue;
            };
            Some(parent)
        } else {
            None
        };
        let url = effective.url(&rule.selector);
        let group = groups
            .entry((effective.probe, effective.region.clone(), url.clone()))
            .or_insert_with(|| build_smart_group(&nodes, &effective, url, &mut names, &mut generated));
        if let Some(parent) = parent {
            // A separate URLTest group cannot inherit a manual selection cached for the parent.
            for key in [
                "use",
                "include-all",
                "include-all-providers",
                "include-all-proxies",
                "filter",
                "exclude-filter",
                "exclude-type",
            ] {
                if let Some(map) = parent.as_mapping_mut() {
                    map.remove(key);
                }
            }
            parent["proxies"] = Value::Sequence(vec![group.as_str().into()]);
        } else {
            output.push((
                tag,
                NetworkRule {
                    selector: rule.selector.clone(),
                    target: NetworkTarget::Proxy(group.clone()),
                    fallbacks: None,
                },
                true,
            ));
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
    fn apply_only_to_selected_profile_and_do_not_fall_back_outside_region() {
        let rules = [NetworkRule {
            selector: NetworkSelector::Group {
                profile: "a".into(),
                name: "Main".into(),
            },
            target: NetworkTarget::Smart(SmartRoute {
                region: "us".into(),
                probe: SmartProbe::Web,
                allow_fallback: false,
            }),
            fallbacks: None,
        }];
        let mut data = config();
        expand(&mut data, &rules, Some("b"), false);
        assert_eq!(data, config());
        expand(&mut data, &rules, Some("a"), false);
        let groups = data["proxy-groups"].as_sequence().unwrap();
        assert_eq!(groups[0]["proxies"][0], groups[3]["name"]);
        assert!(groups[0].get("include-all").is_none());
        assert_eq!(groups[3]["type"], "url-test");
        assert_eq!(groups[3]["proxies"].as_sequence().unwrap().len(), 2);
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
        assert_eq!(groups[3]["url"], "https://chatgpt.com/robots.txt");
        assert_eq!(groups[4]["url"], "https://example.com/");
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
