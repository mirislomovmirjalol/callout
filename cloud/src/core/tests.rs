//! Ports of the cases in `server/hub_test.go` that exercise protocol behaviour.

use super::*;
use serde_json::{json, Value};

struct Sim {
    space: Space,
    next: u32,
}

impl Sim {
    fn new() -> Sim {
        Sim { space: Space::default(), next: 0 }
    }

    fn parse(v: Value) -> In {
        serde_json::from_value(v).unwrap()
    }

    /// Join with defaults; returns (id, outs) or the error code.
    fn try_join(&mut self, extra: Value) -> Result<(String, Vec<Out>), Code> {
        self.next += 1;
        let id = format!("id{}", self.next);
        let mut m = json!({"t":"join","space":"s","name":"N","password":"","muted":false,"deafened":false});
        for (k, v) in extra.as_object().unwrap() {
            m[k] = v.clone();
        }
        let outs = self.space.join(&id, &Self::parse(m), &json!([]), 1_000 + self.next as u64)?;
        Ok((id, outs))
    }

    fn join(&mut self, name: &str) -> String {
        self.try_join(json!({ "name": name })).unwrap().0
    }

    fn send(&mut self, id: &str, v: Value) -> Result<Vec<Out>, Code> {
        self.next += 1;
        self.space.handle(id, &Self::parse(v), 1_000 + self.next as u64)
    }

    fn view(&self) -> Value {
        self.space.snapshot()
    }

    fn peers_in(&self, ch: &str) -> Vec<String> {
        self.view()
            .as_array()
            .unwrap()
            .iter()
            .find(|c| c["id"] == ch)
            .map(|c| c["peers"].as_array().unwrap().iter().map(|p| p["id"].as_str().unwrap().to_string()).collect())
            .unwrap_or_default()
    }
}

fn texts(outs: &[Out], t: &str) -> Vec<Value> {
    outs.iter().map(|o| serde_json::from_str::<Value>(&o.text).unwrap()).filter(|v| v["t"] == t).collect()
}

#[test]
fn join_welcome_and_snapshot() {
    let mut s = Sim::new();
    let (a, outs) = s.try_join(json!({ "name": "Alice" })).unwrap();
    let w = &texts(&outs, "welcome")[0];
    assert_eq!(w["channel"], "lobby");
    assert_eq!(w["space"], "s");
    assert_eq!(w["locked"], false);
    assert_eq!(w["id"], a.as_str());
    let order: Vec<_> = w["channels"].as_array().unwrap().iter().map(|c| c["id"].as_str().unwrap()).collect();
    assert_eq!(order, ["lobby", "team-1", "team-2", "afk"]);
    assert_eq!(w["channels"][1]["name"], "Team 1");
    assert_eq!(w["channels"][3]["name"], "AFK");
    let p = &w["channels"][0]["peers"][0];
    for k in ["id", "name", "muted", "deafened", "ptt", "away"] {
        assert!(p.get(k).is_some(), "peer lacks {k}");
    }
    assert_eq!(p["name"], "Alice");
    assert_eq!(w["channels"][1]["peers"].as_array().unwrap().len(), 0);

    // Second joiner: the welcome goes to them, a snapshot to everyone else.
    let (b, outs) = s.try_join(json!({ "name": "Bob", "muted": true })).unwrap();
    assert_eq!(outs[0].to, Target::One(b.clone()));
    assert_eq!(outs[1].to, Target::AllBut(b.clone()));
    let v = s.view();
    assert_eq!(v[0]["peers"][1]["name"], "Bob");
    assert_eq!(v[0]["peers"][1]["muted"], true);
}

