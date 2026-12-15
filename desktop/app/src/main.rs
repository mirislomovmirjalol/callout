#![cfg_attr(all(not(debug_assertions), target_os = "windows"), windows_subsystem = "windows")]

mod art;
mod assets;
mod deeplink;
mod engine;
mod fx;
mod icon;
mod hub;
mod input;
mod logic;
mod motion;
mod overlay;
mod platform;
mod qr;
mod root;
mod sheet;
mod settings;
mod store;
mod theme;
mod tokens;
mod tray;
mod widgets;

use callout_core::{Phase, Theme};
use gpui::{
    App, Bounds, Entity, KeyBinding, Menu, MenuItem, QuitMode, TitlebarOptions, WindowBounds, WindowHandle, WindowOptions, actions,
    point, prelude::*, px, size,
};
use gpui_platform::application;
use std::time::Duration;

actions!(callout, [Quit]);

#[derive(Default, Clone)]
pub struct Args {
    pub demo: bool,
    pub t0: u64,
    pub shot: Option<String>,
    pub shot_overlay: Option<String>,
    /// Records a frame sequence with live springs: `travel` or `tray`.
    pub strip: Option<String>,
    pub screen: String,
    pub dark: bool,
    pub size: Option<(f32, f32)>,
    pub overlay_only: bool,
    pub no_overlay: bool,
    pub chat: bool,
    pub menu: Option<String>,
    pub deep_link: Option<String>,
    pub corner: Option<callout_core::Corner>,
    pub write_icon: Option<(String, u32)>,
    pub write_icon_svg: Option<String>,
}

fn parse_args() -> Args {
    let mut a = Args { dark: true, screen: "auto".into(), ..Default::default() };
    let mut it = std::env::args().skip(1);
    while let Some(arg) = it.next() {
        match arg.as_str() {
            "--demo" => a.demo = true,
            "--t0" => a.t0 = it.next().and_then(|v| v.parse().ok()).unwrap_or(0),
            "--shot" => a.shot = it.next(),
            "--shot-overlay" => a.shot_overlay = it.next(),
            "--strip" => {
                a.strip = it.next();
                a.shot = Some("strip".into());
            }
            "--screen" => a.screen = it.next().unwrap_or_default(),
            "--theme" => a.dark = it.next().as_deref() != Some("light"),
            "--size" => {
                a.size = it.next().and_then(|s| {
                    let (w, h) = s.split_once('x')?;
                    Some((w.parse().ok()?, h.parse().ok()?))
                })
            }
            "--corner" => {
                a.corner = match it.next().as_deref() {
                    Some("top-right") => Some(callout_core::Corner::TopRight),
                    Some("bottom-left") => Some(callout_core::Corner::BottomLeft),
                    Some("bottom-right") => Some(callout_core::Corner::BottomRight),
                    _ => Some(callout_core::Corner::TopLeft),
                }
            }
            "--write-icon" => {
                let p = it.next().unwrap_or_default();
                let n = it.next().and_then(|v| v.parse().ok()).unwrap_or(256);
                a.write_icon = Some((p, n));
            }
            "--write-icon-svg" => a.write_icon_svg = it.next(),
            "--overlay-only" => a.overlay_only = true,
            "--no-overlay" => a.no_overlay = true,
            "--chat" => a.chat = true,
            "--menu" => a.menu = it.next(),
            s if s.starts_with("callout://") => a.deep_link = Some(s.to_string()),
            _ => {}
        }
    }
    a
}

