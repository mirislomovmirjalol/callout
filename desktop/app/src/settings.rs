//! Settings as steps of the one tray: a list of tiles, each opening its own step with the back arrow.

use crate::{
    root::RootView,
    sheet::{Pane, Step},
    theme,
    tokens::Palette,
    widgets::*,
};
use callout_core::*;
use gpui::{AnyElement, Context, FontWeight, SharedString, div, prelude::*, px};

#[derive(Default)]
pub struct Sliders {
    pub person_volume: TrackBounds,
    pub threshold: TrackBounds,
    pub sound_volume: TrackBounds,
    pub opacity: TrackBounds,
}

const GATE_LO: f32 = -70.0;
const GATE_HI: f32 = -10.0;
const ROW: f32 = theme::TILE_H;
/// A choice with one line of explanation.
const TALL: f32 = 64.0;

fn stack(n: usize, h: f32) -> f32 {
    if n == 0 { 0.0 } else { n as f32 * h + (n as f32 - 1.0) * 8.0 }
}

fn lines(text: &str) -> f32 {
    (text.chars().count() as f32 * 7.0 / 372.0).ceil().max(1.0)
}

fn device_name(devices: &[Device], current: &Option<String>) -> String {
    current
        .as_ref()
        .and_then(|id| devices.iter().find(|d| &d.id == id))
        .map(|d| d.name.clone())
        .unwrap_or_else(|| "System default".into())
}

