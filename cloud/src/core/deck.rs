//! Phone deck. Pairing has two steps, so a photographed or leaked QR code is worth little:
//!
//! 1. The PC asks for a pairing code (`deck_open`): 8 characters of a 31 letter alphabet (about 40 bits),
//!    valid 2 minutes, usable once. The QR holds `/d/<space>/<code>`.
//! 2. The phone opens `/ws?space=<space>&pair=<code>`. The server burns the code, makes a 128 bit token
//!    for that phone and sends it in `deck_hello`. The phone keeps it and reconnects with
//!    `/ws?space=<space>&deck=<token>`, no code needed, for as long as the PC socket lives.
//!
//! Every pairing attempt costs the space one slot of a small budget (`PAIR_BURST`, `PAIR_EVERY_MS`), right or
//! wrong, and an empty budget is refused before the code is even looked at, so codes cannot be guessed.
//! `deck_close` revokes every phone; a PC that leaves takes its codes and tokens with it.
//!
//! PC to server: `deck_open`, `deck_close`, `deck_state`, `deck_levels`, `deck_chat`, `deck_clip`, `deck_rtc` (WebRTC offer
//! for the phone's direct video link; the phone answers with `deck_cmd` action `rtc`).
//! Server to PC: `deck_ready{code,ttl}`, `deck_joined{phone,count}`, `deck_left{phone,count}`, `deck_cmd{from,action,args}`.
//! Phone to server: `deck_cmd{action,args}`, `ping`.
//! Server to phone: `deck_hello{id,space,token?}`, the PC's messages as sent, `deck_bye{reason}`, `error`, `pong`.

use super::*;

pub const MAX_PHONES: usize = 2;
pub const CODE_TTL_MS: u64 = 120_000;
pub const CODE_LEN: usize = 8;
const CODE_ALPHABET: &[u8; 31] = b"23456789abcdefghjkmnpqrstuvwxyz";
/// Pairing attempts per space: 8 at once, then one every 3 seconds.
pub const PAIR_BURST: f64 = 8.0;
pub const PAIR_EVERY_MS: f64 = 3000.0;
/// `deck_open` per PC: 5 at once, then one a second.
pub const OPEN_BURST: f64 = 5.0;
pub const OPEN_EVERY_MS: f64 = 1000.0;
/// Burst of 10 commands, then 5 per second (per phone).
pub const CMD_BURST: f64 = 10.0;
pub const CMD_EVERY_MS: f64 = 200.0;
/// Levels from a PC: about 20 per second at most; faster ones are dropped.
pub const LEVELS_BURST: f64 = 5.0;
pub const LEVELS_EVERY_MS: f64 = 50.0;
pub const MAX_ARGS_BYTES: usize = 2048;
/// The phone's WebRTC answer (`rtc`, for the direct video link) carries a whole SDP with its candidates.
pub const MAX_RTC_ARGS_BYTES: usize = 8192;

/// What a PC keeps for its phones. Persisted with the member.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
pub struct DeckAuth {
    pub code: Option<String>,
    /// Unix ms after which `code` is dead.
    pub code_exp: u64,
    /// One per paired phone.
    pub tokens: Vec<String>,
    pub bucket: Bucket,
}

/// A pairing code from random bytes, or None if too many were rejected (ask for more bytes).
/// Bytes at or above 248 are skipped so every letter is equally likely.
pub fn code_from_bytes(bytes: &[u8]) -> Option<String> {
    let n = CODE_ALPHABET.len();
    let limit = 256 - 256 % n;
    let out: String = bytes
        .iter()
        .filter(|b| (**b as usize) < limit)
        .take(CODE_LEN)
        .map(|b| CODE_ALPHABET[*b as usize % n] as char)
        .collect();
    (out.len() == CODE_LEN).then_some(out)
}

/// What a PC may relay to its phones.
pub fn is_relay(t: &str) -> bool {
    matches!(t, "deck_state" | "deck_levels" | "deck_chat" | "deck_clip" | "deck_rtc")
}

/// 128 random bits as base64url without padding (22 characters).
pub fn token_from_bytes(b: &[u8; 16]) -> String {
    const A: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    let mut out = String::with_capacity(22);
    for chunk in b.chunks(3) {
        let n = chunk.iter().enumerate().fold(0u32, |n, (i, v)| n | (*v as u32) << (16 - 8 * i));
        let chars = chunk.len() + 1;
        for i in 0..chars {
            out.push(A[((n >> (18 - 6 * i)) & 63) as usize] as char);
        }
    }
    out
}

