//! The main window: a rail of rooms on the left, the room (or Home) in the middle, the chat column on the right,
//! and the one tray that every action opens. See design/SPEC.md.

use crate::{
    art,
    fx::Fx,
    hub::Hub,
    input::{InputEvent, TextInput},
    logic::{self, ChatMode, Piece},
    motion::{self, QUICK},
    sheet::{Sheet, Step},
    theme,
    tokens::{GRAPHITE, Palette},
    widgets::*,
};
use callout_core::*;
use gpui::{
    AnimationExt as _, AnyElement, App, Bounds, Context, Entity, FocusHandle, Focusable, FontWeight, InteractiveText, IntoElement,
    KeyDownEvent, MouseButton, Pixels, ScrollHandle, SharedString, SpringAnimation, StyledText, Window, div, prelude::*, px,
};
use std::{
    cell::RefCell,
    collections::HashMap,
    ops::Range,
    rc::Rc,
    time::{Duration, Instant},
};

pub struct RootView {
    pub hub: Entity<Hub>,
    pub focus: FocusHandle,
    pub nick: Entity<TextInput>,
    pub join: Entity<TextInput>,
    pub password: Entity<TextInput>,
    pub chat: Entity<TextInput>,
    pub server: Entity<TextInput>,
    pub new_channel: Entity<TextInput>,
    pub room_name: Entity<TextInput>,
    pub sheet: Sheet,
    pub fx: Fx,
    /// The element being pressed, for the .96 press scale.
    pub pressed: Option<SharedString>,
    /// Which button's hover label shows.
    pub tip: Option<SharedString>,
    pub copied_until: Option<Instant>,
    pub chat_open: bool,
    pub chat_seen: usize,
    pub chat_scroll: ScrollHandle,
    pub stick_bottom: bool,
    pub last_chat_len: usize,
    pub width: f32,
    pub height: f32,
    pub sliders: crate::settings::Sliders,
    /// Colour and glyph the user picked per room; others come from a hash of the name.
    pub looks: HashMap<String, (usize, usize)>,
    pub draft_look: (usize, usize),
    /// The sound tile that was just played, for its ripple.
    pub ripple: Option<(usize, Instant)>,
    /// Where things were last painted (person circles, room cards), by key, for placing trays and the card travel.
    pub rects: Rc<RefCell<HashMap<String, Bounds<Pixels>>>>,
    /// The home card that was tapped, until the room it opens arrives.
    pub travel_from: Option<(String, Bounds<Pixels>, Instant)>,
    pub travel: Option<Travel>,
    /// Opacity of the room header's content and of the rest of the room while the card travels.
    pub card_alpha: f32,
    pub rest_alpha: f32,
    pub travel_t: f32,
    /// The travelling header's current rect in window coordinates, while it travels.
    pub travel_rect: Option<(f32, f32, f32, f32)>,
    sheet_clock: motion::Clock,
}

/// The tapped room card growing and moving to become the room header (stiffness 380, damping 39).
pub struct Travel {
    from: Bounds<Pixels>,
    t: motion::Spring,
    clock: motion::Clock,
    started: bool,
}

impl RootView {
    pub fn new(hub: Entity<Hub>, window: &mut Window, cx: &mut Context<Self>) -> Self {
        let st = hub.read(cx).state.clone();
        let nick = cx.new(|cx| TextInput::new("Your name", cx).max_len(24));
        let join = cx.new(|cx| TextInput::new("Paste a link or a room name", cx));
        let password = cx.new(|cx| TextInput::new("Password", cx).masked());
        let chat = cx.new(|cx| TextInput::new("Message", cx).max_len(500).pill());
        let server = cx.new(|cx| TextInput::new("https://callout.example.com", cx).max_len(200));
        let new_channel = cx.new(|cx| TextInput::new("Channel name", cx).max_len(24));
        let room_name = cx.new(|cx| TextInput::new("Room name", cx).max_len(24));
        nick.update(cx, |i, cx| i.set_text(&st.settings.nickname, cx));
        server.update(cx, |i, cx| i.set_text(&st.settings.server, cx));
        cx.observe(&hub, |_, _, cx| cx.notify()).detach();
        // typing in the chat or the room name changes what the tray shows (the send button, Continue)
        cx.observe(&chat, |_, _, cx| cx.notify()).detach();
        cx.observe(&room_name, |_, _, cx| cx.notify()).detach();
        cx.subscribe_in(&join, window, |this, _, ev: &InputEvent, window, cx| {
            if matches!(ev, InputEvent::Submit) {
                this.join_typed(window, cx)
            }
        })
        .detach();
        cx.subscribe_in(&password, window, |this, _, ev: &InputEvent, window, cx| {
            if matches!(ev, InputEvent::Submit) {
                this.join_typed(window, cx)
            }
        })
        .detach();
        cx.subscribe_in(&nick, window, |this, _, ev: &InputEvent, _, cx| {
            if matches!(ev, InputEvent::Submit) {
                this.commit_nick(cx);
                this.sheet_close(cx);
            }
        })
        .detach();
        cx.subscribe_in(&chat, window, |this, input, ev: &InputEvent, _, cx| {
            if matches!(ev, InputEvent::Submit) {
                this.send_chat(input, cx);
            }
        })
        .detach();
        cx.subscribe_in(&server, window, |this, input, ev: &InputEvent, _, cx| {
            if matches!(ev, InputEvent::Submit | InputEvent::Change) {
                let v = input.read(cx).text().trim().to_string();
                this.update_settings(cx, |s| s.server = v);
            }
        })
        .detach();
        cx.subscribe_in(&new_channel, window, |this, input, ev: &InputEvent, _, cx| {
            if matches!(ev, InputEvent::Submit) {
                let name = input.read(cx).text().trim().to_string();
                if !name.is_empty() {
                    this.hub.read(cx).send(Command::CreateChannel(name));
                }
                input.update(cx, |i, cx| i.clear(cx));
                this.sheet_close(cx);
            }
        })
        .detach();
        cx.subscribe_in(&room_name, window, |this, _, ev: &InputEvent, window, cx| {
            if matches!(ev, InputEvent::Submit) {
                this.new_room_next(window, cx);
            }
        })
        .detach();
        RootView {
            hub,
            focus: cx.focus_handle(),
            nick,
            join,
            password,
            chat,
            server,
            new_channel,
            room_name,
            sheet: Sheet::default(),
            fx: Fx::default(),
            pressed: None,
            tip: None,
            copied_until: None,
            chat_open: false,
            chat_seen: 0,
            chat_scroll: ScrollHandle::new(),
            stick_bottom: true,
            last_chat_len: 0,
            width: 1000.0,
            height: 700.0,
            sliders: Default::default(),
            looks: crate::store::load_looks(),
            draft_look: (0, 0),
            ripple: None,
            rects: Default::default(),
            travel_from: None,
            travel: None,
            card_alpha: 1.0,
            rest_alpha: 1.0,
            travel_t: 1.0,
            travel_rect: None,
            sheet_clock: motion::Clock::default(),
        }
    }

    pub fn state(&self, cx: &App) -> std::sync::Arc<State> {
        self.hub.read(cx).state.clone()
    }

    pub fn update_settings(&self, cx: &App, f: impl FnOnce(&mut Settings)) {
        let hub = self.hub.read(cx);
        let mut s = hub.state.settings.clone();
        f(&mut s);
        if s != hub.state.settings {
            hub.send(Command::Settings(Box::new(s)));
        }
    }

    pub fn commit_nick(&mut self, cx: &mut Context<Self>) {
        let n = self.nick.read(cx).text().trim().to_string();
        if !n.is_empty() {
            self.update_settings(cx, |s| s.nickname = n);
        }
    }

    pub fn join_target(&mut self, target: String, cx: &mut Context<Self>) {
        self.commit_nick(cx);
        let password = self.password.read(cx).text().to_string();
        self.hub.read(cx).send(Command::Join { target, password });
        self.stick_bottom = true;
        self.last_chat_len = 0;
        self.chat_seen = 0;
        if self.sheet.is_open() {
            self.sheet_close(cx);
        }
        cx.notify();
    }

