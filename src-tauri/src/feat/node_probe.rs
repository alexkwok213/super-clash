use crate::config::{
    Config,
    smart_routes::{ProbeTarget, SmartCandidate, candidates},
};
use anyhow::{Context as _, Result, ensure};
use parking_lot::Mutex;
use reqwest::{Client, Proxy, Url};
use serde::{Deserialize, Serialize};
use serde_yaml_ng::{Mapping, Value};
use std::{
    collections::{HashMap, HashSet},
    net::TcpListener,
    path::PathBuf,
    process::{Child, Command, Stdio},
    sync::{
        Arc, LazyLock,
        atomic::{AtomicU64, AtomicUsize, Ordering},
    },
    time::{Duration, Instant},
};
use tauri::ipc::Channel;
use tokio_util::sync::CancellationToken;

const BASELINE_URL: &str = "https://www.gstatic.com/generate_204";
const IPAPI_IS_URL: &str = "https://api.ipapi.is/";
const IPWHO_IS_URL: &str = "https://ipwho.is/";

#[derive(Debug, Clone, Deserialize, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub(crate) struct NodeProbeRequest {
    targets: Vec<ProbeTarget>,
    region_filter: Option<String>,
    node_names: Option<Vec<String>>,
    concurrency: Option<usize>,
    timeout_ms: Option<u64>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub(crate) enum NodeIpKind {
    Residential,
    Mobile,
    Business,
    Datacenter,
    Unknown,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub(crate) struct NodeIpInfo {
    ip: Option<String>,
    kind: NodeIpKind,
    asn: Option<u32>,
    org: Option<String>,
    country_code: Option<String>,
    is_proxy: Option<bool>,
    is_vpn: Option<bool>,
    is_tor: Option<bool>,
}

#[derive(Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ProbeTargetResult {
    target: ProbeTarget,
    passed: bool,
    region: Option<String>,
    latency_ms: Option<u64>,
    http_status: Option<u16>,
    detail: Option<String>,
}

#[derive(Debug, Serialize, specta::Type)]
#[serde(tag = "type", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub(crate) enum NodeProbeEvent {
    Started {
        run_id: u64,
        total_nodes: usize,
    },
    NodeResult {
        run_id: u64,
        node_name: String,
        region: Option<String>,
        results: Vec<ProbeTargetResult>,
        all_passed: bool,
        baseline_latency_ms: Option<u64>,
        ip_info: Option<NodeIpInfo>,
    },
    Finished {
        run_id: u64,
        completed: usize,
        cancelled: bool,
    },
    Error {
        run_id: u64,
        message: String,
    },
}

fn builtin_name(key: &str) -> Option<&'static str> {
    Some(match key {
        "gemini" => "Gemini",
        "chatgpt" => "ChatGPT Web",
        "claude" => "Claude",
        "youtube" => "YouTube Premium",
        "netflix" => "Netflix",
        "disney" => "Disney+",
        "spotify" => "Spotify",
        "tiktok" => "TikTok",
        "muse" => "Muse AI",
        "prime" => "Prime Video",
        "bahamut" => "Bahamut Anime",
        "bilibili-cn" => "哔哩哔哩大陆",
        "bilibili-hk" => "哔哩哔哩港澳台",
        _ => return None,
    })
}

fn normalize_url(input: &str) -> Result<Url> {
    let input = input.trim();
    ensure!(!input.is_empty(), "Enter an HTTPS URL");
    let mut url = if input.contains("://") {
        Url::parse(input)?
    } else {
        Url::parse(&format!("https://{input}"))?
    };
    ensure!(
        url.scheme() == "https" && url.host().is_some() && url.username().is_empty() && url.password().is_none(),
        "Enter an HTTPS URL without credentials"
    );
    url.set_fragment(None);
    Ok(url)
}

pub(crate) fn normalize_targets(targets: Vec<ProbeTarget>) -> Result<Vec<ProbeTarget>> {
    let mut seen = HashSet::new();
    let mut targets = targets
        .into_iter()
        .map(|target| match target {
            ProbeTarget::Builtin(name) => {
                ensure!(builtin_name(&name).is_some(), "Unknown service: {name}");
                Ok(ProbeTarget::Builtin(name))
            }
            ProbeTarget::Url(url) => Ok(ProbeTarget::Url(normalize_url(&url)?.into())),
        })
        .collect::<Result<Vec<_>>>()?;
    targets.retain(|target| seen.insert(target.clone()));
    Ok(targets)
}

