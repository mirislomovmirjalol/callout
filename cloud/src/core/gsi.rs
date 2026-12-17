//! CS2 Game State Integration: turns the game's JSON posts into small events. Pure: no clock, no storage.
//!
//! The Hub keeps the previous `Snap` of a user in memory and calls `events` for each new one. Events are
//! `{ "ev": ..., ... }` objects (the Hub adds `"t":"game"`). `death`, `kill` and `round` are only made when the
//! player on screen is the account's own player (`player.steamid == provider.steamid`); a spectated player only
//! gets `live` and `map`.

use serde_json::{json, Value};

/// Least time between two `live` events.
/// No time gate any more: CS2 already posts at most every 0.1 s (`throttle`), and a gate dropped quick changes
/// (a grenade in hand for 0.3 s) and could hold the last change back until the next 10 s heartbeat.
pub const LIVE_EVERY_MS: u64 = 0;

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
    /// `planted`, `defused`, `exploded` or empty.
    pub bomb: String,
    pub helmet: bool,
    pub defuse_kit: bool,
    pub flashed: u64,
    pub round_damage: u64,
    pub kills: u64,
    pub assists: u64,
    pub deaths: u64,
    pub mvps: u64,
    /// Short name of the weapon in hand and its clip and reserve.
    pub weapon: String,
    pub ammo: u64,
    pub reserve: u64,
    pub primary: String,
    pub secondary: String,
    /// One entry per grenade.
    pub grenades: Vec<String>,
    /// Last 10 round winners, `CT` or `T`, in round order.
    pub wins: Vec<String>,
    /// `map.mode` (`competitive`, `casual`, ...), empty when unknown.
    pub mode: String,
    /// Last 30 round results as the game names them (`ct_win_elimination`, `t_win_bomb`, ...), in round order.
    pub history: Vec<String>,
    /// `x, y, z` of the player on screen.
    pub pos: Option<[f64; 3]>,
    /// Facing angle in degrees (0 = +x, counter-clockwise).
    pub yaw: Option<f64>,
    /// The game's own countdown (`phase_countdowns`): `freezetime`, `live`, `bomb`, `defuse`, `over`, ... and seconds
    /// left. CS2 sends it only to spectators and GOTV (also while you are dead and watching a teammate), never while
    /// you play: when it is there it is exact, otherwise the PC estimates.
    pub cd_phase: String,
    pub cd_left: Option<f64>,
}

/// The part of a snap the phone shows. Sent only when it changed.
#[derive(Clone, Debug, PartialEq)]
pub struct Live {
    pub map: String,
    pub phase: String,
    pub round: u64,
    pub round_phase: String,
    pub bomb: String,
    pub team: String,
    pub ct: u64,
    pub t: u64,
    pub health: u64,
    pub armor: u64,
    pub helmet: bool,
    pub defuse_kit: bool,
    pub money: u64,
    pub flashed: u64,
    pub round_kills: u64,
    pub round_damage: u64,
    pub kills: u64,
    pub assists: u64,
    pub deaths: u64,
    pub mvps: u64,
    pub weapon: String,
    pub ammo: u64,
    pub reserve: u64,
    pub primary: String,
    pub secondary: String,
    pub grenades: Vec<String>,
    pub wins: Vec<String>,
    pub mode: String,
    pub history: Vec<String>,
    /// The player on screen is the account's own (false while dead and watching a teammate).
    pub own: bool,
}

impl Snap {
    pub fn live(&self) -> Live {
        Live {
            map: self.map.clone(),
            phase: self.phase.clone(),
            round: self.round,
            round_phase: self.round_phase.clone(),
            bomb: self.bomb.clone(),
            team: self.team.clone(),
            ct: self.ct,
            t: self.t,
            health: self.health,
            armor: self.armor,
            helmet: self.helmet,
            defuse_kit: self.defuse_kit,
            money: self.money,
            flashed: self.flashed,
            round_kills: self.round_kills,
            round_damage: self.round_damage,
            kills: self.kills,
            assists: self.assists,
            deaths: self.deaths,
            mvps: self.mvps,
            weapon: self.weapon.clone(),
            ammo: self.ammo,
            reserve: self.reserve,
            primary: self.primary.clone(),
            secondary: self.secondary.clone(),
            grenades: self.grenades.clone(),
            wins: self.wins.clone(),
            mode: self.mode.clone(),
            history: self.history.clone(),
            own: self.me,
        }
    }