    pub fn join_typed(&mut self, _: &mut Window, cx: &mut Context<Self>) {
        let t = self.join.read(cx).text().trim().to_string();
        let last = self.state(cx).settings.last_space.clone();
        // With the password field open and nothing typed, the join is a retry of the same room.
        let target = if t.is_empty() && self.state(cx).needs_password { last.unwrap_or_default() } else { t };
        if target.is_empty() {
            return;
        }
        let pw = self.state(cx).needs_password;
        self.join_target(target, cx);
        if pw {
            // keep the tray up: a wrong password comes back as an error in the same tray
            let w = &mut *cx;
            let _ = w;
        }
    }

    pub fn send_chat(&mut self, input: &Entity<TextInput>, cx: &mut Context<Self>) {
        let text = input.read(cx).text().trim().to_string();
        if !text.is_empty() {
            self.hub.read(cx).send(Command::Chat(text));
            input.update(cx, |i, cx| i.clear(cx));
            self.stick_bottom = true;
        }
    }

    // ---- rooms and their looks ----------------------------------------------------------

    pub fn room_look(&self, name: &str) -> (usize, usize) {
        self.looks.get(name).copied().unwrap_or_else(|| {
            let h = hash(name);
            (h % 9, (h / 9) % 8)
        })
    }

    pub fn room_color(&self, name: &str, pal: &Palette) -> gpui::Hsla {
        pal.object(self.room_look(name).0)
    }

    pub fn new_room_next(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let name = self.room_name.read(cx).text().trim().to_string();
        if name.is_empty() {
            return;
        }
        self.draft_look = self.room_look(&name);
        self.sheet_go(Step::NewRoomLook, false, window, cx);
    }

    pub fn new_room_create(&mut self, _window: &mut Window, cx: &mut Context<Self>) {
        let name = self.room_name.read(cx).text().trim().to_string();
        if name.is_empty() {
            return;
        }
        self.looks.insert(name.clone(), self.draft_look);
        crate::store::save_looks(&self.looks);
        self.join_target(name, cx);
    }

    /// Rooms for the rail and Home: the ones joined before, newest first, and the one we are in.
    fn rooms(&self, st: &State) -> Vec<String> {
        let mut v: Vec<String> = st.settings.recent.iter().take(8).cloned().collect();
        if st.phase == Phase::Room && !st.space.is_empty() && !v.contains(&st.space) {
            v.insert(0, st.space.clone());
        }
        v
    }

    // ---- press and hover ---------------------------------------------------------------

    /// A fixed-size hit area whose inner element shrinks to `scale` while pressed, on a spring.
    pub fn press_btn(&self, id: &str, w: f32, h: f32, scale: f32, cx: &mut Context<Self>, inner: gpui::Div) -> gpui::Stateful<gpui::Div> {
        let id: SharedString = SharedString::from(id.to_string());
        let target = if self.pressed.as_ref() == Some(&id) { scale } else { 1.0 };
        let inner = inner.flex_none().with_spring(
            SharedString::from(format!("{id}-press")),
            SpringAnimation::new(QUICK).to(target),
            move |el, v| el.w(px(w * v)).h(px(h * v)),
        );
        let down = id.clone();
        div()
            .id(id)
            .relative()
            .flex_none()
            .w(px(w))
            .h(px(h))
            .flex()
            .items_center()
            .justify_center()
            .cursor_pointer()
            .on_mouse_down(
                MouseButton::Left,
                cx.listener(move |this, _, _, cx| {
                    this.pressed = Some(down.clone());
                    cx.notify();
                }),
            )
            .child(inner)
    }

    fn hover_tip(&self, key: &str, cx: &mut Context<Self>) -> impl Fn(&bool, &mut Window, &mut App) + 'static {
        let key = SharedString::from(key.to_string());
        let this = cx.entity();
        move |hovered, _, cx| {
            let key = key.clone();
            let hovered = *hovered;
            this.update(cx, |t, cx| {
                let next = if hovered { Some(key) } else if t.tip.as_ref() == Some(&key) { None } else { t.tip.clone() };
                if next != t.tip {
                    t.tip = next;
                    cx.notify();
                }
            });
        }
    }

    // ---- keys ---------------------------------------------------------------------------

    fn key_down(&mut self, ev: &KeyDownEvent, window: &mut Window, cx: &mut Context<Self>) {
        if !self.focus.is_focused(window) {
            return;
        }
        let m = ev.keystroke.modifiers;
        if m.control || m.alt || m.platform {
            return;
        }
        let st = self.state(cx);
        let key = ev.keystroke.key.as_str();
        let in_room = st.phase == Phase::Room;
        let lay = logic::room_layout(self.width);
        match key {
            "escape" => {
                if self.sheet.is_open() {
                    self.sheet_close(cx);
                } else if self.chat_open && lay.chat == ChatMode::Toggle {
                    self.chat_open = false;
                }
            }
            "m" if in_room => {
                self.fx.snap_until = Some(Instant::now() + Duration::from_millis(400));
                self.hub.read(cx).send(Command::ToggleMute)
            }
            "d" if in_room => {
                self.fx.snap_until = Some(Instant::now() + Duration::from_millis(400));
                self.hub.read(cx).send(Command::ToggleDeafen)
            }
            "c" | "t" if in_room => self.open_chat(window, cx),
            k if k.len() == 1 && k.as_bytes()[0].is_ascii_digit() && k != "0" => {
                let n = (k.as_bytes()[0] - b'1') as usize;
                if self.sheet.current() == Some(&Step::Sounds) {
                    if let Some(s) = callout_core::audio::clips::sounds().get(n) {
                        self.hub.read(cx).send(Command::Sound(s.id.clone()));
                        self.ripple = Some((n, Instant::now()));
                    }
                } else if in_room && !self.sheet.is_open() {
                    if let Some(c) = st.channels.get(n) {
                        self.hub.read(cx).send(Command::Move(c.id.clone()));
                    }
                } else {
                    return;
                }
            }
            _ => return,
        }
        cx.stop_propagation();
        cx.notify();
    }

    fn open_chat(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        match logic::room_layout(self.width).chat {
            ChatMode::Fixed => crate::input::focus_input(&self.chat, window, cx),
            ChatMode::Toggle => {
                self.chat_open = !self.chat_open;
                if self.chat_open {
                    crate::input::focus_input(&self.chat, window, cx);
                }
            }
            ChatMode::Tray => {
                if self.sheet.current() == Some(&Step::Chat) {
                    self.sheet_close(cx)
                } else {
                    self.sheet_open(Step::Chat, window, cx)
                }
            }
        }
        cx.notify();
    }
}

impl Focusable for RootView {
    fn focus_handle(&self, _: &App) -> FocusHandle {
        self.focus.clone()
    }
}

impl Render for RootView {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let pal = cx.global::<Palette>().clone();
        self.width = f32::from(window.viewport_size().width);
        self.height = f32::from(window.viewport_size().height);
        motion::set_reduce_motion(cx.reduce_motion());
        if std::env::var_os("CALLOUT_TRACE").is_some() {
            eprintln!("render");
        }
        let st = self.state(cx);
        let lay = logic::room_layout(self.width);
        let now = Instant::now();
        let in_room = st.phase == Phase::Room;

        // chat column: fixed on wide windows, toggled on medium ones; its width pushes the stage over
        let want_chat = in_room && match lay.chat {
            ChatMode::Fixed => true,
            ChatMode::Toggle => self.chat_open,
            ChatMode::Tray => false,
        };
        let chat_visible = want_chat || (in_room && lay.chat == ChatMode::Tray && self.sheet.current() == Some(&Step::Chat));
        if chat_visible {
            self.chat_seen = st.chat.len();
        }
        let rooms = self.rooms(&st);
        let active = if in_room { rooms.iter().position(|r| *r == st.space) } else { None };
        let rail_y = lay.rail.then(|| active.map(|i| 100.0 + i as f32 * 60.0 + 12.0)).flatten();
        let reserve = if want_chat { theme::CHAT_W + 2.0 * theme::CHAT_MARGIN } else { 0.0 };
        {
            let hub = self.hub.read(cx);
            self.fx.advance(&st, hub, reserve, rail_y, now);
        }
        let dt = 1.0 / 60.0;
        let _ = dt;
        let sheet_dt = if self.sheet.active() { self.sheet_clock.dt(now) } else { 0.0 };
        self.sheet_advance_frame(sheet_dt, now);

