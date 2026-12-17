//! Pure account logic: session kinds and expiry, the QR match number, Telegram verification, cookies and
//! redirect safety. No runtime access, so everything here is unit-tested with `cargo test`.

use crate::util::sha256_hex;

pub const DAY_MS: u64 = 24 * 60 * 60 * 1000;
/// A phone stays signed in for a year, refreshed while it is used.
pub const PHONE_TTL_MS: u64 = 365 * DAY_MS;
/// A club PC is signed out after 12 hours, no matter what.
pub const PC_TTL_MS: u64 = 12 * 60 * 60 * 1000;
/// A sliding session is only written back this often (D1 row writes are limited).
pub const REFRESH_AFTER_MS: u64 = DAY_MS;
/// A pairing code lives about a minute.
pub const PAIR_TTL_MS: u64 = 60_000;
pub const COOKIE_NAME: &str = "callout_sid";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    /// A personal device (an iPhone): one year, sliding.
    Phone,
    /// A shared club PC: 12 hours, fixed.
    Pc,
}

impl Kind {
    pub fn as_str(self) -> &'static str {
        match self {
            Kind::Phone => "phone",
            Kind::Pc => "pc",
        }
    }
    pub fn parse(s: &str) -> Kind {
        if s == "phone" { Kind::Phone } else { Kind::Pc }
    }
    pub fn ttl_ms(self) -> u64 {
        match self {
            Kind::Phone => PHONE_TTL_MS,
            Kind::Pc => PC_TTL_MS,
        }
    }
    pub fn sliding(self) -> bool {
        self == Kind::Phone
    }
}

pub fn expiry(kind: Kind, now_ms: u64) -> u64 {
    now_ms + kind.ttl_ms()
}

pub fn is_expired(expires_at: u64, now_ms: u64) -> bool {
    now_ms >= expires_at
}

/// Should this request push the session's expiry forward (and re-send the cookie)?
pub fn needs_refresh(kind: Kind, last_seen: u64, now_ms: u64) -> bool {
    kind.sliding() && now_ms.saturating_sub(last_seen) >= REFRESH_AFTER_MS
}

/// Cookie lifetime in seconds for a session that expires at `expires_at`.
pub fn cookie_max_age(expires_at: u64, now_ms: u64) -> u64 {
    expires_at.saturating_sub(now_ms) / 1000
}

/// What is stored for a token: only its SHA-256.
pub fn token_hash(token: &str) -> String {
    sha256_hex(token)
}

/// A pairing code or claim as the server mints it: 43 base64url characters.
pub fn valid_token_shape(s: &str) -> bool {
    s.len() == 43 && s.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_')
}

/// Only same-site paths are allowed after signing in (no open redirect).
pub fn safe_next(next: &str) -> String {
    let ok = next.starts_with('/')
        && !next.starts_with("//")
        && !next.starts_with("/\\")
        && !next.contains(['\r', '\n', '\\'])
        && !next.starts_with("/api/");
    if ok { next.to_string() } else { "/".to_string() }
}

pub fn parse_cookie(header: &str, name: &str) -> Option<String> {
    header.split(';').find_map(|part| {
        let (k, v) = part.trim().split_once('=')?;
        (k == name && !v.is_empty()).then(|| v.to_string())
    })
}

/// `max_age_s: None` makes a browser-session cookie (no Max-Age, no Expires): the club PC's cookie.
pub fn session_cookie(token: &str, max_age_s: Option<u64>, secure: bool) -> String {
    let age = max_age_s.map(|a| format!("; Max-Age={a}")).unwrap_or_default();
    format!("{COOKIE_NAME}={token}; Path=/{age}; HttpOnly; SameSite=Lax{}", if secure { "; Secure" } else { "" })
}

pub fn clear_cookie(name: &str, secure: bool) -> String {
    format!("{name}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax{}", if secure { "; Secure" } else { "" })
}

/// Same name rules as chat nicknames.
pub fn display_name(raw: &str, fallback: &str) -> String {
    let n = crate::core::clean_name(raw);
    if n.is_empty() { fallback.to_string() } else { n }
}

/// A random 2-digit number (10..=99) for a QR sign-in. It lives only in the database and on the PC.
pub fn random_match() -> u32 {
    let b = crate::util::random_bytes(4);
    10 + u32::from_be_bytes([b[0], b[1], b[2], b[3]]) % 90
}

