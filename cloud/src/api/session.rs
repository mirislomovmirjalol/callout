//! Sessions ("devices"): the cookie holds 256 random bits, the database only their SHA-256.

use serde::Deserialize;
use serde_json::json;
use worker::*;

use super::{err, ok, Ctx, R};
use crate::authcore::{self, Kind};
use crate::util::{new_id, new_token, now_ms};
use crate::{args, db};

#[derive(Debug, Clone)]
pub struct Session {
    pub device_id: String,
    pub user_id: String,
    pub kind: Kind,
    pub name: String,
    pub invisible: bool,
    pub expires_at: u64,
}

#[derive(Deserialize)]
struct Row {
    device_id: String,
    user_id: String,
    kind: String,
    expires_at: u64,
    last_seen: u64,
    name: String,
    invisible: u32,
}

/// Find the session behind a cookie header. Returns it, plus a refreshed expiry when a personal device is due
/// a renewal (written back at most once a day).
pub async fn lookup(db: &D1Database, cookie_header: &str, now: u64) -> Result<Option<(Session, Option<u64>, String)>> {
    let Some(token) = authcore::parse_cookie(cookie_header, authcore::COOKIE_NAME) else { return Ok(None) };
    if !authcore::valid_token_shape(&token) {
        return Ok(None);
    }
    let hash = authcore::token_hash(&token);
    let row: Option<Row> = db::one(
        db,
        "SELECT d.id AS device_id, d.user_id, d.kind, d.expires_at, d.last_seen, u.name, u.invisible \
         FROM devices d JOIN users u ON u.id = d.user_id WHERE d.token_hash = ?",
        &args![hash],
    )
    .await?;
    let Some(r) = row else { return Ok(None) };
    if authcore::is_expired(r.expires_at, now) {
        db::exec(db, "DELETE FROM devices WHERE id = ?", &args![r.device_id]).await?;
        return Ok(None);
    }
    let kind = Kind::parse(&r.kind);
    let mut s = Session { device_id: r.device_id.clone(), user_id: r.user_id, kind, name: r.name, invisible: r.invisible != 0, expires_at: r.expires_at };
    let mut renewed = None;
    if authcore::needs_refresh(kind, r.last_seen, now) {
        let exp = authcore::expiry(kind, now);
        db::exec(db, "UPDATE devices SET last_seen = ?, expires_at = ? WHERE id = ?", &args![now, exp, r.device_id]).await?;
        s.expires_at = exp;
        renewed = Some(exp);
    }
    Ok(Some((s, renewed, token)))
}

impl Ctx {
    /// The signed-in session of this request, if any (cached for the request).
    pub async fn session(&mut self) -> R<Option<Session>> {
        if let Some(s) = &self.session {
            return Ok(s.clone());
        }
        let header = self.req.headers().get("Cookie")?.unwrap_or_default();
        let now = now_ms();
        let found = lookup(&self.db, &header, now).await?;
        let out = match found {
            Some((s, renewed, token)) => {
                if renewed.is_some() {
                    let c = authcore::session_cookie(&token, Some(authcore::cookie_max_age(s.expires_at, now)), self.secure());
                    self.push_cookie(c);
                }
                Some(s)
            }
            None => None,
        };
        self.session = Some(out.clone());
        Ok(out)
    }
    pub async fn need_user(&mut self) -> R<Session> {
        self.session().await?.ok_or(err(401, "not_signed_in"))
    }
    /// Approving logins and signing devices out is for personal devices only, never a club PC.
    pub async fn need_personal(&mut self) -> R<Session> {
        let s = self.need_user().await?;
        if s.kind != Kind::Phone {
            return Err(err(403, "personal_device_only"));
        }
        Ok(s)
    }

    /// Start a session for `user_id` and queue its cookie. Club PCs get a browser-session cookie and 12 hours.
    pub async fn new_device(&mut self, user_id: &str, kind: Kind, via: &str, label: &str, city: &str) -> R<String> {
        let (token, id, now) = (new_token(), new_id(16), now_ms());
        let exp = authcore::expiry(kind, now);
        db::exec(
            &self.db,
            "INSERT INTO devices (id, user_id, token_hash, kind, label, city, via, created_at, last_seen, expires_at) VALUES (?,?,?,?,?,?,?,?,?,?)",
            &args![id, user_id, authcore::token_hash(&token), kind.as_str(), label, city, via, now, now, exp],
        )
        .await?;
        let max_age = (kind == Kind::Phone).then(|| authcore::cookie_max_age(exp, now));
        let c = authcore::session_cookie(&token, max_age, self.secure());
        self.push_cookie(c);
        Ok(id)
    }
}

pub async fn me(ctx: &mut Ctx) -> R {
    let s = ctx.need_user().await?;
    let row = db::one::<serde_json::Value>(
        &ctx.db,
        "SELECT friend_code_hash AS c, color, glyph, (SELECT provider_id FROM identities WHERE provider = 'password' AND user_id = users.id) AS username FROM users WHERE id = ?",
        &args![s.user_id],
    )
    .await?
    .unwrap_or_default();
    let code_set = row["c"].as_str().is_some();
    ok(json!({
        "user": { "id": s.user_id, "name": s.name, "invisible": s.invisible, "hasFriendCode": code_set, "color": row["color"], "glyph": row["glyph"], "username": row["username"] },
        "device": { "id": s.device_id, "kind": s.kind.as_str(), "expiresAt": s.expires_at },
    }))
}

#[derive(Deserialize, Default)]
struct UpdateMe {
    name: Option<String>,
    invisible: Option<bool>,
    color: Option<String>,
    glyph: Option<String>,
}

pub async fn update_me(ctx: &mut Ctx) -> R {
    let s = ctx.need_user().await?;
    let b: UpdateMe = ctx.body().await?;
    if let Some(n) = b.name {
        let n = authcore::display_name(&n, "");
        if n.is_empty() {
            return Err(err(400, "bad_name"));
        }
        db::exec(&ctx.db, "UPDATE users SET name = ? WHERE id = ?", &args![n, s.user_id]).await?;
    }
    if b.color.is_some() || b.glyph.is_some() {
        let (color, glyph) = super::squads::look(b.color.as_deref(), b.glyph.as_deref())?;
        if let Some(c) = color {
            db::exec(&ctx.db, "UPDATE users SET color = ? WHERE id = ?", &args![c, s.user_id]).await?;
        }
        if let Some(g) = glyph {
            db::exec(&ctx.db, "UPDATE users SET glyph = ? WHERE id = ?", &args![g, s.user_id]).await?;
        }
    }
    if let Some(inv) = b.invisible {
        db::exec(&ctx.db, "UPDATE users SET invisible = ? WHERE id = ?", &args![inv, s.user_id]).await?;
        crate::hub::set_invisible(&ctx.env, &s.user_id, inv).await;
    }
    ok(json!({ "ok": true }))
}

pub async fn logout(ctx: &mut Ctx) -> R {
    if let Some(s) = ctx.session().await? {
        db::exec(&ctx.db, "DELETE FROM devices WHERE id = ?", &args![s.device_id]).await?;
        crate::hub::close_device(&ctx.env, &s.user_id, &s.device_id).await;
    }
    let c = authcore::clear_cookie(authcore::COOKIE_NAME, ctx.secure());
    ctx.push_cookie(c);
    ok(json!({ "ok": true }))
}
