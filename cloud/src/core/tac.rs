//! Tactics board: strokes drawn on a map's radar, shared by everyone in the room (PCs and phone decks).
//!
//! Messages (both ways, `{t:"tac", op, ...}`): `m` is the board key (a map id, plus `_lower` for a second floor).
//! `add{m,s}` a finished stroke, `live{m,s}` a stroke still being drawn (relayed only, never stored),
//! `del{m,id}`, `clear{m}`, `get{m}` (the sender gets `board{m,strokes}` back).
//! A stroke is `{id, k: 0 pen | 1 arrow, c: 0..=4 colour, p: [x,y,x,y,...]}` in the 1024 grid of the radar.
//! The server relays to everyone but the sender, with `from` set.
//! The playbook part (`plan_*`, see apply_shown) keeps the one plan on everyone's screen; plans themselves belong to people.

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

// ---- playbook. Plans belong to a person (their device and account, not the room). The room keeps only the plan on
// screen now: `plan_show` sends the whole plan, the server keeps it (checked, size-capped) and relays it, so late
// joiners, phones and overlays see it too. Old rooms may still hold plans per map (`plans:<map>`): `plan_list` reads
// them so people can copy them into their own playbook.

pub const MAX_PLANS: usize = 20;
pub const MAX_ROLES: usize = 6;
pub const MAX_MAPS: usize = 24;
/// Drawing marks per role, and points per mark.
pub const MAX_MARKS: usize = 10;
pub const MAX_MARK_POINTS: usize = 48;
/// The shown plan as JSON, drawings included.
pub const MAX_SHOWN_BYTES: usize = 16 * 1024;
/// People who picked a role in the shown plan.
pub const MAX_PICKS: usize = 16;

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
pub struct Who {
    pub id: String,
    pub n: String,
}
/// k: 0 smoke, 1 flash, 2 molotov, 3 HE. t: "Smoke Window from T ramp". p: where it lands (1024 grid), f: 1 lower floor.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
pub struct Nade {
    pub k: u8,
    pub t: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub p: Option<[i16; 2]>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub f: Option<u8>,
}
/// One thing to buy: its name and price.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
pub struct Buy {
    pub t: String,
    pub p: u32,
}
/// A role's drawing: k 0 a path (an arrow along the points), 1 a spot (one point). f: 1 lower floor.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
pub struct Mark {
    pub k: u8,
    pub p: Vec<i16>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub f: Option<u8>,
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
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub d: Vec<Mark>,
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
fn grid(n: i16) -> i16 {
    n.clamp(0, GRID as i16)
}
fn floor(f: Option<u8>) -> Option<u8> {
    (f == Some(1)).then_some(1)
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
        r.d.truncate(MAX_MARKS);
        for w in &mut r.w {
            w.id = cut(&w.id, 48);
            w.n = cut(&w.n, 24);
        }
        for g in &mut r.g {
            g.k = g.k.min(3);
            g.t = cut(&g.t, 80);
            g.p = g.p.map(|[x, y]| [grid(x), grid(y)]);
            g.f = floor(g.f);
        }
        for b in &mut r.b {
            b.t = cut(&b.t, 24);
            b.p = b.p.min(20_000);
        }
        for d in &mut r.d {
            if d.k > 1 || d.p.len() < 2 || d.p.len() % 2 != 0 {
                return None;
            }
            d.p.truncate(if d.k == 1 { 2 } else { MAX_MARK_POINTS * 2 });
            d.p.iter_mut().for_each(|n| *n = grid(*n));
            d.f = floor(d.f);
        }
    }
    Some(p)
}

/// The plan on everyone's screen: who showed it, when (server ms), and who took which role (member id -> role id).
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
pub struct Shown {
    pub m: String,
    pub plan: Plan,
    pub by: String,
    pub at: u64,
    #[serde(default)]
    pub picks: BTreeMap<String, String>,
}

pub struct ShownOutcome {
    /// What to send: to everyone else, or to the sender only when `reply`.
    pub text: Option<String>,
    pub reply: bool,
    /// The shown plan changed: store it (or delete it when it is gone).
    pub changed: bool,
}