/// 22 base64url characters, what `token_from_bytes` makes.
pub fn valid_token(t: &str) -> bool {
    t.len() == 22 && t.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_')
}

/// `^[a-z][a-z0-9_]{0,31}$`
pub fn valid_action(a: &str) -> bool {
    let b = a.as_bytes();
    !b.is_empty()
        && b.len() <= 32
        && b[0].is_ascii_lowercase()
        && b.iter().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || *c == b'_')
}

/// Constant-time-ish equality for tokens.
pub fn same_token(a: &str, b: &str) -> bool {
    a.len() == b.len() && a.bytes().zip(b.bytes()).fold(0u8, |d, (x, y)| d | (x ^ y)) == 0
}

pub fn ready_msg(code: &str) -> String {
    serde_json::json!({ "t": "deck_ready", "code": code, "ttl": CODE_TTL_MS / 1000 }).to_string()
}
pub fn hello_msg(id: &str, space: &str, token: Option<&str>) -> String {
    let mut v = serde_json::json!({ "t": "deck_hello", "id": id, "space": space });
    if let Some(t) = token {
        v["token"] = t.into();
    }
    v.to_string()
}
/// `token` is set when the phone just paired, so the PC can restore it after a reconnect.
pub fn joined_msg(phone: &str, count: usize, token: Option<&str>) -> String {
    let mut v = serde_json::json!({ "t": "deck_joined", "phone": phone, "count": count });
    if let Some(t) = token {
        v["token"] = t.into();
    }
    v.to_string()
}
pub fn left_msg(phone: &str, count: usize) -> String {
    serde_json::json!({ "t": "deck_left", "phone": phone, "count": count }).to_string()
}
/// Why a phone is sent away: `pc_left`, `disconnected` (the PC pressed Disconnect) or `replaced` (same phone opened again).
pub fn bye_msg(reason: &str) -> String {
    serde_json::json!({ "t": "deck_bye", "reason": reason }).to_string()
}

/// A phone command, as the PC receives it. Rate-limited per phone through `bucket`.
pub fn cmd_out(
    from: &str,
    owner: &str,
    action: &str,
    args: Option<&RawValue>,
    bucket: &mut Bucket,
    now_ms: u64,
) -> Result<Out, Code> {
    let max = if action == "rtc" { MAX_RTC_ARGS_BYTES } else { MAX_ARGS_BYTES };
    if !valid_action(action) || args.is_some_and(|a| a.get().len() > max) {
        return Err(Code::BadRequest);
    }
    if !bucket.take(now_ms as f64, CMD_BURST, CMD_EVERY_MS) {
        return Err(Code::SlowDown);
    }
    let mut v = serde_json::json!({ "t": "deck_cmd", "from": from, "action": action });
    if let Some(a) = args {
        v["args"] = serde_json::from_str(a.get()).unwrap_or(serde_json::Value::Null);
    }
    Ok(Out { to: Target::One(owner.to_string()), text: v.to_string() })
}

impl Space {
    /// Issue a fresh pairing code; an older unused one stops working. Rate limited per PC.
    pub fn deck_open(&mut self, id: &str, fresh_code: &str, now_ms: u64) -> Result<(String, Out), Code> {
        let i = self.me(id).ok_or(Code::BadRequest)?;
        let auth = self.members[i].deck.get_or_insert_with(DeckAuth::default);
        if !auth.bucket.take(now_ms as f64, OPEN_BURST, OPEN_EVERY_MS) {
            return Err(Code::SlowDown);
        }
        auth.code = Some(fresh_code.to_string());
        auth.code_exp = now_ms + CODE_TTL_MS;
        Ok((fresh_code.to_string(), Out { to: Target::One(id.to_string()), text: ready_msg(fresh_code) }))
    }

    /// Forget the code and every token. The caller closes the paired phones.
    pub fn deck_close(&mut self, id: &str) -> Result<(), Code> {
        let i = self.me(id).ok_or(Code::BadRequest)?;
        self.members[i].deck = None;
        Ok(())
    }

