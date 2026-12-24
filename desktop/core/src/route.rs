//! How a connection reaches the other person, and the mouth-to-ear delay estimate. A port of web/src/lib/call/stats.ts.

use crate::Route;

fn ipv4(addr: &str) -> Option<[u8; 4]> {
    let mut out = [0u8; 4];
    let mut parts = addr.split('.');
    for slot in out.iter_mut() {
        let p = parts.next()?;
        if p.is_empty() || p.len() > 3 || !p.bytes().all(|b| b.is_ascii_digit()) {
            return None;
        }
        *slot = p.parse::<u16>().ok().filter(|&v| v <= 255)? as u8;
    }
    parts.next().is_none().then_some(out)
}

/// Eight 16-bit groups of an IPv6 address. Handles `::`, a zone id and a trailing dotted quad.
fn ipv6(addr: &str) -> Option<[u16; 8]> {
    let addr = addr.split('%').next()?.to_ascii_lowercase();
    let mut a = addr;
    if let Some(i) = a.rfind(':') {
        let tail = &a[i + 1..];
        if tail.contains('.') {
            let v4 = ipv4(tail)?;
            let head = a[..=i].to_owned();
            a = format!("{head}{:x}:{:x}", (v4[0] as u16) << 8 | v4[1] as u16, (v4[2] as u16) << 8 | v4[3] as u16);
        }
    }
    let halves: Vec<&str> = a.split("::").collect();
    if halves.len() > 2 {
        return None;
    }
    let split = |s: &str| -> Vec<String> { if s.is_empty() { vec![] } else { s.split(':').map(str::to_owned).collect() } };
    let head = split(halves[0]);
    let rest = if halves.len() == 2 { split(halves[1]) } else { vec![] };
    let fill = if halves.len() == 2 {
        let used = head.len() + rest.len();
        if used > 7 {
            return None;
        }
        8 - used
    } else {
        if head.len() != 8 {
            return None;
        }
        0
    };
    let mut groups = Vec::with_capacity(8);
    for g in head.iter().chain(std::iter::repeat_n(&"0".to_owned(), fill)).chain(rest.iter()) {
        if g.is_empty() || g.len() > 4 {
            return None;
        }
        groups.push(u16::from_str_radix(g, 16).ok()?);
    }
    groups.try_into().ok()
}

/// Is this address inside a private network: RFC 1918, link-local, loopback, unique-local or an mDNS name?
/// CGNAT space (100.64.0.0/10, also Tailscale) is deliberately not private.
pub fn is_private_address(raw: &str) -> bool {
    let addr = raw.trim().trim_start_matches('[').trim_end_matches(']');
    if addr.to_ascii_lowercase().ends_with(".local") {
        return true;
    }
    if let Some([a, b, _, _]) = ipv4(addr) {
        return a == 10 || a == 127 || (a == 172 && (16..=31).contains(&b)) || (a == 192 && b == 168) || (a == 169 && b == 254);
    }
    let Some(v6) = ipv6(addr) else { return false };
    if v6[..7].iter().all(|&g| g == 0) && v6[7] == 1 {
        return true;
    }
    if v6[..5].iter().all(|&g| g == 0) && v6[5] == 0xffff {
        return is_private_address(&format!("{}.{}.{}.{}", v6[6] >> 8, v6[6] & 255, v6[7] >> 8, v6[7] & 255));
    }
    (v6[0] & 0xfe00) == 0xfc00 || (v6[0] & 0xffc0) == 0xfe80
}

fn same_v6_subnet(a: &str, b: &str) -> bool {
    matches!((ipv6(a), ipv6(b)), (Some(x), Some(y)) if x[..4] == y[..4])
}

const LAN_RTT_MS: f64 = 3.0;

pub struct Cand<'a> {
    pub kind: Option<&'a str>,
    pub address: Option<&'a str>,
}

