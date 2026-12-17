//! One Durable Object class for the small live jobs of accounts. The Worker picks the role by the object's name:
//!
//! - `limit-<n>`: token buckets for rate limits, in memory only (a restart refills them, which is harmless).
//! - `login-<id>`: the PC's notification socket for one QR sign-in. Nothing is stored.
//! - `user-<id>`: a user's account socket and presence (see `presence` below).
//! - `pw-<username>`: the password work of one username (see `pw_fetch`): hashing, checking, and its failure counter.

use std::cell::{Cell, RefCell};
use std::collections::HashMap;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use worker::*;

use crate::core::Bucket;
use crate::password::{self, Fails};
use crate::util::{new_id, now_ms, random_bytes};
use crate::{args, db};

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
/// Close the account sockets of every device except `keep` (a password change signs the others out).
pub async fn close_other_devices(env: &Env, user: &str, keep: &str) {
    user_call(env, user, "/user/close", &format!("&d=*&x={}", crate::api::urlencode(keep)), None).await;
}
/// Store (or with `None` forget) the hash of the user's Game State token. `exp`: when it stops working.
pub async fn gsi_set(env: &Env, user: &str, tok: Option<(&str, &str, Option<u64>)>) -> Result<()> {
    let body = tok.map(|(t, h, exp)| serde_json::json!({ "hash": h, "exp": exp, "token": t }).to_string());
    let res = call(env, &user_name(user), "https://hub.internal/user/gsi/set", Method::Post, Some(body.unwrap_or_else(|| "null".into()))).await?;
    if res.status_code() == 200 { Ok(()) } else { Err(Error::RustError("gsi".into())) }
}
/// The user's current Game State token, if it is still good.
pub async fn gsi_get(env: &Env, user: &str) -> Option<String> {
    let mut res = call(env, &user_name(user), "https://hub.internal/user/gsi/get", Method::Get, None).await.ok()?;
    let t = res.text().await.ok()?;
    (!t.is_empty()).then_some(t)
}
/// Hand the game's raw payload to the user's object (fire and forget).
pub async fn gsi_post(env: &Env, user: &str, body: Vec<u8>) {
    let Ok(text) = String::from_utf8(body) else { return };
    let _ = call(env, &user_name(user), "https://hub.internal/user/gsi", Method::Post, Some(text)).await;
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
    env: Env,
    buckets: RefCell<HashMap<String, Bucket>>,
    /// `pw-<username>` objects: one password request at a time, so a burst of parallel guesses cannot all pass the
    /// failure check before the first failure is counted.
    pw_busy: Cell<bool>,
    /// Presence cache (the truth is in this object's storage). Lost on hibernation, reloaded on demand.
    user: RefCell<Option<UserState>>,
    last_pushed: RefCell<Option<Vis>>,
    gsi: RefCell<GsiState>,
    /// Device-to-device relay limits, per sending device (in memory only).
    dev_buckets: RefCell<HashMap<String, Bucket>>,
}

/// The Game State token of an account: its hash, and when it stops working (club PCs).
#[derive(Serialize, Deserialize, Clone, PartialEq)]
struct GsiTok {
    hash: String,
    exp: Option<u64>,
    /// The token itself, so Connect again hands out the same one (the game only rereads its file on a restart).
    #[serde(default)]
    token: Option<String>,
}

/// In memory only (a hibernation forgets the previous payload, which at worst skips one event).
#[derive(Default)]
struct GsiState {
    /// `None`: not read yet. `Some(None)`: no token.
    tok: Option<Option<GsiTok>>,
    prev: Option<crate::core::gsi::Snap>,
    gate: crate::core::gsi::LiveGate,
    pos_gate: crate::core::gsi::PosGate,
    cd_gate: crate::core::gsi::CdGate,
    bucket: Bucket,
    /// When the PC last heard anything from us (ms): a `hello` keeps "Connected" true in the menus.
    sent_at: u64,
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
    /// `"pc"` or `"phone"` (empty on sockets opened before this field existed).
    #[serde(default)]
    kind: String,
}

