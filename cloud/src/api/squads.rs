//! Squads: a permanent voice room owned by its creator. The room is the Space named `sq-<id>`; its Durable
//! Object re-checks membership and the host role on every join and every host action (see `space.rs`).

use serde::Deserialize;
use serde_json::json;
use worker::*;

use super::{err, ok, ApiErr, Ctx, R};
use crate::authcore;
use crate::perm::{self, Denied, Role};
use crate::util::{new_id, now_ms};
use crate::{args, db};

pub fn room_of(id: &str) -> String {
    format!("sq-{id}")
}

fn denied(d: Denied) -> ApiErr {
    match d {
        Denied::NotMember => err(403, "not_member"),
        Denied::Locked => err(403, "squad_locked"),
        Denied::Forbidden => err(403, "forbidden"),
        Denied::SelfAction => err(400, "bad_request"),
        Denied::Full => err(409, "squad_full"),
    }
}

#[derive(Deserialize)]
pub struct Squad {
    pub id: String,
    pub name: String,
    pub owner_id: String,
    pub locked: u32,
    pub color: String,
    pub glyph: String,
}

pub const COLORS: [&str; 9] = ["blue", "green", "orange", "red", "violet", "teal", "pink", "gold", "graphite"];
pub const GLYPHS: [&str; 8] = ["bolt", "moon", "flame", "leaf", "star", "crown", "ghost", "wave"];

pub fn look(color: Option<&str>, glyph: Option<&str>) -> R<(Option<String>, Option<String>)> {
    let c = match color { Some(c) if COLORS.contains(&c) => Some(c.to_string()), Some(_) => return Err(err(400, "bad_request")), None => None };
    let g = match glyph { Some(g) if GLYPHS.contains(&g) => Some(g.to_string()), Some(_) => return Err(err(400, "bad_request")), None => None };
    Ok((c, g))
}

/// The squad and `uid`'s role in it, or None when they are not a member (or it does not exist).
pub async fn membership(db: &D1Database, squad_id: &str, uid: &str) -> Result<Option<(Squad, Role)>> {
    #[derive(Deserialize)]
    struct Row {
        id: String,
        name: String,
        owner_id: String,
        locked: u32,
        color: String,
        glyph: String,
        role: String,
    }
    let r: Option<Row> = db::one(db, "SELECT s.id, s.name, s.owner_id, s.locked, s.color, s.glyph, m.role FROM squads s JOIN squad_members m ON m.squad_id = s.id WHERE s.id = ? AND m.user_id = ?", &args![squad_id, uid]).await?;
    Ok(r.map(|r| (Squad { id: r.id, name: r.name, owner_id: r.owner_id, locked: r.locked, color: r.color, glyph: r.glyph }, Role::parse(&r.role))))
}

async fn count(db: &D1Database, squad_id: &str) -> Result<usize> {
    Ok(db::one::<serde_json::Value>(db, "SELECT COUNT(*) AS n FROM squad_members WHERE squad_id = ?", &args![squad_id]).await?.and_then(|v| v["n"].as_u64()).unwrap_or(0) as usize)
}

/// Remove a member and tell the room (shared by the API and the host's `kick` in the room).
pub async fn remove_member(env: &Env, db: &D1Database, squad_id: &str, uid: &str) -> Result<()> {
    remove_member_db(db, squad_id, uid).await?;
    changed(env, squad_id).await;
    Ok(())
}

/// The database half, for the room's own host action (the room then updates itself).
pub async fn remove_member_db(db: &D1Database, squad_id: &str, uid: &str) -> Result<()> {
    db::exec(db, "DELETE FROM squad_members WHERE squad_id = ? AND user_id = ?", &args![squad_id, uid]).await?;
    Ok(())
}

/// Ask the squad's room to re-read roles and drop whoever is no longer a member.
pub async fn changed(env: &Env, squad_id: &str) {
    let room = room_of(squad_id);
    if let Ok(stub) = env.durable_object("SPACE").and_then(|ns| ns.get_by_name(&room)) {
        let mut init = RequestInit::new();
        init.with_method(Method::Post);
        if let Ok(req) = Request::new_with_init(&format!("https://space.internal/squad/changed?space={room}&squad={squad_id}"), &init) {
            let _ = stub.fetch_with_request(req).await;
        }
    }
}