/// Route of the selected pair. Order: relay, then lan, then direct.
pub fn classify_route(local: &Cand, remote: &Cand, rtt_ms: Option<f64>) -> Route {
    if local.kind == Some("relay") || remote.kind == Some("relay") {
        return Route::Relay;
    }
    if rtt_ms.is_some_and(|r| r < LAN_RTT_MS) {
        return Route::Lan;
    }
    let direct = |t: Option<&str>| matches!(t, Some("host") | Some("prflx"));
    if !direct(local.kind) || !direct(remote.kind) {
        return Route::Direct;
    }
    let (Some(la), Some(ra)) = (local.address.filter(|a| !a.is_empty()), remote.address.filter(|a| !a.is_empty())) else {
        return if local.kind == Some("host") && remote.kind == Some("host") { Route::Lan } else { Route::Direct };
    };
    let la = la.trim_start_matches('[').trim_end_matches(']');
    let ra = ra.trim_start_matches('[').trim_end_matches(']');
    if is_private_address(la) && is_private_address(ra) {
        return Route::Lan;
    }
    if same_v6_subnet(la, ra) { Route::Lan } else { Route::Direct }
}

pub fn snap_frame(ms: f64) -> u32 {
    if (7.0..14.0).contains(&ms) {
        10
    } else if (14.0..28.0).contains(&ms) {
        20
    } else if (28.0..50.0).contains(&ms) {
        40
    } else {
        ms.round() as u32
    }
}

/// rtt/2 + jitter buffer + packet length + local output + local chain, ms.
pub fn estimate_delay(rtt_ms: f64, jitter_buffer_ms: f64, frame_ms: Option<u32>, output_ms: f64, chain_ms: f64) -> u32 {
    (rtt_ms / 2.0 + jitter_buffer_ms + frame_ms.unwrap_or(20) as f64 + output_ms + chain_ms).round().max(0.0) as u32
}

#[cfg(test)]
mod tests {
    use super::*;

    fn c<'a>(kind: &'a str, address: &'a str) -> Cand<'a> {
        Cand { kind: Some(kind), address: if address.is_empty() { None } else { Some(address) } }
    }

    #[test]
    fn private_addresses() {
        for a in ["10.0.0.5", "192.168.1.9", "172.16.0.1", "172.31.255.1", "127.0.0.1", "169.254.1.1", "fe80::1", "fd12::3", "::1", "abc.local", "::ffff:192.168.0.2", "[fe80::1%en0]"] {
            assert!(is_private_address(a), "{a}");
        }
        for a in ["8.8.8.8", "172.32.0.1", "100.64.0.1", "2001:db8::1", "example.com", "300.1.1.1", ""] {
            assert!(!is_private_address(a), "{a}");
        }
    }

    #[test]
    fn routes() {
        assert_eq!(classify_route(&c("host", "192.168.1.2"), &c("host", "192.168.1.9"), Some(10.0)), Route::Lan);
        assert_eq!(classify_route(&c("srflx", "1.2.3.4"), &c("srflx", "5.6.7.8"), Some(40.0)), Route::Direct);
        assert_eq!(classify_route(&c("host", "1.2.3.4"), &c("relay", "5.6.7.8"), Some(1.0)), Route::Relay);
        assert_eq!(classify_route(&c("srflx", "1.2.3.4"), &c("srflx", "5.6.7.8"), Some(1.5)), Route::Lan);
        assert_eq!(classify_route(&c("host", ""), &c("host", ""), None), Route::Lan);
        assert_eq!(classify_route(&c("host", ""), &c("prflx", ""), None), Route::Direct);
        assert_eq!(classify_route(&c("host", "2a01:1:2:3::5"), &c("host", "2a01:1:2:3::9"), Some(8.0)), Route::Lan);
        assert_eq!(classify_route(&c("host", "10.0.0.2"), &c("host", "abc.local"), Some(8.0)), Route::Lan);
    }

    #[test]
    fn delay() {
        assert_eq!(snap_frame(9.7), 10);
        assert_eq!(snap_frame(20.4), 20);
        assert_eq!(snap_frame(100.0), 100);
        assert_eq!(estimate_delay(20.0, 15.4, Some(10), 8.0, 5.0), 48);
    }
}
