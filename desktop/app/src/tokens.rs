//! Design tokens, parsed from `shared/tokens.json` so that no colour is written twice.

use gpui::{Global, Hsla, Rgba};
use serde::Deserialize;
use std::collections::HashMap;

const RAW: &str = include_str!("../../../shared/tokens.json");

#[derive(Deserialize)]
struct Raw {
    people: Vec<String>,
    #[serde(rename = "onPerson")]
    on_person: String,
    dark: HashMap<String, String>,
    light: HashMap<String, String>,
    radius: HashMap<String, f32>,
}

/// Parses `#rrggbb` (or `#rgb`).
pub fn parse_hex(s: &str) -> Option<[u8; 3]> {
    let h = s.strip_prefix('#')?;
    let full: String = match h.len() {
        3 => h.chars().flat_map(|c| [c, c]).collect(),
        6 => h.to_string(),
        _ => return None,
    };
    let v = u32::from_str_radix(&full, 16).ok()?;
    Some([(v >> 16) as u8, (v >> 8) as u8, v as u8])
}

fn color(s: &str) -> Hsla {
    let [r, g, b] = parse_hex(s).unwrap_or([255, 0, 255]);
    Rgba { r: r as f32 / 255.0, g: g as f32 / 255.0, b: b as f32 / 255.0, a: 1.0 }.into()
}

#[derive(Clone)]
pub struct Palette {
    pub dark: bool,
    pub background: Hsla,
    pub surface: Hsla,
    pub raised: Hsla,
    pub border: Hsla,
    pub text: Hsla,
    pub muted: Hsla,
    pub ok: Hsla,
    pub warn: Hsla,
    pub bad: Hsla,
    pub on_person: Hsla,
    pub people: Vec<Hsla>,
    pub r_control: f32,
    pub r_row: f32,
    pub r_panel: f32,
}

impl Global for Palette {}

impl Palette {
    pub fn load(dark: bool) -> Palette {
        let raw: Raw = serde_json::from_str(RAW).expect("shared/tokens.json is valid");
        let t = if dark { &raw.dark } else { &raw.light };
        let get = |k: &str| color(t.get(k).map(String::as_str).unwrap_or("#ff00ff"));
        Palette {
            dark,
            background: get("background"),
            surface: get("surface"),
            raised: get("raised"),
            border: get("border"),
            text: get("text"),
            muted: get("muted"),
            ok: get("ok"),
            warn: get("warn"),
            bad: get("bad"),
            on_person: color(&raw.on_person),
            people: raw.people.iter().map(|p| color(p)).collect(),
            r_control: raw.radius["control"],
            r_row: raw.radius["row"],
            r_panel: raw.radius["panel"],
        }
    }

    /// The colour CS2 gave this teammate.
    pub fn person(&self, color: usize) -> Hsla {
        self.people[color % self.people.len()]
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hex_parses() {
        assert_eq!(parse_hex("#14161b"), Some([0x14, 0x16, 0x1b]));
        assert_eq!(parse_hex("#fff"), Some([255, 255, 255]));
        assert_eq!(parse_hex("14161b"), None);
        assert_eq!(parse_hex("#12345"), None);
    }

    #[test]
    fn tokens_load_for_both_themes() {
        for dark in [true, false] {
            let p = Palette::load(dark);
            assert_eq!(p.people.len(), 10);
            assert_eq!(p.person(13), p.people[3]);
            assert!(p.r_panel > p.r_row && p.r_row > p.r_control);
        }
    }
}