    /// A phone shows a pairing code. On success the code is burned and the PC's id and the new token come back.
    /// `guard` is the space's attempt budget: it is charged first, so a throttled space answers `SlowDown`
    /// without looking at the code.
    /// `live` are the tokens of phones connected right now: when the PC is full, the oldest token not in `live`
    /// makes room, so a phone that lost its page and scanned again does not use up the slots for good.
    pub fn deck_pair(&mut self, code: &str, fresh_token: &str, now_ms: u64, guard: &mut Bucket, live: &[String]) -> Result<(String, String), Code> {
        if !guard.take(now_ms as f64, PAIR_BURST, PAIR_EVERY_MS) {
            return Err(Code::SlowDown);
        }
        let code = code.to_ascii_lowercase();
        let mut hit = None;
        for (i, m) in self.members.iter().enumerate() {
            // Look at every member so the time taken does not tell which one matched.
            if let Some(a) = m.deck.as_ref() {
                if a.code.as_deref().is_some_and(|c| same_token(c, &code)) && now_ms < a.code_exp {
                    hit = Some(i);
                }
            }
        }
        let i = hit.ok_or(Code::DeckExpired)?;
        let auth = self.members[i].deck.as_mut().expect("matched above");
        if auth.tokens.len() >= MAX_PHONES {
            let idle = auth.tokens.iter().position(|t| !live.iter().any(|l| same_token(l, t)));
            match idle {
                Some(i) => {
                    auth.tokens.remove(i);
                }
                None => return Err(Code::DeckFull),
            }
        }
        auth.code = None;
        auth.tokens.push(fresh_token.to_string());
        Ok((self.members[i].id().to_string(), fresh_token.to_string()))
    }

    /// A PC that reconnected gives its phones' tokens back (it learned them from `deck_joined`).
    pub fn deck_restore(&mut self, id: &str, tokens: &[String], now_ms: u64) -> Result<(), Code> {
        let i = self.me(id).ok_or(Code::BadRequest)?;
        if tokens.len() > MAX_PHONES || !tokens.iter().all(|t| valid_token(t)) {
            return Err(Code::BadRequest);
        }
        let auth = self.members[i].deck.get_or_insert_with(DeckAuth::default);
        if !auth.bucket.take(now_ms as f64, OPEN_BURST, OPEN_EVERY_MS) {
            return Err(Code::SlowDown);
        }
        auth.tokens = tokens.to_vec();
        Ok(())
    }

    /// A returning phone shows its token: the id of the PC that issued it.
    pub fn deck_resume(&self, token: &str) -> Result<String, Code> {
        let mut hit = None;
        for m in &self.members {
            if m.deck.as_ref().is_some_and(|a| a.tokens.iter().fold(false, |f, t| same_token(t, token) | f)) {
                hit = Some(m.id().to_string());
            }
        }
        hit.ok_or(Code::DeckInvalid)
    }

    /// Is `token` still one of `owner`'s?
    pub fn token_valid(&self, owner: &str, token: &str) -> bool {
        self.me(owner).is_some_and(|i| self.members[i].deck.as_ref().is_some_and(|a| a.tokens.iter().any(|t| same_token(t, token))))
    }

