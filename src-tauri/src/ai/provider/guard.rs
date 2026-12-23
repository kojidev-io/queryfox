//! Which addresses a key may be sent to.

use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr};

use reqwest::{
    Client, Url,
    dns::{Addrs, Name, Resolve, Resolving},
    redirect::Policy,
};

use super::{ProviderConfig, TIMEOUT, failed};
use crate::error::AppError;

fn is_private(ip: IpAddr) -> bool {
    match ip.to_canonical() {
        IpAddr::V4(v4) => v4.is_private() || v4.is_loopback() || matches!(v4.octets(), [100, 64..=127, ..]),
        IpAddr::V6(v6) => v6.is_loopback() || (v6.segments()[0] & 0xfe00) == 0xfc00,
    }
}

/// Never reachable: link-local (cloud metadata), unspecified, multicast and reserved addresses.
fn is_forbidden(ip: IpAddr) -> bool {
    match ip.to_canonical() {
        IpAddr::V4(v4) => {
            let first = v4.octets()[0];
            first == 0 || first >= 224 || v4.is_link_local()
        }
        IpAddr::V6(v6) => {
            let s = v6.segments();
            // NAT64 and IPv4-translated forms carry an IPv4 address in their last 32 bits.
            let embedded = matches!(s, [0x64, 0xff9b, 0, 0, 0, 0, ..] | [0, 0, 0, 0, 0xffff, 0, ..]).then(|| {
                let o = v6.octets();
                IpAddr::V4(Ipv4Addr::new(o[12], o[13], o[14], o[15]))
            });
            embedded.is_some_and(is_forbidden)
                || v6.is_unspecified()
                || v6.is_multicast()
                || (s[0] & 0xffc0) == 0xfe80
                || v6 == Ipv6Addr::new(0xfd00, 0xec2, 0, 0, 0, 0, 0, 0x254)
        }
    }
}

/// Plain HTTP with a key is only for servers that do not cross the internet.
#[derive(Clone, Copy)]
struct Guard {
    secure: bool,
    has_key: bool,
}

impl Guard {
    fn allows(self, ip: IpAddr) -> bool {
        !is_forbidden(ip) && (self.secure || !self.has_key || is_private(ip))
    }
}

/// Checked at the moment of connecting, so DNS cannot change in between.
impl Resolve for Guard {
    fn resolve(&self, name: Name) -> Resolving {
        let guard = *self;
        Box::pin(async move {
            let found: Vec<SocketAddr> = tokio::net::lookup_host((name.as_str(), 0)).await?.collect();
            if found.is_empty() || !found.iter().all(|a| guard.allows(a.ip())) {
                return Err("address not allowed".into());
            }
            Ok(Box::new(found.into_iter()) as Addrs)
        })
    }
}

/// A client and address for a user-chosen server. Redirects and proxies are not used, so the address
/// that was checked is the one that receives the key.
pub(super) fn guarded(config: &ProviderConfig, path: &str) -> Result<(Client, Url), AppError> {
    let url = Url::parse(&format!("{}{path}", config.base_url)).map_err(|_| failed("blocked"))?;
    let guard = Guard { secure: url.scheme() == "https", has_key: !config.api_key.is_empty() };
    let literal = url.host_str().and_then(|h| h.trim_start_matches('[').trim_end_matches(']').parse::<IpAddr>().ok());
    if literal.is_some_and(|ip| !guard.allows(ip)) || matches!(url.host_str(), Some("metadata.google.internal" | "metadata")) {
        return Err(failed("blocked"));
    }
    let client = Client::builder()
        .dns_resolver(std::sync::Arc::new(guard))
        .redirect(Policy::none())
        .no_proxy()
        .timeout(TIMEOUT)
        .build()
        .map_err(|_| failed("unavailable"))?;
    Ok((client, url))
}
