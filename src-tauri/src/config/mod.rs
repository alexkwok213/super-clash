mod clash;
#[allow(clippy::module_inception)]
mod config;
pub(crate) mod dns;
mod encrypt;
mod mixed_port;
pub(crate) mod network_routes;
mod port;
mod prfitem;
pub mod profiles;
pub(crate) mod routing_presets;
pub mod runtime;
pub(crate) mod smart_routes;
pub(crate) mod snapshot;
mod verge;

pub(crate) use self::config::{Config, ConfigUpdateBusy};
pub use self::{clash::*, encrypt::*, mixed_port::*, prfitem::*, profiles::*, verge::*};

pub const DEFAULT_PAC: &str = r#"function FindProxyForURL(url, host) {
  return "PROXY 127.0.0.1:%mixed-port%; SOCKS5 127.0.0.1:%mixed-port%; DIRECT;";
}
"#;