    /// May `id` relay deck messages (has asked for a deck)?
    pub fn deck_open_for(&self, id: &str) -> bool {
        self.me(id).is_some_and(|i| self.members[i].deck.is_some())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn space_with(n: usize) -> (Space, Vec<String>) {
        let mut s = Space::default();
        let mut ids = vec![];
        for i in 0..n {
            let id = format!("id{i}");
            let m: In = serde_json::from_value(json!({"t":"join","space":"s","name":format!("N{i}")})).unwrap();
            s.join(&id, &m, &json!([]), 1000 + i as u64).unwrap();
            ids.push(id);
        }
        (s, ids)
    }

    #[test]
    fn token_is_base64url_22() {
        let t = token_from_bytes(&[0xff; 16]);
        assert_eq!(t.len(), 22);
        assert!(t.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_'));
        assert_eq!(token_from_bytes(&[0; 16]), "AAAAAAAAAAAAAAAAAAAAAA");
        assert_eq!(token_from_bytes(b"0123456789abcdef"), "MDEyMzQ1Njc4OWFiY2RlZg");
        assert_ne!(token_from_bytes(&[1; 16]), token_from_bytes(&[2; 16]));
    }

    const T0: u64 = 1_000_000;

    fn open(s: &mut Space, id: &str, code: &str, now: u64) -> Result<(), Code> {
        s.deck_open(id, code, now).map(|_| ())
    }

    #[test]
    fn codes_are_unbiased_and_the_right_size() {
        assert_eq!(code_from_bytes(&[0, 1, 2, 3, 4, 5, 6, 7]).unwrap(), "23456789");
        // 248 and above are skipped, so a short run of them cannot make a short code.
        assert!(code_from_bytes(&[250, 251, 0, 1, 2]).is_none());
        assert_eq!(code_from_bytes(&[255, 0, 1, 2, 3, 4, 5, 6, 7]).unwrap(), "23456789");
        assert!(code_from_bytes(&[247; 8]).unwrap().chars().all(|c| CODE_ALPHABET.contains(&(c as u8))));
    }

    #[test]
    fn open_pair_resume() {
        let (mut s, ids) = space_with(2);
        let (code, out) = s.deck_open(&ids[0], "abcd2345", T0).unwrap();
        assert_eq!(code, "abcd2345");
        assert_eq!(out.to, Target::One(ids[0].clone()));
        assert!(out.text.contains(r#""t":"deck_ready""#) && out.text.contains(r#""ttl":120"#));
        let mut guard = Bucket::default();
        // Another code, wrong space member, or nothing: expired.
        assert_eq!(s.deck_pair("zzzzzzzz", "tok1", T0 + 1, &mut guard, &[]), Err(Code::DeckExpired));
        let (owner, tok) = s.deck_pair("ABCD2345", "tok1", T0 + 2, &mut guard, &[]).unwrap();
        assert_eq!((owner.as_str(), tok.as_str()), (ids[0].as_str(), "tok1"));
        assert_eq!(s.deck_resume("tok1").unwrap(), ids[0]);
        assert!(s.token_valid(&ids[0], "tok1") && !s.token_valid(&ids[1], "tok1"));
        assert_eq!(s.deck_resume("tok2"), Err(Code::DeckInvalid));
        assert_eq!(s.deck_resume(""), Err(Code::DeckInvalid));
        assert!(s.deck_open_for(&ids[0]) && !s.deck_open_for(&ids[1]));
        assert_eq!(s.deck_open("ghost", "x", T0).unwrap_err(), Code::BadRequest);
        assert_eq!(s.deck_close("ghost").unwrap_err(), Code::BadRequest);
    }

    #[test]
    fn a_code_works_once() {
        let (mut s, ids) = space_with(1);
        open(&mut s, &ids[0], "abcd2345", T0).unwrap();
        let mut g = Bucket::default();
        assert!(s.deck_pair("abcd2345", "t1", T0 + 5, &mut g, &[]).is_ok());
        assert_eq!(s.deck_pair("abcd2345", "t2", T0 + 6, &mut g, &[]), Err(Code::DeckExpired));
        assert_eq!(s.deck_resume("t2"), Err(Code::DeckInvalid));
    }

    #[test]
    fn a_code_expires() {
        let (mut s, ids) = space_with(1);
        open(&mut s, &ids[0], "abcd2345", T0).unwrap();
        let mut g = Bucket::default();
        assert_eq!(s.deck_pair("abcd2345", "t", T0 + CODE_TTL_MS, &mut g, &[]), Err(Code::DeckExpired));
        assert!(s.deck_pair("abcd2345", "t", T0 + CODE_TTL_MS - 1, &mut Bucket::default(), &[]).is_ok());
    }

    #[test]
    fn a_new_code_replaces_the_old_one() {
        let (mut s, ids) = space_with(1);
        open(&mut s, &ids[0], "aaaaaaaa", T0).unwrap();
        open(&mut s, &ids[0], "bbbbbbbb", T0 + 10).unwrap();
        let mut g = Bucket::default();
        assert_eq!(s.deck_pair("aaaaaaaa", "t", T0 + 20, &mut g, &[]), Err(Code::DeckExpired));
        assert!(s.deck_pair("bbbbbbbb", "t", T0 + 20, &mut g, &[]).is_ok());
    }

    #[test]
    fn guessing_is_throttled_before_the_code_is_read() {
        let (mut s, ids) = space_with(1);
        open(&mut s, &ids[0], "abcd2345", T0).unwrap();
        let mut g = Bucket::default();
        let wrong = (0..20).map(|_| s.deck_pair("wrongxxx", "t", T0 + 100, &mut g, &[])).collect::<Vec<_>>();
        assert_eq!(wrong.iter().filter(|r| **r == Err(Code::DeckExpired)).count(), 8);
        assert_eq!(wrong.iter().filter(|r| **r == Err(Code::SlowDown)).count(), 12);
        // The right code is refused too while the space is throttled (no oracle) ...
        assert_eq!(s.deck_pair("abcd2345", "t", T0 + 100, &mut g, &[]), Err(Code::SlowDown));
        // ... and works again once the budget refills.
        assert!(s.deck_pair("abcd2345", "t", T0 + 100 + 3000, &mut g, &[]).is_ok());
    }

    #[test]
    fn disconnect_revokes_every_token() {
        let (mut s, ids) = space_with(1);
        open(&mut s, &ids[0], "abcd2345", T0).unwrap();
        s.deck_pair("abcd2345", "t1", T0 + 1, &mut Bucket::default(), &[]).unwrap();
        s.deck_close(&ids[0]).unwrap();
        assert_eq!(s.deck_resume("t1"), Err(Code::DeckInvalid));
        assert!(!s.token_valid(&ids[0], "t1"));
        assert!(!s.deck_open_for(&ids[0]));
        // A code issued before the close does not survive either.
        open(&mut s, &ids[0], "zzzzzzzz", T0 + 2).unwrap();
        s.deck_close(&ids[0]).unwrap();
        assert_eq!(s.deck_pair("zzzzzzzz", "t", T0 + 3, &mut Bucket::default(), &[]), Err(Code::DeckExpired));
    }

    #[test]
    fn credentials_die_with_the_pc() {
        let (mut s, ids) = space_with(2);
        open(&mut s, &ids[0], "abcd2345", T0).unwrap();
        s.deck_pair("abcd2345", "tok", T0 + 1, &mut Bucket::default(), &[]).unwrap();
        s.leave(&ids[0]);
        assert_eq!(s.deck_resume("tok"), Err(Code::DeckInvalid));
    }

    #[test]
    fn two_phones_per_pc_when_both_are_connected() {
        let (mut s, ids) = space_with(1);
        let mut g = Bucket::default();
        let live = ["t0".to_string(), "t1".to_string()];
        for (i, code) in ["aaaaaaaa", "bbbbbbbb", "cccccccc"].iter().enumerate() {
            open(&mut s, &ids[0], code, T0 + i as u64).unwrap();
            let r = s.deck_pair(code, &format!("t{i}"), T0 + 10 + i as u64, &mut g, &live);
            if i < 2 {
                assert!(r.is_ok());
            } else {
                assert_eq!(r, Err(Code::DeckFull));
            }
        }
        // The refused code was not burned, and no token was dropped.
        assert!(s.deck_resume("t2").is_err());
        assert!(s.deck_resume("t0").is_ok() && s.deck_resume("t1").is_ok());
    }

    #[test]
    fn a_rescan_replaces_the_oldest_idle_token() {
        let (mut s, ids) = space_with(1);
        let mut g = Bucket::default();
        for (i, code) in ["aaaaaaaa", "bbbbbbbb", "cccccccc"].iter().enumerate() {
            open(&mut s, &ids[0], code, T0 + i as u64).unwrap();
            // Nobody is connected: the phone lost its page each time.
            s.deck_pair(code, &format!("t{i}"), T0 + 10 + i as u64, &mut g, &[]).unwrap();
        }
        assert_eq!(s.deck_resume("t0"), Err(Code::DeckInvalid));
        assert!(s.deck_resume("t1").is_ok() && s.deck_resume("t2").is_ok());
        // With t1 connected, t2 (idle) is the one to go, not the older live one.
        open(&mut s, &ids[0], "dddddddd", T0 + 20).unwrap();
        s.deck_pair("dddddddd", "t3", T0 + 30, &mut g, &["t1".to_string()]).unwrap();
        assert!(s.deck_resume("t1").is_ok() && s.deck_resume("t3").is_ok());
        assert_eq!(s.deck_resume("t2"), Err(Code::DeckInvalid));
    }

    #[test]
    fn a_reconnected_pc_restores_its_tokens() {
        let (mut s, ids) = space_with(1);
        let tok = token_from_bytes(&[7; 16]);
        assert_eq!(s.deck_resume(&tok), Err(Code::DeckInvalid));
        s.deck_restore(&ids[0], std::slice::from_ref(&tok), T0).unwrap();
        assert_eq!(s.deck_resume(&tok).unwrap(), ids[0]);
        assert_eq!(s.deck_restore(&ids[0], &["short".into()], T0), Err(Code::BadRequest));
        assert_eq!(s.deck_restore(&ids[0], &[tok.clone(), tok.clone(), tok.clone()], T0), Err(Code::BadRequest));
        assert_eq!(s.deck_restore("ghost", &[tok], T0), Err(Code::BadRequest));
        assert!(valid_token("MDEyMzQ1Njc4OWFiY2RlZg") && !valid_token("MDEyMzQ1Njc4OWFiY2Rl!g"));
    }

    #[test]
    fn opening_is_rate_limited() {
        let (mut s, ids) = space_with(1);
        let n = (0..10).filter(|_| open(&mut s, &ids[0], "abcd2345", T0).is_ok()).count();
        assert_eq!(n, 5);
        assert_eq!(open(&mut s, &ids[0], "abcd2345", T0), Err(Code::SlowDown));
        assert!(open(&mut s, &ids[0], "abcd2345", T0 + 1000).is_ok());
    }

    #[test]
    fn commands_are_validated_and_rate_limited() {
        let mut b = Bucket::default();
        let args = serde_json::value::RawValue::from_string(r#"{"on":true}"#.into()).unwrap();
        let out = cmd_out("ph", "pc", "mute", Some(&args), &mut b, 1000).unwrap();
        assert_eq!(out.to, Target::One("pc".into()));
        let v: serde_json::Value = serde_json::from_str(&out.text).unwrap();
        assert_eq!(v["t"], "deck_cmd");
        assert_eq!(v["from"], "ph");
        assert_eq!(v["args"]["on"], true);
        assert_eq!(cmd_out("ph", "pc", "Bad Action", None, &mut b, 1000).unwrap_err(), Code::BadRequest);
        assert_eq!(cmd_out("ph", "pc", "", None, &mut b, 1000).unwrap_err(), Code::BadRequest);
        let big = serde_json::value::RawValue::from_string(format!("\"{}\"", "x".repeat(3000))).unwrap();
        assert_eq!(cmd_out("ph", "pc", "chat", Some(&big), &mut b, 1000).unwrap_err(), Code::BadRequest);
        // Burst of 10 (one used above), then 5 per second.
        let mut b = Bucket::default();
        let ok = (0..14).filter(|_| cmd_out("ph", "pc", "volume", None, &mut b, 5000).is_ok()).count();
        assert_eq!(ok, 10);
        assert_eq!(cmd_out("ph", "pc", "volume", None, &mut b, 5000).unwrap_err(), Code::SlowDown);
        assert!(cmd_out("ph", "pc", "volume", None, &mut b, 5200).is_ok()); // one token back
        assert!(cmd_out("ph", "pc", "volume", None, &mut b, 5200).is_err());
        assert_eq!(
            (0..5).filter(|i| cmd_out("ph", "pc", "volume", None, &mut b, 6200 + i * 200).is_ok()).count(),
            5
        );
    }

    #[test]
    fn levels_bucket_caps_the_rate() {
        let mut b = Bucket::default();
        let burst = (0..20).filter(|_| b.take(1000.0, LEVELS_BURST, LEVELS_EVERY_MS)).count();
        assert_eq!(burst, 5);
        // 15 Hz stays under the cap forever.
        let mut b = Bucket::default();
        let ok = (0..150).filter(|i| b.take(1000.0 + *i as f64 * 66.0, LEVELS_BURST, LEVELS_EVERY_MS)).count();
        assert_eq!(ok, 150);
    }

    #[test]
    fn relay_kinds_and_action_names() {
        assert!(is_relay("deck_state") && is_relay("deck_levels") && is_relay("deck_chat") && is_relay("deck_rtc"));
        assert!(!is_relay("chat") && !is_relay("deck_cmd") && !is_relay("signal"));
        assert!(valid_action("set_volume") && valid_action("mute"));
        assert!(!valid_action("Mute") && !valid_action("9a") && !valid_action(&"a".repeat(33)));
        assert!(same_token("abc", "abc") && !same_token("abc", "abd") && !same_token("abc", "ab"));
    }
}
