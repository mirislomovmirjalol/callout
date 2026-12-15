//! The engine's brain: one task that owns all state, reacts to commands, the server, the peers, the hotkeys and the
//! sound card, and publishes a new `State` whenever something visible changed. A port of web/src/lib/session.ts.

use crate::{
    Action, Channel, ChatMessage, Command, Device, Engine, EngineConfig, Notice, NoticeKind, Person, Phase, Settings, State,
    Suppression, TransmitMode,
    audio::{
        capture::{CaptureControls, Sender, SuppressionMode, start_sender},
        clips::{self, Cue},
        devices::{DevEvent, DeviceError, Devices, StreamInfo},
        dsp::Mode,
        headless::{self, Driver},
        mixer::{MixCmd, Mixer, MixerHandle, PeerSlot, mixer},
    },
    hotkeys::{HotkeyEvent, Hotkeys},
    protocol::{ChannelInfo, ChatMsg, ClientMsg, PeerInfo, ServerMsg},
    route::estimate_delay,
    rtc::{ConnState, LinkStats, Mesh, RtcEnv, RtcEvent},
    settings::{self, Target},
    signaling::{SigEvent, Signaling, SocketStatus},
};
use libwebrtc::peer_connection_factory::IceServer;
use std::{
    collections::{HashMap, VecDeque},
    path::PathBuf,
    sync::{
        Arc, Mutex,
        atomic::{AtomicU32, Ordering},
    },
    thread,
    time::{Duration, Instant},
};
use tokio::sync::{mpsc, watch};

const AFK_CHANNEL: &str = "afk";
const DEFAULT_CHANNEL: &str = "lobby";
const TICK: Duration = Duration::from_millis(40);
const SAVE_DEBOUNCE: Duration = Duration::from_millis(600);
const SPEAKING_LEVEL: f32 = 0.02;
const SPEAKING_HOLD: Duration = Duration::from_millis(300);
const MAX_NOTICES: usize = 20;
const MAX_CHAT: usize = 200;

const MIC_DENIED: &str = "Microphone access is blocked. Allow Callout in your system's privacy settings (macOS: System Settings > Privacy & Security > Microphone), then try again.";
const MIC_MISSING: &str = "No microphone was found. Plug one in and try again.";
const MIC_FAILED: &str = "The microphone could not be started. Another app may be using it.";

fn error_text(code: &str) -> String {
    match code {
        "bad_request" => "That space name or nickname was not accepted. Check both and try again.",
        "bad_password" => "Wrong space password.",
        "space_full" => "This space is full. A space holds up to 40 people.",
        "channel_full" => "That channel is full. A channel holds up to 10 people.",
        "already_joined" => "This connection is already in a space. Restart Callout and try again.",
        "too_many_channels" => "This space already has 12 channels.",
        "slow_down" => "Slow down a little.",
        _ => "The server refused that.",
    }
    .into()
}

enum Internal {
    MicReady { token: u64, result: Result<StreamInfo, DeviceError> },
    OutReady(Result<StreamInfo, DeviceError>),
    Devices(Vec<Device>, Vec<Device>),
}

/// What the engine knows about one person in my channel beyond what the server says.
struct PeerRt {
    info: PeerInfo,
    conn: ConnState,
    key: Option<u32>,
    level: Option<Arc<AtomicU32>>,
    speaking_until: Option<Instant>,
    speaking: bool,
    level_shown: f32,
    stats: LinkStats,
}

impl PeerRt {
    fn new(info: PeerInfo) -> Self {
        Self { info, conn: ConnState::New, key: None, level: None, speaking_until: None, speaking: false, level_shown: 0.0, stats: LinkStats::default() }
    }
}

struct Session {
    token: u64,
    space: String,
    name: String,
    password: String,
    join_channel: String,
    sig: Signaling,
    env: Arc<RtcEnv>,
    mesh: Mesh,
    controls: Arc<CaptureControls>,
    sender: Option<Sender>,
    mic_driver: Option<Driver>,
    mic_ready: bool,
    join_pending: bool,
    awaiting_welcome: bool,
    has_welcomed: bool,
    pending_enter: bool,
    muted_by_afk: bool,
    self_id: String,
    channel: String,
    peers: HashMap<String, PeerRt>,
    ptt_held: bool,
    socket_open: bool,
    was_online: bool,
}

struct Core {
    cfg: EngineConfig,
    settings: Settings,
    settings_path: Option<PathBuf>,
    save_at: Option<Instant>,

    phase: Phase,
    space: String,
    locked: bool,
    channels: Vec<ChannelInfo>,
    muted: bool,
    deafened: bool,
    away: bool,
    chat: Vec<ChatMessage>,
    notices: VecDeque<Notice>,
    next_notice: u64,
    error: Option<String>,
    needs_password: bool,
    inputs: Vec<Device>,
    outputs: Vec<Device>,
    rebinding: Option<Action>,
    mic_db: f32,
    local_speaking: bool,
    transmitting: bool,

    session: Option<Session>,
    next_token: u64,

    mixer: Arc<Mutex<Mixer>>,
    mix: MixerHandle,
    devices: Option<Devices>,
    out_open: bool,
    out_driver: Option<Driver>,
    out_latency_ms: f64,
    hotkeys: Option<Hotkeys>,

    state_tx: watch::Sender<Arc<State>>,
    sig_tx: mpsc::UnboundedSender<(u64, SigEvent)>,
    rtc_tx: mpsc::UnboundedSender<RtcEvent>,
    hot_tx: mpsc::UnboundedSender<HotkeyEvent>,
    dev_tx: mpsc::UnboundedSender<DevEvent>,
    int_tx: mpsc::UnboundedSender<Internal>,
}

