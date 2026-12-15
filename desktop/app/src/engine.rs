//! The seam between the UI and the voice engine: [`EngineApi`] is all the UI knows.
//! The real engine and the scripted `--demo` room both sit behind it.

use callout_core::*;
use std::{
    cell::RefCell,
    rc::Rc,
    sync::Arc,
    time::{SystemTime, UNIX_EPOCH},
};
use tokio::sync::watch;

pub trait Backend {
    fn send(&self, command: Command);
    fn watch(&self) -> watch::Receiver<Arc<State>>;
    /// Called every ~100 ms by the app; only the demo uses it.
    fn tick(&self) {}
}

#[derive(Clone)]
pub struct EngineApi(Rc<dyn Backend>);

impl EngineApi {
    pub fn send(&self, c: Command) {
        self.0.send(c)
    }
    pub fn watch(&self) -> watch::Receiver<Arc<State>> {
        self.0.watch()
    }
    pub fn tick(&self) {
        self.0.tick()
    }
    pub fn real(engine: Engine) -> Self {
        EngineApi(Rc::new(RealBackend(engine)))
    }
    /// Used when the real engine failed to start: shows Home with the error, does nothing else.
    pub fn dead() -> Self {
        EngineApi(Rc::new(Dead(watch::channel(Arc::new(State::default())).0)))
    }
    pub fn demo(t0_ms: u64) -> Self {
        EngineApi(Rc::new(Demo::new(t0_ms)))
    }
}

struct Dead(watch::Sender<Arc<State>>);

impl Backend for Dead {
    fn send(&self, _: Command) {}
    fn watch(&self) -> watch::Receiver<Arc<State>> {
        self.0.subscribe()
    }
}

struct RealBackend(Engine);

impl Backend for RealBackend {
    fn send(&self, command: Command) {
        self.0.send(command)
    }
    fn watch(&self) -> watch::Receiver<Arc<State>> {
        self.0.watch()
    }
}

/// Starts the real engine on its own threads; it saves settings when the last handle is dropped.
pub fn start_real() -> anyhow::Result<EngineApi> {
    let engine = Engine::start(EngineConfig::default())?;
    Ok(EngineApi::real(engine))
}

// ---- demo ----------------------------------------------------------------------------------

pub const SOUNDS: [&str; 8] = ["airhorn", "rimshot", "sad-trombone", "ding", "buzzer", "crickets", "fanfare", "boing"];

fn now_ms() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0)
}

struct DemoInner {
    state: State,
    /// Script clock in ms, advanced by `tick`.
    clock: u64,
    joined_at: u64,
    next_chat: u64,
    next_notice: u64,
    script_step: usize,
    rebind_until: Option<u64>,
    pending_join: Option<String>,
    seed: u32,
}

struct Demo {
    inner: RefCell<DemoInner>,
    tx: watch::Sender<Arc<State>>,
}

fn person(id: &str, name: &str, color: usize, delay: u32, route: Route) -> Person {
    Person {
        id: id.into(),
        name: name.into(),
        color,
        connected: true,
        delay_ms: Some(delay),
        route: Some(route),
        ..Default::default()
    }
}

fn devices(names: &[&str], prefix: &str) -> Vec<Device> {
    names.iter().enumerate().map(|(i, n)| Device { id: format!("{prefix}{i}"), name: (*n).into() }).collect()
}