    /// A position sample worth sending: it is me, alive, in a live match or warmup.
    pub fn pos_event(&self, at: u64) -> Option<Value> {
        let ([x, y, z], yaw) = (self.pos?, self.yaw?);
        (self.me && self.health > 0 && matches!(self.phase.as_str(), "live" | "warmup")).then(|| json!({ "ev": "pos", "x": r1(x), "y": r1(y), "z": r1(z), "yaw": r1(yaw), "at": at }))
    }
}

fn r1(v: f64) -> f64 {
    (v * 10.0).round() / 10.0
}

/// Longest text we keep from a payload (names, phases, ids), so what the Hub holds in memory stays small.
const MAX_TEXT: usize = 64;

fn s(v: &Value, path: &[&str]) -> String {
    path.iter().try_fold(v, |v, k| v.get(*k)).and_then(Value::as_str).unwrap_or_default().chars().take(MAX_TEXT).collect()
}
fn n(v: &Value, path: &[&str]) -> u64 {
    path.iter().try_fold(v, |v, k| v.get(*k)).and_then(Value::as_u64).unwrap_or(0)
}

fn b(v: &Value, path: &[&str]) -> bool {
    path.iter().try_fold(v, |v, k| v.get(*k)).and_then(Value::as_bool).unwrap_or(false)
}

/// `"1.5, -2, 3"` -> numbers. `None` unless there are exactly three finite ones.
fn vec3(v: &Value, path: &[&str]) -> Option<[f64; 3]> {
    let text = path.iter().try_fold(v, |v, k| v.get(*k))?.as_str()?;
    let mut it = text.split(',').map(|p| p.trim().parse::<f64>().ok().filter(|x| x.is_finite()));
    let out = [it.next()??, it.next()??, it.next()??];
    it.next().is_none().then_some(out)
}

/// Weapons by type: (active name, clip, reserve), primary, secondary, grenades.
fn weapons(v: &Value) -> (String, u64, u64, String, String, Vec<String>) {
    let (mut active, mut clip, mut reserve) = (String::new(), 0, 0);
    let (mut primary, mut secondary, mut grenades) = (String::new(), String::new(), Vec::new());
    let Some(map) = v.get("player").and_then(|p| p.get("weapons")).and_then(Value::as_object) else {
        return (active, clip, reserve, primary, secondary, grenades);
    };
    let mut list: Vec<(&String, &Value)> = map.iter().collect();
    list.sort_by_key(|(k, _)| k.trim_start_matches("weapon_").parse::<u32>().unwrap_or(u32::MAX));
    for (_, w) in list.into_iter().take(16) {
        let kind = s(w, &["type"]);
        let raw = s(w, &["name"]);
        let name = if kind == "Knife" { "knife".to_string() } else { raw.strip_prefix("weapon_").unwrap_or(&raw).to_string() };
        if s(w, &["state"]) == "active" {
            active = name.clone();
            clip = n(w, &["ammo_clip"]);
            reserve = n(w, &["ammo_reserve"]);
        }
        match kind.as_str() {
            "Rifle" | "SniperRifle" | "SubmachineGun" | "Shotgun" | "Machine Gun" => primary = name,
            "Pistol" => secondary = name,
            "Grenade" => {
                // The game gives the count in ammo_reserve; a flashbang is the only one you can hold twice.
                // A thrown last grenade can linger for a moment with 0 left: that is 0, not 1.
                let cap = if name == "flashbang" { 2 } else { 1 };
                let count = if w.get("ammo_reserve").is_some() { n(w, &["ammo_reserve"]).min(cap) } else { 1 };
                grenades.extend(std::iter::repeat_n(name, count as usize));
            }
            _ => {}
        }
    }
    (active, clip, reserve, primary, secondary, grenades)
}

/// `map.round_wins` is `{"1": "ct_win_elimination", "2": "t_win_bomb", ...}`: every round's result, in round order.
fn round_reasons(v: &Value) -> Vec<String> {
    let Some(m) = v.get("map").and_then(|m| m.get("round_wins")).and_then(Value::as_object) else { return Vec::new() };
    let mut rounds: Vec<(u32, &str)> = m.iter().filter_map(|(k, w)| Some((k.parse().ok()?, w.as_str()?))).collect();
    rounds.sort_by_key(|(k, _)| *k);
    rounds.into_iter().filter(|(_, w)| w.starts_with("ct_") || w.starts_with("t_")).map(|(_, w)| w.chars().take(MAX_TEXT).collect()).collect()
}

