//! Small stateless building blocks: icons, buttons, toggles, sliders. Neutral by design.

use crate::tokens::Palette;
use gpui::{
    AnyElement, App, Bounds, CursorStyle, ElementId, Hsla, MouseButton, Pixels, SharedString, Stateful, Window, canvas,
    div, prelude::*, px, svg,
};
use std::{cell::Cell, rc::Rc};

pub use crate::theme::{BODY, DISPLAY};

pub fn icon(name: &str, size: f32, color: Hsla) -> gpui::Svg {
    svg().path(format!("icons/{name}.svg")).size(px(size)).flex_none().text_color(color)
}

pub fn alpha(mut c: Hsla, a: f32) -> Hsla {
    c.a = a;
    c
}

#[derive(Clone, Copy, PartialEq)]
pub enum Kind {
    Primary,
    Neutral,
    Ghost,
    Danger,
}

pub fn button(id: impl Into<ElementId>, label: &str, kind: Kind, pal: &Palette) -> Stateful<gpui::Div> {
    button_with(id, None, label, kind, pal)
}

pub fn button_with(id: impl Into<ElementId>, prefix: Option<AnyElement>, label: &str, kind: Kind, pal: &Palette) -> Stateful<gpui::Div> {
    let (bg, fg, hover) = match kind {
        Kind::Primary => (pal.text, pal.background, alpha(pal.text, 0.88)),
        Kind::Neutral => (pal.raised, pal.text, alpha(pal.border, 1.0)),
        Kind::Ghost => (gpui::transparent_black(), pal.muted, pal.raised),
        Kind::Danger => (alpha(pal.bad, 0.14), pal.bad, alpha(pal.bad, 0.24)),
    };
    div()
        .id(id)
        .h(px(crate::theme::CONTROL_H))
        .px(px(14.))
        .flex()
        .items_center()
        .justify_center()
        .gap(px(8.))
        .rounded(px(pal.r_control))
        .bg(bg)
        .text_color(fg)
        .text_size(px(14.))
        .font_weight(gpui::FontWeight::SEMIBOLD)
        .cursor(CursorStyle::PointingHand)
        .hover(move |s| s.bg(hover))
        .active(|s| s.opacity(0.85))
        .children(prefix)
        .child(SharedString::from(label.to_string()))
}

pub fn icon_button(id: impl Into<ElementId>, name: &str, pal: &Palette, on: bool) -> Stateful<gpui::Div> {
    div()
        .id(id)
        .size(px(36.))
        .flex()
        .items_center()
        .justify_center()
        .rounded(px(pal.r_control))
        .bg(if on { pal.raised } else { gpui::transparent_black() })
        .cursor(CursorStyle::PointingHand)
        .hover(move |s| s.bg(pal.raised))
        .child(icon(name, 18., if on { pal.text } else { pal.muted }))
}

pub fn label(text: &str, pal: &Palette) -> gpui::Div {
    div()
        .text_size(px(12.))
        .font_weight(gpui::FontWeight::MEDIUM)
        .text_color(pal.muted)
        .child(SharedString::from(text.to_string()))
}

pub fn toggle(id: impl Into<ElementId>, on: bool, pal: &Palette) -> Stateful<gpui::Div> {
    let knob = div()
        .size(px(18.))
        .rounded_full()
        .bg(if on { pal.background } else { pal.muted });
    div()
        .id(id)
        .w(px(42.))
        .h(px(24.))
        .px(px(3.))
        .flex()
        .items_center()
        .when(on, |d| d.justify_end())
        .rounded_full()
        .bg(if on { pal.text } else { pal.raised })
        .border_1()
        .border_color(if on { pal.text } else { pal.border })
        .cursor(CursorStyle::PointingHand)
        .child(knob)
}

