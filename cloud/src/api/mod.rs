//! `/api/*`: accounts. The flows are described in cloud/README.md.

mod auth;
mod codes;
mod count;
mod data;
mod devices;
mod friends;
pub mod gsi;
mod names;
mod oidc;
mod password;
mod peek;
mod qr;
pub mod squads;
pub mod session;

use serde::de::DeserializeOwned;
use serde_json::{json, Value};
use wasm_bindgen::JsValue;
use worker::*;

use crate::authcore;
pub use session::Session;

/// An error answered as `{"error": code}` with a status.
#[derive(Debug)]
pub struct ApiErr {
    pub status: u16,
    pub code: &'static str,
}
pub fn err(status: u16, code: &'static str) -> ApiErr {
    ApiErr { status, code }
}
impl From<Error> for ApiErr {
    fn from(e: Error) -> ApiErr {
        console_error!("api: {e}");
        err(500, "server_error")
    }
}
pub type R<T = Response> = std::result::Result<T, ApiErr>;

pub struct Ctx {
    pub req: Request,
    pub env: Env,
    pub db: D1Database,
    pub url: Url,
    pub ip: String,
    pub city: String,
    pub ua: String,
    /// `Set-Cookie` lines to add to whatever the handler answers.
    pub cookies: Vec<String>,
    pub(crate) session: Option<Option<Session>>,
}

pub fn json_status(v: Value, status: u16) -> R {
    let mut res = Response::from_json(&v)?.with_status(status);
    res.headers_mut().set("Cache-Control", "no-store")?;
    res.headers_mut().set("X-Content-Type-Options", "nosniff")?;
    Ok(res)
}
pub fn ok(v: Value) -> R {
    json_status(v, 200)
}

impl Ctx {
    pub fn secure(&self) -> bool {
        !(self.url.scheme() == "http" && matches!(self.url.host_str(), Some("localhost" | "127.0.0.1" | "[::1]")))
    }
    pub fn own_origin(&self) -> String {
        self.url.origin().ascii_serialization()
    }
    pub fn var(&self, name: &str) -> Option<String> {
        self.env.var(name).ok().map(|v| v.to_string()).filter(|v| !v.is_empty()).or_else(|| self.env.secret(name).ok().map(|v| v.to_string()).filter(|v| !v.is_empty()))
    }
    /// CSRF: every state-changing route requires a matching `Origin`.
    pub fn check_origin(&self) -> R<()> {
        let origin = self.req.headers().get("Origin").ok().flatten();
        let extra = self.var("ALLOWED_ORIGINS").unwrap_or_default();
        if authcore::origin_ok(origin.as_deref(), &self.own_origin(), &extra) {
            Ok(())
        } else {
            Err(err(403, "bad_origin"))
        }
    }
    /// The JSON body, at most 16 KiB. The size is checked from `Content-Length` before anything is read, and while
    /// reading (a body without a length is cut off as soon as it is too long), so an oversized body is never held.
    pub async fn body<T: DeserializeOwned>(&mut self) -> R<T> {
        use futures::StreamExt;
        const MAX: usize = 16 * 1024;
        let declared = self.req.headers().get("Content-Length").ok().flatten().and_then(|v| v.trim().parse::<usize>().ok());
        if declared.is_some_and(|n| n > MAX) {
            return Err(err(413, "too_big"));
        }
        let mut bytes: Vec<u8> = Vec::new();
        if let Ok(mut stream) = self.req.stream() {
            while let Some(chunk) = stream.next().await {
                bytes.extend_from_slice(&chunk?);
                if bytes.len() > MAX {
                    return Err(err(413, "too_big"));
                }
            }
        }
        serde_json::from_slice(if bytes.is_empty() { b"{}" } else { &bytes }).map_err(|_| err(400, "bad_json"))
    }
    /// A token bucket kept in a Durable Object (never in D1): `burst` calls, one more every `every_ms`.
    pub async fn limit(&self, key: &str, burst: u32, every_ms: u32) -> R<()> {
        let shard = crate::util::sha256(key.as_bytes())[0] % 8;
        let q = format!("https://hub.internal/limit?k={}&b={burst}&e={every_ms}", urlencode(key));
        let res = crate::hub::call(&self.env, &format!("limit-{shard}"), &q, Method::Post, None).await?;
        if res.status_code() == 200 { Ok(()) } else { Err(err(429, "slow_down")) }
    }
    pub async fn limit_ip(&self, what: &str, burst: u32, every_ms: u32) -> R<()> {
        self.limit(&format!("{what}:{}", authcore::limit_net(&self.ip)), burst, every_ms).await
    }
    pub fn push_cookie(&mut self, c: String) {
        self.cookies.push(c);
    }
    pub fn finish(&self, mut res: Response) -> Response {
        for c in &self.cookies {
            let _ = res.headers_mut().append("Set-Cookie", c);
        }
        res
    }
}