/// `plan_show{m,plan,quiet?}` puts a whole plan on everyone's screen (`quiet` with the same plan id: its author edited
/// it, keep the picks and do not pop it up again). `plan_get` (the sender gets `plan_shown{m,plan,picks,by,ago}`, or
/// a bare `plan_shown` when nothing is shown). `plan_take{id}`: `who` plays that role from now on (empty id: none).
/// `plan_hide`: off everyone's screen.
pub fn apply_shown(board: &mut Board, op: &str, msg: &Value, from: &str, who: &str, now: u64) -> ShownOutcome {
    let none = ShownOutcome { text: None, reply: false, changed: false };
    let base = |extra: Value| {
        let mut v = serde_json::json!({ "t": "tac", "op": op, "from": from });
        v.as_object_mut().unwrap().extend(extra.as_object().unwrap().clone());
        Some(v.to_string())
    };
    match op {
        "plan_show" => {
            let Some(m) = msg.get("m").and_then(|m| m.as_str()).filter(|m| valid_key(m)) else { return none };
            let Some(plan) = msg.get("plan").and_then(parse_plan) else { return none };
            if serde_json::to_string(&plan).map_or(usize::MAX, |s| s.len()) > MAX_SHOWN_BYTES {
                return none;
            }
            let quiet = msg.get("quiet").and_then(|q| q.as_bool()).unwrap_or(false);
            let keep = quiet && board.shown.as_ref().is_some_and(|s| s.plan.id == plan.id && s.m == m);
            let (picks, at, by) = match (&board.shown, keep) {
                (Some(s), true) => {
                    let roles: std::collections::HashSet<_> = plan.r.iter().map(|r| r.id.as_str()).collect();
                    (s.picks.iter().filter(|(_, r)| roles.contains(r.as_str())).map(|(a, b)| (a.clone(), b.clone())).collect(), s.at, s.by.clone())
                }
                _ => (BTreeMap::new(), now, who.to_string()),
            };
            let text = base(serde_json::json!({ "m": m, "plan": plan, "by": by, "quiet": keep }));
            board.shown = Some(Shown { m: m.to_string(), plan, by, at, picks });
            ShownOutcome { text, reply: false, changed: true }
        }
        "plan_get" => {
            let text = match &board.shown {
                Some(s) => serde_json::json!({ "t": "tac", "op": "plan_shown", "m": s.m, "plan": s.plan, "picks": s.picks, "by": s.by, "ago": now.saturating_sub(s.at) }),
                None => serde_json::json!({ "t": "tac", "op": "plan_shown" }),
            };
            ShownOutcome { text: Some(text.to_string()), reply: true, changed: false }
        }
        "plan_take" => {
            let Some(s) = board.shown.as_mut() else { return none };
            let id = msg.get("id").and_then(|i| i.as_str()).unwrap_or("");
            if who.is_empty() || who.len() > 48 {
                return none;
            }
            if id.is_empty() {
                if s.picks.remove(who).is_none() {
                    return none;
                }
            } else {
                if !s.plan.r.iter().any(|r| r.id == id) || (!s.picks.contains_key(who) && s.picks.len() >= MAX_PICKS) {
                    return none;
                }
                s.picks.insert(who.to_string(), id.to_string());
            }
            ShownOutcome { text: base(serde_json::json!({ "who": who, "id": id })), reply: false, changed: true }
        }
        "plan_hide" => match board.shown.take() {
            Some(_) => ShownOutcome { text: base(serde_json::json!({})), reply: false, changed: true },
            None => none,
        },
        _ => none,
    }
}

