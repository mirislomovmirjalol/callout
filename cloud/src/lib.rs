//! Callout signaling server for Cloudflare Workers.
//!
//! A port of the Go server in `server/`: the same URLs, the same WebSocket
//! endpoint (`/ws`), the same messages. See `cloud/README.md`.

pub mod api;
pub mod authcore;
pub mod db;
pub mod hub;
pub mod core;
pub mod password;
pub mod perm;
pub mod util;
mod gateway;
mod ice;
mod space;

use worker::*;

#[event(fetch)]
async fn fetch(req: Request, env: Env, cx: Context) -> Result<Response> {
    let url = req.url()?;
    match url.path() {
        "/healthz" => Response::ok("ok"),
        // The game itself: no cookies, no Origin, no database.
        "/api/gsi" if req.method() == Method::Post => api::gsi::ingest(req, env, cx).await,
        p if p.starts_with("/api/") => api::handle(req, env).await,
        "/ws" => ws_entry(req, env).await,
        p if p.starts_with("/download/") => download(req, env).await,
        // Phone deck pages: /d/<space>/<token> has its own entry, not the main app.
        // /deck-tab is the same page for a second screen on the PC itself (talks to the PC tab, not the server).
        p if p.starts_with("/d/") || p == "/deck-tab" => {
            let mut u = url.clone();
            u.set_path("/deck"); // deck.html, served without the extension by the assets handler
            u.set_query(None);
            env.assets("ASSETS")?.fetch_request(Request::new(u.as_str(), Method::Get)?).await
        }
        _ => env.assets("ASSETS")?.fetch_request(req).await,
    }
}

#[event(scheduled)]
async fn scheduled(_event: ScheduledEvent, env: Env, _ctx: ScheduleContext) {
    if let Err(e) = api::cleanup(&env).await {
        console_error!("cleanup: {e}");
    }
}

/// The page and the socket share an origin; localhost is allowed for the Vite dev server.
fn origin_allowed(req: &Request) -> bool {
    let Ok(Some(origin)) = req.headers().get("Origin") else { return true };
    let Ok(origin) = Url::parse(&origin) else { return false };
    let host = origin.host_str().unwrap_or("");
    if host == "localhost" || host == "127.0.0.1" {
        return true;
    }
    req.url().ok().and_then(|u| u.host_str().map(|h| h == host)).unwrap_or(false)
        && origin.port_or_known_default() == req.url().ok().and_then(|u| u.port_or_known_default())
}

/// The signed-in user id behind this socket request, if the cookie is a live session and the page is ours.
async fn verified_user(req: &Request, env: &Env) -> Option<String> {
    let cookie = req.headers().get("Cookie").ok().flatten()?;
    if let Ok(Some(origin)) = req.headers().get("Origin") {
        let own = req.url().ok()?.origin().ascii_serialization();
        let extra = env.var("ALLOWED_ORIGINS").map(|v| v.to_string()).unwrap_or_default();
        if !authcore::origin_ok(Some(&origin), &own, &extra) {
            return None;
        }
    }
    let db = env.d1("DB").ok()?;
    api::session::lookup(&db, &cookie, util::now_ms()).await.ok().flatten().map(|(s, _, _)| s.user_id)
}

async fn ws_entry(req: Request, env: Env) -> Result<Response> {
    if req.headers().get("Upgrade")?.as_deref().map(str::to_lowercase).as_deref() != Some("websocket") {
        return Response::error("expected a websocket", 426);
    }
    if !origin_allowed(&req) {
        return Response::error("forbidden origin", 403);
    }
    let url = req.url()?;
    let space = url.query_pairs().find(|(k, _)| k == "space").map(|(_, v)| v.trim().to_lowercase());
    let param = |key: &str| url.query_pairs().find(|(k, _)| k == key).map(|(_, v)| v.to_string()).filter(|t| !t.is_empty());
    let (pair, deck) = (param("pair"), param("deck"));
    if pair.iter().chain(deck.iter()).any(|t| t.len() > 64) {
        return Response::error("bad deck credential", 400);
    }
    match space {
        // A phone: the code or token stays in the query, the object checks it.
        Some(space) if (pair.is_some() || deck.is_some()) && core::valid_space(&space) => {
            let stub = env.durable_object("SPACE")?.get_by_name(&space)?;
            let mut u = url.clone();
            u.set_query(None);
            {
                let mut q = u.query_pairs_mut();
                q.append_pair("space", &space);
                if let Some(p) = &pair {
                    q.append_pair("pair", p);
                }
                if let Some(d) = &deck {
                    q.append_pair("deck", d);
                }
            }
            let mut init = RequestInit::new();
            let headers = Headers::new();
            headers.set("Upgrade", "websocket")?;
            init.with_headers(headers);
            stub.fetch_with_request(Request::new_with_init(u.as_str(), &init)?).await
        }
        // The web app names its space in the URL, so the socket goes straight to that space's object.
        Some(space) if core::valid_space(&space) => {
            let stub = env.durable_object("SPACE")?.get_by_name(&space)?;
            let mut u = url.clone();
            u.set_query(Some(&format!("space={space}")));
            let mut init = RequestInit::new();
            let headers = Headers::new();
            headers.set("Upgrade", "websocket")?;
            // Identity comes only from a verified session cookie, and only for a same-origin page (a cookie is
            // never honoured for a foreign Origin). The header is built here, never copied from the client.
            if let Some(uid) = verified_user(&req, &env).await {
                headers.set("x-callout-uid", &uid)?;
            }
            init.with_headers(headers);
            let inner = Request::new_with_init(u.as_str(), &init)?;
            stub.fetch_with_request(inner).await
        }
        Some(_) => Response::error("bad space", 400),
        // No space in the URL (older clients): the first `join` decides, see gateway.rs.
        None => gateway::accept(env),
    }
}

/// `/download/callout-ptt.exe`: served from the web build when bundled, a plain 404 otherwise
/// (never index.html).
async fn download(req: Request, env: Env) -> Result<Response> {
    if req.url()?.path() == "/download/callout-ptt.exe" {
        let res = env.assets("ASSETS")?.fetch_request(req).await?;
        let is_html = res.headers().get("Content-Type")?.is_some_and(|t| t.contains("text/html"));
        if res.status_code() == 200 && !is_html {
            // The assets binding answers with immutable headers ("Can't modify immutable headers" was a 500 here),
            // so the response goes out with a copy of them that has ours added.
            let headers = res.headers().clone();
            headers.set("Content-Disposition", r#"attachment; filename="callout-ptt.exe""#)?;
            headers.set("Cache-Control", "no-cache")?;
            return Ok(res.with_headers(headers));
        }
        let mut res = Response::error("The push-to-talk helper is not bundled with this server build yet.\n", 404)?;
        res.headers_mut().set("Content-Type", "text/plain; charset=utf-8")?;
        return Ok(res);
    }
    Response::error("Not Found", 404)
}
