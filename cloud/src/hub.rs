//! One Durable Object class for the small live jobs of accounts. The Worker picks the role by the object's name:
//!
//! - `limit-<n>`: token buckets for rate limits, in memory only (a restart refills them, which is harmless).
//! - `login-<id>`: the PC's notification socket for one QR sign-in. Nothing is stored.
//! - `user-<id>`: a user's account socket and presence (see `presence` below).

use std::cell::RefCell;
use std::collections::HashMap;

use serde::{Deserialize, Serialize};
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

fn user_name(u: &str) -> String {
    format!("user-{u}")
}

async fn user_call(env: &Env, user: &str, path: &str, query: &str, body: Option<String>) -> Option<Response> {
    let url = format!("https://hub.internal{path}?u={}{query}", crate::api::urlencode(user));
    call(env, &user_name(user), &url, Method::Post, body).await.ok()
}

/// A signed-in member entered or left a squad room (called by the room's object, not by clients).
pub async fn room_event(env: &Env, user: &str, squad: Option<(&str, &str)>) {
    let q = match squad {
        Some((id, name)) => format!("&id={}&name={}", crate::api::urlencode(id), crate::api::urlencode(name)),
        None => String::new(),
    };
    user_call(env, user, "/user/room", &q, None).await;
}
pub async fn set_invisible(env: &Env, user: &str, on: bool) {
    user_call(env, user, "/user/invisible", &format!("&on={}", on as u8), None).await;
}
/// Close the account sockets of one device (`"*"`: all) after it was signed out.
pub async fn close_device(env: &Env, user: &str, device: &str) {
    user_call(env, user, "/user/close", &format!("&d={}", crate::api::urlencode(device)), None).await;
}
/// Tell a user's open account sockets something happened (a friend request, an acceptance).
pub async fn notify_user(env: &Env, user: &str, msg: &serde_json::Value) {
    user_call(env, user, "/user/notify", "", Some(msg.to_string())).await;
}
/// Push the user's current accepted friends (and invisibility) into their object.
/// `with`: a newly added friend to swap presence with (only after both sides stored the new list).
pub async fn friends_changed(env: &Env, db: &D1Database, user: &str, with: Option<&str>) {
    if let Ok(list) = accepted_friends(db, user).await {
        let q = with.map(|w| format!("&with={}", crate::api::urlencode(w))).unwrap_or_default();
        user_call(env, user, "/user/friends", &q, Some(serde_json::json!(list).to_string())).await;
    }
}
pub async fn accepted_friends(db: &D1Database, user: &str) -> Result<Vec<String>> {
    let rows: Vec<serde_json::Value> = crate::db::all(db, "SELECT other_id FROM friendships WHERE user_id = ? AND status = 'friend'", &crate::args![user]).await?;
    Ok(rows.into_iter().filter_map(|r| r["other_id"].as_str().map(String::from)).collect())
}

#[durable_object]
pub struct Hub {
    state: State,
    #[allow(dead_code)]
    env: Env,
    buckets: RefCell<HashMap<String, Bucket>>,
    /// Presence cache (the truth is in this object's storage). Lost on hibernation, reloaded on demand.
    user: RefCell<Option<UserState>>,
    last_pushed: RefCell<Option<Vis>>,
}

#[derive(Serialize, Deserialize, Clone, Default, PartialEq, Debug)]
pub struct Room {
    id: String,
    name: String,
}

/// What friends are allowed to see.
#[derive(Serialize, Deserialize, Clone, Default, PartialEq, Debug)]
pub struct Vis {
    pub online: bool,
    pub squad: Option<Room>,
}

#[derive(Serialize, Deserialize, Clone, Default, PartialEq)]
struct UserState {
    friends: Vec<String>,
    invisible: bool,
    room: Option<Room>,
}

/// Stored with each account socket.
#[derive(Serialize, Deserialize, Default)]
struct Sock {
    device: String,
}

