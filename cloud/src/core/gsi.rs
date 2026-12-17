//! CS2 Game State Integration: turns the game's JSON posts into small events. Pure: no clock, no storage.
//!
//! The Hub keeps the previous `Snap` of a user in memory and calls `events` for each new one. Events are
//! `{ "ev": ..., ... }` objects (the Hub adds `"t":"game"`). `death`, `kill` and `round` are only made when the
//! player on screen is the account's own player (`player.steamid == provider.steamid`); a spectated player only
//! gets `live` and `map`.

use serde_json::{json, Value};

/// Least time between two `live` events.
pub const LIVE_EVERY_MS: u64 = 500;

/// What we keep of one payload.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Snap {
    pub map: String,
    /// `warmup`, `live`, `intermission`, `gameover` (or empty).
    pub phase: String,
    pub round: u64,
    /// `freezetime`, `live`, `over` (or empty).
    pub round_phase: String,
    /// `CT` or `T` when the round is over.
    pub win_team: String,
    pub ct: u64,
    pub t: u64,
    /// The player on screen is the account's own.
    pub me: bool,
    pub team: String,
    pub health: u64,
    pub armor: u64,
    pub money: u64,
    pub round_kills: u64,
    pub round_hs: u64,
}

/// The part of a snap the phone shows. Sent only when it changed.
#[derive(Clone, Debug, PartialEq)]
pub struct Live {
    pub map: String,
    pub phase: String,
    pub round: u64,
    pub ct: u64,
    pub t: u64,
    pub health: u64,
    pub armor: u64,
    pub money: u64,
    pub round_kills: u64,
}

impl Snap {
    pub fn live(&self) -> Live {
        Live { map: self.map.clone(), phase: self.phase.clone(), round: self.round, ct: self.ct, t: self.t, health: self.health, armor: self.armor, money: self.money, round_kills: self.round_kills }
    }
}

/// Longest text we keep from a payload (names, phases, ids), so what the Hub holds in memory stays small.
const MAX_TEXT: usize = 64;

fn s(v: &Value, path: &[&str]) -> String {
    path.iter().try_fold(v, |v, k| v.get(*k)).and_then(Value::as_str).unwrap_or_default().chars().take(MAX_TEXT).collect()
}
fn n(v: &Value, path: &[&str]) -> u64 {
    path.iter().try_fold(v, |v, k| v.get(*k)).and_then(Value::as_u64).unwrap_or(0)
}

const ID_ALPHABET: &str = "abcdefghijkmnpqrstuvwxyz23456789";
const USER_ID_LEN: usize = 10;
const SECRET_LEN: usize = 32;

fn in_alphabet(s: &str, len: usize) -> bool {
    s.len() == len && s.chars().all(|c| ID_ALPHABET.contains(c))
}

/// The user id inside a token `g_<userId>_<random>`, only when the whole token has exactly the shape we make
/// (10 + 32 characters of our id alphabet). Anything else is dropped before any object is addressed.
pub fn token_user(token: &str) -> Option<&str> {
    let (id, secret) = token.strip_prefix("g_")?.split_once('_')?;
    (in_alphabet(id, USER_ID_LEN) && in_alphabet(secret, SECRET_LEN)).then_some(id)
}

/// A bounded set of token buckets by key, for the edge: caps how often one user's object is woken. When it is full
/// it forgets everybody (a reset bucket only lets a few extra posts through).
pub struct Throttle {
    buckets: std::collections::HashMap<String, crate::core::Bucket>,
    cap: usize,
    burst: f64,
    every_ms: f64,
}

impl Throttle {
    pub fn new(cap: usize, per_second: f64) -> Self {
        Throttle { buckets: Default::default(), cap, burst: per_second, every_ms: 1000.0 / per_second }
    }
    pub fn allow(&mut self, key: &str, now_ms: u64) -> bool {
        if !self.buckets.contains_key(key) && self.buckets.len() >= self.cap {
            self.buckets.clear();
        }
        self.buckets.entry(key.to_string()).or_default().take(now_ms as f64, self.burst, self.every_ms)
    }
    pub fn len(&self) -> usize {
        self.buckets.len()
    }
    pub fn is_empty(&self) -> bool {
        self.buckets.is_empty()
    }
}

/// Read a payload. `None` when it has no `provider` (not from the game).
pub fn parse(v: &Value) -> Option<Snap> {
    let provider = s(v, &["provider", "steamid"]);
    if provider.is_empty() {
        return None;
    }
    let player = s(v, &["player", "steamid"]);
    Some(Snap {
        map: s(v, &["map", "name"]),
        phase: s(v, &["map", "phase"]),
        round: n(v, &["map", "round"]),
        round_phase: s(v, &["round", "phase"]),
        win_team: s(v, &["round", "win_team"]),
        ct: n(v, &["map", "team_ct", "score"]),
        t: n(v, &["map", "team_t", "score"]),
        me: !player.is_empty() && player == provider,
        team: s(v, &["player", "team"]),
        health: n(v, &["player", "state", "health"]),
        armor: n(v, &["player", "state", "armor"]),
        money: n(v, &["player", "state", "money"]),
        round_kills: n(v, &["player", "state", "round_kills"]),
        round_hs: n(v, &["player", "state", "round_killhs"]),
    })
}

