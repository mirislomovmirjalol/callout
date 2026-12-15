//! One Durable Object class for the small live jobs of accounts. The Worker picks the role by the object's name:
//!
//! - `limit-<n>`: token buckets for rate limits, in memory only (a restart refills them, which is harmless).
//! - `login-<id>`: the PC's notification socket for one QR sign-in. Nothing is stored.
//! - `user-<id>`: a user's account socket and presence (see `presence` below).

use std::cell::RefCell;
use std::collections::HashMap;

use worker::*;

use crate::core::Bucket;

pub async fn call(env: &Env, name: &str, url: &str, method: Method, body: Option<String>) -> Result<Response> {
    let stub = env.durable_object("HUB")?.get_by_name(name)?;
    let mut init = RequestInit::new();
    init.with_method(method);
    if let Some(b) = body {
        init.with_body(Some(wasm_bindgen::JsValue::from_str(&b)));
    }
    stub.fetch_with_request(Request::new_with_init(url, &init)?).await
}

pub async fn forward_ws(env: &Env, name: &str, path: &str) -> Result<Response> {
    forward_ws_with(env, name, path, &[]).await
}

/// Open a socket to an object. `extra` are internal headers the Worker sets itself (never copied from the client).
pub async fn forward_ws_with(env: &Env, name: &str, path: &str, extra: &[(&str, &str)]) -> Result<Response> {
    let stub = env.durable_object("HUB")?.get_by_name(name)?;
    let headers = Headers::new();
    headers.set("Upgrade", "websocket")?;
    for (k, v) in extra {
        headers.set(k, v)?;
    }
    let mut init = RequestInit::new();
    init.with_headers(headers);
    stub.fetch_with_request(Request::new_with_init(&format!("https://hub.internal{path}"), &init)?).await
}

pub async fn notify_login(env: &Env, id: &str, status: &str) {
    let _ = call(env, &format!("login-{id}"), &format!("https://hub.internal/login/notify?s={status}"), Method::Post, None).await;
}

pub async fn room_event(_env: &Env, _user: &str, _squad: Option<(&str, &str)>) {}
pub async fn set_invisible(_env: &Env, _user: &str, _on: bool) {}
pub async fn close_device(_env: &Env, _user: &str, _device: &str) {}

#[durable_object]
pub struct Hub {
    state: State,
    #[allow(dead_code)]
    env: Env,
    buckets: RefCell<HashMap<String, Bucket>>,
}

impl DurableObject for Hub {
    fn new(state: State, env: Env) -> Self {
        if let Ok(pair) = WebSocketRequestResponsePair::new(r#"{"t":"ping"}"#, r#"{"t":"pong"}"#) {
            state.set_websocket_auto_response(&pair);
        }
        Hub { state, env, buckets: RefCell::new(HashMap::new()) }
    }

    async fn fetch(&self, req: Request) -> Result<Response> {
        let url = req.url()?;
        let q = |k: &str| url.query_pairs().find(|(a, _)| a == k).map(|(_, v)| v.to_string()).unwrap_or_default();
        match url.path() {
            "/limit" => {
                let (burst, every): (f64, f64) = (q("b").parse().unwrap_or(1.0), q("e").parse().unwrap_or(1000.0));
                let mut m = self.buckets.borrow_mut();
                if m.len() > 4000 {
                    m.clear();
                }
                let allowed = m.entry(q("k")).or_default().take(crate::util::now_ms() as f64, burst, every);
                Response::empty().map(|r| r.with_status(if allowed { 200 } else { 429 }))
            }
            "/login/ws" => {
                let pair = WebSocketPair::new()?;
                self.state.accept_web_socket(&pair.server);
                Response::from_websocket(pair.client)
            }
            "/login/notify" => {
                let msg = serde_json::json!({ "t": "status", "status": q("s") }).to_string();
                for ws in self.state.get_websockets() {
                    let _ = ws.send_with_str(&msg);
                }
                Response::ok("ok")
            }
            _ => Response::error("not found", 404),
        }
    }

    async fn websocket_message(&self, _ws: WebSocket, _message: WebSocketIncomingMessage) -> Result<()> {
        Ok(())
    }
    async fn websocket_close(&self, ws: WebSocket, _code: usize, _reason: String, _clean: bool) -> Result<()> {
        let _ = ws.close(Some(1000), Some("bye"));
        Ok(())
    }
}