impl DurableObject for Hub {
    fn new(state: State, env: Env) -> Self {
        if let Ok(pair) = WebSocketRequestResponsePair::new(r#"{"t":"ping"}"#, r#"{"t":"pong"}"#) {
            state.set_websocket_auto_response(&pair);
        }
        Hub { state, env, buckets: RefCell::new(HashMap::new()), pw_busy: Cell::new(false), user: RefCell::new(None), last_pushed: RefCell::new(None), gsi: RefCell::new(GsiState::default()), dev_buckets: RefCell::new(HashMap::new()) }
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
            "/user/gsi" => self.gsi_in(req).await,
            "/user/gsi/set" => self.gsi_set(req).await,
            "/user/gsi/get" => {
                let t = self.state.storage().get::<GsiTok>("gsi").await.ok().flatten();
                let good = t.filter(|t| t.exp.is_none_or(|e| now_ms() < e)).and_then(|t| t.token);
                Response::ok(good.unwrap_or_default())
            }
            p if p.starts_with("/user/") => self.user_fetch(req, p, &url).await,
            p if p.starts_with("/pw/") => self.pw_fetch(req, p).await,
            _ => Response::error("not found", 404),
        }
    }

    /// A `pw-<username>` object whose failure counter has drained has nothing left to remember.
    async fn alarm(&self) -> Result<Response> {
        let fails = self.state.storage().get::<Fails>("fails").await.ok().flatten().unwrap_or_default();
        let left = fails.drained_in_ms(now_ms() as f64);
        if left > 1000.0 {
            self.state.storage().set_alarm(Duration::from_millis(left as u64 + 1000)).await?;
        } else {
            self.state.storage().delete_all().await?;
        }
        Response::ok("ok")
    }

    async fn websocket_message(&self, ws: WebSocket, message: WebSocketIncomingMessage) -> Result<()> {
        if let WebSocketIncomingMessage::String(text) = message {
            self.relay(&ws, &text);
        }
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
    /// `{t:"dev", to?, ...}` from one account socket goes to the user's other sockets. Nothing is stored.
    fn relay(&self, from: &WebSocket, text: &str) {
        if !text.contains("\"dev\"") {
            return;
        }
        let Some(me) = from.deserialize_attachment::<Sock>().ok().flatten() else { return };
        let allowed = {
            let mut m = self.dev_buckets.borrow_mut();
            if m.len() > 64 {
                m.clear();
            }
            m.entry(me.device.clone()).or_default().take(now_ms() as f64, DEV_BURST, DEV_EVERY_MS)
        };
        if !allowed {
            return;
        }
        let Some((to, out)) = dev_plan(text, &me.device, &me.kind) else { return };
        for w in self.live_sockets(Some(from)) {
            let Some(s) = w.deserialize_attachment::<Sock>().ok().flatten() else { continue };
            if s.device != me.device && dev_wants(&to, &s.device, &s.kind) {
                let _ = w.send_with_str(&out);
            }
        }
    }

    /// `POST /user/gsi/set`: a body `{hash, exp}` replaces the token, `null` forgets it.
    async fn gsi_set(&self, mut req: Request) -> Result<Response> {
        let tok: Option<GsiTok> = req.json().await?;
        match &tok {
            Some(t) => self.state.storage().put("gsi", t).await?,
            None => {
                self.state.storage().delete("gsi").await?;
            }
        }
        let mut g = self.gsi.borrow_mut();
        g.tok = Some(tok);
        g.prev = None;
        g.gate = Default::default();
        Response::ok("ok")
    }

    /// `POST /user/gsi`: one payload from the game. Always 200; bad tokens and floods are dropped silently.
    async fn gsi_in(&self, mut req: Request) -> Result<Response> {
        use crate::core::gsi;
        let body: serde_json::Value = match req.json().await {
            Ok(b) => b,
            Err(_) => return Response::ok("ok"),
        };
        let cached = self.gsi.borrow().tok.clone();
        let tok = match cached {
            Some(t) => t,
            None => {
                let t = self.state.storage().get::<GsiTok>("gsi").await.ok().flatten();
                self.gsi.borrow_mut().tok = Some(t.clone());
                t
            }
        };
        let now = now_ms();
        let Some(tok) = tok else {
            console_log!("gsi: this account has no key");
            return Response::ok("ok");
        };
        let given = body["auth"]["token"].as_str().unwrap_or_default();
        if !crate::util::ct_eq(&crate::util::sha256_hex(given), &tok.hash) {
            console_log!("gsi: key does not match the current one");
            return Response::ok("ok");
        }
        if tok.exp.is_some_and(|e| now >= e) {
            let _ = self.state.storage().delete("gsi").await;
            self.gsi.borrow_mut().tok = Some(None);
            return Response::ok("ok");
        }
        let out = {
            let mut g = self.gsi.borrow_mut();
            // About 30 per second per user; the rest is dropped.
            if !g.bucket.take(now as f64, 30.0, 1000.0 / 30.0) {
                return Response::ok("ok");
            }
            let mut out = match gsi::parse(&body) {
                Some(cur) => {
                    let mut out = gsi::events(g.prev.as_ref(), &cur, now);
                    if g.gate.pass(&cur.live(), now) {
                        out.insert(0, gsi::live_event(&cur.live(), now));
                    }
                    if let Some(cd) = g.cd_gate.event(&cur, now) {
                        out.push(cd);
                    }
                    if let Some(pos) = cur.pos_event(now) {
                        if g.pos_gate.pass(now) {
                            out.push(pos);
                        }
                    }
                    g.prev = Some(cur);
                    out
                }
                // In the menus there is no player: nothing to report but that the game is there.
                None => Vec::new(),
            };
            if out.is_empty() && now.saturating_sub(g.sent_at) >= 5_000 {
                out.push(serde_json::json!({ "ev": "hello", "at": now }));
            }
            if !out.is_empty() {
                g.sent_at = now;
            }
            out
        };
        for mut ev in out {
            ev["t"] = "game".into();
            self.send_all(&ev);
        }
        Response::ok("ok")
    }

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
                let kind = req.headers().get("x-callout-kind")?.unwrap_or_default();
                let friends: Vec<String> = req.headers().get("x-callout-friends")?.unwrap_or_default().split(',').filter(|s| !s.is_empty()).map(String::from).collect();
                let invisible = req.headers().get("x-callout-invisible")?.as_deref() == Some("1");
                let (old_friends, was) = (u.friends.clone(), self.visible(&u, socks));
                u.friends = friends;
                u.invisible = invisible;
                self.save(u.clone()).await?;
                self.state.storage().put("me", &me).await?;
                let pair = WebSocketPair::new()?;
                self.state.accept_web_socket(&pair.server);
                pair.server.serialize_attachment(Sock { device, kind })?;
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
                let _ = pair.server.send_with_str(serde_json::json!({ "t": "hello", "uid": me, "friends": roster, "invisible": u.invisible }).to_string());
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
                    if (d == "*" && dev != q("x")) || dev == d {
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

// ---- passwords ---------------------------------------------------------------------------------------------------

/// What the Worker sends to a `pw-<username>` object (always a POST body, never the URL: it holds passwords).
#[derive(Deserialize, Default)]
struct PwReq {
    /// The lower-case username this object is named after.
    u: String,
    #[serde(default)]
    password: String,
    /// `change`: the current password, when the caller has one to give.
    #[serde(default)]
    current: Option<String>,
    #[serde(default)]
    name: String,
    #[serde(default)]
    user_id: String,
    /// `change`: a club session must prove it knows the current password.
    #[serde(default)]
    need_current: bool,
    /// `change`: the account has no password yet and takes this username with it.
    #[serde(default)]
    create: bool,
}

fn pw_reply(status: u16, v: serde_json::Value) -> Result<Response> {
    Ok(Response::from_json(&v)?.with_status(status))
}
fn pw_err(status: u16, code: &str) -> Result<Response> {
    pw_reply(status, serde_json::json!({ "error": code }))
}

struct Busy<'a>(&'a Cell<bool>);
impl Drop for Busy<'_> {
    fn drop(&mut self) {
        self.0.set(false);
    }
}

