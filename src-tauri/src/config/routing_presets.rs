use super::{
    network_routes::{NetworkRule, NetworkSelector, NetworkTarget},
    smart_routes::{SmartProbe, SmartRoute},
    verge::{AppRegionClass, RoutingDefaults},
};
use crate::utils::application_inventory::{InstalledApplication, macos_application_bundle};
use serde::Serialize;

#[derive(Debug, Clone, Copy)]
pub(crate) struct AppPreset {
    pub id: &'static str,
    pub name: &'static str,
    pub region_class: AppRegionClass,
    pub probe_hint: Option<SmartProbe>,
    pub bundle_ids: &'static [&'static str],
    pub exe_names: &'static [&'static str],
}

#[derive(Debug, Clone, Copy)]
pub(crate) struct SiteServicePreset {
    pub id: &'static str,
    pub name: &'static str,
    pub region_class: AppRegionClass,
    pub probe_hint: Option<SmartProbe>,
    pub domains: &'static [&'static str],
}

#[allow(dead_code, reason = "Task 4 exposes presets snapshot through NetworkRoutesView")]
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub(crate) struct AppPresetInfo {
    pub id: String,
    pub name: String,
    pub region_class: AppRegionClass,
    pub probe_hint: Option<SmartProbe>,
    pub bundle_ids: Vec<String>,
    pub exe_names: Vec<String>,
}

#[allow(dead_code, reason = "Task 4 exposes presets snapshot through NetworkRoutesView")]
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SiteServicePresetInfo {
    pub id: String,
    pub name: String,
    pub region_class: AppRegionClass,
    pub domains: Vec<String>,
    pub probe_hint: Option<SmartProbe>,
}

#[allow(dead_code, reason = "Task 4 exposes presets snapshot through NetworkRoutesView")]
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub(crate) struct RoutingPresetsSnapshot {
    pub apps: Vec<AppPresetInfo>,
    pub sites: Vec<SiteServicePresetInfo>,
}