struct Receivers {
    cmd: mpsc::UnboundedReceiver<Command>,
    sig: mpsc::UnboundedReceiver<(u64, SigEvent)>,
    rtc: mpsc::UnboundedReceiver<RtcEvent>,
    hot: mpsc::UnboundedReceiver<HotkeyEvent>,
    dev: mpsc::UnboundedReceiver<DevEvent>,
    int: mpsc::UnboundedReceiver<Internal>,
}

pub(crate) fn start(config: EngineConfig) -> anyhow::Result<Engine> {
    let settings_path = config.settings_path.clone().or_else(settings::default_path);
    let mut loaded = settings_path.as_deref().map(settings::load).unwrap_or_default();
    if loaded.server.is_empty() {
        if let Some(server) = config.default_server.as_deref().and_then(settings::normalize_server) {
            loaded.server = server;
        }
    }
    let (cmd_tx, cmd_rx) = mpsc::unbounded_channel();
    let (sig_tx, sig_rx) = mpsc::unbounded_channel();
    let (rtc_tx, rtc_rx) = mpsc::unbounded_channel();
    let (hot_tx, hot_rx) = mpsc::unbounded_channel();
    let (dev_tx, dev_rx) = mpsc::unbounded_channel();
    let (int_tx, int_rx) = mpsc::unbounded_channel();
    let (m, mix) = mixer(48_000);
    let (state_tx, state_rx) = watch::channel(Arc::new(State { settings: loaded.clone(), ..State::default() }));

    let mut core = Core {
        cfg: config,
        settings: loaded,
        settings_path,
        save_at: None,
        phase: Phase::Home,
        space: String::new(),
        locked: false,
        channels: Vec::new(),
        muted: false,
        deafened: false,
        away: false,
        chat: Vec::new(),
        notices: VecDeque::new(),
        next_notice: 1,
        error: None,
        needs_password: false,
        inputs: Vec::new(),
        outputs: Vec::new(),
        rebinding: None,
        mic_db: -120.0,
        local_speaking: false,
        transmitting: false,
        session: None,
        next_token: 1,
        mixer: Arc::new(Mutex::new(m)),
        mix,
        devices: None,
        out_open: false,
        out_driver: None,
        out_latency_ms: 10.0,
        hotkeys: None,
        state_tx,
        sig_tx,
        rtc_tx,
        hot_tx,
        dev_tx,
        int_tx,
    };
    let rx = Receivers { cmd: cmd_rx, sig: sig_rx, rtc: rtc_rx, hot: hot_rx, dev: dev_rx, int: int_rx };
    let runtime = tokio::runtime::Builder::new_multi_thread().worker_threads(3).thread_name("callout-rt").enable_all().build()?;
    thread::Builder::new().name("callout-engine".into()).spawn(move || {
        runtime.block_on(async move {
            core.init();
            core.run(rx).await;
        });
        // Give the tasks of the last session a moment to let go of their native objects.
        runtime.shutdown_timeout(Duration::from_secs(2));
    })?;
    Ok(Engine { commands: cmd_tx, state: state_rx })
}

fn mode_of(t: TransmitMode) -> Mode {
    match t {
        TransmitMode::Voice => Mode::Voice,
        TransmitMode::Ptt => Mode::Ptt,
        TransmitMode::Open => Mode::Open,
    }
}

fn suppression_of(s: Suppression) -> SuppressionMode {
    match s {
        Suppression::Auto => SuppressionMode::Auto,
        Suppression::Off => SuppressionMode::Off,
        Suppression::Rnnoise => SuppressionMode::On,
    }
}

fn now_ms() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0)
}

impl Core {
    fn init(&mut self) {
        if self.cfg.headless.is_none() {
            let devices = Devices::start(self.dev_tx.clone());
            let tx = self.int_tx.clone();
            let d = devices.clone();
            tokio::spawn(async move {
                let (i, o) = d.list().await;
                let _ = tx.send(Internal::Devices(i, o));
            });
            self.devices = Some(devices);
            self.hotkeys = Some(Hotkeys::start(self.settings.hotkeys.clone(), self.hot_tx.clone()));
        }
        if self.settings.rejoin {
            if let Some(space) = self.settings.last_space.clone() {
                self.join(space, String::new());
            }
        }
        self.publish();
    }

    async fn run(&mut self, mut rx: Receivers) {
        let mut tick = tokio::time::interval(TICK);
        tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
        loop {
            tokio::select! {
                cmd = rx.cmd.recv() => match cmd {
                    Some(c) => self.on_command(c),
                    None => break,
                },
                Some((tag, ev)) = rx.sig.recv() => self.on_sig(tag, ev),
                Some(ev) = rx.rtc.recv() => self.on_rtc(ev),
                Some(ev) = rx.hot.recv() => self.on_hotkey(ev),
                Some(ev) = rx.dev.recv() => self.on_device_event(ev),
                Some(ev) = rx.int.recv() => self.on_internal(ev),
                _ = tick.tick() => self.on_tick(),
            }
            self.publish();
        }
        self.teardown_session();
        self.flush_settings();
    }

    // ---- state ---------------------------------------------------------------------------------------------

