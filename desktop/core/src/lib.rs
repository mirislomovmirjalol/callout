//! The voice engine behind the desktop app: signaling, WebRTC, audio, hotkeys and settings. No UI in here.
//!
//! The UI talks to it through exactly two things: it sends [`Command`]s and reads [`State`] snapshots.
//! Everything in this file is the contract between the two; change it with care.

use serde::{Deserialize, Serialize};
use std::{collections::BTreeMap, sync::Arc};

pub mod audio;
pub mod hotkeys;
pub mod protocol;
pub mod route;
pub mod rtc;
pub mod sdp;
pub mod session;
pub mod settings;
pub mod signaling;
pub mod update;

pub use audio::headless::{HeadlessAudio, Meter};

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Phase {
    #[default]
    Home,
    Joining,
    Room,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Route {
    Lan,
    Direct,
    Relay,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Person {
    pub id: String,
    pub name: String,
    pub color: usize,
    pub muted: bool,
    pub deafened: bool,
    pub ptt: bool,
    pub away: bool,
    /// The fields below are only live for people in my channel.
    pub connected: bool,
    pub speaking: bool,
    /// 0..1, for drawing.
    pub level: f32,
    pub delay_ms: Option<u32>,
    pub route: Option<Route>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Channel {
    pub id: String,
    pub name: String,
    /// Includes me.
    pub people: Vec<Person>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct ChatMessage {
    pub id: u64,
    pub from: String,
    pub name: String,
    pub text: String,
    /// Unix ms.
    pub at: i64,
}

#[derive(Clone, Debug, PartialEq)]
pub enum NoticeKind {
    Joined,
    Left,
    Chat,
    Sound,
    Connection,
    Error,
}

/// Something worth a short notification, in the window and in the overlay.
#[derive(Clone, Debug, PartialEq)]
pub struct Notice {
    /// Grows by one; the UI shows every notice with a higher id than the last one it saw.
    pub id: u64,
    pub kind: NoticeKind,
    /// Who it is about; empty for connection notices.
    pub name: String,
    pub color: Option<usize>,
    pub text: String,
}

/// Everything the UI draws. A new snapshot is published on every change.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct State {
    pub phase: Phase,
    pub space: String,
    /// Link to send to friends.
    pub invite: String,
    pub locked: bool,
    pub online: bool,
    pub self_id: String,
    pub channel: String,
    pub channels: Vec<Channel>,
    pub muted: bool,
    pub deafened: bool,
    /// My mic is going out right now.
    pub transmitting: bool,
    /// My mic level, dBFS (-120 when there is none).
    pub mic_db: f32,
    pub chat: Vec<ChatMessage>,
    /// The last 20, oldest first.
    pub notices: Vec<Notice>,
    /// A failed join in plain words; `needs_password` asks the UI to show the password field.
    pub error: Option<String>,
    pub needs_password: bool,
    pub inputs: Vec<Device>,
    pub outputs: Vec<Device>,
    pub settings: Settings,
    /// Waiting for the user to press the new key for this action.
    pub rebinding: Option<Action>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Device {
    pub id: String,
    pub name: String,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TransmitMode {
    #[default]
    Voice,
    Ptt,
    Open,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Suppression {
    /// Off in a quiet room, RNNoise in a loud one.
    #[default]
    Auto,
    Off,
    Rnnoise,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Theme {
    #[default]
    Dark,
    Light,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Action {
    Talk,
    Mute,
    Deafen,
    /// Show or hide the overlay.
    Overlay,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Corner {
    #[default]
    TopLeft,
    TopRight,
    BottomLeft,
    BottomRight,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Settings {
    /// Where spaces live, e.g. `https://callout.example.com`.
    pub server: String,
    pub nickname: String,
    pub theme: Theme,
    pub input: Option<String>,
    pub output: Option<String>,
    pub transmit: TransmitMode,
    /// Voice gate threshold, dBFS.
    pub threshold: f32,
    pub suppression: Suppression,
    /// Global keys by action, e.g. "Mouse 4", "F9". Missing = not bound.
    pub hotkeys: BTreeMap<Action, String>,
    /// Percent, 0..200, by nickname.
    pub volumes: BTreeMap<String, u32>,
    pub muted_people: Vec<String>,
    /// People whose soundboard I do not want to hear.
    pub muted_sounds: Vec<String>,
    /// 0..1
    pub sound_volume: f32,
    pub cues: bool,
    pub overlay: bool,
    pub overlay_corner: Corner,
    /// 0.2..1
    pub overlay_opacity: f32,
    /// Show everyone instead of only the people talking.
    pub overlay_everyone: bool,
    pub overlay_notices: bool,
    /// Go back into the last space on start.
    pub rejoin: bool,
    pub last_space: Option<String>,
    /// Newest first, at most 8.
    pub recent: Vec<String>,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            server: String::new(),
            nickname: String::new(),
            theme: Theme::Dark,
            input: None,
            output: None,
            transmit: TransmitMode::Voice,
            threshold: -50.0,
            suppression: Suppression::Auto,
            hotkeys: BTreeMap::from([(Action::Talk, "Mouse 4".into())]),
            volumes: BTreeMap::new(),
            muted_people: Vec::new(),
            muted_sounds: Vec::new(),
            sound_volume: 0.5,
            cues: true,
            overlay: true,
            overlay_corner: Corner::TopLeft,
            overlay_opacity: 0.85,
            overlay_everyone: false,
            overlay_notices: true,
            rejoin: false,
            last_space: None,
            recent: Vec::new(),
        }
    }
}

#[derive(Clone, Debug)]
pub enum Command {
    /// `target` is a space name, an invite link (`https://host/r/name`) or `callout://join?...`.
    /// A link also sets the server. Empty = make a new space with a random name.
    Join { target: String, password: String },
    Leave,
    Move(String),
    CreateChannel(String),
    Chat(String),
    Sound(String),
    ToggleMute,
    ToggleDeafen,
    /// Replaces all settings; the engine applies what changed and saves the file.
    Settings(Box<Settings>),
    /// The next key or mouse button pressed anywhere becomes this action's key. Esc cancels.
    Rebind(Action),
    RefreshDevices,
}

/// Handle to the running engine. Cheap to clone; dropping the last one ends the call.
#[derive(Clone)]
pub struct Engine {
    commands: tokio::sync::mpsc::UnboundedSender<Command>,
    state: tokio::sync::watch::Receiver<Arc<State>>,
}

impl Engine {
    pub fn send(&self, command: Command) {
        let _ = self.commands.send(command);
    }

    pub fn state(&self) -> Arc<State> {
        self.state.borrow().clone()
    }

    /// Resolves on every new snapshot. Works on any async executor.
    pub fn watch(&self) -> tokio::sync::watch::Receiver<Arc<State>> {
        self.state.clone()
    }
}

/// How to start the engine. `Default` is the real thing: the user's settings file, real devices, global hotkeys.
#[derive(Clone, Debug, Default)]
pub struct EngineConfig {
    /// Settings file to use instead of the one in the OS config folder.
    pub settings_path: Option<std::path::PathBuf>,
    /// Server to use when the settings name none, e.g. `http://localhost:8080`.
    pub default_server: Option<String>,
    /// Run without a sound card and without global hotkeys: timer threads stand in for the microphone and the
    /// speakers (see [`HeadlessAudio`]). For tests and the probe.
    pub headless: Option<HeadlessAudio>,
}

impl Engine {
    /// Starts the engine on its own threads and returns at once. It stops, and saves the settings, when the last
    /// clone of the handle is dropped.
    pub fn start(config: EngineConfig) -> anyhow::Result<Engine> {
        session::start(config)
    }
}