/// The events one payload makes, given the previous one. `at` is the server time in ms.
pub fn events(prev: Option<&Snap>, cur: &Snap, at: u64) -> Vec<Value> {
    let mut out = Vec::new();
    let map_changed = prev.map_or(!cur.map.is_empty(), |p| p.map != cur.map && !cur.map.is_empty());
    if map_changed || prev.is_some_and(|p| p.phase != "gameover") && cur.phase == "gameover" {
        out.push(json!({ "ev": "map", "map": cur.map, "phase": cur.phase }));
    }
    let Some(p) = prev else { return out };
    // Same player on screen both times, and it is me: only then do health and kills mean anything.
    if !(p.me && cur.me) || p.map != cur.map {
        return out;
    }
    if p.health > 0 && cur.health == 0 && p.round == cur.round && cur.phase == "live" {
        out.push(json!({ "ev": "death", "round": cur.round, "map": cur.map, "at": at }));
    }
    if cur.round_kills > p.round_kills {
        out.push(json!({ "ev": "kill", "round": cur.round, "roundKills": cur.round_kills, "headshot": cur.round_hs > p.round_hs }));
    }
    if p.round_phase != "over" && cur.round_phase == "over" {
        let won = !cur.team.is_empty() && cur.win_team == cur.team;
        out.push(json!({ "ev": "round", "round": cur.round, "winner": cur.win_team, "won": won, "roundKills": cur.round_kills }));
    }
    out
}

/// Decides when a `live` event goes out: at most one per `LIVE_EVERY_MS`, and only if it differs from the last one sent.
#[derive(Default, Debug)]
pub struct LiveGate {
    last_at: u64,
    last: Option<Live>,
}

impl LiveGate {
    pub fn pass(&mut self, live: &Live, now: u64) -> bool {
        if self.last.as_ref() == Some(live) || (self.last.is_some() && now < self.last_at + LIVE_EVERY_MS) {
            return false;
        }
        self.last_at = now;
        self.last = Some(live.clone());
        true
    }
}

pub fn live_event(l: &Live, at: u64) -> Value {
    json!({ "ev": "live", "map": l.map, "phase": l.phase, "round": l.round, "ct": l.ct, "tScore": l.t, "health": l.health, "armor": l.armor, "money": l.money, "roundKills": l.round_kills, "alive": l.health > 0, "at": at })
}

#[cfg(test)]
mod tests {
    #[test]
    fn token_shape_is_strict() {
        let id = "abcdefgh23";
        let secret = "abcdefghijkmnpqrstuvwxyz23456789";
        assert_eq!(token_user(&format!("g_{id}_{secret}")), Some(id));
        assert_eq!(token_user(&format!("g_{id}_{}", &secret[1..])), None);
        assert_eq!(token_user(&format!("g_{id}_{secret}x")), None);
        assert_eq!(token_user(&format!("g_{}_{secret}", &id[1..])), None);
        assert_eq!(token_user(&format!("g_ABCDEFGH23_{secret}")), None);
        assert_eq!(token_user(&format!("g_abcdefgh2l_{secret}")), None);
        assert_eq!(token_user(&format!("x_{id}_{secret}")), None);
        assert_eq!(token_user("g__"), None);
        assert_eq!(token_user(""), None);
    }

    #[test]
    fn throttle_is_bounded_and_limits_one_key() {
        let mut t = Throttle::new(4, 10.0);
        let passed = (0..50).filter(|_| t.allow("a", 1000)).count();
        assert_eq!(passed, 10);
        for i in 0..100 {
            t.allow(&format!("k{i}"), 1000);
            assert!(t.len() <= 4);
        }
        assert!(t.allow("a", 1000 + 200));
    }

    #[test]
    fn long_text_is_cut() {
        let v = json!({ "provider": { "steamid": "1" }, "map": { "name": "x".repeat(5000) } });
        assert_eq!(parse(&v).unwrap().map.len(), 64);
    }
    use super::*;

    fn payload(me: bool, health: u64, round: u64, round_phase: &str, kills: u64, hs: u64) -> Value {
        json!({
            "provider": { "steamid": "1" },
            "map": { "name": "de_mirage", "phase": "live", "round": round, "team_ct": { "score": 3 }, "team_t": { "score": 4 } },
            "round": { "phase": round_phase, "win_team": if round_phase == "over" { "CT" } else { "" } },
            "player": { "steamid": if me { "1" } else { "2" }, "team": "CT",
                "state": { "health": health, "armor": 50, "money": 800, "round_kills": kills, "round_killhs": hs } }
        })
    }
    fn snap(me: bool, health: u64, round: u64, rp: &str, kills: u64, hs: u64) -> Snap {
        parse(&payload(me, health, round, rp, kills, hs)).unwrap()
    }
    fn names(v: &[Value]) -> Vec<String> {
        v.iter().map(|e| e["ev"].as_str().unwrap().to_string()).collect()
    }

