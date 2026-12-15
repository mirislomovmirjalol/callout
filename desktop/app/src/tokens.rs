//! Design tokens from design/SPEC.md: plain ground, vivid objects. Colour lives only inside small solid
//! objects (a room card, a person's circle, one main button); the page, trays and tiles are neutral.

use gpui::{Global, Hsla, Rgba};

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

/// The nine object colours, in the order of the spec. Index 8 is graphite.
pub const OBJECTS: [&str; 9] = ["#1E9BFF", "#14B86A", "#FF8A1F", "#FF3B47", "#8B4DFF", "#10B5C4", "#F03FA8", "#E9A90C", "#2B2B2E"];
pub const GRAPHITE: usize = 8;

/// CS2 gives each teammate a number 0..9; this maps it onto the object colours so a person is the same colour
/// here as in the web app's room.
const PEOPLE: [usize; 10] = [0, 1, 7, 2, 4, 5, 6, 3, 8, 0];

#[derive(Clone)]
pub struct Palette {
    pub dark: bool,
    /// The page behind everything.
    pub page: Hsla,
    pub tray: Hsla,
    pub tile: Hsla,
    pub tile_p: Hsla,
    pub text: Hsla,
    pub text2: Hsla,
    pub hair: Hsla,
    pub scrim: Hsla,
    /// The one main button: white on black in dark, black on white in light.
    pub btn: Hsla,
    pub btn_t: Hsla,
    /// Notice pill.
    pub pill: Hsla,
    pub pill_t: Hsla,
    pub red: Hsla,
    pub green: Hsla,
    pub orange: Hsla,
    pub white: Hsla,
    pub objects: Vec<Hsla>,
    /// Shadow behind trays in light mode; none in dark.
    pub shadow: bool,
}

impl Global for Palette {}

impl Palette {
    pub fn load(dark: bool) -> Palette {
        let c = color;
        let objects: Vec<Hsla> = OBJECTS.iter().map(|o| c(o)).collect();
        let mut p = Palette {
            dark,
            page: c("#000000"),
            tray: c("#1A1A1A"),
            tile: c("#262626"),
            tile_p: c("#303030"),
            text: c("#FFFFFF"),
            text2: c("#9A9A9A"),
            hair: Hsla { h: 0.0, s: 0.0, l: 1.0, a: 0.08 },
            scrim: Hsla { h: 0.0, s: 0.0, l: 0.0, a: 0.6 },
            btn: c("#FFFFFF"),
            btn_t: c("#000000"),
            pill: c("#FFFFFF"),
            pill_t: c("#000000"),
            red: c("#FF3B47"),
            green: c("#14B86A"),
            orange: c("#FF8A1F"),
            white: c("#FFFFFF"),
            objects,
            shadow: false,
        };
        if !dark {
            p.page = c("#FFFFFF");
            p.tray = c("#FFFFFF");
            p.tile = c("#F5F5F7");
            p.tile_p = c("#ECECEF");
            p.text = c("#0B0B0B");
            p.text2 = c("#6B6B70");
            p.hair = Hsla { h: 0.0, s: 0.0, l: 0.0, a: 0.06 };
            p.scrim = Hsla { h: 0.0, s: 0.0, l: 0.0, a: 0.3 };
            p.btn = c("#0B0B0B");
            p.btn_t = c("#FFFFFF");
            p.pill = c("#0B0B0B");
            p.pill_t = c("#FFFFFF");
            p.shadow = true;
        }
        p
    }

    /// An object colour by index in `OBJECTS`.
    pub fn object(&self, i: usize) -> Hsla {
        self.objects[i % self.objects.len()]
    }

    /// The colour CS2 gave this teammate.
    pub fn person(&self, color: usize) -> Hsla {
        self.object(PEOPLE[color % PEOPLE.len()])
    }

    /// Graphite needs a 1px inner edge in dark so it does not vanish on the page.
    pub fn is_graphite_person(color: usize) -> bool {
        PEOPLE[color % PEOPLE.len()] == GRAPHITE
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
            assert_eq!(p.objects.len(), 9);
            assert_eq!(p.person(13), p.person(3));
            assert_eq!(p.page.l, if dark { 0.0 } else { 1.0 });
        }
    }
}