    fn person(&self, p: &PeerInfo, session: Option<&Session>) -> Person {
        let mut person = Person {
            id: p.id.clone(),
            name: p.name.clone(),
            color: p.color,
            muted: p.muted,
            deafened: p.deafened,
            ptt: p.ptt,
            away: p.away,
            ..Person::default()
        };
        let Some(s) = session else { return person };
        if p.id == s.self_id {
            person.muted = self.muted;
            person.deafened = self.deafened;
            person.away = self.away;
            person.ptt = self.settings.transmit == TransmitMode::Ptt;
            person.connected = true;
            person.speaking = self.local_speaking;
            person.level = if self.local_speaking { (((self.mic_db + 60.0) / 60.0).clamp(0.0, 1.0) * 10.0).round() / 10.0 } else { 0.0 };
        } else if let Some(rt) = s.peers.get(&p.id) {
            person.connected = rt.conn == ConnState::Connected;
            person.speaking = rt.speaking;
            person.level = rt.level_shown;
            if person.connected {
                person.route = rt.stats.route;
                person.delay_ms = self.delay_of(rt);
            }
        }
        person
    }

    fn delay_of(&self, rt: &PeerRt) -> Option<u32> {
        let rtt = rt.stats.rtt_ms?;
        let jb = rt.stats.jitter_buffer_ms?;
        let chain = self.session.as_ref().map(|s| s.controls.chain_latency_ms() as f64).unwrap_or(0.0);
        Some(estimate_delay(rtt, jb, rt.stats.frame_ms, self.out_latency_ms, chain))
    }

    fn build_state(&self) -> State {
        let s = self.session.as_ref();
        let channels = self
            .channels
            .iter()
            .map(|c| Channel { id: c.id.clone(), name: c.name.clone(), people: c.peers.iter().map(|p| self.person(p, s)).collect() })
            .collect();
        State {
            phase: self.phase,
            space: self.space.clone(),
            invite: if self.phase == Phase::Home { String::new() } else { settings::invite_link(&self.settings.server, &self.space) },
            locked: self.locked,
            online: s.is_some_and(|s| s.socket_open),
            self_id: s.map(|s| s.self_id.clone()).unwrap_or_default(),
            channel: s.map(|s| s.channel.clone()).unwrap_or_default(),
            channels,
            muted: self.muted,
            deafened: self.deafened,
            transmitting: self.transmitting,
            mic_db: self.mic_db,
            chat: self.chat.clone(),
            notices: self.notices.iter().cloned().collect(),
            error: self.error.clone(),
            needs_password: self.needs_password,
            inputs: self.inputs.clone(),
            outputs: self.outputs.clone(),
            settings: self.settings.clone(),
            rebinding: self.rebinding,
        }
    }

    /// Publishes a snapshot, but only when something actually changed.
    fn publish(&self) {
        let next = self.build_state();
        self.state_tx.send_if_modified(|cur| {
            if **cur == next {
                return false;
            }
            *cur = Arc::new(next);
            true
        });
    }

    fn notice(&mut self, kind: NoticeKind, name: &str, color: Option<usize>, text: String) {
        if kind == NoticeKind::Error || kind == NoticeKind::Connection {
            if self.notices.back().is_some_and(|n| n.kind == kind && n.text == text) {
                return;
            }
        }
        let id = self.next_notice;
        self.next_notice += 1;
        self.notices.push_back(Notice { id, kind, name: name.to_owned(), color, text });
        while self.notices.len() > MAX_NOTICES {
            self.notices.pop_front();
        }
    }

    fn color_of(&self, id: &str) -> Option<usize> {
        self.channels.iter().flat_map(|c| &c.peers).find(|p| p.id == id).map(|p| p.color)
    }

    fn name_of(&self, id: &str) -> Option<String> {
        self.channels.iter().flat_map(|c| &c.peers).find(|p| p.id == id).map(|p| p.name.clone())
    }

    // ---- settings -------------------------------------------------------------------------------------------

    fn save_soon(&mut self) {
        self.save_at = Some(Instant::now() + SAVE_DEBOUNCE);
    }

    fn flush_settings(&mut self) {
        self.save_at = None;
        if let Some(path) = &self.settings_path {
            if let Err(err) = settings::save(path, &self.settings) {
                log::warn!("could not save settings: {err}");
            }
        }
    }

    fn apply_settings(&mut self, new: Settings) {
        let new = settings::sanitize(new);
        let old = std::mem::replace(&mut self.settings, new);
        if old == self.settings {
            return;
        }
        let cur = self.settings.clone();
        if let Some(s) = &self.session {
            s.controls.set_threshold(cur.threshold);
            s.controls.set_mode(mode_of(cur.transmit));
            s.controls.set_suppression(suppression_of(cur.suppression));
            if cur.transmit != TransmitMode::Ptt {
                s.controls.ptt_held.store(false, Ordering::Relaxed);
            }
        }
        if old.transmit != cur.transmit {
            if let Some(s) = self.session.as_mut() {
                s.ptt_held = false;
            }
            self.send_state();
        }
        if old.hotkeys != cur.hotkeys {
            if let Some(h) = &self.hotkeys {
                h.set_bindings(cur.hotkeys.clone());
            }
        }
        if old.volumes != cur.volumes || old.muted_people != cur.muted_people {
            self.apply_gains();
        }
        if old.input != cur.input && self.session.is_some() {
            self.restart_capture();
        }
        if old.output != cur.output && self.out_open {
            self.open_output();
        }
        self.save_soon();
    }

    // ---- commands -----------------------------------------------------------------------------------------