impl Hub {
    async fn pw_fails(&self) -> Fails {
        self.state.storage().get::<Fails>("fails").await.ok().flatten().unwrap_or_default()
    }

    /// Count one wrong password. Read and written back in one step (no await in between that lets another
    /// request in), and an alarm drops the stored count once it has drained, so names nobody owns leave nothing behind.
    async fn pw_record_failure(&self) -> Result<()> {
        let now = now_ms() as f64;
        let mut f = self.pw_fails().await;
        f.fail(now);
        self.state.storage().put("fails", &f).await?;
        self.state.storage().set_alarm(Duration::from_millis(f.drained_in_ms(now) as u64 + 60_000)).await?;
        Ok(())
    }

    async fn pw_fetch(&self, mut req: Request, path: &str) -> Result<Response> {
        if self.pw_busy.replace(true) {
            return pw_err(429, "slow_down");
        }
        let _busy = Busy(&self.pw_busy);
        let b: PwReq = req.json().await?;
        let Some(u) = password::valid_username(&b.u).filter(|u| *u == b.u) else { return pw_err(400, "bad_username") };
        let db = self.env.d1("DB")?;
        match path {
            "/pw/login" => self.pw_login(&db, &b).await,
            "/pw/signup" => self.pw_signup(&db, &b, &u).await,
            "/pw/change" => self.pw_change(&db, &b).await,
            _ => Response::error("not found", 404),
        }
    }

