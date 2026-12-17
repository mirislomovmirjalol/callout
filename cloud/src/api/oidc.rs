//! Telegram Login and Google, both as an OpenID Connect authorization-code flow with PKCE, run on the server.
//! A provider is on only when its client id and secret are set in the Worker (`wrangler secret put`).
//! Steam is a stub (see `steam`).
//!
//! `GET /api/auth/<provider>/start?kind=phone|pc&next=/path` sends the browser to the provider. The state, nonce
//! and PKCE verifier are kept in `challenges` (hashed by state, single use, 10 minutes) and the state is also
//! held in an HttpOnly cookie, so a callback only works in the browser that started it.

use serde::Deserialize;
use worker::*;

use super::{err, Ctx, R};
use crate::authcore;
use crate::util::{b64url, new_token, now_ms, sha256};
use crate::{args, db};

const COOKIE: &str = "callout_oauth";
const TTL_MS: u64 = 10 * 60 * 1000;

pub struct Provider {
    pub name: &'static str,
    id_var: &'static str,
    secret_var: &'static str,
    auth_url: &'static str,
    token_url: &'static str,
    scope: &'static str,
    issuers: &'static [&'static str],
}

pub const GOOGLE: Provider = Provider {
    name: "google",
    id_var: "GOOGLE_CLIENT_ID",
    secret_var: "GOOGLE_CLIENT_SECRET",
    auth_url: "https://accounts.google.com/o/oauth2/v2/auth",
    token_url: "https://oauth2.googleapis.com/token",
    scope: "openid profile",
    issuers: &["https://accounts.google.com", "accounts.google.com"],
};

pub const TELEGRAM: Provider = Provider {
    name: "telegram",
    id_var: "TELEGRAM_CLIENT_ID",
    secret_var: "TELEGRAM_CLIENT_SECRET",
    auth_url: "https://oauth.telegram.org/auth",
    token_url: "https://oauth.telegram.org/token",
    scope: "openid profile",
    issuers: &["https://oauth.telegram.org"],
};

pub fn provider(name: &str) -> Option<&'static Provider> {
    [&GOOGLE, &TELEGRAM].into_iter().find(|p| p.name == name)
}

impl Provider {
    pub fn creds(&self, ctx: &Ctx) -> Option<(String, String)> {
        Some((ctx.var(self.id_var)?, ctx.var(self.secret_var)?))
    }
}

fn form(pairs: &[(&str, &str)]) -> String {
    pairs.iter().map(|(k, v)| format!("{}={}", super::urlencode(k), super::urlencode(v))).collect::<Vec<_>>().join("&")
}

fn redirect_uri(ctx: &Ctx, p: &Provider) -> String {
    format!("{}/api/auth/{}/callback", ctx.own_origin(), p.name)
}

fn query(ctx: &Ctx, key: &str) -> String {
    ctx.url.query_pairs().find(|(k, _)| k == key).map(|(_, v)| v.to_string()).unwrap_or_default()
}

fn go(url: &str, cookies: &[String]) -> R {
    let mut res = Response::redirect_with_status(Url::parse(url).map_err(|_| err(500, "server_error"))?, 302)?;
    res.headers_mut().set("Cache-Control", "no-store")?;
    for c in cookies {
        res.headers_mut().append("Set-Cookie", c)?;
    }
    Ok(res)
}

fn back(ctx: &Ctx, path: &str, error: &str) -> R {
    let sep = if path.contains('?') { '&' } else { '?' };
    go(&format!("{}{path}{sep}signin_error={}", ctx.own_origin(), super::urlencode(error)), &[authcore::clear_cookie(COOKIE, ctx.secure())])
}

pub async fn start(ctx: &mut Ctx, name: &str) -> R {
    let p = provider(name).ok_or(err(404, "not_found"))?;
    ctx.limit_ip("oidc_start", 10, 6_000).await?;
    let (client_id, _) = p.creds(ctx).ok_or(err(404, "provider_off"))?;
    let kind = if query(ctx, "kind") == "phone" { "phone" } else { "pc" };
    let next = authcore::safe_next(&query(ctx, "next"));
    let (state, nonce, verifier) = (new_token(), new_token(), new_token());
    let challenge = b64url(&sha256(verifier.as_bytes()));
    let data = serde_json::json!({ "verifier": verifier, "nonce": nonce, "kind": kind, "next": next, "provider": p.name }).to_string();
    db::exec(&ctx.db, "INSERT INTO challenges (id_hash, purpose, data, expires_at) VALUES (?,?,?,?)", &args![authcore::token_hash(&state), "oidc", data, now_ms() + TTL_MS]).await?;
    let q = form(&[
        ("response_type", "code"),
        ("client_id", &client_id),
        ("redirect_uri", &redirect_uri(ctx, p)),
        ("scope", p.scope),
        ("state", &state),
        ("nonce", &nonce),
        ("code_challenge", &challenge),
        ("code_challenge_method", "S256"),
    ]);
    let cookie = format!("{COOKIE}={state}; Path=/api/auth; Max-Age=600; HttpOnly; SameSite=Lax{}", if ctx.secure() { "; Secure" } else { "" });
    go(&format!("{}?{q}", p.auth_url), &[cookie])
}

