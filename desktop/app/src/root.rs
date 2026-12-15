//! The main window: home, room and settings screens as one view, so they share inputs and focus.

use crate::{
    engine::SOUNDS,
    hub::Hub,
    input::{InputEvent, TextInput},
    logic::{self, Piece},
    theme,
    tokens::Palette,
    widgets::*,
};
use callout_core::*;
use gpui::{
    AnyElement, App, Context, Entity, FocusHandle, Focusable, FontWeight, Hsla, InteractiveText, IntoElement, KeyDownEvent,
    MouseButton, Pixels, Point, ScrollHandle, SharedString, StyledText, Window, anchored, deferred, div, point,
    prelude::*, px, relative,
};
use std::{ops::Range, time::{Duration, Instant}};

#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Screen {
    Main,
    Settings,
}

#[derive(Clone, PartialEq)]
pub enum Menu {
    Person(String, Point<Pixels>),
    Sounds(Point<Pixels>),
    NewChannel,
}

pub struct RootView {
    pub hub: Entity<Hub>,
    pub focus: FocusHandle,
    pub screen: Screen,
    pub nick: Entity<TextInput>,
    pub join: Entity<TextInput>,
    pub password: Entity<TextInput>,
    pub chat: Entity<TextInput>,
    pub server: Entity<TextInput>,
    pub new_channel: Entity<TextInput>,
    pub menu: Option<Menu>,
    pub copied_until: Option<Instant>,
    pub chat_open: bool,
    pub chat_seen: usize,
    pub chat_scroll: ScrollHandle,
    pub stick_bottom: bool,
    pub last_chat_len: usize,
    pub roster_scroll: ScrollHandle,
    pub settings_scroll: ScrollHandle,
    pub width: f32,
    pub sliders: crate::settings::Sliders,
}

impl RootView {
    pub fn new(hub: Entity<Hub>, window: &mut Window, cx: &mut Context<Self>) -> Self {
        let st = hub.read(cx).state.clone();
        let nick = cx.new(|cx| TextInput::new("Your nickname", cx).max_len(24));
        let join = cx.new(|cx| TextInput::new("Paste a link or a space name", cx));
        let password = cx.new(|cx| TextInput::new("Password", cx).masked());
        let chat = cx.new(|cx| TextInput::new("Message", cx).max_len(500));
        let server = cx.new(|cx| TextInput::new("https://callout.example.com", cx).max_len(200));
        let new_channel = cx.new(|cx| TextInput::new("Channel name", cx).max_len(24));
        nick.update(cx, |i, cx| i.set_text(&st.settings.nickname, cx));
        server.update(cx, |i, cx| i.set_text(&st.settings.server, cx));
        cx.observe(&hub, |_, _, cx| cx.notify()).detach();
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
                this.commit_nick(cx)
            }
        })
        .detach();
        cx.subscribe_in(&chat, window, |this, input, ev: &InputEvent, _, cx| {
            if matches!(ev, InputEvent::Submit) {
                let text = input.read(cx).text().trim().to_string();
                if !text.is_empty() {
                    this.hub.read(cx).send(Command::Chat(text));
                    input.update(cx, |i, cx| i.clear(cx));
                    this.stick_bottom = true;
                }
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
                this.menu = None;
                cx.notify();
            }
        })
        .detach();
        RootView {
            hub,
            focus: cx.focus_handle(),
            screen: Screen::Main,
            nick,
            join,
            password,
            chat,
            server,
            new_channel,
            menu: None,
            copied_until: None,
            chat_open: false,
            chat_seen: 0,
            chat_scroll: ScrollHandle::new(),
            stick_bottom: true,
            last_chat_len: 0,
            roster_scroll: ScrollHandle::new(),
            settings_scroll: ScrollHandle::new(),
            width: 1000.0,
            sliders: Default::default(),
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
        self.menu = None;
        self.screen = Screen::Main;
        cx.notify();
    }

    fn join_typed(&mut self, _: &mut Window, cx: &mut Context<Self>) {
        let t = self.join.read(cx).text().trim().to_string();
        let last = self.state(cx).settings.last_space.clone();
        // With the password field open and nothing typed, the join is a retry of the same space.
        let target = if t.is_empty() && self.state(cx).needs_password { last.unwrap_or_default() } else { t };
        if target.is_empty() {
            return;
        }
        self.join_target(target, cx);
    }

    pub fn open_menu(&mut self, m: Menu, cx: &mut Context<Self>) {
        self.menu = if self.menu.as_ref() == Some(&m) { None } else { Some(m) };
        cx.notify();
    }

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
        let in_room = st.phase == Phase::Room && self.screen == Screen::Main;
        match key {
            "escape" => {
                if self.menu.is_some() {
                    self.menu = None;
                } else if self.screen == Screen::Settings {
                    self.screen = Screen::Main;
                } else if self.chat_open && !room_docked(self.width) {
                    self.chat_open = false;
                }
            }
            "m" if in_room => self.hub.read(cx).send(Command::ToggleMute),
            "d" if in_room => self.hub.read(cx).send(Command::ToggleDeafen),
            "t" if in_room => {
                self.chat_open = true;
                crate::input::focus_input(&self.chat, window, cx);
            }
            k if in_room && k.len() == 1 && k.as_bytes()[0].is_ascii_digit() && k != "0" => {
                let n = (k.as_bytes()[0] - b'1') as usize;
                if let Some(c) = st.channels.get(n) {
                    self.hub.read(cx).send(Command::Move(c.id.clone()));
                }
            }
            _ => return,
        }
        cx.stop_propagation();
        cx.notify();
    }
}

