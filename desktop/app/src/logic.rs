//! Pure decisions: layout, notice lifetime, chat links, deep links. No GPUI in here so it is all unit tested.

use callout_core::{Corner, Route};

/// How the chat shows: a fixed column on wide windows, a toggled column on medium ones, a tray below that.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ChatMode {
    Fixed,
    Toggle,
    Tray,
}

pub const MIN_WINDOW: (f32, f32) = (360.0, 480.0);

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct RoomLayout {
    pub chat: ChatMode,
    /// The room rail on the left (rooms, new room, join, settings).
    pub rail: bool,
    /// Channel pills in the header card; otherwise one channel button that opens the channels tray.
    pub pills: bool,
}

pub fn room_layout(width: f32) -> RoomLayout {
    let chat = if width >= crate::theme::CHAT_FIXED_MIN {
        ChatMode::Fixed
    } else if width >= crate::theme::CHAT_TOGGLE_MIN {
        ChatMode::Toggle
    } else {
        ChatMode::Tray
    };
    RoomLayout { chat, rail: width >= crate::theme::RAIL_MIN, pills: width >= 760.0 }
}

// ---- notices -------------------------------------------------------------------------------

/// Three seconds on screen plus the 220 ms way out.
pub const NOTICE_LIFETIME_MS: u64 = 3220;
const DROP_MS: u64 = 420;
const FADE_IN_MS: u64 = 160;
const EXIT_MS: u64 = 220;

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct NoticePhase {
    /// 0 = just arrived (above its place), 1 = settled. Linear; the caller eases it.
    pub slide: f32,
    pub alpha: f32,
}

/// What a notice looks like `age_ms` after it arrived; `None` once it is gone.
pub fn notice_phase(age_ms: u64) -> Option<NoticePhase> {
    if age_ms >= NOTICE_LIFETIME_MS {
        return None;
    }
    let slide = (age_ms as f32 / DROP_MS as f32).min(1.0);
    let enter = (age_ms as f32 / FADE_IN_MS as f32).min(1.0);
    let left = NOTICE_LIFETIME_MS - age_ms;
    let exit = (left as f32 / EXIT_MS as f32).min(1.0);
    Some(NoticePhase { slide, alpha: enter.min(exit) })
}

// ---- chat links ----------------------------------------------------------------------------

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Piece {
    Text(String),
    Link(String),
}

/// Splits chat text into plain text and clickable http/https links. Trailing punctuation stays text.
pub fn split_links(text: &str) -> Vec<Piece> {
    let mut out = Vec::new();
    let mut plain = String::new();
    let mut rest = text;
    while !rest.is_empty() {
        let at = ["https://", "http://"].iter().filter_map(|p| find_link_start(rest, p)).min();
        let Some(at) = at else {
            plain.push_str(rest);
            break;
        };
        plain.push_str(&rest[..at]);
        let tail = &rest[at..];
        let end = tail.find(char::is_whitespace).unwrap_or(tail.len());
        let mut url = &tail[..end];
        while let Some(c) = url.chars().last() {
            if ".,;:!?)]}'\"".contains(c) {
                url = &url[..url.len() - c.len_utf8()];
            } else {
                break;
            }
        }
        let scheme_len = if url.starts_with("https://") { 8 } else { 7 };
        if url.len() > scheme_len {
            if !plain.is_empty() {
                out.push(Piece::Text(std::mem::take(&mut plain)));
            }
            out.push(Piece::Link(url.to_string()));
            rest = &tail[url.len()..];
        } else {
            plain.push_str(&tail[..scheme_len]);
            rest = &tail[scheme_len..];
        }
    }
    if !plain.is_empty() {
        out.push(Piece::Text(plain));
    }
    out
}

fn find_link_start(s: &str, scheme: &str) -> Option<usize> {
    let lower = s.to_ascii_lowercase();
    let mut from = 0;
    while let Some(i) = lower[from..].find(scheme) {
        let at = from + i;
        let boundary = at == 0 || s[..at].chars().last().is_some_and(|c| c.is_whitespace() || "([{<\"'".contains(c));
        if boundary {
            return Some(at);
        }
        from = at + scheme.len();
    }
    None
}