fn clean_squad_name(raw: &str) -> R<String> {
    let n = authcore::display_name(raw, "");
    if n.is_empty() { Err(err(400, "bad_name")) } else { Ok(n) }
}

async fn set_invite(ctx: &Ctx, squad_id: &str) -> R<String> {
    let code = new_id(16);
    db::exec(&ctx.db, "UPDATE squads SET invite_hash = ?, invite_expires = ? WHERE id = ?", &args![authcore::token_hash(&code), now_ms() + perm::INVITE_TTL_MS, squad_id]).await?;
    Ok(code)
}

#[derive(Deserialize)]
struct NameBody {
    name: String,
    color: Option<String>,
    glyph: Option<String>,
}

pub async fn create(ctx: &mut Ctx) -> R {
    let s = ctx.need_user().await?;
    ctx.limit(&format!("squad_new:{}", s.user_id), 5, 20_000).await?;
    let b: NameBody = ctx.body().await?;
    let name = clean_squad_name(&b.name)?;
    let (color, glyph) = look(b.color.as_deref(), b.glyph.as_deref())?;
    let (color, glyph) = (color.unwrap_or_else(|| "violet".into()), glyph.unwrap_or_else(|| "bolt".into()));
    let mine = db::one::<serde_json::Value>(&ctx.db, "SELECT COUNT(*) AS n FROM squad_members WHERE user_id = ?", &args![s.user_id]).await?.and_then(|v| v["n"].as_u64()).unwrap_or(0) as usize;
    if mine >= perm::MAX_SQUADS_PER_USER {
        return Err(err(409, "too_many_squads"));
    }
    let (id, now) = (new_id(10), now_ms());
    db::batch(
        &ctx.db,
        vec![
            db::stmt(&ctx.db, "INSERT INTO squads (id, name, owner_id, color, glyph, created_at) VALUES (?,?,?,?,?,?)", &args![id, name, s.user_id, color, glyph, now])?,
            db::stmt(&ctx.db, "INSERT INTO squad_members (squad_id, user_id, role, joined_at) VALUES (?,?,'host',?)", &args![id, s.user_id, now])?,
        ],
    )
    .await?;
    let invite = set_invite(ctx, &id).await?;
    ok(json!({ "id": id, "name": name, "color": color, "glyph": glyph, "room": room_of(&id), "role": "host", "invite": invite }))
}

pub async fn list(ctx: &mut Ctx) -> R {
    let s = ctx.need_user().await?;
    #[derive(Deserialize)]
    struct Row {
        id: String,
        name: String,
        role: String,
        locked: u32,
        members: u32,
        color: String,
        glyph: String,
    }
    let rows: Vec<Row> = db::all(&ctx.db, "SELECT s.id, s.name, s.locked, s.color, s.glyph, m.role, (SELECT COUNT(*) FROM squad_members x WHERE x.squad_id = s.id) AS members FROM squads s JOIN squad_members m ON m.squad_id = s.id WHERE m.user_id = ? ORDER BY m.joined_at", &args![s.user_id]).await?;
    let list: Vec<_> = rows.into_iter().map(|r| json!({ "id": r.id, "name": r.name, "color": r.color, "glyph": r.glyph, "room": room_of(&r.id), "role": r.role, "locked": r.locked != 0, "members": r.members })).collect();
    ok(json!({ "squads": list }))
}