impl Demo {
    fn new(t0: u64) -> Demo {
        let mut state = State {
            self_id: "me".into(),
            mic_db: -120.0,
            inputs: devices(&["MacBook Pro Microphone", "HyperX QuadCast", "AirPods Pro"], "in"),
            outputs: devices(&["MacBook Pro Speakers", "Logitech G Pro X", "AirPods Pro"], "out"),
            ..Default::default()
        };
        state.settings.nickname = "Jalol".into();
        state.settings.server = "https://callout.example.com".into();
        state.settings.recent = vec!["squad-x".into(), "mirage-night".into(), "locked-room".into()];
        state.settings.hotkeys.insert(Action::Mute, "F9".into());
        state.settings.hotkeys.insert(Action::Deafen, "F10".into());
        state.settings.hotkeys.insert(Action::Overlay, "Ctrl+Shift+O".into());
        let (tx, _) = watch::channel(Arc::new(state.clone()));
        let d = Demo {
            inner: RefCell::new(DemoInner {
                state,
                clock: t0,
                joined_at: 0,
                next_chat: 0,
                next_notice: 0,
                script_step: 0,
                rebind_until: None,
                pending_join: None,
                seed: 7,
            }),
            tx,
        };
        if t0 > 0 {
            // Fast-forwarded start for screenshots: already in the room.
            d.join("squad-x", 0);
            let mut i = d.inner.borrow_mut();
            i.joined_at = 0;
            drop(i);
            for _ in 0..(t0 / 100) {
                d.step(100);
            }
        }
        d
    }

    fn publish(&self, i: &DemoInner) {
        self.tx.send_replace(Arc::new(i.state.clone()));
    }

    fn join(&self, space: &str, now: u64) {
        let mut i = self.inner.borrow_mut();
        let s = &mut i.state;
        s.phase = Phase::Room;
        s.error = None;
        s.needs_password = false;
        s.space = space.into();
        s.invite = format!("{}/r/{}", s.settings.server.trim_end_matches('/'), space);
        s.online = true;
        s.locked = space == "locked-room";
        s.muted = false;
        s.deafened = false;
        s.channel = "lobby".into();
        let me = Person { id: "me".into(), name: s.settings.nickname.clone(), color: 3, connected: true, ..Default::default() };
        s.channels = vec![
            Channel {
                id: "lobby".into(),
                name: "Lobby".into(),
                people: vec![
                    me,
                    person("p1", "Kuba", 0, 24, Route::Direct),
                    person("p2", "Даша", 1, 31, Route::Lan),
                    person("p3", "Mikhail", 2, 58, Route::Direct),
                    person("p4", "Anya", 4, 112, Route::Relay),
                    person("p5", "Vova", 6, 41, Route::Direct),
                ],
            },
            Channel { id: "b".into(), name: "Team B".into(), people: vec![Person { id: "p6".into(), name: "Tigran".into(), color: 5, ..Default::default() }] },
        ];
        let t = now_ms();
        s.chat = vec![
            ChatMessage { id: 1, from: "p1".into(), name: "Kuba".into(), text: "mirage in 2 min".into(), at: t - 240_000 },
            ChatMessage { id: 2, from: "p2".into(), name: "Даша".into(), text: "ок, я готова".into(), at: t - 200_000 },
            ChatMessage { id: 3, from: "p3".into(), name: "Mikhail".into(), text: "config is here https://example.com/cfg/mirage.cfg, please use it".into(), at: t - 120_000 },
            ChatMessage { id: 4, from: "me".into(), name: s.settings.nickname.clone(), text: "on my way".into(), at: t - 60_000 },
        ];
        s.notices.clear();
        s.settings.last_space = Some(space.into());
        s.settings.recent.retain(|r| r != space);
        s.settings.recent.insert(0, space.into());
        s.settings.recent.truncate(8);
        i.joined_at = now;
        i.next_chat = now + 6000;
        i.next_notice = now + 4000;
        i.script_step = 0;
        self.publish(&i);
    }

    fn notice(i: &mut DemoInner, kind: NoticeKind, name: &str, color: Option<usize>, text: &str) {
        let id = i.state.notices.last().map(|n| n.id + 1).unwrap_or(1);
        i.state.notices.push(Notice { id, kind, name: name.into(), color, text: text.into() });
        let n = i.state.notices.len();
        if n > 20 {
            i.state.notices.drain(..n - 20);
        }
    }

    fn rnd(i: &mut DemoInner) -> f32 {
        i.seed = i.seed.wrapping_mul(1664525).wrapping_add(1013904223);
        (i.seed >> 8) as f32 / (1u32 << 24) as f32
    }

