//! Small stateless building blocks in the Family style: tiles, pills, circles with glyphs, toggles, the 44px
//! pill slider. Neutral by design; the views decide what they mean.

use crate::{motion, tokens::Palette};
use gpui::{
    AnimationExt as _, AnyElement, App, Bounds, CursorStyle, ElementId, Hsla, MouseButton, Pixels, SharedString, SpringAnimation,
    Stateful, Window, canvas, div, prelude::*, px, svg,
};
use std::{cell::Cell, rc::Rc};

pub use crate::theme::BODY;

pub fn icon(name: &str, size: f32, color: Hsla) -> gpui::Svg {
    svg().path(format!("icons/{name}.svg")).size(px(size)).flex_none().text_color(color)
}

pub const GLYPHS: [&str; 8] = ["bolt", "moon", "flame", "leaf", "star", "crown", "ghost", "wave"];

pub fn glyph(idx: usize, size: f32, color: Hsla) -> gpui::Svg {
    svg().path(format!("glyphs/{}.svg", GLYPHS[idx % GLYPHS.len()])).size(px(size)).flex_none().text_color(color)
}

/// A stable pick from a name, so a person or room keeps its glyph and colour.
pub fn hash(s: &str) -> usize {
    let mut h: u32 = 2166136261;
    for b in s.bytes() {
        h ^= b as u32;
        h = h.wrapping_mul(16777619);
    }
    h as usize
}

pub fn alpha(mut c: Hsla, a: f32) -> Hsla {
    c.a = a;
    c
}

/// A solid circle with a white glyph. The speaking ring sits outside it: `ring` is (opacity, gap, thickness).
pub fn circle(pal: &Palette, color: Hsla, graphite: bool, glyph_idx: usize, size: f32, ring: Option<(f32, f32, f32)>) -> gpui::Div {
    let mut disc = div().absolute().top_0().left_0().size(px(size)).rounded_full().bg(color).flex().items_center().justify_center();
    if graphite && pal.dark {
        disc = disc.border_1().border_color(Hsla { h: 0.0, s: 0.0, l: 1.0, a: 0.08 });
    }
    disc = disc.child(glyph(glyph_idx, (size * 0.5).round(), gpui::white()));
    let mut c = div().relative().flex_none().size(px(size)).child(disc);
    if let Some((a, gap, rw)) = ring.filter(|r| r.0 > 0.01) {
        let o = gap + rw;
        c = c.child(
            div()
                .absolute()
                .top(px(-o))
                .left(px(-o))
                .size(px(size + 2.0 * o))
                .rounded_full()
                .when(rw >= 3.0, |d| d.border_3())
                .when(rw < 3.0, |d| d.border_2())
                .border_color(alpha(color, a)),
        );
    }
    c
}

/// A plain tile: 52 high, radius 18, the tile colour, a darker tone on hover and press.
pub fn tile(id: impl Into<ElementId>, pal: &Palette) -> Stateful<gpui::Div> {
    let (t, tp) = (pal.tile, pal.tile_p);
    div()
        .id(id)
        .relative()
        .w_full()
        .h(px(crate::theme::TILE_H))
        .px(px(16.))
        .flex()
        .flex_none()
        .items_center()
        .gap(px(8.))
        .rounded(px(crate::theme::TILE_R))
        .bg(t)
        .text_color(pal.text)
        .font_weight(gpui::FontWeight::MEDIUM)
        .cursor(CursorStyle::PointingHand)
        .hover(move |s| s.bg(tp))
        .active(move |s| s.bg(tp))
}

