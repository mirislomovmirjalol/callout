//! The one tray. Every action opens it; every next step changes its content and its height, it never opens a
//! second one. Open is a spring from below the edge, resize is a critically damped spring on the tray's real
//! top edge, a content change crossfades two panes while the height moves, the X turns into a back arrow, and
//! close is 140 ms accelerating down (the one ease-in, because it is leaving the screen).

use crate::{
    art,
    motion::{self, OPEN, RESIZE, Spring},
    qr,
    root::RootView,
    theme,
    tokens::Palette,
    widgets::*,
};
use callout_core::*;
use gpui::{
    AnyElement, Context, FontWeight, MouseButton, Point, Pixels, SharedString, Window, div, point, prelude::*, px,
};
use std::{rc::Rc, time::Instant};

#[derive(Clone, PartialEq, Debug)]
pub enum Step {
    Profile,
    Join,
    Sounds,
    Invite,
    Channels,
    NewChannel,
    NewRoomName,
    NewRoomLook,
    Person(String),
    Chat,
    Settings,
    Server,
    Mic,
    Speakers,
    Talk,
    Noise,
    Notices,
    Overlay,
    Keys,
    Appearance,
}

/// What a step builds: its content, how tall that content is, and how it sits in the tray.
pub struct Pane {
    pub el: AnyElement,
    pub h: f32,
    pub title: SharedString,
    /// No top padding (content that starts right under the head).
    pub flat: bool,
    /// Pull the content up under the head (the person tray's big circle).
    pub lift: f32,
}

impl Pane {
    pub fn new(title: &str, h: f32, el: impl IntoElement) -> Pane {
        Pane { el: el.into_any_element(), h, title: SharedString::from(title.to_string()), flat: false, lift: 0.0 }
    }

    fn pad_top(&self) -> f32 {
        if self.flat { 0.0 } else { 14.0 }
    }

    /// The stage (below the 54px head) this pane needs.
    fn stage_h(&self) -> f32 {
        self.pad_top() + self.h + theme::TRAY_PAD + self.lift
    }
}

pub struct Sheet {
    /// Empty = closed. The last one is showing.
    pub stack: Vec<Step>,
    /// Still on screen: open, or on its way out.
    pub shown: bool,
    closing: Option<(Instant, f32)>,
    y: Spring,
    y0: f32,
    h: Spring,
    back: Spring,
    pop_t: Spring,
    prev: Option<Step>,
    prev_title: Option<SharedString>,
    swap_at: Option<Instant>,
    /// Anchor of the person tray (a small popover next to the circle, no scrim).
    pub pop: Option<Point<Pixels>>,
    snap: bool,
    last_h: f32,
}

impl Default for Sheet {
    fn default() -> Self {
        Sheet {
            stack: vec![],
            shown: false,
            closing: None,
            y: Spring::new(0.0, OPEN).eps(0.05),
            y0: 600.0,
            h: Spring::new(0.0, RESIZE).eps(0.05),
            back: Spring::new(0.0, RESIZE).eps(0.001),
            pop_t: Spring::new(0.0, OPEN).eps(0.002),
            prev: None,
            prev_title: None,
            swap_at: None,
            pop: None,
            snap: false,
            last_h: 300.0,
        }
    }
}

impl Sheet {
    pub fn current(&self) -> Option<&Step> {
        if self.closing.is_some() || self.shown { self.stack.last() } else { None }
    }

    pub fn is_open(&self) -> bool {
        self.shown && self.closing.is_none()
    }

    pub fn active(&self) -> bool {
        self.shown && (self.closing.is_some() || self.y.active() || self.h.active() || self.back.active() || self.pop_t.active() || self.swap_at.is_some())
    }

    fn advance(&mut self, dt: f32, now: Instant) {
        self.y.step(dt);
        self.h.step(dt);
        self.back.step(dt);
        self.pop_t.step(dt);
        if let Some((t0, from)) = self.closing {
            let p = motion::progress(t0, now, 140);
            // the one ease-in: it is leaving the screen
            self.y.set(motion::lerp(from, self.y0, p * p));
            if p >= 1.0 || motion::reduce_motion() {
                self.closing = None;
                self.shown = false;
                self.stack.clear();
                self.prev = None;
                self.swap_at = None;
                self.pop = None;
            }
        }
        if let Some(t0) = self.swap_at {
            if motion::progress(t0, now, 200) >= 1.0 {
                self.swap_at = None;
                self.prev = None;
                self.prev_title = None;
            }
        }
    }
}