pub(crate) static APP_PRESETS: &[AppPreset] = &[
    // Domestic
    AppPreset {
        id: "wechat",
        name: "微信",
        region_class: AppRegionClass::Domestic,
        probe_hint: None,
        bundle_ids: &["com.tencent.xinWeChat"],
        exe_names: &["WeChat.app", "WeChat.exe", "Weixin.exe"],
    },
    AppPreset {
        id: "wecom",
        name: "企业微信",
        region_class: AppRegionClass::Domestic,
        probe_hint: None,
        bundle_ids: &["com.tencent.WeWorkMac"],
        exe_names: &["企业微信.app", "WeCom.app", "WXWork.exe"],
    },
    AppPreset {
        id: "feishu",
        name: "飞书 / Lark",
        region_class: AppRegionClass::Domestic,
        probe_hint: None,
        bundle_ids: &["com.electron.lark", "com.bytedance.feishu"],
        exe_names: &["Lark.app", "Feishu.app", "Feishu.exe", "Lark.exe"],
    },
    AppPreset {
        id: "dingtalk",
        name: "钉钉",
        region_class: AppRegionClass::Domestic,
        probe_hint: None,
        bundle_ids: &["com.alibaba.DingTalkMac"],
        exe_names: &["DingTalk.app", "钉钉.app", "DingTalk.exe"],
    },
    AppPreset {
        id: "qq",
        name: "QQ",
        region_class: AppRegionClass::Domestic,
        probe_hint: None,
        bundle_ids: &["com.tencent.qq"],
        exe_names: &["QQ.app", "QQ.exe", "QQNT.exe"],
    },
    AppPreset {
        id: "tencent-meeting",
        name: "腾讯会议",
        region_class: AppRegionClass::Domestic,
        probe_hint: None,
        bundle_ids: &["com.tencent.meeting"],
        exe_names: &["TencentMeeting.app", "腾讯会议.app", "wemeetapp.exe"],
    },
    AppPreset {
        id: "netease-music",
        name: "网易云音乐",
        region_class: AppRegionClass::Domestic,
        probe_hint: None,
        bundle_ids: &["com.netease.163music"],
        exe_names: &["NeteaseMusic.app", "网易云音乐.app", "cloudmusic.exe"],
    },
    AppPreset {
        id: "qq-music",
        name: "QQ 音乐",
        region_class: AppRegionClass::Domestic,
        probe_hint: None,
        bundle_ids: &["com.tencent.QQMusicMac"],
        exe_names: &["QQMusic.app", "QQ音乐.app", "QQMusic.exe"],
    },
    AppPreset {
        id: "wps",
        name: "WPS Office",
        region_class: AppRegionClass::Domestic,
        probe_hint: None,
        bundle_ids: &["com.kingsoft.wpsoffice.mac"],
        exe_names: &["wpsoffice.app", "WPS Office.app", "wps.exe"],
    },
    AppPreset {
        id: "baidu-netdisk",
        name: "百度网盘",
        region_class: AppRegionClass::Domestic,
        probe_hint: None,
        bundle_ids: &["com.baidu.netdisk", "com.baidu.BaiduNetdisk-mac"],
        exe_names: &["BaiduNetdisk.app", "BaiduNetdisk_mac.app", "baidunetdisk.exe"],
    },
    AppPreset {
        id: "aliyun-drive",
        name: "阿里云盘",
        region_class: AppRegionClass::Domestic,
        probe_hint: None,
        bundle_ids: &["com.alicloud.smartdrive"],
        exe_names: &["aDrive.app", "阿里云盘.app", "aDrive.exe"],
    },
    AppPreset {
        id: "quark",
        name: "夸克",
        region_class: AppRegionClass::Domestic,
        probe_hint: None,
        bundle_ids: &["com.quark.desktop", "com.uc.quark"],
        exe_names: &["Quark.app", "夸克.app", "QuarkCloudDrive.app", "Quark.exe"],
    },
    AppPreset {
        id: "thunder",
        name: "迅雷",
        region_class: AppRegionClass::Domestic,
        probe_hint: None,
        bundle_ids: &["com.xunlei.Thunder"],
        exe_names: &["Thunder.app", "迅雷.app", "Thunder.exe"],
    },
    AppPreset {
        id: "jianying",
        name: "剪映",
        region_class: AppRegionClass::Domestic,
        probe_hint: None,
        bundle_ids: &["com.lemon.lvpro", "com.bytedance.jianyingpro"],
        exe_names: &["JianyingPro.app", "剪映专业版.app", "JianyingPro.exe"],
    },
    AppPreset {
        id: "bilibili",
        name: "哔哩哔哩",
        region_class: AppRegionClass::Domestic,
        probe_hint: None,
        bundle_ids: &["tv.danmaku.bili", "com.bilibili.bilibili-pc"],
        exe_names: &["bilibili.app", "哔哩哔哩.app", "bilibili.exe"],
    },
    AppPreset {
        id: "xiaohongshu",
        name: "小红书",
        region_class: AppRegionClass::Domestic,
        probe_hint: None,
        bundle_ids: &["com.xingin.xhs", "com.xingin.discover"],
        exe_names: &["Xiaohongshu.app", "小红书.app", "Xiaohongshu.exe"],
    },
    AppPreset {
        id: "douyin",
        name: "抖音",
        region_class: AppRegionClass::Domestic,
        probe_hint: None,
        bundle_ids: &["com.ss.iphone.ugc.Aweme", "com.bytedance.douyin.desktop"],
        exe_names: &["Douyin.app", "抖音.app", "douyin.exe"],
    },
    AppPreset {
        id: "uuremote",
        name: "UU 远程",
        region_class: AppRegionClass::Domestic,
        probe_hint: None,
        bundle_ids: &["com.netease.uuremote"],
        exe_names: &["UURemote.app", "UU远程.app", "GameViewer.exe", "UURemote.exe"],
    },
    AppPreset {
        id: "sunlogin",
        name: "向日葵",
        region_class: AppRegionClass::Domestic,
        probe_hint: None,
        bundle_ids: &["com.oray.sunlogin.macclient"],
        exe_names: &["SunloginClient.app", "向日葵.app", "SunloginClient.exe"],
    },
    AppPreset {
        id: "todesk",
        name: "ToDesk",
        region_class: AppRegionClass::Domestic,
        probe_hint: None,
        bundle_ids: &["com.youqu.todesk.mac"],
        exe_names: &["ToDesk.app", "ToDesk.exe"],
    },
    AppPreset {
        id: "sogou-ime",
        name: "搜狗输入法",
        region_class: AppRegionClass::Domestic,
        probe_hint: None,
        bundle_ids: &["com.sogou.inputmethod.sogou"],
        exe_names: &["SogouInput.app", "搜狗输入法.app", "SogouPY.exe"],
    },
    AppPreset {
        id: "wetype",
        name: "微信输入法",
        region_class: AppRegionClass::Domestic,
        probe_hint: None,
        bundle_ids: &["com.tencent.inputmethod.wetype"],
        exe_names: &["WeType.app", "微信输入法.app", "WeType.exe"],
    },
    AppPreset {
        id: "mi-home",
        name: "米家",
        region_class: AppRegionClass::Domestic,
        probe_hint: None,
        bundle_ids: &["com.xiaomi.mihome"],
        exe_names: &["MiHome.app", "米家.app", "MiHome.exe"],
    },
    // Local tools
    AppPreset {
        id: "macs-fan-control",
        name: "Macs Fan Control",
        region_class: AppRegionClass::LocalTool,
        probe_hint: None,
        bundle_ids: &["com.crystalidea.macsfancontrol"],
        exe_names: &["Macs Fan Control.app", "MacsFanControl.exe"],
    },
    AppPreset {
        id: "bartender",
        name: "Bartender",
        region_class: AppRegionClass::LocalTool,
        probe_hint: None,
        bundle_ids: &["com.surteesstudios.Bartender"],
        exe_names: &["Bartender 5.app", "Bartender 4.app", "Bartender.app"],
    },
    AppPreset {
        id: "stats",
        name: "Stats",
        region_class: AppRegionClass::LocalTool,
        probe_hint: None,
        bundle_ids: &["eu.exelban.Stats"],
        exe_names: &["Stats.app"],
    },
    AppPreset {
        id: "istat-menus",
        name: "iStat Menus",
        region_class: AppRegionClass::LocalTool,
        probe_hint: None,
        bundle_ids: &["com.bjango.istatmenus", "com.bjango.istatmenus.mas"],
        exe_names: &["iStat Menus.app"],
    },
    AppPreset {
        id: "karabiner",
        name: "Karabiner-Elements",
        region_class: AppRegionClass::LocalTool,
        probe_hint: None,
        bundle_ids: &["org.pqrs.Karabiner-Elements", "org.pqrs.Karabiner-EventViewer"],
        exe_names: &["Karabiner-Elements.app"],
    },
    AppPreset {
        id: "betterdisplay",
        name: "BetterDisplay",
        region_class: AppRegionClass::LocalTool,
        probe_hint: None,
        bundle_ids: &["pro.betterdisplay.BetterDisplay"],
        exe_names: &["BetterDisplay.app"],
    },
    AppPreset {
        id: "localsend",
        name: "LocalSend",
        region_class: AppRegionClass::LocalTool,
        probe_hint: None,
        bundle_ids: &["org.localsend.localsendApp"],
        exe_names: &["LocalSend.app", "localsend_app.exe"],
    },
    // AI
    AppPreset {
        id: "chatgpt",
        name: "ChatGPT / Codex",
        region_class: AppRegionClass::Ai,
        probe_hint: Some(SmartProbe::Chatgpt),
        bundle_ids: &["com.openai.chat", "com.openai.codex"],
        exe_names: &["ChatGPT.app", "Codex.app", "ChatGPT.exe", "codex.exe"],
    },
    AppPreset {
        id: "claude",
        name: "Claude",
        region_class: AppRegionClass::Ai,
        probe_hint: Some(SmartProbe::Claude),
        bundle_ids: &["com.anthropic.claudefordesktop"],
        exe_names: &["Claude.app", "claude.exe"],
    },
    AppPreset {
        id: "antigravity",
        name: "Antigravity / Gemini",
        region_class: AppRegionClass::Ai,
        probe_hint: Some(SmartProbe::Gemini),
        bundle_ids: &["com.google.antigravity", "com.google.GeminiMacOS"],
        exe_names: &["Antigravity.app", "Gemini.app", "Antigravity.exe"],
    },
    AppPreset {
        id: "cursor",
        name: "Cursor",
        region_class: AppRegionClass::Ai,
        probe_hint: Some(SmartProbe::Claude),
        bundle_ids: &["com.todesktop.230313mzl4w4u92"],
        exe_names: &["Cursor.app", "Cursor.exe"],
    },
    AppPreset {
        id: "windsurf",
        name: "Windsurf",
        region_class: AppRegionClass::Ai,
        probe_hint: Some(SmartProbe::Claude),
        bundle_ids: &["com.exafunction.windsurf"],
        exe_names: &["Windsurf.app", "Windsurf.exe"],
    },
    AppPreset {
        id: "trae",
        name: "Trae",
        region_class: AppRegionClass::Ai,
        probe_hint: Some(SmartProbe::Claude),
        bundle_ids: &["com.trae.app", "cn.trae.app"],
        exe_names: &["Trae.app", "Trae.exe"],
    },
    AppPreset {
        id: "perplexity",
        name: "Perplexity",
        region_class: AppRegionClass::Ai,
        probe_hint: Some(SmartProbe::Web),
        bundle_ids: &["ai.perplexity.mac"],
        exe_names: &["Perplexity.app", "Perplexity.exe"],
    },
    AppPreset {
        id: "poe",
        name: "Poe",
        region_class: AppRegionClass::Ai,
        probe_hint: Some(SmartProbe::Web),
        bundle_ids: &["com.quora.poe.electron"],
        exe_names: &["Poe.app", "Poe.exe"],
    },
    // Overseas
    AppPreset {
        id: "telegram",
        name: "Telegram",
        region_class: AppRegionClass::Overseas,
        probe_hint: None,
        bundle_ids: &["ru.keepcoder.Telegram", "org.telegram.desktop"],
        exe_names: &["Telegram.app", "Telegram Lite.app", "Telegram.exe"],
    },
    AppPreset {
        id: "discord",
        name: "Discord",
        region_class: AppRegionClass::Overseas,
        probe_hint: None,
        bundle_ids: &["com.hnc.Discord"],
        exe_names: &["Discord.app", "Discord.exe"],
    },
    AppPreset {
        id: "slack",
        name: "Slack",
        region_class: AppRegionClass::Overseas,
        probe_hint: None,
        bundle_ids: &["com.tinyspeck.slackmacgap"],
        exe_names: &["Slack.app", "slack.exe"],
    },
    AppPreset {
        id: "whatsapp",
        name: "WhatsApp",
        region_class: AppRegionClass::Overseas,
        probe_hint: None,
        bundle_ids: &["net.whatsapp.WhatsApp"],
        exe_names: &["WhatsApp.app", "WhatsApp.exe"],
    },
    AppPreset {
        id: "notion",
        name: "Notion",
        region_class: AppRegionClass::Overseas,
        probe_hint: None,
        bundle_ids: &["notion.id"],
        exe_names: &["Notion.app", "Notion.exe"],
    },
    AppPreset {
        id: "spotify",
        name: "Spotify",
        region_class: AppRegionClass::Overseas,
        probe_hint: None,
        bundle_ids: &["com.spotify.client"],
        exe_names: &["Spotify.app", "Spotify.exe"],
    },
    AppPreset {
        id: "figma",
        name: "Figma",
        region_class: AppRegionClass::Overseas,
        probe_hint: None,
        bundle_ids: &["com.figma.Desktop"],
        exe_names: &["Figma.app", "Figma.exe"],
    },
    AppPreset {
        id: "linear",
        name: "Linear",
        region_class: AppRegionClass::Overseas,
        probe_hint: None,
        bundle_ids: &["com.linear"],
        exe_names: &["Linear.app", "Linear.exe"],
    },
    AppPreset {
        id: "github-desktop",
        name: "GitHub Desktop",
        region_class: AppRegionClass::Overseas,
        probe_hint: None,
        bundle_ids: &["com.github.GitHubClient"],
        exe_names: &["GitHub Desktop.app", "GitHubDesktop.exe"],
    },
    AppPreset {
        id: "orbstack",
        name: "OrbStack",
        region_class: AppRegionClass::Overseas,
        probe_hint: None,
        bundle_ids: &["dev.kdrag0n.OrbStack"],
        exe_names: &["OrbStack.app"],
    },
    AppPreset {
        id: "docker-desktop",
        name: "Docker Desktop",
        region_class: AppRegionClass::Overseas,
        probe_hint: None,
        bundle_ids: &["com.docker.docker"],
        exe_names: &["Docker.app", "Docker Desktop.exe"],
    },
    // Browsers
    AppPreset {
        id: "chrome",
        name: "Google Chrome",
        region_class: AppRegionClass::Browser,
        probe_hint: None,
        bundle_ids: &["com.google.Chrome", "com.google.Chrome.canary"],
        exe_names: &["Google Chrome.app", "chrome.exe"],
    },
    AppPreset {
        id: "safari",
        name: "Safari",
        region_class: AppRegionClass::Browser,
        probe_hint: None,
        bundle_ids: &["com.apple.Safari", "com.apple.SafariTechnologyPreview"],
        exe_names: &["Safari.app", "Safari Technology Preview.app"],
    },
    AppPreset {
        id: "arc",
        name: "Arc",
        region_class: AppRegionClass::Browser,
        probe_hint: None,
        bundle_ids: &["company.thebrowser.Browser"],
        exe_names: &["Arc.app", "Arc.exe"],
    },
    AppPreset {
        id: "edge",
        name: "Microsoft Edge",
        region_class: AppRegionClass::Browser,
        probe_hint: None,
        bundle_ids: &["com.microsoft.edgemac"],
        exe_names: &["Microsoft Edge.app", "msedge.exe"],
    },
    AppPreset {
        id: "firefox",
        name: "Firefox",
        region_class: AppRegionClass::Browser,
        probe_hint: None,
        bundle_ids: &["org.mozilla.firefox"],
        exe_names: &["Firefox.app", "firefox.exe"],
    },
    AppPreset {
        id: "brave",
        name: "Brave",
        region_class: AppRegionClass::Browser,
        probe_hint: None,
        bundle_ids: &["com.brave.Browser"],
        exe_names: &["Brave Browser.app", "brave.exe"],
    },
    AppPreset {
        id: "comet",
        name: "Comet",
        region_class: AppRegionClass::Browser,
        probe_hint: None,
        bundle_ids: &["ai.perplexity.comet"],
        exe_names: &["Comet.app", "Comet.exe"],
    },
    AppPreset {
        id: "dia",
        name: "Dia",
        region_class: AppRegionClass::Browser,
        probe_hint: None,
        bundle_ids: &["company.thebrowser.dia"],
        exe_names: &["Dia.app", "Dia.exe"],
    },
    AppPreset {
        id: "zen",
        name: "Zen Browser",
        region_class: AppRegionClass::Browser,
        probe_hint: None,
        bundle_ids: &["app.zen-browser.zen", "io.github.zen-browser.zen"],
        exe_names: &["Zen.app", "Zen Browser.app", "zen.exe"],
    },
];

