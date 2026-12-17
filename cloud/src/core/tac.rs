//! Tactics board: strokes drawn on a map's radar, shared by everyone in the room (PCs and phone decks).
//!
//! Messages (both ways, `{t:"tac", op, ...}`): `m` is the board key (a map id, plus `_lower` for a second floor).
//! `add{m,s}` a finished stroke, `live{m,s}` a stroke still being drawn (relayed only, never stored),
//! `del{m,id}`, `clear{m}`, `get{m}` (the sender gets `board{m,strokes}` back).
//! A stroke is `{id, k: 0 pen | 1 arrow, c: 0..=4 colour, p: [x,y,x,y,...]}` in the 1024 grid of the radar.
//! The server relays to everyone but the sender, with `from` set.

use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;

pub const MAX_STROKES: usize = 300;
pub const MAX_POINTS: usize = 400;
/// All strokes of one board together, so a full board stays a reasonable message and fits one storage value.
pub const MAX_BOARD_POINTS: usize = 6_000;
pub const MAX_BOARDS: usize = 40;
pub const GRID: i64 = 1024;
/// `live` per sender: about 15 a second.
pub const LIVE_BURST: f64 = 4.0;
pub const LIVE_EVERY_MS: f64 = 66.0;
/// `add`, `del`, `clear`, `get` per sender.
pub const EDIT_BURST: f64 = 20.0;
pub const EDIT_EVERY_MS: f64 = 100.0;

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Stroke {
    pub id: String,
    pub k: u8,
    pub c: u8,
    pub p: Vec<i16>,
}

/// A valid stroke from a client's JSON: sizes checked, points clamped into the grid.
pub fn parse_stroke(v: &Value) -> Option<Stroke> {
    let o = v.as_object()?;
    let id = o.get("id")?.as_str()?;
    if id.is_empty() || id.len() > 24 || !id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_') {
        return None;
    }
    let k = o.get("k")?.as_u64()?;
    let c = o.get("c")?.as_u64()?;
    let p = o.get("p")?.as_array()?;
    if k > 1 || c > 4 || p.len() < 2 || p.len() % 2 != 0 || p.len() > MAX_POINTS * 2 {
        return None;
    }
    let p = p.iter().map(|n| n.as_f64().map(|n| (n.round() as i64).clamp(0, GRID) as i16)).collect::<Option<Vec<_>>>()?;
    Some(Stroke { id: id.to_string(), k: k as u8, c: c as u8, p })
}

/// `^[a-z0-9_]{1,24}$`
pub fn valid_key(m: &str) -> bool {
    !m.is_empty() && m.len() <= 24 && m.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_')
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
pub struct Board {
    pub boards: BTreeMap<String, Vec<Stroke>>,
}

impl Board {
    pub fn strokes(&self, m: &str) -> &[Stroke] {
        self.boards.get(m).map(|v| v.as_slice()).unwrap_or(&[])
    }

    /// Adds (or replaces, same id) a stroke; the oldest go when the board is over its caps. False if refused.
    pub fn add(&mut self, m: &str, s: Stroke) -> bool {
        if !valid_key(m) || (!self.boards.contains_key(m) && self.boards.len() >= MAX_BOARDS) {
            return false;
        }
        let list = self.boards.entry(m.to_string()).or_default();
        list.retain(|x| x.id != s.id);
        list.push(s);
        while list.len() > MAX_STROKES || list.iter().map(|x| x.p.len() / 2).sum::<usize>() > MAX_BOARD_POINTS {
            list.remove(0);
        }
        true
    }

    pub fn del(&mut self, m: &str, id: &str) -> bool {
        let Some(list) = self.boards.get_mut(m) else { return false };
        let n = list.len();
        list.retain(|x| x.id != id);
        list.len() != n
    }

    pub fn clear(&mut self, m: &str) -> bool {
        self.boards.remove(m).is_some()
    }
}

/// What a client message does to the board: the text to relay (None: nothing to send on) and whether the board changed.
pub fn apply(board: &mut Board, msg: &Value, from: &str) -> (Option<String>, bool) {
    let Some(m) = msg.get("m").and_then(|m| m.as_str()).filter(|m| valid_key(m)) else { return (None, false) };
    let op = msg.get("op").and_then(|o| o.as_str()).unwrap_or("");
    let relay = |extra: Value| {
        let mut v = serde_json::json!({ "t": "tac", "op": op, "m": m, "from": from });
        v.as_object_mut().unwrap().extend(extra.as_object().unwrap().clone());
        Some(v.to_string())
    };
    match op {
        "add" | "live" => {
            let Some(s) = msg.get("s").and_then(parse_stroke) else { return (None, false) };
            let changed = op == "add" && board.add(m, s.clone());
            if op == "add" && !changed {
                return (None, false);
            }
            (relay(serde_json::json!({ "s": s })), changed)
        }
        "del" => {
            let id = msg.get("id").and_then(|i| i.as_str()).unwrap_or("");
            let changed = board.del(m, id);
            (changed.then(|| relay(serde_json::json!({ "id": id }))).flatten(), changed)
        }
        "clear" => {
            let changed = board.clear(m);
            (changed.then(|| relay(serde_json::json!({}))).flatten(), changed)
        }
        _ => (None, false),
    }
}

/// The reply to `get`.
pub fn board_msg(board: &Board, m: &str) -> String {
    serde_json::json!({ "t": "tac", "op": "board", "m": m, "strokes": board.strokes(m) }).to_string()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn board_add_del_clear_and_limits() {
        let mut b = Board::default();
        let add = json!({"t":"tac","op":"add","m":"de_mirage","s":{"id":"a1","k":0,"c":2,"p":[1,2,3000,-5]}});
        let (out, changed) = apply(&mut b, &add, "me");
        assert!(changed);
        let out: Value = serde_json::from_str(&out.unwrap()).unwrap();
        assert_eq!(out["from"], "me");
        assert_eq!(out["s"]["p"], json!([1, 2, 1024, 0]));
        // A live stroke is relayed, not stored.
        let live = json!({"op":"live","m":"de_mirage","s":{"id":"b1","k":1,"c":0,"p":[0,0,9,9]}});
        let (out, changed) = apply(&mut b, &live, "me");
        assert!(out.is_some() && !changed && b.strokes("de_mirage").len() == 1);
        // Bad strokes and keys are refused.
        assert!(apply(&mut b, &json!({"op":"add","m":"de_mirage","s":{"id":"x","k":0,"c":9,"p":[1,2]}}), "me").0.is_none());
        assert!(apply(&mut b, &json!({"op":"add","m":"Bad Key","s":{"id":"x","k":0,"c":0,"p":[1,2]}}), "me").0.is_none());
        // The oldest stroke goes at the cap.
        for i in 0..MAX_STROKES + 5 {
            b.add("de_mirage", Stroke { id: format!("s{i}"), k: 0, c: 0, p: vec![1, 1] });
        }
        assert_eq!(b.strokes("de_mirage").len(), MAX_STROKES);
        assert!(apply(&mut b, &json!({"op":"del","m":"de_mirage","id":"s10"}), "me").1);
        assert!(!apply(&mut b, &json!({"op":"del","m":"de_mirage","id":"s10"}), "me").1);
        assert!(apply(&mut b, &json!({"op":"clear","m":"de_mirage"}), "me").1);
        assert!(b.strokes("de_mirage").is_empty());
    }
}