impl DurableObject for Hub {
    fn new(state: State, env: Env) -> Self {
        if let Ok(pair) = WebSocketRequestResponsePair::new(r#"{"t":"ping"}"#, r#"{"t":"pong"}"#) {
            state.set_websocket_auto_response(&pair);
        }
        Hub { state, env, buckets: RefCell::new(HashMap::new()), user: RefCell::new(None), last_pushed: RefCell::new(None) }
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
            p if p.starts_with("/user/") => self.user_fetch(req, p, &url).await,
            _ => Response::error("not found", 404),
        }
    }

    async fn websocket_message(&self, _ws: WebSocket, _message: WebSocketIncomingMessage) -> Result<()> {
        Ok(())
    }
    async fn websocket_close(&self, ws: WebSocket, _code: usize, _reason: String, _clean: bool) -> Result<()> {
        let _ = ws.close(Some(1000), Some("bye"));
        self.socket_gone(&ws).await
    }
    async fn websocket_error(&self, ws: WebSocket, _error: Error) -> Result<()> {
        self.socket_gone(&ws).await
    }
}

impl Hub {
    async fn load(&self) -> UserState {
        if let Some(u) = self.user.borrow().as_ref() {
            return u.clone();
        }
        let u = self.state.storage().get::<UserState>("user").await.ok().flatten().unwrap_or_default();
        *self.user.borrow_mut() = Some(u.clone());
        u
    }

    /// Persist only when something changed: presence itself is never written, only these settings.
    async fn save(&self, u: UserState) -> Result<()> {
        let cached = self.user.borrow().clone();
        let old = match cached {
            Some(o) => o,
            None => self.state.storage().get::<UserState>("user").await.ok().flatten().unwrap_or_default(),
        };
        if old != u {
            self.state.storage().put("user", &u).await?;
        }
        *self.user.borrow_mut() = Some(u);
        Ok(())
    }

    /// Sockets of this user's account, excluding one that is closing.
    fn live_sockets(&self, except: Option<&WebSocket>) -> Vec<WebSocket> {
        self.state.get_websockets().into_iter().filter(|w| Some(w) != except && w.deserialize_attachment::<Sock>().ok().flatten().is_some()).collect()
    }

    fn visible(&self, u: &UserState, sockets: usize) -> Vis {
        if u.invisible {
            return Vis::default();
        }
        Vis { online: sockets > 0 || u.room.is_some(), squad: u.room.clone() }
    }

    fn send_all(&self, msg: &serde_json::Value) {
        let text = msg.to_string();
        for w in self.live_sockets(None) {
            let _ = w.send_with_str(&text);
        }
    }

    /// Push my visible state to friends, if it changed since last time. A change costs one request per friend
    /// and no database write.
    async fn push(&self, me: &str, u: &UserState, sockets: usize) {
        let vis = self.visible(u, sockets);
        if self.last_pushed.borrow().as_ref() == Some(&vis) {
            return;
        }
        *self.last_pushed.borrow_mut() = Some(vis.clone());
        let body = serde_json::json!({ "from": me, "vis": vis }).to_string();
        let calls = u.friends.iter().map(|f| user_call(&self.env, f, "/user/peer", "", Some(body.clone())));
        futures::future::join_all(calls).await;
    }

    async fn socket_gone(&self, closing: &WebSocket) -> Result<()> {
        let me = self.state.storage().get::<String>("me").await.ok().flatten().unwrap_or_default();
        if me.is_empty() {
            return Ok(());
        }
        let u = self.load().await;
        let n = self.live_sockets(Some(closing)).len();
        self.push(&me, &u, n).await;
        Ok(())
    }