pub fn urlencode(s: &str) -> String {
    s.bytes().map(|b| if b.is_ascii_alphanumeric() || b"-_.~".contains(&b) { (b as char).to_string() } else { format!("%{b:02X}") }).collect()
}

pub fn js(v: &str) -> JsValue {
    JsValue::from_str(v)
}

pub async fn handle(req: Request, env: Env) -> Result<Response> {
    let url = req.url()?;
    let path = url.path().to_string();
    let method = req.method();
    let h = |n: &str| req.headers().get(n).ok().flatten().unwrap_or_default();
    let ip = {
        let v = h("CF-Connecting-IP");
        if v.is_empty() { "local".to_string() } else { v }
    };
    let ua = h("User-Agent");
    let city = req.cf().and_then(|c| c.city()).unwrap_or_default();
    let db = match env.d1("DB") {
        Ok(d) => d,
        Err(_) => return Response::error("accounts are not configured", 503),
    };
    let mut ctx = Ctx { req, env, db, url, ip, city, ua, cookies: vec![], session: None };
    let out = route(&mut ctx, &path, method).await;
    let res = match out {
        Ok(r) => r,
        Err(e) => json_status(json!({ "error": e.code }), e.status).or_else(|_| Response::error("error", 500))?,
    };
    Ok(ctx.finish(res))
}