/// What the phone is shown: `real` and two decoys, in an order that does not reveal which is real.
/// `entropy` is random bytes (32 bytes needed). Always three distinct numbers in 10..=99.
pub fn match_choices(real: u32, entropy: &[u8]) -> Vec<u32> {
    let at = |i: usize| entropy.get(i).copied().unwrap_or(0) as u32;
    let mut out = vec![real];
    let mut i = 0;
    while out.len() < 3 {
        let n = 10 + (at(i) * 256 + at(i + 1)) % 90;
        i += 2;
        if !out.contains(&n) {
            out.push(n);
        }
        if i > 24 {
            // Entropy ran short: walk on from the last number.
            let n = 10 + (out[out.len() - 1] - 10 + 7) % 90;
            if !out.contains(&n) {
                out.push(n);
            }
        }
    }
    // Fisher-Yates over three using the tail of the entropy.
    let (a, b) = (at(28) as usize % 3, at(29) as usize % 2);
    out.swap(2, a);
    out.swap(1, b);
    out
}

/// A coarse, honest "Chrome on Windows" from a User-Agent, for the phone's confirmation screen.
pub fn describe_browser(ua: &str) -> String {
    let browser = if ua.contains("Edg/") {
        "Edge"
    } else if ua.contains("OPR/") || ua.contains("Opera") {
        "Opera"
    } else if ua.contains("Firefox/") {
        "Firefox"
    } else if ua.contains("Chrome/") || ua.contains("CriOS/") {
        "Chrome"
    } else if ua.contains("Safari/") {
        "Safari"
    } else {
        "Browser"
    };
    let os = if ua.contains("Windows") {
        "Windows"
    } else if ua.contains("iPhone") || ua.contains("iPad") {
        "iOS"
    } else if ua.contains("Android") {
        "Android"
    } else if ua.contains("Mac OS X") || ua.contains("Macintosh") {
        "macOS"
    } else if ua.contains("Linux") || ua.contains("X11") {
        "Linux"
    } else {
        "unknown system"
    };
    format!("{browser} on {os}")
}

/// CSRF defence for every state-changing route: the browser's `Origin` must be present and exactly the origin of
/// this request (scheme, host, port), or be in the operator's allow list. No `Origin` means refused, even though
/// browsers always send it on cross-site POSTs, because a missing header is how a forged request would hide.
pub fn origin_ok(origin: Option<&str>, own_origin: &str, extra_allowed: &str) -> bool {
    let Some(o) = origin.map(str::trim).filter(|o| !o.is_empty() && *o != "null") else { return false };
    o == own_origin || extra_allowed.split(',').map(str::trim).any(|a| !a.is_empty() && a == o)
}

/// Passkey and invite codes are typed or pasted by people: reject anything that is not a plain token.
pub fn plain_token(s: &str, max: usize) -> bool {
    !s.is_empty() && s.len() <= max && s.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_')
}

/// The claims of an ID token we just received straight from the provider's token endpoint over TLS (so its
/// signature need not be checked again, per OpenID Connect Core 3.1.3.7), after checking issuer, audience,
/// nonce and expiry. Returns `(sub, name)`.
pub fn oidc_claims(id_token: &str, issuers: &[&str], client_id: &str, nonce: &str, now_ms: u64) -> Option<(String, String)> {
    let payload = id_token.split('.').nth(1)?;
    let v: serde_json::Value = serde_json::from_slice(&crate::util::b64url_decode(payload)?).ok()?;
    let iss_ok = v["iss"].as_str().is_some_and(|i| issuers.contains(&i));
    let aud_ok = match &v["aud"] {
        serde_json::Value::String(a) => a == client_id,
        serde_json::Value::Array(a) => a.iter().any(|x| x.as_str() == Some(client_id)),
        _ => false,
    };
    let exp_ok = v["exp"].as_u64().is_some_and(|e| e * 1000 > now_ms);
    let nonce_ok = v["nonce"].as_str().is_some_and(|n| crate::util::ct_eq(n, nonce));
    if !(iss_ok && aud_ok && exp_ok && nonce_ok) {
        return None;
    }
    let sub = v["sub"].as_str().filter(|s| !s.is_empty() && s.len() <= 128)?.to_string();
    let name = v["name"].as_str().or_else(|| v["preferred_username"].as_str()).or_else(|| v["given_name"].as_str()).unwrap_or("Player");
    Some((sub, display_name(name, "Player")))
}

/// The "network" of a visitor, for telling a club's PCs apart from home: the whole IPv4 address, or the /48 of an
/// IPv6 address (the part a household or club is given; the rest changes by device and over time). Anything that is
/// not an address (a local test run) stands for itself.
pub fn network_of(ip: &str) -> String {
    use std::net::IpAddr;
    match ip.trim().parse::<IpAddr>() {
        Ok(IpAddr::V4(v4)) => v4.to_string(),
        Ok(IpAddr::V6(v6)) => match v6.to_ipv4_mapped() {
            Some(v4) => v4.to_string(),
            None => {
                let s = v6.segments();
                format!("{:x}:{:x}:{:x}::/48", s[0], s[1], s[2])
            }
        },
        Err(_) => ip.trim().to_string(),
    }
}

