//! The in-game overlay: a second, borderless, transparent window that only draws people who are talking
//! and short notices. It owns no timers of its own while idle; it is driven by the hub's 33 ms tick,
//! which only runs while something moves, and it only repaints when its view model actually changed.

use crate::{
    hub::{Hub, LiveNotice},
    logic, platform,
    tokens::Palette,
    widgets::{BODY, circle, hash},
};
use callout_core::*;
use gpui::{
    App, Bounds, Context, Entity, FontWeight, SharedString, Window, WindowBackgroundAppearance, WindowHandle,
    WindowKind, WindowOptions, div, point, prelude::*, px, size,
};
use std::time::{Duration, Instant};

pub const WIDTH: f32 = crate::theme::OVERLAY_W;
const ROW_H: f32 = crate::theme::OVERLAY_PILL_H;
const NOTICE_H: f32 = crate::theme::OVERLAY_NOTE_H;
const GAP: f32 = crate::theme::OVERLAY_GAP;
const PAD: f32 = 4.0;
const MARGIN: f32 = crate::theme::OVERLAY_MARGIN;

#[derive(Clone, Debug, PartialEq)]
pub struct Row {
    pub name: String,
    pub color: usize,
    /// 0..=64
    pub fill: u8,
}

#[derive(Clone, Debug, PartialEq)]
pub struct NoticeRow {
    pub id: u64,
    pub kind: NoticeKind,
    pub name: String,
    pub color: Option<usize>,
    pub text: String,
    /// 0..=16
    pub slide: u8,
    /// 0..=16
    pub alpha: u8,
}

#[derive(Clone, Debug, PartialEq, Default)]
pub struct OverlayModel {
    pub rows: Vec<Row>,
    pub notices: Vec<NoticeRow>,
    pub me_flag: Option<&'static str>,
    pub opacity: u8,
    pub corner: Corner,
}

impl OverlayModel {
    pub fn is_empty(&self) -> bool {
        self.rows.is_empty() && self.notices.is_empty() && self.me_flag.is_none()
    }

    /// The smallest window that holds the content.
    pub fn size(&self) -> (f32, f32) {
        let mut h = PAD * 2.0;
        let mut parts = 0;
        if self.me_flag.is_some() {
            h += NOTICE_H;
            parts += 1;
        }
        h += self.rows.len() as f32 * ROW_H;
        h += self.notices.len() as f32 * NOTICE_H;
        parts += self.rows.len() + self.notices.len();
        h += (parts.saturating_sub(1)) as f32 * GAP;
        (WIDTH, h.max(1.0))
    }
}

fn sample_notices() -> Vec<NoticeRow> {
    vec![
        NoticeRow { id: 1, kind: NoticeKind::Joined, name: "Sasha".into(), color: Some(7), text: "joined".into(), slide: 16, alpha: 16 },
        NoticeRow { id: 2, kind: NoticeKind::Chat, name: "Kuba".into(), color: Some(0), text: "mirage in 2 min".into(), slide: 16, alpha: 16 },
    ]
}

/// Derives what the overlay should show right now. Pure apart from `now`.
pub fn build_model(hub: &Hub, flag_visible: bool, now: Instant) -> OverlayModel {
    let st = &hub.state;
    let s = &st.settings;
    let mut m = OverlayModel { opacity: (s.overlay_opacity.clamp(0.2, 1.0) * 20.0).round() as u8, corner: s.overlay_corner, ..Default::default() };
    if hub.previewing() {
        m.rows = vec![
            Row { name: "Kuba".into(), color: 0, fill: 52 },
            Row { name: "Даша".into(), color: 1, fill: 38 },
        ];
        m.notices = sample_notices();
        m.me_flag = Some("Muted");
        return m;
    }
    let my_channel = st.channels.iter().find(|c| c.id == st.channel);
    if let Some(c) = my_channel {
        for p in &c.people {
            let f = hub.fill.get(&p.id).copied().unwrap_or(0.0);
            if f > 0.01 || (s.overlay_everyone && p.connected) {
                m.rows.push(Row { name: p.name.clone(), color: p.color, fill: (f.clamp(0.0, 1.0) * 64.0).round() as u8 });
            }
        }
    }
    if s.overlay_notices {
        for LiveNotice { notice, arrived } in hub.live.iter().filter(|n| n.notice.kind != NoticeKind::Error || true) {
            let age = now.duration_since(*arrived).as_millis() as u64;
            if let Some(ph) = logic::notice_phase(age) {
                m.notices.push(NoticeRow {
                    id: notice.id,
                    kind: notice.kind.clone(),
                    name: notice.name.clone(),
                    color: notice.color,
                    text: notice.text.clone(),
                    slide: (ph.slide * 16.0).round() as u8,
                    alpha: (ph.alpha * 16.0).round() as u8,
                });
            }
        }
    }
    // The muted/deafened marker rides along with other content and for a moment after a toggle.
    if flag_visible || !m.rows.is_empty() || !m.notices.is_empty() {
        if st.deafened {
            m.me_flag = Some("Deafened");
        } else if st.muted {
            m.me_flag = Some("Muted");
        }
    }
    if st.phase != Phase::Room && !hub.previewing() {
        return OverlayModel { opacity: m.opacity, corner: m.corner, ..Default::default() };
    }
    m
}