pub(crate) static SITE_SERVICE_PRESETS: &[SiteServicePreset] = &[
    // Domestic
    SiteServicePreset {
        id: "site:wechat",
        name: "微信",
        region_class: AppRegionClass::Domestic,
        probe_hint: None,
        domains: &["weixin.qq.com", "qq.com", "weixinbridge.com", "wechat.com", "qpic.cn"],
    },
    SiteServicePreset {
        id: "site:feishu",
        name: "飞书",
        region_class: AppRegionClass::Domestic,
        probe_hint: None,
        domains: &["feishu.cn", "larkoffice.com", "byteimg.com", "feishucdn.com"],
    },
    SiteServicePreset {
        id: "site:alibaba",
        name: "淘宝 / 阿里",
        region_class: AppRegionClass::Domestic,
        probe_hint: None,
        domains: &["taobao.com", "tmall.com", "alipay.com", "aliyun.com", "alicdn.com"],
    },
    SiteServicePreset {
        id: "site:baidu",
        name: "百度",
        region_class: AppRegionClass::Domestic,
        probe_hint: None,
        domains: &["baidu.com", "bdstatic.com", "bcebos.com"],
    },
    SiteServicePreset {
        id: "site:jd",
        name: "京东",
        region_class: AppRegionClass::Domestic,
        probe_hint: None,
        domains: &["jd.com", "360buyimg.com"],
    },
    SiteServicePreset {
        id: "site:bilibili",
        name: "哔哩哔哩",
        region_class: AppRegionClass::Domestic,
        probe_hint: None,
        domains: &["bilibili.com", "hdslb.com", "biliapi.net"],
    },
    SiteServicePreset {
        id: "site:kuaishou",
        name: "快手",
        region_class: AppRegionClass::Domestic,
        probe_hint: None,
        domains: &["kuaishou.com", "kwimgs.com", "cdnkuai.com", "yximgs.com"],
    },
    SiteServicePreset {
        id: "site:douyin",
        name: "抖音",
        region_class: AppRegionClass::Domestic,
        probe_hint: None,
        domains: &["douyin.com", "douyincdn.com", "bytedance.com"],
    },
    SiteServicePreset {
        id: "site:xiaohongshu",
        name: "小红书",
        region_class: AppRegionClass::Domestic,
        probe_hint: None,
        domains: &["xiaohongshu.com", "xhscdn.com"],
    },
    SiteServicePreset {
        id: "site:zhihu",
        name: "知乎",
        region_class: AppRegionClass::Domestic,
        probe_hint: None,
        domains: &["zhihu.com", "zhimg.com"],
    },
    SiteServicePreset {
        id: "site:netease",
        name: "网易",
        region_class: AppRegionClass::Domestic,
        probe_hint: None,
        domains: &["163.com", "126.net"],
    },
    SiteServicePreset {
        id: "site:dingtalk",
        name: "钉钉",
        region_class: AppRegionClass::Domestic,
        probe_hint: None,
        domains: &["dingtalk.com"],
    },
    SiteServicePreset {
        id: "site:amap-meituan",
        name: "高德 / 美团",
        region_class: AppRegionClass::Domestic,
        probe_hint: None,
        domains: &["amap.com", "meituan.com"],
    },
    SiteServicePreset {
        id: "site:apple-cn",
        name: "Apple 中国与推送",
        region_class: AppRegionClass::Domestic,
        probe_hint: None,
        domains: &["push.apple.com", "icloud.com.cn", "apple-cloudkit.cn"],
    },
    // AI
    SiteServicePreset {
        id: "site:chatgpt",
        name: "ChatGPT",
        region_class: AppRegionClass::Ai,
        probe_hint: Some(SmartProbe::Chatgpt),
        domains: &["chatgpt.com", "openai.com", "oaistatic.com", "oaiusercontent.com"],
    },
    SiteServicePreset {
        id: "site:claude",
        name: "Claude",
        region_class: AppRegionClass::Ai,
        probe_hint: Some(SmartProbe::Claude),
        domains: &["claude.ai", "anthropic.com"],
    },
    SiteServicePreset {
        id: "site:gemini",
        name: "Gemini / Google AI",
        region_class: AppRegionClass::Ai,
        probe_hint: Some(SmartProbe::Gemini),
        domains: &[
            "gemini.google.com",
            "aistudio.google.com",
            "generativelanguage.googleapis.com",
        ],
    },
    // Overseas
    SiteServicePreset {
        id: "site:github",
        name: "GitHub",
        region_class: AppRegionClass::Overseas,
        probe_hint: None,
        domains: &["github.com", "githubusercontent.com", "githubassets.com"],
    },
    SiteServicePreset {
        id: "site:google",
        name: "Google",
        region_class: AppRegionClass::Overseas,
        probe_hint: None,
        domains: &["google.com", "gstatic.com", "googleapis.com"],
    },
    SiteServicePreset {
        id: "site:youtube",
        name: "YouTube",
        region_class: AppRegionClass::Overseas,
        probe_hint: None,
        domains: &["youtube.com", "googlevideo.com", "ytimg.com"],
    },
    SiteServicePreset {
        id: "site:x",
        name: "X / Twitter",
        region_class: AppRegionClass::Overseas,
        probe_hint: None,
        domains: &["x.com", "twitter.com", "twimg.com"],
    },
    SiteServicePreset {
        id: "site:reddit",
        name: "Reddit",
        region_class: AppRegionClass::Overseas,
        probe_hint: None,
        domains: &["reddit.com", "redd.it"],
    },
    SiteServicePreset {
        id: "site:wikipedia",
        name: "Wikipedia",
        region_class: AppRegionClass::Overseas,
        probe_hint: None,
        domains: &["wikipedia.org"],
    },
    SiteServicePreset {
        id: "site:huggingface",
        name: "Hugging Face",
        region_class: AppRegionClass::Overseas,
        probe_hint: None,
        domains: &["huggingface.co"],
    },
    SiteServicePreset {
        id: "site:npm-docker",
        name: "npm / Docker Hub",
        region_class: AppRegionClass::Overseas,
        probe_hint: None,
        domains: &["npmjs.org", "docker.io", "docker.com"],
    },
];

