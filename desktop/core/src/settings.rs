//! The settings file, and the parsing of invite links and server addresses.
//!
//! The file is JSON in the OS config folder. It is read tolerantly (a bad field falls back to its default and the
//! rest is kept) and written atomically (a temp file in the same folder, then a rename).

use crate::{Settings, route::is_private_address};
use serde_json::Value;
use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
};

/// `~/Library/Application Support/Callout`, `%APPDATA%\Callout`, or `~/.config/Callout`.
pub fn config_dir() -> Option<PathBuf> {
    let dir = if cfg!(target_os = "macos") {
        PathBuf::from(std::env::var_os("HOME")?).join("Library").join("Application Support")
    } else if cfg!(windows) {
        PathBuf::from(std::env::var_os("APPDATA")?)
    } else if let Some(x) = std::env::var_os("XDG_CONFIG_HOME").filter(|v| !v.is_empty()) {
        PathBuf::from(x)
    } else {
        PathBuf::from(std::env::var_os("HOME")?).join(".config")
    };
    Some(dir.join("Callout"))
}

pub fn default_path() -> Option<PathBuf> {
    config_dir().map(|d| d.join("settings.json"))
}

/// Reads the file; anything missing, unreadable or broken yields defaults for the affected fields.
pub fn load(path: &Path) -> Settings {
    match fs::read(path) {
        Ok(bytes) => parse(&bytes),
        Err(_) => Settings::default(),
    }
}

pub fn parse(bytes: &[u8]) -> Settings {
    let Ok(Value::Object(loaded)) = serde_json::from_slice::<Value>(bytes) else {
        return Settings::default();
    };
    // Start from the defaults and take the fields one at a time: the first one that does not fit is skipped.
    let Ok(Value::Object(mut merged)) = serde_json::to_value(Settings::default()) else {
        return Settings::default();
    };
    for (key, value) in loaded {
        if !merged.contains_key(&key) {
            continue;
        }
        let previous = merged.insert(key.clone(), value);
        if serde_json::from_value::<Settings>(Value::Object(merged.clone())).is_err() {
            match previous {
                Some(p) => merged.insert(key, p),
                None => merged.remove(&key),
            };
        }
    }
    let settings = serde_json::from_value::<Settings>(Value::Object(merged)).unwrap_or_default();
    sanitize(settings)
}

/// Pulls values into their ranges so the rest of the engine can trust them.
pub fn sanitize(mut s: Settings) -> Settings {
    s.nickname = s.nickname.trim().chars().take(24).collect();
    s.threshold = if s.threshold.is_finite() { s.threshold.clamp(-100.0, 0.0) } else { -50.0 };
    s.sound_volume = if s.sound_volume.is_finite() { s.sound_volume.clamp(0.0, 1.0) } else { 0.5 };
    s.overlay_opacity = if s.overlay_opacity.is_finite() { s.overlay_opacity.clamp(0.2, 1.0) } else { 0.85 };
    for v in s.volumes.values_mut() {
        *v = (*v).min(200);
    }
    s.hotkeys.retain(|_, key| !key.trim().is_empty());
    let mut seen = Vec::new();
    s.recent.retain(|r| {
        let keep = !r.is_empty() && !seen.contains(r);
        seen.push(r.clone());
        keep
    });
    s.recent.truncate(8);
    s.muted_people.dedup();
    s.muted_sounds.dedup();
    if !s.server.is_empty() {
        s.server = normalize_server(&s.server).unwrap_or_default();
    }
    if s.input.as_deref() == Some("") {
        s.input = None;
    }
    if s.output.as_deref() == Some("") {
        s.output = None;
    }
    s
}

/// Writes the file atomically.
pub fn save(path: &Path, settings: &Settings) -> std::io::Result<()> {
    let dir = path.parent().unwrap_or(Path::new("."));
    fs::create_dir_all(dir)?;
    let json = serde_json::to_vec_pretty(settings).map_err(std::io::Error::other)?;
    let tmp = dir.join(format!(".{}.{}.tmp", path.file_name().and_then(|n| n.to_str()).unwrap_or("settings"), std::process::id()));
    let result = (|| {
        let mut f = fs::File::create(&tmp)?;
        f.write_all(&json)?;
        f.sync_all()?;
        fs::rename(&tmp, path)
    })();
    if result.is_err() {
        let _ = fs::remove_file(&tmp);
    }
    result
}

