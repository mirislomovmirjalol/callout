//! Phone deck: a phone opens `/ws?space=<space>&deck=<token>` and is paired with the PC
//! that issued the token. The server only relays; phones are not room members.
//!
//! PC to server: `deck_open`, `deck_close`, `deck_state`, `deck_levels`, `deck_chat`.
//! Server to PC: `deck_ready{token}`, `deck_joined{phone,count}`, `deck_left{phone,count}`, `deck_cmd{from,action,args}`.
//! Phone to server: `deck_cmd{action,args}`, `ping`.
//! Server to phone: `deck_hello{id,space}`, the PC's messages as sent, `deck_bye`, `error`, `pong`.

use super::*;

pub const MAX_PHONES: usize = 2;
/// Burst of 10 commands, then 5 per second (per phone).
pub const CMD_BURST: f64 = 10.0;
pub const CMD_EVERY_MS: f64 = 200.0;
/// Levels from a PC: about 20 per second at most; faster ones are dropped.
pub const LEVELS_BURST: f64 = 5.0;
pub const LEVELS_EVERY_MS: f64 = 50.0;
pub const MAX_ARGS_BYTES: usize = 2048;

/// What a PC may relay to its phones.
pub fn is_relay(t: &str) -> bool {
    matches!(t, "deck_state" | "deck_levels" | "deck_chat")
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

pub fn ready_msg(token: &str) -> String {
    serde_json::json!({ "t": "deck_ready", "token": token }).to_string()
}
pub fn hello_msg(id: &str, space: &str) -> String {
    serde_json::json!({ "t": "deck_hello", "id": id, "space": space }).to_string()
}
pub fn joined_msg(phone: &str, count: usize) -> String {
    serde_json::json!({ "t": "deck_joined", "phone": phone, "count": count }).to_string()
}
pub fn left_msg(phone: &str, count: usize) -> String {
    serde_json::json!({ "t": "deck_left", "phone": phone, "count": count }).to_string()
}
pub const BYE_MSG: &str = r#"{"t":"deck_bye"}"#;

/// Can a phone pair with `owner`, who already has `phones` phones? `owner` is the member
/// whose token matched, if any.
pub fn pair_check(owner: Option<&Member>, phones: usize) -> Result<(), Code> {
    match owner {
        None => Err(Code::DeckInvalid),
        Some(_) if phones >= MAX_PHONES => Err(Code::DeckFull),
        Some(_) => Ok(()),
    }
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
    if !valid_action(action) || args.is_some_and(|a| a.get().len() > MAX_ARGS_BYTES) {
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
    /// Issue the pairing token (or return the existing one). `fresh` is used only if none exists.
    pub fn deck_open(&mut self, id: &str, fresh: &str) -> Result<(String, Out), Code> {
        let i = self.me(id).ok_or(Code::BadRequest)?;
        let token = self.members[i].deck.get_or_insert_with(|| fresh.to_string()).clone();
        let out = Out { to: Target::One(id.to_string()), text: ready_msg(&token) };
        Ok((token, out))
    }

    /// Revoke the token. The caller closes the paired phones.
    pub fn deck_close(&mut self, id: &str) -> Result<(), Code> {
        let i = self.me(id).ok_or(Code::BadRequest)?;
        self.members[i].deck = None;
        Ok(())
    }

    /// The member who issued `token`, if it is still valid.
    pub fn deck_owner(&self, token: &str) -> Option<&Member> {
        if token.is_empty() {
            return None;
        }
        self.members.iter().find(|m| m.deck.as_deref().is_some_and(|t| same_token(t, token)))
    }

    /// May `id` relay deck messages (has an open deck)?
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

    #[test]
    fn open_is_stable_until_closed() {
        let (mut s, ids) = space_with(2);
        let (t1, out) = s.deck_open(&ids[0], "aaaa").unwrap();
        assert_eq!(t1, "aaaa");
        assert_eq!(out.to, Target::One(ids[0].clone()));
        assert!(out.text.contains(r#""t":"deck_ready""#));
        assert_eq!(s.deck_open(&ids[0], "bbbb").unwrap().0, "aaaa");
        assert_eq!(s.deck_owner("aaaa").unwrap().id(), ids[0]);
        assert!(s.deck_owner("aaab").is_none());
        assert!(s.deck_owner("").is_none());
        assert!(s.deck_open_for(&ids[0]));
        assert!(!s.deck_open_for(&ids[1]));
        s.deck_close(&ids[0]).unwrap();
        assert!(s.deck_owner("aaaa").is_none());
        assert_eq!(s.deck_open(&ids[0], "bbbb").unwrap().0, "bbbb");
        // Not a member: bad request.
        assert_eq!(s.deck_open("ghost", "x").unwrap_err(), Code::BadRequest);
        assert_eq!(s.deck_close("ghost").unwrap_err(), Code::BadRequest);
    }

    #[test]
    fn token_dies_with_the_pc() {
        let (mut s, ids) = space_with(2);
        s.deck_open(&ids[0], "tok").unwrap();
        s.leave(&ids[0]);
        assert!(s.deck_owner("tok").is_none());
    }

    #[test]
    fn pairing_limits() {
        let (mut s, ids) = space_with(1);
        s.deck_open(&ids[0], "tok").unwrap();
        let owner = s.deck_owner("tok");
        assert_eq!(pair_check(None, 0), Err(Code::DeckInvalid));
        assert_eq!(pair_check(owner, 0), Ok(()));
        assert_eq!(pair_check(owner, 1), Ok(()));
        assert_eq!(pair_check(owner, 2), Err(Code::DeckFull));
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
        assert!(is_relay("deck_state") && is_relay("deck_levels") && is_relay("deck_chat"));
        assert!(!is_relay("chat") && !is_relay("deck_cmd") && !is_relay("signal"));
        assert!(valid_action("set_volume") && valid_action("mute"));
        assert!(!valid_action("Mute") && !valid_action("9a") && !valid_action(&"a".repeat(33)));
        assert!(same_token("abc", "abc") && !same_token("abc", "abd") && !same_token("abc", "ab"));
    }
}