/// What a per-visitor rate limit counts: an IPv4 address as is, an IPv6 address by its /64 (one host can use any
/// address inside its /64, so counting full addresses would let it dodge every limit).
pub fn limit_net(ip: &str) -> String {
    use std::net::IpAddr;
    match ip.trim().parse::<IpAddr>() {
        Ok(IpAddr::V6(v6)) if v6.to_ipv4_mapped().is_none() => {
            let s = v6.segments();
            format!("{:x}:{:x}:{:x}:{:x}::/64", s[0], s[1], s[2], s[3])
        }
        _ => network_of(ip),
    }
}

/// `here`: an opaque id of the visitor's current network that means something only to this user: the first 16 hex
/// characters of SHA-256 over the user id and the network. The server never logs or stores it.
pub fn here_id(user_id: &str, ip: &str) -> String {
    crate::util::sha256_hex(&format!("{user_id}|{}", network_of(ip)))[..16].to_string()
}

#[cfg(test)]
mod tests {
    #[test]
    fn limits_count_an_ipv6_host_by_its_64() {
        use super::limit_net;
        assert_eq!(limit_net("203.0.113.7"), "203.0.113.7");
        assert_eq!(limit_net("::ffff:203.0.113.7"), "203.0.113.7");
        assert_eq!(limit_net("2001:db8:abcd:12::1"), limit_net("2001:db8:abcd:12:ffff:eeee:dddd:cccc"));
        assert_eq!(limit_net("2001:db8:abcd:12::1"), limit_net("2001:0DB8:ABCD:0012:0:0:0:2"));
        assert_ne!(limit_net("2001:db8:abcd:12::1"), limit_net("2001:db8:abcd:13::1"));
        assert_eq!(limit_net("local"), "local");
    }

    #[test]
    fn here_is_per_user_and_per_network() {
        use super::{here_id, network_of};
        assert_eq!(network_of("203.0.113.7"), "203.0.113.7");
        // The same /48 is the same network, however the address is written.
        assert_eq!(network_of("2001:db8:abcd:1::1"), "2001:db8:abcd::/48");
        assert_eq!(network_of("2001:0DB8:ABCD:0002:0000:0000:0000:00ff"), "2001:db8:abcd::/48");
        assert_eq!(network_of("2001:db8:abcd:ffff:1:2:3:4"), network_of("2001:db8:abcd::9"));
        assert_ne!(network_of("2001:db8:abce::1"), network_of("2001:db8:abcd::1"));
        assert_eq!(network_of("::ffff:203.0.113.7"), "203.0.113.7");
        assert_eq!(network_of("local"), "local");
        let a = here_id("user1", "203.0.113.7");
        assert_eq!(a.len(), 16);
        assert!(a.bytes().all(|c| c.is_ascii_hexdigit()));
        assert_eq!(a, here_id("user1", "203.0.113.7"));
        assert_ne!(a, here_id("user2", "203.0.113.7"), "another person at the same club has another id");
        assert_ne!(a, here_id("user1", "203.0.113.8"));
        assert_eq!(here_id("user1", "2001:db8:abcd:1::1"), here_id("user1", "2001:db8:abcd:2::7"));
    }

    fn jwt(claims: serde_json::Value) -> String {
        format!("x.{}.y", crate::util::b64url(claims.to_string().as_bytes()))
    }

    #[test]
    fn id_token_checks() {
        use super::oidc_claims as c;
        let good = serde_json::json!({ "iss": "https://accounts.google.com", "aud": "cid", "exp": 2_000_000_000u64, "nonce": "n1", "sub": "123", "name": "Ana" });
        let iss = ["https://accounts.google.com", "accounts.google.com"];
        assert_eq!(c(&jwt(good.clone()), &iss, "cid", "n1", 1_000), Some(("123".into(), "Ana".into())));
        assert!(c(&jwt(good.clone()), &iss, "other", "n1", 1_000).is_none(), "audience");
        assert!(c(&jwt(good.clone()), &iss, "cid", "n2", 1_000).is_none(), "nonce");
        assert!(c(&jwt(good.clone()), &iss, "cid", "n1", 2_000_000_001_000).is_none(), "expired");
        assert!(c(&jwt(serde_json::json!({ "iss": "https://evil", "aud": "cid", "exp": 2_000_000_000u64, "nonce": "n1", "sub": "1" })), &iss, "cid", "n1", 1_000).is_none(), "issuer");
        assert!(c("garbage", &iss, "cid", "n1", 1_000).is_none());
    }

    use super::*;

    #[test]
    fn phone_lasts_a_year_and_slides_pc_does_not() {
        assert_eq!(expiry(Kind::Phone, 1000), 1000 + 365 * DAY_MS);
        assert_eq!(expiry(Kind::Pc, 1000), 1000 + 12 * 3600 * 1000);
        assert!(Kind::Phone.sliding());
        assert!(!Kind::Pc.sliding());
    }

