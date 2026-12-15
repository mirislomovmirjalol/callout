//! Wire types of the signaling protocol (docs/protocol.md, server/protocol.go).
//!
//! Server messages are parsed leniently: unknown message types and unknown fields are ignored, and a
//! missing field falls back to its default, so a newer server never breaks an older client.

use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(default)]
pub struct PeerInfo {
    pub id: String,
    pub name: String,
    pub muted: bool,
    pub deafened: bool,
    pub ptt: bool,
    pub away: bool,
    pub color: usize,
}

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(default)]
pub struct ChannelInfo {
    pub id: String,
    pub name: String,
    pub peers: Vec<PeerInfo>,
}

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(default)]
pub struct ChatMsg {
    pub id: u64,
    pub from: String,
    pub name: String,
    pub text: String,
    pub at: i64,
}

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(default)]
pub struct IceServerInfo {
    pub urls: serde_json::Value,
    pub username: String,
    pub credential: String,
}

impl IceServerInfo {
    /// `urls` is a string or a list of strings.
    pub fn url_list(&self) -> Vec<String> {
        match &self.urls {
            serde_json::Value::String(s) => vec![s.clone()],
            serde_json::Value::Array(items) => items.iter().filter_map(|v| v.as_str().map(str::to_owned)).collect(),
            _ => Vec::new(),
        }
    }
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
pub struct SdpDesc {
    #[serde(rename = "type", default)]
    pub kind: String,
    #[serde(default)]
    pub sdp: String,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
pub struct CandidateInit {
    #[serde(default)]
    pub candidate: String,
    #[serde(rename = "sdpMid", default, skip_serializing_if = "Option::is_none")]
    pub sdp_mid: Option<String>,
    #[serde(rename = "sdpMLineIndex", default, skip_serializing_if = "Option::is_none")]
    pub sdp_mline_index: Option<i32>,
    #[serde(rename = "usernameFragment", default, skip_serializing_if = "Option::is_none")]
    pub username_fragment: Option<String>,
}

/// The payload relayed between two people: an SDP, an ICE candidate or a restart request, tagged with the
/// connection generation.
#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
pub struct SignalData {
    #[serde(rename = "gen", default)]
    pub generation: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sdp: Option<SdpDesc>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub candidate: Option<CandidateInit>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub restart: Option<bool>,
}

impl SignalData {
    pub fn sdp(kind: &str, sdp: String, generation: u32) -> Self {
        Self { generation, sdp: Some(SdpDesc { kind: kind.into(), sdp }), ..Self::default() }
    }
    pub fn candidate(candidate: CandidateInit, generation: u32) -> Self {
        Self { generation, candidate: Some(candidate), ..Self::default() }
    }
    pub fn restart(generation: u32) -> Self {
        Self { generation, restart: Some(true), ..Self::default() }
    }
}

#[derive(Clone, Debug)]
pub enum ServerMsg {
    Welcome {
        id: String,
        space: String,
        channel: String,
        locked: bool,
        channels: Vec<ChannelInfo>,
        ice_servers: Vec<IceServerInfo>,
        chat: Vec<ChatMsg>,
    },
    Space { channels: Vec<ChannelInfo> },
    Moved { channel: String },
    Signal { from: String, data: SignalData },
    Chat(ChatMsg),
    Sound { from: String, sound: String },
    Error { code: String },
    Pong,
}

#[derive(Deserialize, Default)]
#[serde(default)]
struct Raw {
    t: String,
    id: serde_json::Value,
    space: String,
    channel: String,
    locked: bool,
    channels: Vec<ChannelInfo>,
    #[serde(rename = "iceServers")]
    ice_servers: Vec<IceServerInfo>,
    chat: Vec<ChatMsg>,
    from: String,
    data: Option<SignalData>,
    code: String,
    sound: String,
    name: String,
    text: String,
    at: i64,
}

/// `None` for anything that is not a message we understand.
pub fn parse_server(raw: &str) -> Option<ServerMsg> {
    let m: Raw = serde_json::from_str(raw).ok()?;
    Some(match m.t.as_str() {
        "welcome" => ServerMsg::Welcome {
            id: m.id.as_str().unwrap_or_default().to_owned(),
            space: m.space,
            channel: m.channel,
            locked: m.locked,
            channels: m.channels,
            ice_servers: m.ice_servers,
            chat: m.chat,
        },
        "space" => ServerMsg::Space { channels: m.channels },
        "moved" => ServerMsg::Moved { channel: m.channel },
        "signal" => ServerMsg::Signal { from: m.from, data: m.data? },
        "chat" => ServerMsg::Chat(ChatMsg { id: m.id.as_u64().unwrap_or(0), from: m.from, name: m.name, text: m.text, at: m.at }),
        "sound" => ServerMsg::Sound { from: m.from, sound: m.sound },
        "error" => ServerMsg::Error { code: m.code },
        "pong" => ServerMsg::Pong,
        _ => return None,
    })
}

#[derive(Clone, Debug)]
pub enum ClientMsg {
    Join {
        space: String,
        name: String,
        password: String,
        muted: bool,
        deafened: bool,
        channel: String,
        ptt: bool,
        away: bool,
    },
    Move(String),
    CreateChannel(String),
    Signal { to: String, data: SignalData },
    State { muted: bool, deafened: bool, ptt: bool, away: bool },
    Chat(String),
    Sound(String),
    Ping,
}

impl ClientMsg {
    pub fn to_json(&self) -> String {
        use serde_json::json;
        let v = match self {
            ClientMsg::Join { space, name, password, muted, deafened, channel, ptt, away } => json!({
                "t": "join", "space": space, "name": name, "password": password,
                "muted": muted, "deafened": deafened, "channel": channel, "ptt": ptt, "away": away,
            }),
            ClientMsg::Move(channel) => json!({ "t": "move", "channel": channel }),
            ClientMsg::CreateChannel(name) => json!({ "t": "create_channel", "name": name }),
            ClientMsg::Signal { to, data } => json!({ "t": "signal", "to": to, "data": data }),
            ClientMsg::State { muted, deafened, ptt, away } => {
                json!({ "t": "state", "muted": muted, "deafened": deafened, "ptt": ptt, "away": away })
            }
            ClientMsg::Chat(text) => json!({ "t": "chat", "text": text }),
            ClientMsg::Sound(sound) => json!({ "t": "sound", "sound": sound }),
            ClientMsg::Ping => json!({ "t": "ping" }),
        };
        v.to_string()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn welcome_ignores_unknown_fields() {
        let m = parse_server(
            r#"{"t":"welcome","id":"a","space":"s","channel":"lobby","locked":true,"future":1,
            "channels":[{"id":"lobby","name":"Lobby","peers":[{"id":"a","name":"A","color":3,"extra":true}]}],
            "iceServers":[{"urls":["stun:x"]},{"urls":"turn:y","username":"u","credential":"c"}]}"#,
        );
        match m {
            Some(ServerMsg::Welcome { id, channels, ice_servers, locked, chat, .. }) => {
                assert_eq!(id, "a");
                assert!(locked);
                assert!(chat.is_empty());
                assert_eq!(channels[0].peers[0].color, 3);
                assert_eq!(ice_servers[0].url_list(), vec!["stun:x"]);
                assert_eq!(ice_servers[1].url_list(), vec!["turn:y"]);
            }
            other => panic!("{other:?}"),
        }
    }