// ---- servers and invite links ----------------------------------------------------------------------------------

/// What a join target resolved to.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Target {
    /// Set when the target carried a server (a link).
    pub server: Option<String>,
    pub space: String,
}

const MAX_SPACE: usize = 40;

/// Lowercase, spaces to hyphens, strip anything outside `[a-z0-9-]`, cap at 40, no leading hyphens
/// (`finalizeSpace` in web/src/lib/router.ts).
pub fn sanitize_space(input: &str) -> String {
    let mut out = String::new();
    let mut pending_hyphen = false;
    for c in input.chars().flat_map(|c| c.to_lowercase()) {
        if c.is_whitespace() {
            pending_hyphen = true;
            continue;
        }
        if pending_hyphen {
            out.push('-');
            pending_hyphen = false;
        }
        if c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-' {
            out.push(c);
        }
    }
    if pending_hyphen {
        out.push('-');
    }
    out.chars().take(MAX_SPACE).collect::<String>().trim_start_matches('-').to_owned()
}

fn percent_decode(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        match bytes[i] {
            b'%' if i + 2 < bytes.len() => {
                let hex = std::str::from_utf8(&bytes[i + 1..i + 3]).ok().and_then(|h| u8::from_str_radix(h, 16).ok());
                match hex {
                    Some(b) => {
                        out.push(b);
                        i += 3;
                    }
                    None => {
                        out.push(b'%');
                        i += 1;
                    }
                }
            }
            b'+' => {
                out.push(b' ');
                i += 1;
            }
            b => {
                out.push(b);
                i += 1;
            }
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn is_local_host(host: &str) -> bool {
    let h = host.trim_start_matches('[').trim_end_matches(']').to_ascii_lowercase();
    h == "localhost" || h.ends_with(".localhost") || is_private_address(&h)
}

fn valid_host(host: &str) -> bool {
    if let Some(inner) = host.strip_prefix('[').and_then(|h| h.strip_suffix(']')) {
        return !inner.is_empty() && inner.chars().all(|c| c.is_ascii_hexdigit() || c == ':' || c == '.' || c == '%' || c.is_ascii_alphanumeric());
    }
    !host.is_empty()
        && host.len() <= 253
        && !host.starts_with('.')
        && !host.starts_with('-')
        && host.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '.')
}

/// `http(s)://host[:port]` in canonical form, or None. Plain http is only accepted for localhost and private
/// networks, so a voice session never travels unencrypted over the internet. A missing scheme means https
/// (http for a local address). A path, query or fragment is dropped.
pub fn normalize_server(input: &str) -> Option<String> {
    let input = input.trim();
    let (scheme, rest) = match input.split_once("://") {
        Some((s, r)) => (Some(s.to_ascii_lowercase()), r),
        None => (None, input),
    };
    if matches!(scheme.as_deref(), Some(s) if s != "http" && s != "https") {
        return None;
    }
    let authority = rest.split(['/', '?', '#']).next()?;
    if authority.is_empty() || authority.contains('@') || authority.contains(char::is_whitespace) {
        return None;
    }
    let (host, port) = if let Some(end) = authority.strip_prefix('[').and_then(|_| authority.find(']')) {
        let (h, tail) = authority.split_at(end + 1);
        (h, tail.strip_prefix(':'))
    } else {
        match authority.rsplit_once(':') {
            Some((h, p)) => (h, Some(p)),
            None => (authority, None),
        }
    };
    if !valid_host(host) {
        return None;
    }
    let port = match port {
        Some(p) => {
            let n: u16 = p.parse().ok().filter(|&n| n != 0)?;
            Some(n)
        }
        None => None,
    };
    let local = is_local_host(host);
    let scheme = match scheme {
        Some(s) => s,
        None => if local { "http".to_owned() } else { "https".to_owned() },
    };
    if scheme == "http" && !local {
        return None;
    }
    let host = host.to_ascii_lowercase();
    Some(match port {
        Some(p) => format!("{scheme}://{host}:{p}"),
        None => format!("{scheme}://{host}"),
    })
}

/// Reads `https://host[:port]/r/name`, `host[:port]/r/name`, `callout://join?server=<origin>&space=<name>` or a plain
/// name. None when it is none of those or the space name comes out empty.
pub fn parse_target(input: &str) -> Option<Target> {
    let input = input.trim();
    if input.is_empty() {
        return None;
    }
    if let Some(rest) = input.get(..10).filter(|p| p.eq_ignore_ascii_case("callout://")).and_then(|_| input.get(10..)) {
        let (action, query) = rest.split_once('?')?;
        if !action.trim_end_matches('/').eq_ignore_ascii_case("join") {
            return None;
        }
        let (mut server, mut space) = (None, None);
        for pair in query.split('#').next()?.split('&') {
            let (k, v) = pair.split_once('=').unwrap_or((pair, ""));
            match k {
                "server" => server = Some(percent_decode(v)),
                "space" => space = Some(percent_decode(v)),
                _ => {}
            }
        }
        let space = sanitize_space(&space?);
        if space.is_empty() {
            return None;
        }
        let server = match server.filter(|s| !s.is_empty()) {
            Some(s) => Some(normalize_server(&s)?),
            None => None,
        };
        return Some(Target { server, space });
    }
    if input.contains('/') {
        let (authority_part, path) = match input.split_once("://") {
            Some((scheme, rest)) => {
                if !scheme.eq_ignore_ascii_case("http") && !scheme.eq_ignore_ascii_case("https") {
                    return None;
                }
                let i = rest.find('/')?;
                (&input[..scheme.len() + 3 + i], &rest[i..])
            }
            None => {
                let i = input.find('/')?;
                (&input[..i], &input[i..])
            }
        };
        let path = path.split(['?', '#']).next()?;
        let segment = path.strip_prefix("/r/")?.trim_end_matches('/');
        if segment.is_empty() || segment.contains('/') {
            return None;
        }
        let space = sanitize_space(&percent_decode_path(segment));
        if space.is_empty() {
            return None;
        }
        return Some(Target { server: Some(normalize_server(authority_part)?), space });
    }
    let space = sanitize_space(input);
    (!space.is_empty()).then_some(Target { server: None, space })
}

/// Like the browser's decodeURIComponent: a `+` stays a plus.
fn percent_decode_path(s: &str) -> String {
    percent_decode(&s.replace('+', "%2B"))
}

/// A fresh name for a space made on the spot (`squad-xxx`, the alphabet of randomSpaceName in router.ts).
pub fn random_space(seed: u64) -> String {
    const ALPHABET: &[u8] = b"abcdefghjkmnpqrstuvwxyz23456789";
    let mut x = seed ^ 0x9E37_79B9_7F4A_7C15;
    let mut out = String::from("squad-");
    for _ in 0..3 {
        x ^= x << 13;
        x ^= x >> 7;
        x ^= x << 17;
        out.push(ALPHABET[(x % ALPHABET.len() as u64) as usize] as char);
    }
    out
}

/// The link to send to friends.
pub fn invite_link(server: &str, space: &str) -> String {
    if server.is_empty() { String::new() } else { format!("{}/r/{}", server.trim_end_matches('/'), space) }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{Action, Suppression, TransmitMode};

    fn t(server: Option<&str>, space: &str) -> Option<Target> {
        Some(Target { server: server.map(str::to_owned), space: space.to_owned() })
    }

    #[test]
    fn invite_forms() {
        assert_eq!(parse_target("https://callout.example.com/r/squad-7"), t(Some("https://callout.example.com"), "squad-7"));
        assert_eq!(parse_target("https://callout.example.com:8443/r/Squad%207/"), t(Some("https://callout.example.com:8443"), "squad-7"));
        assert_eq!(parse_target("http://192.168.1.20:8080/r/lan"), t(Some("http://192.168.1.20:8080"), "lan"));
        assert_eq!(parse_target("localhost:8080/r/dev"), t(Some("http://localhost:8080"), "dev"));
        assert_eq!(parse_target("callout.example.com/r/x?y=1#z"), t(Some("https://callout.example.com"), "x"));
        assert_eq!(parse_target("callout://join?server=https%3A%2F%2Fcallout.example.com&space=Team%20One"), t(Some("https://callout.example.com"), "team-one"));
        assert_eq!(parse_target("Team One!"), t(None, "team-one"));
        assert_eq!(parse_target("  --Weird__Name  "), t(None, "weirdname"));
    }

    #[test]
    fn bad_targets() {
        for bad in ["", "   ", "!!!", "https://x.example.com/", "https://x.example.com/room/a", "ftp://x/r/a", "http://evil.example.com/r/a", "callout://join?server=javascript:alert(1)&space=a", "callout://join?space=", "callout://leave?space=a", "https://u:p@x.example.com/r/a", "https://x.example.com/r/a/b"] {
            assert_eq!(parse_target(bad), None, "{bad:?}");
        }
    }

    #[test]
    fn space_names_are_capped_and_clean() {
        let long = "a".repeat(80);
        assert_eq!(sanitize_space(&long).len(), 40);
        assert_eq!(sanitize_space("Ünï Cödé 99"), "n-cd-99");
        assert_eq!(sanitize_space("-a-"), "a-");
    }

    #[test]
    fn server_rules() {
        assert_eq!(normalize_server("https://Callout.Example.com/"), Some("https://callout.example.com".into()));
        assert_eq!(normalize_server("callout.example.com"), Some("https://callout.example.com".into()));
        assert_eq!(normalize_server("http://127.0.0.1:8080"), Some("http://127.0.0.1:8080".into()));
        assert_eq!(normalize_server("http://10.1.2.3"), Some("http://10.1.2.3".into()));
        assert_eq!(normalize_server("http://macbook.local:8080"), Some("http://macbook.local:8080".into()));
        assert_eq!(normalize_server("192.168.0.5:9000"), Some("http://192.168.0.5:9000".into()));
        assert_eq!(normalize_server("http://[::1]:8080"), Some("http://[::1]:8080".into()));
        assert_eq!(normalize_server("https://100.64.1.1"), Some("https://100.64.1.1".into()));
        for bad in ["http://callout.example.com", "http://8.8.8.8", "http://100.64.1.1", "file:///etc/passwd", "ws://x.com", "https://", "https://a b.com", "https://x.com:0", "https://x.com:99999", "https://-x.com", "https://x.com@evil.com", ""] {
            assert_eq!(normalize_server(bad), None, "{bad:?}");
        }
    }

    #[test]
    fn random_names_fit_the_server_rules() {
        for seed in 0..50 {
            let n = random_space(seed);
            assert_eq!(sanitize_space(&n), n);
            assert_eq!(n.len(), 9);
        }
    }

    #[test]
    fn a_bad_field_does_not_cost_the_rest() {
        let s = parse(br#"{"nickname":"Ana","threshold":"loud","transmit":"ptt","theme":"neon","volumes":{"Bo":150,"Cy":900},"sound_volume":3,"future":1,"hotkeys":{"talk":"F9"}}"#);
        assert_eq!(s.nickname, "Ana");
        assert_eq!(s.threshold, -50.0);
        assert_eq!(s.transmit, TransmitMode::Ptt);
        assert_eq!(s.theme, crate::Theme::Dark);
        assert_eq!(s.volumes["Bo"], 150);
        assert_eq!(s.volumes["Cy"], 200);
        assert_eq!(s.sound_volume, 1.0);
        assert_eq!(s.hotkeys.get(&Action::Talk).map(String::as_str), Some("F9"));
        assert_eq!(s.suppression, Suppression::Auto);
    }

    #[test]
    fn garbage_files_give_defaults() {
        assert_eq!(parse(b""), Settings::default());
        assert_eq!(parse(b"[1,2]"), Settings::default());
        assert_eq!(parse(b"{\"nickname\": "), Settings::default());
        assert_eq!(parse(&[0xff, 0xfe, 0x00]), Settings::default());
    }

    #[test]
    fn unsafe_servers_in_the_file_are_dropped() {
        let s = parse(br#"{"server":"http://evil.example.com","nickname":"x"}"#);
        assert_eq!(s.server, "");
        assert_eq!(s.nickname, "x");
    }

    #[test]
    fn save_is_atomic_and_round_trips() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("sub").join("settings.json");
        let mut s = Settings::default();
        s.nickname = "Zed".into();
        s.recent = vec!["a".into(), "b".into(), "a".into()];
        save(&path, &s).unwrap();
        let back = load(&path);
        assert_eq!(back.nickname, "Zed");
        assert_eq!(back.recent, vec!["a", "b"]);
        let leftovers: Vec<_> = fs::read_dir(path.parent().unwrap()).unwrap().map(|e| e.unwrap().file_name()).collect();
        assert_eq!(leftovers.len(), 1, "{leftovers:?}");
        assert_eq!(load(&dir.path().join("missing.json")), Settings::default());
    }
}
