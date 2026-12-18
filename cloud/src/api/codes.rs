//! Room codes: a six-digit number per open room, easy to read aloud at a PC club.
//! `POST /api/code {room}` gives the room's code (the same one while it is valid, 24 hours, renewed each time it is
//! asked for); `GET /api/code/:code` answers `{room}`. No account is needed; both are rate limited per visitor.
//! A members-only squad room (`sq-…`) never gets a code.

use serde::Deserialize;
use serde_json::{json, Value};

use super::{err, ok, Ctx, R};
use crate::core::valid_space;
use crate::{args, db, util};

const TTL_MS: u64 = 24 * 60 * 60 * 1000;

#[derive(Deserialize)]
struct Body {
    room: String,
}

/// Six digits from random bytes, without modulo bias worth caring about (2^32 mod 10^6 is tiny against 10^6).
pub fn code_from(bytes: &[u8]) -> String {
    let mut n: u64 = 0;
    for b in bytes.iter().take(8) {
        n = (n << 8) | *b as u64;
    }
    format!("{:06}", n % 1_000_000)
}

/// A code as typed: spaces and dashes allowed ("482 913"), exactly six digits.
pub fn clean_code(raw: &str) -> Option<String> {
    let d: String = raw.chars().filter(|c| !matches!(c, ' ' | '-' | '\u{a0}')).collect();
    (d.len() == 6 && d.bytes().all(|b| b.is_ascii_digit())).then_some(d)
}

pub async fn make(ctx: &mut Ctx) -> R {
    ctx.limit_ip("code_new", 10, 6_000).await?;
    let b: Body = ctx.body().await?;
    let room = b.room.trim().to_lowercase();
    if !valid_space(&room) || room.starts_with("sq-") {
        return Err(err(400, "bad_request"));
    }
    let now = util::now_ms();
    let until = now + TTL_MS;
    // Housekeeping rides along: expired rows are cheap to find by their index.
    db::exec(&ctx.db, "DELETE FROM room_codes WHERE expires_at < ?", &args![now]).await?;
    if let Some(v) = db::one::<Value>(&ctx.db, "SELECT code FROM room_codes WHERE room = ?", &args![room]).await? {
        if let Some(code) = v["code"].as_str() {
            db::exec(&ctx.db, "UPDATE room_codes SET expires_at = ? WHERE room = ?", &args![until, room]).await?;
            return ok(json!({ "code": code }));
        }
    }
    for _ in 0..6 {
        let code = code_from(&util::random_bytes(8));
        if db::exec(&ctx.db, "INSERT OR IGNORE INTO room_codes (code, room, expires_at) VALUES (?, ?, ?)", &args![code, room, until]).await? == 1 {
            return ok(json!({ "code": code }));
        }
        // The room got a code meanwhile (two taps at once): use that one.
        if let Some(v) = db::one::<Value>(&ctx.db, "SELECT code FROM room_codes WHERE room = ?", &args![room]).await? {
            if let Some(code) = v["code"].as_str() {
                return ok(json!({ "code": code }));
            }
        }
    }
    Err(err(503, "try_again"))
}

pub async fn lookup(ctx: &mut Ctx, code: &str) -> R {
    // A club shares one address, so the burst is generous; a guesser still gets about 30 tries a minute.
    ctx.limit_ip("code_get", 20, 2_000).await?;
    let code = clean_code(code).ok_or(err(404, "not_found"))?;
    let v = db::one::<Value>(&ctx.db, "SELECT room FROM room_codes WHERE code = ? AND expires_at >= ?", &args![code, util::now_ms()]).await?.ok_or(err(404, "not_found"))?;
    ok(json!({ "room": v["room"] }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn codes_are_six_digits() {
        assert_eq!(code_from(&[0, 0, 0, 0, 0, 0, 0, 7]), "000007");
        assert_eq!(code_from(&[255; 8]).len(), 6);
        for i in 0..50 {
            let c = code_from(&util::random_bytes(8));
            assert!(c.len() == 6 && c.bytes().all(|b| b.is_ascii_digit()), "{c} {i}");
        }
    }

    #[test]
    fn typed_codes_are_cleaned() {
        assert_eq!(clean_code("482 913").as_deref(), Some("482913"));
        assert_eq!(clean_code(" 482-913 ").as_deref(), Some("482913"));
        assert_eq!(clean_code("48291"), None);
        assert_eq!(clean_code("4829134"), None);
        assert_eq!(clean_code("48291x"), None);
        assert_eq!(clean_code(""), None);
    }
}