/// `plan_list{m}`: the sender gets `plans{m,plans}`, the plans an older version kept in this room for that map.
/// Nothing else changes them any more.
pub fn list_msg(board: &Board, m: &str) -> String {
    serde_json::json!({ "t": "tac", "op": "plans", "m": m, "plans": board.plans.get(m).cloned().unwrap_or_default() }).to_string()
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
pub struct Board {
    pub boards: BTreeMap<String, Vec<Stroke>>,
    /// Old room plans per map id, read from storage (`plans:<map>`) when first asked for. Never serialized as a whole.
    #[serde(skip)]
    pub plans: BTreeMap<String, Vec<Plan>>,
    /// The plan on everyone's screen (storage `shown`), once read.
    #[serde(skip)]
    pub shown: Option<Shown>,
    #[serde(skip)]
    pub shown_loaded: bool,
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
    fn shown_plan_show_take_hide() {
        let mut b = Board::default();
        let r = |id: &str| json!({"id":id,"n":"Entry","g":[{"k":9,"t":"Smoke Window","p":[2000,-4],"f":3}],"b":[{"t":"AK-47","p":2700}],"d":[{"k":0,"p":[1,2,3,4]},{"k":1,"p":[5,6,7,8]}]});
        let plan = |roles: Value| json!({"id":"p1","n":"A execute","s":0,"r":roles});
        let show = json!({"m":"de_mirage","plan":plan(json!([r("r1"), r("r2")]))});
        let o = apply_shown(&mut b, "plan_show", &show, "me", "me", 1000);
        assert!(o.changed && !o.reply && o.text.unwrap().contains("\"from\":\"me\""));
        let s = b.shown.as_ref().unwrap();
        assert_eq!(s.plan.r[0].g[0].k, 3);
        assert_eq!(s.plan.r[0].g[0].p, Some([1024, 0]));
        assert_eq!(s.plan.r[0].g[0].f, None);
        assert_eq!(s.plan.r[0].d[1].p, vec![5, 6], "a spot keeps one point");
        // Take a role, a phone's owner too; a role that is not in the plan is refused.
        assert!(apply_shown(&mut b, "plan_take", &json!({"id":"r2"}), "me", "me", 1100).changed);
        assert!(apply_shown(&mut b, "plan_take", &json!({"id":"r1"}), "phone1", "pc2", 1100).text.unwrap().contains("\"who\":\"pc2\""));
        assert!(!apply_shown(&mut b, "plan_take", &json!({"id":"nope"}), "me", "me", 1100).changed);
        assert_eq!(b.shown.as_ref().unwrap().picks.len(), 2);
        // A quiet update of the same plan keeps picks of roles that are still there and the time.
        let upd = json!({"m":"de_mirage","quiet":true,"plan":plan(json!([r("r1")]))});
        let o = apply_shown(&mut b, "plan_show", &upd, "me", "me", 5000);
        assert!(o.text.unwrap().contains("\"quiet\":true"));
        let s = b.shown.as_ref().unwrap();
        assert_eq!((s.at, s.picks.len()), (1000, 1));
        // Showing it again (not quiet) starts over.
        apply_shown(&mut b, "plan_show", &show, "pc2", "pc2", 6000);
        assert!(b.shown.as_ref().unwrap().picks.is_empty());
        // Late joiners ask.
        let o = apply_shown(&mut b, "plan_get", &json!({}), "x", "x", 7000);
        let v: Value = serde_json::from_str(&o.text.unwrap()).unwrap();
        assert!(o.reply);
        assert_eq!((v["op"].as_str(), v["ago"].as_u64(), v["by"].as_str()), (Some("plan_shown"), Some(1000), Some("pc2")));
        // Hide.
        assert!(apply_shown(&mut b, "plan_hide", &json!({}), "me", "me", 8000).changed);
        assert!(!apply_shown(&mut b, "plan_hide", &json!({}), "me", "me", 8000).changed);
        assert!(!apply_shown(&mut b, "plan_take", &json!({"id":"r1"}), "me", "me", 8000).changed);
        let v: Value = serde_json::from_str(&apply_shown(&mut b, "plan_get", &json!({}), "x", "x", 9000).text.unwrap()).unwrap();
        assert!(v["plan"].is_null() && v["op"] == "plan_shown");
    }

    #[test]
    fn shown_plan_refuses_bad_input() {
        let mut b = Board::default();
        let role = |id: &str, d: Value| json!({"id":id,"n":"Entry","d":d});
        let bad = [
            json!({"m":"Bad Map","plan":{"id":"p1","n":"x","r":[]}}),
            json!({"m":"de_nuke","plan":{"id":"BAD","n":"x"}}),
            json!({"m":"de_nuke","plan":{"id":"p1","n":"x","s":2}}),
            json!({"m":"de_nuke","plan":{"id":"p1","n":"x","r":[role("r1", json!([])), role("r1", json!([]))]}}),
            json!({"m":"de_nuke","plan":{"id":"p1","n":"x","r":[role("r1", json!([{"k":5,"p":[1,2]}]))]}}),
            json!({"m":"de_nuke","plan":{"id":"p1","n":"x","r":[role("r1", json!([{"k":0,"p":[1,2,3]}]))]}}),
            json!({"m":"de_nuke","plan":{"id":"p1","n":"x","r":(0..7).map(|i| role(&format!("r{i}"), json!([]))).collect::<Vec<_>>()}}),
            json!({"m":"de_nuke"}),
        ];
        for m in &bad {
            assert!(!apply_shown(&mut b, "plan_show", m, "me", "me", 1).changed, "{m}");
        }
        // Too big: long nade texts on every role still fit, but many long paths do not.
        let pts: Vec<i64> = (0..MAX_MARK_POINTS as i64 * 2).map(|i| 1000 - i).collect();
        let marks: Vec<Value> = (0..MAX_MARKS).map(|_| json!({"k":0,"p":pts})).collect();
        let roles: Vec<Value> = (0..MAX_ROLES).map(|i| json!({"id":format!("r{i}"),"n":"Entry","d":marks})).collect();
        assert!(!apply_shown(&mut b, "plan_show", &json!({"m":"de_nuke","plan":{"id":"p1","n":"x","r":roles}}), "me", "me", 1).changed);
        assert!(b.shown.is_none());
        // Old room plans can still be listed.
        b.plans.insert("de_nuke".into(), vec![Plan { id: "p9".into(), n: "Old".into(), ..Default::default() }]);
        assert!(list_msg(&b, "de_nuke").contains("\"p9\""));
        assert!(list_msg(&b, "de_dust2").contains("\"plans\":[]"));
    }
}