fn main() {
    let args = parse_args();
    if let Some((path, n)) = &args.write_icon {
        icon::write_png(path, *n).expect("write icon");
        return;
    }
    if let Some(path) = &args.write_icon_svg {
        std::fs::write(path, icon::svg()).expect("write svg");
        return;
    }
    let (tx, rx) = futures::channel::mpsc::unbounded::<deeplink::Incoming>();
    if !args.demo && args.shot.is_none() && args.shot_overlay.is_none() {
        deeplink::register_scheme();
        let first = args.deep_link.clone().map(deeplink::Incoming::Link).unwrap_or(deeplink::Incoming::Show);
        let tx2 = tx.clone();
        match deeplink::claim(first, move |i| {
            tx2.unbounded_send(i).ok();
        }) {
            deeplink::Role::Second => return,
            deeplink::Role::First => {}
        }
        if let Some(l) = args.deep_link.clone() {
            tx.unbounded_send(deeplink::Incoming::Link(l)).ok();
        }
    }
    if (args.shot.is_some() && args.strip.is_none()) || args.shot_overlay.is_some() {
        motion::force_still();
    }
    let app = application().with_assets(assets::Assets).with_quit_mode(QuitMode::Explicit);
    let (tx3, tx4) = (tx.clone(), tx.clone());
    app.on_open_urls(move |urls| {
        for u in urls {
            tx3.unbounded_send(deeplink::Incoming::Link(u)).ok();
        }
    });
    app.on_reopen(move |_cx| {
        tx4.unbounded_send(deeplink::Incoming::Show).ok();
    });
    app.run(move |cx: &mut App| run(args, rx, cx));
}

fn run(args: Args, incoming: futures::channel::mpsc::UnboundedReceiver<deeplink::Incoming>, cx: &mut App) {
    if let Err(e) = cx.text_system().add_fonts(assets::fonts()) {
        eprintln!("could not load fonts: {e:#}");
    }
    input::bind_keys(cx);
    cx.bind_keys([KeyBinding::new(if cfg!(target_os = "macos") { "cmd-q" } else { "alt-f4" }, Quit, None)]);
    cx.on_action(|_: &Quit, cx| cx.quit());
    cx.set_menus(vec![Menu { name: "Callout".into(), items: vec![MenuItem::action("Quit Callout", Quit)], disabled: false }]);

    let (api, startup_error) = if args.demo {
        (engine::EngineApi::demo(args.t0), None)
    } else {
        match engine::start_real() {
            Ok(api) => (api, None),
            Err(e) => (engine::EngineApi::dead(), Some(format!("{e:#}"))),
        }
    };
    let hub = hub::Hub::new(api.clone(), cx);
    let live = !args.demo && args.shot.is_none() && args.shot_overlay.is_none();
    hub.update(cx, |h, _| {
        h.startup_error = startup_error;
        if live {
            h.updates = Some(callout_core::update::Updates::start());
        }
    });

    // Palette follows the theme in settings.
    let dark = if args.shot.is_some() || args.shot_overlay.is_some() || args.demo { args.dark } else { hub.read(cx).state.settings.theme == Theme::Dark };
    cx.set_global(tokens::Palette::load(dark));
    if args.demo && args.shot.is_none() {
        // Demo: make the theme in settings follow the flag once.
    }
    {
        let hub2 = hub.clone();
        cx.observe(&hub, move |_, cx| {
            let want_dark = hub2.read(cx).state.settings.theme == Theme::Dark;
            if cx.global::<tokens::Palette>().dark != want_dark {
                cx.set_global(tokens::Palette::load(want_dark));
                cx.refresh_windows();
            }
        })
        .detach();
    }
    if let (true, Some(c)) = (args.demo, args.corner) {
        hub.update(cx, |h, _| {
            let mut s = h.state.settings.clone();
            s.overlay_corner = c;
            h.api.send(callout_core::Command::Settings(Box::new(s)));
        });
    }
    if args.demo && !args.dark {
        // Demo starts in the theme asked for on the command line.
        let hub2 = hub.clone();
        hub.update(cx, |h, _| {
            let mut s = h.state.settings.clone();
            s.theme = Theme::Light;
            h.api.send(callout_core::Command::Settings(Box::new(s)));
        });
        let _ = hub2;
    }

    // Tick the demo engine.
    if args.demo {
        let api2 = api.clone();
        cx.spawn(async move |cx| {
            loop {
                cx.background_executor().timer(Duration::from_millis(100)).await;
                api2.tick();
            }
        })
        .detach();
    }

    open_main(&args, &hub, incoming, cx);
    if !args.no_overlay || args.shot_overlay.is_some() {
        let shot = args.shot_overlay.clone();
        overlay::OverlayController::open(&hub, cx, move |ctl, cx| {
            if let Some(path) = shot {
                shot_overlay(ctl.clone(), path, cx);
            }
        });
    }
}