const ROW: f32 = theme::TILE_H;

fn rows_h(n: usize) -> f32 {
    if n == 0 { 0.0 } else { n as f32 * ROW + (n as f32 - 1.0) * 8.0 }
}

impl RootView {
    // ---- state changes ------------------------------------------------------------------

    pub fn sheet_open(&mut self, step: Step, window: &mut Window, cx: &mut Context<Self>) {
        if self.sheet.is_open() {
            self.sheet_go(step, true, window, cx);
            return;
        }
        let now = Instant::now();
        self.sheet.stack = vec![step.clone()];
        self.sheet.shown = true;
        self.sheet.closing = None;
        self.sheet.prev = None;
        self.sheet.swap_at = None;
        self.sheet.pop = None;
        self.sheet.snap = true;
        self.sheet.back.set(0.0);
        self.sheet.y.set(self.sheet.y0);
        self.sheet.y.to(0.0);
        let _ = now;
        self.on_step(&step, window, cx);
        cx.notify();
    }

    /// The person tray: a popover next to the circle, no scrim.
    pub fn sheet_open_pop(&mut self, step: Step, at: Point<Pixels>, window: &mut Window, cx: &mut Context<Self>) {
        self.sheet_open(step, window, cx);
        self.sheet.pop = Some(at);
        self.sheet.y.set(0.0);
        self.sheet.pop_t.set(0.0);
        self.sheet.pop_t.to(1.0);
        cx.notify();
    }

    /// Next step: crossfade, resize, X turns into a back arrow. `reset` replaces the stack.
    pub fn sheet_go(&mut self, step: Step, reset: bool, window: &mut Window, cx: &mut Context<Self>) {
        if !self.sheet.is_open() {
            return self.sheet_open(step, window, cx);
        }
        if self.sheet.stack.last() == Some(&step) {
            return;
        }
        self.sheet.prev = self.sheet.stack.last().cloned();
        self.sheet.prev_title = None;
        if reset {
            self.sheet.stack = vec![step.clone()];
        } else {
            self.sheet.stack.push(step.clone());
        }
        self.sheet.swap_at = Some(Instant::now());
        self.sheet.back.to(if self.sheet.stack.len() > 1 { 1.0 } else { 0.0 });
        self.sheet.pop = if matches!(step, Step::Person(_)) { self.sheet.pop } else { None };
        self.on_step(&step, window, cx);
        cx.notify();
    }

    pub fn sheet_back(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if self.sheet.stack.len() < 2 {
            return self.sheet_close(cx);
        }
        self.sheet.prev = self.sheet.stack.pop();
        self.sheet.swap_at = Some(Instant::now());
        self.sheet.back.to(if self.sheet.stack.len() > 1 { 1.0 } else { 0.0 });
        let cur = self.sheet.stack.last().cloned().unwrap();
        self.on_step(&cur, window, cx);
        cx.notify();
    }

    pub fn sheet_close(&mut self, cx: &mut Context<Self>) {
        if !self.sheet.is_open() {
            return;
        }
        self.sheet.closing = Some((Instant::now(), self.sheet.y.x));
        self.sheet.y.set(self.sheet.y.x);
        if self.sheet.pop.is_some() {
            self.sheet.pop_t.to(0.0);
            // the popover fades on its spring, then goes
            self.sheet.closing = Some((Instant::now() - std::time::Duration::from_millis(100), self.sheet.y.x));
        }
        cx.notify();
    }

    /// Focus the text field of a step, reset its fields.
    fn on_step(&mut self, step: &Step, window: &mut Window, cx: &mut Context<Self>) {
        match step {
            Step::Join => crate::input::focus_input(&self.join, window, cx),
            Step::Profile => {
                let n = self.state(cx).settings.nickname.clone();
                self.nick.update(cx, |i, cx| i.set_text(&n, cx));
                crate::input::focus_input(&self.nick, window, cx)
            }
            Step::NewChannel => crate::input::focus_input(&self.new_channel, window, cx),
            Step::NewRoomName => {
                self.room_name.update(cx, |i, cx| i.clear(cx));
                crate::input::focus_input(&self.room_name, window, cx)
            }
            Step::Server => {
                let s = self.state(cx).settings.server.clone();
                self.server.update(cx, |i, cx| i.set_text(&s, cx));
                crate::input::focus_input(&self.server, window, cx)
            }
            Step::Chat => crate::input::focus_input(&self.chat, window, cx),
            _ => window.focus(&self.focus, cx),
        }
    }