pub async fn get(ctx: &mut Ctx, id: &str) -> R {
    let s = ctx.need_user().await?;
    let (sq, role) = membership(&ctx.db, id, &s.user_id).await?.ok_or(err(404, "not_found"))?;
    #[derive(Deserialize)]
    struct M {
        user_id: String,
        name: String,
        role: String,
        joined_at: u64,
        color: Option<String>,
        glyph: Option<String>,
    }
    let ms: Vec<M> = db::all(&ctx.db, "SELECT m.user_id, u.name, u.color, u.glyph, m.role, m.joined_at FROM squad_members m JOIN users u ON u.id = m.user_id WHERE m.squad_id = ? ORDER BY m.joined_at", &args![id]).await?;
    let members: Vec<_> = ms.into_iter().map(|m| json!({ "uid": m.user_id, "name": m.name, "color": m.color, "glyph": m.glyph, "role": m.role, "joinedAt": m.joined_at })).collect();
    ok(json!({ "id": sq.id, "name": sq.name, "color": sq.color, "glyph": sq.glyph, "room": room_of(&sq.id), "role": role.as_str(), "locked": sq.locked != 0, "owner": sq.owner_id, "members": members }))
}

#[derive(Deserialize, Default)]
struct Patch {
    name: Option<String>,
    locked: Option<bool>,
    color: Option<String>,
    glyph: Option<String>,
}

pub async fn patch(ctx: &mut Ctx, id: &str) -> R {
    let s = ctx.need_user().await?;
    let (_, role) = membership(&ctx.db, id, &s.user_id).await?.ok_or(err(404, "not_found"))?;
    perm::can_lock(role).map_err(denied)?; // renaming and locking are host actions
    let b: Patch = ctx.body().await?;
    let (color, glyph) = look(b.color.as_deref(), b.glyph.as_deref())?;
    if let Some(c) = color {
        db::exec(&ctx.db, "UPDATE squads SET color = ? WHERE id = ?", &args![c, id]).await?;
    }
    if let Some(g) = glyph {
        db::exec(&ctx.db, "UPDATE squads SET glyph = ? WHERE id = ?", &args![g, id]).await?;
    }
    if let Some(n) = b.name {
        db::exec(&ctx.db, "UPDATE squads SET name = ? WHERE id = ?", &args![clean_squad_name(&n)?, id]).await?;
    }
    if let Some(l) = b.locked {
        db::exec(&ctx.db, "UPDATE squads SET locked = ? WHERE id = ?", &args![l, id]).await?;
    }
    changed(&ctx.env, id).await;
    ok(json!({ "ok": true }))
}

pub async fn reset_invite(ctx: &mut Ctx, id: &str) -> R {
    let s = ctx.need_user().await?;
    let (_, role) = membership(&ctx.db, id, &s.user_id).await?.ok_or(err(404, "not_found"))?;
    perm::can_lock(role).map_err(denied)?;
    let code = set_invite(ctx, id).await?;
    ok(json!({ "invite": code }))
}

pub async fn delete(ctx: &mut Ctx, id: &str) -> R {
    let s = ctx.need_user().await?;
    let (_, role) = membership(&ctx.db, id, &s.user_id).await?.ok_or(err(404, "not_found"))?;
    perm::can_lock(role).map_err(denied)?;
    db::exec(&ctx.db, "DELETE FROM squads WHERE id = ?", &args![id]).await?;
    changed(&ctx.env, id).await; // the room finds no squad and sends everybody out
    ok(json!({ "ok": true }))
}

pub async fn leave(ctx: &mut Ctx, id: &str) -> R {
    let s = ctx.need_user().await?;
    let (_, role) = membership(&ctx.db, id, &s.user_id).await?.ok_or(err(404, "not_found"))?;
    let n = count(&ctx.db, id).await?;
    perm::can_leave(role, n).map_err(denied)?;
    if n <= 1 {
        db::exec(&ctx.db, "DELETE FROM squads WHERE id = ?", &args![id]).await?;
        changed(&ctx.env, id).await;
    } else {
        remove_member(&ctx.env, &ctx.db, id, &s.user_id).await?;
    }
    ok(json!({ "ok": true }))
}

#[derive(Deserialize)]
struct UidBody {
    uid: String,
}