    #[test]
    fn expiry_boundary() {
        assert!(!is_expired(100, 99));
        assert!(is_expired(100, 100));
        assert!(is_expired(100, 5000));
    }

    #[test]
    fn refresh_only_for_phones_and_at_most_daily() {
        let t = 10 * DAY_MS;
        assert!(!needs_refresh(Kind::Phone, t, t + DAY_MS - 1));
        assert!(needs_refresh(Kind::Phone, t, t + DAY_MS));
        assert!(!needs_refresh(Kind::Pc, 0, t));
        assert!(!needs_refresh(Kind::Phone, t + 5, t)); // clock went backwards: no write
    }

    #[test]
    fn cookie_lifetime() {
        assert_eq!(cookie_max_age(10_000, 4_000), 6);
        assert_eq!(cookie_max_age(1, 4_000), 0);
    }

    #[test]
    fn cookie_flags() {
        let c = session_cookie("tok", Some(60), true);
        assert!(c.contains("HttpOnly") && c.contains("Secure") && c.contains("SameSite=Lax") && c.contains("Max-Age=60"));
        assert!(!session_cookie("tok", Some(60), false).contains("Secure"));
        let club = session_cookie("tok", None, true);
        assert!(!club.contains("Max-Age") && !club.contains("Expires") && club.contains("HttpOnly"));
        assert_eq!(parse_cookie("a=1; callout_sid=xyz; b=2", COOKIE_NAME).as_deref(), Some("xyz"));
        assert_eq!(parse_cookie("a=1", COOKIE_NAME), None);
        assert_eq!(parse_cookie("callout_sid=", COOKIE_NAME), None);
    }

    #[test]
    fn match_numbers_and_choices() {
        for i in 0..300u32 {
            let real = random_match();
            assert!((10..=99).contains(&real));
            let entropy: Vec<u8> = (0..32).map(|j| (i * 31 + j * 17 + 5) as u8).collect();
            let c = match_choices(real, &entropy);
            assert_eq!(c.len(), 3);
            assert!(c.contains(&real));
            assert!(c.iter().all(|n| (10..=99).contains(n)));
            assert!(c[0] != c[1] && c[1] != c[2] && c[0] != c[2], "{c:?}");
        }
        // Even with no entropy at all the choices are valid and distinct.
        let c = match_choices(50, &[]);
        assert!(c.contains(&50) && c[0] != c[1] && c[1] != c[2] && c[0] != c[2]);
    }

    #[test]
    fn browser_descriptions() {
        assert_eq!(describe_browser("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0 Safari/537.36"), "Chrome on Windows");
        assert_eq!(describe_browser("Mozilla/5.0 (Windows NT 10.0) Chrome/126 Safari/537 Edg/126"), "Edge on Windows");
        assert_eq!(describe_browser("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Safari/604.1"), "Safari on iOS");
        assert_eq!(describe_browser(""), "Browser on unknown system");
    }

    #[test]
    fn origin_check_is_strict() {
        let own = "https://callout.example";
        assert!(origin_ok(Some(own), own, ""));
        assert!(!origin_ok(None, own, ""));
        assert!(!origin_ok(Some("null"), own, ""));
        assert!(!origin_ok(Some("https://callout.example.evil.com"), own, ""));
        assert!(!origin_ok(Some("http://callout.example"), own, ""));
        assert!(!origin_ok(Some("https://callout.example:8443"), own, ""));
        assert!(origin_ok(Some("http://localhost:5173"), own, "http://localhost:5173, x"));
        assert!(!origin_ok(Some("http://localhost:5174"), own, "http://localhost:5173"));
    }

    #[test]
    fn token_shape() {
        assert!(valid_token_shape(&crate::util::new_token()));
        assert!(!valid_token_shape("short"));
        assert!(!valid_token_shape(&"a/".repeat(22)));
    }

    #[test]
    fn redirects_stay_on_site() {
        assert_eq!(safe_next("/r/abc"), "/r/abc");
        assert_eq!(safe_next("/q/xyz?x=1"), "/q/xyz?x=1");
        for bad in ["//evil.com", "https://evil.com", "/\\evil.com", "javascript:alert(1)", "/a\r\nSet-Cookie: x=1", "/api/logout", ""] {
            assert_eq!(safe_next(bad), "/", "{bad}");
        }
    }

    #[test]
    fn only_a_hash_is_stored() {
        let h = token_hash("secret");
        assert_eq!(h.len(), 64);
        assert!(!h.contains("secret"));
    }

    #[test]
    fn display_names() {
        assert_eq!(display_name("  Ana\n", "x"), "Ana");
        assert_eq!(display_name("   ", "Player"), "Player");
    }
}