/// A tile with the value on the right and a chevron: a row in the settings list.
pub fn nav_row(id: impl Into<ElementId>, ic: &str, text: &str, value: &str, pal: &Palette) -> Stateful<gpui::Div> {
    tile(id, pal)
        .child(icon(ic, 20., pal.text))
        .child(div().ml(px(4.)).child(SharedString::from(text.to_string())))
        .child(
            div()
                .ml_auto()
                .max_w(px(160.))
                .truncate()
                .text_size(px(14.))
                .font_weight(gpui::FontWeight::NORMAL)
                .text_color(pal.text2)
                .child(SharedString::from(value.to_string())),
        )
        .child(icon("forward", 18., pal.text2))
}

/// The one main button: a full pill, 48 high.
pub fn main_button(id: impl Into<ElementId>, label: &str, pal: &Palette) -> Stateful<gpui::Div> {
    pill_button(id, label, pal.btn, pal.btn_t, pal)
}

pub fn tile_button(id: impl Into<ElementId>, label: &str, pal: &Palette) -> Stateful<gpui::Div> {
    pill_button(id, label, pal.tile, pal.text, pal)
}

fn pill_button(id: impl Into<ElementId>, label: &str, bg: Hsla, fg: Hsla, pal: &Palette) -> Stateful<gpui::Div> {
    let hover = if bg == pal.tile { pal.tile_p } else { alpha(bg, 0.9) };
    div()
        .id(id)
        .relative()
        .w_full()
        .h(px(crate::theme::BTN_H))
        .flex()
        .flex_none()
        .items_center()
        .justify_center()
        .rounded(px(24.))
        .bg(bg)
        .text_color(fg)
        .font_weight(gpui::FontWeight::SEMIBOLD)
        .cursor(CursorStyle::PointingHand)
        .hover(move |s| s.bg(hover))
        .child(SharedString::from(label.to_string()))
}

/// A label that fades in again whenever its text changes ("Copy link" to "Copied").
pub fn morph_label(id: &str, text: &str) -> AnyElement {
    div()
        .child(SharedString::from(text.to_string()))
        .with_animation(
            SharedString::from(format!("{id}-{text}")),
            gpui::Animation::new(std::time::Duration::from_millis(200)).with_easing(motion::ease_out),
            |d, t| d.opacity(0.25 + 0.75 * t),
        )
        .into_any_element()
}

/// The switch from the settings rows. The knob is a spring keyed by the element id.
pub fn toggle(id: impl Into<ElementId>, on: bool, pal: &Palette) -> Stateful<gpui::Div> {
    let id: ElementId = id.into();
    let knob_id = SharedString::from(format!("{id:?}-knob"));
    let (off_bg, on_bg, knob_off, knob_on) = (pal.tile_p, pal.green, pal.text, gpui::white());
    let knob = div().absolute().top(px(3.)).size(px(20.)).rounded_full().with_spring(
        knob_id,
        SpringAnimation::new(motion::QUICK).to(if on { 1.0f32 } else { 0.0 }),
        move |d, v| {
            let k = if v > 0.5 { knob_on } else { knob_off };
            d.left(px(3.0 + 18.0 * v)).bg(k)
        },
    );
    div()
        .id(id)
        .relative()
        .flex_none()
        .w(px(44.))
        .h(px(26.))
        .rounded(px(13.))
        .bg(if on { on_bg } else { off_bg })
        .cursor(CursorStyle::PointingHand)
        .child(knob)
}

/// A key chip.
pub fn key(text: &str, pal: &Palette) -> gpui::Div {
    div()
        .min_w(px(24.))
        .h(px(24.))
        .px(px(8.))
        .flex()
        .items_center()
        .justify_center()
        .rounded(px(8.))
        .bg(pal.tile_p)
        .text_size(px(12.))
        .font_weight(gpui::FontWeight::SEMIBOLD)
        .text_color(pal.text)
        .child(SharedString::from(text.to_string()))
}

#[derive(Clone, Default)]
pub struct TrackBounds(pub Rc<Cell<Bounds<Pixels>>>);