impl NodeProbeRequest {
    fn validate(mut self) -> Result<Self> {
        ensure!(!self.targets.is_empty(), "Select at least one probe target");
        self.targets = normalize_targets(self.targets)?;
        if let Some(region) = self.region_filter.as_deref() {
            ensure!(
                matches!(region, "any" | "noHk")
                    || (region.len() == 2 && region.bytes().all(|byte| byte.is_ascii_lowercase())),
                "Select a valid region"
            );
        }
        self.concurrency = Some(self.concurrency.unwrap_or(6).clamp(1, 8));
        self.timeout_ms = Some(self.timeout_ms.unwrap_or(8000).clamp(2000, 15000));
        Ok(self)
    }

    fn matches(&self, node: &SmartCandidate) -> bool {
        let region_matches = match self.region_filter.as_deref() {
            None | Some("any") => true,
            Some("noHk") => node.region.as_deref().is_some_and(|region| region != "hk"),
            Some(region) => node.region.as_deref() == Some(region),
        };
        region_matches && self.node_names.as_ref().is_none_or(|names| names.contains(&node.name))
    }
}

struct ChildGuard {
    directory: PathBuf,
    child: Option<Child>,
}

impl ChildGuard {
    fn new() -> Result<Self> {
        let directory = std::env::temp_dir().join(format!("super-clash-probe-{}", nanoid::nanoid!()));
        let mut builder = std::fs::DirBuilder::new();
        #[cfg(unix)]
        {
            use std::os::unix::fs::DirBuilderExt as _;
            builder.mode(0o700);
        }
        builder.create(&directory)?;
        Ok(Self { directory, child: None })
    }

    fn launch(&mut self, core: &str, config: &Value, reserved_ports: Vec<TcpListener>) -> Result<()> {
        let path = self.directory.join("config.yaml");
        std::fs::write(&path, serde_yaml_ng::to_string(config)?)?;
        let executable =
            tauri::utils::platform::current_exe()?.with_file_name(format!("{core}{}", std::env::consts::EXE_SUFFIX));
        let mut command = Command::new(executable);
        command
            .args(["-d"])
            .arg(&self.directory)
            .args(["-f"])
            .arg(path)
            .current_dir(&self.directory)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt as _;
            command.creation_flags(0x08000000);
        }
        drop(reserved_ports);
        self.child = Some(command.spawn().context("Could not start temporary Mihomo")?);
        Ok(())
    }
}

impl Drop for ChildGuard {
    fn drop(&mut self) {
        if let Some(mut child) = self.child.take() {
            let _ = child.kill();
            let _ = child.wait();
        }
        if let Err(error) = std::fs::remove_dir_all(&self.directory) {
            tracing::warn!(%error, "Could not remove temporary node probe directory");
        }
    }
}

struct ProbeState {
    owner: String,
    cancel: CancellationToken,
    child: Mutex<Option<ChildGuard>>,
}

impl ProbeState {
    fn stop(&self) {
        self.cancel.cancel();
        drop(self.child.lock().take());
    }
}

static RUNS: LazyLock<Mutex<HashMap<u64, Arc<ProbeState>>>> = LazyLock::new(|| Mutex::new(HashMap::new()));
static NEXT_RUN: AtomicU64 = AtomicU64::new(1);

struct ProbeRun {
    id: u64,
    state: Arc<ProbeState>,
}

impl ProbeRun {
    fn register(owner: &str) -> Result<Self> {
        let mut runs = RUNS.lock();
        ensure!(
            !runs.values().any(|run| run.owner == owner),
            "A node probe is already running"
        );
        let id = NEXT_RUN.fetch_add(1, Ordering::Relaxed);
        let state = Arc::new(ProbeState {
            owner: owner.to_owned(),
            cancel: CancellationToken::new(),
            child: Mutex::new(None),
        });
        runs.insert(id, Arc::clone(&state));
        Ok(Self { id, state })
    }
}

impl Drop for ProbeRun {
    fn drop(&mut self) {
        self.state.stop();
        RUNS.lock().remove(&self.id);
    }
}

pub(crate) fn cancel_run(id: u64, owner: &str) {
    let state = RUNS.lock().get(&id).filter(|state| state.owner == owner).cloned();
    if let Some(state) = state {
        state.stop();
    }
}