    fn on_command(&mut self, cmd: Command) {
        match cmd {
            Command::Join { target, password } => self.join(target, password),
            Command::Leave => {
                if self.phase != Phase::Home {
                    let was_room = self.phase == Phase::Room;
                    self.back_to_home(None);
                    if was_room {
                        self.cue(Cue::Leave);
                    }
                }
            }
            Command::Move(channel) => {
                if let Some(s) = &self.session {
                    if self.phase == Phase::Room && s.channel != channel {
                        s.sig.send(ClientMsg::Move(channel));
                    }
                }
            }
            Command::CreateChannel(name) => {
                let name = name.trim().to_owned();
                if let (Some(s), false) = (&self.session, name.is_empty()) {
                    if self.phase == Phase::Room {
                        s.sig.send(ClientMsg::CreateChannel(name));
                    }
                }
            }
            Command::Chat(text) => {
                let text: String = text.trim().chars().take(500).collect();
                if let (Some(s), false) = (&self.session, text.is_empty()) {
                    s.sig.send(ClientMsg::Chat(text));
                }
            }
            Command::Sound(id) => {
                if let Some(s) = &self.session {
                    if clips::sound_index(&id).is_some() {
                        s.sig.send(ClientMsg::Sound(id));
                    }
                }
            }
            Command::ToggleMute => self.toggle_mute(),
            Command::ToggleDeafen => self.toggle_deafen(),
            Command::Settings(s) => self.apply_settings(*s),
            Command::Rebind(action) => {
                if let Some(h) = &self.hotkeys {
                    h.rebind(action);
                    self.rebinding = Some(action);
                }
            }
            Command::RefreshDevices => {
                if let Some(d) = self.devices.clone() {
                    let tx = self.int_tx.clone();
                    tokio::spawn(async move {
                        let (i, o) = d.list().await;
                        let _ = tx.send(Internal::Devices(i, o));
                    });
                }
            }
        }
    }

    fn join(&mut self, target: String, password: String) {
        if self.phase != Phase::Home {
            return;
        }
        self.error = None;
        self.needs_password = false;
        let target = target.trim();
        let parsed = if target.is_empty() {
            Some(Target { server: None, space: settings::random_space(now_ms() as u64 ^ std::process::id() as u64) })
        } else {
            settings::parse_target(target)
        };
        let Some(Target { server, space }) = parsed else {
            self.error = Some("That is not a space name or an invite link.".into());
            return;
        };
        if let Some(server) = server {
            if server != self.settings.server {
                self.settings.server = server;
                self.save_soon();
            }
        }
        if self.settings.server.is_empty() {
            self.error = Some("No server is set. Paste an invite link, or enter the server address in Settings.".into());
            return;
        }
        let name = if self.settings.nickname.trim().is_empty() { "Player".to_owned() } else { self.settings.nickname.trim().to_owned() };

        let token = self.next_token;
        self.next_token += 1;
        let sig = match Signaling::connect(&self.settings.server, token, self.sig_tx.clone()) {
            Ok(s) => s,
            Err(_) => {
                self.error = Some("The server address is not valid.".into());
                return;
            }
        };
        let env = RtcEnv::new(self.rtc_tx.clone());
        let mesh = Mesh::new(env.clone());
        let controls = CaptureControls::new();
        controls.set_threshold(self.settings.threshold);
        controls.set_mode(mode_of(self.settings.transmit));
        controls.set_suppression(suppression_of(self.settings.suppression));
        self.phase = Phase::Joining;
        self.space = space.clone();
        self.channels.clear();
        self.chat.clear();
        self.locked = false;
        self.session = Some(Session {
            token,
            space,
            name,
            password,
            join_channel: DEFAULT_CHANNEL.into(),
            sig,
            env,
            mesh,
            controls,
            sender: None,
            mic_driver: None,
            mic_ready: false,
            join_pending: false,
            awaiting_welcome: false,
            has_welcomed: false,
            pending_enter: false,
            muted_by_afk: false,
            self_id: String::new(),
            channel: DEFAULT_CHANNEL.into(),
            peers: HashMap::new(),
            ptt_held: false,
            socket_open: false,
            was_online: false,
        });
        self.ensure_output();
        self.start_capture();
    }

    /// Tear everything of the session down and show the home screen, with an error if there is one.
    fn back_to_home(&mut self, error: Option<(String, bool)>) {
        self.teardown_session();
        self.phase = Phase::Home;
        self.space.clear();
        self.channels.clear();
        self.chat.clear();
        self.locked = false;
        self.muted = false;
        self.deafened = false;
        self.away = false;
        self.mic_db = -120.0;
        self.local_speaking = false;
        self.transmitting = false;
        self.error = error.as_ref().map(|e| e.0.clone());
        self.needs_password = error.is_some_and(|e| e.1);
    }

    fn teardown_session(&mut self) {
        let Some(mut s) = self.session.take() else { return };
        for rt in s.peers.values() {
            if let Some(key) = rt.key {
                self.mix.send(MixCmd::RemovePeer(key));
            }
        }
        s.mesh.close_all();
        if let Some(mut d) = s.mic_driver.take() {
            d.stop();
        }
        if let Some(d) = &self.devices {
            d.send(crate::audio::devices::DevCmd::CloseInput);
        }
        if let Some(mut sender) = s.sender.take() {
            sender.stop();
        }
        // Dropping `s` closes the socket and, with the mesh, the connections.
    }

    // ---- audio setup ------------------------------------------------------------------------------------------

    fn ensure_output(&mut self) {
        if self.out_open {
            return;
        }
        self.out_open = true;
        if let Some(h) = self.cfg.headless.clone() {
            self.out_driver = Some(headless::start_output(self.mixer.clone(), h));
        } else {
            self.open_output();
        }
    }

    fn open_output(&mut self) {
        let Some(devices) = self.devices.clone() else { return };
        let (id, mixer, tx) = (self.settings.output.clone(), self.mixer.clone(), self.int_tx.clone());
        tokio::spawn(async move {
            let _ = tx.send(Internal::OutReady(devices.open_output(id, mixer).await));
        });
    }