#[test]
fn legacy_room_key_and_bad_requests() {
    let mut s = Sim::new();
    let (_, outs) = s.try_join(json!({ "space": "", "room": "oldstyle", "name": "Al" })).unwrap();
    assert_eq!(texts(&outs, "welcome")[0]["space"], "oldstyle");

    let mut s = Sim::new();
    assert_eq!(s.try_join(json!({ "space": "Bad Name!" })).unwrap_err(), Code::BadRequest);
    assert_eq!(s.try_join(json!({ "name": "   " })).unwrap_err(), Code::BadRequest);
    assert_eq!(s.try_join(json!({ "space": "-lead" })).unwrap_err(), Code::BadRequest);
    assert_eq!(s.try_join(json!({ "space": "x".repeat(41) })).unwrap_err(), Code::BadRequest);
    assert!(s.try_join(json!({ "space": "x".repeat(40) })).is_ok());
    assert_eq!(s.try_join(json!({ "password": "p".repeat(129) })).unwrap_err(), Code::BadRequest);
    // Upper case and padding are normalised.
    let (_, outs) = Sim::new().try_join(json!({ "space": "  SquAd " })).unwrap();
    assert_eq!(texts(&outs, "welcome")[0]["space"], "squad");
}

#[test]
fn password() {
    let mut s = Sim::new();
    let (_, outs) = s.try_join(json!({ "password": "pw" })).unwrap();
    assert_eq!(texts(&outs, "welcome")[0]["locked"], true);
    assert_eq!(s.try_join(json!({ "password": "nope" })).unwrap_err(), Code::BadPassword);
    assert!(s.try_join(json!({ "password": "pw" })).is_ok());
    // An open space accepts any password.
    let mut open = Sim::new();
    open.join("A");
    assert!(open.try_join(json!({ "password": "whatever" })).is_ok());
}

#[test]
fn move_between_channels() {
    let mut s = Sim::new();
    let a = s.join("A");
    let b = s.join("B");
    let outs = s.send(&a, json!({"t":"move","channel":"team-1"})).unwrap();
    assert_eq!(texts(&outs, "moved")[0]["channel"], "team-1");
    assert_eq!(outs[0].to, Target::One(a.clone())); // only the mover is told
    assert_eq!(s.peers_in("team-1"), [a.clone()]);
    assert_eq!(s.peers_in("lobby"), [b.clone()]);
    assert_eq!(s.send(&a, json!({"t":"move","channel":"nope"})).unwrap_err(), Code::BadRequest);
    assert!(s.send(&a, json!({"t":"move","channel":"team-1"})).unwrap().is_empty());
    // Case and padding are ignored.
    assert!(!s.send(&a, json!({"t":"move","channel":" LOBBY "})).unwrap().is_empty());
}

#[test]
fn channel_full_on_move_and_join() {
    let mut s = Sim::new();
    let mut ids = vec![];
    for i in 0..MAX_PEERS_PER_CHANNEL {
        ids.push(s.join(&format!("P{i}")));
    }
    assert_eq!(s.try_join(json!({ "name": "Late" })).unwrap_err(), Code::ChannelFull);
    let late = s.try_join(json!({ "name": "Late", "channel": "team-2" })).unwrap().0;
    assert_eq!(s.send(&late, json!({"t":"move","channel":"lobby"})).unwrap_err(), Code::ChannelFull);
    s.space.leave(&ids[0]);
    assert!(s.send(&late, json!({"t":"move","channel":"lobby"})).is_ok());
}

#[test]
fn unknown_channel_falls_back_to_lobby() {
    let mut s = Sim::new();
    let (_, outs) = s.try_join(json!({ "channel": "ghost" })).unwrap();
    assert_eq!(texts(&outs, "welcome")[0]["channel"], "lobby");
}

#[test]
fn space_full() {
    let mut s = Sim::new();
    let mut n = 0;
    for ch in ["lobby", "team-1", "team-2", "afk"] {
        for _ in 0..MAX_PEERS_PER_CHANNEL {
            s.try_join(json!({ "name": format!("P{n}"), "channel": ch })).unwrap();
            n += 1;
        }
    }
    assert_eq!(n, MAX_PEERS_PER_SPACE);
    assert_eq!(s.try_join(json!({ "name": "X" })).unwrap_err(), Code::SpaceFull);
}