    // ---- the shell --------------------------------------------------------------------

    /// Advances the sheet's springs; called once per frame from `render`.
    pub fn sheet_advance(&mut self, dt: f32, now: Instant) {
        self.sheet.advance(dt, now);
    }

    pub fn sheet_layer(&mut self, st: &State, pal: &Palette, stage_left: f32, stage_right: f32, window: &mut Window, cx: &mut Context<Self>) -> Option<AnyElement> {
        let step = self.sheet.current()?.clone();
        // In a room the tray rises from above the dock (48 + 2 * 8 padding, 24 from the bottom, 12 gap).
        let lift = if st.phase == Phase::Room { 100.0 } else { theme::TRAY_BOTTOM };
        let max_h = (self.height - lift - 24.0 - theme::HEAD_H).max(200.0);
        let cur = self.pane(&step, st, pal, max_h, cx);
        let prev_step = self.sheet.prev.clone();
        let prev = prev_step.as_ref().map(|s| self.pane(s, st, pal, max_h, cx));
        let stage_h = cur.stage_h().min(max_h);
        if self.sheet.snap {
            self.sheet.snap = false;
            self.sheet.h.set(stage_h);
            self.sheet.y0 = stage_h + theme::HEAD_H + lift + 8.0;
            if self.sheet.pop.is_none() {
                self.sheet.y.set(self.sheet.y0);
                self.sheet.y.to(0.0);
            }
            window.request_animation_frame();
        } else if (self.sheet.h.target - stage_h).abs() > 0.5 {
            self.sheet.h.to(stage_h);
        }
        self.sheet.last_h = stage_h;
        let now = Instant::now();
        let fade = self.sheet.swap_at.map(|t| motion::ease_out(motion::progress(t, now, 200))).unwrap_or(1.0);
        let pop = self.sheet.pop;
        let y = self.sheet.y.x;
        let p = if pop.is_some() { self.sheet.pop_t.x.clamp(0.0, 1.0) } else { (1.0 - y / self.sheet.y0.max(1.0)).clamp(0.0, 1.0) };
        let hh = self.sheet.h.x;
        let multi = self.sheet.stack.len() > 1;
        let back_t = self.sheet.back.x;

        // the head: title crossfade in place, close button that stays still
        let title_cur = cur.title.clone();
        let title_prev = prev.as_ref().map(|p| p.title.clone());
        let titles = div()
            .absolute()
            .left(px(24.))
            .top(px(24.))
            .right(px(70.))
            .h(px(30.))
            .text_size(px(20.))
            .line_height(px(30.))
            .font_weight(FontWeight::MEDIUM)
            .child(div().absolute().top_0().left_0().whitespace_nowrap().opacity(fade).child(title_cur))
            .children(title_prev.filter(|t| *t != cur.title).map(|t| div().absolute().top_0().left_0().whitespace_nowrap().opacity(1.0 - fade).child(t)));
        let close = self
            .press_btn("sheet-close", 30.0, 30.0, 0.96, cx, {
                let (tile, tp) = (pal.tile, pal.tile_p);
                div().size(px(30.)).rounded_full().bg(tile).hover(move |s| s.bg(tp)).child(art::close_morph(back_t, pal.text).size(px(30.)))
            })
            .absolute()
            .top(px(24.))
            .right(px(24.))
            .on_click(cx.listener(move |this, _, w, cx| if multi { this.sheet_back(w, cx) } else { this.sheet_close(cx) }));
        let head = div().relative().flex_none().h(px(theme::HEAD_H)).child(titles).child(close);

        let place = |pane: Pane, a: f32, rise: f32| -> AnyElement {
            let pad_top = pane.pad_top();
            div()
                .absolute()
                .left_0()
                .right_0()
                .top(px(rise + pane.lift))
                .px(px(theme::TRAY_PAD))
                .pt(px(pad_top))
                .opacity(a)
                .child(div().w_full().h(px(pane.h)).child(pane.el))
                .into_any_element()
        };
        // new content rises in, old content lifts away (a scale would do this in CSS; GPUI has no transforms)
        let mut stage = div().relative().flex_none().w_full().h(px(hh)).overflow_hidden();
        if let Some(pv) = prev {
            stage = stage.child(place(pv, 1.0 - fade, -6.0 * fade));
        }
        stage = stage.child(place(cur, fade, 10.0 * (1.0 - fade)));

        let shadow = pal.shadow;
        let width = if pop.is_some() { 360.0 } else { theme::TRAY_W };
        let mut tray = div()
            .id("sheet")
            .occlude()
            .flex()
            .flex_col()
            .w(px(width))
            .flex_none()
            .rounded(px(theme::TRAY_R))
            .bg(pal.tray)
            .overflow_hidden()
            .opacity(if pop.is_some() { p } else { 1.0 })
            .on_mouse_down(MouseButton::Left, |_, _, cx| cx.stop_propagation())
            .child(head)
            .child(stage);
        if shadow {
            tray = tray.shadow(vec![
                gpui::BoxShadow { color: gpui::hsla(0., 0., 0., 0.22), offset: point(px(0.), px(12.)), blur_radius: px(40.), spread_radius: px(-8.), inset: false },
                gpui::BoxShadow { color: gpui::hsla(0., 0., 0., 0.06), offset: point(px(0.), px(0.)), blur_radius: px(0.5), spread_radius: px(0.5), inset: false },
            ]);
        }

        let scrim = if pop.is_some() {
            div().absolute().top_0().left_0().size_full()
        } else {
            div().absolute().top_0().left_0().size_full().bg(motion_alpha(pal.scrim, p))
        };
        let scrim = scrim.occlude().on_mouse_down(MouseButton::Left, cx.listener(|this, _, _, cx| this.sheet_close(cx)));

        let holder = if let Some(at) = pop {
            let (w, h) = (self.width, self.height);
            let th = hh + theme::HEAD_H;
            let (left, top) = {
                let rects = self.rects.borrow();
                let mine = if let Step::Person(id) = &step { rects.get(&format!("person:{id}")).copied() } else { None };
                match mine {
                    Some(c) => {
                        let (cl, cr, ct, cb) = (f32::from(c.left()), f32::from(c.right()), f32::from(c.top()), f32::from(c.bottom()));
                        let right_limit = w - stage_right - 16.0;
                        let others: Vec<(f32, f32, f32, f32)> = rects
                            .iter()
                            .filter(|(k, _)| k.starts_with("person:") && **k != format!("person:{}", if let Step::Person(id) = &step { id } else { "" }))
                            .map(|(_, b)| (f32::from(b.left()), f32::from(b.right()), f32::from(b.top()), f32::from(b.bottom() + px(40.))))
                            .collect();
                        let max_top = (h - th - 16.0).max(16.0);
                        // Beside the circle, on the side that hides fewer people; ties go to the side with more room.
                        let mut best: Option<(usize, f32, f32, f32)> = None;
                        for (side_right, x) in [(true, cr + 12.0), (false, cl - 12.0 - 360.0)] {
                            if x < 16.0 || x + 360.0 > right_limit {
                                continue;
                            }
                            for t in [ct - 24.0, (ct + cb) / 2.0 - th / 2.0] {
                                let t = t.clamp(16.0, max_top);
                                let hit = others.iter().filter(|o| o.0 < x + 360.0 && o.1 > x && o.2 < t + th && o.3 > t).count();
                                let room = if side_right { right_limit - cr } else { cl };
                                let better = best.is_none_or(|b| hit < b.0 || (hit == b.0 && room > b.3));
                                if better {
                                    best = Some((hit, x, t, room));
                                }
                            }
                        }
                        best.map(|b| (b.1, b.2)).unwrap_or(((cr + 12.0).min(right_limit - 360.0).max(16.0), ct.clamp(16.0, max_top)))
                    }
                    None => ((f32::from(at.x) + 36.0).min(w - 376.0).max(16.0), (f32::from(at.y) - 150.0).clamp(16.0, (h - th - 16.0).max(16.0))),
                }
            };
            div().absolute().top(px(top)).left(px(left)).child(tray).into_any_element()
        } else {
            div()
                .absolute()
                .top_0()
                .bottom_0()
                .left(px(stage_left))
                .right(px(stage_right))
                .flex()
                .flex_col()
                .justify_end()
                .items_center()
                .pb(px(lift))
                .child(div().relative().top(px(y)).child(tray))
                .into_any_element()
        };
        Some(div().absolute().top_0().left_0().size_full().child(scrim).child(holder).into_any_element())
    }