    async fn pw_login(&self, db: &D1Database, b: &PwReq) -> Result<Response> {
        if self.pw_fails().await.blocked(now_ms() as f64) {
            return pw_err(429, "slow_down");
        }
        let row: Option<serde_json::Value> = db::one(
            db,
            "SELECT i.user_id, i.data, u.name FROM identities i JOIN users u ON u.id = i.user_id WHERE i.provider = 'password' AND i.provider_id = ?",
            &args![b.u],
        )
        .await?;
        // An unknown name is checked against a dummy hash: the same work, and the same answer.
        let stored = row.as_ref().and_then(|r| r["data"].as_str());
        let matched = password::verify(&b.password, stored.unwrap_or(password::DUMMY_PHC)) && stored.is_some();
        match row.filter(|_| matched) {
            Some(r) => {
                let _ = self.state.storage().delete_all().await;
                pw_reply(200, serde_json::json!({ "uid": r["user_id"], "name": r["name"] }))
            }
            None => {
                self.pw_record_failure().await?;
                pw_err(401, "wrong_login")
            }
        }
    }

    async fn pw_signup(&self, db: &D1Database, b: &PwReq, u: &str) -> Result<Response> {
        let taken = db::one::<serde_json::Value>(db, "SELECT 1 AS x FROM identities WHERE provider = 'password' AND provider_id = ?", &args![u]).await?.is_some();
        if taken {
            return pw_err(409, "username_taken");
        }
        let Some(phc) = password::hash(&b.password, &random_bytes(16)) else { return pw_err(500, "server_error") };
        let (uid, now) = (new_id(10), now_ms());
        let name = crate::authcore::display_name(&b.name, u);
        let stored = db::batch(
            db,
            vec![
                db::stmt(db, "INSERT INTO users (id, name, created_at) VALUES (?,?,?)", &args![uid, name, now])?,
                db::stmt(db, "INSERT INTO identities (provider, provider_id, user_id, data, created_at) VALUES ('password',?,?,?,?)", &args![u, uid, phc, now])?,
            ],
        )
        .await;
        if stored.is_err() {
            // Somebody took the name between the check and the insert.
            return pw_err(409, "username_taken");
        }
        pw_reply(200, serde_json::json!({ "uid": uid, "name": name }))
    }

    async fn pw_change(&self, db: &D1Database, b: &PwReq) -> Result<Response> {
        let row: Option<serde_json::Value> = db::one(db, "SELECT user_id, data FROM identities WHERE provider = 'password' AND provider_id = ?", &args![b.u]).await?;
        if b.create {
            // An account that signed in with a provider takes a username and a password together.
            if row.is_some() {
                return pw_err(409, "username_taken");
            }
            let Some(phc) = password::hash(&b.password, &random_bytes(16)) else { return pw_err(500, "server_error") };
            let n = db::exec(
                db,
                "INSERT INTO identities (provider, provider_id, user_id, data, created_at) \
                 SELECT 'password', ?, ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM identities WHERE provider = 'password' AND user_id = ?)",
                &args![b.u, b.user_id, phc, now_ms(), b.user_id],
            )
            .await;
            return match n {
                Ok(1) => pw_reply(200, serde_json::json!({ "ok": true })),
                _ => pw_err(409, "username_taken"),
            };
        }
        let Some(row) = row.filter(|r| r["user_id"].as_str() == Some(b.user_id.as_str())) else { return pw_err(404, "not_found") };
        if b.need_current || b.current.is_some() {
            if self.pw_fails().await.blocked(now_ms() as f64) {
                return pw_err(429, "slow_down");
            }
            let Some(current) = b.current.as_deref() else { return pw_err(400, "current_required") };
            if !password::verify(current, row["data"].as_str().unwrap_or(password::DUMMY_PHC)) {
                self.pw_record_failure().await?;
                return pw_err(401, "wrong_login");
            }
            let _ = self.state.storage().delete_all().await;
        }
        let Some(phc) = password::hash(&b.password, &random_bytes(16)) else { return pw_err(500, "server_error") };
        db::exec(db, "UPDATE identities SET data = ? WHERE provider = 'password' AND provider_id = ? AND user_id = ?", &args![phc, b.u, b.user_id]).await?;
        pw_reply(200, serde_json::json!({ "ok": true }))
    }
}