        let stage_left = if lay.rail { theme::RAIL_W } else { 0.0 };
        let stage_right = if lay.chat == ChatMode::Tray { 0.0 } else { self.fx.chat_reserve.x };
        let stage_w = (self.width - stage_left - stage_right).max(240.0);

        self.travel_rect = None;
        self.card_alpha = 1.0;
        self.rest_alpha = 1.0;
        self.travel_t = 1.0;
        if !in_room {
            self.rects.borrow_mut().remove("header");
        }
        if let Some((name, b, at)) = self.travel_from.clone() {
            if in_room && name == st.space {
                self.travel_from = None;
                self.travel = Some(Travel { from: b, t: motion::Spring::new(0.0, motion::RESIZE).eps(0.002), clock: motion::Clock::default(), started: false });
            } else if at.elapsed() > Duration::from_secs(6) {
                self.travel_from = None;
            }
        }
        let fin = self.rects.borrow().get("header").copied();
        let mut travel_done = false;
        if let (Some(tr), true) = (self.travel.as_mut(), in_room) {
            window.request_animation_frame();
            match fin {
                // the header has not been laid out yet: hold everything invisible for this one frame
                None => {
                    self.card_alpha = 0.0;
                    self.rest_alpha = 0.0;
                    self.travel_t = 0.0;
                }
                Some(f) => {
                    if !tr.started {
                        tr.started = true;
                        tr.t.to(1.0);
                        tr.clock.dt(now);
                    } else {
                        let dt = tr.clock.dt(now);
                        tr.t.step(dt);
                    }
                    let t = tr.t.x.clamp(0.0, 1.0);
                    let l = |a: Pixels, b: Pixels| motion::lerp(f32::from(a), f32::from(b), t);
                    let (x, y, w, h) = (l(tr.from.origin.x, f.origin.x), l(tr.from.origin.y, f.origin.y), l(tr.from.size.width, f.size.width), l(tr.from.size.height, f.size.height));
                    self.travel_t = t;
                    self.card_alpha = 1.0;
                    self.rest_alpha = ((t - 0.3) / 0.7).clamp(0.0, 1.0);
                    self.travel_rect = Some((x, y, w, h));
                    travel_done = !tr.t.active();
                }
            }
        }
        if travel_done {
            self.travel = None;
        }
        let body: AnyElement = if in_room {
            self.room_view(&st, &pal, lay, stage_w, stage_left, stage_right, window, cx)
        } else {
            self.home_view(&st, &pal, lay, stage_w, window, cx)
        };
        // Home fades away while the tapped card travels (and stays up for the one frame before the header is laid out).
        let home_ghost = (in_room && self.travel.is_some() && self.travel_t < 0.5).then(|| {
            let a = 1.0 - self.travel_t / 0.5;
            let h = self.home_view(&st, &pal, lay, stage_w, window, cx);
            div().absolute().top_0().left_0().size_full().opacity(a).child(h)
        });

        let chat_panel = (lay.chat != ChatMode::Tray && (want_chat || self.fx.chat_reserve.x > 1.0)).then(|| self.chat_column(&st, &pal, lay, window, cx));
        let rail = lay.rail.then(|| self.rail(&st, &pal, &rooms, active, cx));
        let (notices, notices_moving) = self.notices(&st, &pal, chat_visible, cx);
        let sheet = self.sheet_layer(&st, &pal, stage_left, if lay.chat == ChatMode::Tray { 0.0 } else { stage_right }, window, cx);
        self.rects.borrow_mut().retain(|k, _| !k.starts_with("person:"));
        let link_dialog = self.hub.read(cx).pending_link.clone().map(|l| self.link_dialog(l, &st, &pal, cx));

        let ripple_on = self.ripple.is_some_and(|(_, t)| now.duration_since(t).as_millis() < 540);
        if self.fx.active() || self.sheet.active() || notices_moving || ripple_on {
            window.request_animation_frame();
        }

        div()
            .id("root")
            .key_context("Root")
            .track_focus(&self.focus)
            .on_key_down(cx.listener(Self::key_down))
            .on_mouse_down(
                MouseButton::Left,
                cx.listener(|this, _, window, cx| {
                    window.focus(&this.focus, cx);
                }),
            )
            .on_mouse_up(
                MouseButton::Left,
                cx.listener(|this, _, _, cx| {
                    if this.pressed.take().is_some() {
                        cx.notify();
                    }
                }),
            )
            .size_full()
            .relative()
            .overflow_hidden()
            .bg(pal.page)
            .text_color(pal.text)
            .font_family(BODY)
            .text_size(px(theme::TEXT_SIZE))
            .font_weight(FontWeight::NORMAL)
            .children(home_ghost)
            .child(body)
            .children(rail)
            .children(chat_panel)
            .children(notices)
            .children(sheet)
            .children(link_dialog)
    }
}

impl RootView {
    fn sheet_advance_frame(&mut self, dt: f32, now: Instant) {
        if dt > 0.0 {
            self.sheet_advance(dt, now);
        } else {
            // still need to finish a close or a crossfade timer even on a quiet frame
            self.sheet_advance(0.0, now);
        }
    }

    // ---- rail ----------------------------------------------------------------------------

    fn rail(&mut self, st: &State, pal: &Palette, rooms: &[String], active: Option<usize>, cx: &mut Context<Self>) -> AnyElement {
        let me = st.channels.iter().flat_map(|c| &c.people).find(|p| p.id == st.self_id);
        let (mc, mname) = (me.map(|p| p.color).unwrap_or(1), st.settings.nickname.clone());
        let max_rooms = (((self.height - 100.0 - 22.0 - 48.0 - 12.0 - 120.0) / 60.0).floor() as usize).clamp(1, 8);
        let mut col = div()
            .absolute()
            .top_0()
            .left_0()
            .bottom_0()
            .w(px(theme::RAIL_W))
            .flex()
            .flex_col()
            .items_center()
            .pt(px(22.))
            .pb(px(22.))
            .gap(px(12.));
        // me
        let me_btn = self
            .press_btn("rail-me", 48.0, 48.0, 0.96, cx, div().size(px(48.)).flex().items_center().justify_center().child(circle(pal, pal.person(mc), Palette::is_graphite_person(mc), hash(&mname) % 8, 38.0, None)))
            .on_click(cx.listener(|this, _, w, cx| this.sheet_open(Step::Profile, w, cx)))
            .on_hover(self.hover_tip("rail-me", cx))
            .child(self.rail_tip("rail-me", if mname.is_empty() { "Your name" } else { &mname }, "", pal));
        col = col.child(me_btn).child(div().h(px(6.)).flex_none());
        for (i, name) in rooms.iter().take(max_rooms).enumerate() {
            let (ci, gi) = self.room_look(name);
            let id = format!("rail-room-{i}");
            let on = active == Some(i);
            let target = name.clone();
            let color = pal.object(ci);
            let inner = div()
                .size(px(48.))
                .rounded(px(16.))
                .bg(color)
                .flex()
                .items_center()
                .justify_center()
                .when(ci == GRAPHITE && pal.dark, |d| d.border_1().border_color(gpui::hsla(0., 0., 1., 0.08)))
                .child(glyph(gi, 22., gpui::white()));
            col = col.child(
                self.press_btn(&id, 48.0, 48.0, 0.96, cx, inner)
                    .on_click(cx.listener(move |this, _, _, cx| {
                        if !on {
                            this.join_target(target.clone(), cx);
                        }
                    }))
                    .on_hover(self.hover_tip(&id, cx))
                    .child(self.rail_tip(&id, name, if on { "You are here" } else { "Join" }, pal)),
            );
        }
        let plain = |ic: &str, size: f32| div().size(px(48.)).rounded(px(16.)).bg(pal.tile).flex().items_center().justify_center().child(icon(ic, size, pal.text));
        col = col
            .child(
                self.press_btn("rail-new", 48.0, 48.0, 0.96, cx, plain("plus", 22.))
                    .on_click(cx.listener(|this, _, w, cx| this.sheet_open(Step::NewRoomName, w, cx)))
                    .on_hover(self.hover_tip("rail-new", cx))
                    .child(self.rail_tip("rail-new", "New room", "", pal)),
            )
            .child(
                self.press_btn("rail-join", 48.0, 48.0, 0.96, cx, plain("link", 20.))
                    .on_click(cx.listener(|this, _, w, cx| this.sheet_open(Step::Join, w, cx)))
                    .on_hover(self.hover_tip("rail-join", cx))
                    .child(self.rail_tip("rail-join", "Join with a link", "", pal)),
            )
            .child(div().flex_1())
            .child(
                self.press_btn("rail-settings", 48.0, 48.0, 0.96, cx, div().size(px(48.)).flex().items_center().justify_center().child(icon("settings", 22., pal.text)))
                    .on_click(cx.listener(|this, _, w, cx| this.sheet_open(Step::Settings, w, cx)))
                    .on_hover(self.hover_tip("rail-settings", cx))
                    .child(self.rail_tip("rail-settings", "Settings", "", pal)),
            );
        // the active room's indicator: a bar on the left edge that slides between rooms on a spring
        let ind = active.is_some().then(|| div().absolute().left_0().top(px(self.fx.rail_ind.x)).w(px(3.)).h(px(24.)).rounded_r(px(3.)).bg(pal.text));
        div().absolute().top_0().left_0().bottom_0().w(px(theme::RAIL_W)).child(col).children(ind).into_any_element()
    }

