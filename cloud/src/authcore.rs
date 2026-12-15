//! Pure account logic: session kinds and expiry, the QR match number, Telegram verification, cookies and
//! redirect safety. No runtime access, so everything here is unit-tested with `cargo test`.

use crate::util::{b64url_decode, ct_eq, hex, hmac_sha256, sha256, sha256_hex};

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

/// The 2-digit number (10..=99) both screens show during QR sign-in. Derived from the code, so the PC, the
/// phone and the server always agree without storing anything.
pub fn match_number(code: &str) -> u32 {
    let h = sha256(code.as_bytes());
    let n = u32::from_be_bytes([h[0], h[1], h[2], h[3]]);
    10 + n % 90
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

pub fn session_cookie(token: &str, max_age_s: u64, secure: bool) -> String {
    format!("{COOKIE_NAME}={token}; Path=/; Max-Age={max_age_s}; HttpOnly; SameSite=Lax{}", if secure { "; Secure" } else { "" })
}

pub fn clear_cookie(name: &str, secure: bool) -> String {
    format!("{name}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax{}", if secure { "; Secure" } else { "" })
}

/// Same name rules as chat nicknames.
pub fn display_name(raw: &str, fallback: &str) -> String {
    let n = crate::core::clean_name(raw);
    if n.is_empty() { fallback.to_string() } else { n }
}

#[derive(Debug, PartialEq, Eq)]
pub enum TelegramError {
    MissingHash,
    BadHash,
    Expired,
}

/// Telegram Login Widget check: `hash` must equal HMAC-SHA256 of the sorted `key=value` lines under
/// SHA256(bot token), and `auth_date` must be recent. https://core.telegram.org/widgets/login#checking-authorization
pub fn verify_telegram(params: &[(String, String)], bot_token: &str, now_s: u64) -> Result<(), TelegramError> {
    let hash = params.iter().find(|(k, _)| k == "hash").map(|(_, v)| v.as_str()).ok_or(TelegramError::MissingHash)?;
    let mut lines: Vec<String> = params.iter().filter(|(k, _)| k != "hash").map(|(k, v)| format!("{k}={v}")).collect();
    lines.sort();
    let key = sha256(bot_token.as_bytes());
    let expected = hex(&hmac_sha256(&key, lines.join("\n").as_bytes()));
    if !ct_eq(&expected, &hash.to_lowercase()) {
        return Err(TelegramError::BadHash);
    }
    let date: u64 = params.iter().find(|(k, _)| k == "auth_date").and_then(|(_, v)| v.parse().ok()).unwrap_or(0);
    if now_s.saturating_sub(date) > 86_400 || date > now_s + 300 {
        return Err(TelegramError::Expired);
    }
    Ok(())
}

/// The payload of a JWT, without checking the signature. Only for an `id_token` that Google handed us directly
/// over TLS in the token response, which the OpenID spec allows.
pub fn jwt_payload(jwt: &str) -> Option<serde_json::Value> {
    let part = jwt.split('.').nth(1)?;
    serde_json::from_slice(&b64url_decode(part)?).ok()
}

#[cfg(test)]
mod tests {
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
        let c = session_cookie("tok", 60, true);
        assert!(c.contains("HttpOnly") && c.contains("Secure") && c.contains("SameSite=Lax") && c.contains("Max-Age=60"));
        assert!(!session_cookie("tok", 60, false).contains("Secure"));
        assert_eq!(parse_cookie("a=1; callout_sid=xyz; b=2", COOKIE_NAME).as_deref(), Some("xyz"));
        assert_eq!(parse_cookie("a=1", COOKIE_NAME), None);
        assert_eq!(parse_cookie("callout_sid=", COOKIE_NAME), None);
    }

    #[test]
    fn match_number_is_two_digits_and_stable() {
        for i in 0..500 {
            let n = match_number(&format!("code-{i}"));
            assert!((10..=99).contains(&n), "{n}");
        }
        assert_eq!(match_number("abc"), match_number("abc"));
        let distinct: std::collections::HashSet<_> = (0..200).map(|i| match_number(&format!("c{i}"))).collect();
        assert!(distinct.len() > 40);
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

    fn signed(bot: &str, pairs: &[(&str, &str)]) -> Vec<(String, String)> {
        let mut lines: Vec<String> = pairs.iter().map(|(k, v)| format!("{k}={v}")).collect();
        lines.sort();
        let h = hex(&hmac_sha256(&sha256(bot.as_bytes()), lines.join("\n").as_bytes()));
        let mut v: Vec<(String, String)> = pairs.iter().map(|(k, v)| (k.to_string(), v.to_string())).collect();
        v.push(("hash".into(), h));
        v
    }

    #[test]
    fn telegram_login_accepts_a_good_signature() {
        let p = signed("123:ABC", &[("id", "42"), ("first_name", "Ana"), ("auth_date", "1000000")]);
        assert_eq!(verify_telegram(&p, "123:ABC", 1_000_100), Ok(()));
    }

    #[test]
    fn telegram_login_rejects_tampering_wrong_token_and_old_logins() {
        let p = signed("123:ABC", &[("id", "42"), ("first_name", "Ana"), ("auth_date", "1000000")]);
        assert_eq!(verify_telegram(&p, "other:token", 1_000_100), Err(TelegramError::BadHash));
        let mut t = p.clone();
        t[0].1 = "43".into();
        assert_eq!(verify_telegram(&t, "123:ABC", 1_000_100), Err(TelegramError::BadHash));
        assert_eq!(verify_telegram(&p, "123:ABC", 1_000_000 + 86_401), Err(TelegramError::Expired));
        let no_hash: Vec<_> = p.iter().filter(|(k, _)| k != "hash").cloned().collect();
        assert_eq!(verify_telegram(&no_hash, "123:ABC", 1_000_100), Err(TelegramError::MissingHash));
    }

    #[test]
    fn jwt_payload_is_read() {
        let payload = crate::util::b64url(br#"{"sub":"123","name":"Ana"}"#);
        let v = jwt_payload(&format!("e30.{payload}.sig")).unwrap();
        assert_eq!(v["sub"], "123");
        assert!(jwt_payload("nope").is_none());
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