// ---- deep links ----------------------------------------------------------------------------

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct DeepLink {
    pub server: Option<String>,
    pub space: String,
    pub raw: String,
}

fn percent_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        match b[i] {
            b'%' if i + 2 < b.len() => {
                let h = std::str::from_utf8(&b[i + 1..i + 3]).ok().and_then(|h| u8::from_str_radix(h, 16).ok());
                if let Some(v) = h {
                    out.push(v);
                    i += 3;
                } else {
                    out.push(b'%');
                    i += 1;
                }
            }
            b'+' => {
                out.push(b' ');
                i += 1;
            }
            c => {
                out.push(c);
                i += 1;
            }
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// `callout://join?server=https%3A%2F%2Fhost&space=name`
pub fn parse_deep_link(url: &str) -> Option<DeepLink> {
    let url = url.trim();
    let rest = url.strip_prefix("callout://")?;
    let (head, query) = rest.split_once('?')?;
    if head.trim_end_matches('/') != "join" {
        return None;
    }
    let (mut server, mut space) = (None, None);
    for pair in query.split('&') {
        let (k, v) = pair.split_once('=').unwrap_or((pair, ""));
        match k {
            "server" if !v.is_empty() => server = Some(percent_decode(v)),
            "space" if !v.is_empty() => space = Some(percent_decode(v)),
            _ => {}
        }
    }
    Some(DeepLink { server, space: space?, raw: url.to_string() })
}

pub fn normalize_server(s: &str) -> String {
    s.trim().trim_end_matches('/').to_ascii_lowercase()
}

/// True when joining this link needs the user's yes first: it names a server other than the saved one.
pub fn deep_link_needs_confirmation(link: &DeepLink, saved_server: &str) -> bool {
    match &link.server {
        Some(s) => normalize_server(s) != normalize_server(saved_server),
        None => false,
    }
}

pub fn host_of(server: &str) -> String {
    let s = server.trim();
    let s = s.split_once("://").map(|x| x.1).unwrap_or(s);
    s.split('/').next().unwrap_or(s).to_string()
}

// ---- small formatting ----------------------------------------------------------------------

pub fn route_label(r: Route) -> &'static str {
    match r {
        Route::Lan => "LAN",
        Route::Direct => "Direct",
        Route::Relay => "Relay",
    }
}

/// "Direct, 24 ms"
pub fn route_line(route: Option<Route>, delay_ms: Option<u32>) -> String {
    match (route, delay_ms) {
        (Some(r), Some(d)) => format!("{}, {} ms", route_label(r), d),
        (Some(r), None) => route_label(r).to_string(),
        (None, Some(d)) => format!("{d} ms"),
        (None, None) => String::new(),
    }
}

/// Clock time of a unix-ms stamp in UTC offset `offset_min`.
pub fn clock(at_ms: i64, offset_min: i32) -> String {
    let secs = at_ms.div_euclid(1000) + offset_min as i64 * 60;
    let day = secs.rem_euclid(86_400);
    format!("{:02}:{:02}", day / 3600, (day % 3600) / 60)
}

/// Where the overlay sits: `(x, y)` of its top-left inside a screen, given sizes and margin.
pub fn overlay_origin(corner: Corner, screen: (f32, f32), size: (f32, f32), margin: f32) -> (f32, f32) {
    let x = match corner {
        Corner::TopLeft | Corner::BottomLeft => margin,
        Corner::TopRight | Corner::BottomRight => screen.0 - size.0 - margin,
    };
    let y = match corner {
        Corner::TopLeft | Corner::TopRight => margin,
        Corner::BottomLeft | Corner::BottomRight => screen.1 - size.1 - margin,
    };
    (x, y)
}