pub struct OverlayView {
    pub model: OverlayModel,
}

/// The one pill of the overlay: black at 55%, no blur, a circle on the left when there is a person.
fn pill(h: f32, lead: Option<gpui::AnyElement>, text: String, weight: FontWeight, a: f32) -> gpui::Div {
    div()
        .flex_none()
        .h(px(h))
        .pl(px(if lead.is_some() { 4.0 } else { 12.0 }))
        .pr(px(if lead.is_some() { 14.0 } else { 12.0 }))
        .max_w(px(WIDTH))
        .rounded(px(h / 2.0))
        .bg(gpui::hsla(0., 0., 0., 0.55))
        .opacity(a)
        .flex()
        .items_center()
        .gap(px(8.))
        .text_color(gpui::white())
        .text_size(px(14.))
        .font_weight(weight)
        .children(lead)
        .child(div().truncate().whitespace_nowrap().child(SharedString::from(text)))
}

impl Render for OverlayView {
    fn render(&mut self, _: &mut Window, _cx: &mut Context<Self>) -> impl IntoElement {
        let pal = Palette::load(true);
        let op = self.model.opacity as f32 / 20.0;
        let right = matches!(self.model.corner, Corner::TopRight | Corner::BottomRight);
        let mut col = div()
            .size_full()
            .py(px(PAD))
            .flex()
            .flex_col()
            .gap(px(GAP))
            .font_family(BODY)
            .when(right, |d| d.items_end())
            .when(!right, |d| d.items_start());
        for r in &self.model.rows {
            let ring = (r.fill > 0).then_some((1.0, 2.0, 2.0));
            let c = circle(&pal, pal.person(r.color), Palette::is_graphite_person(r.color), hash(&r.name) % 8, 28.0, ring).into_any_element();
            col = col.child(pill(ROW_H, Some(c), r.name.clone(), FontWeight::SEMIBOLD, op));
        }
        if let Some(flag) = self.model.me_flag {
            col = col.child(pill(NOTICE_H, None, flag.to_string(), FontWeight::MEDIUM, op));
        }
        for n in &self.model.notices {
            let a = n.alpha as f32 / 16.0 * op;
            let slide = n.slide as f32 / 16.0;
            let shift = (1.0 - slide) * 36.0 * if right { 1.0 } else { -1.0 };
            let text = if n.name.is_empty() { n.text.clone() } else if matches!(n.kind, NoticeKind::Chat) { format!("{}: {}", n.name, n.text) } else { format!("{} {}", n.name, n.text) };
            let lead = n.color.map(|c| circle(&pal, pal.person(c), Palette::is_graphite_person(c), hash(&n.name) % 8, 24.0, None).into_any_element());
            col = col.child(pill(NOTICE_H, lead, text, FontWeight::MEDIUM, a).relative().left(px(shift)));
        }
        div().size_full().child(col)
    }
}

pub struct OverlayController {
    window: WindowHandle<OverlayView>,
    last: OverlayModel,
    visible: bool,
    placed: Option<((f32, f32), Corner)>,
    flag_until: Option<Instant>,
    last_flag_state: (bool, bool),
    keep_alive: bool,
}