fn open_main(args: &Args, hub: &Entity<hub::Hub>, incoming: futures::channel::mpsc::UnboundedReceiver<deeplink::Incoming>, cx: &mut App) {
    let hub_for_links = hub.clone();
    let saved = if args.shot.is_some() { None } else { store::load() };
    let bounds = match (args.size, saved) {
        (Some((w, h)), _) => Bounds::new(point(px(80.), px(80.)), size(px(w), px(h))),
        (None, Some(g)) => Bounds::new(point(px(g.x), px(g.y)), size(px(g.w), px(g.h))),
        _ => Bounds::centered(None, size(px(1100.), px(720.)), cx),
    };
    let hub2 = hub.clone();
    let args2 = args.clone();
    let opening = cx.open_window(
            WindowOptions {
                window_bounds: Some(WindowBounds::Windowed(bounds)),
                titlebar: Some(TitlebarOptions { title: Some("Callout".into()), appears_transparent: false, traffic_light_position: None }),
                window_min_size: Some(size(px(logic::MIN_WINDOW.0), px(logic::MIN_WINDOW.1))),
                focus: !args.overlay_only,
                show: !args.overlay_only,
                app_id: Some("callout".into()),
                ..Default::default()
            },
            move |window, cx| {
                let hub = hub2.clone();
                let view = cx.new(|cx| root::RootView::new(hub, window, cx));
                let f = view.read(cx).focus.clone();
                window.focus(&f, cx);
                view
            },
    );
    let args3 = args.clone();
    cx.spawn(async move |cx| {
        let handle = match opening.await {
            Ok(h) => h,
            Err(e) => {
                eprintln!("could not open the window: {e:#}");
                cx.update(|cx| cx.quit());
                return;
            }
        };
        cx.update(|cx| setup_main(handle, &args2, &hub_for_links, incoming, cx));
        if let Some(scenario) = args3.strip.clone() {
            cx.update(|cx| strip_main(handle, scenario, cx));
        } else if let Some(path) = args3.shot.clone() {
            cx.update(|cx| shot_main(handle, path, cx));
        }
    })
    .detach();
}

fn handle_incoming(i: deeplink::Incoming, hub: &Entity<hub::Hub>, main: WindowHandle<root::RootView>, cx: &mut App) {
    tray::show_main(main, cx);
    let deeplink::Incoming::Link(url) = i else { return };
    let Some(link) = logic::parse_deep_link(&url) else { return };
    let saved = hub.read(cx).state.settings.server.clone();
    if logic::deep_link_needs_confirmation(&link, &saved) {
        // A link from a web page naming another server: ask first.
        hub.update(cx, |h, cx| {
            h.pending_link = Some(link);
            cx.notify();
        });
    } else {
        hub.read(cx).send(callout_core::Command::Join { target: link.raw, password: String::new() });
    }
}