pub(crate) fn cancel_window_probes(owner: Option<&str>) {
    let runs: Vec<_> = RUNS
        .lock()
        .values()
        .filter(|state| owner.is_none_or(|owner| state.owner == owner))
        .cloned()
        .collect();
    for state in runs {
        state.stop();
    }
}

fn worker_group(proxies: &[Value], index: usize) -> String {
    let mut name = format!("WORKER_{index}");
    while proxies.iter().any(|proxy| proxy["name"].as_str() == Some(&name)) {
        name.push('_');
    }
    name
}

fn worker_config(proxies: &[Value], worker_ports: &[u16], controller_port: u16, secret: &str) -> Value {
    let names: Vec<_> = proxies.iter().filter_map(|proxy| proxy.get("name")?.as_str()).collect();
    let listeners: Vec<_> = worker_ports
        .iter()
        .enumerate()
        .map(|(index, port)| {
            Mapping::from_iter([
                ("name".into(), format!("worker-{index}").into()),
                ("type".into(), "mixed".into()),
                ("listen".into(), "127.0.0.1".into()),
                ("port".into(), (*port).into()),
            ])
            .into()
        })
        .collect();
    let groups: Vec<_> = worker_ports
        .iter()
        .enumerate()
        .map(|(index, _)| {
            Mapping::from_iter([
                ("name".into(), worker_group(proxies, index).into()),
                ("type".into(), "select".into()),
                (
                    "proxies".into(),
                    Value::Sequence(names.iter().copied().map(Value::from).collect()),
                ),
            ])
            .into()
        })
        .collect();
    let rules = worker_ports
        .iter()
        .enumerate()
        .map(|(index, _)| format!("IN-NAME,worker-{index},{}", worker_group(proxies, index)).into())
        .chain(std::iter::once("MATCH,REJECT".into()))
        .collect();

    Mapping::from_iter([
        ("mode".into(), "rule".into()),
        ("log-level".into(), "silent".into()),
        ("allow-lan".into(), false.into()),
        (
            "profile".into(),
            Mapping::from_iter([("store-selected".into(), false.into())]).into(),
        ),
        (
            "tun".into(),
            Mapping::from_iter([("enable".into(), false.into())]).into(),
        ),
        (
            "external-controller".into(),
            format!("127.0.0.1:{controller_port}").into(),
        ),
        ("secret".into(), secret.into()),
        ("listeners".into(), Value::Sequence(listeners)),
        ("proxies".into(), Value::Sequence(proxies.to_vec())),
        ("proxy-groups".into(), Value::Sequence(groups)),
        ("rules".into(), Value::Sequence(rules)),
    ])
    .into()
}

fn proxy_client(port: u16, timeout: Duration) -> Result<Client> {
    Ok(Client::builder()
        // Match the media unlock client: Gemini's probe can fail over HTTP/2.
        .http1_only()
        .proxy(Proxy::all(format!("http://127.0.0.1:{port}"))?)
        .timeout(timeout)
        .cookie_store(true)
        .user_agent("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36")
        .redirect(reqwest::redirect::Policy::custom(|attempt| {
            if attempt.url().scheme() != "https" || attempt.previous().len() >= 10 {
                attempt.stop()
            } else {
                attempt.follow()
            }
        }))
        .build()?)
}

async fn probe_target(client: &Client, target: ProbeTarget, timeout: Duration) -> ProbeTargetResult {
    let started = Instant::now();
    let mut result = ProbeTargetResult {
        target,
        passed: false,
        region: None,
        latency_ms: None,
        http_status: None,
        detail: None,
    };
    let check = async {
        match &result.target {
            ProbeTarget::Builtin(key) => {
                let name = builtin_name(key).context("Unknown service")?;
                let item = clash_verge_media_unlock::check_media_unlock_item(client, name)
                    .await
                    .map_err(anyhow::Error::msg)?;
                result.passed = item.status == "Yes";
                result.region = item.region;
                result.detail = Some(item.status);
            }
            ProbeTarget::Url(url) => {
                let response = client.get(url).send().await.map_err(|error| {
                    if error.is_timeout() {
                        anyhow::anyhow!("timeout")
                    } else {
                        anyhow::anyhow!("requestFailed")
                    }
                })?;
                let status = response.status().as_u16();
                result.passed = (200..400).contains(&status);
                result.http_status = Some(status);
            }
        }
        Ok::<_, anyhow::Error>(())
    };
    match tokio::time::timeout(timeout, check).await {
        Ok(Ok(())) => result.latency_ms = Some(started.elapsed().as_millis() as u64),
        Ok(Err(error)) => result.detail = Some(error.to_string()),
        Err(_) => result.detail = Some("timeout".into()),
    }
    result
}