#[allow(dead_code, reason = "Task 4 exposes presets snapshot through NetworkRoutesView")]
pub(crate) fn presets_snapshot() -> RoutingPresetsSnapshot {
    RoutingPresetsSnapshot {
        apps: APP_PRESETS
            .iter()
            .map(|preset| AppPresetInfo {
                id: preset.id.to_owned(),
                name: preset.name.to_owned(),
                region_class: preset.region_class,
                probe_hint: preset.probe_hint,
                bundle_ids: preset.bundle_ids.iter().map(|&id| id.to_owned()).collect(),
                exe_names: preset.exe_names.iter().map(|&name| name.to_owned()).collect(),
            })
            .collect(),
        sites: SITE_SERVICE_PRESETS
            .iter()
            .map(|preset| SiteServicePresetInfo {
                id: preset.id.to_owned(),
                name: preset.name.to_owned(),
                region_class: preset.region_class,
                domains: preset.domains.iter().map(|&domain| domain.to_owned()).collect(),
                probe_hint: preset.probe_hint,
            })
            .collect(),
    }
}

fn bundle_id_prefix_matches(candidate: &str, prefix: &str) -> bool {
    candidate.as_bytes().get(prefix.len()) == Some(&b'.')
        && candidate
            .get(..prefix.len())
            .is_some_and(|head| head.eq_ignore_ascii_case(prefix))
}

