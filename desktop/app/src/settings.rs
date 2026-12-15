//! The settings screen.

use crate::{
    root::{RootView, Screen},
    tokens::Palette,
    widgets::*,
};
use callout_core::*;
use gpui::{AnyElement, Context, FontWeight, SharedString, Window, div, prelude::*, px, relative};

#[derive(Default)]
pub struct Sliders {
    pub person_volume: TrackBounds,
    pub threshold: TrackBounds,
    pub sound_volume: TrackBounds,
    pub opacity: TrackBounds,
    /// Which device list is open: "in" or "out".
    pub picker: Option<&'static str>,
}

const GATE_LO: f32 = -70.0;
const GATE_HI: f32 = -10.0;

fn section(title: &str, pal: &Palette) -> gpui::Div {
    div().flex().flex_col().gap(px(12.)).child(
        div()
            .font_family(DISPLAY)
            .font_weight(FontWeight::EXTRA_BOLD)
            .text_size(px(crate::theme::SECTION_SIZE))
            .line_height(relative(1.1))
            .pb(px(2.))
            .border_b_1()
            .border_color(pal.border)
            .child(SharedString::from(title.to_string())),
    )
}

fn row(text: &str, hint: Option<&str>, control: impl IntoElement, pal: &Palette, narrow: bool) -> gpui::Div {
    let left = div()
        .flex()
        .flex_col()
        .min_w_0()
        .child(div().child(SharedString::from(text.to_string())))
        .when_some(hint, |d, h| d.child(div().text_size(px(12.)).text_color(pal.muted).child(SharedString::from(h.to_string()))));
    if narrow {
        div().flex().flex_col().gap(px(8.)).child(left).child(control)
    } else {
        div().flex().items_center().justify_between().gap(px(16.)).child(left).child(div().flex_none().child(control))
    }
}