    /// Advances the scripted room by `dt` ms.
    fn step(&self, dt: u64) {
        let mut i = self.inner.borrow_mut();
        i.clock += dt;
        let now = i.clock;
        if i.rebind_until.is_some_and(|until| now >= until) {
            i.rebind_until = None;
            if let Some(a) = i.state.rebinding.take() {
                i.state.settings.hotkeys.insert(a, "Mouse 5".into());
            }
            self.publish(&i);
        }
        if i.state.phase == Phase::Joining {
            if let Some(space) = i.pending_join.clone().filter(|_| now >= i.joined_at + 700) {
                i.pending_join = None;
                drop(i);
                self.join(&space, now);
            }
            return;
        }
        if i.state.phase != Phase::Room {
            return;
        }
        let t = (now - i.joined_at) as f32 / 1000.0;
        // Speaking rotation: each person has a window in a 12 s cycle, two overlap now and then.
        let windows: [(&str, f32, f32); 5] = [("p1", 0.5, 3.2), ("p2", 3.0, 5.6), ("p3", 5.9, 8.4), ("p4", 8.2, 9.6), ("p5", 9.8, 11.6)];
        let cyc = t % 12.0;
        // CALLOUT_DEMO_QUIET: nobody talks, nothing is scripted (to measure an idle room).
        let quiet = std::env::var_os("CALLOUT_DEMO_QUIET").is_some();
        let mic_hot = !quiet && ((cyc > 1.0 && cyc < 2.0) || (cyc > 7.0 && cyc < 7.8));
        let (muted, deafened) = (i.state.muted, i.state.deafened);
        let noise = Self::rnd(&mut i);
        let wob = |k: f32| 0.5 + 0.5 * (t * 9.0 + k).sin();
        for (idx, p) in i.state.channels[0].people.iter_mut().enumerate() {
            if p.id == "me" {
                p.muted = muted;
                p.deafened = deafened;
                p.speaking = mic_hot && !muted && !deafened;
                p.level = if p.speaking { 0.25 + 0.5 * wob(1.0) } else { 0.0 };
                continue;
            }
            let on = !quiet && windows.iter().find(|w| w.0 == p.id).map(|w| cyc >= w.1 && cyc < w.2).unwrap_or(false);
            p.speaking = on;
            p.level = if on { (0.2 + 0.7 * wob(idx as f32 * 1.7) * (0.6 + 0.4 * noise)).min(1.0) } else { 0.0 };
            if p.id == "p4" {
                p.ptt = true;
            }
            if p.id == "p5" {
                p.muted = false;
            }
        }
        i.state.mic_db = if mic_hot && !muted { -42.0 + 26.0 * wob(0.5) } else { -75.0 + 8.0 * noise };
        i.state.transmitting = mic_hot && !muted && !deafened;
        // Scripted notices and chat.
        if !quiet && now >= i.next_notice {
            let step = i.script_step;
            i.script_step += 1;
            i.next_notice = now + 7000;
            match step % 5 {
                0 => {
                    Self::notice(&mut i, NoticeKind::Joined, "Sasha", Some(7), "joined");
                    i.state.channels[1].people.push(Person { id: "p7".into(), name: "Sasha".into(), color: 7, ..Default::default() });
                }
                1 => Self::notice(&mut i, NoticeKind::Sound, "Kuba", Some(0), "played airhorn"),
                2 => Self::notice(&mut i, NoticeKind::Connection, "", None, "Reconnecting to Anya"),
                3 => {
                    Self::notice(&mut i, NoticeKind::Left, "Sasha", Some(7), "left");
                    i.state.channels[1].people.retain(|p| p.id != "p7");
                }
                _ => Self::notice(&mut i, NoticeKind::Connection, "", None, "Direct route to Anya"),
            }
        }
        if !quiet && now >= i.next_chat {
            i.next_chat = now + 11_000;
            let k = i.state.chat.len() as u64;
            let (from, name, text, c) = match k % 3 {
                0 => ("p5", "Vova", "buy smokes pls", 6),
                1 => ("p2", "Даша", "rush B, I flash", 1),
                _ => ("p1", "Kuba", "gg wp https://example.com/clip/1", 0),
            };
            i.state.chat.push(ChatMessage { id: k + 1, from: from.into(), name: name.into(), text: text.into(), at: now_ms() });
            Self::notice(&mut i, NoticeKind::Chat, name, Some(c), text);
        }
        self.publish(&i);
    }
}