pub(crate) fn match_app_preset(app: &InstalledApplication) -> Option<&'static AppPreset> {
    if let Some(bundle_id) = app.bundle_id.as_deref().map(str::trim).filter(|id| !id.is_empty()) {
        if let Some(exact) = APP_PRESETS
            .iter()
            .find(|preset| preset.bundle_ids.iter().any(|id| id.eq_ignore_ascii_case(bundle_id)))
        {
            return Some(exact);
        }
        if let Some(prefixed) = APP_PRESETS.iter().find(|preset| {
            preset
                .bundle_ids
                .iter()
                .any(|prefix| bundle_id_prefix_matches(bundle_id, prefix))
        }) {
            return Some(prefixed);
        }
    }

    let base = macos_application_bundle(&app.path).unwrap_or(&app.path);
    let file_name = base
        .trim_end_matches(['/', '\\'])
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or("");
    if file_name.is_empty() {
        return None;
    }
    APP_PRESETS
        .iter()
        .find(|preset| preset.exe_names.iter().any(|name| name.eq_ignore_ascii_case(file_name)))
}

fn sanitize_app_probe(probe: SmartProbe) -> SmartProbe {
    match probe {
        SmartProbe::Website => SmartProbe::Web,
        other => other,
    }
}

pub(crate) fn resolve_app_preset_target(
    region: AppRegionClass,
    probe_hint: Option<SmartProbe>,
    defaults: &RoutingDefaults,
) -> Option<NetworkTarget> {
    match region {
        AppRegionClass::Domestic | AppRegionClass::LocalTool => {
            defaults.preset_domestic_apps_direct.then_some(NetworkTarget::Direct)
        }
        AppRegionClass::Ai => defaults.preset_ai_smart.then(|| {
            let probe = if defaults.auto_ai_probe {
                probe_hint.unwrap_or(defaults.default_smart_probe)
            } else {
                defaults.default_smart_probe
            };
            NetworkTarget::Smart(SmartRoute {
                region: defaults.default_ai_region.clone(),
                probe: sanitize_app_probe(probe),
                allow_fallback: true,
            })
        }),
        AppRegionClass::Overseas => defaults.preset_overseas_independent_smart.then(|| {
            NetworkTarget::Smart(SmartRoute {
                region: defaults.default_smart_region.clone(),
                probe: sanitize_app_probe(defaults.default_smart_probe),
                allow_fallback: true,
            })
        }),
        AppRegionClass::Browser => None,
    }
}