/// One of several options, as a row of segments.
pub fn segmented<T: PartialEq + Copy + 'static>(
    id: &'static str,
    options: &[(&'static str, T)],
    current: T,
    pal: &Palette,
    on: impl Fn(T, &mut Window, &mut App) + 'static,
) -> AnyElement {
    let on = Rc::new(on);
    let mut row = div().flex().p(px(3.)).gap(px(2.)).rounded(px(pal.r_control + 3.)).bg(pal.surface).border_1().border_color(pal.border);
    for (i, (name, value)) in options.iter().enumerate() {
        let sel = *value == current;
        let v = *value;
        let on = on.clone();
        row = row.child(
            div()
                .id((id, i))
                .h(px(30.))
                .px(px(12.))
                .flex()
                .items_center()
                .rounded(px(pal.r_control))
                .text_size(px(13.))
                .font_weight(gpui::FontWeight::MEDIUM)
                .cursor(CursorStyle::PointingHand)
                .when(sel, |d| d.bg(pal.raised).text_color(pal.text))
                .when(!sel, |d| d.text_color(pal.muted).hover(move |s| s.text_color(pal.text)))
                .child(*name)
                .on_click(move |_, w, cx| on(v, w, cx)),
        );
    }
    row.into_any_element()
}

#[derive(Clone, Default)]
pub struct TrackBounds(pub Rc<Cell<Bounds<Pixels>>>);

/// A horizontal slider, value 0..1. `bounds` must live as long as the view (one per slider).
pub fn slider(
    id: impl Into<ElementId>,
    value: f32,
    bounds: &TrackBounds,
    pal: &Palette,
    fill_color: Hsla,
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
    div()
        .id(id)
        .h(px(28.))
        .w_full()
        .relative()
        .cursor(CursorStyle::PointingHand)
        .on_mouse_down(MouseButton::Left, move |e, w, cx| a(frac(e.position.x, &cell2), w, cx))
        .on_mouse_move(move |e, w, cx| {
            if e.pressed_button == Some(MouseButton::Left) {
                b(frac(e.position.x, &cell3), w, cx)
            }
        })
        .child(canvas(move |bnd, _, _| cell.set(bnd), |_, _, _, _| {}).absolute().size_full())
        .child(
            div()
                .absolute()
                .top(px(12.))
                .left_0()
                .right_0()
                .h(px(4.))
                .rounded_full()
                .bg(pal.border)
                .child(div().h_full().w(gpui::relative(v)).rounded_full().bg(fill_color)),
        )
        .child(
            div()
                .absolute()
                .top(px(6.))
                .left(gpui::relative(v))
                .ml(px(-8.))
                .size(px(16.))
                .rounded_full()
                .bg(pal.text)
                .border_2()
                .border_color(pal.background),
        )
}

/// A thin level meter used by the gate threshold and the mic test.
pub fn meter(level: f32, threshold: Option<f32>, pal: &Palette) -> gpui::Div {
    let l = level.clamp(0.0, 1.0);
    let over = threshold.is_none_or(|t| l >= t);
    div()
        .relative()
        .h(px(8.))
        .w_full()
        .rounded_full()
        .bg(pal.border)
        .overflow_hidden()
        .child(div().h_full().w(gpui::relative(l)).bg(if over { pal.ok } else { pal.muted }))
        .when_some(threshold, |d, t| {
            d.child(div().absolute().top_0().bottom_0().left(gpui::relative(t.clamp(0.0, 1.0))).w(px(2.)).bg(pal.text))
        })
}

pub fn card(pal: &Palette) -> gpui::Div {
    div().rounded(px(pal.r_panel)).bg(pal.surface).border_1().border_color(pal.border)
}

pub fn kbd(text: &str, pal: &Palette) -> gpui::Div {
    div()
        .px(px(6.))
        .h(px(18.))
        .flex()
        .items_center()
        .rounded(px(5.))
        .border_1()
        .border_color(pal.border)
        .text_size(px(11.))
        .font_weight(gpui::FontWeight::MEDIUM)
        .text_color(pal.muted)
        .child(SharedString::from(text.to_string()))
}
