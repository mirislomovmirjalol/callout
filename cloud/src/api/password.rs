//! Username and password sign-in. The Worker only checks the shape of the request, applies the per-IP limits and
//! starts the session; the hashing and the per-username failure counter live in the `pw-<username>` Hub object
//! (a Worker request has 10 ms of CPU on the free plan, an argon2id hash needs far more).

use serde::Deserialize;
use serde_json::{json, Value};
use worker::Method;

use super::{err, ok, ApiErr, Ctx, R};
use crate::authcore::{self, Kind};
use crate::password;
use crate::{args, db};

#[derive(Deserialize)]
struct Creds {
    #[serde(default)]
    username: String,
    #[serde(default)]
    password: String,
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    keep: bool,
}

/// Ask the object that owns `username`. Passwords travel in the request body, never in a URL.
async fn pw_call(ctx: &Ctx, username: &str, path: &str, body: Value) -> R<(u16, Value)> {
    let url = format!("https://hub.internal{path}");
    let mut res = crate::hub::call(&ctx.env, &format!("pw-{username}"), &url, Method::Post, Some(body.to_string())).await?;
    let status = res.status_code();
    let v: Value = res.json().await?;
    Ok((status, v))
}

/// The object's error code as one of ours.
fn code_of(v: &Value, status: u16) -> ApiErr {
    match v["error"].as_str() {
        Some("username_taken") => err(409, "username_taken"),
        Some("wrong_login") => err(401, "wrong_login"),
        Some("slow_down") => err(429, "slow_down"),
        Some("current_required") => err(400, "current_required"),
        Some("bad_username") => err(400, "bad_username"),
        Some("not_found") => err(404, "not_found"),
        _ => {
            worker::console_error!("password object answered {status}");
            err(500, "server_error")
        }
    }
}

fn kind_of(keep: bool) -> Kind {
    if keep { Kind::Phone } else { Kind::Pc }
}

async fn start_session(ctx: &mut Ctx, uid: &str, name: &str, username: &str, keep: bool) -> R {
    let (label, city) = (authcore::describe_browser(&ctx.ua), ctx.city.clone());
    ctx.new_device(uid, kind_of(keep), "password", &label, &city).await?;
    ok(json!({ "user": { "id": uid, "name": name, "username": username } }))
}

pub async fn signup(ctx: &mut Ctx) -> R {
    // Per visitor (a club shares one address, so a burst of ten) and for the whole service (a flood of new
    // accounts costs D1 writes, and the free plan has a daily allowance).
    ctx.limit_ip("pw_signup", 10, 30_000).await?;
    ctx.limit("pw_signup_all", 200, 15_000).await?;
    let b: Creds = ctx.body().await?;
    let Some(username) = password::valid_username(&b.username) else { return Err(err(400, "bad_username")) };
    if !password::password_ok(&b.password, &username) {
        return Err(err(400, "weak_password"));
    }
    let body = json!({ "u": username, "password": b.password, "name": b.name.unwrap_or_default() });
    let (status, v) = pw_call(ctx, &username, "/pw/signup", body).await?;
    if status != 200 {
        return Err(code_of(&v, status));
    }
    let (uid, name) = (v["uid"].as_str().unwrap_or_default().to_string(), v["name"].as_str().unwrap_or_default().to_string());
    start_session(ctx, &uid, &name, &username, b.keep).await
}

pub async fn login(ctx: &mut Ctx) -> R {
    // A club shares one address: a person may mistype a few times and many may sign in at the same moment.
    ctx.limit_ip("pw_login", 30, 4_000).await?;
    let b: Creds = ctx.body().await?;
    // A name or password that could never have been set gets the same answer as a wrong one, and costs no hashing.
    let username = match password::valid_username(&b.username) {
        Some(u) if (1..=password::MAX_PASSWORD).contains(&b.password.chars().count()) => u,
        _ => return Err(err(401, "wrong_login")),
    };
    let (status, v) = pw_call(ctx, &username, "/pw/login", json!({ "u": username, "password": b.password })).await?;
    if status != 200 {
        return Err(code_of(&v, status));
    }
    let (uid, name) = (v["uid"].as_str().unwrap_or_default().to_string(), v["name"].as_str().unwrap_or_default().to_string());
    start_session(ctx, &uid, &name, &username, b.keep).await
}

#[derive(Deserialize)]
struct Change {
    #[serde(default)]
    password: String,
    #[serde(default)]
    current: Option<String>,
    /// Only for an account that has no password yet (it signed in with a provider): the name it takes.
    #[serde(default)]
    username: Option<String>,
}

pub async fn change(ctx: &mut Ctx) -> R {
    let s = ctx.need_user().await?;
    ctx.limit_ip("pw_change", 10, 30_000).await?;
    let b: Change = ctx.body().await?;
    let mine: Option<Value> = db::one(&ctx.db, "SELECT provider_id FROM identities WHERE provider = 'password' AND user_id = ?", &args![s.user_id]).await?;
    let (username, create) = match mine.as_ref().and_then(|r| r["provider_id"].as_str()) {
        Some(u) => (u.to_string(), false),
        None => match b.username.as_deref().map(password::valid_username) {
            Some(Some(u)) => (u, true),
            _ => return Err(err(400, "bad_username")),
        },
    };
    if !password::password_ok(&b.password, &username) {
        return Err(err(400, "weak_password"));
    }
    // A club PC session lasts 12 hours and anyone at that PC holds it: it must never be able to add a way to sign in
    // for good (create), and to replace a password it must know the current one.
    if create && s.kind != Kind::Phone {
        return Err(err(403, "personal_device_only"));
    }
    let need_current = !create && s.kind != Kind::Phone;
    let body = json!({ "u": username, "password": b.password, "current": b.current, "user_id": s.user_id, "need_current": need_current, "create": create });
    let (status, v) = pw_call(ctx, &username, "/pw/change", body).await?;
    if status != 200 {
        return Err(code_of(&v, status));
    }
    // Every other device is signed out, and its account socket closed.
    db::exec(&ctx.db, "DELETE FROM devices WHERE user_id = ? AND id <> ?", &args![s.user_id, s.device_id]).await?;
    crate::hub::close_other_devices(&ctx.env, &s.user_id, &s.device_id).await;
    ok(json!({ "ok": true }))
}