    #[test]
    fn unknown_and_broken_messages_are_dropped() {
        assert!(parse_server(r#"{"t":"from_the_future"}"#).is_none());
        assert!(parse_server("not json").is_none());
        assert!(parse_server(r#"{"t":"signal","from":"x"}"#).is_none());
    }

    #[test]
    fn signal_shapes_match_chrome() {
        let m = parse_server(
            r#"{"t":"signal","from":"p","data":{"candidate":{"candidate":"candidate:1 1 udp 1 1.2.3.4 5 typ host","sdpMid":"0","sdpMLineIndex":0,"usernameFragment":"u"},"gen":2}}"#,
        );
        let Some(ServerMsg::Signal { data, .. }) = m else { panic!() };
        assert_eq!(data.generation, 2);
        assert_eq!(data.candidate.unwrap().sdp_mline_index, Some(0));
        let out = serde_json::to_value(SignalData::restart(4)).unwrap();
        assert_eq!(out, serde_json::json!({"gen":4,"restart":true}));
    }

    #[test]
    fn chat_message() {
        let Some(ServerMsg::Chat(c)) = parse_server(r#"{"t":"chat","id":7,"from":"a","name":"A","text":"hi","at":5}"#) else { panic!() };
        assert_eq!((c.id, c.text.as_str(), c.at), (7, "hi", 5));
    }
}