impl RootView {
    pub fn settings_screen(&mut self, st: &State, pal: &Palette, _window: &mut Window, cx: &mut Context<Self>) -> AnyElement {
        let narrow = self.width < 560.0;
        let s = st.settings.clone();
        let this = cx.entity();
        let mut col = div().w_full().max_w(px(crate::theme::SETTINGS_W)).flex().flex_col().gap(px(28.)).px(px(if narrow { 16. } else { 24. })).pb(px(40.));

        // Server
        let no_server = s.server.trim().is_empty();
        col = col.child(
            section("Server", pal)
                .child(self.server.clone())
                .child(
                    div()
                        .text_size(px(12.))
                        .text_color(if no_server { pal.warn } else { pal.muted })
                        .child(if no_server {
                            "Add the address of your Callout server, for example https://callout.example.com. Invite links set it for you."
                        } else {
                            "Spaces live on this server. Invite links from other servers ask before joining."
                        }),
                ),
        );

        // Audio
        let dev_list = |kind: &'static str, devices: &[Device], current: &Option<String>, cx: &mut Context<Self>| -> AnyElement {
            let name = current
                .as_ref()
                .and_then(|id| devices.iter().find(|d| &d.id == id))
                .map(|d| d.name.clone())
                .unwrap_or_else(|| "System default".into());
            let open = self.sliders.picker == Some(kind);
            let mut col = div().flex().flex_col().gap(px(4.)).w_full();
            col = col.child(
                div()
                    .id(kind)
                    .h(px(40.))
                    .px(px(12.))
                    .flex()
                    .items_center()
                    .justify_between()
                    .rounded(px(pal.r_control))
                    .bg(pal.raised)
                    .border_1()
                    .border_color(pal.border)
                    .cursor_pointer()
                    .child(div().truncate().child(SharedString::from(name)))
                    .child(icon("chevron", 16., pal.muted))
                    .on_click(cx.listener(move |this, _, _, cx| {
                        this.sliders.picker = if this.sliders.picker == Some(kind) { None } else { Some(kind) };
                        cx.notify();
                    })),
            );
            if open {
                let mut opts = vec![(None, "System default".to_string())];
                opts.extend(devices.iter().map(|d| (Some(d.id.clone()), d.name.clone())));
                let mut list = div().flex().flex_col().p(px(4.)).rounded(px(pal.r_control)).bg(pal.surface).border_1().border_color(pal.border);
                for (i, (id, n)) in opts.into_iter().enumerate() {
                    let sel = &id == current;
                    list = list.child(
                        div()
                            .id((kind, i + 10))
                            .h(px(34.))
                            .px(px(10.))
                            .flex()
                            .items_center()
                            .justify_between()
                            .rounded(px(6.))
                            .cursor_pointer()
                            .hover(|s| s.bg(pal.raised))
                            .child(div().truncate().child(SharedString::from(n)))
                            .when(sel, |d| d.child(icon("check", 14., pal.ok)))
                            .on_click(cx.listener(move |this, _, _, cx| {
                                let id = id.clone();
                                this.update_settings(cx, |s| if kind == "in" { s.input = id } else { s.output = id });
                                this.sliders.picker = None;
                                cx.notify();
                            })),
                    );
                }
                col = col.child(list);
            }
            col.into_any_element()
        };
        let mic_level = ((st.mic_db - GATE_LO) / (GATE_HI - GATE_LO)).clamp(0.0, 1.0);
        let thr = ((s.threshold - GATE_LO) / (GATE_HI - GATE_LO)).clamp(0.0, 1.0);
        let me2 = this.clone();
        let me3 = this.clone();
        let me4 = this.clone();
        let mut audio = section("Audio", pal)
            .child(div().flex().flex_col().gap(px(6.)).child(label("Microphone", pal)).child(dev_list("in", &st.inputs, &s.input, cx)))
            .child(div().flex().flex_col().gap(px(6.)).child(label("Speakers", pal)).child(dev_list("out", &st.outputs, &s.output, cx)))
            .child(row(
                "Transmit",
                None,
                segmented("transmit", &[("Voice", TransmitMode::Voice), ("Push to talk", TransmitMode::Ptt), ("Open mic", TransmitMode::Open)], s.transmit, pal, move |v, _, cx| {
                    me2.update(cx, |t, cx| t.update_settings(cx, |s| s.transmit = v))
                }),
                pal,
                true,
            ));
        if s.transmit == TransmitMode::Voice {
            audio = audio.child(
                div()
                    .flex()
                    .flex_col()
                    .gap(px(2.))
                    .child(div().flex().justify_between().child(label("Gate threshold", pal)).child(div().text_size(px(12.)).text_color(pal.muted).child(format!("{:.0} dB", s.threshold))))
                    .child(meter(mic_level, Some(thr), pal))
                    .child(slider("gate", thr, &self.sliders.threshold, pal, pal.text, move |f, _, cx| {
                        let db = (GATE_LO + f * (GATE_HI - GATE_LO)).round();
                        me3.update(cx, |t, cx| t.update_settings(cx, |s| s.threshold = db))
                    })),
            );
        }
        audio = audio.child(row(
            "Noise suppression",
            Some("Auto turns it on in a loud room"),
            segmented("noise", &[("Auto", Suppression::Auto), ("Off", Suppression::Off), ("On", Suppression::Rnnoise)], s.suppression, pal, move |v, _, cx| {
                me4.update(cx, |t, cx| t.update_settings(cx, |s| s.suppression = v))
            }),
            pal,
            narrow,
        ));
        col = col.child(audio);

        // Hotkeys
        let mut keys = section("Global keys", pal);
        for (a, name) in [(Action::Talk, "Push to talk"), (Action::Mute, "Mute"), (Action::Deafen, "Deafen"), (Action::Overlay, "Show or hide overlay")] {
            let waiting = st.rebinding == Some(a);
            let bound = s.hotkeys.get(&a).cloned();
            let key_el: AnyElement = if waiting {
                div().text_color(pal.warn).child("Press a key, Esc cancels").into_any_element()
            } else {
                match &bound {
                    Some(k) => kbd(k, pal).h(px(26.)).px(px(10.)).text_size(px(13.)).text_color(pal.text).into_any_element(),
                    None => div().text_color(pal.muted).child("Not set").into_any_element(),
                }
            };
            keys = keys.child(
                div()
                    .flex()
                    .items_center()
                    .justify_between()
                    .gap(px(10.))
                    .child(div().w(px(if narrow { 110. } else { 190. })).child(name))
                    .child(div().flex_1().child(key_el))
                    .child(button(("rebind", a as usize), if waiting { "Waiting" } else { "Rebind" }, Kind::Neutral, pal).on_click(cx.listener(move |this, _, _, cx| {
                        this.hub.read(cx).send(Command::Rebind(a));
                    })))
                    .child(button(("clear", a as usize), "Clear", Kind::Ghost, pal).when(bound.is_none(), |d| d.opacity(0.4)).on_click(cx.listener(move |this, _, _, cx| {
                        this.update_settings(cx, |s| {
                            s.hotkeys.remove(&a);
                        })
                    }))),
            );
        }
        col = col.child(keys);

