//! Room names: a word per open room ("billz", "squad-of-tash"), to say aloud and type instead of the six-digit code
//! (codes.rs, which keeps working for old clients). The same API is in the Go server (server/roomnames.go).
//!
//! * `POST /api/name {room, want: [name, …]}` → `{name}`: the room's name, kept for 24 hours more. A room with none gets
//!   the first free one of `want` (the app offers its own name, then easy words); `409 taken` when all are taken.
//! * `PUT /api/name {room, name}` → `{name}`: the room takes this name instead (`409 taken`, `400 bad_name`).
//! * `GET /api/name/:name` → `{room}` or `404 not_found`.
//!
//! Who owns a name: the room, while it is in use (the app asks again every few hours while somebody is in it) and for
//! 24 hours after. Then the name is free again. Plain rooms have no host and no account, and the room's id is its only
//! key, so anybody who knows the id can change its name: that is a nuisance, not a way in (a password is still asked).
//! A guess at a name is as good as a guess at a code, so lookups share the code lookup's limit per visitor.
//! A members-only squad room (`sq-…`) never gets a name.

use serde::Deserialize;
use serde_json::{json, Value};

use super::{err, ok, Ctx, R};
use crate::core::valid_space;
use crate::{args, db, util};

const TTL_MS: u64 = 24 * 60 * 60 * 1000;
const MAX_WANT: usize = 8;

/// Names nobody can have: every first path segment the app or the servers answer to, so `/<name>` never hides a page
/// or a file. Keep in step with RESERVED in web/src/lib/room/names-core.ts and server/roomnames.go (web/tests/names.test.ts
/// compares the three lists).
pub const RESERVED: &[&str] = &[
    "admin", "api", "app", "assets", "clips", "d", "deck", "deck-tab", "download", "f", "favicon", "fonts", "healthz", "help", "home", "icons", "index", "j", "join", "live", "login", "manifest", "moments", "new",
    "og", "plans", "privacy", "q", "r", "radar", "room", "s", "settings", "splash", "sw", "terms", "worklets", "ws",
];

/// A name as the app sends it: lower case letters and single hyphens, 3 to 30 characters, not reserved.
pub fn clean_name(raw: &str) -> Option<String> {
    let n = raw.trim().to_lowercase();
    let b = n.as_bytes();
    let shape = (3..=30).contains(&b.len())
        && b[0].is_ascii_lowercase()
        && b[b.len() - 1].is_ascii_lowercase()
        && b.iter().all(|c| c.is_ascii_lowercase() || *c == b'-')
        && !n.contains("--");
    (shape && !RESERVED.contains(&n.as_str())).then_some(n)
}

fn clean_room(raw: &str) -> R<String> {
    let room = raw.trim().to_lowercase();
    if !valid_space(&room) || room.starts_with("sq-") || room.starts_with("solo-") {
        return Err(err(400, "bad_request"));
    }
    Ok(room)
}

#[derive(Deserialize)]
struct Make {
    room: String,
    #[serde(default)]
    want: Vec<String>,
}

#[derive(Deserialize)]
struct Change {
    room: String,
    name: String,
}

async fn current(ctx: &Ctx, room: &str) -> R<Option<String>> {
    let v = db::one::<Value>(&ctx.db, "SELECT name FROM room_names WHERE room = ? AND expires_at >= ?", &args![room, util::now_ms()]).await?;
    Ok(v.and_then(|v| v["name"].as_str().map(String::from)))
}

/// Expired rows are cheap to find by their index, so housekeeping rides along with every write.
async fn sweep(ctx: &Ctx, now: u64) -> R<()> {
    db::exec(&ctx.db, "DELETE FROM room_names WHERE expires_at < ?", &args![now]).await?;
    Ok(())
}

