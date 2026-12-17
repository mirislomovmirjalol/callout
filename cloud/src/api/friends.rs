//! Friends and the account socket. Presence itself lives in the Durable Objects (`hub.rs`), never in D1.
//!
//! `friendships` holds one row per direction: what I have with them. 'out' I asked, 'in' they asked,
//! 'friend', 'blocked' (I blocked them; their own row is gone and they cannot find or ask me).

use serde::Deserialize;
use serde_json::json;

use super::{err, ok, ApiErr, Ctx, R};
use crate::authcore;
use crate::perm::{self, Denied};
use crate::util::{new_id, now_ms};
use crate::{args, db, hub};

const MAX_PENDING: usize = 50;

fn denied(d: Denied) -> ApiErr {
    match d {
        Denied::SelfAction => err(400, "bad_request"),
        Denied::Forbidden => err(403, "no_shared_squad"),
        _ => err(403, "forbidden"),
    }
}

async fn status(ctx: &Ctx, me: &str, other: &str) -> R<Option<String>> {
    Ok(db::one::<serde_json::Value>(&ctx.db, "SELECT status FROM friendships WHERE user_id = ? AND other_id = ?", &args![me, other]).await?.and_then(|v| v["status"].as_str().map(String::from)))
}

async fn count(ctx: &Ctx, me: &str, status: &str) -> R<usize> {
    Ok(db::one::<serde_json::Value>(&ctx.db, "SELECT COUNT(*) AS n FROM friendships WHERE user_id = ? AND status = ?", &args![me, status]).await?.and_then(|v| v["n"].as_u64()).unwrap_or(0) as usize)
}

async fn name_of(ctx: &Ctx, uid: &str) -> R<Option<String>> {
    Ok(db::one::<serde_json::Value>(&ctx.db, "SELECT name FROM users WHERE id = ?", &args![uid]).await?.and_then(|v| v["name"].as_str().map(String::from)))
}

fn uid_ok(u: &str) -> R<()> {
    if authcore::plain_token(u, 20) { Ok(()) } else { Err(err(400, "bad_request")) }
}

pub async fn list(ctx: &mut Ctx) -> R {
    let s = ctx.need_user().await?;
    #[derive(Deserialize)]
    struct Row {
        uid: String,
        name: String,
        status: String,
        color: Option<String>,
        glyph: Option<String>,
    }
    let rows: Vec<Row> = db::all(&ctx.db, "SELECT f.other_id AS uid, u.name, u.color, u.glyph, f.status FROM friendships f JOIN users u ON u.id = f.other_id WHERE f.user_id = ? ORDER BY u.name", &args![s.user_id]).await?;
    let pick = |st: &str| rows.iter().filter(|r| r.status == st).map(|r| json!({ "uid": r.uid, "name": r.name, "color": r.color, "glyph": r.glyph })).collect::<Vec<_>>();
    ok(json!({ "friends": pick("friend"), "incoming": pick("in"), "outgoing": pick("out"), "blocked": pick("blocked") }))
}

/// A new friend code (the old one stops working). Only its hash is stored, so it is shown once.
pub async fn new_code(ctx: &mut Ctx) -> R {
    let s = ctx.need_user().await?;
    ctx.limit(&format!("friend_code:{}", s.user_id), 5, 10_000).await?;
    let code = new_id(12);
    db::exec(&ctx.db, "UPDATE users SET friend_code_hash = ? WHERE id = ?", &args![authcore::token_hash(&code), s.user_id]).await?;
    ok(json!({ "code": code, "link": format!("/f/{code}") }))
}

async fn by_code(ctx: &Ctx, code: &str) -> R<(String, String)> {
    if !authcore::plain_token(code, 20) {
        return Err(err(404, "not_found"));
    }
    let v = db::one::<serde_json::Value>(&ctx.db, "SELECT id, name FROM users WHERE friend_code_hash = ?", &args![authcore::token_hash(code)]).await?.ok_or(err(404, "not_found"))?;
    Ok((v["id"].as_str().unwrap_or_default().to_string(), v["name"].as_str().unwrap_or_default().to_string()))
}