    fn start_capture(&mut self) {
        let Some(s) = self.session.as_mut() else { return };
        let env = s.env.clone();
        let (sender, feeder) = start_sender(s.controls.clone(), Box::new(move |pcm| env.push_frame(pcm)));
        s.sender = Some(sender);
        let token = s.token;
        if let Some(h) = self.cfg.headless.clone() {
            s.mic_driver = Some(headless::start_input(feeder, h));
            let _ = self.int_tx.send(Internal::MicReady {
                token,
                result: Ok(StreamInfo { name: "headless".into(), rate: 48_000, buffer: None }),
            });
        } else if let Some(devices) = self.devices.clone() {
            let (id, tx) = (self.settings.input.clone(), self.int_tx.clone());
            tokio::spawn(async move {
                let _ = tx.send(Internal::MicReady { token, result: devices.open_input(id, feeder).await });
            });
        }
    }

    /// The microphone changed (settings, or the old one went away): same session, new stream.
    fn restart_capture(&mut self) {
        if self.cfg.headless.is_some() {
            return;
        }
        let Some(s) = self.session.as_mut() else { return };
        if let Some(mut sender) = s.sender.take() {
            sender.stop();
        }
        s.mic_ready = false;
        self.start_capture();
    }

    fn on_internal(&mut self, ev: Internal) {
        match ev {
            Internal::Devices(i, o) => {
                self.inputs = i;
                self.outputs = o;
            }
            Internal::OutReady(Ok(info)) => {
                let buffer_ms = info.buffer.map(|b| b as f64 * 1000.0 / info.rate as f64).unwrap_or(10.0);
                // The device's own buffer plus the mixer's target fill.
                self.out_latency_ms = buffer_ms + 4.0;
                log::info!("output {} at {} Hz, buffer {:?}", info.name, info.rate, info.buffer);
            }
            Internal::OutReady(Err(err)) => {
                log::warn!("output failed: {err:?}");
                if self.settings.output.is_some() && err == DeviceError::NotFound {
                    self.settings.output = None;
                    self.save_soon();
                    self.open_output();
                } else {
                    self.notice(NoticeKind::Error, "", None, "The speakers could not be opened. You will not hear anyone.".into());
                }
            }
            Internal::MicReady { token, result } => {
                let Some(s) = self.session.as_mut() else { return };
                if s.token != token {
                    return;
                }
                match result {
                    Ok(info) => {
                        log::info!("microphone {} at {} Hz, buffer {:?}", info.name, info.rate, info.buffer);
                        s.mic_ready = true;
                        if s.join_pending {
                            s.join_pending = false;
                            self.send_join();
                        }
                    }
                    Err(err) => {
                        let text = match err {
                            DeviceError::PermissionDenied => MIC_DENIED,
                            DeviceError::NotFound => MIC_MISSING,
                            DeviceError::Other(_) => MIC_FAILED,
                        };
                        let was_room = self.phase == Phase::Room;
                        self.back_to_home(Some((text.into(), false)));
                        if was_room {
                            self.cue(Cue::Disconnect);
                        }
                    }
                }
            }
        }
    }

    fn on_device_event(&mut self, ev: DevEvent) {
        match ev {
            DevEvent::InputLost => {
                if self.session.is_some() {
                    self.settings.input = None;
                    self.save_soon();
                    self.notice(NoticeKind::Error, "", None, "Microphone disconnected. Switching to the system default.".into());
                    self.restart_capture();
                }
            }
            DevEvent::InputDenied => {
                if self.session.is_some() {
                    self.back_to_home(Some((MIC_DENIED.into(), false)));
                }
            }
            DevEvent::OutputLost => {
                self.settings.output = None;
                self.save_soon();
                self.notice(NoticeKind::Error, "", None, "The speakers were disconnected. Switching to the system default.".into());
                self.open_output();
            }
        }
    }

    // ---- sound ------------------------------------------------------------------------------------------------

    fn cue(&mut self, cue: Cue) {
        if !self.settings.cues {
            return;
        }
        let gain = clips::cue_gain(self.settings.sound_volume);
        self.mix.send(MixCmd::Play { clip: clips::cue_index(cue), gain });
    }

    fn gain_for(&self, name: &str) -> f32 {
        if self.deafened || self.settings.muted_people.iter().any(|n| n == name) {
            return 0.0;
        }
        self.settings.volumes.get(name).copied().unwrap_or(100).min(200) as f32 / 100.0
    }

    fn apply_gains(&mut self) {
        let Some(s) = &self.session else { return };
        let updates: Vec<(u32, f32)> = s.peers.values().filter_map(|rt| rt.key.map(|k| (k, self.gain_for(&rt.info.name)))).collect();
        for (key, gain) in updates {
            self.mix.send(MixCmd::SetGain { key, gain });
        }
    }

    // ---- mute, deafen, state ----------------------------------------------------------------------------------

    fn apply_mute(&mut self) {
        if let Some(s) = &self.session {
            s.controls.muted.store(self.muted || self.deafened, Ordering::Relaxed);
        }
        self.apply_gains();
        self.send_state();
    }

    fn send_state(&self) {
        if let Some(s) = &self.session {
            s.sig.send(ClientMsg::State { muted: self.muted, deafened: self.deafened, ptt: self.settings.transmit == TransmitMode::Ptt, away: self.away });
        }
    }