async fn route(ctx: &mut Ctx, path: &str, method: Method) -> R {
    let mutating = !matches!(method, Method::Get | Method::Head | Method::Options);
    // WebSocket upgrades are GETs; their own handlers check what they need.
    if mutating {
        ctx.check_origin()?;
    }
    let seg: Vec<&str> = path.trim_start_matches("/api/").trim_end_matches('/').split('/').collect();
    match (method, seg.as_slice()) {
        (Method::Get, ["config"]) => auth::config(ctx),
        (Method::Post, ["count"]) => count::add(ctx).await,
        (Method::Get, ["me"]) => session::me(ctx).await,
        (Method::Get, ["data"]) => data::get(ctx).await,
        (Method::Put, ["data", key]) => data::put(ctx, key).await,
        (Method::Get, ["peek"]) => peek::peek(ctx).await,
        (Method::Post, ["code"]) => codes::make(ctx).await,
        (Method::Get, ["code", code]) => codes::lookup(ctx, code).await,
        (Method::Post, ["name"]) => names::make(ctx).await,
        (Method::Put, ["name"]) => names::change(ctx).await,
        (Method::Get, ["name", name]) => names::lookup(ctx, name).await,
        (Method::Patch, ["me"]) => session::update_me(ctx).await,
        (Method::Post, ["logout"]) => session::logout(ctx).await,
        (Method::Get, ["devices"]) => devices::list(ctx).await,
        (Method::Post, ["devices", "revoke"]) => devices::revoke(ctx).await,
        (Method::Post, ["devices", "revoke-all"]) => devices::revoke_all(ctx).await,
        (Method::Post, ["auth", "password", "signup"]) => password::signup(ctx).await,
        (Method::Post, ["auth", "password", "login"]) => password::login(ctx).await,
        (Method::Post, ["auth", "password", "change"]) => password::change(ctx).await,
        (Method::Get, ["auth", "steam", _]) => oidc::steam(),
        (Method::Get, ["auth", p, "start"]) => oidc::start(ctx, p).await,
        (Method::Get, ["auth", p, "callback"]) => oidc::callback(ctx, p).await,
        (Method::Post, ["gsi", "token"]) => gsi::make_token(ctx).await,
        (Method::Delete, ["gsi", "token"]) => gsi::drop_token(ctx).await,
        (Method::Post, ["qr", "start"]) => qr::start(ctx).await,
        (Method::Post, ["qr", "refresh"]) => qr::refresh(ctx).await,
        (Method::Post, ["qr", "poll"]) => qr::poll(ctx).await,
        (Method::Post, ["qr", "claim"]) => qr::claim(ctx).await,
        (Method::Get, ["qr", "ws"]) => qr::ws(ctx).await,
        (Method::Get, ["qr", "info"]) => qr::info(ctx).await,
        (Method::Post, ["qr", "approve"]) => qr::approve(ctx).await,
        (Method::Post, ["qr", "deny"]) => qr::deny(ctx).await,
        (Method::Get, ["ws"]) => friends::account_ws(ctx).await,
        (Method::Get, ["friends"]) => friends::list(ctx).await,
        (Method::Post, ["friends", "code"]) => friends::new_code(ctx).await,
        (Method::Get, ["friends", "lookup"]) => friends::lookup(ctx).await,
        (Method::Post, ["friends", "request"]) => friends::request(ctx).await,
        (Method::Post, ["friends", "accept"]) => friends::accept(ctx).await,
        (Method::Post, ["friends", "remove"]) => friends::remove(ctx).await,
        (Method::Post, ["friends", "block"]) => friends::block(ctx).await,
        (Method::Post, ["friends", "unblock"]) => friends::unblock(ctx).await,
        (Method::Post, ["squads"]) => squads::create(ctx).await,
        (Method::Get, ["squads"]) => squads::list(ctx).await,
        (Method::Get, ["squads", "invite"]) => squads::preview(ctx).await,
        (Method::Post, ["squads", "join"]) => squads::join(ctx).await,
        (Method::Get, ["squads", id]) => squads::get(ctx, id).await,
        (Method::Patch, ["squads", id]) => squads::patch(ctx, id).await,
        (Method::Delete, ["squads", id]) => squads::delete(ctx, id).await,
        (Method::Post, ["squads", id, "invite"]) => squads::reset_invite(ctx, id).await,
        (Method::Post, ["squads", id, "leave"]) => squads::leave(ctx, id).await,
        (Method::Post, ["squads", id, "kick"]) => squads::kick(ctx, id).await,
        (Method::Post, ["squads", id, "transfer"]) => squads::transfer(ctx, id).await,
        #[cfg(feature = "test-provider")]
        (Method::Post, ["auth", "test"]) => auth::test_login(ctx).await,
        #[cfg(feature = "test-provider")]
        (Method::Post, ["_test", "age-device"]) => auth::test_age_device(ctx).await,
        #[cfg(feature = "test-provider")]
        (Method::Post, ["_test", "age-login"]) => auth::test_age_login(ctx).await,
        _ => Err(err(404, "not_found")),
    }
}

/// Scheduled cleanup of expired rows (the only place that deletes by age).
pub async fn cleanup(env: &Env) -> Result<()> {
    let db = env.d1("DB")?;
    let now = crate::util::now_ms();
    for sql in [
        "DELETE FROM devices WHERE expires_at < ?",
        "DELETE FROM login_requests WHERE hard_expires < ?",
        "DELETE FROM challenges WHERE expires_at < ?",
    ] {
        crate::db::exec(&db, sql, &crate::args![now]).await?;
    }
    Ok(())
}
