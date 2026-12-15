//! Listing devices and signing them out.

use serde::Deserialize;
use serde_json::json;

use super::{err, ok, Ctx, R};
use crate::authcore::{self, Kind};
use crate::{args, db};

#[derive(Deserialize)]
struct Dev {
    id: String,
    kind: String,
    label: String,
    city: String,
    via: String,
    created_at: u64,
    last_seen: u64,
    expires_at: u64,
}

pub async fn list(ctx: &mut Ctx) -> R {
    let s = ctx.need_user().await?;
    let now = crate::util::now_ms();
    let rows: Vec<Dev> = db::all(&ctx.db, "SELECT id, kind, label, city, via, created_at, last_seen, expires_at FROM devices WHERE user_id = ? AND expires_at > ? ORDER BY last_seen DESC", &args![s.user_id, now]).await?;
    let list: Vec<_> = rows
        .into_iter()
        .map(|d| json!({ "id": d.id, "current": d.id == s.device_id, "kind": d.kind, "label": d.label, "city": d.city, "via": d.via, "createdAt": d.created_at, "lastSeen": d.last_seen, "expiresAt": d.expires_at }))
        .collect();
    ok(json!({ "devices": list }))
}

#[derive(Deserialize)]
struct Revoke {
    id: String,
}

/// A personal device signs any of the user's devices out; a club PC can only sign itself out.
pub async fn revoke(ctx: &mut Ctx) -> R {
    let s = ctx.need_user().await?;
    let b: Revoke = ctx.body().await?;
    if !authcore::plain_token(&b.id, 32) {
        return Err(err(400, "bad_request"));
    }
    let owns = db::one::<serde_json::Value>(&ctx.db, "SELECT 1 AS x FROM devices WHERE id = ? AND user_id = ?", &args![b.id, s.user_id]).await?.is_some();
    if !owns {
        return Err(err(404, "not_found"));
    }
    if !crate::perm::can_revoke_device(s.kind == Kind::Phone, b.id == s.device_id, owns) {
        return Err(err(403, "personal_device_only"));
    }
    db::exec(&ctx.db, "DELETE FROM devices WHERE id = ? AND user_id = ?", &args![b.id, s.user_id]).await?;
    crate::hub::close_device(&ctx.env, &s.user_id, &b.id).await;
    if b.id == s.device_id {
        let c = authcore::clear_cookie(authcore::COOKIE_NAME, ctx.secure());
        ctx.push_cookie(c);
    }
    ok(json!({ "ok": true }))
}

/// Sign out everywhere, this device included.
pub async fn revoke_all(ctx: &mut Ctx) -> R {
    let s = ctx.need_personal().await?;
    db::exec(&ctx.db, "DELETE FROM devices WHERE user_id = ?", &args![s.user_id]).await?;
    crate::hub::close_device(&ctx.env, &s.user_id, "*").await;
    let c = authcore::clear_cookie(authcore::COOKIE_NAME, ctx.secure());
    ctx.push_cookie(c);
    ok(json!({ "ok": true }))
}