    fn rail_tip(&self, id: &str, title: &str, sub: &str, pal: &Palette) -> AnyElement {
        if self.tip.as_deref() != Some(id) {
            return div().into_any_element();
        }
        div()
            .absolute()
            .left(px(48. + 16.))
            .top(px(7.))
            .h(px(34.))
            .px(px(14.))
            .flex()
            .items_center()
            .gap(px(8.))
            .whitespace_nowrap()
            .rounded(px(17.))
            .bg(pal.tile_p)
            .text_color(pal.text)
            .text_size(px(14.))
            .font_weight(FontWeight::NORMAL)
            .child(SharedString::from(title.to_string()))
            .when(!sub.is_empty(), |d| d.child(div().font_weight(FontWeight::NORMAL).text_color(pal.text2).child(SharedString::from(sub.to_string()))))
            .with_animation(
                SharedString::from(format!("tip-{id}")),
                gpui::Animation::new(Duration::from_millis(125)).with_easing(motion::ease_out),
                |d, t| d.opacity(t).left(px(48. + 12. + 4. * t)),
            )
            .into_any_element()
    }

    // ---- home ----------------------------------------------------------------------------

    fn home_view(&mut self, st: &State, pal: &Palette, lay: logic::RoomLayout, stage_w: f32, _window: &mut Window, cx: &mut Context<Self>) -> AnyElement {
        let joining = st.phase == Phase::Joining;
        let no_server = st.settings.server.trim().is_empty();
        let startup_error = self.hub.read(cx).startup_error.clone();
        let err = st.error.clone().or(startup_error);
        let rooms = self.rooms(st);
        let left = if lay.rail { theme::RAIL_W } else { 0.0 };
        let col_w = (stage_w - 64.0).clamp(280.0, 880.0);
        let cols = if col_w >= 700.0 { 3 } else if col_w >= 420.0 { 2 } else { 1 };
        let gap = 16.0;
        let card_w = ((col_w - gap * (cols as f32 - 1.0)) / cols as f32).floor();
        let card_h = if col_w >= 700.0 { 140.0 } else { 116.0 };

        let mut grid = div().flex().flex_wrap().gap(px(gap)).w(px(col_w));
        for (i, name) in rooms.iter().enumerate() {
            let (ci, gi) = self.room_look(name);
            let color = pal.object(ci);
            let target = name.clone();
            let id = format!("home-room-{i}");
            let inner = div()
                .relative()
                .w(px(card_w))
                .h(px(card_h))
                .rounded(px(theme::CARD_R))
                .bg(color)
                .text_color(gpui::white())
                .when(ci == GRAPHITE && pal.dark, |d| d.border_1().border_color(gpui::hsla(0., 0., 1., 0.08)))
                .child(div().absolute().left(px(20.)).top(px(20.)).child(glyph(gi, 24., gpui::white())))
                .child(div().absolute().left(px(20.)).right(px(16.)).bottom(px(40.)).truncate().text_size(px(18.)).line_height(px(22.)).font_weight(FontWeight::MEDIUM).child(SharedString::from(name.clone())))
                .child(div().absolute().left(px(20.)).bottom(px(18.)).text_size(px(14.)).line_height(px(18.)).text_color(alpha(gpui::white(), 0.72)).child(if st.settings.last_space.as_deref() == Some(name.as_str()) { "Last room" } else { "Tap to join" }));
            let rects = self.rects.clone();
            let key = format!("room:{name}");
            let inner = inner.child(gpui::canvas(move |b, _, _| { rects.borrow_mut().insert(key.clone(), b); }, |_, _, _, _| {}).absolute().size_full());
            grid = grid.child(self.press_btn(&id, card_w, card_h, 0.98, cx, inner).on_click(cx.listener(move |this, _, _, cx| {
                if let Some(b) = this.rects.borrow().get(&format!("room:{target}")).copied() {
                    this.travel_from = Some((target.clone(), b, Instant::now()));
                }
                this.join_target(target.clone(), cx)
            })));
        }
        let plain_card = |id: &str, ic: &str, text: &str, cx: &mut Context<Self>| {
            let inner = div()
                .relative()
                .w(px(card_w))
                .h(px(card_h))
                .rounded(px(theme::CARD_R))
                .bg(pal.tile)
                .child(div().absolute().left(px(20.)).top(px(20.)).child(icon(ic, 24., pal.text)))
                .child(div().absolute().left(px(20.)).bottom(px(18.)).text_size(px(18.)).line_height(px(22.)).font_weight(FontWeight::MEDIUM).child(SharedString::from(text.to_string())));
            self.press_btn(id, card_w, card_h, 0.98, cx, inner)
        };
        grid = grid
            .child(plain_card("home-join", "link", if joining { "Joining" } else { "Join with a link" }, cx).on_click(cx.listener(|this, _, w, cx| this.sheet_open(Step::Join, w, cx))));

        let mut notes = div().flex().flex_col().gap(px(8.)).w(px(col_w));
        if let Some(e) = err {
            notes = notes.child(tile("home-err", pal).h_auto().min_h(px(52.)).py(px(14.)).child(icon("lock", 20., pal.text2)).child(div().flex_1().child(SharedString::from(e))));
        }
        if no_server {
            notes = notes.child(
                tile("home-no-server", pal)
                    .child(icon("wifi", 20., pal.text2))
                    .child(div().flex_1().child("Set the server address to start"))
                    .child(icon("forward", 18., pal.text2))
                    .on_click(cx.listener(|this, _, w, cx| this.sheet_open(Step::Server, w, cx))),
            );
        }
        let update = self.hub.read(cx).updates.as_ref().and_then(|u| u.available());
        if let Some(info) = update {
            let url = info.url.clone();
            notes = notes.child(
                tile("home-update", pal)
                    .child(icon("link", 20., pal.text2))
                    .child(div().flex_1().child(SharedString::from(format!("Update available: {}", info.version))))
                    .child(icon("forward", 18., pal.text2))
                    .on_click(cx.listener(move |_, _, _, cx| cx.open_url(&url))),
            );
        }
        let name = if st.settings.nickname.is_empty() { "Set your name".to_string() } else { st.settings.nickname.clone() };
        let me = st.channels.iter().flat_map(|c| &c.people).find(|p| p.id == st.self_id);
        let mc = me.map(|p| p.color).unwrap_or(1);
        let top = (!lay.rail).then(|| {
            div()
                .w(px(col_w))
                .flex()
                .items_center()
                .justify_between()
                .mb(px(20.))
                .child(
                    div()
                        .id("home-me")
                        .flex()
                        .items_center()
                        .gap(px(10.))
                        .h(px(44.))
                        .cursor_pointer()
                        .font_weight(FontWeight::NORMAL)
                        .child(circle(pal, pal.person(mc), Palette::is_graphite_person(mc), hash(&name) % 8, 28.0, None))
                        .child(SharedString::from(name.clone()))
                        .on_click(cx.listener(|this, _, w, cx| this.sheet_open(Step::Profile, w, cx))),
                )
                .child(
                    div()
                        .id("home-settings")
                        .size(px(44.))
                        .rounded_full()
                        .flex()
                        .items_center()
                        .justify_center()
                        .cursor_pointer()
                        .child(icon("settings", 22., pal.text))
                        .on_click(cx.listener(|this, _, w, cx| this.sheet_open(Step::Settings, w, cx))),
                )
        });
        let plus = self
            .press_btn("home-plus", 32.0, 32.0, 0.96, cx, div().size(px(32.)).rounded_full().bg(pal.tile).flex().items_center().justify_center().child(icon("plus", 18., pal.text)))
            .on_click(cx.listener(|this, _, w, cx| this.sheet_open(Step::NewRoomName, w, cx)));
        let content = div()
            .min_h_full()
            .w_full()
            .flex()
            .flex_col()
            .items_center()
            .justify_center()
            .py(px(40.))
            .pb(px(if lay.rail { 80.0 } else { 40.0 }))
            .children(top)
            .child(
                div()
                    .w(px(col_w))
                    .flex()
                    .items_center()
                    .justify_between()
                    .mb(px(18.))
                    .child(div().text_size(px(28.)).line_height(px(34.)).font_weight(FontWeight::MEDIUM).child("Rooms"))
                    .child(plus),
            )
            .child(grid)
            .child(div().h(px(20.)))
            .child(notes);
        div()
            .id("home")
            .absolute()
            .top_0()
            .bottom_0()
            .left(px(left))
            .right_0()
            .overflow_y_scroll()
            .child(content)
            .into_any_element()
    }