fn non_empty(value: Option<&str>) -> Option<String> {
    value.map(str::trim).filter(|text| !text.is_empty()).map(str::to_owned)
}

fn parse_ipapi_is(value: &serde_json::Value) -> Option<NodeIpInfo> {
    let ip = non_empty(value.get("ip").and_then(serde_json::Value::as_str))?;
    let is_datacenter = value.get("is_datacenter").and_then(serde_json::Value::as_bool);
    let is_mobile = value.get("is_mobile").and_then(serde_json::Value::as_bool);
    let is_proxy = value.get("is_proxy").and_then(serde_json::Value::as_bool);
    let is_vpn = value.get("is_vpn").and_then(serde_json::Value::as_bool);
    let is_tor = value.get("is_tor").and_then(serde_json::Value::as_bool);

    let company = value.get("company");
    let asn_obj = value.get("asn");
    let company_type = company
        .and_then(|obj| obj.get("type"))
        .and_then(serde_json::Value::as_str)
        .map(str::trim)
        .filter(|text| !text.is_empty());
    let asn_type = asn_obj
        .and_then(|obj| obj.get("type"))
        .and_then(serde_json::Value::as_str)
        .map(str::trim)
        .filter(|text| !text.is_empty());

    let kind = if is_mobile == Some(true) {
        NodeIpKind::Mobile
    } else if is_datacenter == Some(true)
        || matches!(company_type, Some("hosting"))
        || (company_type.is_none() && matches!(asn_type, Some("hosting")))
    {
        NodeIpKind::Datacenter
    } else if matches!(company_type, Some("isp")) || matches!(asn_type, Some("isp")) {
        NodeIpKind::Residential
    } else if matches!(company_type, Some("business" | "education" | "government"))
        || matches!(asn_type, Some("business" | "education" | "government"))
    {
        NodeIpKind::Business
    } else {
        NodeIpKind::Unknown
    };

    let asn = asn_obj
        .and_then(|obj| obj.get("asn"))
        .and_then(serde_json::Value::as_u64)
        .and_then(|num| u32::try_from(num).ok());
    let org = non_empty(company.and_then(|obj| obj.get("name")).and_then(serde_json::Value::as_str))
        .or_else(|| non_empty(asn_obj.and_then(|obj| obj.get("org")).and_then(serde_json::Value::as_str)));
    let country_code = non_empty(
        value
            .get("location")
            .and_then(|obj| obj.get("country_code"))
            .and_then(serde_json::Value::as_str),
    )
    .map(|code| code.to_ascii_uppercase());

    Some(NodeIpInfo {
        ip: Some(ip),
        kind,
        asn,
        org,
        country_code,
        is_proxy,
        is_vpn,
        is_tor,
    })
}

fn is_known_datacenter_org(text: &str) -> bool {
    let lower = text.to_ascii_lowercase();
    [
        "hosting",
        "datacenter",
        "data center",
        "cloud",
        "vps",
        "server",
        "amazon",
        "aws",
        "google llc",
        "cloudflare",
        "digitalocean",
        "linode",
        "akamai",
        "vultr",
        "choopa",
        "hetzner",
        "ovh",
        "oracle",
        "alibaba",
        "tencent",
        "sharktech",
        "cogent",
        "leaseweb",
        "zenlayer",
        "datacamp",
        "m247",
        "microsoft corporation",
        "azure",
        "g-core",
        "gcore",
        "psychz",
        "quadranet",
        "colocrossing",
    ]
    .iter()
    .any(|keyword| lower.contains(keyword))
}