fn setup_main(
    handle: WindowHandle<root::RootView>,
    args2: &Args,
    hub: &Entity<hub::Hub>,
    mut incoming: futures::channel::mpsc::UnboundedReceiver<deeplink::Incoming>,
    cx: &mut App,
) {
    if args2.shot.is_none()
        && args2.shot_overlay.is_none()
        && let Some(t) = tray::start(hub, handle, cx)
    {
        // The tray lives as long as the app.
        std::mem::forget(t);
    }
    let hub2 = hub.clone();
    cx.spawn(async move |cx| {
        use futures::StreamExt;
        while let Some(i) = incoming.next().await {
            cx.update(|cx| handle_incoming(i, &hub2, handle, cx));
        }
    })
    .detach();
    handle
        .update(cx, |view, window, cx| {
            // Close: hide to the tray while in a call, otherwise quit. Remember size and position.
            let hub = view.hub.clone();
            window.on_window_should_close(cx, move |window, cx| {
                let b = window.bounds();
                store::save(store::WindowGeom { x: f32::from(b.origin.x), y: f32::from(b.origin.y), w: f32::from(b.size.width), h: f32::from(b.size.height) });
                if hub.read(cx).state.phase != Phase::Home {
                    platform::set_window_hidden(window, true);
                    false
                } else {
                    cx.quit();
                    true
                }
            });
            if args2.shot.is_some() {
                apply_shot_state(view, args2, window, cx);
            }
        })
        .ok();
}

fn apply_shot_state(view: &mut root::RootView, args: &Args, window: &mut gpui::Window, cx: &mut gpui::Context<root::RootView>) {
    use sheet::Step;
    let step = match args.screen.as_str() {
        "settings" => Some(Step::Settings),
        "mic" => Some(Step::Mic),
        "noise" => Some(Step::Noise),
        "overlay-settings" => Some(Step::Overlay),
        "invite" => Some(Step::Invite),
        "sounds" => Some(Step::Sounds),
        "newroom" => Some(Step::NewRoomName),
        "newroom-look" => Some(Step::NewRoomLook),
        "channels" => Some(Step::Channels),
        "join" => Some(Step::Join),
        "profile" => Some(Step::Profile),
        _ => None,
    };
    if args.screen == "room" {
        view.hub.read(cx).send(callout_core::Command::Join { target: "squad-x".into(), password: String::new() });
    }
    if let Some(step) = step {
        if matches!(step, Step::NewRoomLook) {
            view.room_name.update(cx, |i, cx| i.set_text("Friday five", cx));
            view.draft_look = (2, 2);
        }
        view.sheet_open(step, window, cx);
    }
    if args.screen == "person" {
        // the real placement: from where the circle was painted; the point is only the first-frame fallback
        view.sheet_open_pop(Step::Person("p1".into()), gpui::point(gpui::px(500.), gpui::px(500.)), window, cx);
    }
    if args.screen == "chat" || args.chat {
        view.chat_open = true;
        if logic::room_layout(view.width).chat == logic::ChatMode::Tray {
            view.sheet_open(Step::Chat, window, cx);
        }
    }
    cx.notify();
}

#[cfg(feature = "shots")]
fn shot_main(handle: WindowHandle<root::RootView>, path: String, cx: &mut App) {
    cx.spawn(async move |cx| {
        cx.background_executor().timer(Duration::from_millis(1800)).await;
        cx.update(|cx| {
            handle.update(cx, |_, window, _| window.refresh()).ok();
        });
        cx.background_executor().timer(Duration::from_millis(250)).await;
        cx.update(|cx| {
            cx.update_window(handle.into(), |_, window, cx| {
                    window.draw(cx).clear(cx);
                    match window.render_to_image() {
                            Ok(img) => {
                                img.save(&path).ok();
                                println!("shot {path}");
                            }
                            Err(e) => eprintln!("shot failed: {e:#}"),
                        }
                })
                .ok();
        });
        cx.background_executor().timer(Duration::from_millis(600)).await;
        cx.update(|cx| cx.quit());
    })
    .detach();
}

#[cfg(not(feature = "shots"))]
fn shot_main(_: WindowHandle<root::RootView>, _: String, _: &mut App) {
    eprintln!("--shot needs the `shots` feature");
}