#[derive(Deserialize)]
struct Stored {
    verifier: String,
    nonce: String,
    kind: String,
    next: String,
    provider: String,
}

#[derive(Deserialize)]
struct Tokens {
    id_token: Option<String>,
}

pub async fn callback(ctx: &mut Ctx, name: &str) -> R {
    let p = provider(name).ok_or(err(404, "not_found"))?;
    ctx.limit_ip("oidc_cb", 10, 6_000).await?;
    let (client_id, secret) = p.creds(ctx).ok_or(err(404, "provider_off"))?;
    let (state, code) = (query(ctx, "state"), query(ctx, "code"));
    let cookie = authcore::parse_cookie(&ctx.req.headers().get("Cookie")?.unwrap_or_default(), COOKIE).unwrap_or_default();
    if !authcore::valid_token_shape(&state) || cookie != state {
        return back(ctx, "/", "state");
    }
    // Single use: the row is claimed by deleting it.
    let row: Option<serde_json::Value> = db::one(&ctx.db, "SELECT data, expires_at FROM challenges WHERE id_hash = ? AND purpose = 'oidc'", &args![authcore::token_hash(&state)]).await?;
    let claimed = db::exec(&ctx.db, "DELETE FROM challenges WHERE id_hash = ? AND purpose = 'oidc'", &args![authcore::token_hash(&state)]).await? == 1;
    let stored: Option<Stored> = row
        .filter(|r| claimed && r["expires_at"].as_u64().is_some_and(|e| e > now_ms()))
        .and_then(|r| serde_json::from_str(r["data"].as_str()?).ok())
        .filter(|s: &Stored| s.provider == p.name);
    let Some(st) = stored else { return back(ctx, "/", "expired") };
    if code.is_empty() || !query(ctx, "error").is_empty() {
        return back(ctx, &st.next, "denied");
    }
    // Code for tokens, from this Worker to the provider.
    let body = form(&[
        ("grant_type", "authorization_code"),
        ("code", &code),
        ("redirect_uri", &redirect_uri(ctx, p)),
        ("client_id", &client_id),
        ("client_secret", &secret),
        ("code_verifier", &st.verifier),
    ]);
    let mut init = RequestInit::new();
    init.with_method(Method::Post).with_body(Some(super::js(&body)));
    let headers = Headers::new();
    headers.set("Content-Type", "application/x-www-form-urlencoded")?;
    headers.set("Accept", "application/json")?;
    init.with_headers(headers);
    let req = Request::new_with_init(p.token_url, &init)?;
    let mut res = Fetch::Request(req).send().await?;
    if res.status_code() != 200 {
        console_error!("oidc {}: token endpoint answered {}", p.name, res.status_code());
        return back(ctx, &st.next, "provider");
    }
    let tokens: Tokens = res.json().await?;
    let claims = tokens.id_token.and_then(|t| authcore::oidc_claims(&t, p.issuers, &client_id, &st.nonce, now_ms()));
    let Some((sub, display)) = claims else { return back(ctx, &st.next, "token") };
    let (uid, _new) = super::auth::find_or_create(ctx, p.name, &sub, &display, None).await?;
    let (label, city) = (authcore::describe_browser(&ctx.ua), ctx.city.clone());
    ctx.new_device(&uid, super::auth::kind_from(Some(&st.kind)), "provider", &label, &city).await?;
    let clear = authcore::clear_cookie(COOKIE, ctx.secure());
    let cookies: Vec<String> = ctx.cookies.drain(..).chain([clear]).collect();
    go(&format!("{}{}", ctx.own_origin(), st.next), &cookies)
}

/// Steam is not built. The route exists so the UI can show the button as "soon" without a dead end.
pub fn steam() -> R {
    Err(err(501, "not_implemented"))
}