impl RootView {
    pub fn pane_settings(&mut self, step: &Step, st: &State, pal: &Palette, cx: &mut Context<Self>) -> Pane {
        let s = st.settings.clone();
        match step {
            Step::Settings => {
                let host = if s.server.trim().is_empty() { "Not set".to_string() } else { crate::logic::host_of(&s.server) };
                let talk = match s.transmit {
                    TransmitMode::Voice => "Voice",
                    TransmitMode::Ptt => "Push to talk",
                    TransmitMode::Open => "Open mic",
                };
                let noise = match s.suppression {
                    Suppression::Auto => "Auto",
                    Suppression::Off => "Off",
                    Suppression::Rnnoise => "On",
                };
                let rows: Vec<(&str, &str, String, Step)> = vec![
                    ("wifi", "Server", host, Step::Server),
                    ("mic", "Microphone", device_name(&st.inputs, &s.input), Step::Mic),
                    ("headphones", "Headphones", device_name(&st.outputs, &s.output), Step::Speakers),
                    ("sound", "Talk with", talk.to_string(), Step::Talk),
                    ("wave", "Noise", noise.to_string(), Step::Noise),
                    ("bell", "Notices", if s.cues { "On".into() } else { "Off".into() }, Step::Notices),
                    ("monitor", "Overlay", if s.overlay { "On".into() } else { "Off".into() }, Step::Overlay),
                    ("keyboard", "Shortcuts", String::new(), Step::Keys),
                    ("sun", "Appearance", if pal.dark { "Dark".into() } else { "Light".into() }, Step::Appearance),
                ];
                let n = rows.len();
                let mut col = div().flex().flex_col().gap(px(8.));
                for (i, (ic, name, value, go)) in rows.into_iter().enumerate() {
                    col = col.child(nav_row(("set", i), ic, name, &value, pal).on_click(cx.listener(move |this, _, w, cx| this.sheet_go(go.clone(), false, w, cx))));
                }
                Pane::new("Settings", stack(n, ROW), col)
            }
            Step::Server => {
                let no_server = s.server.trim().is_empty();
                let text = if no_server {
                    "Add the address of your Callout server, for example https://callout.example.com. Invite links set it for you."
                } else {
                    "Rooms live on this server. Invite links from other servers ask before joining."
                };
                let el = div().flex().flex_col().gap(px(8.)).child(self.server.clone()).child(note(text, pal));
                Pane::new("Server", 52.0 + 8.0 + 20.0 * lines(text), el)
            }
            Step::Mic => {
                let mic_level = ((st.mic_db - GATE_LO) / (GATE_HI - GATE_LO)).clamp(0.0, 1.0);
                let thr = ((s.threshold - GATE_LO) / (GATE_HI - GATE_LO)).clamp(0.0, 1.0);
                let db = if st.mic_db <= -100.0 { "quiet".to_string() } else { format!("{:.0} dB", st.mic_db) };
                let mut h = ROW;
                let mut col = div().flex().flex_col().gap(px(8.)).child(
                    div()
                        .h(px(ROW))
                        .px(px(16.))
                        .flex()
                        .items_center()
                        .gap(px(14.))
                        .rounded(px(theme::TILE_R))
                        .bg(pal.tile)
                        .child(icon("mic", 20., pal.text))
                        .child(meter(mic_level, if s.transmit == TransmitMode::Voice { Some(thr) } else { None }, pal))
                        .child(div().w(px(48.)).text_size(px(14.)).text_color(pal.text2).child(SharedString::from(db))),
                );
                if s.transmit == TransmitMode::Voice {
                    let this = cx.entity();
                    col = col.child(slider("gate", "Gate threshold", &format!("{:.0} dB", s.threshold), thr, &self.sliders.threshold, pal, move |f, _, cx| {
                        let db = (GATE_LO + f * (GATE_HI - GATE_LO)).round();
                        this.update(cx, |t, cx| t.update_settings(cx, |s| s.threshold = db))
                    }));
                    h += 8.0 + 44.0;
                }
                let (list, lh) = self.device_list("in", &st.inputs, &s.input, pal, cx);
                col = col.child(div().mt(px(8.)).child(caption("Device", pal))).child(list);
                h += 8.0 + 8.0 + 28.0 + lh;
                Pane::new("Microphone", h, col)
            }
            Step::Speakers => {
                let (list, lh) = self.device_list("out", &st.outputs, &s.output, pal, cx);
                Pane::new("Headphones", lh, list)
            }
            Step::Talk => {
                let opts = [
                    (TransmitMode::Voice, "Voice", "Sends when you speak"),
                    (TransmitMode::Ptt, "Push to talk", "Hold your talk key"),
                    (TransmitMode::Open, "Open mic", "Always sends"),
                ];
                let mut col = div().flex().flex_col().gap(px(8.));
                for (i, (m, name, line)) in opts.into_iter().enumerate() {
                    col = col.child(self.choice_row(("talk", i), name, line, s.transmit == m, pal, cx, move |s| s.transmit = m));
                }
                Pane::new("Talk with", stack(3, TALL), col)
            }
            Step::Noise => {
                let opts = [
                    (Suppression::Auto, "Auto", "Turns on in a loud room"),
                    (Suppression::Off, "Off", "Your mic as it is"),
                    (Suppression::Rnnoise, "On", "Always cleans up the sound"),
                ];
                let mut col = div().flex().flex_col().gap(px(8.));
                for (i, (m, name, line)) in opts.into_iter().enumerate() {
                    col = col.child(self.choice_row(("noise", i), name, line, s.suppression == m, pal, cx, move |s| s.suppression = m));
                }
                Pane::new("Noise", stack(3, TALL), col)
            }
            Step::Notices => {
                let sv = s.sound_volume.clamp(0.0, 1.0);
                let this = cx.entity();
                let col = div()
                    .flex()
                    .flex_col()
                    .gap(px(8.))
                    .child(self.switch_row("cues", "Cues when someone joins or leaves", s.cues, pal, cx, |s| s.cues = !s.cues))
                    .child(self.switch_row("ov-notices", "Notices in the overlay", s.overlay_notices, pal, cx, |s| s.overlay_notices = !s.overlay_notices))
                    .child(slider("sndvol", "Soundboard volume", &format!("{:.0}%", sv * 100.0), sv, &self.sliders.sound_volume, pal, move |f, _, cx| {
                        let v = (f * 20.0).round() / 20.0;
                        this.update(cx, |t, cx| t.update_settings(cx, |s| s.sound_volume = v))
                    }));
                Pane::new("Notices", ROW + 8.0 + ROW + 8.0 + 44.0, col)
            }
            Step::Overlay => {
                let corners = [("Top left", Corner::TopLeft), ("Top right", Corner::TopRight), ("Bottom left", Corner::BottomLeft), ("Bottom right", Corner::BottomRight)];
                let mut grid = div().flex().flex_wrap().gap(px(8.));
                for (i, (name, c)) in corners.into_iter().enumerate() {
                    grid = grid.child(self.pick_tile(("corner", i), name, s.overlay_corner == c, 182.0, pal, cx, move |s| s.overlay_corner = c));
                }
                let mut who = div().flex().gap(px(8.));
                for (i, (name, v)) in [("Talking only", false), ("Everyone", true)].into_iter().enumerate() {
                    who = who.child(self.pick_tile(("who", i), name, s.overlay_everyone == v, 182.0, pal, cx, move |s| s.overlay_everyone = v));
                }
                let op = ((s.overlay_opacity - 0.2) / 0.8).clamp(0.0, 1.0);
                let this = cx.entity();
                let col = div()
                    .flex()
                    .flex_col()
                    .gap(px(8.))
                    .child(self.switch_row("ov-on", "Show overlay in game", s.overlay, pal, cx, |s| s.overlay = !s.overlay))
                    .child(div().mt(px(8.)).child(caption("Corner", pal)))
                    .child(grid)
                    .child(slider("opacity", "Opacity", &format!("{:.0}%", s.overlay_opacity * 100.0), op, &self.sliders.opacity, pal, move |f, _, cx| {
                        let v = ((0.2 + f * 0.8) * 20.0).round() / 20.0;
                        this.update(cx, |t, cx| t.update_settings(cx, |s| s.overlay_opacity = v))
                    }))
                    .child(div().mt(px(8.)).child(caption("Who is shown", pal)))
                    .child(who)
                    .child(tile_button("preview", "Preview overlay", pal).mt(px(8.)).on_click(cx.listener(|this, _, _, cx| {
                        this.hub.update(cx, |h, cx| h.start_preview(cx));
                    })));
                let h = ROW + 8.0 + (8.0 + 28.0) + 112.0 + 8.0 + 44.0 + 8.0 + (8.0 + 28.0) + ROW + 8.0 + 8.0 + 48.0;
                Pane::new("Overlay", h, col)
            }
            Step::Keys => {
                let mut col = div().flex().flex_col().gap(px(8.));
                let actions = [(Action::Talk, "Push to talk"), (Action::Mute, "Mute"), (Action::Deafen, "Deafen"), (Action::Overlay, "Overlay")];
                for (a, name) in actions {
                    let waiting = st.rebinding == Some(a);
                    let bound = s.hotkeys.get(&a).cloned();
                    let chip: AnyElement = if waiting {
                        div().text_size(px(14.)).font_weight(FontWeight::NORMAL).text_color(pal.text2).child("Press a key").into_any_element()
                    } else if let Some(k) = &bound {
                        key(k, pal).into_any_element()
                    } else {
                        div().text_size(px(14.)).font_weight(FontWeight::NORMAL).text_color(pal.text2).child("Not set").into_any_element()
                    };
                    let has = bound.is_some();
                    col = col.child(
                        tile(("key", a as usize), pal)
                            .justify_between()
                            .child(div().child(name))
                            .child(
                                div()
                                    .flex()
                                    .items_center()
                                    .gap(px(10.))
                                    .child(chip)
                                    .when(has && !waiting, |d| {
                                        d.child(
                                            div()
                                                .id(("clear", a as usize))
                                                .size(px(24.))
                                                .rounded_full()
                                                .flex()
                                                .items_center()
                                                .justify_center()
                                                .hover({
                                                    let tp = pal.tile_p;
                                                    move |s| s.bg(tp)
                                                })
                                                .child(icon("close", 16., pal.text2))
                                                .on_click(cx.listener(move |this, _, _, cx| {
                                                    cx.stop_propagation();
                                                    this.update_settings(cx, |s| {
                                                        s.hotkeys.remove(&a);
                                                    })
                                                })),
                                        )
                                    }),
                            )
                            .on_click(cx.listener(move |this, _, _, cx| this.hub.read(cx).send(Command::Rebind(a)))),
                    );
                }
                let t = "Click a row, then press the key. Esc cancels.";
                let col = col.child(div().mt(px(8.)).child(note(t, pal)));
                Pane::new("Shortcuts", stack(4, ROW) + 8.0 + 8.0 + 20.0 * lines(t), col)
            }
            Step::Appearance => {
                let mut themes = div().flex().gap(px(8.));
                for (i, (name, th)) in [("Dark", Theme::Dark), ("Light", Theme::Light)].into_iter().enumerate() {
                    let on = s.theme == th;
                    let (bg, bar) = if th == Theme::Dark { (gpui::black(), gpui::hsla(0., 0., 0.15, 1.)) } else { (gpui::white(), gpui::hsla(0., 0., 0.93, 1.)) };
                    themes = themes.child(
                        div()
                            .id(("theme", i))
                            .relative()
                            .w(px(182.))
                            .h(px(116.))
                            .rounded(px(theme::TILE_R))
                            .bg(if on { pal.tile_p } else { pal.tile })
                            .when(on, |d| d.border_2().border_color(pal.text))
                            .flex()
                            .flex_col()
                            .items_center()
                            .justify_end()
                            .gap(px(10.))
                            .pb(px(14.))
                            .cursor_pointer()
                            .font_weight(FontWeight::MEDIUM)
                            .text_size(px(14.))
                            .child(
                                div()
                                    .relative()
                                    .w(px(64.))
                                    .h(px(44.))
                                    .rounded(px(12.))
                                    .bg(bg)
                                    .border_1()
                                    .border_color(pal.hair)
                                    .child(div().absolute().left(px(8.)).right(px(8.)).top(px(10.)).h(px(6.)).rounded(px(3.)).bg(bar))
                                    .child(div().absolute().left(px(8.)).right(px(22.)).top(px(22.)).h(px(6.)).rounded(px(3.)).bg(bar)),
                            )
                            .child(name)
                            .on_click(cx.listener(move |this, _, _, cx| this.update_settings(cx, |s| s.theme = th))),
                    );
                }
                let col = div()
                    .flex()
                    .flex_col()
                    .gap(px(8.))
                    .child(themes)
                    .child(self.switch_row("rejoin", "Rejoin the last room on start", s.rejoin, pal, cx, |s| s.rejoin = !s.rejoin));
                Pane::new("Appearance", 116.0 + 8.0 + ROW, col)
            }
            _ => Pane::new("", 10.0, div()),
        }
    }