/// The 44px pill slider: the tile colour with a fill that grows from the left, and the label drawn twice so it
/// reads on both layers. `value` is 0..1, `shown` is the text on the right.
#[allow(clippy::too_many_arguments)]
pub fn slider(
    id: impl Into<ElementId>,
    label: &str,
    shown: &str,
    value: f32,
    bounds: &TrackBounds,
    pal: &Palette,
    on_change: impl Fn(f32, &mut Window, &mut App) + 'static,
) -> Stateful<gpui::Div> {
    let cell = bounds.0.clone();
    let cell2 = bounds.0.clone();
    let cell3 = bounds.0.clone();
    let on_change = Rc::new(on_change);
    let (a, b) = (on_change.clone(), on_change);
    let frac = move |x: Pixels, c: &Cell<Bounds<Pixels>>| {
        let bnd = c.get();
        if bnd.size.width <= px(0.) { 0.0 } else { ((x - bnd.left()) / bnd.size.width).clamp(0.0, 1.0) }
    };
    let v = value.clamp(0.0, 1.0);
    let w = bounds.0.get().size.width;
    let row = |text_color: Hsla, label: &str, shown: &str, width: Option<Pixels>| {
        let mut r = div()
            .h(px(44.))
            .px(px(18.))
            .flex()
            .items_center()
            .justify_between()
            .text_color(text_color)
            .font_weight(gpui::FontWeight::MEDIUM)
            .child(SharedString::from(label.to_string()))
            .child(SharedString::from(shown.to_string()));
        r = match width {
            Some(w) => r.w(w).flex_none(),
            None => r.w_full(),
        };
        r
    };
    div()
        .id(id)
        .relative()
        .w_full()
        .h(px(44.))
        .rounded(px(22.))
        .bg(pal.tile)
        .overflow_hidden()
        .cursor(CursorStyle::PointingHand)
        .on_mouse_down(MouseButton::Left, move |e, w, cx| a(frac(e.position.x, &cell2), w, cx))
        .on_mouse_move(move |e, w, cx| {
            if e.pressed_button == Some(MouseButton::Left) {
                b(frac(e.position.x, &cell3), w, cx)
            }
        })
        .child(canvas(move |bnd, _, _| cell.set(bnd), |_, _, _, _| {}).absolute().size_full())
        .child(row(pal.text, label, shown, None))
        .child(
            div()
                .absolute()
                .top_0()
                .left_0()
                .h(px(44.))
                .w(gpui::relative(v))
                .overflow_hidden()
                .rounded_tl(px(22.))
                .rounded_bl(px(22.))
                .bg(pal.btn)
                .child(row(pal.btn_t, label, shown, Some(if w > px(0.) { w } else { px(372.) }))),
        )
}

/// A thin level meter: the live mic level and the gate threshold.
pub fn meter(level: f32, threshold: Option<f32>, pal: &Palette) -> gpui::Div {
    let l = level.clamp(0.0, 1.0);
    let over = threshold.is_none_or(|t| l >= t);
    div()
        .relative()
        .h(px(8.))
        .flex_1()
        .rounded_full()
        .bg(pal.tile_p)
        .overflow_hidden()
        .child(div().h_full().w(gpui::relative(l)).rounded_full().bg(if over { pal.green } else { pal.text2 }))
        .when_some(threshold, |d, t| {
            d.child(div().absolute().top_0().bottom_0().left(gpui::relative(t.clamp(0.0, 1.0))).w(px(2.)).bg(pal.text))
        })
}

/// The lowercase caption above a group of controls.
pub fn caption(text: &str, pal: &Palette) -> gpui::Div {
    div().mx(px(4.)).mb(px(10.)).text_size(px(14.)).font_weight(gpui::FontWeight::MEDIUM).text_color(pal.text2).child(SharedString::from(text.to_string()))
}

pub fn note(text: &str, pal: &Palette) -> gpui::Div {
    div().mx(px(4.)).text_size(px(14.)).line_height(px(20.)).text_color(pal.text2).child(SharedString::from(text.to_string()))
}