    fn toggle_mute(&mut self) {
        if self.phase == Phase::Home {
            return;
        }
        if let Some(s) = self.session.as_mut() {
            s.muted_by_afk = false;
        }
        // Unmuting while deafened brings the user fully back, as in TeamSpeak.
        if self.deafened && self.muted {
            self.muted = false;
            self.deafened = false;
            self.cue(Cue::Undeafen);
        } else {
            self.muted = !self.muted;
            self.cue(if self.muted { Cue::Mute } else { Cue::Unmute });
        }
        self.apply_mute();
    }

    fn toggle_deafen(&mut self) {
        if self.phase == Phase::Home {
            return;
        }
        self.deafened = !self.deafened;
        self.cue(if self.deafened { Cue::Deafen } else { Cue::Undeafen });
        self.apply_mute();
    }

    /// AFK is a channel with side effects: entering sets away and mutes, leaving undoes both.
    fn apply_channel_rules(&mut self, previous: &str, next: &str) {
        if next == AFK_CHANNEL && previous != AFK_CHANNEL {
            if !self.muted {
                if let Some(s) = self.session.as_mut() {
                    s.muted_by_afk = true;
                }
            }
            self.away = true;
            self.muted = true;
            self.apply_mute();
        } else if previous == AFK_CHANNEL && next != AFK_CHANNEL {
            let unmute = self.session.as_mut().map(|s| std::mem::take(&mut s.muted_by_afk)).unwrap_or(false);
            self.away = false;
            if unmute {
                self.muted = false;
            }
            self.apply_mute();
        }
    }

    // ---- hotkeys ------------------------------------------------------------------------------------------------

    fn on_hotkey(&mut self, ev: HotkeyEvent) {
        match ev {
            HotkeyEvent::Action { action: Action::Talk, down } => {
                if self.settings.transmit != TransmitMode::Ptt {
                    return;
                }
                let Some(s) = self.session.as_mut() else { return };
                if s.ptt_held == down {
                    return;
                }
                s.ptt_held = down;
                s.controls.ptt_held.store(down, Ordering::Relaxed);
                if !self.muted && !self.deafened {
                    self.cue(if down { Cue::PttOn } else { Cue::PttOff });
                }
            }
            HotkeyEvent::Action { action: Action::Mute, down: true } => self.toggle_mute(),
            HotkeyEvent::Action { action: Action::Deafen, down: true } => self.toggle_deafen(),
            HotkeyEvent::Action { action: Action::Overlay, down: true } => {
                self.settings.overlay = !self.settings.overlay;
                self.save_soon();
            }
            HotkeyEvent::Action { .. } => {}
            HotkeyEvent::Rebound { action, key } => {
                self.rebinding = None;
                if let Some(key) = key {
                    // A key means one thing: take it away from whatever else used it.
                    self.settings.hotkeys.retain(|a, k| *a == action || *k != key);
                    self.settings.hotkeys.insert(action, key);
                    if let Some(h) = &self.hotkeys {
                        h.set_bindings(self.settings.hotkeys.clone());
                    }
                    self.save_soon();
                }
            }
            HotkeyEvent::Notice(text) => self.notice(NoticeKind::Error, "", None, text),
        }
    }

    // ---- server ---------------------------------------------------------------------------------------------------

    fn send_join(&mut self) {
        let (muted, deafened, away, ptt) = (self.muted, self.deafened, self.away, self.settings.transmit == TransmitMode::Ptt);
        let Some(s) = self.session.as_mut() else { return };
        s.awaiting_welcome = true;
        let channel = if s.has_welcomed { s.channel.clone() } else { s.join_channel.clone() };
        s.sig.send(ClientMsg::Join { space: s.space.clone(), name: s.name.clone(), password: s.password.clone(), muted, deafened, channel, ptt, away });
    }

    fn on_sig(&mut self, tag: u64, ev: SigEvent) {
        if self.session.as_ref().is_none_or(|s| s.token != tag) {
            return;
        }
        match ev {
            SigEvent::Status(status) => {
                let Some(s) = self.session.as_mut() else { return };
                let was_open = s.socket_open;
                s.socket_open = status == SocketStatus::Open;
                if was_open && status == SocketStatus::Reconnecting && self.phase == Phase::Room {
                    s.was_online = true;
                    self.notice(NoticeKind::Connection, "", None, "Connection lost. Trying to get back.".into());
                    self.cue(Cue::Disconnect);
                }
            }
            SigEvent::Open => {
                let Some(s) = self.session.as_mut() else { return };
                if s.mic_ready {
                    self.send_join();
                } else {
                    s.join_pending = true;
                }
            }
            SigEvent::Latency(_) => {}
            SigEvent::Msg(msg) => self.on_server(msg),
        }
    }