    async fn user_fetch(&self, mut req: Request, path: &str, url: &Url) -> Result<Response> {
        let q = |k: &str| url.query_pairs().find(|(a, _)| a == k).map(|(_, v)| v.to_string()).unwrap_or_default();
        let me = q("u");
        let mut u = self.load().await;
        let socks = self.live_sockets(None).len();
        match path {
            "/user/ws" => {
                let device = req.headers().get("x-callout-device")?.unwrap_or_default();
                let friends: Vec<String> = req.headers().get("x-callout-friends")?.unwrap_or_default().split(',').filter(|s| !s.is_empty()).map(String::from).collect();
                let invisible = req.headers().get("x-callout-invisible")?.as_deref() == Some("1");
                let (old_friends, was) = (u.friends.clone(), self.visible(&u, socks));
                u.friends = friends;
                u.invisible = invisible;
                self.save(u.clone()).await?;
                self.state.storage().put("me", &me).await?;
                let pair = WebSocketPair::new()?;
                self.state.accept_web_socket(&pair.server);
                pair.server.serialize_attachment(Sock { device })?;
                // The roster: every friend's visible state, and mine to them in the same round trip.
                let mine = self.visible(&u, socks + 1);
                *self.last_pushed.borrow_mut() = Some(mine.clone());
                let body = serde_json::json!({ "from": me, "vis": mine }).to_string();
                let calls = u.friends.iter().map(|f| user_call(&self.env, f, "/user/hello", "", Some(body.clone())));
                let answers = futures::future::join_all(calls).await;
                let mut roster = Vec::new();
                for (f, res) in u.friends.iter().zip(answers) {
                    let vis: Vis = match res {
                        Some(mut r) => r.json().await.unwrap_or_default(),
                        None => Vis::default(),
                    };
                    roster.push(serde_json::json!({ "uid": f, "online": vis.online, "squad": vis.squad }));
                }
                let _ = (old_friends, was);
                let _ = pair.server.send_with_str(&serde_json::json!({ "t": "hello", "uid": me, "friends": roster, "invisible": u.invisible }).to_string());
                Response::from_websocket(pair.client)
            }
            // A friend tells me its state.
            "/user/peer" => {
                let b: serde_json::Value = req.json().await?;
                let from = b["from"].as_str().unwrap_or_default();
                if u.friends.iter().any(|f| f == from) {
                    let vis: Vis = serde_json::from_value(b["vis"].clone()).unwrap_or_default();
                    self.send_all(&serde_json::json!({ "t": "presence", "uid": from, "online": vis.online, "squad": vis.squad }));
                }
                Response::ok("ok")
            }
            // A friend came online: forward its state to my sockets and answer with mine.
            "/user/hello" => {
                let b: serde_json::Value = req.json().await?;
                let from = b["from"].as_str().unwrap_or_default();
                if !u.friends.iter().any(|f| f == from) {
                    return Response::from_json(&Vis::default());
                }
                let vis: Vis = serde_json::from_value(b["vis"].clone()).unwrap_or_default();
                self.send_all(&serde_json::json!({ "t": "presence", "uid": from, "online": vis.online, "squad": vis.squad }));
                Response::from_json(&self.visible(&u, socks))
            }
            "/user/room" => {
                u.room = Some(q("id")).filter(|s| !s.is_empty()).map(|id| Room { id, name: q("name") });
                self.save(u.clone()).await?;
                self.push(&me, &u, socks).await;
                Response::ok("ok")
            }
            "/user/invisible" => {
                u.invisible = q("on") == "1";
                self.save(u.clone()).await?;
                self.push(&me, &u, socks).await;
                self.send_all(&serde_json::json!({ "t": "invisible", "on": u.invisible }));
                Response::ok("ok")
            }
            "/user/friends" => {
                let list: Vec<String> = req.json().await?;
                let removed: Vec<String> = u.friends.iter().filter(|f| !list.contains(f)).cloned().collect();
                let with = q("with");
                u.friends = list;
                self.save(u.clone()).await?;
                for r in &removed {
                    self.send_all(&serde_json::json!({ "t": "presence", "uid": r, "online": false, "squad": null }));
                }
                if !with.is_empty() && socks > 0 && u.friends.contains(&with) {
                    let mine = self.visible(&u, socks);
                    let body = serde_json::json!({ "from": me, "vis": mine }).to_string();
                    let vis: Vis = match user_call(&self.env, &with, "/user/hello", "", Some(body)).await {
                        Some(mut r) => r.json().await.unwrap_or_default(),
                        None => Vis::default(),
                    };
                    self.send_all(&serde_json::json!({ "t": "presence", "uid": with, "online": vis.online, "squad": vis.squad }));
                }
                Response::ok("ok")
            }
            "/user/notify" => {
                let b: serde_json::Value = req.json().await?;
                self.send_all(&b);
                Response::ok("ok")
            }
            "/user/close" => {
                let d = q("d");
                for w in self.live_sockets(None) {
                    let dev = w.deserialize_attachment::<Sock>().ok().flatten().map(|s| s.device).unwrap_or_default();
                    if d == "*" || dev == d {
                        let _ = w.send_with_str(r#"{"t":"signed_out"}"#);
                        let _ = w.close(Some(4401), Some("signed out"));
                    }
                }
                Response::ok("ok")
            }
            _ => Response::error("not found", 404),
        }
    }
}