#[cfg(feature = "shots")]
fn shot_overlay(ctl: Entity<overlay::OverlayController>, path: String, cx: &mut App) {
    let win = ctl.read(cx).window();
    cx.spawn(async move |cx| {
        cx.background_executor().timer(Duration::from_millis(1800)).await;
        cx.update(|cx| {
            win.update(cx, |_, window, _| window.refresh()).ok();
        });
        cx.background_executor().timer(Duration::from_millis(250)).await;
        cx.update(|cx| {
            cx.update_window(win.into(), |_, window, cx| {
                eprintln!("overlay viewport {:?} bounds {:?} facts {:?}", window.viewport_size(), window.bounds(), platform::overlay_facts(window));
                window.draw(cx).clear(cx);
                    match window.render_to_image() {
                        Ok(img) => {
                            img.save(&path).ok();
                            println!("shot {path}");
                        }
                        Err(e) => eprintln!("overlay shot failed: {e:#}"),
                    }
            })
            .ok();
        });
        cx.background_executor().timer(Duration::from_millis(600)).await;
        cx.update(|cx| cx.quit());
    })
    .detach();
}

#[cfg(not(feature = "shots"))]
fn shot_overlay(_: Entity<overlay::OverlayController>, _: String, _: &mut App) {}

/// Frames of a motion with the springs running for real: one capture about every 40 ms of wall time.
#[cfg(feature = "shots")]
fn strip_main(handle: WindowHandle<root::RootView>, scenario: String, cx: &mut App) {
    cx.spawn(async move |cx| {
        let dir = format!("/tmp/callout-shots/strip-{scenario}");
        std::fs::create_dir_all(&dir).ok();
        let t0 = std::time::Instant::now();
        let mut n = 0usize;
        let snap = |cx: &mut gpui::AsyncApp, n: &mut usize, label: &str| {
            let path = format!("{dir}/{:02}-{label}-{}ms.png", *n, t0.elapsed().as_millis());
            *n += 1;
            cx.update(|cx| {
                cx.update_window(handle.into(), |_, window, cx| {
                    window.draw(cx).clear(cx);
                    if let Ok(img) = window.render_to_image() {
                        img.save(&path).ok();
                    }
                })
                .ok();
            });
        };
        let wait = |cx: &mut gpui::AsyncApp, ms: u64| {
            let ex = cx.background_executor().clone();
            async move { ex.timer(Duration::from_millis(ms)).await }
        };
        wait(cx, 1500).await;
        snap(cx, &mut n, "before");
        match scenario.as_str() {
            "travel" => {
                cx.update(|cx| {
                    handle
                        .update(cx, |view, _, cx| {
                            let b = view.rects.borrow().get("room:squad-x").copied();
                            if let Some(b) = b {
                                view.travel_from = Some(("squad-x".into(), b, std::time::Instant::now()));
                            }
                            view.hub.read(cx).send(callout_core::Command::Join { target: "squad-x".into(), password: String::new() });
                        })
                        .ok();
                });
                for _ in 0..40 {
                    wait(cx, 20).await;
                    snap(cx, &mut n, "travel");
                }
            }
            _ => {
                cx.update(|cx| {
                    handle.update(cx, |view, w, cx| view.sheet_open(sheet::Step::Settings, w, cx)).ok();
                });
                for _ in 0..14 {
                    wait(cx, 15).await;
                    snap(cx, &mut n, "open");
                }
                wait(cx, 400).await;
                cx.update(|cx| {
                    handle.update(cx, |view, w, cx| view.sheet_go(sheet::Step::Mic, false, w, cx)).ok();
                });
                for _ in 0..14 {
                    wait(cx, 15).await;
                    snap(cx, &mut n, "step");
                }
            }
        }
        cx.update(|cx| cx.quit());
    })
    .detach();
}

#[cfg(not(feature = "shots"))]
fn strip_main(_: WindowHandle<root::RootView>, _: String, _: &mut App) {}
