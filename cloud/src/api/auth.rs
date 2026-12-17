//! Which sign-in methods exist, and the shared "this identity is now signed in" step.

use serde_json::json;

use super::{err, ok, Ctx, R};
use crate::authcore::{self, Kind};
use crate::util::{new_id, now_ms};
use crate::{args, db};

/// The test sign-in exists only in a build with the `test-provider` feature AND with `ENV=dev` set.
pub fn test_on(ctx: &Ctx) -> bool {
    cfg!(feature = "test-provider") && ctx.var("ENV").as_deref() == Some("dev")
}

pub fn config(ctx: &Ctx) -> R {
    ok(json!({ "providers": {
        "google": super::oidc::GOOGLE.creds(ctx).is_some(),
        "telegram": super::oidc::TELEGRAM.creds(ctx).is_some(),
        "passkey": false,
        "password": true,
        "steam": false,
        "test": test_on(ctx),
    }}))
}

/// The user behind `(provider, provider_id)`, created on first sight. Returns `(user id, is new)`.
pub async fn find_or_create(ctx: &Ctx, provider: &str, provider_id: &str, name: &str, data: Option<&str>) -> R<(String, bool)> {
    if let Some(v) = db::one::<serde_json::Value>(&ctx.db, "SELECT user_id FROM identities WHERE provider = ? AND provider_id = ?", &args![provider, provider_id]).await? {
        return Ok((v["user_id"].as_str().unwrap_or_default().to_string(), false));
    }
    let (uid, now) = (new_id(10), now_ms());
    let name = authcore::display_name(name, "Player");
    db::batch(
        &ctx.db,
        vec![
            db::stmt(&ctx.db, "INSERT INTO users (id, name, created_at) VALUES (?,?,?)", &args![uid, name, now])?,
            db::stmt(&ctx.db, "INSERT INTO identities (provider, provider_id, user_id, data, created_at) VALUES (?,?,?,?,?)", &args![provider, provider_id, uid, data, now])?,
        ],
    )
    .await
    .map_err(|_| err(409, "identity_taken"))?;
    Ok((uid, true))
}

/// Direct sign-in on the device in hand: `club` devices get the 12-hour session, own devices a year.
/// Anything unclear is treated as a club PC.
pub fn kind_from(s: Option<&str>) -> Kind {
    if s == Some("phone") { Kind::Phone } else { Kind::Pc }
}

#[cfg(feature = "test-provider")]
pub async fn test_login(ctx: &mut Ctx) -> R {
    #[derive(serde::Deserialize)]
    struct B {
        id: String,
        name: Option<String>,
        kind: Option<String>,
    }
    let b: B = ctx.body().await?;
    if !test_on(ctx) {
        return Err(err(404, "not_found"));
    }
    if !authcore::plain_token(&b.id, 64) {
        return Err(err(400, "bad_request"));
    }
    let (uid, new) = find_or_create(ctx, "test", &b.id, b.name.as_deref().unwrap_or("Tester"), None).await?;
    let (label, city) = (authcore::describe_browser(&ctx.ua), ctx.city.clone());
    let device = ctx.new_device(&uid, kind_from(b.kind.as_deref()), "provider", &label, &city).await?;
    ok(json!({ "user": uid, "new": new, "device": device }))
}

/// Test builds only: pretend a device's time is up.
#[cfg(feature = "test-provider")]
pub async fn test_age_device(ctx: &mut Ctx) -> R {
    #[derive(serde::Deserialize)]
    struct B {
        id: String,
    }
    let b: B = ctx.body().await?;
    if !test_on(ctx) {
        return Err(err(404, "not_found"));
    }
    db::exec(&ctx.db, "UPDATE devices SET expires_at = 1 WHERE id = ?", &args![b.id]).await?;
    ok(json!({ "ok": true }))
}

/// Test builds only: let a login request's QR run out (`hard` also ends the request).
#[cfg(feature = "test-provider")]
pub async fn test_age_login(ctx: &mut Ctx) -> R {
    #[derive(serde::Deserialize)]
    struct B {
        id: String,
        hard: Option<bool>,
    }
    let b: B = ctx.body().await?;
    if !test_on(ctx) {
        return Err(err(404, "not_found"));
    }
    let sql = if b.hard == Some(true) { "UPDATE login_requests SET code_expires = 1, hard_expires = 1 WHERE id = ?" } else { "UPDATE login_requests SET code_expires = 1 WHERE id = ?" };
    db::exec(&ctx.db, sql, &args![b.id]).await?;
    ok(json!({ "ok": true }))
}