pub fn room_docked(width: f32) -> bool {
    logic::room_layout(width).chat_docked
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
        if std::env::var_os("CALLOUT_TRACE").is_some() { eprintln!("render"); }
        let st = self.state(cx);
        let body: AnyElement = match (self.screen, st.phase) {
            (Screen::Settings, _) => self.settings_screen(&st, &pal, window, cx),
            (_, Phase::Room) => self.room_screen(&st, &pal, window, cx),
            _ => self.home_screen(&st, &pal, window, cx),
        };
        let link_dialog = self.hub.read(cx).pending_link.clone().map(|l| self.link_dialog(l, &st, &pal, cx));
        div()
            .id("root")
            .key_context("Root")
            .track_focus(&self.focus)
            .on_key_down(cx.listener(Self::key_down))
            .on_mouse_down(MouseButton::Left, cx.listener(|this, _, window, cx| {
                window.focus(&this.focus, cx);
            }))
            .size_full()
            .relative()
            .bg(pal.background)
            .text_color(pal.text)
            .font_family(BODY)
            .text_size(px(theme::TEXT_SIZE))
            .child(body)
            .children(link_dialog)
    }
}

// ---- home ----------------------------------------------------------------------------------

impl RootView {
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
            .bg(alpha(pal.background, 0.8))
            .occlude()
            .child(
                card(pal)
                    .w(px(340.))
                    .max_w_full()
                    .p(px(20.))
                    .flex()
                    .flex_col()
                    .gap(px(14.))
                    .child(div().text_size(px(18.)).font_weight(FontWeight::SEMIBOLD).child(format!("Join {space} on {host}?")))
                    .child(div().text_color(pal.muted).child("This link comes from outside the app and uses a server other than yours."))
                    .child(
                        div()
                            .flex()
                            .gap(px(8.))
                            .justify_end()
                            .child(button("link-no", "Cancel", Kind::Neutral, pal).on_click(move |_, _, cx| {
                                hub2.update(cx, |h, cx| {
                                    h.pending_link = None;
                                    cx.notify();
                                })
                            }))
                            .child(button("link-yes", "Join", Kind::Primary, pal).on_click(cx.listener(move |this, _, _, cx| {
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

    fn home_screen(&mut self, st: &State, pal: &Palette, _window: &mut Window, cx: &mut Context<Self>) -> AnyElement {
        let joining = st.phase == Phase::Joining;
        let no_server = st.settings.server.trim().is_empty();
        let startup_error = self.hub.read(cx).startup_error.clone();
        let recent: Vec<String> = st.settings.recent.iter().take(5).cloned().collect();
        let err = st.error.clone().or(startup_error);
        let narrow = self.width < 480.0;

        let mut col = div().w_full().max_w(px(theme::FORM_W)).flex().flex_col().gap(px(20.)).px(px(if narrow { 20. } else { 0. }));
        col = col.child(
            div()
                .flex()
                .flex_col()
                .gap(px(4.))
                .child(
                    div()
                        .font_family(DISPLAY)
                        .font_weight(FontWeight::EXTRA_BOLD)
                        .text_size(px(if narrow { theme::HEADLINE_SIZE_NARROW } else { theme::HEADLINE_SIZE }))
                        .line_height(relative(0.95))
                        .child("Callout"),
                )
                .child(div().text_color(pal.muted).child("Voice for your squad. No account, no fuss.")),
        );
        col = col.child(
            div().flex().flex_col().gap(px(6.)).child(label("Nickname", pal)).child(self.nick.clone()),
        );
        col = col.child(
            button("start", if joining { "Joining..." } else { "Start a squad" }, Kind::Primary, pal)
                .h(px(56.))
                .text_size(px(18.))
                .rounded(px(pal.r_row))
                .when(joining, |d| d.opacity(0.6))
                .on_click(cx.listener(move |this, _, _, cx| {
                    if !joining {
                        this.join_target(String::new(), cx);
                    }
                })),
        );
        col = col.child(
            div()
                .flex()
                .flex_col()
                .gap(px(8.))
                .child(self.join.clone())
                .when(st.needs_password, |d| d.child(div().flex().items_center().gap(px(8.)).child(icon("lock", 16., pal.warn)).child(div().flex_1().child(self.password.clone()))))
                .child(
                    button("join", "Join", Kind::Neutral, pal)
                        .when(joining, |d| d.opacity(0.6))
                        .on_click(cx.listener(|this, _, w, cx| this.join_typed(w, cx))),
                ),
        );
        if let Some(e) = err {
            col = col.child(
                div()
                    .px(px(12.))
                    .py(px(10.))
                    .rounded(px(pal.r_control))
                    .bg(alpha(pal.bad, 0.12))
                    .text_color(pal.bad)
                    .child(SharedString::from(e)),
            );
        }
        if no_server {
            col = col.child(
                div()
                    .px(px(12.))
                    .py(px(10.))
                    .rounded(px(pal.r_control))
                    .bg(alpha(pal.warn, 0.12))
                    .text_color(pal.warn)
                    .flex()
                    .items_center()
                    .justify_between()
                    .gap(px(8.))
                    .child("Set the server address in settings to start.")
                    .child(
                        div()
                            .id("open-settings-hint")
                            .font_weight(FontWeight::SEMIBOLD)
                            .cursor_pointer()
                            .child("Settings")
                            .on_click(cx.listener(|this, _, _, cx| {
                                this.screen = Screen::Settings;
                                cx.notify();
                            })),
                    ),
            );
        }
        if !recent.is_empty() {
            let mut list = div().flex().flex_col().gap(px(4.));
            list = list.child(label("Recent spaces", pal));
            for (i, r) in recent.into_iter().enumerate() {
                let target = r.clone();
                list = list.child(
                    div()
                        .id(("recent", i))
                        .h(px(40.))
                        .px(px(12.))
                        .flex()
                        .items_center()
                        .justify_between()
                        .rounded(px(pal.r_control))
                        .bg(pal.surface)
                        .cursor_pointer()
                        .hover(|s| s.bg(pal.raised))
                        .child(div().font_weight(FontWeight::MEDIUM).child(SharedString::from(r)))
                        .child(icon("forward", 14., pal.muted))
                        .on_click(cx.listener(move |this, _, _, cx| this.join_target(target.clone(), cx))),
                );
            }
            col = col.child(list);
        }
        div()
            .size_full()
            .flex()
            .flex_col()
            .child(
                div().h(px(48.)).px(px(16.)).flex().items_center().justify_end().child(
                    icon_button("home-settings", "settings", pal, false).on_click(cx.listener(|this, _, _, cx| {
                        this.screen = Screen::Settings;
                        cx.notify();
                    })),
                ),
            )
            .child(
                div()
                    .id("home-scroll")
                    .flex_1()
                    .overflow_y_scroll()
                    .flex()
                    .flex_col()
                    .items_center()
                    .child(div().w_full().flex().justify_center().py(px(24.)).child(col)),
            )
            .into_any_element()
    }
}

// ---- room ----------------------------------------------------------------------------------

fn worst_link(people: &[Person], me: &str) -> (Option<Route>, Option<u32>) {
    let rank = |r: Route| match r {
        Route::Lan => 0,
        Route::Direct => 1,
        Route::Relay => 2,
    };
    let others = || people.iter().filter(|p| p.id != me && p.connected);
    let route = others().filter_map(|p| p.route).max_by_key(|r| rank(*r));
    let delay = others().filter_map(|p| p.delay_ms).max();
    (route, delay)
}

impl RootView {
    fn hotkey(st: &State, a: Action) -> Option<String> {
        st.settings.hotkeys.get(&a).cloned()
    }

    fn room_screen(&mut self, st: &State, pal: &Palette, window: &mut Window, cx: &mut Context<Self>) -> AnyElement {
        let lay = logic::room_layout(self.width);
        let chat_visible = lay.chat_docked || self.chat_open;
        if chat_visible {
            self.chat_seen = st.chat.len();
        }
        let unread = if chat_visible { 0 } else { st.chat.len().saturating_sub(self.chat_seen) };
        let my_channel = st.channels.iter().find(|c| c.id == st.channel).or(st.channels.first());
        let people: &[Person] = my_channel.map(|c| c.people.as_slice()).unwrap_or(&[]);
        let (route, delay) = worst_link(people, &st.self_id);
        let copied = self.copied_until.is_some_and(|t| t > Instant::now());
        let invite = st.invite.clone();

        // Header
        let sub = if !st.online {
            "Reconnecting...".to_string()
        } else if route.is_none() && delay.is_none() {
            "Waiting for others".to_string()
        } else {
            format!("Slowest link: {}", logic::route_line(route, delay))
        };
        let header = div()
            .flex_none()
            .h(px(theme::HEADER_H))
            .px(px(20.))
            .flex()
            .items_center()
            .justify_between()
            .gap(px(12.))
            .child(
                div()
                    .min_w_0()
                    .flex()
                    .flex_col()
                    .child(
                        div()
                            .flex()
                            .items_center()
                            .gap(px(8.))
                            .child(
                                div()
                                    .font_family(DISPLAY)
                                    .font_weight(FontWeight::EXTRA_BOLD)
                                    .text_size(px(theme::SPACE_NAME_SIZE))
                                    .line_height(relative(1.0))
                                    .truncate()
                                    .child(SharedString::from(st.space.clone())),
                            )
                            .when(st.locked, |d| d.child(icon("lock", 16., pal.muted))),
                    )
                    .child(div().text_size(px(13.)).text_color(if st.online { pal.muted } else { pal.warn }).child(SharedString::from(sub))),
            )
            .child(
                button_with(
                    "copy-invite",
                    Some(icon(if copied { "check" } else { "copy" }, 16., if copied { pal.ok } else { pal.text }).into_any_element()),
                    if copied { "Copied" } else { "Copy invite" },
                    Kind::Neutral,
                    pal,
                )
                    .on_click(cx.listener(move |this, _, _, cx| {
                        cx.write_to_clipboard(gpui::ClipboardItem::new_string(invite.clone()));
                        this.copied_until = Some(Instant::now() + Duration::from_millis(2000));
                        cx.spawn(async move |this, cx| {
                            cx.background_executor().timer(Duration::from_millis(2050)).await;
                            this.update(cx, |_, cx| cx.notify()).ok();
                        })
                        .detach();
                        cx.notify();
                    })),
            );

        // Channels
        let channels = self.channels_panel(st, pal, cx);
        // Roster
        let roster = self.roster_panel(st, people, pal, cx);
        // Chat
        let chat = self.chat_panel(st, pal, window, cx);

        let body = if lay.chat_docked {
            div()
                .flex_1()
                .min_h_0()
                .flex()
                .gap(px(12.))
                .px(px(16.))
                .pb(px(8.))
                .when(lay.channels_visible, |d| d.child(channels))
                .child(roster)
                .child(chat.w(px(theme::CHAT_W)).flex_none())
        } else if self.chat_open {
            div().flex_1().min_h_0().flex().px(px(12.)).pb(px(8.)).child(chat.w_full())
        } else {
            let mut d = div().flex_1().min_h_0().flex().gap(px(12.)).px(px(if self.width < 480. { 12. } else { 16. })).pb(px(8.));
            if lay.channels_visible {
                d = d.child(channels);
            }
            d.child(roster)
        };

        let mut menu_layer: Option<AnyElement> = None;
        if let Some(m) = self.menu.clone() {
            menu_layer = Some(self.menu_layer(m, st, pal, cx));
        }

        div()
            .size_full()
            .flex()
            .flex_col()
            .child(header)
            .when(!lay.channels_visible && !self.chat_open, |d| d.child(self.channel_chips(st, pal, cx)))
            .child(body)
            .child(self.dock(st, pal, lay, unread, cx))
            .children(menu_layer)
            .into_any_element()
    }

    fn channel_chips(&mut self, st: &State, pal: &Palette, cx: &mut Context<Self>) -> AnyElement {
        let mut row = div().flex_none().px(px(12.)).pb(px(8.)).flex().gap(px(6.)).overflow_hidden();
        for (i, c) in st.channels.iter().enumerate() {
            let on = c.id == st.channel;
            let id = c.id.clone();
            row = row.child(
                div()
                    .id(("chip", i))
                    .h(px(28.))
                    .px(px(10.))
                    .flex()
                    .items_center()
                    .gap(px(6.))
                    .rounded_full()
                    .text_size(px(13.))
                    .cursor_pointer()
                    .bg(if on { pal.raised } else { pal.surface })
                    .text_color(if on { pal.text } else { pal.muted })
                    .child(SharedString::from(c.name.clone()))
                    .child(div().text_color(pal.muted).child(format!("{}", c.people.len())))
                    .on_click(cx.listener(move |this, _, _, cx| this.hub.read(cx).send(Command::Move(id.clone())))),
            );
        }
        row.into_any_element()
    }

    fn channels_panel(&mut self, st: &State, pal: &Palette, cx: &mut Context<Self>) -> gpui::Div {
        let mut col = div().w(px(theme::CHANNELS_W)).flex_none().flex().flex_col().gap(px(10.)).overflow_hidden();
        col = col.child(label("Channels", pal));
        for (i, c) in st.channels.iter().enumerate() {
            let on = c.id == st.channel;
            let id = c.id.clone();
            let mut block = div()
                .id(("chan", i))
                .p(px(10.))
                .flex()
                .flex_col()
                .gap(px(4.))
                .rounded(px(pal.r_row))
                .cursor_pointer()
                .bg(if on { pal.surface } else { gpui::transparent_black() })
                .hover(|s| s.bg(pal.surface))
                .on_click(cx.listener(move |this, _, _, cx| this.hub.read(cx).send(Command::Move(id.clone()))))
                .child(
                    div()
                        .flex()
                        .justify_between()
                        .items_center()
                        .child(div().font_weight(FontWeight::SEMIBOLD).truncate().child(SharedString::from(c.name.clone())))
                        .child(kbd(&format!("{}", i + 1), pal)),
                );
            for p in &c.people {
                block = block.child(
                    div()
                        .flex()
                        .items_center()
                        .gap(px(8.))
                        .text_size(px(13.))
                        .text_color(if on { pal.text } else { pal.muted })
                        .child(div().size(px(8.)).rounded_full().bg(pal.person(p.color)))
                        .child(div().truncate().child(SharedString::from(p.name.clone()))),
                );
            }
            col = col.child(block);
        }
        col.child(
            div()
                .id("new-channel")
                .h(px(32.))
                .px(px(10.))
                .flex()
                .items_center()
                .gap(px(8.))
                .rounded(px(pal.r_control))
                .text_size(px(13.))
                .text_color(pal.muted)
                .cursor_pointer()
                .hover(|s| s.bg(pal.surface).text_color(pal.text))
                .child(icon("plus", 14., pal.muted))
                .child("New channel")
                .on_click(cx.listener(|this, _, window, cx| {
                    this.open_menu(Menu::NewChannel, cx);
                    crate::input::focus_input(&this.new_channel, window, cx);
                })),
        )
    }

    fn roster_panel(&mut self, st: &State, people: &[Person], pal: &Palette, cx: &mut Context<Self>) -> gpui::Div {
        let fills = self.hub.read(cx).fill.clone();
        let mut list = div()
            .id("roster")
            .flex_1()
            .min_h_0()
            .overflow_y_scroll()
            .track_scroll(&self.roster_scroll)
            .flex()
            .flex_col()
            .gap(px(8.));
        for p in people {
            let v = fills.get(&p.id).copied().unwrap_or(0.0);
            list = list.child(self.person_row(st, p, v, pal, cx));
        }
        if people.len() <= 1 {
            list = list.child(
                div().p(px(16.)).text_color(pal.muted).child("Just you for now. Copy the invite and send it to your squad."),
            );
        }
        div().flex_1().min_w_0().flex().flex_col().child(list)
    }

    fn person_row(&self, st: &State, p: &Person, v: f32, pal: &Palette, cx: &mut Context<Self>) -> AnyElement {
        let color = pal.person(p.color);
        let is_me = p.id == st.self_id;
        let live = v > 0.01;
        let muted = if is_me { st.muted } else { p.muted };
        let deaf = if is_me { st.deafened } else { p.deafened };
        let ink = if live { pal.on_person } else { pal.text };
        let meta_ink = if v > 0.8 { alpha(pal.on_person, 0.75) } else { pal.muted };
        let pid = p.id.clone();
        let line = logic::route_line(p.route, p.delay_ms);
        let flagged = muted || deaf;
        let vol = st.settings.volumes.get(&p.name).copied();
        let locally_muted = st.settings.muted_people.contains(&p.name);
        let mut tags = div().flex().items_center().gap(px(8.)).flex_none();
        if locally_muted {
            tags = tags.child(chip("Muted by you", pal.muted, pal));
        }
        if let Some(v) = vol.filter(|v| *v != 100 && !locally_muted) {
            tags = tags.child(chip(&format!("{v}%"), pal.muted, pal));
        }
        if p.ptt && !flagged {
            tags = tags.child(chip("Push to talk", pal.muted, pal));
        }
        if deaf {
            tags = tags.child(status_chip("headphones-off", "Deafened", pal));
        } else if muted {
            tags = tags.child(status_chip("mic-off", "Muted", pal));
        }
        if !line.is_empty() && !is_me {
            tags = tags.child(div().text_size(px(12.)).text_color(meta_ink).child(SharedString::from(line)));
        }
        div()
            .id(SharedString::from(format!("row-{}", p.id)))
            .relative()
            .flex_none()
            .w_full()
            .h(px(theme::ROW_H))
            .rounded(px(pal.r_row))
            .bg(pal.surface)
            .overflow_hidden()
            .cursor_pointer()
            .flex()
            .hover(|s| s.bg(pal.raised))
            // The signature: the row is the level meter.
            .child(div().flex_none().h_full().min_w(px(theme::IDLE_BAR)).w(relative(v)).bg(color))
            .child(
                div()
                    .absolute()
                    .size_full()
                    .px(px(18.))
                    .flex()
                    .items_center()
                    .justify_between()
                    .gap(px(10.))
                    .child(
                        div()
                            .min_w_0()
                            .flex()
                            .items_baseline()
                            .gap(px(8.))
                            .child(
                                div()
                                    .font_family(DISPLAY)
                                    .font_weight(FontWeight::EXTRA_BOLD)
                                    .text_size(px(theme::NAME_SIZE))
                                    .line_height(relative(1.1))
                                    .text_color(ink)
                                    .when(flagged && !live, |d| d.opacity(0.6))
                                    .truncate()
                                    .child(SharedString::from(p.name.clone())),
                            )
                            .when(is_me, |d| d.child(div().text_size(px(12.)).text_color(if live { alpha(pal.on_person, 0.7) } else { pal.muted }).child("you"))),
                    )
                    .child(tags),
            )
            .on_click(cx.listener(move |this, ev: &gpui::ClickEvent, _, cx| {
                this.open_menu(Menu::Person(pid.clone(), ev.position()), cx);
            }))
            .into_any_element()
    }

    fn chat_panel(&mut self, st: &State, pal: &Palette, _window: &mut Window, cx: &mut Context<Self>) -> gpui::Div {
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
        let mut list = div()
            .id("chat-list")
            .flex_1()
            .min_h_0()
            .overflow_y_scroll()
            .track_scroll(&self.chat_scroll)
            .flex()
            .flex_col()
            .gap(px(10.))
            .p(px(12.));
        if st.chat.is_empty() {
            list = list.child(div().text_color(pal.muted).child("No messages yet."));
        }
        for m in &st.chat {
            let color = st
                .channels
                .iter()
                .flat_map(|c| &c.people)
                .find(|p| p.id == m.from)
                .map(|p| pal.person(p.color))
                .unwrap_or(pal.muted);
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
                                underline: Some(gpui::UnderlineStyle { thickness: px(1.), color: Some(pal.muted), wavy: false }),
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
                InteractiveText::new(("msg", m.id as usize), StyledText::new(text).with_highlights(hl))
                    .on_click(ranges, move |i, _, cx| cx.open_url(&urls[i]))
                    .into_any_element()
            };
            list = list.child(
                div()
                    .flex()
                    .flex_col()
                    .gap(px(1.))
                    .child(
                        div()
                            .flex()
                            .items_baseline()
                            .gap(px(8.))
                            .child(div().font_weight(FontWeight::SEMIBOLD).text_color(color).child(SharedString::from(m.name.clone())))
                            .child(div().text_size(px(11.)).text_color(pal.muted).child(logic::clock(m.at, local_offset_min()))),
                    )
                    .child(div().text_size(px(14.)).child(body)),
            );
        }
        let chat = self.chat.clone();
        card(pal)
            .flex()
            .flex_col()
            .min_h_0()
            .overflow_hidden()
            .child(list)
            .child(
                div()
                    .flex_none()
                    .p(px(10.))
                    .flex()
                    .gap(px(8.))
                    .items_center()
                    .border_t_1()
                    .border_color(pal.border)
                    .child(div().flex_1().child(chat.clone()))
                    .child(icon_button("send", "send", pal, true).on_click(cx.listener(move |this, _, window, cx| {
                        let text = this.chat.read(cx).text().trim().to_string();
                        if !text.is_empty() {
                            this.hub.read(cx).send(Command::Chat(text));
                            this.chat.update(cx, |i, cx| i.clear(cx));
                            this.stick_bottom = true;
                        }
                        crate::input::focus_input(&this.chat, window, cx);
                    }))),
            )
    }

    fn dock(&mut self, st: &State, pal: &Palette, lay: logic::RoomLayout, unread: usize, cx: &mut Context<Self>) -> AnyElement {
        let compact = lay.compact_dock;
        let big = |id: &'static str, icon_on: &str, icon_off: &str, name: &str, on: bool, key: Option<String>| {
            let alarm = on;
            let mut b = div()
                .id(id)
                .h(px(theme::BIG_BUTTON_H))
                .when(!compact, |d| d.px(px(18.)).min_w(px(theme::BIG_BUTTON_MIN_W)))
                .when(compact, |d| d.w(px(56.)))
                .flex()
                .items_center()
                .justify_center()
                .gap(px(10.))
                .rounded(px(pal.r_row))
                .cursor_pointer()
                .font_weight(FontWeight::SEMIBOLD)
                .bg(if alarm { pal.bad } else { pal.raised })
                .text_color(if alarm { pal.on_person } else { pal.text })
                .hover(move |s| s.opacity(0.9))
                .child(icon(if on { icon_off } else { icon_on }, 22., if alarm { pal.on_person } else { pal.text }));
            if !compact {
                b = b.child(
                    div()
                        .flex()
                        .flex_col()
                        .child(div().child(SharedString::from(if on { format!("{name}d") } else { name.to_string() })))
                        .when_some(key, |d, k| d.child(div().text_size(px(11.)).opacity(0.7).child(SharedString::from(k)))),
                );
            }
            b
        };
        let mute = big("mute", "mic", "mic-off", "Mute", st.muted, Self::hotkey(st, Action::Mute))
            .on_click(cx.listener(|this, _, _, cx| this.hub.read(cx).send(Command::ToggleMute)));
        let deafen = big("deafen", "headphones", "headphones-off", "Deafen", st.deafened, Self::hotkey(st, Action::Deafen))
            .on_click(cx.listener(|this, _, _, cx| this.hub.read(cx).send(Command::ToggleDeafen)));
        let sounds_on = matches!(self.menu, Some(Menu::Sounds(_)));
        let overlay_on = st.settings.overlay;
        let chat_toggle = (!lay.chat_docked).then(|| {
            div()
                .relative()
                .child(icon_button("chat-toggle", "chat", pal, self.chat_open).on_click(cx.listener(|this, _, _, cx| {
                    this.chat_open = !this.chat_open;
                    cx.notify();
                })))
                .when(unread > 0, |d| {
                    d.child(
                        div()
                            .absolute()
                            .top(px(-4.))
                            .right(px(-4.))
                            .min_w(px(18.))
                            .h(px(18.))
                            .px(px(5.))
                            .flex()
                            .items_center()
                            .justify_center()
                            .rounded_full()
                            .bg(pal.text)
                            .text_color(pal.background)
                            .text_size(px(11.))
                            .font_weight(FontWeight::SEMIBOLD)
                            .child(format!("{unread}")),
                    )
                })
        });
        div()
            .flex_none()
            .h(px(theme::DOCK_H))
            .px(px(16.))
            .flex()
            .items_center()
            .justify_between()
            .gap(px(10.))
            .border_t_1()
            .border_color(pal.border)
            .child(div().flex().gap(px(10.)).child(mute).child(deafen))
            .child(
                div()
                    .flex()
                    .items_center()
                    .gap(px(2.))
                    .children(chat_toggle)
                    .child(icon_button("sounds", "sound", pal, sounds_on).on_click(cx.listener(|this, ev: &gpui::ClickEvent, _, cx| {
                        let p = ev.position();
                        this.open_menu(Menu::Sounds(p), cx)
                    })))
                    .child(icon_button("overlay", "overlay", pal, overlay_on).on_click(cx.listener(|this, _, _, cx| {
                        this.update_settings(cx, |s| s.overlay = !s.overlay);
                    })))
                    .child(icon_button("room-settings", "settings", pal, false).on_click(cx.listener(|this, _, _, cx| {
                        this.screen = Screen::Settings;
                        this.menu = None;
                        cx.notify();
                    })))
                    .child(
                        button("leave", "Leave", Kind::Danger, pal)
                            .ml(px(8.))
                            .on_click(cx.listener(|this, _, _, cx| {
                                this.menu = None;
                                this.chat_open = false;
                                this.hub.read(cx).send(Command::Leave);
                            })),
                    ),
            )
            .into_any_element()
    }

    fn menu_layer(&mut self, m: Menu, st: &State, pal: &Palette, cx: &mut Context<Self>) -> AnyElement {
        let (pos, content, anchor): (Point<Pixels>, AnyElement, gpui::Anchor) = match m {
            Menu::Person(id, pos) => {
                let c = self.person_card(&id, st, pal, cx);
                (pos, c, gpui::Anchor::TopLeft)
            }
            Menu::Sounds(pos) => (pos, self.sound_card(st, pal, cx), gpui::Anchor::BottomRight),
            Menu::NewChannel => (point(px(24.), px(self.width.max(0.) * 0.0 + 220.)), self.new_channel_card(pal, cx), gpui::Anchor::TopLeft),
        };
        let pos = match anchor {
            gpui::Anchor::BottomRight => point(pos.x + px(18.), pos.y - px(26.)),
            _ => point(pos.x, pos.y + px(6.)),
        };
        deferred(
            div()
                .absolute()
                .size_full()
                .top_0()
                .left_0()
                .on_mouse_down(MouseButton::Left, cx.listener(|this, _, _, cx| {
                    this.menu = None;
                    cx.notify();
                }))
                .child(anchored().position(pos).anchor(anchor).snap_to_window_with_margin(px(10.)).child(
                    div().occlude().on_mouse_down(MouseButton::Left, |_, _, cx| cx.stop_propagation()).child(content),
                )),
        )
        .with_priority(10)
        .into_any_element()
    }

    fn new_channel_card(&mut self, pal: &Palette, cx: &mut Context<Self>) -> AnyElement {
        card(pal)
            .w(px(260.))
            .p(px(12.))
            .flex()
            .flex_col()
            .gap(px(8.))
            .child(label("New channel", pal))
            .child(self.new_channel.clone())
            .child(button("make-channel", "Create", Kind::Primary, pal).on_click(cx.listener(|this, _, _, cx| {
                let name = this.new_channel.read(cx).text().trim().to_string();
                if !name.is_empty() {
                    this.hub.read(cx).send(Command::CreateChannel(name));
                }
                this.new_channel.update(cx, |i, cx| i.clear(cx));
                this.menu = None;
                cx.notify();
            })))
            .into_any_element()
    }

    fn sound_card(&mut self, _st: &State, pal: &Palette, cx: &mut Context<Self>) -> AnyElement {
        let mut grid = div().flex().flex_wrap().gap(px(6.)).w(px(268.));
        for (i, s) in SOUNDS.iter().enumerate() {
            let name = s.to_string();
            grid = grid.child(
                div()
                    .id(("sound", i))
                    .w(px(125.))
                    .h(px(40.))
                    .px(px(10.))
                    .flex()
                    .items_center()
                    .rounded(px(pal.r_control))
                    .bg(pal.raised)
                    .text_size(px(13.))
                    .font_weight(FontWeight::MEDIUM)
                    .cursor_pointer()
                    .hover(|s| s.bg(pal.border))
                    .child(*s)
                    .on_click(cx.listener(move |this, _, _, cx| {
                        this.hub.read(cx).send(Command::Sound(name.clone()));
                        this.menu = None;
                        cx.notify();
                    })),
            );
        }
        card(pal).p(px(12.)).flex().flex_col().gap(px(8.)).child(label("Soundboard", pal)).child(grid).into_any_element()
    }

    fn person_card(&mut self, id: &str, st: &State, pal: &Palette, cx: &mut Context<Self>) -> AnyElement {
        let Some(p) = st.channels.iter().flat_map(|c| &c.people).find(|p| p.id == id).cloned() else {
            return div().into_any_element();
        };
        let is_me = p.id == st.self_id;
        let name = p.name.clone();
        let volume = st.settings.volumes.get(&name).copied().unwrap_or(100);
        let muted = st.settings.muted_people.contains(&name);
        let sounds_muted = st.settings.muted_sounds.contains(&name);
        let color = pal.person(p.color);
        let n1 = name.clone();
        let n2 = name.clone();
        let n3 = name.clone();
        let this = cx.entity();
        let track = self.sliders.person_volume.clone();
        let mut c = card(pal)
            .w(px(theme::CARD_W))
            .p(px(14.))
            .flex()
            .flex_col()
            .gap(px(12.))
            .child(
                div()
                    .flex()
                    .items_center()
                    .gap(px(10.))
                    .child(div().size(px(12.)).rounded_full().bg(color))
                    .child(div().font_family(DISPLAY).font_weight(FontWeight::EXTRA_BOLD).text_size(px(26.)).line_height(relative(1.1)).child(SharedString::from(name.clone())))
                    .child(div().flex_1())
                    .child(
                        div().text_size(px(12.)).text_color(pal.muted).child(SharedString::from(logic::route_line(p.route, p.delay_ms))),
                    ),
            );
        if is_me {
            return c.child(div().text_color(pal.muted).child("This is you. Others can set your volume on their side.")).into_any_element();
        }
        c = c
            .child(
                div()
                    .flex()
                    .flex_col()
                    .gap(px(2.))
                    .child(div().flex().justify_between().child(label("Volume", pal)).child(div().text_size(px(12.)).font_weight(FontWeight::SEMIBOLD).child(format!("{volume}%"))))
                    .child(slider("vol", volume as f32 / 200.0, &track, pal, color, move |f, _, cx| {
                        let v = logic::clamp_volume(f * 200.0);
                        let n = n1.clone();
                        this.update(cx, |t, cx| t.update_settings(cx, |s| { s.volumes.insert(n, v); }));
                    })),
            )
            .child(self.row_toggle("mute-me", "Mute for me", muted, pal, cx, move |s| toggle_in(&mut s.muted_people, &n2)))
            .child({
                let n = n3.clone();
                self.row_toggle("mute-sounds", "Mute their sounds", sounds_muted, pal, cx, move |s| toggle_in(&mut s.muted_sounds, &n))
            });
        c.into_any_element()
    }

    pub fn row_toggle(
        &self,
        id: &'static str,
        text: &str,
        on: bool,
        pal: &Palette,
        cx: &mut Context<Self>,
        f: impl Fn(&mut Settings) + 'static,
    ) -> AnyElement {
        div()
            .flex()
            .items_center()
            .justify_between()
            .gap(px(12.))
            .child(div().child(SharedString::from(text.to_string())))
            .child(toggle(id, on, pal).on_click(cx.listener(move |this, _, _, cx| this.update_settings(cx, |s| f(s)))))
            .into_any_element()
    }
}

fn toggle_in(v: &mut Vec<String>, name: &str) {
    if let Some(i) = v.iter().position(|x| x == name) {
        v.remove(i);
    } else {
        v.push(name.to_string());
    }
}

fn chip(text: &str, color: Hsla, pal: &Palette) -> gpui::Div {
    div()
        .h(px(22.))
        .px(px(8.))
        .flex()
        .items_center()
        .rounded_full()
        .border_1()
        .border_color(alpha(pal.border, 1.0))
        .bg(alpha(pal.background, 0.35))
        .text_size(px(11.))
        .font_weight(FontWeight::MEDIUM)
        .text_color(color)
        .child(SharedString::from(text.to_string()))
}

fn status_chip(ic: &str, text: &str, pal: &Palette) -> gpui::Div {
    div()
        .h(px(24.))
        .px(px(9.))
        .flex()
        .items_center()
        .gap(px(5.))
        .rounded_full()
        .bg(pal.bad)
        .text_size(px(12.))
        .font_weight(FontWeight::SEMIBOLD)
        .text_color(pal.on_person)
        .child(icon(ic, 14., pal.on_person))
        .child(SharedString::from(text.to_string()))
}

/// Minutes east of UTC for chat times. Without a time zone crate this uses the platform's value once at start.
pub fn local_offset_min() -> i32 {
    crate::platform::local_utc_offset_min()
}