    // ---- room ----------------------------------------------------------------------------

    #[allow(clippy::too_many_arguments)]
    fn room_view(&mut self, st: &State, pal: &Palette, lay: logic::RoomLayout, stage_w: f32, stage_left: f32, stage_right: f32, window: &mut Window, cx: &mut Context<Self>) -> AnyElement {
        let _ = window;
        let my_channel = st.channels.iter().find(|c| c.id == st.channel).or(st.channels.first());
        let people: Vec<Person> = {
            let mut v: Vec<Person> = my_channel.map(|c| c.people.clone()).unwrap_or_default();
            v.sort_by_key(|p| p.id == st.self_id);
            v
        };
        let card_w = (stage_w - 64.0).clamp(280.0, theme::HEADER_MAX_W);
        let wide = lay.pills && card_w >= 620.0;
        let (ci, gi) = self.room_look(&st.space);
        let room_color = pal.object(ci);

        // header card: while it travels it is laid out at its current rect, and everything in it moves with it
        let k = self.travel_t;
        let sub = if self.travel.is_some() { ((k - 0.5) / 0.5).clamp(0.0, 1.0) } else { 1.0 };
        let from_h = self.travel.as_ref().map(|t| f32::from(t.from.size.height)).unwrap_or(0.0);
        let mut card = div()
            .relative()
            .flex_none()
            .w(px(card_w))
            .h(px(if wide { theme::HEADER_H } else { theme::HEADER_H_NARROW }))
            .rounded(px(theme::CARD_R))
            .bg(room_color)
            .opacity(self.card_alpha)
            .text_color(gpui::white())
            .when(ci == GRAPHITE && pal.dark, |d| d.border_1().border_color(gpui::hsla(0., 0., 1., 0.08)));
        let header_canvas = {
            let rects = self.rects.clone();
            gpui::canvas(move |b, _, _| { rects.borrow_mut().insert("header".into(), b); }, |_, _, _, _| {}).absolute().size_full()
        };
        let travel_rect = self.travel_rect;
        if let Some((x, y, w, h)) = travel_rect {
            card = card.absolute().left(px(x - stage_left)).top(px(y)).w(px(w)).h(px(h)).overflow_hidden();
        }
        let (gx, gy, gs) = if wide { (28.0, 28.0, 34.0) } else { (20.0, 20.0, 28.0) };
        let (nl, nt, nsz, nlh) = if wide { (78.0, 24.0, 28.0, 38.0) } else { (60.0, 19.0, 20.0, 26.0) };
        let mix = |a: f32, b: f32| motion::lerp(a, b, k);
        let travelling = self.travel.is_some();
        card = card
            .child(div().absolute().left(px(mix(20.0, gx))).top(px(mix(20.0, gy))).child(glyph(gi, mix(24.0, gs), gpui::white())))
            .child(
                div()
                    .absolute()
                    .left(px(mix(20.0, nl)))
                    .top(px(if travelling { mix((from_h - 62.0).max(0.0), nt) } else { nt }))
                    .right(px(if wide { 160.0 } else { 120.0 }))
                    .truncate()
                    .whitespace_nowrap()
                    .text_size(px(mix(18.0, nsz)))
                    .line_height(px(mix(22.0, nlh)))
                    .font_weight(FontWeight::MEDIUM)
                    .child(SharedString::from(st.space.clone())),
            );
        let locked = st.locked;
        let pill_left = if wide { 78.0 } else { 60.0 };
        if wide {
            let mut pills = div().absolute().left(px(pill_left)).top(px(72.)).right(px(24.)).flex().flex_wrap().gap(px(6.)).opacity(sub);
            for (i, c) in st.channels.iter().enumerate() {
                let on = c.id == st.channel;
                let id = c.id.clone();
                pills = pills.child(
                    div()
                        .id(("pill", i))
                        .h(px(30.))
                        .px(px(13.))
                        .rounded(px(15.))
                        .flex()
                        .items_center()
                        .gap(px(7.))
                        .cursor_pointer()
                        .text_size(px(14.))
                        .font_weight(FontWeight::NORMAL)
                        .bg(if on { alpha(gpui::white(), 0.92) } else { alpha(gpui::white(), 0.14) })
                        .text_color(if on { gpui::hsla(0., 0., 0.043, 1.) } else { alpha(gpui::white(), 0.88) })
                        .hover(move |s| if on { s } else { s.bg(alpha(gpui::white(), 0.24)) })
                        .child(SharedString::from(c.name.clone()))
                        .when(!c.people.is_empty(), |d| d.child(div().opacity(if on { 0.55 } else { 0.62 }).child(format!("{}", c.people.len()))))
                        .on_click(cx.listener(move |this, _, _, cx| this.hub.read(cx).send(Command::Move(id.clone())))),
                );
            }
            pills = pills.child(
                div()
                    .id("pill-new")
                    .size(px(30.))
                    .rounded_full()
                    .flex()
                    .items_center()
                    .justify_center()
                    .cursor_pointer()
                    .bg(alpha(gpui::white(), 0.14))
                    .hover(|s| s.bg(alpha(gpui::white(), 0.24)))
                    .child(icon("plus", 16., gpui::white()))
                    .on_click(cx.listener(|this, _, w, cx| this.sheet_open(Step::NewChannel, w, cx))),
            );
            card = card.child(pills);
        } else {
            let cur = st.channels.iter().find(|c| c.id == st.channel).map(|c| c.name.clone()).unwrap_or_default();
            card = card.child(
                div()
                    .id("chan-btn")
                    .opacity(sub)
                    .absolute()
                    .left(px(pill_left - 8.))
                    .top(px(47.))
                    .h(px(28.))
                    .px(px(8.))
                    .rounded(px(14.))
                    .flex()
                    .items_center()
                    .gap(px(2.))
                    .cursor_pointer()
                    .text_size(px(14.))
                    .font_weight(FontWeight::NORMAL)
                    .text_color(alpha(gpui::white(), 0.72))
                    .hover(|s| s.bg(alpha(gpui::white(), 0.16)))
                    .child(morph_label("chan", &cur))
                    .child(icon("chevron", 16., alpha(gpui::white(), 0.9)))
                    .on_click(cx.listener(|this, _, w, cx| this.sheet_open(Step::Channels, w, cx))),
            );
        }
        if !st.online {
            card = card.child(div().absolute().left(px(pill_left)).top(px(if wide { 108.0 } else { 82.0 })).text_size(px(14.)).text_color(alpha(gpui::white(), 0.72)).child("Reconnecting"));
        }
        card = card
            .child(
                self.press_btn("invite", (if wide { 86.0 } else { 72.0 }) + if locked { 20.0 } else { 0.0 }, if wide { 38.0 } else { 32.0 }, 0.96, cx, {
                    div()
                        .h(px(if wide { 38. } else { 32. }))
                        .justify_center()
                        .px(px(if wide { 18. } else { 14. }))
                        .rounded(px(if wide { 19. } else { 16. }))
                        .bg(alpha(gpui::white(), 0.2))
                        .flex()
                        .items_center()
                        .gap(px(6.))
                        .text_size(px(if wide { 15. } else { 14. }))
                        .font_weight(FontWeight::MEDIUM)
                        .when(locked, |d| d.child(icon("lock", 14., gpui::white())))
                        .child("Invite")
                })
                .absolute()
                .right(px(if wide { 24. } else { 16. }))
                .top(px(if wide { 24. } else { 16. }))
                .opacity(sub)
                .on_click(cx.listener(|this, _, w, cx| this.sheet_open(Step::Invite, w, cx))),
            )
            .child(
                div().absolute().left_0().bottom_0().w_full().h(px(if wide { 76. } else { 62. })).opacity(sub).overflow_hidden().rounded_b(px(theme::CARD_R)).child(art::voice_line(Rc::new(self.fx.voice.hist.clone()), self.fx.voice.frac(), gpui::white()).size_full()),
            );

        // people
        let mut grid = div().flex().flex_wrap().justify_center().gap_x(px(40.)).gap_y(px(48.)).mt(px(56.)).w(px(card_w)).opacity(self.rest_alpha);
        for p in &people {
            grid = grid.child(self.person_cell(st, p, pal, cx));
        }
        if people.len() <= 1 {
            grid = grid.child(div().w_full().text_center().text_color(pal.text2).child("Just you for now. Send the invite to your squad."));
        }

        let (flow, abs): (AnyElement, Option<AnyElement>) = if travel_rect.is_some() {
            // the header keeps its place in the layout (so the grid does not jump); the travelling card floats above it
            let hold = div().flex_none().relative().w(px(card_w)).h(px(if wide { theme::HEADER_H } else { theme::HEADER_H_NARROW })).child(header_canvas);
            (hold.into_any_element(), Some(card.into_any_element()))
        } else {
            (card.child(header_canvas).into_any_element(), None)
        };
        let scroll = div()
            .id("room-scroll")
            .absolute()
            .top_0()
            .bottom_0()
            .left(px(stage_left))
            .right(px(stage_right))
            .overflow_y_scroll()
            .child(div().min_h_full().w_full().flex().flex_col().items_center().justify_center().pt(px(24.)).pb(px(112.)).child(flow).child(grid).children(abs));
        div().absolute().top_0().left_0().size_full().child(scroll).child(self.dock(st, pal, lay, stage_left, stage_right, cx)).into_any_element()
    }

