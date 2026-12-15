//! A quiet "is there a newer release" check. It never blocks start-up, never panics and says nothing when offline.
//!
//! ```ignore
//! let updates = callout_core::update::Updates::start();   // once, at start
//! if let Some(info) = updates.available() { /* show a row that opens info.url */ }
//! ```

use std::{
    sync::{Arc, Mutex},
    time::Duration,
};

const LATEST_URL: &str = "https://api.github.com/repos/mirislomovmirjalol/callout/releases/latest";
const TAG_PREFIX: &str = "desktop-v";
const EVERY: Duration = Duration::from_secs(6 * 60 * 60);

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct UpdateInfo {
    /// For example `0.6.0`.
    pub version: String,
    /// The release page.
    pub url: String,
}

/// Handle to the background checker. Cheap to clone.
#[derive(Clone, Default)]
pub struct Updates {
    found: Arc<Mutex<Option<UpdateInfo>>>,
}

impl Updates {
    /// Starts a background thread that checks now and then every 6 hours. Returns at once.
    pub fn start() -> Updates {
        let updates = Updates::default();
        let found = updates.found.clone();
        let _ = std::thread::Builder::new().name("callout-update".into()).spawn(move || {
            loop {
                if let Some(info) = check(env!("CARGO_PKG_VERSION")) {
                    if let Ok(mut slot) = found.lock() {
                        *slot = Some(info);
                    }
                }
                std::thread::sleep(EVERY);
            }
        });
        updates
    }

    /// The newer release, if one has been found.
    pub fn available(&self) -> Option<UpdateInfo> {
        self.found.lock().ok().and_then(|slot| slot.clone())
    }
}

/// One check. `None` when offline, rate limited, malformed or not newer.
fn check(current: &str) -> Option<UpdateInfo> {
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .timeout_global(Some(Duration::from_secs(10)))
        .build()
        .into();
    let body = agent
        .get(LATEST_URL)
        .header("Accept", "application/vnd.github+json")
        .header("User-Agent", "callout-desktop")
        .call()
        .ok()?
        .into_body()
        .read_to_string()
        .ok()?;
    newer_release(&body, current)
}

/// Pure part of the check: the release JSON and the running version in, the update out.
fn newer_release(json: &str, current: &str) -> Option<UpdateInfo> {
    let value: serde_json::Value = serde_json::from_str(json).ok()?;
    if value["draft"].as_bool() == Some(true) || value["prerelease"].as_bool() == Some(true) {
        return None;
    }
    let tag = value["tag_name"].as_str()?;
    let latest = parse_tag(tag)?;
    if latest <= parse_version(current)? {
        return None;
    }
    let url = value["html_url"].as_str()?;
    if !url.starts_with("https://") {
        return None;
    }
    Some(UpdateInfo { version: tag[TAG_PREFIX.len()..].to_string(), url: url.to_string() })
}

/// `desktop-v1.2.3` -> (1, 2, 3).
fn parse_tag(tag: &str) -> Option<(u64, u64, u64)> {
    parse_version(tag.strip_prefix(TAG_PREFIX)?)
}

/// `1.2.3`, `1.2.3-rc.1` or `1.2.3+build` -> (1, 2, 3). Needs all three numbers.
fn parse_version(text: &str) -> Option<(u64, u64, u64)> {
    let core = text.split(['-', '+']).next()?;
    let mut parts = core.split('.');
    let major = parts.next()?.parse().ok()?;
    let minor = parts.next()?.parse().ok()?;
    let patch = parts.next()?.parse().ok()?;
    parts.next().is_none().then_some((major, minor, patch))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn release(tag: &str) -> String {
        format!(r#"{{"tag_name":"{tag}","html_url":"https://github.com/o/r/releases/tag/{tag}","draft":false,"prerelease":false}}"#)
    }

    #[test]
    fn parses_versions() {
        assert_eq!(parse_version("0.5.0"), Some((0, 5, 0)));
        assert_eq!(parse_version("1.2.3-rc.1"), Some((1, 2, 3)));
        assert_eq!(parse_version("1.2"), None);
        assert_eq!(parse_version("1.2.3.4"), None);
        assert_eq!(parse_version("a.b.c"), None);
        assert_eq!(parse_tag("desktop-v0.10.2"), Some((0, 10, 2)));
        assert_eq!(parse_tag("v0.10.2"), None);
        assert_eq!(parse_tag("server-v1.0.0"), None);
    }

    #[test]
    fn compares_numerically_not_as_text() {
        assert!(newer_release(&release("desktop-v0.10.0"), "0.9.0").is_some());
        assert!(newer_release(&release("desktop-v0.5.0"), "0.5.0").is_none());
        assert!(newer_release(&release("desktop-v0.4.9"), "0.5.0").is_none());
    }

    #[test]
    fn reports_version_and_url() {
        let info = newer_release(&release("desktop-v0.6.0"), "0.5.0").unwrap();
        assert_eq!(info.version, "0.6.0");
        assert!(info.url.ends_with("desktop-v0.6.0"));
    }

    #[test]
    fn ignores_junk_drafts_and_foreign_tags() {
        assert!(newer_release("not json", "0.5.0").is_none());
        assert!(newer_release(&release("v9.0.0"), "0.5.0").is_none());
        let draft = release("desktop-v9.0.0").replace(r#""draft":false"#, r#""draft":true"#);
        assert!(newer_release(&draft, "0.5.0").is_none());
    }
}
