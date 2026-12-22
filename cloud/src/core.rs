//! Pure signaling logic, a port of `server/{hub,space,names,protocol}.go`.
//!
//! Nothing in here touches the Workers runtime, so it is unit-tested natively
//! with `cargo test`. The Durable Object in `space.rs` loads the members from
//! the hibernating WebSocket attachments, calls into this module, then applies
//! the returned [`Out`] messages.

use serde::{Deserialize, Serialize};
use serde_json::value::RawValue;

pub const MAX_PEERS_PER_CHANNEL: usize = 10;
pub const MAX_PEERS_PER_SPACE: usize = 40;
pub const MAX_CHANNELS: usize = 12;
pub const MAX_NAME_LEN: usize = 24;
/// Length of the people palette in shared/tokens.json.
pub const MAX_PERSON_COLORS: u32 = 10;
pub const MAX_CHAT_LEN: usize = 500;
pub const MAX_CHAT_HISTORY: usize = 50;
/// A squad keeps more: its room is permanent.
pub const MAX_SQUAD_CHAT_HISTORY: usize = 200;
pub const MAX_PASSWORD_LEN: usize = 128;
/// Same read limit as the Go server (64 KiB per frame).
pub const MAX_FRAME_BYTES: usize = 64 << 10;
/// A `game` message from a member: at most this big, at most `GAME_PER_SEC` a second per member.
pub const GAME_MAX_BYTES: usize = 2048;
pub const GAME_PER_SEC: f64 = 4.0;

/// The `game` message other members get: the sender's JSON object with `from` set to the sender's member id.
/// `None` when it is too big or not a JSON object with `"t":"game"`.
pub fn game_relay(raw: &[u8], from: &str) -> Option<String> {
    if raw.len() > GAME_MAX_BYTES {
        return None;
    }
    let mut v: serde_json::Value = serde_json::from_slice(raw).ok()?;
    let o = v.as_object_mut().filter(|o| o.get("t").and_then(|t| t.as_str()) == Some("game"))?;
    o.insert("from".into(), from.into());
    serde_json::to_string(&v).ok()
}
pub const DEFAULT_CHANNEL: &str = "lobby";

/// A new space starts with the Lobby only; every other channel is made by somebody (`create_channel`).
const DEFAULT_CHANNELS: [(&str, &str); 1] = [("lobby", "Lobby")];

/// The look a person or room can choose (same names as the account API, `api::squads::look`).
pub const GLYPHS: [&str; 8] = ["bolt", "moon", "flame", "leaf", "star", "crown", "ghost", "wave"];

/// A glyph name the server knows, else `None` (anything else in a `join` is ignored).
pub fn clean_glyph(s: Option<&str>) -> Option<String> {
    s.filter(|g| GLYPHS.contains(g)).map(String::from)
}

/// Error codes sent as `{"t":"error","code":...}`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Code {
    BadRequest,
    BadPassword,
    SpaceFull,
    ChannelFull,
    AlreadyJoined,
    TooManyChannels,
    SlowDown,
    /// Phone: the pairing code is unknown, used, expired or from another space.
    DeckExpired,
    /// Phone: the deck token is unknown, revoked, or its PC is gone.
    DeckInvalid,
    /// Phone: this PC already has two phones.
    DeckFull,
    /// Squad rooms: the socket is not a signed-in member of the squad.
    NotMember,
    /// Squad rooms: a host-only action from somebody who is not the host (or a bad target).
    Forbidden,
}

impl Code {
    pub fn as_str(self) -> &'static str {
        match self {
            Code::BadRequest => "bad_request",
            Code::BadPassword => "bad_password",
            Code::SpaceFull => "space_full",
            Code::ChannelFull => "channel_full",
            Code::AlreadyJoined => "already_joined",
            Code::TooManyChannels => "too_many_channels",
            Code::SlowDown => "slow_down",
            Code::DeckExpired => "deck_expired",
            Code::DeckInvalid => "deck_invalid",
            Code::DeckFull => "deck_full",
            Code::NotMember => "not_member",
            Code::Forbidden => "forbidden",
        }
    }
}