    fn person_cell(&mut self, st: &State, p: &Person, pal: &Palette, cx: &mut Context<Self>) -> AnyElement {
        let is_me = p.id == st.self_id;
        let muted = if is_me { st.muted } else { p.muted };
        let deaf = if is_me { st.deafened } else { p.deafened };
        let locally_muted = st.settings.muted_people.contains(&p.name);
        let sub = if deaf {
            Some("Deafened")
        } else if muted {
            Some("Muted")
        } else if locally_muted {
            Some("Muted by you")
        } else if !is_me && p.connected && (p.delay_ms.unwrap_or(0) > 150 || p.route == Some(Route::Relay) && p.delay_ms.unwrap_or(0) > 100) {
            Some("Weak connection")
        } else {
            None
        };
        let ring = self.fx.ring(&p.id).map(|(a, g)| (a, g, 3.0));
        let name = if is_me { "You".to_string() } else { p.name.clone() };
        let pid = p.id.clone();
        let size = theme::PERSON;
        let c = circle(pal, pal.person(p.color), Palette::is_graphite_person(p.color), hash(&p.name) % 8, size, ring);
        let badge = (muted || deaf).then(|| {
            div()
                .absolute()
                .right(px(-5.))
                .bottom(px(-5.))
                .size(px(30.))
                .rounded_full()
                .bg(pal.page)
                .flex()
                .items_center()
                .justify_center()
                .child(div().size(px(24.)).rounded_full().bg(pal.tile_p).flex().items_center().justify_center().child(icon(if deaf { "headphones-off" } else { "mic-off" }, 14., pal.text)))
        });
        let rects = self.rects.clone();
        let key = format!("person:{}", p.id);
        let inner = div().relative().size(px(size)).child(c).children(badge).child(gpui::canvas(move |b, _, _| { rects.borrow_mut().insert(key.clone(), b); }, |_, _, _, _| {}).absolute().size_full());
        let id = format!("person-{}", p.id);
        self.press_btn(&id, size, size, 0.96, cx, inner)
            .on_click(cx.listener(move |this, ev: &gpui::ClickEvent, w, cx| {
                this.sheet_open_pop(Step::Person(pid.clone()), ev.position(), w, cx);
            }))
            .into_any_element()
            .into_cell(&name, sub, pal)
    }