    #[test]
    fn parses_and_needs_provider() {
        let a = snap(true, 100, 5, "live", 0, 0);
        assert_eq!((a.map.as_str(), a.round, a.ct, a.t, a.health, a.money, a.me), ("de_mirage", 5, 3, 4, 100, 800, true));
        assert!(parse(&json!({ "map": {} })).is_none());
        assert!(!snap(false, 100, 5, "live", 0, 0).me);
    }

    #[test]
    fn death_only_when_health_drops_to_zero_in_the_same_round() {
        let (a, b) = (snap(true, 40, 5, "live", 0, 0), snap(true, 0, 5, "live", 0, 0));
        let ev = events(Some(&a), &b, 99);
        assert_eq!(names(&ev), ["death"]);
        assert_eq!(ev[0], json!({ "ev": "death", "round": 5, "map": "de_mirage", "at": 99 }));
        // Already dead: no second death.
        assert!(events(Some(&b), &b, 100).is_empty());
        // New round: health 0 -> 100 is not a death, and 100 -> 0 across rounds is not either.
        assert!(events(Some(&snap(true, 100, 5, "live", 0, 0)), &snap(true, 0, 6, "live", 0, 0), 1).is_empty());
        // Not in the live phase (warmup).
        let mut w = b.clone();
        w.phase = "warmup".into();
        assert!(events(Some(&a), &w, 1).is_empty());
        // Health never reaches 0 from above.
        assert!(events(Some(&b), &snap(true, 100, 6, "freezetime", 0, 0), 1).is_empty());
    }

    #[test]
    fn kill_when_round_kills_rises() {
        let a = snap(true, 100, 5, "live", 1, 0);
        let ev = events(Some(&a), &snap(true, 100, 5, "live", 2, 1), 1);
        assert_eq!(ev, vec![json!({ "ev": "kill", "round": 5, "roundKills": 2, "headshot": true })]);
        let ev = events(Some(&a), &snap(true, 100, 5, "live", 2, 0), 1);
        assert_eq!(ev[0]["headshot"], json!(false));
        assert!(events(Some(&a), &a, 1).is_empty());
        // A new round resets the counter: that is not a kill.
        assert!(events(Some(&a), &snap(true, 100, 6, "freezetime", 0, 0), 1).is_empty());
    }

    #[test]
    fn round_over_with_win() {
        let a = snap(true, 100, 5, "live", 3, 0);
        let b = snap(true, 100, 5, "over", 3, 0);
        let ev = events(Some(&a), &b, 1);
        assert_eq!(ev, vec![json!({ "ev": "round", "round": 5, "winner": "CT", "won": true, "roundKills": 3 })]);
        // Lost: the other team won.
        let mut lost = b.clone();
        lost.win_team = "T".into();
        assert_eq!(events(Some(&a), &lost, 1)[0]["won"], json!(false));
        // Fires once.
        assert!(events(Some(&b), &b, 2).is_empty());
    }

    #[test]
    fn spectating_makes_no_death_kill_or_round() {
        let a = snap(false, 40, 5, "live", 0, 0);
        let b = snap(false, 0, 5, "over", 2, 1);
        assert!(events(Some(&a), &b, 1).is_empty());
        // Switching from someone else to me does not compare their numbers with mine.
        assert!(events(Some(&b), &snap(true, 0, 5, "live", 0, 0), 1).is_empty());
        // But live still goes out for the one on screen.
        assert_eq!(b.live().health, 0);
    }

    #[test]
    fn map_events() {
        let a = snap(true, 100, 5, "live", 0, 0);
        assert_eq!(names(&events(None, &a, 1)), ["map"]);
        assert!(events(Some(&a), &a, 1).is_empty());
        let mut other = a.clone();
        other.map = "de_dust2".into();
        assert_eq!(names(&events(Some(&a), &other, 1)), ["map"]);
        let mut over = a.clone();
        over.phase = "gameover".into();
        let ev = events(Some(&a), &over, 1);
        assert_eq!(ev, vec![json!({ "ev": "map", "map": "de_mirage", "phase": "gameover" })]);
        assert!(events(Some(&over), &over, 2).is_empty());
    }

    #[test]
    fn live_is_throttled_and_only_on_change() {
        let mut g = LiveGate::default();
        let a = snap(true, 100, 5, "live", 0, 0).live();
        let mut b = a.clone();
        b.money = 900;
        assert!(g.pass(&a, 1000));
        assert!(!g.pass(&b, 1100), "too soon");
        assert!(!g.pass(&a, 2000), "unchanged");
        assert!(g.pass(&b, 1500));
        assert!(!g.pass(&b, 9000), "same again");
        assert!(g.pass(&a, 9000));
        let e = live_event(&a, 7);
        assert_eq!(e["ev"], "live");
        assert_eq!(e["alive"], json!(true));
        assert_eq!(e["roundKills"], json!(0));
    }
}