    // ---- panes ---------------------------------------------------------------------------

    fn pane(&mut self, step: &Step, st: &State, pal: &Palette, max_h: f32, cx: &mut Context<Self>) -> Pane {
        let mut p = match step {
            Step::Profile => self.pane_profile(st, pal, cx),
            Step::Join => self.pane_join(st, pal, cx),
            Step::Sounds => self.pane_sounds(pal, cx),
            Step::Invite => self.pane_invite(st, pal, cx),
            Step::Channels => self.pane_channels(st, pal, cx),
            Step::NewChannel => self.pane_new_channel(pal, cx),
            Step::NewRoomName => self.pane_new_room_name(pal, cx),
            Step::NewRoomLook => self.pane_new_room_look(pal, cx),
            Step::Person(id) => self.pane_person(id, st, pal, cx),
            Step::Chat => self.pane_chat(st, pal, max_h, cx),
            s => self.pane_settings(s, st, pal, cx),
        };
        // taller than the window allows: the content scrolls inside the tray
        let room = max_h - p.pad_top() - theme::TRAY_PAD - p.lift;
        if p.h > room && !matches!(step, Step::Chat) {
            let el = std::mem::replace(&mut p.el, div().into_any_element());
            let id = SharedString::from(format!("pane-scroll-{step:?}"));
            p.el = div().id(id).size_full().overflow_y_scroll().child(el).into_any_element();
            p.h = room;
        }
        p
    }