fn parse_ipwho_is(value: &serde_json::Value) -> Option<NodeIpInfo> {
    if value.get("success").and_then(serde_json::Value::as_bool) == Some(false) {
        return None;
    }
    let ip = non_empty(value.get("ip").and_then(serde_json::Value::as_str))?;
    let connection = value.get("connection");
    let asn = connection
        .and_then(|obj| obj.get("asn"))
        .and_then(serde_json::Value::as_u64)
        .and_then(|num| u32::try_from(num).ok());
    let org = non_empty(connection.and_then(|obj| obj.get("org")).and_then(serde_json::Value::as_str))
        .or_else(|| non_empty(connection.and_then(|obj| obj.get("isp")).and_then(serde_json::Value::as_str)));
    let isp = non_empty(connection.and_then(|obj| obj.get("isp")).and_then(serde_json::Value::as_str));
    let kind = if org.as_deref().is_some_and(is_known_datacenter_org)
        || isp.as_deref().is_some_and(is_known_datacenter_org)
    {
        NodeIpKind::Datacenter
    } else {
        NodeIpKind::Unknown
    };
    let country_code = non_empty(value.get("country_code").and_then(serde_json::Value::as_str))
        .map(|code| code.to_ascii_uppercase());

    Some(NodeIpInfo {
        ip: Some(ip),
        kind,
        asn,
        org,
        country_code,
        is_proxy: None,
        is_vpn: None,
        is_tor: None,
    })
}

async fn fetch_json(client: &Client, url: &str, timeout: Duration) -> Option<serde_json::Value> {
    let response = tokio::time::timeout(timeout, client.get(url).send()).await.ok()?.ok()?;
    if !response.status().is_success() {
        return None;
    }
    tokio::time::timeout(timeout, response.json::<serde_json::Value>())
        .await
        .ok()?
        .ok()
}

async fn probe_ip_info(client: &Client, timeout: Duration) -> Option<NodeIpInfo> {
    if let Some(json) = fetch_json(client, IPAPI_IS_URL, timeout).await
        && let Some(info) = parse_ipapi_is(&json)
    {
        return Some(info);
    }
    let json = fetch_json(client, IPWHO_IS_URL, timeout).await?;
    parse_ipwho_is(&json)
}

fn send_event(channel: &Channel<NodeProbeEvent>, event: NodeProbeEvent) -> Result<()> {
    channel.send(event).context("Node probe window disconnected")
}