/// Who a friend code belongs to, for "Add Ana?".
pub async fn lookup(ctx: &mut Ctx) -> R {
    let s = ctx.need_user().await?;
    ctx.limit(&format!("friend_lookup:{}", s.user_id), 10, 3_000).await?;
    let code = ctx.url.query_pairs().find(|(k, _)| k == "code").map(|(_, v)| v.to_string()).unwrap_or_default();
    let (uid, name) = by_code(ctx, &code).await?;
    ok(json!({ "uid": uid, "name": name, "self": uid == s.user_id }))
}

#[derive(Deserialize, Default)]
struct Request {
    code: Option<String>,
    uid: Option<String>,
}

pub async fn request(ctx: &mut Ctx) -> R {
    let s = ctx.need_user().await?;
    ctx.limit(&format!("friend_req:{}", s.user_id), 10, 6_000).await?;
    let b: Request = ctx.body().await?;
    let (target, invite) = match (&b.code, &b.uid) {
        (Some(c), _) => (by_code(ctx, c).await?.0, true),
        (None, Some(u)) => {
            uid_ok(u)?;
            (u.clone(), false)
        }
        _ => return Err(err(400, "bad_request")),
    };
    if name_of(ctx, &target).await?.is_none() {
        return Err(err(404, "not_found"));
    }
    let share = !invite
        && db::one::<serde_json::Value>(&ctx.db, "SELECT 1 AS x FROM squad_members a JOIN squad_members b ON a.squad_id = b.squad_id WHERE a.user_id = ? AND b.user_id = ? LIMIT 1", &args![s.user_id, target]).await?.is_some();
    perm::can_friend(&s.user_id, &target, share, invite).map_err(denied)?;
    // Somebody who blocked me looks the same as somebody who does not exist.
    if status(ctx, &target, &s.user_id).await?.as_deref() == Some("blocked") {
        return Err(err(404, "not_found"));
    }
    match status(ctx, &s.user_id, &target).await?.as_deref() {
        Some("blocked") => return Err(err(409, "unblock_first")),
        Some("friend") | Some("out") => return ok(json!({ "ok": true, "status": status(ctx, &s.user_id, &target).await? })),
        Some("in") => return make_friends(ctx, &s.user_id, &s.name, &target).await,
        _ => {}
    }
    if count(ctx, &s.user_id, "out").await? >= MAX_PENDING || count(ctx, &target, "in").await? >= MAX_PENDING {
        return Err(err(429, "too_many_requests"));
    }
    let now = now_ms();
    db::batch(
        &ctx.db,
        vec![
            db::stmt(&ctx.db, "INSERT INTO friendships (user_id, other_id, status, created_at) VALUES (?,?,'out',?)", &args![s.user_id, target, now])?,
            db::stmt(&ctx.db, "INSERT INTO friendships (user_id, other_id, status, created_at) VALUES (?,?,'in',?)", &args![target, s.user_id, now])?,
        ],
    )
    .await?;
    hub::notify_user(&ctx.env, &target, &json!({ "t": "friend", "ev": "request", "uid": s.user_id, "name": s.name })).await;
    ok(json!({ "ok": true, "status": "out" }))
}

async fn make_friends(ctx: &Ctx, me: &str, my_name: &str, other: &str) -> R {
    if count(ctx, me, "friend").await? >= perm::MAX_FRIENDS || count(ctx, other, "friend").await? >= perm::MAX_FRIENDS {
        return Err(err(409, "too_many_friends"));
    }
    let now = now_ms();
    let up = "INSERT INTO friendships (user_id, other_id, status, created_at) VALUES (?,?,'friend',?) ON CONFLICT(user_id, other_id) DO UPDATE SET status = 'friend'";
    db::batch(&ctx.db, vec![db::stmt(&ctx.db, up, &args![me, other, now])?, db::stmt(&ctx.db, up, &args![other, me, now])?]).await?;
    for (a, b) in [(me, None), (other, None), (me, Some(other)), (other, Some(me))] {
        hub::friends_changed(&ctx.env, &ctx.db, a, b).await;
    }
    hub::notify_user(&ctx.env, other, &json!({ "t": "friend", "ev": "accepted", "uid": me, "name": my_name })).await;
    ok(json!({ "ok": true, "status": "friend" }))
}

#[derive(Deserialize)]
struct UidBody {
    uid: String,
}

