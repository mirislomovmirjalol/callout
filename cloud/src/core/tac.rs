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
pub const MAX_BOARDS: usize = 400;
pub const GRID: i64 = 1024;
/// `live` per sender: about 15 a second.
pub const LIVE_BURST: f64 = 4.0;
pub const LIVE_EVERY_MS: f64 = 66.0;
/// `add`, `del`, `clear`, `get` and the plan ops per sender.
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

/// `^[a-z0-9_]{1,24}$`: a map id.
pub fn valid_key(m: &str) -> bool {
    !m.is_empty() && m.len() <= 24 && m.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_')
}

/// A board key: `<map>:<plan>:<role>:<u|l>` for the playbook (or a bare map key, the old plain board).
pub fn valid_board_key(m: &str) -> bool {
    !m.is_empty() && m.len() <= 48 && m.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_' || b == b':')
}

// ---- playbook: named plans per map, each with roles (nades, buys), see apply_plan ----

pub const MAX_PLANS: usize = 20;
pub const MAX_ROLES: usize = 6;
pub const MAX_MAPS: usize = 24;

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
pub struct Who {
    pub id: String,
    pub n: String,
}
/// k: 0 smoke, 1 flash, 2 molotov, 3 HE. t: "Smoke Window from T ramp".
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
pub struct Nade {
    pub k: u8,
    pub t: String,
}
/// One thing to buy: its name and price.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
pub struct Buy {
    pub t: String,
    pub p: u32,
}
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
pub struct Role {
    pub id: String,
    pub n: String,
    #[serde(default)]
    pub igl: bool,
    /// Colour index of the role's lines, 0..6.
    #[serde(default)]
    pub c: u8,
    #[serde(default)]
    pub w: Vec<Who>,
    #[serde(default)]
    pub g: Vec<Nade>,
    #[serde(default)]
    pub b: Vec<Buy>,
}
/// s: 0 T side, 1 CT side.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
pub struct Plan {
    pub id: String,
    pub n: String,
    #[serde(default)]
    pub s: u8,
    #[serde(default)]
    pub r: Vec<Role>,
}

fn short_id(id: &str, max: usize) -> bool {
    !id.is_empty() && id.len() <= max && id.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit())
}
fn cut(s: &str, max: usize) -> String {
    s.trim().chars().take(max).collect()
}

/// A plan from a client's JSON with every size and id checked (None if it is not a plan at all).
pub fn parse_plan(v: &Value) -> Option<Plan> {
    let mut p: Plan = serde_json::from_value(v.clone()).ok()?;
    if !short_id(&p.id, 12) || p.s > 1 || p.r.len() > MAX_ROLES {
        return None;
    }
    p.n = cut(&p.n, 28);
    if p.n.is_empty() {
        p.n = "Plan".into();
    }
    let mut seen = std::collections::HashSet::new();
    for r in &mut p.r {
        if !short_id(&r.id, 8) || !seen.insert(r.id.clone()) {
            return None;
        }
        r.n = cut(&r.n, 18);
        r.c = r.c.min(5);
        r.w.truncate(4);
        r.g.truncate(12);
        r.b.truncate(10);
        for w in &mut r.w {
            w.id = cut(&w.id, 48);
            w.n = cut(&w.n, 24);
        }
        for g in &mut r.g {
            g.k = g.k.min(3);
            g.t = cut(&g.t, 80);
        }
        for b in &mut r.b {
            b.t = cut(&b.t, 24);
            b.p = b.p.min(20_000);
        }
    }
    Some(p)
}

/// Every board key a plan's roles can have (both floors).
pub fn role_boards(m: &str, plan: &Plan) -> Vec<String> {
    plan.r.iter().flat_map(|r| ["u", "l"].map(|f| format!("{m}:{}:{}:{f}", plan.id, r.id))).collect()
}

pub struct PlanOutcome {
    /// What to send to everyone else (or to the sender only when `reply`).
    pub text: Option<String>,
    pub reply: bool,
    /// The plans of the map changed: store them.
    pub changed: bool,
    /// Boards whose strokes must go (a deleted plan or role).
    pub drop_boards: Vec<String>,
}