#[test]
fn create_channel() {
    let mut s = Sim::new();
    let a = s.join("A");
    let b = s.join("B");
    let outs = s.send(&a, json!({"t":"create_channel","name":"Scrim Room"})).unwrap();
    assert_eq!(texts(&outs, "moved")[0]["channel"], "scrim-room");
    assert!(s.space.meta_dirty);
    assert_eq!(s.view()[4]["name"], "Scrim Room"); // custom channels sort after the defaults
    assert_eq!(s.peers_in("scrim-room"), [a.clone()]);

    // Same name again goes to the existing channel.
    let outs = s.send(&b, json!({"t":"create_channel","name":"scrim room"})).unwrap();
    assert_eq!(texts(&outs, "moved")[0]["channel"], "scrim-room");
    // A default's name resolves to the default.
    let outs = s.send(&b, json!({"t":"create_channel","name":"team 1"})).unwrap();
    assert_eq!(texts(&outs, "moved")[0]["channel"], "team-1");
    // Already there: nothing happens.
    assert!(s.send(&b, json!({"t":"create_channel","name":"TEAM 1"})).unwrap().is_empty());

    assert_eq!(s.send(&a, json!({"t":"create_channel","name":"  "})).unwrap_err(), Code::BadRequest);

    // Names are capped at 24 characters.
    let outs = s.send(&a, json!({"t":"create_channel","name":"x".repeat(40)})).unwrap();
    let id = texts(&outs, "moved")[0]["channel"].as_str().unwrap().to_string();
    let ch = s.space.meta.as_ref().unwrap().channels.iter().find(|c| c.id == id).unwrap();
    assert_eq!(ch.name.len(), MAX_NAME_LEN);

    // Up to 12 channels, the 13th is refused. (4 defaults + scrim + xxx so far.)
    for i in 6..MAX_CHANNELS {
        s.send(&a, json!({"t":"create_channel","name":format!("Extra {i}")})).unwrap();
    }
    assert_eq!(
        s.send(&a, json!({"t":"create_channel","name":"One Too Many"})).unwrap_err(),
        Code::TooManyChannels
    );

    // Custom channels vanish with the space.
    s.space.leave(&a);
    s.space.leave(&b);
    assert!(s.space.members.is_empty() && s.space.meta.is_none());
    s.next += 1;
    let (_, outs) = s.try_join(json!({ "name": "C" })).unwrap();
    assert_eq!(texts(&outs, "welcome")[0]["channels"].as_array().unwrap().len(), 4);
}

#[test]
fn colliding_slugs_get_a_suffix() {
    let mut s = Sim::new();
    let a = s.join("A");
    s.send(&a, json!({"t":"create_channel","name":"Café!"})).unwrap();
    let outs = s.send(&a, json!({"t":"create_channel","name":"caf?"})).unwrap();
    assert_eq!(texts(&outs, "moved")[0]["channel"], "caf-2");
    let outs = s.send(&a, json!({"t":"create_channel","name":"!!!"})).unwrap();
    assert_eq!(texts(&outs, "moved")[0]["channel"], "channel");
}

#[test]
fn relay_isolation_between_channels() {
    let mut s = Sim::new();
    let a = s.join("A");
    let b = s.join("B");
    let c = s.join("C");
    s.send(&c, json!({"t":"move","channel":"team-1"})).unwrap();
    let data = json!({"candidate":{"candidate":"x"},"gen":1});

    let outs = s.send(&a, json!({"t":"signal","to":b,"data":data})).unwrap();
    assert_eq!(outs.len(), 1);
    assert_eq!(outs[0].to, Target::One(b.clone()));
    let m: Value = serde_json::from_str(&outs[0].text).unwrap();
    assert_eq!((m["t"].as_str(), m["from"].as_str()), (Some("signal"), Some(a.as_str())));
    assert_eq!(m["data"], data);

    assert!(s.send(&a, json!({"t":"signal","to":c,"data":data})).unwrap().is_empty());
    assert!(s.send(&c, json!({"t":"signal","to":a,"data":data})).unwrap().is_empty());
    assert!(s.send(&a, json!({"t":"signal","to":"nobody","data":data})).unwrap().is_empty());
    assert!(s.send(&a, json!({"t":"signal","to":b})).unwrap().is_empty()); // no data

    s.send(&c, json!({"t":"move","channel":"lobby"})).unwrap();
    assert_eq!(s.send(&a, json!({"t":"signal","to":c,"data":data})).unwrap().len(), 1);
}