impl Backend for Demo {
    fn send(&self, command: Command) {
        let mut i = self.inner.borrow_mut();
        match command {
            Command::Join { target, password } => {
                let space = if target.trim().is_empty() {
                    "red-fox-42".to_string()
                } else {
                    target.trim().rsplit('/').next().unwrap_or("squad").to_string()
                };
                if space == "locked-room" && password != "123" {
                    i.state.phase = Phase::Home;
                    i.state.needs_password = true;
                    i.state.error = Some(if password.is_empty() { "This space needs a password".into() } else { "Wrong password".into() });
                    self.publish(&i);
                    return;
                }
                i.state.phase = Phase::Joining;
                i.state.error = None;
                i.pending_join = Some(space);
                i.joined_at = i.clock;
                self.publish(&i);
            }
            Command::Leave => {
                i.state.phase = Phase::Home;
                i.state.channels.clear();
                i.state.chat.clear();
                i.state.notices.clear();
                i.state.space.clear();
                i.state.online = false;
                self.publish(&i);
            }
            Command::Move(ch) => {
                i.state.channel = ch.clone();
                let mut me = None;
                for c in i.state.channels.iter_mut() {
                    if let Some(pos) = c.people.iter().position(|p| p.id == "me") {
                        me = Some(c.people.remove(pos));
                    }
                }
                if let (Some(me), Some(c)) = (me, i.state.channels.iter_mut().find(|c| c.id == ch)) {
                    c.people.insert(0, me);
                }
                self.publish(&i);
            }
            Command::CreateChannel(name) => {
                let id = name.to_lowercase().replace(' ', "-");
                i.state.channels.push(Channel { id, name, people: vec![] });
                self.publish(&i);
            }
            Command::Chat(text) => {
                let id = i.state.chat.len() as u64 + 100;
                let name = i.state.settings.nickname.clone();
                i.state.chat.push(ChatMessage { id, from: "me".into(), name, text, at: now_ms() });
                self.publish(&i);
            }
            Command::Sound(name) => {
                let who = i.state.settings.nickname.clone();
                Self::notice(&mut i, NoticeKind::Sound, &who, Some(3), &format!("played {name}"));
                self.publish(&i);
            }
            Command::ToggleMute => {
                i.state.muted = !i.state.muted;
                self.publish(&i);
            }
            Command::ToggleDeafen => {
                i.state.deafened = !i.state.deafened;
                if i.state.deafened {
                    i.state.muted = true;
                }
                self.publish(&i);
            }
            Command::Settings(s) => {
                i.state.settings = *s;
                self.publish(&i);
            }
            Command::Rebind(a) => {
                i.state.rebinding = Some(a);
                i.rebind_until = Some(i.clock + 1500);
                self.publish(&i);
            }
            Command::RefreshDevices => {}
        }
    }

    fn watch(&self) -> watch::Receiver<Arc<State>> {
        self.tx.subscribe()
    }

    fn tick(&self) {
        self.step(100);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn demo_joins_and_people_talk() {
        let d = Demo::new(0);
        d.send(Command::Join { target: String::new(), password: String::new() });
        for _ in 0..12 {
            d.step(100);
        }
        let s = d.tx.borrow().clone();
        assert_eq!(s.phase, Phase::Room);
        assert_eq!(s.space, "red-fox-42");
        let mut talked = std::collections::BTreeSet::new();
        for _ in 0..200 {
            d.step(100);
            for p in &d.tx.borrow().channels[0].people {
                if p.speaking {
                    talked.insert(p.id.clone());
                }
            }
        }
        assert!(talked.len() >= 4, "{talked:?}");
    }

    #[test]
    fn locked_room_asks_for_password() {
        let d = Demo::new(0);
        d.send(Command::Join { target: "locked-room".into(), password: String::new() });
        assert!(d.tx.borrow().needs_password);
        d.send(Command::Join { target: "locked-room".into(), password: "123".into() });
        d.step(800);
        assert_eq!(d.tx.borrow().phase, Phase::Room);
    }
}