        // Overlay
        let corner_opts = [("Top left", Corner::TopLeft), ("Top right", Corner::TopRight), ("Bottom left", Corner::BottomLeft), ("Bottom right", Corner::BottomRight)];
        let (o1, o2, o3, o4) = (this.clone(), this.clone(), this.clone(), this.clone());
        let op = ((s.overlay_opacity - 0.2) / 0.8).clamp(0.0, 1.0);
        let overlay = section("Overlay", pal)
            .child(self.row_toggle("ov-on", "Show overlay in game", s.overlay, pal, cx, |s| s.overlay = !s.overlay))
            .child(row(
                "Corner",
                None,
                segmented("corner", &corner_opts, s.overlay_corner, pal, move |v, _, cx| o1.update(cx, |t, cx| t.update_settings(cx, |s| s.overlay_corner = v))),
                pal,
                true,
            ))
            .child(
                div()
                    .flex()
                    .flex_col()
                    .gap(px(2.))
                    .child(div().flex().justify_between().child(label("Opacity", pal)).child(div().text_size(px(12.)).text_color(pal.muted).child(format!("{:.0}%", s.overlay_opacity * 100.0))))
                    .child(slider("opacity", op, &self.sliders.opacity, pal, pal.text, move |f, _, cx| {
                        let v = ((0.2 + f * 0.8) * 20.0).round() / 20.0;
                        o2.update(cx, |t, cx| t.update_settings(cx, |s| s.overlay_opacity = v))
                    })),
            )
            .child(row(
                "Who is shown",
                None,
                segmented("who", &[("Talking only", false), ("Everyone", true)], s.overlay_everyone, pal, move |v, _, cx| o3.update(cx, |t, cx| t.update_settings(cx, |s| s.overlay_everyone = v))),
                pal,
                narrow,
            ))
            .child(self.row_toggle("ov-notices", "Notices (joins, chat, sounds)", s.overlay_notices, pal, cx, |s| s.overlay_notices = !s.overlay_notices))
            .child(
                div().flex().child(
                    button("preview", "Preview overlay", Kind::Neutral, pal).on_click(cx.listener(|this, _, _, cx| {
                        this.hub.update(cx, |h, cx| h.start_preview(cx));
                    })),
                ),
            );
        let _ = o4;
        col = col.child(overlay);

        // Sounds and app
        let sv = s.sound_volume.clamp(0.0, 1.0);
        let s1 = this.clone();
        let (t1, t2) = (this.clone(), this.clone());
        col = col.child(
            section("Sounds", pal)
                .child(self.row_toggle("cues", "Cues when someone joins or leaves", s.cues, pal, cx, |s| s.cues = !s.cues))
                .child(
                    div()
                        .flex()
                        .flex_col()
                        .gap(px(2.))
                        .child(div().flex().justify_between().child(label("Soundboard volume", pal)).child(div().text_size(px(12.)).text_color(pal.muted).child(format!("{:.0}%", sv * 100.0))))
                        .child(slider("sndvol", sv, &self.sliders.sound_volume, pal, pal.text, move |f, _, cx| {
                            let v = (f * 20.0).round() / 20.0;
                            s1.update(cx, |t, cx| t.update_settings(cx, |s| s.sound_volume = v))
                        })),
                ),
        );
        col = col.child(
            section("App", pal)
                .child(row(
                    "Theme",
                    None,
                    segmented("theme", &[("Dark", Theme::Dark), ("Light", Theme::Light)], s.theme, pal, move |v, _, cx| t1.update(cx, |t, cx| t.update_settings(cx, |s| s.theme = v))),
                    pal,
                    narrow,
                ))
                .child(self.row_toggle("rejoin", "Rejoin the last space on start", s.rejoin, pal, cx, |s| s.rejoin = !s.rejoin)),
        );
        let _ = t2;

        div()
            .size_full()
            .flex()
            .flex_col()
            .child(
                div()
                    .flex_none()
                    .h(px(64.))
                    .px(px(16.))
                    .flex()
                    .items_center()
                    .gap(px(10.))
                    .child(icon_button("back", "back", pal, false).on_click(cx.listener(|this, _, _, cx| {
                        this.screen = Screen::Main;
                        this.sliders.picker = None;
                        cx.notify();
                    })))
                    .child(div().font_family(DISPLAY).font_weight(FontWeight::EXTRA_BOLD).text_size(px(32.)).child("Settings")),
            )
            .child(
                div()
                    .id("settings-scroll")
                    .flex_1()
                    .min_h_0()
                    .overflow_y_scroll()
                    .track_scroll(&self.settings_scroll)
                    .flex()
                    .justify_center()
                    .child(col),
            )
            .into_any_element()
    }
}