#[test]
fn state_broadcasts_ptt_and_away() {
    let mut s = Sim::new();
    let a = s.join("A");
    s.join("B");
    let peer = |s: &Sim| s.view()[0]["peers"][0].clone();
    let outs = s.send(&a, json!({"t":"state","muted":true,"deafened":false,"ptt":true,"away":true})).unwrap();
    assert_eq!(outs[0].to, Target::All);
    let p = peer(&s);
    assert_eq!((p["muted"].as_bool(), p["ptt"].as_bool(), p["away"].as_bool()), (Some(true), Some(true), Some(true)));
    // ptt/away omitted: they keep their values.
    s.send(&a, json!({"t":"state","muted":false,"deafened":true})).unwrap();
    let p = peer(&s);
    assert_eq!((p["muted"].as_bool(), p["deafened"].as_bool(), p["ptt"].as_bool(), p["away"].as_bool()),
        (Some(false), Some(true), Some(true), Some(true)));
    // Explicit false clears.
    s.send(&a, json!({"t":"state","muted":false,"deafened":false,"ptt":false,"away":false})).unwrap();
    let p = peer(&s);
    assert_eq!((p["ptt"].as_bool(), p["away"].as_bool()), (Some(false), Some(false)));
}

#[test]
fn leave_broadcasts_snapshot() {
    let mut s = Sim::new();
    let a = s.join("A");
    let b = s.join("B");
    let outs = s.space.leave(&b);
    assert_eq!(outs.len(), 1);
    assert_eq!(outs[0].to, Target::All);
    assert_eq!(s.peers_in("lobby"), [a]);
}

#[test]
fn messages_before_join() {
    let mut s = Sim::new();
    assert_eq!(s.send("", json!({"t":"move","channel":"team-1"})).unwrap_err(), Code::BadRequest);
    assert_eq!(s.send("", json!({"t":"create_channel","name":"x"})).unwrap_err(), Code::BadRequest);
    assert!(s.send("", json!({"t":"state","muted":true})).unwrap().is_empty());
    assert!(s.send("", json!({"t":"signal","to":"zzz","data":{"gen":1}})).unwrap().is_empty());
    assert!(s.send("", json!({"t":"bogus"})).unwrap().is_empty());
}

#[test]
fn entry_order_follows_moves() {
    let mut s = Sim::new();
    let a = s.join("A");
    let b = s.join("B");
    let c = s.join("C");
    // A re-enters the lobby last.
    s.send(&a, json!({"t":"move","channel":"afk"})).unwrap();
    s.send(&a, json!({"t":"move","channel":"lobby"})).unwrap();
    assert_eq!(s.peers_in("lobby"), [b, c, a]);
}

#[test]
fn name_and_slug_helpers() {
    assert_eq!(clean_name("  Al\u{7}ice\u{7f} "), "Alice");
    assert_eq!(clean_name(&"é".repeat(30)).chars().count(), 24);
    assert_eq!(clean_name(&format!("{} z", "a".repeat(23))), "a".repeat(23)); // trailing space after cut
    assert_eq!(channel_slug("  Scrim -- Room  "), "scrim-room");
    assert_eq!(channel_slug("***"), "");
    assert_eq!(channel_slug(&"ab ".repeat(20)).len(), 23);
    assert!(valid_space("a-b-9") && !valid_space("") && !valid_space("A") && !valid_space("a_b"));
}

#[test]
fn invalid_json_shapes_are_ignored() {
    assert!(serde_json::from_str::<In>(r#"{"t":"join","muted":"yes"}"#).is_err());
    assert!(serde_json::from_str::<In>(r#"{"t":"state","muted":null}"#).is_ok());
}