async fn run_probe(
    run: &ProbeRun,
    request: NodeProbeRequest,
    channel: &Channel<NodeProbeEvent>,
    completed: &AtomicUsize,
) -> Result<()> {
    let runtime = Config::runtime().await.data_arc();
    let raw_profile;
    let config = if let Some(config) = runtime.config.as_ref() {
        config
    } else {
        raw_profile = Config::profiles().await.data_arc().current_mapping().await?;
        &raw_profile
    };
    let nodes: Vec<_> = candidates(config)
        .into_iter()
        .filter(|node| request.matches(node))
        .collect();
    send_event(
        channel,
        NodeProbeEvent::Started {
            run_id: run.id,
            total_nodes: nodes.len(),
        },
    )?;
    if nodes.is_empty() {
        return Ok(());
    }
    let names: HashSet<_> = nodes.iter().map(|node| node.name.as_str()).collect();
    let proxies: Vec<_> = config
        .get("proxies")
        .and_then(Value::as_sequence)
        .into_iter()
        .flatten()
        .filter(|proxy| {
            proxy
                .get("name")
                .and_then(Value::as_str)
                .is_some_and(|name| names.contains(name))
        })
        .cloned()
        .collect();
    let worker_count = request.concurrency.unwrap_or(6).min(nodes.len());
    let reserved_ports: Vec<_> = (0..=worker_count)
        .map(|_| TcpListener::bind(("127.0.0.1", 0)))
        .collect::<std::io::Result<_>>()?;
    let ports: Vec<_> = reserved_ports
        .iter()
        .map(|listener| listener.local_addr().map(|address| address.port()))
        .collect::<std::io::Result<_>>()?;
    let (worker_ports, controller) = ports.split_at(worker_count);
    let secret = nanoid::nanoid!(32);
    let core = Config::verge().await.data_arc().get_valid_clash_core();
    {
        let mut slot = run.state.child.lock();
        ensure!(!run.state.cancel.is_cancelled(), "Node probe cancelled");
        let mut guard = ChildGuard::new()?;
        guard.launch(
            &core,
            &worker_config(&proxies, worker_ports, controller[0], &secret),
            reserved_ports,
        )?;
        *slot = Some(guard);
    }

    let client = Client::builder().no_proxy().timeout(Duration::from_secs(2)).build()?;
    let controller = format!("http://127.0.0.1:{}", controller[0]);
    tokio::time::timeout(Duration::from_secs(10), async {
        loop {
            if let Some(child) = run.state.child.lock().as_mut().and_then(|guard| guard.child.as_mut()) {
                ensure!(
                    child.try_wait()?.is_none(),
                    "Temporary Mihomo exited before it was ready"
                );
            }
            let first = worker_group(&proxies, 0);
            let ready = client
                .get(format!("{controller}/proxies/{first}"))
                .bearer_auth(&secret)
                .send()
                .await
                .is_ok_and(|response| response.status().is_success());
            if ready {
                return Ok(());
            }
            tokio::time::sleep(Duration::from_millis(70)).await;
        }
    })
    .await
    .context("Temporary Mihomo did not start in time")??;

    let timeout = Duration::from_millis(request.timeout_ms.unwrap_or(8000));
    let cursor = AtomicUsize::new(0);
    let workers = worker_ports.iter().enumerate().map(|(index, &port)| {
        let group_url = format!("{controller}/proxies/{}", worker_group(&proxies, index));
        let (client, secret, nodes, cursor, targets) = (&client, &secret, &nodes, &cursor, &request.targets);
        async move {
            while let Some(node) = nodes.get(cursor.fetch_add(1, Ordering::Relaxed)) {
                client
                    .put(&group_url)
                    .bearer_auth(secret)
                    .json(&serde_json::json!({ "name": node.name }))
                    .send()
                    .await?
                    .error_for_status()?;
                // A new pool and cookie store keep requests from reusing the previous node's tunnels or session.
                let probe_client = proxy_client(port, timeout)?;
                let baseline = ProbeTarget::Url(BASELINE_URL.into());
                let extra_baseline = !targets.contains(&baseline);
                let ip_timeout = timeout.min(Duration::from_secs(5));
                let (mut results, ip_info) = tokio::join!(
                    futures::future::join_all(
                        targets
                            .iter()
                            .cloned()
                            .chain(extra_baseline.then(|| baseline.clone()))
                            .map(|target| probe_target(&probe_client, target, timeout)),
                    ),
                    probe_ip_info(&probe_client, ip_timeout),
                );
                let baseline_latency_ms = results
                    .iter()
                    .find(|result| result.target == baseline && result.http_status == Some(204))
                    .and_then(|result| result.latency_ms);
                if extra_baseline {
                    results.pop();
                }
                let all_passed = results.iter().all(|result| result.passed);
                send_event(
                    channel,
                    NodeProbeEvent::NodeResult {
                        run_id: run.id,
                        node_name: node.name.clone(),
                        region: node.region.clone(),
                        results,
                        all_passed,
                        baseline_latency_ms,
                        ip_info,
                    },
                )?;
                completed.fetch_add(1, Ordering::Relaxed);
            }
            Ok::<_, anyhow::Error>(())
        }
    });
    futures::future::try_join_all(workers).await?;
    Ok(())
}