pub async fn make(ctx: &mut Ctx) -> R {
    // A club shares one address and its people arrive together.
    ctx.limit_ip("name_new", 20, 3_000).await?;
    let b: Make = ctx.body().await?;
    let room = clean_room(&b.room)?;
    let now = util::now_ms();
    let until = now + TTL_MS;
    sweep(ctx, now).await?;
    if let Some(name) = current(ctx, &room).await? {
        db::exec(&ctx.db, "UPDATE room_names SET expires_at = ? WHERE room = ?", &args![until, room]).await?;
        return ok(json!({ "name": name }));
    }
    let want: Vec<String> = b.want.iter().take(MAX_WANT).filter_map(|w| clean_name(w)).collect();
    if want.is_empty() {
        return Err(err(400, "bad_name"));
    }
    for name in &want {
        if db::exec(&ctx.db, "INSERT OR IGNORE INTO room_names (name, room, expires_at) VALUES (?, ?, ?)", &args![name, room, until]).await? == 1 {
            return ok(json!({ "name": name }));
        }
        // The room got a name meanwhile (two people at once): use that one.
        if let Some(name) = current(ctx, &room).await? {
            return ok(json!({ "name": name }));
        }
    }
    Err(err(409, "taken"))
}

pub async fn change(ctx: &mut Ctx) -> R {
    ctx.limit_ip("name_new", 20, 3_000).await?;
    let b: Change = ctx.body().await?;
    let room = clean_room(&b.room)?;
    let name = clean_name(&b.name).ok_or(err(400, "bad_name"))?;
    let now = util::now_ms();
    let until = now + TTL_MS;
    sweep(ctx, now).await?;
    // The room's own row first: the new name replaces the old one. It is skipped when another room has the name.
    if db::exec(&ctx.db, "UPDATE OR IGNORE room_names SET name = ?, expires_at = ? WHERE room = ?", &args![name, until, room]).await? == 1 {
        return ok(json!({ "name": name }));
    }
    // No row was changed: the room has no name yet (insert), or the name is another room's (the insert is ignored too).
    if db::exec(&ctx.db, "INSERT OR IGNORE INTO room_names (name, room, expires_at) VALUES (?, ?, ?)", &args![name, room, until]).await? == 1 {
        return ok(json!({ "name": name }));
    }
    Err(err(409, "taken"))
}

pub async fn lookup(ctx: &mut Ctx, name: &str) -> R {
    // The same limit as the code lookup: a guesser gets no more tries by mixing digits and words.
    ctx.limit_ip("code_get", 20, 2_000).await?;
    let name = clean_name(name).ok_or(err(404, "not_found"))?;
    let v = db::one::<Value>(&ctx.db, "SELECT room FROM room_names WHERE name = ? AND expires_at >= ?", &args![name, util::now_ms()]).await?.ok_or(err(404, "not_found"))?;
    ok(json!({ "room": v["room"] }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_are_letters_and_single_hyphens() {
        for good in ["billz", "squad-of-tash", " Billz ", "AWP-fox"] {
            assert!(clean_name(good).is_some(), "{good}");
        }
        assert_eq!(clean_name(" Billz ").as_deref(), Some("billz"));
        for bad in ["", "ab", "bi11z", "482913", "billz-7kxm", "-billz", "billz-", "bil--lz", "bi llz", "bi_llz", "билз", &"a".repeat(31)] {
            assert!(clean_name(bad).is_none(), "{bad}");
        }
        assert!(clean_name(&"a".repeat(30)).is_some());
    }

    #[test]
    fn reserved_names_are_refused() {
        for r in RESERVED {
            assert!(clean_name(r).is_none(), "{r}");
        }
        for r in ["download", "moments", "deck-tab", "healthz", "api", "assets"] {
            assert!(RESERVED.contains(&r), "{r}");
        }
        assert!(RESERVED.windows(2).all(|w| w[0] < w[1]), "keep the list sorted: it is compared with the other two");
    }

    #[test]
    fn squad_and_solo_rooms_have_no_name() {
        assert!(clean_room("sq-abc").is_err());
        assert!(clean_room("solo-abc").is_err());
        assert_eq!(clean_room(" Squad-of-Tash-7kxm ").unwrap(), "squad-of-tash-7kxm");
    }
}