pub(crate) fn preset_website_rules(defaults: &RoutingDefaults) -> (Vec<NetworkRule>, Vec<NetworkRule>) {
    let mut domestic = Vec::new();
    let mut ai_and_overseas = Vec::new();
    for site in SITE_SERVICE_PRESETS {
        let resolved = match site.region_class {
            AppRegionClass::Domestic if defaults.preset_domestic_websites_direct => {
                Some((&mut domestic, NetworkTarget::Direct))
            }
            AppRegionClass::Ai if defaults.preset_ai_smart => {
                let probe = if defaults.auto_ai_probe {
                    site.probe_hint.unwrap_or(SmartProbe::Website)
                } else {
                    defaults.default_smart_probe
                };
                Some((
                    &mut ai_and_overseas,
                    NetworkTarget::Smart(SmartRoute {
                        region: defaults.default_ai_region.clone(),
                        probe,
                        allow_fallback: true,
                    }),
                ))
            }
            AppRegionClass::Overseas if defaults.preset_overseas_independent_smart => Some((
                &mut ai_and_overseas,
                NetworkTarget::Smart(SmartRoute {
                    region: defaults.default_smart_region.clone(),
                    probe: SmartProbe::Website,
                    allow_fallback: true,
                }),
            )),
            _ => None,
        };
        if let Some((bucket, target)) = resolved {
            for &domain in site.domains {
                bucket.push(NetworkRule {
                    selector: NetworkSelector::Website(domain.to_owned()),
                    target: target.clone(),
                    fallbacks: None,
                });
            }
        }
    }
    (domestic, ai_and_overseas)
}

