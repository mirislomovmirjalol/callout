//! Things drawn with paths: the voice line, the close button that turns into a back arrow, the QR dots.

use crate::{motion::lerp, qr::Qr};
use gpui::{
    Bounds, Hsla, LineCap, LineJoin, PathBuilder, PathStyle, Pixels, Point, StrokeOptions, Window, canvas, linear_color_stop,
    linear_gradient, point, px, quad, size,
};
use std::rc::Rc;

/// Samples kept for the voice line (24 per second) and the pixels between them.
pub const VOICE_N: usize = 170;
const PX: f32 = 6.0;

fn stroke(width: f32) -> PathBuilder {
    PathBuilder::stroke(px(width)).with_style(PathStyle::Stroke(StrokeOptions {
        line_width: width,
        line_cap: LineCap::Round,
        line_join: LineJoin::Round,
        miter_limit: 4.0,
    }))
}

/// Catmull-Rom through the points, as cubic Béziers, like the prototype's canvas.
fn smooth(pb: &mut PathBuilder, pts: &[Point<Pixels>], first: bool) {
    if pts.len() < 2 {
        return;
    }
    if first {
        pb.move_to(pts[0]);
    }
    for i in 0..pts.len() - 1 {
        let p0 = pts[i.saturating_sub(1)];
        let (p1, p2) = (pts[i], pts[i + 1]);
        let p3 = pts[(i + 2).min(pts.len() - 1)];
        let a = point(p1.x + (p2.x - p0.x) / 6.0, p1.y + (p2.y - p0.y) / 6.0);
        let b = point(p2.x - (p3.x - p1.x) / 6.0, p2.y - (p3.y - p1.y) / 6.0);
        pb.cubic_bezier_to(p2, a, b);
    }
}

/// The signature: one smooth white 2px line across the lower third of the room card, drawn live from everybody's
/// voices, scrolling left, flat when quiet. `frac` (0..1) is how far to the next sample, so it moves smoothly.
pub fn voice_line(hist: Rc<Vec<f32>>, frac: f32, color: Hsla) -> gpui::Canvas<()> {
    canvas(
        |_, _, _| (),
        move |b: Bounds<Pixels>, _, window: &mut Window, _| {
            let (w, h) = (f32::from(b.size.width), f32::from(b.size.height));
            if w < 8.0 || hist.len() < 3 {
                return;
            }
            let n = hist.len();
            let base = h - 31.0;
            let amp = (h * 0.23).round();
            let mut pts: Vec<Point<Pixels>> = Vec::with_capacity(n);
            for i in 0..n {
                let v = (hist[i.saturating_sub(1)] + hist[i] * 2.0 + hist[(i + 1).min(n - 1)]) / 4.0;
                let x = w - ((n - 1 - i) as f32 + frac) * PX;
                if x > -PX * 2.0 {
                    pts.push(point(b.origin.x + px(x), b.origin.y + px(base - v * amp)));
                }
            }
            if pts.len() < 2 {
                return;
            }
            // The left quarter fades out; the rest is solid. They share one point so the join does not show.
            let fade_x = b.origin.x + px(w * 0.25);
            let split = pts.iter().position(|p| p.x > fade_x).unwrap_or(pts.len() - 1).max(1);
            let (left, right) = (&pts[..=split.min(pts.len() - 1)], &pts[split.saturating_sub(1)..]);
            if left.len() >= 2 {
                let mut pb = stroke(2.0);
                smooth(&mut pb, left, true);
                if let Ok(path) = pb.build() {
                    let mut c0 = color;
                    c0.a = 0.0;
                    window.paint_path(path, linear_gradient(90.0, linear_color_stop(c0, 0.0), linear_color_stop(color, 1.0)));
                }
            }
            if right.len() >= 2 {
                let mut pb = stroke(2.0);
                smooth(&mut pb, right, true);
                if let Ok(path) = pb.build() {
                    window.paint_path(path, color);
                }
            }
        },
    )
}

/// The tray's close button: an X whose two strokes move into a back arrow as `t` goes 0 to 1.
pub fn close_morph(t: f32, color: Hsla) -> gpui::Canvas<()> {
    canvas(
        |_, _, _| (),
        move |b: Bounds<Pixels>, _, window: &mut Window, _| {
            let o = b.origin;
            let p = |x: f32, y: f32| point(o.x + px(x), o.y + px(y));
            let a = [(lerp(10.5, 11.0, t), lerp(10.5, 15.0, t)), (lerp(19.5, 17.0, t), lerp(19.5, 21.0, t))];
            let c = [(lerp(19.5, 17.0, t), lerp(10.5, 9.0, t)), (lerp(10.5, 11.0, t), lerp(19.5, 15.0, t))];
            for seg in [a, c] {
                let mut pb = stroke(1.75);
                pb.move_to(p(seg[0].0, seg[0].1));
                pb.line_to(p(seg[1].0, seg[1].1));
                if let Ok(path) = pb.build() {
                    window.paint_path(path, color);
                }
            }
        },
    )
}

/// A QR code as rounded dots in `color` on a white card (the card is the parent's background).
pub fn qr_dots(qr: Rc<Qr>, color: Hsla) -> gpui::Canvas<()> {
    canvas(
        |_, _, _| (),
        move |b: Bounds<Pixels>, _, window: &mut Window, _| {
            let n = qr.n;
            let m = f32::from(b.size.width).min(f32::from(b.size.height)) / n as f32;
            let at = |x: f32, y: f32| point(b.origin.x + px(x * m), b.origin.y + px(y * m));
            let rect = |x: f32, y: f32, w: f32, h: f32, r: f32, c: Hsla| {
                quad(Bounds::new(at(x, y), size(px(w * m), px(h * m))), px(r * m), c, 0.0, gpui::transparent_black(), gpui::BorderStyle::default())
            };
            let finder = |x: usize, y: usize| x < 7 && y < 7 || x >= n - 7 && y < 7 || x < 7 && y >= n - 7;
            for y in 0..n {
                for x in 0..n {
                    if qr.is_dark(x, y) && !finder(x, y) {
                        window.paint_quad(rect(x as f32 + 0.04, y as f32 + 0.04, 0.92, 0.92, 0.4, color));
                    }
                }
            }
            for (fx, fy) in [(0.0, 0.0), (n as f32 - 7.0, 0.0), (0.0, n as f32 - 7.0)] {
                window.paint_quad(rect(fx, fy, 7.0, 7.0, 2.1, color));
                window.paint_quad(rect(fx + 1.0, fy + 1.0, 5.0, 5.0, 1.4, gpui::white()));
                window.paint_quad(rect(fx + 2.0, fy + 2.0, 3.0, 3.0, 1.0, color));
            }
        },
    )
}