    /// Device choices, one tile each with a tick on the current one.
    fn device_list(&mut self, kind: &'static str, devices: &[Device], current: &Option<String>, pal: &Palette, cx: &mut Context<Self>) -> (AnyElement, f32) {
        let mut opts = vec![(None, "System default".to_string())];
        opts.extend(devices.iter().map(|d| (Some(d.id.clone()), d.name.clone())));
        let n = opts.len();
        let mut col = div().flex().flex_col().gap(px(8.));
        for (i, (id, name)) in opts.into_iter().enumerate() {
            let sel = &id == current;
            col = col.child(
                tile((kind, i), pal)
                    .child(div().flex_1().truncate().child(SharedString::from(name)))
                    .child(icon("check", 18., if sel { pal.text } else { gpui::transparent_black() }))
                    .on_click(cx.listener(move |this, _, _, cx| {
                        let id = id.clone();
                        this.update_settings(cx, |s| if kind == "in" { s.input = id } else { s.output = id });
                    })),
            );
        }
        (col.into_any_element(), stack(n, ROW))
    }

    /// A choice with a title and one line of explanation.
    #[allow(clippy::too_many_arguments)]
    fn choice_row(
        &self,
        id: (&'static str, usize),
        name: &str,
        line: &str,
        on: bool,
        pal: &Palette,
        cx: &mut Context<Self>,
        f: impl Fn(&mut Settings) + 'static,
    ) -> AnyElement {
        tile(id, pal)
            .h(px(TALL))
            .child(
                div()
                    .flex_1()
                    .flex()
                    .flex_col()
                    .child(div().line_height(px(22.)).child(SharedString::from(name.to_string())))
                    .child(div().text_size(px(14.)).line_height(px(18.)).font_weight(FontWeight::NORMAL).text_color(pal.text2).child(SharedString::from(line.to_string()))),
            )
            .child(icon("check", 18., if on { pal.text } else { gpui::transparent_black() }))
            .on_click(cx.listener(move |this, _, _, cx| this.update_settings(cx, |s| f(s))))
            .into_any_element()
    }

    /// A half-width tile with a tick, used for a pick of one in a grid.
    #[allow(clippy::too_many_arguments)]
    fn pick_tile(
        &self,
        id: (&'static str, usize),
        name: &str,
        on: bool,
        w: f32,
        pal: &Palette,
        cx: &mut Context<Self>,
        f: impl Fn(&mut Settings) + 'static,
    ) -> AnyElement {
        tile(id, pal)
            .w(px(w))
            .flex_none()
            .child(div().flex_1().child(SharedString::from(name.to_string())))
            .child(icon("check", 18., if on { pal.text } else { gpui::transparent_black() }))
            .on_click(cx.listener(move |this, _, _, cx| this.update_settings(cx, |s| f(s))))
            .into_any_element()
    }

    pub fn step_is_settings(step: &Step) -> bool {
        matches!(
            step,
            Step::Settings | Step::Server | Step::Mic | Step::Speakers | Step::Talk | Step::Noise | Step::Notices | Step::Overlay | Step::Keys | Step::Appearance
        )
    }
}