#[cfg(test)]
#[allow(clippy::unwrap_used, reason = "test assertions fail by panicking")]
mod tests {
    use super::*;
    use std::collections::HashSet;

    #[test]
    fn preset_catalogs_are_unique_and_snapshot_serializes_in_camel_case() {
        let mut app_ids = HashSet::new();
        for preset in APP_PRESETS {
            assert!(app_ids.insert(preset.id), "duplicate app preset {}", preset.id);
        }
        let mut site_ids = HashSet::new();
        let mut domains = HashSet::new();
        for site in SITE_SERVICE_PRESETS {
            assert!(site_ids.insert(site.id), "duplicate site preset {}", site.id);
            for &domain in site.domains {
                assert_eq!(domain, domain.to_ascii_lowercase(), "non-lowercase domain {domain}");
                assert!(domains.insert(domain), "duplicate site domain {domain}");
            }
        }
        let snapshot = presets_snapshot();
        assert_eq!(snapshot.apps.len(), APP_PRESETS.len());
        assert_eq!(snapshot.sites.len(), SITE_SERVICE_PRESETS.len());
        let json = serde_json::to_value(&snapshot).unwrap();
        assert!(json["apps"][0].get("regionClass").is_some());
        assert!(json["apps"][0].get("bundleIds").is_some());
        assert!(json["sites"][0].get("probeHint").is_some());
    }

    #[test]
    fn app_preset_matching_handles_bundle_id_dot_prefixes_and_exe_names() {
        let wechat = InstalledApplication {
            name: "WeChat".into(),
            path: "/Applications/WeChat.app".into(),
            bundle_id: Some("COM.TENCENT.XINWECHAT".into()),
            ..Default::default()
        };
        assert_eq!(match_app_preset(&wechat).map(|p| p.id), Some("wechat"));

        let qq_helper = InstalledApplication {
            name: "QQMusicHelper".into(),
            path: "/Applications/QQMusic.app".into(),
            bundle_id: Some("com.tencent.qqmusic.helper".into()),
            ..Default::default()
        };
        assert_eq!(match_app_preset(&qq_helper).map(|p| p.id), Some("qq-music"));

        let win_chatgpt = InstalledApplication {
            name: "ChatGPT".into(),
            path: r"C:\Program Files\WindowsApps\OpenAI.Codex_1.0\app\ChatGPT.exe".into(),
            ..Default::default()
        };
        assert_eq!(match_app_preset(&win_chatgpt).map(|p| p.id), Some("chatgpt"));
    }