/// The side that won a round result like `ct_win_defuse`.
fn winner(reason: &str) -> &'static str {
    if reason.starts_with("ct_") { "CT" } else { "T" }
}

/// How many round results `live` carries.
pub const HISTORY_LEN: usize = 30;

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
    let (weapon, ammo, reserve, primary, secondary, grenades) = weapons(v);
    let forward = vec3(v, &["player", "forward"]);
    let reasons = round_reasons(v);
    let wins: Vec<String> = reasons.iter().map(|r| winner(r).to_string()).collect();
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
        bomb: Some(s(v, &["round", "bomb"])).filter(|b| matches!(b.as_str(), "planted" | "defused" | "exploded")).unwrap_or_default(),
        helmet: b(v, &["player", "state", "helmet"]),
        defuse_kit: b(v, &["player", "state", "defusekit"]),
        flashed: n(v, &["player", "state", "flashed"]),
        round_damage: n(v, &["player", "state", "round_totaldmg"]),
        kills: n(v, &["player", "match_stats", "kills"]),
        assists: n(v, &["player", "match_stats", "assists"]),
        deaths: n(v, &["player", "match_stats", "deaths"]),
        mvps: n(v, &["player", "match_stats", "mvps"]),
        weapon,
        ammo,
        reserve,
        primary,
        secondary,
        grenades,
        wins: wins[wins.len().saturating_sub(10)..].to_vec(),
        mode: s(v, &["map", "mode"]),
        history: reasons[reasons.len().saturating_sub(HISTORY_LEN)..].to_vec(),
        pos: vec3(v, &["player", "position"]),
        yaw: forward.map(|f| f[1].atan2(f[0]).to_degrees()),
        cd_phase: s(v, &["phase_countdowns", "phase"]),
        cd_left: s(v, &["phase_countdowns", "phase_ends_in"]).trim().parse::<f64>().ok().filter(|x| x.is_finite() && *x >= 0.0),
    })
}