// ---- device-to-device relay ---------------------------------------------------------------------------------------

/// At most 2 messages a second per sending device, 2 KiB each.
const DEV_BURST: f64 = 2.0;
const DEV_EVERY_MS: f64 = 500.0;
const DEV_MAX_BYTES: usize = 2048;

/// Who a relayed message is for.
#[derive(Debug, PartialEq)]
enum DevTo {
    All,
    Kind(String),
    Device(String),
}

fn dev_wants(to: &DevTo, device: &str, kind: &str) -> bool {
    match to {
        DevTo::All => true,
        DevTo::Kind(k) => k == kind,
        DevTo::Device(d) => d == device,
    }
}

/// Validate a `dev` message and build what the receivers get: the same object without `to`, plus `fromDevice` and
/// `fromKind` (set by the server, never taken from the sender).
fn dev_plan(text: &str, device: &str, kind: &str) -> Option<(DevTo, String)> {
    if text.len() > DEV_MAX_BYTES {
        return None;
    }
    let mut v: serde_json::Value = serde_json::from_str(text).ok()?;
    let o = v.as_object_mut()?;
    if o.get("t")?.as_str()? != "dev" {
        return None;
    }
    let to = match o.remove("to") {
        None | Some(serde_json::Value::Null) => DevTo::All,
        Some(serde_json::Value::String(s)) if s == "pc" || s == "phone" => DevTo::Kind(s),
        Some(serde_json::Value::String(s)) if !s.is_empty() => DevTo::Device(s),
        _ => return None,
    };
    o.insert("fromDevice".into(), device.into());
    o.insert("fromKind".into(), kind.into());
    Some((to, v.to_string()))
}

#[cfg(test)]
mod dev_tests {
    use super::*;

    #[test]
    fn plan_sets_sender_and_strips_to() {
        let (to, out) = dev_plan(r#"{"t":"dev","to":"pc","ask":"deck","fromDevice":"evil"}"#, "d1", "phone").unwrap();
        assert_eq!(to, DevTo::Kind("pc".into()));
        let v: serde_json::Value = serde_json::from_str(&out).unwrap();
        assert_eq!(v["fromDevice"], "d1");
        assert_eq!(v["fromKind"], "phone");
        assert_eq!(v["ask"], "deck");
        assert!(v.get("to").is_none());
    }

    #[test]
    fn plan_targets() {
        assert_eq!(dev_plan(r#"{"t":"dev"}"#, "a", "pc").unwrap().0, DevTo::All);
        assert_eq!(dev_plan(r#"{"t":"dev","to":"xyz"}"#, "a", "pc").unwrap().0, DevTo::Device("xyz".into()));
        assert!(dev_plan(r#"{"t":"dev","to":5}"#, "a", "pc").is_none());
        assert!(dev_plan(r#"{"t":"ping"}"#, "a", "pc").is_none());
        assert!(dev_plan("nope", "a", "pc").is_none());
        let big = format!(r#"{{"t":"dev","x":"{}"}}"#, "a".repeat(2100));
        assert!(dev_plan(&big, "a", "pc").is_none());
    }

    #[test]
    fn wants() {
        assert!(dev_wants(&DevTo::All, "a", "pc"));
        assert!(dev_wants(&DevTo::Kind("pc".into()), "a", "pc"));
        assert!(!dev_wants(&DevTo::Kind("pc".into()), "a", "phone"));
        assert!(dev_wants(&DevTo::Device("a".into()), "a", "pc"));
        assert!(!dev_wants(&DevTo::Device("b".into()), "a", "pc"));
    }
}