    fn pane_profile(&mut self, st: &State, pal: &Palette, cx: &mut Context<Self>) -> Pane {
        let me = st.channels.iter().flat_map(|c| &c.people).find(|p| p.id == st.self_id);
        let color = me.map(|p| p.color).unwrap_or(1);
        let name = if st.settings.nickname.is_empty() { "You".to_string() } else { st.settings.nickname.clone() };
        let el = div()
            .flex()
            .flex_col()
            .items_center()
            .gap(px(16.))
            .child(circle(pal, pal.person(color), Palette::is_graphite_person(color), hash(&name) % 8, 72.0, None))
            .child(div().w_full().child(self.nick.clone()))
            .child(main_button("profile-save", "Save", pal).on_click(cx.listener(|this, _, _, cx| {
                this.commit_nick(cx);
                this.sheet_close(cx);
            })));
        Pane::new("Your name", 72.0 + 16.0 + 52.0 + 16.0 + 48.0, el)
    }

    fn pane_join(&mut self, st: &State, pal: &Palette, cx: &mut Context<Self>) -> Pane {
        let joining = st.phase == Phase::Joining;
        let err = st.error.clone().or_else(|| self.hub.read(cx).startup_error.clone());
        let mut h = 52.0 + 16.0 + 48.0;
        let mut col = div().flex().flex_col().gap(px(8.)).child(self.join.clone());
        if st.needs_password {
            col = col.child(div().flex().items_center().gap(px(8.)).child(icon("lock", 20., pal.text2)).child(div().flex_1().child(self.password.clone())));
            h += 8.0 + 52.0;
        }
        if let Some(e) = err {
            let lines = (e.chars().count() as f32 * 7.0 / 372.0).ceil().max(1.0);
            col = col.child(div().pt(px(4.)).child(note(&e, pal)));
            h += 8.0 + 4.0 + lines * 20.0;
        }
        let btn = main_button("join-go", if joining { "Joining" } else { "Join" }, pal).mt(px(8.)).when(joining, |d| d.opacity(0.35)).on_click(cx.listener(|this, _, w, cx| this.join_typed(w, cx)));
        Pane::new("Join with a link", h + 8.0, col.child(btn))
    }