    fn dock(&mut self, st: &State, pal: &Palette, lay: logic::RoomLayout, stage_left: f32, stage_right: f32, cx: &mut Context<Self>) -> AnyElement {
        let unread = if lay.chat == ChatMode::Fixed || self.chat_open || self.sheet.current() == Some(&Step::Chat) { 0 } else { st.chat.len().saturating_sub(self.chat_seen) };
        let lerp_c = |a: gpui::Hsla, b: gpui::Hsla, t: f32| gpui::Hsla { h: motion::lerp(a.h, b.h, t), s: motion::lerp(a.s, b.s, t), l: motion::lerp(a.l, b.l, t), a: motion::lerp(a.a, b.a, t) };
        let key = |id: &str, ic: &str, label: &str, k: &str, bg: gpui::Hsla, fg: gpui::Hsla, badge: Option<usize>, this: &mut Self, cx: &mut Context<Self>| {
            let inner = div().size(px(48.)).rounded_full().bg(bg).flex().items_center().justify_center().child(icon(ic, 22., fg));
            let tip = this.tip.as_deref() == Some(id);
            
            this
                .press_btn(id, 48.0, 48.0, 0.96, cx, inner)
                .on_hover(this.hover_tip(id, cx))
                .when(tip, |d| {
                    d.child(
                        div()
                            .absolute()
                            .bottom(px(48. + 14.))
                            .left(px(24. - 40.))
                            .w(px(80.))
                            .flex()
                            .justify_center()
                            .child(
                                div()
                                    .h(px(32.))
                                    .pl(px(12.))
                                    .pr(px(if k.is_empty() { 12. } else { 6. }))
                                    .rounded(px(16.))
                                    .bg(pal.tile_p)
                                    .flex()
                                    .items_center()
                                    .gap(px(8.))
                                    .whitespace_nowrap()
                                    .text_size(px(14.))
                                    .font_weight(FontWeight::NORMAL)
                                    .child(SharedString::from(label.to_string()))
                                    .when(!k.is_empty(), |d| d.child(key_hint(k, pal))),
                            )
                            .with_animation(
                                SharedString::from(format!("dtip-{id}")),
                                gpui::Animation::new(Duration::from_millis(125)).with_easing(motion::ease_out),
                                |d, t| d.opacity(t),
                            ),
                    )
                })
                .when_some(badge.filter(|n| *n > 0), |d, n| {
                    d.child(
                        div()
                            .absolute()
                            .right(px(-2.))
                            .top(px(-2.))
                            .min_w(px(20.))
                            .h(px(20.))
                            .px(px(5.))
                            .rounded(px(10.))
                            .bg(pal.btn)
                            .text_color(pal.btn_t)
                            .border_2()
                            .border_color(pal.tray)
                            .flex()
                            .items_center()
                            .justify_center()
                            .text_size(px(12.))
                            .font_weight(FontWeight::MEDIUM)
                            .child(format!("{n}")),
                    )
                })
        };
        let (mf, df) = (self.fx.mute.x.clamp(0.0, 1.0), self.fx.deaf.x.clamp(0.0, 1.0));
        let mic = key("dock-mic", if st.muted { "mic-off" } else { "mic" }, if st.muted { "Unmute" } else { "Mute" }, "M", lerp_c(pal.tile, pal.red, mf), lerp_c(pal.text, gpui::white(), mf), None, self, cx)
            .on_click(cx.listener(|this, _, _, cx| this.hub.read(cx).send(Command::ToggleMute)));
        let deaf = key("dock-deaf", if st.deafened { "headphones-off" } else { "headphones" }, if st.deafened { "Undeafen" } else { "Deafen" }, "D", lerp_c(pal.tile, pal.red, df), lerp_c(pal.text, gpui::white(), df), None, self, cx)
            .on_click(cx.listener(|this, _, _, cx| this.hub.read(cx).send(Command::ToggleDeafen)));
        let sounds_on = self.sheet.current() == Some(&Step::Sounds);
        let sounds = key("dock-sounds", "sound", "Sounds", "", if sounds_on { pal.tile_p } else { pal.tile }, pal.text, None, self, cx).on_click(cx.listener(|this, _, w, cx| {
            if this.sheet.current() == Some(&Step::Sounds) {
                this.sheet_close(cx)
            } else {
                this.sheet_open(Step::Sounds, w, cx)
            }
        }));
        let chat = key("dock-chat", "chat", "Chat", "C", pal.tile, pal.text, Some(unread), self, cx).on_click(cx.listener(|this, _, w, cx| this.open_chat(w, cx)));
        let leave = key("dock-leave", "leave", "Leave", "", pal.tile, pal.red, None, self, cx).on_click(cx.listener(|this, _, _, cx| {
            this.sheet_close(cx);
            this.chat_open = false;
            this.hub.read(cx).send(Command::Leave);
        }));
        let mut bar = div().flex().gap(px(8.)).p(px(8.)).rounded(px(40.)).bg(pal.tray).child(mic).child(deaf).child(sounds).child(chat).child(leave);
        if pal.shadow {
            bar = bar.shadow(vec![gpui::BoxShadow { color: gpui::hsla(0., 0., 0., 0.22), offset: gpui::point(px(0.), px(12.)), blur_radius: px(40.), spread_radius: px(-8.), inset: false }]);
        } else {
            bar = bar.border_1().border_color(pal.hair);
        }
        div().absolute().left(px(stage_left)).right(px(stage_right)).bottom(px(24.)).flex().justify_center().opacity(self.rest_alpha).child(bar).into_any_element()
    }

    // ---- chat ----------------------------------------------------------------------------

    /// The message list and the field, shared by the column and the narrow tray.
    pub fn chat_body(&mut self, st: &State, pal: &Palette, cx: &mut Context<Self>) -> AnyElement {
        // Auto-scroll only if the reader was at the bottom.
        let max = self.chat_scroll.max_offset().y;
        let off = self.chat_scroll.offset().y;
        let at_bottom = max <= px(1.) || (max + off) <= px(24.);
        if st.chat.len() != self.last_chat_len {
            if at_bottom || self.stick_bottom {
                self.chat_scroll.scroll_to_bottom();
            }
            self.last_chat_len = st.chat.len();
        } else {
            self.stick_bottom = at_bottom;
        }
        let people: Vec<&Person> = st.channels.iter().flat_map(|c| &c.people).collect();
        let mut list = div().id("chat-list").flex_1().min_h_0().overflow_y_scroll().track_scroll(&self.chat_scroll).flex().flex_col().gap(px(18.)).px(px(24.)).pt(px(4.)).pb(px(12.));
        if st.chat.is_empty() {
            list = list.child(div().text_color(pal.text2).child("No messages yet."));
        }
        let mut i = 0;
        while i < st.chat.len() {
            let first = &st.chat[i];
            let mut j = i;
            while j < st.chat.len() && st.chat[j].from == first.from {
                j += 1;
            }
            let who = people.iter().find(|p| p.id == first.from);
            let av = match who {
                Some(p) => circle(pal, pal.person(p.color), Palette::is_graphite_person(p.color), hash(&p.name) % 8, 24.0, None),
                None => circle(pal, pal.tile_p, false, hash(&first.name) % 8, 24.0, None),
            };
            let mut msgs = div().flex().flex_col().gap(px(4.)).flex_1().min_w_0();
            msgs = msgs.child(div().text_size(px(14.)).line_height(px(20.)).font_weight(FontWeight::MEDIUM).child(SharedString::from(first.name.clone())));
            for m in &st.chat[i..j] {
                msgs = msgs.child(self.message_text(m, pal));
            }
            list = list.child(div().flex().gap(px(10.)).child(div().mt(px(1.)).child(av)).child(msgs));
            i = j;
        }
        let has_text = !self.chat.read(cx).text().trim().is_empty();
        let send = div()
            .id("chat-send")
            .flex_none()
            .h(px(36.))
            .rounded_full()
            .bg(pal.btn)
            .flex()
            .items_center()
            .justify_center()
            .cursor_pointer()
            .overflow_hidden()
            .child(icon("send", 18., pal.btn_t))
            .on_click(cx.listener(|this, _, window, cx| {
                let input = this.chat.clone();
                this.send_chat(&input, cx);
                crate::input::focus_input(&this.chat, window, cx);
            }))
            .with_spring("chat-send-sp", SpringAnimation::new(QUICK).to(if has_text { 1.0f32 } else { 0.0 }), |d, v| d.w(px(36.0 * v)).ml(px(8.0 * v)).opacity(v));
        div()
            .flex()
            .flex_col()
            .size_full()
            .min_h_0()
            .child(list)
            .child(div().flex_none().px(px(24.)).pb(px(24.)).flex().items_center().child(div().flex_1().child(self.chat.clone())).child(send))
            .into_any_element()
    }

    fn message_text(&self, m: &ChatMessage, pal: &Palette) -> AnyElement {
        let pieces = logic::split_links(&m.text);
        let mut text = String::new();
        let mut hl: Vec<(Range<usize>, gpui::HighlightStyle)> = vec![];
        let mut ranges = vec![];
        let mut urls = vec![];
        for pc in &pieces {
            match pc {
                Piece::Text(t) => text.push_str(t),
                Piece::Link(u) => {
                    let r = text.len()..text.len() + u.len();
                    text.push_str(u);
                    hl.push((
                        r.clone(),
                        gpui::HighlightStyle {
                            color: Some(pal.text),
                            underline: Some(gpui::UnderlineStyle { thickness: px(1.), color: Some(pal.text2), wavy: false }),
                            ..Default::default()
                        },
                    ));
                    ranges.push(r);
                    urls.push(u.clone());
                }
            }
        }
        let body: AnyElement = if urls.is_empty() {
            div().child(SharedString::from(text)).into_any_element()
        } else {
            InteractiveText::new(("msg", m.id as usize), StyledText::new(text).with_highlights(hl)).on_click(ranges, move |i, _, cx| cx.open_url(&urls[i])).into_any_element()
        };
        div().text_size(px(16.)).line_height(px(22.)).child(body).into_any_element()
    }