impl OverlayController {
    /// Opens the (hidden) overlay window; `ready` gets the controller once the window exists.
    pub fn open(hub: &Entity<Hub>, cx: &mut App, ready: impl FnOnce(&Entity<OverlayController>, &mut App) + 'static) {
        let opts = WindowOptions {
            window_bounds: Some(gpui::WindowBounds::Windowed(Bounds::new(point(px(0.), px(0.)), size(px(WIDTH), px(if cfg!(feature = "shots") { 260. } else { 60. }))))),
            titlebar: None,
            focus: false,
            show: false,
            kind: WindowKind::PopUp,
            is_movable: false,
            is_resizable: false,
            is_minimizable: false,
            window_background: WindowBackgroundAppearance::Transparent,
            app_id: Some("callout-overlay".into()),
            inactive_frame_interval: Some(Duration::from_millis(33)),
            ..Default::default()
        };
        let opening = cx.open_window(opts, |window, cx| {
            platform::configure_overlay(window);
            cx.new(|_| OverlayView { model: OverlayModel::default() })
        });
        let hub = hub.clone();
        cx.spawn(async move |cx| {
            let window = match opening.await {
                Ok(w) => w,
                Err(e) => {
                    eprintln!("overlay window failed: {e:#}");
                    return;
                }
            };
            cx.update(|cx| {
                let ctl = cx.new(|_| OverlayController {
                    window,
                    last: OverlayModel::default(),
                    visible: false,
                    placed: None,
                    flag_until: None,
                    last_flag_state: (false, false),
                    keep_alive: false,
                });
                let hub2 = hub.clone();
                let ctl2 = ctl.clone();
                cx.observe(&hub, move |_, cx| {
                    ctl2.update(cx, |c, cx| c.refresh(&hub2, cx));
                })
                .detach();
                ctl.update(cx, |c, cx| c.refresh(&hub, cx));
                ready(&ctl, cx);
            });
        })
        .detach();
    }

    #[cfg(feature = "shots")]
    pub fn window(&self) -> WindowHandle<OverlayView> {
        self.window
    }

    fn refresh(&mut self, hub: &Entity<Hub>, cx: &mut Context<Self>) {
        let now = Instant::now();
        let (enabled, flags, preview) = {
            let h = hub.read(cx);
            (h.state.settings.overlay || h.previewing(), (h.state.muted, h.state.deafened), h.previewing())
        };
        if flags != self.last_flag_state {
            if self.last_flag_state != (false, false) || flags != (false, false) {
                self.flag_until = Some(now + Duration::from_secs(3));
            }
            self.last_flag_state = flags;
        }
        let flag_visible = self.flag_until.is_some_and(|t| t > now);
        let mut model = if enabled { build_model(hub.read(cx), flag_visible, now) } else { OverlayModel::default() };
        if !enabled && !preview {
            model = OverlayModel::default();
        }
        if model == self.last {
            return;
        }
        self.last = model.clone();
        let want_visible = !model.is_empty();
        let (sz, corner) = (model.size(), model.corner);
        let need_place = want_visible && self.placed != Some((sz, corner));
        let was_visible = self.visible;
        self.visible = want_visible;
        if need_place {
            self.placed = Some((sz, corner));
        }
        let m2 = model.clone();
        self.window
            .update(cx, move |view, window, cx| {
                if need_place {
                    if !cfg!(feature = "shots") {
                        window.resize(size(px(sz.0), px(sz.1)));
                    }
                    platform::place_overlay(window, corner, sz, MARGIN);
                    if std::env::var_os("CALLOUT_TRACE").is_some() {
                        eprintln!("overlay placed {:?}: {:?}", sz, platform::overlay_facts(window));
                    }
                }
                if want_visible != was_visible {
                    platform::set_overlay_visible(window, want_visible);
                }
                if want_visible {
                    view.model = m2;
                    cx.notify();
                }
            })
            .ok();
        if want_visible && !was_visible && !self.keep_alive {
            self.keep_alive = true;
            // Games steal the top of the z-order: re-assert it every 2 s, but only while visible.
            cx.spawn(async move |this, cx| {
                loop {
                    cx.background_executor().timer(Duration::from_secs(2)).await;
                    let go = this
                        .update(cx, |c, cx| {
                            if !c.visible {
                                c.keep_alive = false;
                                return false;
                            }
                            c.window.update(cx, |_, window, _| platform::keep_on_top(window)).ok();
                            true
                        })
                        .unwrap_or(false);
                    if !go {
                        break;
                    }
                }
            })
            .detach();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn empty_model_draws_nothing() {
        assert!(OverlayModel::default().is_empty());
    }

    #[test]
    fn size_is_never_larger_than_needed() {
        let mut m = OverlayModel::default();
        m.rows.push(Row { name: "a".into(), color: 0, fill: 10 });
        let (_, h1) = m.size();
        m.rows.push(Row { name: "b".into(), color: 1, fill: 10 });
        let (_, h2) = m.size();
        assert!((h2 - h1 - (ROW_H + GAP)).abs() < 0.01);
        m.notices.push(sample_notices().remove(0));
        assert!(m.size().1 > h2);
    }
}