    fn pane_sounds(&mut self, pal: &Palette, cx: &mut Context<Self>) -> Pane {
        // The icon of each clip; the ids, names, colours and order are the shared list.
        fn glyph(id: &str) -> &'static str {
            match id {
                "airhorn" => "s-horn",
                "rimshot" => "s-drum",
                "sad-trombone" => "s-sad",
                "ding" => "s-nice",
                "buzzer" => "s-nope",
                "crickets" => "s-clock",
                "fanfare" => "s-cheer",
                _ => "s-ace",
            }
        }
        fn hue(name: &str) -> usize {
            ["blue", "green", "orange", "red", "violet", "teal", "pink", "gold", "graphite"].iter().position(|c| *c == name).unwrap_or(0)
        }
        let now = Instant::now();
        let mut grid = div().flex().flex_wrap().gap(px(8.));
        for (i, s) in callout_core::audio::clips::sounds().iter().enumerate() {
            let name = s.id.clone();
            let (glyph, hue) = (glyph(&s.id), hue(&s.color));
            let ripple = self.ripple.filter(|(k, t)| *k == i && now.duration_since(*t).as_millis() < 520).map(|(_, t)| motion::progress(t, now, 520));
            let color = pal.object(hue);
            let tile = div()
                .id(("sound", i))
                .relative()
                .overflow_hidden()
                .w(px(182.))
                .h(px(52.))
                .px(px(10.))
                .flex()
                .items_center()
                .gap(px(9.))
                .rounded(px(theme::TILE_R))
                .bg(pal.tile)
                .text_size(px(15.))
                .font_weight(FontWeight::NORMAL)
                .cursor_pointer()
                .hover({
                    let tp = pal.tile_p;
                    move |s| s.bg(tp)
                })
                .active({
                    let tp = pal.tile_p;
                    move |s| s.bg(tp)
                })
                .when_some(ripple, |d, t| {
                    let r = 6.0 + 150.0 * motion::ease_out(t);
                    d.child(div().absolute().left(px(91. - r)).top(px(26. - r)).size(px(2. * r)).rounded_full().bg(alpha(color, 0.22 * (1.0 - t))))
                })
                .child(div().size(px(28.)).flex_none().rounded_full().bg(color).flex().items_center().justify_center().child(icon(glyph, 16., gpui::white())))
                .child(div().flex_1().truncate().child(s.label.clone()))
                .child(div().absolute().right(px(11.)).top(px(5.)).text_size(px(10.5)).line_height(px(12.)).font_weight(FontWeight::NORMAL).text_color(pal.text2).child(format!("{}", i + 1)))
                .on_click(cx.listener(move |this, _, _, cx| {
                    this.hub.read(cx).send(Command::Sound(name.clone()));
                    this.ripple = Some((i, Instant::now()));
                    cx.notify();
                }));
            grid = grid.child(tile);
        }
        Pane::new("Sounds", 4.0 * 52.0 + 3.0 * 8.0, grid)
    }

    fn pane_invite(&mut self, st: &State, pal: &Palette, cx: &mut Context<Self>) -> Pane {
        let link = st.invite.clone();
        let qr = qr::encode(&link).map(Rc::new);
        let color = self.room_color(&st.space, pal);
        let color = if color == pal.object(crate::tokens::GRAPHITE) { pal.object(4) } else { color };
        let copied = self.copied_until.is_some_and(|t| t > Instant::now());
        let shown = link.trim_start_matches("https://").trim_start_matches("http://").to_string();
        let card = div().w_full().h(px(372.)).rounded(px(theme::CARD_R)).bg(gpui::white()).p(px(18.)).child(match qr {
            Some(q) => div().size_full().child(art::qr_dots(q, color).size_full()).into_any_element(),
            None => div().size_full().flex().items_center().justify_center().text_color(gpui::black()).child("Link too long for a QR code").into_any_element(),
        });
        let copy = link.clone();
        let label = if copied { "Copied" } else { "Copy link" };
        let el = div()
            .flex()
            .flex_col()
            .child(card)
            .child(
                div()
                    .h(px(22.))
                    .my(px(18.))
                    .flex()
                    .items_center()
                    .justify_center()
                    .gap(px(8.))
                    .font_weight(FontWeight::NORMAL)
                    .child(icon("link", 18., pal.text2))
                    .child(div().max_w(px(320.)).truncate().child(SharedString::from(shown))),
            )
            .child(main_button("invite-copy", "", pal).child(morph_label("invite-copy", label)).on_click(cx.listener(move |this, _, _, cx| {
                cx.write_to_clipboard(gpui::ClipboardItem::new_string(copy.clone()));
                this.copied_until = Some(Instant::now() + std::time::Duration::from_millis(2000));
                cx.spawn(async move |this, cx| {
                    cx.background_executor().timer(std::time::Duration::from_millis(2050)).await;
                    this.update(cx, |_, cx| cx.notify()).ok();
                })
                .detach();
                cx.notify();
            })));
        Pane::new("Invite", 372.0 + 22.0 + 36.0 + 48.0, el)
    }

    fn pane_channels(&mut self, st: &State, pal: &Palette, cx: &mut Context<Self>) -> Pane {
        let mut col = div().flex().flex_col().gap(px(8.));
        for (i, c) in st.channels.iter().enumerate() {
            let on = c.id == st.channel;
            let id = c.id.clone();
            col = col.child(
                tile(("chan", i), pal)
                    .child(icon("hash", 20., pal.text))
                    .child(div().ml(px(4.)).flex_1().truncate().child(SharedString::from(c.name.clone())))
                    .child(div().text_size(px(14.)).text_color(pal.text2).child(if c.people.is_empty() { String::new() } else { format!("{}", c.people.len()) }))
                    .child(icon("check", 18., if on { pal.text } else { gpui::transparent_black() }))
                    .on_click(cx.listener(move |this, _, _, cx| {
                        this.hub.read(cx).send(Command::Move(id.clone()));
                        this.sheet_close(cx);
                    })),
            );
        }
        col = col.child(
            tile("chan-new", pal)
                .child(icon("plus", 20., pal.text))
                .child(div().ml(px(4.)).child("New channel"))
                .on_click(cx.listener(|this, _, w, cx| this.sheet_go(Step::NewChannel, false, w, cx))),
        );
        Pane::new("Channels", rows_h(st.channels.len() + 1), col)
    }

    fn pane_new_channel(&mut self, pal: &Palette, cx: &mut Context<Self>) -> Pane {
        let el = div().flex().flex_col().gap(px(16.)).child(self.new_channel.clone()).child(main_button("make-channel", "Create", pal).on_click(cx.listener(|this, _, _, cx| {
            let name = this.new_channel.read(cx).text().trim().to_string();
            if !name.is_empty() {
                this.hub.read(cx).send(Command::CreateChannel(name));
            }
            this.new_channel.update(cx, |i, cx| i.clear(cx));
            this.sheet_close(cx);
        })));
        Pane::new("New channel", 52.0 + 16.0 + 48.0, el)
    }

    fn pane_new_room_name(&mut self, pal: &Palette, cx: &mut Context<Self>) -> Pane {
        let empty = self.room_name.read(cx).text().trim().is_empty();
        let el = div()
            .flex()
            .flex_col()
            .gap(px(8.))
            .child(self.room_name.clone())
            .child(note("Friends join by this name or by your invite link.", pal))
            .child(
                main_button("room-next", "Continue", pal)
                    .mt(px(8.))
                    .when(empty, |d| d.opacity(0.35))
                    .on_click(cx.listener(|this, _, w, cx| this.new_room_next(w, cx))),
            );
        Pane::new("New room", 52.0 + 8.0 + 20.0 + 8.0 + 8.0 + 48.0, el)
    }

    fn pane_new_room_look(&mut self, pal: &Palette, cx: &mut Context<Self>) -> Pane {
        let name = self.room_name.read(cx).text().trim().to_string();
        let (ci, gi) = self.draft_look;
        let preview = div()
            .flex()
            .justify_center()
            .mb(px(20.))
            .child(
                div()
                    .relative()
                    .w(px(214.))
                    .h(px(140.))
                    .rounded(px(theme::CARD_R))
                    .bg(pal.object(ci))
                    .when(ci == crate::tokens::GRAPHITE && pal.dark, |d| d.border_1().border_color(gpui::hsla(0., 0., 1., 0.08)))
                    .text_color(gpui::white())
                    .child(div().absolute().left(px(20.)).top(px(20.)).child(glyph(gi, 24., gpui::white())))
                    .child(div().absolute().left(px(20.)).bottom(px(40.)).max_w(px(180.)).truncate().text_size(px(18.)).line_height(px(22.)).font_weight(FontWeight::MEDIUM).child(SharedString::from(name.clone())))
                    .child(div().absolute().left(px(20.)).bottom(px(18.)).text_size(px(14.)).text_color(alpha(gpui::white(), 0.72)).child("Empty")),
            );
        let mut gp = div().flex().justify_between().mb(px(16.));
        for i in 0..8 {
            let on = i == gi;
            gp = gp.child(
                div()
                    .id(("gp", i))
                    .size(px(39.))
                    .rounded_full()
                    .flex()
                    .items_center()
                    .justify_center()
                    .cursor_pointer()
                    .bg(if on { pal.btn } else { pal.tile })
                    .child(glyph(i, 20., if on { pal.btn_t } else { pal.text2 }))
                    .on_click(cx.listener(move |this, _, _, cx| {
                        this.draft_look.1 = i;
                        cx.notify();
                    })),
            );
        }
        let mut cp = div().flex().justify_between().mb(px(20.));
        for i in 0..9 {
            let on = i == ci;
            cp = cp.child(
                div()
                    .id(("cp", i))
                    .relative()
                    .size(px(34.))
                    .cursor_pointer()
                    .child(div().size(px(34.)).rounded_full().bg(pal.object(i)).when(i == crate::tokens::GRAPHITE && pal.dark, |d| d.border_1().border_color(gpui::hsla(0., 0., 1., 0.08))))
                    .when(on, |d| d.child(div().absolute().top(px(-4.)).left(px(-4.)).size(px(42.)).rounded_full().border_2().border_color(pal.text)))
                    .on_click(cx.listener(move |this, _, _, cx| {
                        this.draft_look.0 = i;
                        cx.notify();
                    })),
            );
        }
        let el = div().flex().flex_col().child(preview).child(gp).child(cp).child(main_button("room-create", "Create", pal).on_click(cx.listener(|this, _, w, cx| this.new_room_create(w, cx))));
        Pane::new("Pick a look", 140.0 + 20.0 + 39.0 + 16.0 + 34.0 + 20.0 + 48.0, el)
    }

    fn pane_person(&mut self, id: &str, st: &State, pal: &Palette, cx: &mut Context<Self>) -> Pane {
        let Some(p) = st.channels.iter().flat_map(|c| &c.people).find(|p| p.id == id).cloned() else {
            return Pane::new("", 10.0, div());
        };
        let is_me = p.id == st.self_id;
        let name = p.name.clone();
        let line = if is_me { "This is you".to_string() } else { crate::logic::route_line(p.route, p.delay_ms) };
        let sub = if line.is_empty() { "No link yet".to_string() } else if is_me { line } else { format!("On your network, {line}") };
        let top = div()
            .flex()
            .flex_col()
            .items_center()
            .child(circle(pal, pal.person(p.color), Palette::is_graphite_person(p.color), hash(&name) % 8, 72.0, None))
            .child(div().mt(px(16.)).text_size(px(20.)).line_height(px(26.)).font_weight(FontWeight::MEDIUM).child(SharedString::from(if is_me { "You".to_string() } else { name.clone() })))
            .child(div().mt(px(2.)).text_size(px(14.)).line_height(px(18.)).text_color(pal.text2).child(SharedString::from(sub)));
        let head_h = 72.0 + 16.0 + 26.0 + 2.0 + 18.0 + 22.0;
        if is_me {
            return Pane { el: div().child(top).into_any_element(), h: head_h - 22.0, title: SharedString::default(), flat: false, lift: 6.0 };
        }
        let volume = st.settings.volumes.get(&name).copied().unwrap_or(100);
        let muted = st.settings.muted_people.contains(&name);
        let sounds_muted = st.settings.muted_sounds.contains(&name);
        let this = cx.entity();
        let (n1, n2, n3) = (name.clone(), name.clone(), name.clone());
        let track = self.sliders.person_volume.clone();
        let el = div()
            .flex()
            .flex_col()
            .gap(px(8.))
            .child(div().pb(px(14.)).child(top))
            .child(slider("vol", "Volume", &format!("{volume}%"), volume as f32 / 200.0, &track, pal, move |f, _, cx| {
                let v = crate::logic::clamp_volume(f * 200.0);
                let n = n1.clone();
                this.update(cx, |t, cx| t.update_settings(cx, |s| { s.volumes.insert(n, v); }));
            }))
            .child(self.switch_row("mute-me", "Mute for me", muted, pal, cx, move |s| toggle_in(&mut s.muted_people, &n2)))
            .child(self.switch_row("mute-sounds", "Mute their sounds", sounds_muted, pal, cx, move |s| toggle_in(&mut s.muted_sounds, &n3)));
        Pane { el: el.into_any_element(), h: head_h + 44.0 + 8.0 + 52.0 + 8.0 + 52.0, title: SharedString::default(), flat: false, lift: 6.0 }
    }

    /// A tile with a switch on the right.
    pub fn switch_row(
        &self,
        id: &'static str,
        text: &str,
        on: bool,
        pal: &Palette,
        cx: &mut Context<Self>,
        f: impl Fn(&mut Settings) + 'static,
    ) -> AnyElement {
        tile(id, pal)
            .justify_between()
            .child(div().child(SharedString::from(text.to_string())))
            .child(toggle((id, 1usize), on, pal))
            .on_click(cx.listener(move |this, _, _, cx| this.update_settings(cx, |s| f(s))))
            .into_any_element()
    }
}

pub fn toggle_in(v: &mut Vec<String>, name: &str) {
    if let Some(i) = v.iter().position(|x| x == name) {
        v.remove(i);
    } else {
        v.push(name.to_string());
    }
}

fn motion_alpha(mut c: gpui::Hsla, p: f32) -> gpui::Hsla {
    c.a *= p;
    c
}