pub async fn kick(ctx: &mut Ctx, id: &str) -> R {
    let s = ctx.need_user().await?;
    let (_, role) = membership(&ctx.db, id, &s.user_id).await?.ok_or(err(404, "not_found"))?;
    let b: UidBody = ctx.body().await?;
    let target = membership(&ctx.db, id, &b.uid).await?.map(|(_, r)| r);
    perm::can_kick(role, &s.user_id, target, &b.uid).map_err(denied)?;
    remove_member(&ctx.env, &ctx.db, id, &b.uid).await?;
    ok(json!({ "ok": true }))
}

pub async fn transfer(ctx: &mut Ctx, id: &str) -> R {
    let s = ctx.need_user().await?;
    let (_, role) = membership(&ctx.db, id, &s.user_id).await?.ok_or(err(404, "not_found"))?;
    let b: UidBody = ctx.body().await?;
    let target = membership(&ctx.db, id, &b.uid).await?.map(|(_, r)| r);
    perm::can_transfer(role, &s.user_id, target, &b.uid).map_err(denied)?;
    db::batch(
        &ctx.db,
        vec![
            db::stmt(&ctx.db, "UPDATE squad_members SET role = 'guest' WHERE squad_id = ? AND user_id = ?", &args![id, s.user_id])?,
            db::stmt(&ctx.db, "UPDATE squad_members SET role = 'host' WHERE squad_id = ? AND user_id = ?", &args![id, b.uid])?,
            db::stmt(&ctx.db, "UPDATE squads SET owner_id = ? WHERE id = ?", &args![b.uid, id])?,
        ],
    )
    .await?;
    changed(&ctx.env, id).await;
    ok(json!({ "ok": true }))
}

#[derive(Deserialize)]
struct Invite {
    id: String,
    name: String,
    locked: u32,
    members: u32,
    invite_expires: u64,
    color: String,
    glyph: String,
}

async fn by_invite(ctx: &Ctx, code: &str) -> R<Invite> {
    if !authcore::plain_token(code, 40) {
        return Err(err(404, "not_found"));
    }
    let r: Option<Invite> = db::one(&ctx.db, "SELECT id, name, locked, color, glyph, invite_expires, (SELECT COUNT(*) FROM squad_members x WHERE x.squad_id = squads.id) AS members FROM squads WHERE invite_hash = ?", &args![authcore::token_hash(code)]).await?;
    match r {
        Some(r) if r.invite_expires > now_ms() => Ok(r),
        _ => Err(err(404, "not_found")),
    }
}

/// What the invite page shows before joining. Public, rate limited.
pub async fn preview(ctx: &mut Ctx) -> R {
    ctx.limit_ip("invite", 20, 3_000).await?;
    let code = ctx.url.query_pairs().find(|(k, _)| k == "code").map(|(_, v)| v.to_string()).unwrap_or_default();
    let r = by_invite(ctx, &code).await?;
    ok(json!({ "name": r.name, "color": r.color, "glyph": r.glyph, "members": r.members, "locked": r.locked != 0 }))
}

#[derive(Deserialize)]
struct CodeBody {
    code: String,
}

pub async fn join(ctx: &mut Ctx) -> R {
    let s = ctx.need_user().await?;
    ctx.limit_ip("invite", 20, 3_000).await?;
    let b: CodeBody = ctx.body().await?;
    let r = by_invite(ctx, &b.code).await?;
    let is_member = membership(&ctx.db, &r.id, &s.user_id).await?.is_some();
    perm::can_join(r.locked != 0, is_member, r.members as usize).map_err(denied)?;
    if !is_member {
        let mine = db::one::<serde_json::Value>(&ctx.db, "SELECT COUNT(*) AS n FROM squad_members WHERE user_id = ?", &args![s.user_id]).await?.and_then(|v| v["n"].as_u64()).unwrap_or(0) as usize;
        if mine >= perm::MAX_SQUADS_PER_USER {
            return Err(err(409, "too_many_squads"));
        }
        db::exec(&ctx.db, "INSERT OR IGNORE INTO squad_members (squad_id, user_id, role, joined_at) VALUES (?,?,'guest',?)", &args![r.id, s.user_id, now_ms()]).await?;
    }
    ok(json!({ "id": r.id, "name": r.name, "room": room_of(&r.id), "role": if is_member { "member" } else { "guest" } }))
}