    #[test]
    fn preset_target_and_website_rules_honor_routing_defaults_toggles() {
        let defaults = RoutingDefaults::default();
        assert_eq!(
            resolve_app_preset_target(AppRegionClass::Domestic, None, &defaults),
            Some(NetworkTarget::Direct)
        );
        assert_eq!(
            resolve_app_preset_target(AppRegionClass::LocalTool, None, &defaults),
            Some(NetworkTarget::Direct)
        );
        assert_eq!(
            resolve_app_preset_target(AppRegionClass::Browser, None, &defaults),
            None
        );
        assert_eq!(
            resolve_app_preset_target(AppRegionClass::Overseas, None, &defaults),
            None
        );
        assert_eq!(
            resolve_app_preset_target(AppRegionClass::Ai, Some(SmartProbe::Claude), &defaults),
            Some(NetworkTarget::Smart(SmartRoute {
                region: "us".into(),
                probe: SmartProbe::Claude,
                allow_fallback: true,
            }))
        );

        let (domestic, ai_overseas) = preset_website_rules(&defaults);
        assert!(!domestic.is_empty());
        assert!(ai_overseas.iter().all(|r| matches!(
            r.target,
            NetworkTarget::Smart(SmartRoute {
                allow_fallback: true,
                ..
            })
        )));
        assert!(
            !ai_overseas
                .iter()
                .any(|r| r.selector == NetworkSelector::Website("github.com".into()))
        );

        let custom = RoutingDefaults {
            auto_ai_probe: false,
            default_smart_probe: SmartProbe::Web,
            default_smart_region: "noHk".into(),
            preset_domestic_apps_direct: false,
            preset_domestic_websites_direct: false,
            preset_ai_smart: false,
            preset_overseas_independent_smart: true,
            ..Default::default()
        };
        assert_eq!(resolve_app_preset_target(AppRegionClass::Domestic, None, &custom), None);
        assert_eq!(
            resolve_app_preset_target(AppRegionClass::Ai, Some(SmartProbe::Claude), &custom),
            None
        );
        assert_eq!(
            resolve_app_preset_target(AppRegionClass::Overseas, None, &custom),
            Some(NetworkTarget::Smart(SmartRoute {
                region: "noHk".into(),
                probe: SmartProbe::Web,
                allow_fallback: true,
            }))
        );
        let (domestic2, overseas2) = preset_website_rules(&custom);
        assert!(domestic2.is_empty());
        assert!(
            overseas2
                .iter()
                .any(|r| r.selector == NetworkSelector::Website("github.com".into()))
        );
        assert!(
            !overseas2
                .iter()
                .any(|r| r.selector == NetworkSelector::Website("chatgpt.com".into()))
        );
    }

    #[test]
    fn resolve_app_preset_target_normalizes_website_probe_to_web() {
        let defaults = RoutingDefaults {
            auto_ai_probe: true,
            default_smart_probe: SmartProbe::Website,
            preset_overseas_independent_smart: true,
            ..Default::default()
        };
        assert_eq!(
            resolve_app_preset_target(AppRegionClass::Overseas, None, &defaults),
            Some(NetworkTarget::Smart(SmartRoute {
                region: "us".into(),
                probe: SmartProbe::Web,
                allow_fallback: true,
            }))
        );
        assert_eq!(
            resolve_app_preset_target(AppRegionClass::Ai, None, &defaults),
            Some(NetworkTarget::Smart(SmartRoute {
                region: "us".into(),
                probe: SmartProbe::Web,
                allow_fallback: true,
            }))
        );
        assert_eq!(
            resolve_app_preset_target(AppRegionClass::Ai, Some(SmartProbe::Website), &defaults),
            Some(NetworkTarget::Smart(SmartRoute {
                region: "us".into(),
                probe: SmartProbe::Web,
                allow_fallback: true,
            }))
        );
        assert_eq!(
            resolve_app_preset_target(AppRegionClass::Ai, Some(SmartProbe::Claude), &defaults),
            Some(NetworkTarget::Smart(SmartRoute {
                region: "us".into(),
                probe: SmartProbe::Claude,
                allow_fallback: true,
            }))
        );

        let manual_probe = RoutingDefaults {
            auto_ai_probe: false,
            ..defaults
        };
        assert_eq!(
            resolve_app_preset_target(AppRegionClass::Ai, Some(SmartProbe::Claude), &manual_probe),
            Some(NetworkTarget::Smart(SmartRoute {
                region: "us".into(),
                probe: SmartProbe::Web,
                allow_fallback: true,
            }))
        );
    }
}
