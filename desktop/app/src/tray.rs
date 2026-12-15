//! System tray: state of mute and deafen, Mute, Deafen, Show, Leave, Quit. It never polls: the menu handler
//! pushes events into a channel that wakes a GPUI task.

use crate::{hub::Hub, icon, platform, root::RootView};
use callout_core::{Command, Phase};
use futures::{StreamExt, channel::mpsc};
use gpui::{App, AppContext as _, Entity, WindowHandle};
use tray_icon::{
    Icon, TrayIcon, TrayIconBuilder, TrayIconEvent,
    menu::{CheckMenuItem, Menu, MenuEvent, MenuId, MenuItem, PredefinedMenuItem},
};

pub struct Tray {
    icon: TrayIcon,
    status: MenuItem,
    mute: CheckMenuItem,
    deafen: CheckMenuItem,
    leave: MenuItem,
    ids: Ids,
    shown: (bool, bool, bool),
}

struct Ids {
    mute: MenuId,
    deafen: MenuId,
    show: MenuId,
    leave: MenuId,
    quit: MenuId,
}

enum Event {
    Menu(MenuId),
    Click,
}

fn make_icon(alert: bool) -> Option<Icon> {
    Icon::from_rgba(icon::rgba(64, alert), 64, 64).ok()
}

pub fn show_main(main: WindowHandle<RootView>, cx: &mut App) {
    main.update(cx, |_, window, cx| {
        platform::set_window_hidden(window, false);
        window.activate_window();
        cx.activate(true);
    })
    .ok();
}

pub fn start(hub: &Entity<Hub>, main: WindowHandle<RootView>, cx: &mut App) -> Option<Entity<Tray>> {
    let menu = Menu::new();
    let status = MenuItem::new("Not in a space", false, None);
    let mute = CheckMenuItem::new("Mute", false, false, None);
    let deafen = CheckMenuItem::new("Deafen", false, false, None);
    let show = MenuItem::new("Show Callout", true, None);
    let leave = MenuItem::new("Leave space", false, None);
    let quit = MenuItem::new("Quit", true, None);
    menu.append_items(&[&status, &PredefinedMenuItem::separator(), &mute, &deafen, &PredefinedMenuItem::separator(), &show, &leave, &quit]).ok()?;
    let icon = TrayIconBuilder::new()
        .with_menu(Box::new(menu))
        .with_menu_on_left_click(false)
        .with_tooltip("Callout")
        .with_icon(make_icon(false)?)
        .build()
        .map_err(|e| eprintln!("tray icon failed: {e}"))
        .ok()?;
    let ids = Ids { mute: mute.id().clone(), deafen: deafen.id().clone(), show: show.id().clone(), leave: leave.id().clone(), quit: quit.id().clone() };

    let (tx, mut rx) = mpsc::unbounded::<Event>();
    let tx2 = tx.clone();
    MenuEvent::set_event_handler(Some(move |e: MenuEvent| {
        tx.unbounded_send(Event::Menu(e.id)).ok();
    }));
    TrayIconEvent::set_event_handler(Some(move |e: TrayIconEvent| {
        if let TrayIconEvent::Click { button: tray_icon::MouseButton::Left, button_state: tray_icon::MouseButtonState::Up, .. } = e {
            tx2.unbounded_send(Event::Click).ok();
        }
    }));

    let tray = cx.new(|_| Tray { icon, status, mute, deafen, leave, ids, shown: (false, false, false) });
    let t2 = tray.clone();
    let h2 = hub.clone();
    cx.observe(hub, move |hub, cx| {
        let (muted, deaf, in_room, space) = {
            let h = hub.read(cx);
            (h.state.muted, h.state.deafened, h.state.phase == Phase::Room, h.state.space.clone())
        };
        t2.update(cx, |t, _| t.sync(muted, deaf, in_room, &space));
    })
    .detach();
    let _ = h2;

    let hub = hub.clone();
    let tray2 = tray.clone();
    cx.spawn(async move |cx| {
        while let Some(ev) = rx.next().await {
            cx.update(|cx| match ev {
                Event::Click => show_main(main, cx),
                Event::Menu(id) => {
                    let ids = &tray2.read(cx).ids;
                    if id == ids.mute {
                        hub.read(cx).send(Command::ToggleMute);
                    } else if id == ids.deafen {
                        hub.read(cx).send(Command::ToggleDeafen);
                    } else if id == ids.show {
                        show_main(main, cx);
                    } else if id == ids.leave {
                        hub.read(cx).send(Command::Leave);
                    } else if id == ids.quit {
                        cx.quit();
                    }
                }
            });
        }
    })
    .detach();
    Some(tray)
}

impl Tray {
    fn sync(&mut self, muted: bool, deaf: bool, in_room: bool, space: &str) {
        if self.shown == (muted, deaf, in_room) {
            return;
        }
        self.shown = (muted, deaf, in_room);
        self.mute.set_enabled(in_room);
        self.deafen.set_enabled(in_room);
        self.leave.set_enabled(in_room);
        self.mute.set_checked(muted);
        self.deafen.set_checked(deaf);
        let state = if !in_room {
            "Not in a space".to_string()
        } else if deaf {
            format!("{space}: deafened")
        } else if muted {
            format!("{space}: muted")
        } else {
            format!("{space}: live")
        };
        self.status.set_text(&state);
        let _ = self.icon.set_tooltip(Some(format!("Callout, {state}")));
        if let Some(i) = make_icon(in_room && (muted || deaf)) {
            let _ = self.icon.set_icon(Some(i));
        }
    }
}