/// `plan_add`/`plan_update{m,plan}` (same: put the plan in, replacing its id), `plan_del{m,id}`, `plan_list{m}`
/// (the sender gets `plans{m,plans}`), `plan_show{m,id}` (relayed only: everyone switches to it now).
pub fn apply_plan(board: &mut Board, op: &str, msg: &Value, from: &str) -> PlanOutcome {
    let none = PlanOutcome { text: None, reply: false, changed: false, drop_boards: vec![] };
    let Some(m) = msg.get("m").and_then(|m| m.as_str()).filter(|m| valid_key(m)) else { return none };
    if !board.plans.contains_key(m) && board.plans.len() >= MAX_MAPS {
        return none;
    }
    let relay = |extra: Value| {
        let mut v = serde_json::json!({ "t": "tac", "op": op, "m": m, "from": from });
        v.as_object_mut().unwrap().extend(extra.as_object().unwrap().clone());
        Some(v.to_string())
    };
    let list = board.plans.entry(m.to_string()).or_default();
    let id = msg.get("id").and_then(|i| i.as_str()).unwrap_or("");
    let out = match op {
        "plan_add" | "plan_update" => {
            let Some(plan) = msg.get("plan").and_then(parse_plan) else { return none };
            let old = list.iter().position(|x| x.id == plan.id);
            if old.is_none() && list.len() >= MAX_PLANS {
                return none;
            }
            let mut drop_boards = vec![];
            match old {
                Some(i) => {
                    // Boards of roles that are gone.
                    let keep: std::collections::HashSet<_> = role_boards(m, &plan).into_iter().collect();
                    drop_boards = role_boards(m, &list[i]).into_iter().filter(|k| !keep.contains(k)).collect();
                    list[i] = plan.clone();
                }
                None => list.push(plan.clone()),
            }
            PlanOutcome { text: relay(serde_json::json!({ "plan": plan })), reply: false, changed: true, drop_boards }
        }
        "plan_del" => match list.iter().position(|x| x.id == id) {
            Some(i) => {
                let gone = list.remove(i);
                PlanOutcome { text: relay(serde_json::json!({ "id": id })), reply: false, changed: true, drop_boards: role_boards(m, &gone) }
            }
            None => none,
        },
        "plan_list" => PlanOutcome { text: Some(serde_json::json!({ "t": "tac", "op": "plans", "m": m, "plans": list }).to_string()), reply: true, changed: false, drop_boards: vec![] },
        "plan_show" if list.iter().any(|x| x.id == id) => PlanOutcome { text: relay(serde_json::json!({ "id": id })), reply: false, changed: false, drop_boards: vec![] },
        _ => none,
    };
    if board.plans.get(m).is_some_and(|l| l.is_empty()) && !out.changed {
        board.plans.remove(m);
    }
    out
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
pub struct Board {
    pub boards: BTreeMap<String, Vec<Stroke>>,
    /// The playbook: plans per map id, read from storage (`plans:<map>`) when first asked for. Never serialized as a whole.
    #[serde(skip)]
    pub plans: BTreeMap<String, Vec<Plan>>,
}

impl Board {
    pub fn strokes(&self, m: &str) -> &[Stroke] {
        self.boards.get(m).map(|v| v.as_slice()).unwrap_or(&[])
    }

    /// Adds (or replaces, same id) a stroke; the oldest go when the board is over its caps. False if refused.
    pub fn add(&mut self, m: &str, s: Stroke) -> bool {
        if !valid_board_key(m) || (!self.boards.contains_key(m) && self.boards.len() >= MAX_BOARDS) {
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
    let Some(m) = msg.get("m").and_then(|m| m.as_str()).filter(|m| valid_board_key(m)) else { return (None, false) };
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
        // Playbook board keys.
        assert!(apply(&mut b, &json!({"op":"add","m":"de_mirage:p1:r1:u","s":{"id":"z","k":0,"c":0,"p":[1,2]}}), "me").1);
    }

    #[test]
    fn plans_add_update_show_del() {
        let mut b = Board::default();
        let plan = |roles: Value| json!({"id":"p1","n":"A execute","s":0,"r":roles});
        let r = |id: &str| json!({"id":id,"n":"Entry","g":[{"k":9,"t":"Smoke Window"}],"b":[{"t":"AK-47","p":2700}]});
        let add = json!({"m":"de_mirage","plan":plan(json!([r("r1"), r("r2")]))});
        let o = apply_plan(&mut b, "plan_add", &add, "me");
        assert!(o.changed && o.text.unwrap().contains("\"from\":\"me\""));
        assert_eq!(b.plans["de_mirage"][0].r[0].g[0].k, 3);
        // Too many roles or a bad id is refused.
        let many = json!({"m":"de_mirage","plan":plan(json!((0..7).map(|i| r(&format!("r{i}"))).collect::<Vec<_>>()))});
        assert!(!apply_plan(&mut b, "plan_update", &many, "me").changed);
        assert!(!apply_plan(&mut b, "plan_add", &json!({"m":"de_mirage","plan":{"id":"BAD","n":"x"}}), "me").changed);
        // Dropping a role drops its boards.
        let upd = json!({"m":"de_mirage","plan":plan(json!([r("r1")]))});
        let o = apply_plan(&mut b, "plan_update", &upd, "me");
        assert_eq!(o.drop_boards, vec!["de_mirage:p1:r2:u", "de_mirage:p1:r2:l"]);
        // Show is relayed, listing replies to the sender, delete removes.
        assert!(apply_plan(&mut b, "plan_show", &json!({"m":"de_mirage","id":"p1"}), "me").text.is_some());
        assert!(apply_plan(&mut b, "plan_show", &json!({"m":"de_mirage","id":"nope"}), "me").text.is_none());
        assert!(apply_plan(&mut b, "plan_list", &json!({"m":"de_mirage"}), "me").reply);
        assert!(apply_plan(&mut b, "plan_del", &json!({"m":"de_mirage","id":"p1"}), "me").changed);
        assert!(b.plans.get("de_mirage").is_none_or(|l| l.is_empty()));
    }
}