/// The events one payload makes, given the previous one. `at` is the server time in ms.
pub fn events(prev: Option<&Snap>, cur: &Snap, at: u64) -> Vec<Value> {
    let mut out = Vec::new();
    let map_changed = prev.map_or(!cur.map.is_empty(), |p| p.map != cur.map && !cur.map.is_empty());
    if map_changed || prev.is_some_and(|p| p.phase != "gameover") && cur.phase == "gameover" {
        out.push(json!({ "ev": "map", "map": cur.map, "phase": cur.phase }));
    }
    // The bomb is the round's, whoever is on screen.
    if !cur.bomb.is_empty() && prev.is_none_or(|p| p.bomb != cur.bomb) {
        out.push(json!({ "ev": "bomb", "state": cur.bomb, "at": at }));
    }
    let Some(p) = prev else { return out };
    // Alive on screen, then mid-round the game shows somebody else: I died and it cut straight to a teammate
    // (sometimes no post with 0 health comes first).
    if p.me && p.health > 0 && !cur.me && p.map == cur.map && p.round == cur.round && cur.phase == "live" && cur.round_phase == "live" {
        out.push(json!({ "ev": "death", "round": cur.round, "map": cur.map, "at": at }));
    }
    // Same player on screen both times, and it is me: only then do health and kills mean anything.
    if !(p.me && cur.me) || p.map != cur.map {
        return out;
    }
    if p.health > 0 && cur.health == 0 && p.round == cur.round && cur.phase == "live" {
        out.push(json!({ "ev": "death", "round": cur.round, "map": cur.map, "at": at }));
    }
    // A grenade left my hand: one fewer of a kind, alive both times, same round. Seen here on every post from the
    // game (the `live` event to the PC can skip the short moment the grenade was in hand).
    if p.health > 0 && cur.health > 0 && p.round == cur.round {
        for kind in ["smokegrenade", "molotov", "incgrenade", "flashbang", "hegrenade", "decoy"] {
            let before = p.grenades.iter().filter(|g| g.as_str() == kind).count();
            let after = cur.grenades.iter().filter(|g| g.as_str() == kind).count();
            if after < before {
                out.push(json!({ "ev": "nade", "kind": kind, "round": cur.round, "at": at }));
            }
        }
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

/// The game's countdown goes out when its phase changes, else at most once a second.
#[derive(Default, Debug)]
pub struct CdGate {
    last_at: u64,
    phase: String,
}

impl CdGate {
    pub fn event(&mut self, cur: &Snap, now: u64) -> Option<Value> {
        let left = cur.cd_left?;
        if cur.cd_phase.is_empty() || (cur.cd_phase == self.phase && now < self.last_at + 1000) {
            return None;
        }
        self.last_at = now;
        self.phase = cur.cd_phase.clone();
        Some(json!({ "ev": "cd", "phase": cur.cd_phase, "endsIn": (left * 10.0).round() / 10.0, "at": now }))
    }
}

/// At most `POS_EVERY_MS` between two `pos` events.
pub const POS_EVERY_MS: u64 = 250;

#[derive(Default, Debug)]
pub struct PosGate {
    last_at: Option<u64>,
}

impl PosGate {
    pub fn pass(&mut self, now: u64) -> bool {
        if self.last_at.is_some_and(|l| now < l + POS_EVERY_MS) {
            return false;
        }
        self.last_at = Some(now);
        true
    }
}

pub fn live_event(l: &Live, at: u64) -> Value {
    json!({
        "ev": "live", "map": l.map, "phase": l.phase, "round": l.round, "roundPhase": l.round_phase, "bomb": l.bomb,
        "team": l.team, "ct": l.ct, "tScore": l.t, "health": l.health, "armor": l.armor, "helmet": l.helmet,
        "defuseKit": l.defuse_kit, "money": l.money, "flashed": l.flashed, "roundKills": l.round_kills,
        "roundDamage": l.round_damage, "kills": l.kills, "assists": l.assists, "deaths": l.deaths, "mvps": l.mvps,
        "alive": l.health > 0, "weapon": l.weapon, "ammo": l.ammo, "reserve": l.reserve, "primary": l.primary,
        "secondary": l.secondary, "grenades": l.grenades, "wins": l.wins, "mode": l.mode, "history": l.history, "own": l.own, "at": at
    })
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
    fn cut_to_a_teammate_mid_round_is_a_death() {
        let a = snap(true, 60, 5, "live", 0, 0);
        let b = snap(false, 100, 5, "live", 0, 0);
        assert_eq!(names(&events(Some(&a), &b, 1)), ["death"]);
        // Already at 0 before the cut: that death was sent already.
        assert!(events(Some(&snap(true, 0, 5, "live", 0, 0)), &b, 2).is_empty());
        // Round over: watching someone else then is not a death.
        assert!(events(Some(&snap(true, 60, 5, "over", 0, 0)), &snap(false, 100, 5, "over", 0, 0), 3).is_empty());
        assert!(!b.live().own && a.live().own);
    }

    #[test]
    fn countdown_when_the_game_sends_one() {
        let mut v = cs2();
        v["phase_countdowns"] = json!({ "phase": "bomb", "phase_ends_in": "31.4" });
        let c = parse(&v).unwrap();
        assert_eq!((c.cd_phase.as_str(), c.cd_left), ("bomb", Some(31.4)));
        let mut g = CdGate::default();
        assert_eq!(g.event(&c, 1000), Some(json!({ "ev": "cd", "phase": "bomb", "endsIn": 31.4, "at": 1000 })));
        assert!(g.event(&c, 1500).is_none());
        assert!(g.event(&c, 2000).is_some());
        assert!(g.event(&parse(&cs2()).unwrap(), 9000).is_none(), "no countdown, nothing");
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
    fn live_only_on_change() {
        let mut g = LiveGate::default();
        let a = snap(true, 100, 5, "live", 0, 0).live();
        let mut b = a.clone();
        b.money = 900;
        assert!(g.pass(&a, 1000));
        assert!(!g.pass(&a, 1050), "unchanged");
        assert!(g.pass(&b, 1100), "a change goes out at once");
        assert!(!g.pass(&b, 9000), "same again");
        assert!(g.pass(&a, 9000));
        let e = live_event(&a, 7);
        assert_eq!(e["ev"], "live");
        assert_eq!(e["alive"], json!(true));
        assert_eq!(e["roundKills"], json!(0));
    }

    /// A trimmed CS2 payload: me (T side), AK in hand, a pistol, a flashbang and a smoke, bomb planted.
    fn cs2() -> Value {
        json!({
            "provider": { "name": "Counter-Strike 2", "appid": 730, "steamid": "76561198000000001", "timestamp": 1700000000 },
            "map": { "name": "de_mirage", "phase": "live", "round": 12, "team_ct": { "score": 7 }, "team_t": { "score": 4 },
                "round_wins": { "3": "t_win_bomb", "1": "ct_win_elimination", "2": "ct_win_defuse", "4": "t_win_elimination", "5": "ct_win_time" } },
            "round": { "phase": "live", "bomb": "planted" },
            "player": { "steamid": "76561198000000001", "name": "me", "team": "T",
                "position": "-1234.5, 678.25, -10.0", "forward": "0.0, 1.0, 0.0",
                "state": { "health": 87, "armor": 100, "helmet": true, "defusekit": false, "flashed": 12, "money": 3400, "round_kills": 1, "round_killhs": 1, "round_totaldmg": 142 },
                "match_stats": { "kills": 14, "assists": 3, "deaths": 9, "score": 40, "mvps": 2 },
                "weapons": {
                    "weapon_0": { "name": "weapon_knife_t", "type": "Knife", "state": "holstered" },
                    "weapon_1": { "name": "weapon_glock", "type": "Pistol", "ammo_clip": 20, "ammo_clip_max": 20, "ammo_reserve": 120, "state": "holstered" },
                    "weapon_2": { "name": "weapon_ak47", "type": "Rifle", "ammo_clip": 22, "ammo_clip_max": 30, "ammo_reserve": 90, "state": "active" },
                    "weapon_3": { "name": "weapon_flashbang", "type": "Grenade", "ammo_reserve": 2, "state": "holstered" },
                    "weapon_4": { "name": "weapon_smokegrenade", "type": "Grenade", "ammo_reserve": 1, "state": "holstered" },
                    "weapon_5": { "name": "weapon_c4", "type": "C4", "state": "holstered" }
                } }
        })
    }

    #[test]
    fn parses_a_cs2_payload() {
        let c = parse(&cs2()).unwrap();
        assert_eq!((c.team.as_str(), c.bomb.as_str(), c.helmet, c.defuse_kit, c.flashed, c.round_damage), ("T", "planted", true, false, 12, 142));
        assert_eq!((c.kills, c.assists, c.deaths, c.mvps), (14, 3, 9, 2));
        assert_eq!((c.weapon.as_str(), c.ammo, c.reserve, c.primary.as_str(), c.secondary.as_str()), ("ak47", 22, 90, "ak47", "glock"));
        assert_eq!(c.grenades, ["flashbang", "flashbang", "smokegrenade"]);
        assert_eq!(c.wins, ["CT", "CT", "T", "T", "CT"]);
        assert_eq!(c.history, ["ct_win_elimination", "ct_win_defuse", "t_win_bomb", "t_win_elimination", "ct_win_time"]);
        assert_eq!(c.pos, Some([-1234.5, 678.25, -10.0]));
        assert_eq!(c.yaw, Some(90.0));
        let e = live_event(&c.live(), 5);
        assert_eq!(e["tScore"], json!(4));
        assert_eq!(e["history"][2], json!("t_win_bomb"));
        assert!(e["mode"].is_string());
        assert_eq!(e["roundPhase"], json!("live"));
        assert_eq!(e["defuseKit"], json!(false));
        assert_eq!(e["grenades"], json!(["flashbang", "flashbang", "smokegrenade"]));
    }

    #[test]
    fn knife_in_hand_and_only_last_ten_wins() {
        let mut v = cs2();
        v["player"]["weapons"]["weapon_2"]["state"] = json!("holstered");
        v["player"]["weapons"]["weapon_0"]["state"] = json!("active");
        let wins: serde_json::Map<String, Value> = (1..=14).map(|i| (i.to_string(), json!(if i % 2 == 0 { "t_win_bomb" } else { "ct_win_elimination" }))).collect();
        v["map"]["round_wins"] = Value::Object(wins);
        let c = parse(&v).unwrap();
        assert_eq!(c.weapon, "knife");
        assert_eq!(c.wins.len(), 10);
        assert_eq!(c.history.len(), 14);
        assert_eq!(c.wins[0], "CT");
        assert_eq!(c.wins[9], "T");
        // No weapons, no position: empty, not an error.
        let bare = parse(&json!({ "provider": { "steamid": "1" } })).unwrap();
        assert!((bare.weapon.as_str(), bare.pos, bare.yaw, bare.grenades.len()) == ("", None, None, 0));
    }

    #[test]
    fn yaw_is_atan2_in_degrees() {
        let mut v = cs2();
        for (f, want) in [("1.0, 0.0, 0.0", 0.0), ("-1.0, 0.0, 0.0", 180.0), ("0.0, -1.0, 0.5", -90.0)] {
            v["player"]["forward"] = json!(f);
            assert_eq!(parse(&v).unwrap().yaw, Some(want));
        }
        v["player"]["forward"] = json!("1, 2");
        assert_eq!(parse(&v).unwrap().yaw, None);
    }

    #[test]
    fn pos_only_when_alive_live_and_me() {
        let c = parse(&cs2()).unwrap();
        assert_eq!(c.pos_event(9), Some(json!({ "ev": "pos", "x": -1234.5, "y": 678.3, "z": -10.0, "yaw": 90.0, "at": 9 })));
        let mut dead = c.clone();
        dead.health = 0;
        assert!(dead.pos_event(9).is_none());
        let mut spec = c.clone();
        spec.me = false;
        assert!(spec.pos_event(9).is_none());
        let mut warm = c.clone();
        warm.phase = "warmup".into();
        assert!(warm.pos_event(9).is_some(), "warmup counts: that is when people try it");
        let mut menu = c.clone();
        menu.phase = "gameover".into();
        assert!(menu.pos_event(9).is_none());
    }

    #[test]
    fn pos_is_four_a_second() {
        let mut g = PosGate::default();
        assert!(g.pass(1000));
        assert!(!g.pass(1100));
        assert!(!g.pass(1249));
        assert!(g.pass(1250));
        assert_eq!((0..1000).step_by(10).filter(|i| g.pass(5000 + i)).count(), 4);
    }

    #[test]
    fn bomb_event_on_change() {
        let mut a = parse(&cs2()).unwrap();
        a.bomb = String::new();
        let planted = parse(&cs2()).unwrap();
        assert_eq!(events(Some(&a), &planted, 7), vec![json!({ "ev": "bomb", "state": "planted", "at": 7 })]);
        assert!(events(Some(&planted), &planted, 8).is_empty());
        let mut defused = planted.clone();
        defused.bomb = "defused".into();
        assert_eq!(events(Some(&planted), &defused, 9)[0]["state"], json!("defused"));
        // Leaving the state (new round) says nothing; a spectated player still gets it.
        assert!(events(Some(&defused), &a, 10).is_empty());
        let mut spec = planted.clone();
        spec.me = false;
        let mut spec_before = a.clone();
        spec_before.me = false;
        assert_eq!(names(&events(Some(&spec_before), &spec, 1)), ["bomb"]);
        // First payload of a connection that finds the bomb already planted.
        assert_eq!(names(&events(None, &planted, 1)), ["map", "bomb"]);
    }

    #[test]
    fn a_thrown_smoke_is_an_event() {
        let a = parse(&cs2()).unwrap();
        let mut b = a.clone();
        b.grenades.retain(|g| g != "smokegrenade");
        assert_eq!(events(Some(&a), &b, 5).iter().filter(|e| e["ev"] == "nade").map(|e| e["kind"].clone()).collect::<Vec<_>>(), vec![json!("smokegrenade")]);
        assert!(events(Some(&b), &a, 6).iter().all(|e| e["ev"] != "nade"), "buying is not throwing");
    }

    #[test]
    fn live_changes_with_new_fields() {
        let mut g = LiveGate::default();
        let a = parse(&cs2()).unwrap().live();
        let mut b = a.clone();
        b.ammo -= 1;
        assert!(g.pass(&a, 1000));
        assert!(g.pass(&b, 2000));
        let mut c = b.clone();
        c.wins.push("T".into());
        assert!(g.pass(&c, 3000));
    }

    #[test]
    fn game_relay_sets_from_and_limits_size() {
        let out = crate::core::game_relay(br#"{"t":"game","from":"evil","me":{"hp":5},"pos":{"x":1}}"#, "abc").unwrap();
        assert_eq!(serde_json::from_str::<Value>(&out).unwrap(), json!({ "t": "game", "from": "abc", "me": { "hp": 5 }, "pos": { "x": 1 } }));
        assert!(crate::core::game_relay(br#"{"t":"chat"}"#, "abc").is_none());
        assert!(crate::core::game_relay(b"[1]", "abc").is_none());
        let big = format!(r#"{{"t":"game","x":"{}"}}"#, "a".repeat(2100));
        assert!(crate::core::game_relay(big.as_bytes(), "abc").is_none());
    }
}