pub(crate) fn start(owner: &str, request: NodeProbeRequest, channel: Channel<NodeProbeEvent>) -> Result<u64> {
    let request = request.validate()?;
    let run = ProbeRun::register(owner)?;
    let run_id = run.id;
    tauri::async_runtime::spawn(async move {
        let completed = AtomicUsize::new(0);
        let result = tokio::select! {
            biased;
            () = run.state.cancel.cancelled() => Ok(()),
            result = Box::pin(run_probe(&run, request, &channel, &completed)) => result,
        };
        let cancelled = run.state.cancel.is_cancelled();
        drop(run);
        let event = match result {
            Err(error) if !cancelled => NodeProbeEvent::Error {
                run_id,
                message: error.to_string(),
            },
            _ => NodeProbeEvent::Finished {
                run_id,
                completed: completed.load(Ordering::Relaxed),
                cancelled,
            },
        };
        let _ = channel.send(event);
    });
    Ok(run_id)
}
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn probe_request_normalizes_https_and_clamps_worker_limits() -> Result<()> {
        let request = NodeProbeRequest {
            targets: vec![ProbeTarget::Url(" example.org/test ".into())],
            region_filter: None,
            node_names: None,
            concurrency: Some(99),
            timeout_ms: Some(0),
        }
        .validate()?;
        assert_eq!(
            request.targets,
            vec![ProbeTarget::Url("https://example.org/test".into())]
        );
        assert_eq!(request.concurrency, Some(8));
        assert_eq!(request.timeout_ms, Some(2000));
        assert!(normalize_url("http://example.org").is_err());
        assert!(normalize_url("https://user:pass@example.org").is_err());
        Ok(())
    }

    #[test]
    fn worker_config_uses_independent_local_listeners_and_rejects_unmatched_traffic() {
        let config = worker_config(&[], &[20001, 20002], 20003, "secret");
        assert_eq!(config["listeners"][0]["listen"], "127.0.0.1");
        assert_eq!(config["listeners"][1]["port"], 20002);
        assert_eq!(config["proxy-groups"][1]["name"], "WORKER_1");
        assert_eq!(config["rules"][0], "IN-NAME,worker-0,WORKER_0");
        assert_eq!(config["rules"][1], "IN-NAME,worker-1,WORKER_1");
        assert_eq!(config["rules"][2], "MATCH,REJECT");
        assert_eq!(config["tun"]["enable"], false);
        assert_eq!(config["external-controller"], "127.0.0.1:20003");
    }

    #[test]
    fn cancelling_a_run_releases_its_directory_and_registry_entry() -> Result<()> {
        let run = ProbeRun::register("test")?;
        let directory = ChildGuard::new()?;
        let path = directory.directory.clone();
        *run.state.child.lock() = Some(directory);
        assert!(path.is_dir());
        cancel_run(run.id, "test");
        assert!(run.state.cancel.is_cancelled());
        assert!(!path.exists());
        let id = run.id;
        drop(run);
        assert!(!RUNS.lock().contains_key(&id));
        Ok(())
    }

    #[test]
    fn parse_ipapi_is_classifies_datacenter_residential_and_mobile() {
        let datacenter = parse_ipapi_is(&serde_json::json!({
            "ip": "64.32.13.244",
            "is_datacenter": true,
            "is_mobile": false,
            "is_proxy": false,
            "is_vpn": true,
            "is_tor": false,
            "company": { "name": "Sharktech", "type": "hosting" },
            "asn": { "asn": 46844, "org": "Sharktech", "type": "hosting" },
            "location": { "country_code": "US" }
        }))
        .expect("datacenter ip");
        assert_eq!(datacenter.kind, NodeIpKind::Datacenter);
        assert_eq!(datacenter.asn, Some(46844));
        assert_eq!(datacenter.org.as_deref(), Some("Sharktech"));
        assert_eq!(datacenter.country_code.as_deref(), Some("US"));
        assert_eq!(datacenter.is_vpn, Some(true));

        let residential = parse_ipapi_is(&serde_json::json!({
            "ip": "73.15.20.1",
            "is_datacenter": false,
            "is_mobile": false,
            "company": { "name": "Comcast Cable", "type": "isp" },
            "asn": { "asn": 7922, "org": "Comcast", "type": "isp" },
            "location": { "country_code": "us" }
        }))
        .expect("residential ip");
        assert_eq!(residential.kind, NodeIpKind::Residential);
        assert_eq!(residential.country_code.as_deref(), Some("US"));

        let mobile = parse_ipapi_is(&serde_json::json!({
            "ip": "172.58.1.1",
            "is_datacenter": false,
            "is_mobile": true,
            "company": { "name": "T-Mobile USA", "type": "isp" }
        }))
        .expect("mobile ip");
        assert_eq!(mobile.kind, NodeIpKind::Mobile);

        assert!(parse_ipapi_is(&serde_json::json!({ "error": "rate limit" })).is_none());
    }

    #[test]
    fn parse_ipwho_is_handles_fallback_and_datacenter_heuristic() {
        let dc = parse_ipwho_is(&serde_json::json!({
            "success": true,
            "ip": "64.32.13.244",
            "country_code": "US",
            "connection": { "asn": 46844, "org": "Sharktech", "isp": "Sharktech" }
        }))
        .expect("fallback dc");
        assert_eq!(dc.kind, NodeIpKind::Datacenter);
        assert_eq!(dc.asn, Some(46844));

        let unknown = parse_ipwho_is(&serde_json::json!({
            "success": true,
            "ip": "73.15.20.1",
            "country_code": "US",
            "connection": { "asn": 7922, "org": "Comcast Cable", "isp": "Comcast" }
        }))
        .expect("fallback unknown");
        assert_eq!(unknown.kind, NodeIpKind::Unknown);

        assert!(parse_ipwho_is(&serde_json::json!({ "success": false })).is_none());
    }
}