    fn on_server(&mut self, msg: ServerMsg) {
        match msg {
            ServerMsg::Welcome { id, space, channel, locked, channels, ice_servers, chat } => self.on_welcome(id, space, channel, locked, channels, ice_servers, chat),
            ServerMsg::Space { channels } => self.on_snapshot(channels),
            ServerMsg::Moved { channel } => self.on_moved(channel),
            ServerMsg::Signal { from, data } => {
                if let Some(s) = self.session.as_mut() {
                    if s.peers.contains_key(&from) {
                        s.mesh.handle_signal(&from, data);
                    }
                }
            }
            ServerMsg::Chat(m) => self.on_chat(m),
            ServerMsg::Sound { from, sound } => self.on_sound(from, sound),
            ServerMsg::Error { code } => {
                let awaiting = self.session.as_ref().is_some_and(|s| s.awaiting_welcome);
                if awaiting || self.phase != Phase::Room {
                    self.back_to_home(Some((error_text(&code), code == "bad_password")));
                } else {
                    self.notice(NoticeKind::Error, "", None, error_text(&code));
                }
            }
            ServerMsg::Pong => {}
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn on_welcome(&mut self, id: String, space: String, channel: String, locked: bool, channels: Vec<ChannelInfo>, ice: Vec<crate::protocol::IceServerInfo>, chat: Vec<ChatMsg>) {
        let Some(s) = self.session.as_mut() else { return };
        s.awaiting_welcome = false;
        s.mesh.close_all();
        s.env.set_ice_servers(
            ice.iter().map(|i| IceServer { urls: i.url_list(), username: i.username.clone(), password: i.credential.clone() }).collect(),
        );
        s.sig.reset_backoff();
        let previous = if s.has_welcomed { s.channel.clone() } else { DEFAULT_CHANNEL.to_owned() };
        let first = !s.has_welcomed;
        for rt in s.peers.values() {
            if let Some(key) = rt.key {
                self.mix.send(MixCmd::RemovePeer(key));
            }
        }
        s.peers.clear();
        s.self_id = id.clone();
        s.channel = channel.clone();
        s.pending_enter = false;
        let others: Vec<PeerInfo> = channels.iter().find(|c| c.id == channel).map(|c| c.peers.iter().filter(|p| p.id != id).cloned().collect()).unwrap_or_default();
        for p in &others {
            s.peers.insert(p.id.clone(), PeerRt::new(p.clone()));
        }
        let was_lost = std::mem::take(&mut s.was_online);
        s.has_welcomed = true;
        self.phase = Phase::Room;
        self.space = space.clone();
        self.locked = locked;
        self.channels = channels;
        self.chat = chat.into_iter().map(chat_message).collect();
        self.error = None;
        self.apply_channel_rules(&previous, &channel);
        if let Some(s) = self.session.as_mut() {
            s.controls.muted.store(self.muted || self.deafened, Ordering::Relaxed);
            // The newcomer rule: we offer to everyone already in the channel.
            for p in &others {
                s.mesh.connect_to(&p.id);
            }
        }
        if first {
            self.cue(Cue::Join);
            let mut recent = vec![space.clone()];
            recent.extend(self.settings.recent.iter().filter(|r| **r != space).cloned());
            recent.truncate(8);
            self.settings.recent = recent;
            self.settings.last_space = Some(space);
            self.save_soon();
        }
        if was_lost {
            self.notice(NoticeKind::Connection, "", None, "Back online.".into());
        }
    }

    fn on_snapshot(&mut self, channels: Vec<ChannelInfo>) {
        let Some(s) = self.session.as_mut() else { return };
        if self.phase != Phase::Room {
            return;
        }
        let me = s.self_id.clone();
        let mine = channels.iter().find(|c| c.id == s.channel);
        let others: Vec<PeerInfo> = mine.map(|c| c.peers.iter().filter(|p| p.id != me).cloned().collect()).unwrap_or_default();
        let i_am_there = mine.is_some_and(|c| c.peers.iter().any(|p| p.id == me));
        let before: Vec<String> = s.peers.keys().cloned().collect();
        let gone: Vec<String> = before.iter().filter(|id| !others.iter().any(|p| &p.id == *id)).cloned().collect();
        for id in &gone {
            s.mesh.remove(id);
            if let Some(rt) = s.peers.remove(id) {
                if let Some(key) = rt.key {
                    self.mix.send(MixCmd::RemovePeer(key));
                }
            }
        }
        let announce = s.has_welcomed && !s.pending_enter;
        let entered = others.iter().any(|p| !before.contains(&p.id));
        for p in &others {
            match s.peers.get_mut(&p.id) {
                Some(rt) => rt.info = p.clone(),
                None => {
                    s.peers.insert(p.id.clone(), PeerRt::new(p.clone()));
                }
            }
        }
        let connect_now = s.pending_enter && i_am_there;
        if connect_now {
            s.pending_enter = false;
            for p in &others {
                s.mesh.connect_to(&p.id);
            }
        }
        // Who came and went in the whole space.
        let known: Vec<(String, String, usize)> = self.channels.iter().flat_map(|c| c.peers.iter().map(|p| (p.id.clone(), p.name.clone(), p.color))).collect();
        let now: Vec<(String, String, usize)> = channels.iter().flat_map(|c| c.peers.iter().map(|p| (p.id.clone(), p.name.clone(), p.color))).collect();
        let had_welcome = self.channels.iter().any(|_| true);
        self.channels = channels;
        if announce {
            if entered {
                self.cue(Cue::Join);
            }
            if !gone.is_empty() {
                self.cue(Cue::Leave);
            }
        }
        if had_welcome {
            for (id, name, color) in &now {
                if *id != me && !known.iter().any(|k| k.0 == *id) {
                    self.notice(NoticeKind::Joined, name, Some(*color), format!("{name} joined"));
                }
            }
            for (id, name, color) in &known {
                if *id != me && !now.iter().any(|k| k.0 == *id) {
                    self.notice(NoticeKind::Left, name, Some(*color), format!("{name} left"));
                }
            }
        }
        self.apply_gains();
    }

    fn on_moved(&mut self, channel: String) {
        let Some(s) = self.session.as_mut() else { return };
        let previous = std::mem::replace(&mut s.channel, channel.clone());
        // Close every old connection first; offers go out once the snapshot lists the new people.
        s.mesh.close_all();
        for rt in s.peers.values() {
            if let Some(key) = rt.key {
                self.mix.send(MixCmd::RemovePeer(key));
            }
        }
        s.peers.clear();
        s.pending_enter = true;
        let me = s.self_id.clone();
        // Show me in the target channel right away instead of waiting for the next snapshot.
        let mut mine = None;
        for c in self.channels.iter_mut() {
            if let Some(i) = c.peers.iter().position(|p| p.id == me) {
                mine = Some(c.peers.remove(i));
            }
        }
        if let Some(p) = mine {
            if let Some(c) = self.channels.iter_mut().find(|c| c.id == channel) {
                c.peers.push(p);
            }
        }
        self.apply_channel_rules(&previous, &channel);
        self.cue(Cue::Move);
    }

    fn on_chat(&mut self, m: ChatMsg) {
        let me = self.session.as_ref().map(|s| s.self_id.clone()).unwrap_or_default();
        if self.chat.iter().any(|c| c.id == m.id) {
            return;
        }
        let from_me = m.from == me;
        let color = self.color_of(&m.from);
        let msg = chat_message(m);
        if !from_me {
            self.notice(NoticeKind::Chat, &msg.name, color, msg.text.clone());
            self.cue(Cue::Chat);
        }
        self.chat.push(msg);
        if self.chat.len() > MAX_CHAT {
            self.chat.remove(0);
        }
    }

    fn on_sound(&mut self, from: String, sound: String) {
        let Some(clip) = clips::sound_index(&sound) else { return };
        let me = self.session.as_ref().map(|s| s.self_id.clone()).unwrap_or_default();
        let name = self.name_of(&from).unwrap_or_default();
        if self.deafened || (from != me && self.settings.muted_sounds.iter().any(|n| *n == name)) {
            return;
        }
        self.mix.send(MixCmd::Play { clip, gain: clips::sound_gain(self.settings.sound_volume) });
        if from != me {
            let color = self.color_of(&from);
            self.notice(NoticeKind::Sound, &name, color, format!("{name} played {}", clips::sound_label(&sound)));
        }
    }

    // ---- peers ----------------------------------------------------------------------------------------------------

    fn on_rtc(&mut self, ev: RtcEvent) {
        let Some(s) = self.session.as_mut() else { return };
        match ev {
            RtcEvent::Signal { to, data } => {
                if s.peers.contains_key(&to) {
                    s.sig.send(ClientMsg::Signal { to, data });
                }
            }
            RtcEvent::State { id, state } => {
                if let Some(rt) = s.peers.get_mut(&id) {
                    rt.conn = state;
                }
            }
            RtcEvent::Stats { id, stats } => {
                if let Some(rt) = s.peers.get_mut(&id) {
                    rt.stats = stats;
                }
            }
            RtcEvent::Audio { id, key, cons, level } => {
                let Some(rt) = s.peers.get_mut(&id) else { return };
                if let Some(old) = rt.key.replace(key) {
                    self.mix.send(MixCmd::RemovePeer(old));
                }
                rt.level = Some(level);
                let gain = {
                    let name = rt.info.name.clone();
                    self.gain_for(&name)
                };
                self.mix.send(MixCmd::AddPeer(PeerSlot::new(key, cons, gain)));
            }
        }
    }

    // ---- the clock ------------------------------------------------------------------------------------------------

    fn on_tick(&mut self) {
        let now = Instant::now();
        if self.save_at.is_some_and(|t| now >= t) {
            self.flush_settings();
        }
        let muted = self.muted || self.deafened;
        let headless = self.cfg.headless.is_some();
        let Some(s) = self.session.as_mut() else { return };

        let c = &s.controls;
        self.mic_db = ((c.level_db() / 2.0).round() * 2.0).max(-120.0);
        self.local_speaking = c.speaking.load(Ordering::Relaxed) && !muted;
        self.transmitting = c.open.load(Ordering::Relaxed) && !muted;
        if c.silent.load(Ordering::Relaxed) && !headless && s.mic_ready {
            self.back_to_home(Some((MIC_DENIED.into(), false)));
            return;
        }

        for rt in s.peers.values_mut() {
            let lvl = rt.level.as_ref().map(|l| f32::from_bits(l.load(Ordering::Relaxed))).unwrap_or(0.0);
            if lvl > SPEAKING_LEVEL {
                rt.speaking_until = Some(now + SPEAKING_HOLD);
            }
            rt.speaking = rt.speaking_until.is_some_and(|t| now < t);
            rt.level_shown = if rt.speaking { ((lvl * 4.0).min(1.0) * 10.0).round() / 10.0 } else { 0.0 };
        }
    }
}

fn chat_message(m: ChatMsg) -> ChatMessage {
    ChatMessage { id: m.id, from: m.from, name: m.name, text: m.text, at: m.at }
}

/// Test support: the peers of the running session as JSON, for the probe.
pub fn peers_json(state: &State) -> serde_json::Value {
    let mine = state.channels.iter().find(|c| c.id == state.channel);
    let people: Vec<serde_json::Value> = mine
        .map(|c| c.people.iter().filter(|p| p.id != state.self_id).map(|p| serde_json::json!({
            "id": p.id, "name": p.name, "connected": p.connected, "speaking": p.speaking, "level": p.level,
            "delay_ms": p.delay_ms, "route": p.route.map(|r| format!("{r:?}").to_lowercase()),
            "muted": p.muted, "deafened": p.deafened,
        })).collect())
        .unwrap_or_default();
    serde_json::json!({
        "phase": format!("{:?}", state.phase), "space": state.space, "channel": state.channel, "online": state.online,
        "self_id": state.self_id, "error": state.error, "peers": people,
        "transmitting": state.transmitting, "mic_db": state.mic_db,
        "chat": state.chat.iter().map(|c| serde_json::json!({"from": c.name, "text": c.text})).collect::<Vec<_>>(),
    })
}