/// Keeps the volume slider on whole percents inside 0..=200.
pub fn clamp_volume(v: f32) -> u32 {
    v.round().clamp(0.0, 200.0) as u32
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn layout_breakpoints() {
        assert_eq!(room_layout(1200.0).chat, ChatMode::Fixed);
        assert_eq!(room_layout(1199.0).chat, ChatMode::Toggle);
        assert_eq!(room_layout(900.0).chat, ChatMode::Toggle);
        assert_eq!(room_layout(899.0).chat, ChatMode::Tray);
        assert!(!room_layout(360.0).rail);
        assert!(room_layout(1000.0).rail && room_layout(1000.0).pills);
    }

    #[test]
    fn notices_expire() {
        assert!(notice_phase(0).unwrap().slide < 0.1);
        assert_eq!(notice_phase(2000).unwrap().alpha, 1.0);
        let fading = notice_phase(NOTICE_LIFETIME_MS - 100).unwrap();
        assert!(fading.alpha < 0.5 && fading.alpha > 0.0);
        assert!(notice_phase(NOTICE_LIFETIME_MS).is_none());
        assert!(notice_phase(9000).is_none());
    }

    #[test]
    fn links_split() {
        assert_eq!(split_links("hello"), vec![Piece::Text("hello".into())]);
        assert_eq!(
            split_links("see https://a.com/x?y=1, ok"),
            vec![Piece::Text("see ".into()), Piece::Link("https://a.com/x?y=1".into()), Piece::Text(", ok".into())]
        );
        assert_eq!(split_links("(http://a.b)"), vec![Piece::Text("(".into()), Piece::Link("http://a.b".into()), Piece::Text(")".into())]);
        // not links
        assert_eq!(split_links("ftp://x and https://"), vec![Piece::Text("ftp://x and https://".into())]);
        assert_eq!(split_links("xhttps://a.com"), vec![Piece::Text("xhttps://a.com".into())]);
        assert_eq!(split_links("javascript:alert(1)"), vec![Piece::Text("javascript:alert(1)".into())]);
        // Cyrillic around a link
        assert_eq!(
            split_links("смотри https://a.com/р"),
            vec![Piece::Text("смотри ".into()), Piece::Link("https://a.com/р".into())]
        );
    }

    #[test]
    fn deep_links() {
        let l = parse_deep_link("callout://join?server=https%3A%2F%2Fcallout.example.com&space=squad-x").unwrap();
        assert_eq!(l.server.as_deref(), Some("https://callout.example.com"));
        assert_eq!(l.space, "squad-x");
        assert!(deep_link_needs_confirmation(&l, "https://other.example.com"));
        assert!(deep_link_needs_confirmation(&l, ""));
        assert!(!deep_link_needs_confirmation(&l, "https://Callout.example.com/"));
        assert!(parse_deep_link("callout://join?server=x").is_none());
        assert!(parse_deep_link("https://join?space=x").is_none());
        assert!(parse_deep_link("callout://other?space=x").is_none());
        let no_server = parse_deep_link("callout://join?space=a%20b").unwrap();
        assert_eq!(no_server.space, "a b");
        assert!(!deep_link_needs_confirmation(&no_server, "https://x"));
        assert_eq!(host_of("https://callout.example.com/"), "callout.example.com");
    }

    #[test]
    fn small_formatting() {
        assert_eq!(route_line(Some(Route::Direct), Some(24)), "Direct, 24 ms");
        assert_eq!(route_line(None, None), "");
        assert_eq!(clock(3_600_000 * 13 + 60_000 * 5, 0), "13:05");
        assert_eq!(clock(0, -90), "22:30");
        assert_eq!(clamp_volume(250.0), 200);
    }

    #[test]
    fn overlay_corners() {
        let o = overlay_origin(Corner::BottomRight, (1920.0, 1080.0), (300.0, 100.0), 20.0);
        assert_eq!(o, (1600.0, 960.0));
        assert_eq!(overlay_origin(Corner::TopLeft, (1920.0, 1080.0), (300.0, 100.0), 20.0), (20.0, 20.0));
    }
}