/// A message from the browser. Every field is optional, like Go's zero values.
#[derive(Deserialize, Default, Debug)]
pub struct In {
    #[serde(default)]
    pub t: Option<String>,
    #[serde(default)]
    pub space: Option<String>,
    /// Legacy alias for `space`.
    #[serde(default)]
    pub room: Option<String>,
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub password: Option<String>,
    #[serde(default)]
    pub channel: Option<String>,
    #[serde(default)]
    pub to: Option<String>,
    #[serde(default)]
    pub data: Option<Box<RawValue>>,
    #[serde(default)]
    pub muted: Option<bool>,
    #[serde(default)]
    pub deafened: Option<bool>,
    #[serde(default)]
    pub ptt: Option<bool>,
    #[serde(default)]
    pub away: Option<bool>,
    /// `join`: the colour this person would like, used when nobody in the space has it.
    #[serde(default)]
    pub color: Option<u32>,
    /// `join`: the glyph this person picked (one of `GLYPHS`; anything else is ignored).
    #[serde(default)]
    pub glyph: Option<String>,
    #[serde(default)]
    pub text: Option<String>,
    #[serde(default)]
    pub sound: Option<String>,
    /// `deck_cmd`: what the phone wants.
    #[serde(default)]
    pub action: Option<String>,
    #[serde(default)]
    pub args: Option<Box<RawValue>>,
    /// `deck_restore`: the tokens a reconnected PC gives back.
    #[serde(default)]
    pub tokens: Option<Vec<String>>,
    /// Squad rooms, `lock`: host only.
    #[serde(default)]
    pub locked: Option<bool>,
    /// `chat` and `vote`. Any JSON: a wrong type must not drop the whole message.
    #[serde(default)]
    pub cid: Option<serde_json::Value>,
    #[serde(default)]
    pub kind: Option<serde_json::Value>,
    #[serde(default)]
    pub d: Option<serde_json::Value>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
pub struct Peer {
    pub id: String,
    pub name: String,
    pub muted: bool,
    pub deafened: bool,
    pub ptt: bool,
    pub away: bool,
    /// Teammate colour index: the lowest one free in the space when they joined.
    pub color: u32,
    /// The glyph this person chose when joining, if any.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub glyph: Option<String>,
    /// The signed-in account behind this peer, set only by the server from a verified session. Guests have none.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub uid: Option<String>,
    /// The squad's host (squad rooms only).
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub host: bool,
}

/// Token bucket: up to `burst` messages at once, refilled at one per `every_ms`.
/// The zero value is a full bucket.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
pub struct Bucket {
    used: f64,
    last: f64,
}

impl Bucket {
    pub fn take(&mut self, now_ms: f64, burst: f64, every_ms: f64) -> bool {
        self.used = (self.used - (now_ms - self.last) / every_ms).max(0.0);
        self.last = now_ms;
        if self.used + 1.0 > burst {
            return false;
        }
        self.used += 1.0;
        true
    }
}

/// One chat message, as stored and as sent.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
pub struct ChatMsg {
    pub t: String,
    pub id: u64,
    pub from: String,
    pub name: String,
    pub text: String,
    pub at: u64,
    // The three below are newer than stored history: every one of them may be missing.
    /// The sender's own id for the message, echoed so it can tell its send arrived.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cid: Option<String>,
    /// `None` for typed text, else one of word, poll, pick, coin, replay. `text` stays readable.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub kind: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub d: Option<ChatData>,
}

/// What a kind of chat message carries beside its text.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq, Eq)]
pub struct ChatData {
    /// word, pick: the person.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub to: Option<String>,
    #[serde(rename = "toName", default, skip_serializing_if = "Option::is_none")]
    pub to_name: Option<String>,
    #[serde(rename = "toColor", default, skip_serializing_if = "Option::is_none")]
    pub to_color: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub word: Option<String>,
    /// coin
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub side: Option<String>,
    /// replay
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub secs: Option<u32>,
    /// poll: eco, force.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub votes: Option<Vec<Vec<Voter>>>,
    /// poll: server clock, unix ms.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub until: Option<u64>,
    /// poll: ms left when this was sent.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub left: Option<u64>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
pub struct Voter {
    pub id: String,
    pub name: String,
    pub color: u32,
}

pub const POLL_MS: u64 = 15_000;
/// A vote sent just before the end still counts.
pub const POLL_GRACE_MS: u64 = 1_500;
const CHAT_WORDS: [&str; 6] = ["ns", "nt", "gg", "wp", "ty", "clutch"];

/// The client's message id, or `None` when it sent none or something else.
fn clean_cid(v: Option<&serde_json::Value>) -> Option<String> {
    let s = v?.as_str()?;
    ((1..=36).contains(&s.len()) && s.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-')).then(|| s.to_string())
}

impl ChatMsg {
    /// As sent now: a poll says how long it has left (clients' clocks do not agree with ours).
    fn wire(&self, now_ms: u64) -> ChatMsg {
        let mut m = self.clone();
        if let Some(d) = m.d.as_mut() {
            d.left = d.until.map(|u| u.saturating_sub(now_ms));
        }
        m
    }
}

/// The error for a refused message. A refused `chat` says which one by its `cid`.
pub fn error_for(code: Code, m: &In) -> String {
    match clean_cid(m.cid.as_ref()).filter(|_| m.t.as_deref() == Some("chat")) {
        Some(cid) => format!(r#"{{"t":"error","code":"{}","cid":"{cid}"}}"#, code.as_str()),
        None => error_msg(code),
    }
}

/// The last `MAX_CHAT_HISTORY` messages (oldest first) and the id counter.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq, Eq)]
pub struct Chat {
    pub seq: u64,
    pub msgs: Vec<ChatMsg>,
}

/// One person in a space. Persisted as the WebSocket attachment.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Member {
    pub peer: Peer,
    pub channel: String,
    /// Entry order inside the space: higher means later.
    pub seq: u64,
    #[serde(default)]
    pub chat_bucket: Bucket,
    #[serde(default)]
    pub sound_bucket: Bucket,
    /// Phone deck credentials, set once the PC asked for a pairing code (see `deck.rs`).
    #[serde(default)]
    pub deck: Option<deck::DeckAuth>,
    /// Verified account of this connection and its squad role. Never taken from a client message.
    #[serde(default)]
    pub acct: Option<Acct>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
pub struct Acct {
    pub uid: String,
    pub host: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
pub struct ChannelDef {
    pub id: String,
    pub name: String,
}

/// What must survive hibernation besides the members: the password and the channel list.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
pub struct Meta {
    pub password: String,
    pub channels: Vec<ChannelDef>,
}

impl Meta {
    pub fn new(password: &str) -> Meta {
        Meta {
            password: password.to_string(),
            channels: DEFAULT_CHANNELS
                .iter()
                .map(|(id, name)| ChannelDef { id: id.to_string(), name: name.to_string() })
                .collect(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Target {
    One(String),
    /// Everyone in the space, the sender included.
    All,
    /// Everyone in the space except this id.
    AllBut(String),
    /// Everyone currently in this channel.
    Channel(String),
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Out {
    pub to: Target,
    pub text: String,
}

/// A space: its members and (while it has members) its meta.
#[derive(Debug, Default)]
pub struct Space {
    pub meta: Option<Meta>,
    pub members: Vec<Member>,
    pub chat: Chat,
    /// Set when `meta` changed and must be written to storage.
    pub meta_dirty: bool,
    /// Set when `chat` changed and must be written to storage.
    pub chat_dirty: bool,
    /// Set by the Durable Object before `join` for a signed-in connection.
    pub join_account: Option<Acct>,
    /// A squad room: channels and chat survive an empty room, access is by membership (no password).
    pub permanent: bool,
}

impl Space {
    pub fn new(meta: Option<Meta>, chat: Chat, members: Vec<Member>) -> Space {
        Space { meta, members, chat, meta_dirty: false, chat_dirty: false, join_account: None, permanent: false }
    }

    fn history_cap(&self) -> usize {
        if self.permanent { MAX_SQUAD_CHAT_HISTORY } else { MAX_CHAT_HISTORY }
    }

    /// The colour asked for when it is free, else the lowest free one.
    fn pick_color(&self, want: Option<u32>) -> u32 {
        match want {
            Some(c) if c < MAX_PERSON_COLORS && !self.members.iter().any(|m| m.peer.color == c) => c,
            _ => self.free_color(),
        }
    }

    /// The lowest colour index nobody in the space has.
    fn free_color(&self) -> u32 {
        (0..).find(|c| !self.members.iter().any(|m| m.peer.color == *c)).unwrap()
    }

    fn channel_count(&self, id: &str) -> usize {
        self.members.iter().filter(|m| m.channel == id).count()
    }

    fn me(&self, id: &str) -> Option<usize> {
        self.members.iter().position(|m| m.id() == id)
    }

    fn next_seq(&self, now_ms: u64) -> u64 {
        let max = self.members.iter().map(|m| m.seq).max().unwrap_or(0);
        now_ms.max(max + 1)
    }

    /// Full channel list as sent in `welcome` and `space`.
    pub fn snapshot(&self) -> serde_json::Value {
        let Some(meta) = &self.meta else { return serde_json::json!([]) };
        let channels: Vec<_> = meta
            .channels
            .iter()
            .map(|ch| {
                let mut peers: Vec<&Member> = self.members.iter().filter(|m| m.channel == ch.id).collect();
                peers.sort_by_key(|m| m.seq);
                let peers: Vec<&Peer> = peers.into_iter().map(|m| &m.peer).collect();
                serde_json::json!({ "id": ch.id, "name": ch.name, "peers": peers })
            })
            .collect();
        serde_json::Value::Array(channels)
    }

    fn snapshot_msg(&self) -> Out {
        Out {
            to: Target::All,
            text: serde_json::json!({ "t": "space", "channels": self.snapshot() }).to_string(),
        }
    }

    fn find_channel(&self, id: &str) -> Option<&ChannelDef> {
        self.meta.as_ref()?.channels.iter().find(|c| c.id == id)
    }

    /// Handle `join`. `id` is the freshly generated id for this connection.
    /// On success the new member is in `self.members`.
    pub fn join(&mut self, id: &str, m: &In, ice: &serde_json::Value, now_ms: u64) -> Result<Vec<Out>, Code> {
        let space_name = join_space_name(m).ok_or(Code::BadRequest)?;
        let name = clean_name(m.name.as_deref().unwrap_or(""));
        let password = m.password.as_deref().unwrap_or("");
        if name.is_empty() || password.len() > MAX_PASSWORD_LEN {
            return Err(Code::BadRequest);
        }
        let mut want = lower_trim(m.channel.as_deref().unwrap_or(""));
        if want.is_empty() {
            want = DEFAULT_CHANNEL.to_string();
        }

        // A space exists only while it has members; the first joiner sets the password.
        let created = if self.permanent { self.meta.is_none() } else { self.members.is_empty() || self.meta.is_none() };
        let password = if self.permanent { "" } else { password };
        if created {
            self.members.clear();
            if !self.permanent {
                self.chat = Chat::default();
            }
            self.meta = Some(Meta::new(password));
        } else if self.meta.as_ref().is_some_and(|me| !me.password.is_empty() && me.password != password) {
            return Err(Code::BadPassword);
        }
        let result = self.join_inner(id, m, &space_name, name, want, ice, now_ms);
        if created {
            if result.is_ok() {
                self.meta_dirty = true;
            } else {
                self.meta = None;
            }
        }
        result
    }

    #[allow(clippy::too_many_arguments)]
    fn join_inner(
        &mut self,
        id: &str,
        m: &In,
        space_name: &str,
        name: String,
        want: String,
        ice: &serde_json::Value,
        now_ms: u64,
    ) -> Result<Vec<Out>, Code> {
        if self.members.len() >= MAX_PEERS_PER_SPACE {
            return Err(Code::SpaceFull);
        }
        // Unknown or removed channel: fall back to the lobby.
        let ch = if self.find_channel(&want).is_some() { want } else { DEFAULT_CHANNEL.to_string() };
        if self.channel_count(&ch) >= MAX_PEERS_PER_CHANNEL {
            return Err(Code::ChannelFull);
        }
        let seq = self.next_seq(now_ms);
        let color = self.pick_color(m.color);
        self.members.push(Member {
            peer: Peer {
                id: id.to_string(),
                name,
                muted: m.muted.unwrap_or(false),
                deafened: m.deafened.unwrap_or(false),
                ptt: m.ptt.unwrap_or(false),
                away: m.away.unwrap_or(false),
                color,
                glyph: clean_glyph(m.glyph.as_deref()),
                uid: self.join_account.as_ref().map(|a| a.uid.clone()),
                host: self.join_account.as_ref().is_some_and(|a| a.host),
            },
            channel: ch.clone(),
            seq,
            chat_bucket: Bucket::default(),
            sound_bucket: Bucket::default(),
            deck: None,
            acct: self.join_account.clone(),
        });
        let channels = self.snapshot();
        let welcome = serde_json::json!({
            "t": "welcome",
            "id": id,
            "space": space_name,
            "channel": ch,
            "locked": self.meta.as_ref().is_some_and(|me| !me.password.is_empty()),
            "channels": channels,
            "iceServers": ice,
            "chat": self.chat.msgs.iter().map(|m| m.wire(now_ms)).collect::<Vec<_>>(),
        });
        Ok(vec![
            Out { to: Target::One(id.to_string()), text: welcome.to_string() },
            Out {
                to: Target::AllBut(id.to_string()),
                text: serde_json::json!({ "t": "space", "channels": channels }).to_string(),
            },
        ])
    }

    /// A member's socket closed. Returns the snapshot broadcast (empty if the space is now empty).
    pub fn leave(&mut self, id: &str) -> Vec<Out> {
        let Some(i) = self.me(id) else { return vec![] };
        self.members.remove(i);
        if self.members.is_empty() {
            if !self.permanent {
                self.meta = None; // custom channels go with the space
            }
            self.tidy_empty();
            return vec![];
        }
        vec![self.snapshot_msg()]
    }

    /// A squad room is permanent, so the channels people made would pile up for good: when nobody is left, only the
    /// Lobby stays (the chat stays too). A no-op for a room with people in it, for a link space (it is dropped whole)
    /// and for a room that already has just the Lobby. Safe to call again.
    pub fn tidy_empty(&mut self) {
        if !self.permanent || !self.members.is_empty() {
            return;
        }
        let Some(me) = self.meta.as_mut() else { return };
        let lobby_only = me.channels.len() == DEFAULT_CHANNELS.len() && me.channels.iter().zip(DEFAULT_CHANNELS).all(|(c, (id, _))| c.id == id);
        if !lobby_only {
            me.channels = DEFAULT_CHANNELS.iter().map(|(id, name)| ChannelDef { id: id.to_string(), name: name.to_string() }).collect();
            self.meta_dirty = true;
        }
    }

    /// Handle every message except `join` and `leave` from member `id`.
    /// `joined` is false for connections that have not joined (their `id` is "").
    pub fn handle(&mut self, id: &str, m: &In, now_ms: u64) -> Result<Vec<Out>, Code> {
        let joined = self.me(id).is_some();
        match m.t.as_deref().unwrap_or("") {
            "move" => {
                if !joined {
                    return Err(Code::BadRequest);
                }
                self.do_move(id, m.channel.as_deref().unwrap_or(""), now_ms)
            }
            "create_channel" => {
                let name = clean_name(m.name.as_deref().unwrap_or(""));
                if name.is_empty() || !joined {
                    return Err(Code::BadRequest);
                }
                self.create_channel(id, &name, now_ms)
            }
            "chat" => self.send_chat(id, m, now_ms),
            "vote" => self.vote(id, m.d.as_ref(), now_ms),
            "sound" => self.play_sound(id, m.sound.as_deref().unwrap_or(""), now_ms),
            "signal" => Ok(self.relay(id, m)),
            "state" => Ok(self.set_state(id, m)),
            _ => Ok(vec![]),
        }
    }

    /// Store a message and show it to the whole space, the sender included.
    fn send_chat(&mut self, id: &str, m: &In, now_ms: u64) -> Result<Vec<Out>, Code> {
        let text = clean_line(m.text.as_deref().unwrap_or(""), MAX_CHAT_LEN);
        if text.is_empty() {
            return Ok(vec![]);
        }
        let cid = clean_cid(m.cid.as_ref());
        let kind = match &m.kind {
            None => None,
            Some(v) => match v.as_str() {
                Some("") => None,
                Some(k) => Some(k.to_string()),
                None => return Err(Code::BadRequest),
            },
        };
        let Some(i) = self.me(id) else { return Err(Code::BadRequest) };
        if !self.members[i].chat_bucket.take(now_ms as f64, 6.0, 1000.0) {
            return Err(Code::SlowDown);
        }
        // A retry of a message that did arrive: tell the sender again, store nothing.
        if let Some(cid) = &cid {
            let name = &self.members[i].peer.name;
            if let Some(old) = self.chat.msgs.iter().find(|x| x.cid.as_ref() == Some(cid) && &x.name == name) {
                return Ok(vec![Out { to: Target::One(id.to_string()), text: serde_json::to_string(&old.wire(now_ms)).unwrap() }]);
            }
        }
        let d = match &kind {
            None => None,
            Some(kind) => Some(self.chat_kind(kind, m.d.as_ref(), now_ms)?),
        };
        self.chat.seq += 1;
        let msg = ChatMsg {
            t: "chat".into(),
            id: self.chat.seq,
            from: id.to_string(),
            name: self.members[i].peer.name.clone(),
            text,
            at: now_ms,
            cid,
            kind,
            d,
        };
        if self.chat.msgs.len() >= self.history_cap() {
            self.chat.msgs.remove(0);
        }
        let out = Out { to: Target::All, text: serde_json::to_string(&msg.wire(now_ms)).unwrap() };
        self.chat.msgs.push(msg);
        self.chat_dirty = true;
        Ok(vec![out])
    }

    /// Check a kind and its payload and build what is stored. The server never picks a result.
    fn chat_kind(&self, kind: &str, d: Option<&serde_json::Value>, now_ms: u64) -> Result<ChatData, Code> {
        let field = |k: &str| d.and_then(|d| d.get(k));
        let text = |k: &str| field(k).and_then(|v| v.as_str()).unwrap_or("");
        let person = |mut out: ChatData| {
            let p = self.me(text("to")).map(|i| &self.members[i].peer).ok_or(Code::BadRequest)?;
            out.to = Some(p.id.clone());
            out.to_name = Some(p.name.clone());
            out.to_color = Some(p.color);
            Ok(out)
        };
        match kind {
            "word" if CHAT_WORDS.contains(&text("word")) => person(ChatData { word: Some(text("word").into()), ..Default::default() }),
            "pick" => person(ChatData::default()),
            "coin" if matches!(text("side"), "CT" | "T") => Ok(ChatData { side: Some(text("side").into()), ..Default::default() }),
            "replay" => {
                let secs = field("secs").and_then(|v| v.as_u64()).filter(|s| (1..=10).contains(s)).ok_or(Code::BadRequest)?;
                Ok(ChatData { secs: Some(secs as u32), ..Default::default() })
            }
            // One poll at a time.
            "poll" if self.chat.msgs.iter().any(|m| m.d.as_ref().and_then(|d| d.until).is_some_and(|u| u > now_ms)) => Err(Code::SlowDown),
            "poll" => Ok(ChatData { votes: Some(vec![vec![], vec![]]), until: Some(now_ms + POLL_MS), ..Default::default() }),
            _ => Err(Code::BadRequest),
        }
    }

    /// Put the sender on one side of an open poll (one vote each, and it can be changed).
    fn vote(&mut self, id: &str, d: Option<&serde_json::Value>, now_ms: u64) -> Result<Vec<Out>, Code> {
        let poll = d.and_then(|d| d.get("poll")).and_then(|v| v.as_u64()).ok_or(Code::BadRequest)?;
        let option = d.and_then(|d| d.get("option")).and_then(|v| v.as_u64()).filter(|o| *o <= 1).ok_or(Code::BadRequest)? as usize;
        let Some(i) = self.me(id) else { return Err(Code::BadRequest) };
        let open = |m: &ChatMsg| m.id == poll && m.d.as_ref().and_then(|d| d.until).is_some_and(|u| now_ms <= u + POLL_GRACE_MS);
        let Some(at) = self.chat.msgs.iter().position(open) else { return Ok(vec![]) };
        if !self.members[i].chat_bucket.take(now_ms as f64, 6.0, 1000.0) {
            return Err(Code::SlowDown);
        }
        let me = &self.members[i].peer;
        let members = &self.members;
        let Some(d) = self.chat.msgs[at].d.as_mut() else { return Ok(vec![]) };
        let until = d.until.unwrap_or(0);
        let Some(votes) = d.votes.as_mut().filter(|v| v.len() == 2) else { return Ok(vec![]) };
        for side in votes.iter_mut() {
            // Somebody who reconnected has a new id: their old vote goes.
            side.retain(|v| v.id != id && !(v.name == me.name && !members.iter().any(|m| m.id() == v.id)));
        }
        votes[option].push(Voter { id: id.to_string(), name: me.name.clone(), color: me.color });
        let text = serde_json::json!({ "t": "poll", "id": poll, "votes": votes, "left": until.saturating_sub(now_ms) }).to_string();
        self.chat_dirty = true;
        Ok(vec![Out { to: Target::All, text }])
    }

    /// Tell everyone in the sender's channel (the sender too) to play a built-in clip.
    fn play_sound(&mut self, id: &str, sound: &str, now_ms: u64) -> Result<Vec<Out>, Code> {
        let ok = (1..=24).contains(&sound.len())
            && sound.bytes().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'-');
        if !ok {
            return Err(Code::BadRequest);
        }
        let Some(i) = self.me(id) else { return Err(Code::BadRequest) };
        if !self.members[i].sound_bucket.take(now_ms as f64, 3.0, 2000.0) {
            return Err(Code::SlowDown);
        }
        Ok(vec![Out {
            to: Target::Channel(self.members[i].channel.clone()),
            text: serde_json::json!({ "t": "sound", "from": id, "sound": sound }).to_string(),
        }])
    }

    fn enter(&mut self, id: &str, channel: &str, now_ms: u64) -> Vec<Out> {
        let seq = self.next_seq(now_ms);
        if let Some(i) = self.me(id) {
            self.members[i].channel = channel.to_string();
            self.members[i].seq = seq;
        }
        vec![
            Out {
                to: Target::One(id.to_string()),
                text: serde_json::json!({ "t": "moved", "channel": channel }).to_string(),
            },
            self.snapshot_msg(),
        ]
    }

    fn do_move(&mut self, id: &str, raw: &str, now_ms: u64) -> Result<Vec<Out>, Code> {
        let target = lower_trim(raw);
        if self.find_channel(&target).is_none() {
            return Err(Code::BadRequest);
        }
        let cur = self.members[self.me(id).unwrap()].channel.clone();
        if cur == target {
            return Ok(vec![]);
        }
        if self.channel_count(&target) >= MAX_PEERS_PER_CHANNEL {
            return Err(Code::ChannelFull);
        }
        Ok(self.enter(id, &target, now_ms))
    }

    fn create_channel(&mut self, id: &str, name: &str, now_ms: u64) -> Result<Vec<Out>, Code> {
        let cur = self.members[self.me(id).unwrap()].channel.clone();
        let lname = name.to_lowercase();
        // Creating a channel whose name already exists just goes there.
        let existing = self
            .meta
            .as_ref()
            .and_then(|me| me.channels.iter().find(|c| c.name.to_lowercase() == lname))
            .map(|c| c.id.clone());
        if let Some(ch) = existing {
            if ch == cur {
                return Ok(vec![]);
            }
            if self.channel_count(&ch) >= MAX_PEERS_PER_CHANNEL {
                return Err(Code::ChannelFull);
            }
            return Ok(self.enter(id, &ch, now_ms));
        }
        let mut count = self.meta.as_ref().map_or(0, |me| me.channels.len());
        if count >= MAX_CHANNELS {
            // At the limit: reclaim channels somebody made and nobody is in (never the Lobby).
            let occupied: Vec<String> = self.members.iter().map(|m| m.channel.clone()).collect();
            if let Some(me) = self.meta.as_mut() {
                me.channels.retain(|c| c.id == DEFAULT_CHANNEL || occupied.contains(&c.id));
                count = me.channels.len();
            }
            if count >= MAX_CHANNELS {
                return Err(Code::TooManyChannels);
            }
            self.meta_dirty = true;
        }
        let mut base = channel_slug(name);
        if base.is_empty() {
            base = "channel".to_string();
        }
        let mut new_id = base.clone();
        let mut i = 2;
        while self.find_channel(&new_id).is_some() {
            new_id = format!("{base}-{i}");
            i += 1;
        }
        if let Some(me) = self.meta.as_mut() {
            me.channels.push(ChannelDef { id: new_id.clone(), name: name.to_string() });
        }
        self.meta_dirty = true;
        Ok(self.enter(id, &new_id, now_ms))
    }

    /// Forward a WebRTC signal, but only between members of the same channel.
    fn relay(&self, id: &str, m: &In) -> Vec<Out> {
        let Some(data) = &m.data else { return vec![] };
        let Some(me) = self.me(id).map(|i| &self.members[i]) else { return vec![] };
        let to = m.to.as_deref().unwrap_or("");
        let Some(target) = self.members.iter().find(|p| p.id() == to) else { return vec![] };
        if target.channel != me.channel {
            return vec![];
        }
        #[derive(Serialize)]
        struct Signal<'a> {
            t: &'a str,
            from: &'a str,
            data: &'a RawValue,
        }
        let text = serde_json::to_string(&Signal { t: "signal", from: id, data }).unwrap_or_default();
        vec![Out { to: Target::One(to.to_string()), text }]
    }

    fn set_state(&mut self, id: &str, m: &In) -> Vec<Out> {
        let Some(i) = self.me(id) else { return vec![] };
        let p = &mut self.members[i].peer;
        p.muted = m.muted.unwrap_or(false);
        p.deafened = m.deafened.unwrap_or(false);
        if let Some(v) = m.ptt {
            p.ptt = v;
        }
        if let Some(v) = m.away {
            p.away = v;
        }
        vec![self.snapshot_msg()]
    }
}

impl Member {
    pub fn id(&self) -> &str {
        &self.peer.id
    }
}

pub fn error_msg(code: Code) -> String {
    format!(r#"{{"t":"error","code":"{}"}}"#, code.as_str())
}

fn lower_trim(s: &str) -> String {
    s.trim().to_lowercase()
}

/// `^[a-z0-9][a-z0-9-]{0,39}$`
pub fn valid_space(s: &str) -> bool {
    let b = s.as_bytes();
    if b.is_empty() || b.len() > 40 {
        return false;
    }
    (b[0].is_ascii_lowercase() || b[0].is_ascii_digit())
        && b.iter().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || *c == b'-')
}

/// The normalized, validated space a `join` asks for (`space`, or the legacy `room`).
pub fn join_space_name(m: &In) -> Option<String> {
    let raw = m.space.as_deref().filter(|s| !s.is_empty()).or(m.room.as_deref()).unwrap_or("");
    let s = lower_trim(raw);
    valid_space(&s).then_some(s)
}

pub fn clean_name(s: &str) -> String {
    clean_line(s, MAX_NAME_LEN)
}

/// Trim, drop control and text-direction override characters (newline and tab become
/// spaces), cut to `max` characters, trim again.
pub fn clean_line(s: &str, max: usize) -> String {
    let s: String = s
        .chars()
        .filter_map(|c| match c as u32 {
            0x0a | 0x09 => Some(' '),
            n if n < 32 || (127..160).contains(&n) || (0x202a..=0x202e).contains(&n) || (0x2066..=0x2069).contains(&n) => None,
            _ => Some(c),
        })
        .collect();
    let s = s.trim();
    if s.chars().count() > max {
        return s.chars().take(max).collect::<String>().trim().to_string();
    }
    s.to_string()
}

/// Turn a display name into a url-safe channel id ("" if nothing usable is left).
pub fn channel_slug(name: &str) -> String {
    let mut out = String::new();
    let mut dash = false;
    for c in name.to_lowercase().chars() {
        if c.is_ascii_lowercase() || c.is_ascii_digit() {
            if dash && !out.is_empty() {
                out.push('-');
            }
            dash = false;
            out.push(c);
        } else {
            dash = true;
        }
    }
    let mut s = out;
    if s.len() > 24 {
        s.truncate(24);
    }
    s.trim_matches('-').to_string()
}

pub mod clip;
pub mod deck;
pub mod gsi;
pub mod tac;

#[cfg(test)]
mod tests;