pub async fn accept(ctx: &mut Ctx) -> R {
    let s = ctx.need_user().await?;
    let b: UidBody = ctx.body().await?;
    uid_ok(&b.uid)?;
    if status(ctx, &s.user_id, &b.uid).await?.as_deref() != Some("in") {
        return Err(err(404, "not_found"));
    }
    make_friends(ctx, &s.user_id, &s.name, &b.uid).await
}

/// Decline, cancel or unfriend: the same thing, both rows go (a block I placed stays).
pub async fn remove(ctx: &mut Ctx) -> R {
    let s = ctx.need_user().await?;
    let b: UidBody = ctx.body().await?;
    uid_ok(&b.uid)?;
    db::exec(&ctx.db, "DELETE FROM friendships WHERE user_id = ? AND other_id = ? AND status != 'blocked'", &args![s.user_id, b.uid]).await?;
    db::exec(&ctx.db, "DELETE FROM friendships WHERE user_id = ? AND other_id = ? AND status != 'blocked'", &args![b.uid, s.user_id]).await?;
    hub::friends_changed(&ctx.env, &ctx.db, &s.user_id, None).await;
    hub::friends_changed(&ctx.env, &ctx.db, &b.uid, None).await;
    ok(json!({ "ok": true }))
}

pub async fn block(ctx: &mut Ctx) -> R {
    let s = ctx.need_user().await?;
    let b: UidBody = ctx.body().await?;
    uid_ok(&b.uid)?;
    perm::can_friend(&s.user_id, &b.uid, true, false).map_err(denied)?;
    if name_of(ctx, &b.uid).await?.is_none() {
        return Err(err(404, "not_found"));
    }
    let now = now_ms();
    db::batch(
        &ctx.db,
        vec![
            db::stmt(&ctx.db, "DELETE FROM friendships WHERE user_id = ? AND other_id = ? AND status != 'blocked'", &args![b.uid, s.user_id])?,
            db::stmt(&ctx.db, "INSERT INTO friendships (user_id, other_id, status, created_at) VALUES (?,?,'blocked',?) ON CONFLICT(user_id, other_id) DO UPDATE SET status = 'blocked'", &args![s.user_id, b.uid, now])?,
        ],
    )
    .await?;
    hub::friends_changed(&ctx.env, &ctx.db, &s.user_id, None).await;
    hub::friends_changed(&ctx.env, &ctx.db, &b.uid, None).await;
    ok(json!({ "ok": true }))
}

pub async fn unblock(ctx: &mut Ctx) -> R {
    let s = ctx.need_user().await?;
    let b: UidBody = ctx.body().await?;
    uid_ok(&b.uid)?;
    db::exec(&ctx.db, "DELETE FROM friendships WHERE user_id = ? AND other_id = ? AND status = 'blocked'", &args![s.user_id, b.uid]).await?;
    ok(json!({ "ok": true }))
}

/// `GET /api/ws`: the signed-in page's account socket (friend presence and notifications).
pub async fn account_ws(ctx: &mut Ctx) -> R {
    if ctx.req.headers().get("Upgrade")?.as_deref().map(str::to_lowercase).as_deref() != Some("websocket") {
        return Err(err(426, "expected_websocket"));
    }
    // A page of another origin may not use the cookie (cross-site socket hijacking).
    let origin = ctx.req.headers().get("Origin")?;
    if origin.is_some() && !authcore::origin_ok(origin.as_deref(), &ctx.own_origin(), &ctx.var("ALLOWED_ORIGINS").unwrap_or_default()) {
        return Err(err(403, "bad_origin"));
    }
    let s = ctx.need_user().await?;
    let friends = hub::accepted_friends(&ctx.db, &s.user_id).await?;
    let invisible = db::one::<serde_json::Value>(&ctx.db, "SELECT invisible FROM users WHERE id = ?", &args![s.user_id]).await?.and_then(|v| v["invisible"].as_u64()).unwrap_or(0) == 1;
    let res = hub::forward_ws_with(
        &ctx.env,
        &format!("user-{}", s.user_id),
        &format!("/user/ws?u={}", s.user_id),
        &[("x-callout-device", &s.device_id), ("x-callout-kind", s.kind.as_str()), ("x-callout-friends", &friends.join(",")), ("x-callout-invisible", if invisible { "1" } else { "0" })],
    )
    .await?;
    Ok(res)
}
