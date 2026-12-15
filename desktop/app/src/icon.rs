//! The app icon: coloured level bars on a dark tile, built from the people colours in the design tokens.
//! One description drives the SVG (source of truth for artwork), the tray icons and the PNGs that the
//! packaging scripts turn into .icns and .ico (`callout --write-icon <png> <size>`).

use crate::tokens::parse_hex;

/// (height as a fraction of the tile, index into the people colours)
const BARS: [(f32, usize); 5] = [(0.30, 0), (0.54, 1), (0.74, 2), (0.46, 3), (0.26, 4)];
const BAR_W: f32 = 0.105;
const BAR_GAP: f32 = 0.045;
const TILE_RADIUS: f32 = 0.22;

fn tokens() -> (Vec<[u8; 3]>, [u8; 3], [u8; 3]) {
    let raw: serde_json::Value = serde_json::from_str(include_str!("../../../shared/tokens.json")).expect("tokens");
    let people = raw["people"].as_array().unwrap().iter().map(|v| parse_hex(v.as_str().unwrap()).unwrap()).collect();
    let bg = parse_hex(raw["dark"]["background"].as_str().unwrap()).unwrap();
    let bad = parse_hex(raw["dark"]["bad"].as_str().unwrap()).unwrap();
    (people, bg, bad)
}

fn bar_rects() -> Vec<(f32, f32, f32, f32, usize)> {
    let total = BARS.len() as f32 * BAR_W + (BARS.len() - 1) as f32 * BAR_GAP;
    let x0 = (1.0 - total) / 2.0;
    BARS.iter()
        .enumerate()
        .map(|(i, (h, c))| {
            let x = x0 + i as f32 * (BAR_W + BAR_GAP);
            (x, 0.5 - h / 2.0, BAR_W, *h, *c)
        })
        .collect()
}

fn hex(c: [u8; 3]) -> String {
    format!("#{:02x}{:02x}{:02x}", c[0], c[1], c[2])
}

pub fn svg() -> String {
    let (people, bg, _) = tokens();
    let mut s = String::from("<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 1024 1024\">\n");
    s += &format!("<rect width=\"1024\" height=\"1024\" rx=\"{}\" fill=\"{}\"/>\n", (TILE_RADIUS * 1024.0) as i32, hex(bg));
    for (x, y, w, h, c) in bar_rects() {
        s += &format!(
            "<rect x=\"{:.0}\" y=\"{:.0}\" width=\"{:.0}\" height=\"{:.0}\" rx=\"{:.0}\" fill=\"{}\"/>\n",
            x * 1024.0, y * 1024.0, w * 1024.0, h * 1024.0, w * 512.0, hex(people[c])
        );
    }
    s + "</svg>\n"
}

fn in_round_rect(px: f32, py: f32, x: f32, y: f32, w: f32, h: f32, r: f32) -> bool {
    if px < x || px > x + w || py < y || py > y + h {
        return false;
    }
    let cx = px.max(x + r).min((x + w - r).max(x + r));
    let cy = py.max(y + r).min((y + h - r).max(y + r));
    (px - cx).powi(2) + (py - cy).powi(2) <= r * r
}

/// RGBA pixels, `size` x `size`. `alert` draws a red dot for muted or deafened and greys the bars.
pub fn rgba(size: u32, alert: bool) -> Vec<u8> {
    let (people, bg, bad) = tokens();
    let rects = bar_rects();
    let ss = 4u32;
    let mut out = vec![0u8; (size * size * 4) as usize];
    for py in 0..size {
        for px in 0..size {
            let (mut r, mut g, mut b, mut a) = (0f32, 0f32, 0f32, 0f32);
            for sy in 0..ss {
                for sx in 0..ss {
                    let x = (px as f32 + (sx as f32 + 0.5) / ss as f32) / size as f32;
                    let y = (py as f32 + (sy as f32 + 0.5) / ss as f32) / size as f32;
                    let mut col: Option<[u8; 3]> = None;
                    if in_round_rect(x, y, 0.0, 0.0, 1.0, 1.0, TILE_RADIUS) {
                        col = Some(bg);
                        for (bx, by, bw, bh, c) in &rects {
                            if in_round_rect(x, y, *bx, *by, *bw, *bh, bw / 2.0) {
                                col = Some(if alert { [120, 126, 138] } else { people[*c] });
                            }
                        }
                        if alert && (x - 0.80).powi(2) + (y - 0.22).powi(2) <= 0.14f32.powi(2) {
                            col = Some(bad);
                        }
                    }
                    if let Some(c) = col {
                        r += c[0] as f32;
                        g += c[1] as f32;
                        b += c[2] as f32;
                        a += 1.0;
                    }
                }
            }
            let n = (ss * ss) as f32;
            let i = ((py * size + px) * 4) as usize;
            if a > 0.0 {
                out[i] = (r / a) as u8;
                out[i + 1] = (g / a) as u8;
                out[i + 2] = (b / a) as u8;
                out[i + 3] = (a / n * 255.0) as u8;
            }
        }
    }
    out
}

pub fn write_png(path: &str, size: u32) -> anyhow::Result<()> {
    image::save_buffer(path, &rgba(size, false), size, size, image::ColorType::Rgba8)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn icon_has_transparent_corners_and_coloured_bars() {
        let px = rgba(64, false);
        assert_eq!(px[3], 0, "corner is transparent");
        let mid = ((32 * 64 + 32) * 4) as usize;
        assert_eq!(px[mid + 3], 255);
        assert!(svg().contains("<rect"));
    }
}
