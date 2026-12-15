//! Global hotkeys that keep working while a game has focus and never swallow the key.
//!
//! Windows uses low-level keyboard and mouse hooks (not RegisterHotKey, which would eat the key), macOS a
//! listen-only CGEventTap. Both only push a small `Copy` record into a bounded queue; a separate thread turns it into
//! key names and runs the hub, so nothing slow ever happens inside an OS hook.

mod hub;
mod keys;
#[cfg(target_os = "macos")]
mod macos;
#[cfg(not(any(target_os = "macos", windows)))]
mod stub;
#[cfg(windows)]
mod windows;

pub use hub::{HOLD_LIMIT, Hub, HotkeyEvent, REBIND_TIMEOUT};
pub use keys::{mac_name, mouse_name, vk_name};

use crate::Action;
use std::{
    collections::BTreeMap,
    sync::mpsc::{self, RecvTimeoutError, SyncSender},
    thread,
    time::{Duration, Instant},
};
use tokio::sync::mpsc::UnboundedSender;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum RawKind {
    /// Windows virtual-key code.
    Vk,
    /// macOS virtual key code.
    Mac,
    /// Mouse button, 0 = left ... 4 = forward.
    Mouse,
}

/// One event from an OS hook. Plain data, so it can be built inside the hook without allocating.
#[derive(Clone, Copy, Debug)]
pub struct RawKey {
    pub kind: RawKind,
    pub code: u32,
    /// LLKHF_EXTENDED on Windows.
    pub extended: bool,
    pub down: bool,
}

impl RawKey {
    pub fn name(&self) -> Option<String> {
        match self.kind {
            RawKind::Vk => Some(vk_name(self.code, self.extended)),
            RawKind::Mac => Some(mac_name(self.code)),
            RawKind::Mouse => mouse_name(self.code).map(str::to_owned),
        }
    }
}

enum Msg {
    Key(RawKey),
    Bindings(BTreeMap<Action, String>),
    Rebind(Action),
    CancelRebind,
    Notice(String),
}

/// What the platform hooks use to report. Cloneable and never blocks.
#[derive(Clone)]
pub struct HookSink {
    tx: SyncSender<Msg>,
}

impl HookSink {
    /// Drops the event when the queue is full: a hook must never wait.
    pub fn key(&self, key: RawKey) {
        let _ = self.tx.try_send(Msg::Key(key));
    }

    pub fn notice(&self, text: String) {
        let _ = self.tx.try_send(Msg::Notice(text));
    }
}

pub struct Hotkeys {
    tx: SyncSender<Msg>,
}

impl Hotkeys {
    /// Starts the hook thread and the hub thread. Events go to `out`.
    pub fn start(bindings: BTreeMap<Action, String>, out: UnboundedSender<HotkeyEvent>) -> Self {
        let (tx, rx) = mpsc::sync_channel::<Msg>(1024);
        let sink = HookSink { tx: tx.clone() };
        let _ = thread::Builder::new().name("callout-hotkey-hub".into()).spawn(move || {
            let mut hub = Hub::new(bindings);
            loop {
                let events = match rx.recv_timeout(Duration::from_millis(250)) {
                    Ok(Msg::Key(raw)) => match raw.name() {
                        Some(name) => hub.input(&name, raw.down, Instant::now()),
                        None => vec![],
                    },
                    Ok(Msg::Bindings(b)) => {
                        hub.set_bindings(b);
                        vec![]
                    }
                    Ok(Msg::Rebind(a)) => hub.start_rebind(a, Instant::now()),
                    Ok(Msg::CancelRebind) => hub.cancel_rebind(),
                    Ok(Msg::Notice(text)) => vec![HotkeyEvent::Notice(text)],
                    Err(RecvTimeoutError::Timeout) => hub.tick(Instant::now()),
                    Err(RecvTimeoutError::Disconnected) => return,
                };
                for e in events {
                    if out.send(e).is_err() {
                        return;
                    }
                }
            }
        });
        spawn_hooks(sink);
        Self { tx }
    }

    pub fn set_bindings(&self, bindings: BTreeMap<Action, String>) {
        let _ = self.tx.try_send(Msg::Bindings(bindings));
    }

    pub fn rebind(&self, action: Action) {
        let _ = self.tx.try_send(Msg::Rebind(action));
    }

    pub fn cancel_rebind(&self) {
        let _ = self.tx.try_send(Msg::CancelRebind);
    }
}

#[cfg(windows)]
fn spawn_hooks(sink: HookSink) {
    windows::spawn(sink);
}

#[cfg(target_os = "macos")]
fn spawn_hooks(sink: HookSink) {
    macos::spawn(sink);
}

#[cfg(not(any(target_os = "macos", windows)))]
fn spawn_hooks(sink: HookSink) {
    stub::spawn(sink);
}