    /// The right-hand column: a tray with no scrim, so the room stays usable.
    fn chat_column(&mut self, st: &State, pal: &Palette, lay: logic::RoomLayout, _window: &mut Window, cx: &mut Context<Self>) -> AnyElement {
        let reserve = self.fx.chat_reserve.x;
        let right = reserve - (theme::CHAT_W + theme::CHAT_MARGIN) ;
        let toggle = lay.chat == ChatMode::Toggle;
        let body = self.chat_body(st, pal, cx);
        let mut head = div().relative().flex_none().h(px(theme::HEAD_H)).child(div().absolute().left(px(24.)).top(px(24.)).h(px(30.)).text_size(px(20.)).line_height(px(30.)).font_weight(FontWeight::MEDIUM).child("Chat"));
        if toggle {
            head = head.child(
                self.press_btn("chat-close", 30.0, 30.0, 0.96, cx, div().size(px(30.)).rounded_full().bg(pal.tile).flex().items_center().justify_center().child(icon("close", 18., pal.text)))
                    .absolute()
                    .top(px(24.))
                    .right(px(24.))
                    .on_click(cx.listener(|this, _, _, cx| {
                        this.chat_open = false;
                        cx.notify();
                    })),
            );
        }
        let mut col = div()
            .absolute()
            .top(px(theme::CHAT_MARGIN))
            .bottom(px(theme::CHAT_MARGIN))
            .right(px(right))
            .w(px(theme::CHAT_W))
            .rounded(px(theme::TRAY_R))
            .bg(pal.tray)
            .flex()
            .flex_col()
            .child(head)
            .child(div().flex_1().min_h_0().child(body));
        if pal.shadow {
            col = col.shadow(vec![gpui::BoxShadow { color: gpui::hsla(0., 0., 0., 0.22), offset: gpui::point(px(0.), px(12.)), blur_radius: px(40.), spread_radius: px(-8.), inset: false }]);
        } else {
            col = col.border_1().border_color(pal.hair);
        }
        col.into_any_element()
    }

    pub fn pane_chat(&mut self, st: &State, pal: &Palette, max_h: f32, cx: &mut Context<Self>) -> crate::sheet::Pane {
        let h = (max_h - 38.0).clamp(240.0, 520.0);
        let body = self.chat_body(st, pal, cx);
        let mut p = crate::sheet::Pane::new("Chat", h, div().mx(px(-24.)).w(px(theme::TRAY_W)).h(px(h)).child(body));
        p.flat = true;
        p
    }

    // ---- notices -------------------------------------------------------------------------

    /// Small pills dropping from the top. Returns them and whether any is still moving.
    fn notices(&mut self, st: &State, pal: &Palette, chat_visible: bool, _cx: &mut Context<Self>) -> (Option<AnyElement>, bool) {
        let now = Instant::now();
        let hub = self.hub.read(_cx);
        let mut stack = div().absolute().top(px(16.)).left_0().right_0().flex().flex_col().items_center().gap(px(8.));
        let mut any = false;
        let mut moving = false;
        for n in hub.live.iter().filter(|n| !(chat_visible && n.notice.kind == NoticeKind::Chat)) {
            let age = now.duration_since(n.arrived).as_millis() as u64;
            let Some(ph) = logic::notice_phase(age) else { continue };
            any = true;
            moving |= !(460..=logic::NOTICE_LIFETIME_MS - 260).contains(&age);
            let drop = motion::lerp(-56.0, 0.0, motion::ease_out(ph.slide));
            let text = if n.notice.name.is_empty() {
                n.notice.text.clone()
            } else if n.notice.kind == NoticeKind::Chat {
                format!("{}: {}", n.notice.name, n.notice.text)
            } else {
                format!("{} {}", n.notice.name, n.notice.text)
            };
            let av = n.notice.color.map(|c| circle(pal, pal.person(c), Palette::is_graphite_person(c), hash(&n.notice.name) % 8, 20.0, None));
            let has_av = av.is_some();
            stack = stack.child(
                div()
                    .relative()
                    .top(px(drop))
                    .opacity(ph.alpha)
                    .h(px(40.))
                    .pl(px(if has_av { 10. } else { 16. }))
                    .pr(px(16.))
                    .rounded(px(20.))
                    .bg(pal.pill)
                    .text_color(pal.pill_t)
                    .flex()
                    .items_center()
                    .gap(px(8.))
                    .max_w(px(420.))
                    .text_size(px(14.))
                    .font_weight(FontWeight::NORMAL)
                    .children(av)
                    .child(div().truncate().child(SharedString::from(text))),
            );
        }
        let _ = st;
        (any.then(|| stack.into_any_element()), moving)
    }

    // ---- confirmation for links from outside --------------------------------------------

    fn link_dialog(&self, link: logic::DeepLink, st: &State, pal: &Palette, cx: &mut Context<Self>) -> AnyElement {
        let host = logic::host_of(link.server.as_deref().unwrap_or(&st.settings.server));
        let space = link.space.clone();
        let raw = link.raw.clone();
        let hub = self.hub.clone();
        let hub2 = self.hub.clone();
        div()
            .absolute()
            .top_0()
            .left_0()
            .size_full()
            .flex()
            .items_center()
            .justify_center()
            .bg(pal.scrim)
            .occlude()
            .child(
                div()
                    .w(px(theme::TRAY_W))
                    .p(px(theme::TRAY_PAD))
                    .rounded(px(theme::TRAY_R))
                    .bg(pal.tray)
                    .flex()
                    .flex_col()
                    .gap(px(8.))
                    .child(div().text_size(px(20.)).line_height(px(30.)).font_weight(FontWeight::MEDIUM).child(SharedString::from(format!("Join {space}?"))))
                    .child(note(&format!("This link is from outside the app and uses {host}, not your server."), pal))
                    .child(
                        div()
                            .mt(px(16.))
                            .flex()
                            .gap(px(8.))
                            .child(tile_button("link-no", "Cancel", pal).on_click(move |_, _, cx| {
                                hub2.update(cx, |h, cx| {
                                    h.pending_link = None;
                                    cx.notify();
                                })
                            }))
                            .child(main_button("link-yes", "Join", pal).on_click(cx.listener(move |this, _, _, cx| {
                                hub.update(cx, |h, cx| {
                                    h.pending_link = None;
                                    cx.notify();
                                });
                                this.join_target(raw.clone(), cx);
                            }))),
                    ),
            )
            .into_any_element()
    }
}

/// A key hint on a tooltip.
fn key_hint(k: &str, pal: &Palette) -> gpui::Div {
    div()
        .min_w(px(20.))
        .h(px(20.))
        .px(px(6.))
        .rounded(px(6.))
        .bg(pal.tile)
        .flex()
        .items_center()
        .justify_center()
        .text_size(px(12.))
        .font_weight(FontWeight::MEDIUM)
        .text_color(pal.text2)
        .child(SharedString::from(k.to_string()))
}

/// Puts a name and an optional status under a person's circle.
trait IntoCell {
    fn into_cell(self, name: &str, sub: Option<&str>, pal: &Palette) -> AnyElement;
}

impl IntoCell for AnyElement {
    fn into_cell(self, name: &str, sub: Option<&str>, pal: &Palette) -> AnyElement {
        div()
            .flex_none()
            .w(px(theme::PERSON))
            .flex()
            .flex_col()
            .items_center()
            .text_center()
            .child(self)
            .child(div().mt(px(16.)).text_size(px(17.)).line_height(px(20.)).font_weight(FontWeight::NORMAL).whitespace_nowrap().child(SharedString::from(name.to_string())))
            .when_some(sub, |d, s| d.child(div().mt(px(2.)).text_size(px(14.)).line_height(px(18.)).text_color(pal.text2).whitespace_nowrap().child(SharedString::from(s.to_string()))))
            .into_any_element()
    }
}
