//! One Durable Object per space, using the WebSocket Hibernation API.
//!
//! Members live in the WebSocket attachments, so the object can be evicted
//! from memory while sockets stay connected. The password and channel list are
//! kept in storage while the space has members.

use std::cell::RefCell;
use std::collections::HashMap;

use worker::*;

use crate::core::deck;
use crate::core::tac;
use crate::core::{self, error_msg, Bucket, Chat, Code, In, Member, Meta, Out, Space as Model, Target};
use crate::ice::{ice_servers_for, TurnCache};

/// Stored with each hibernatable socket. `member` is set once it has joined.
#[derive(serde::Serialize, serde::Deserialize, Clone, Default)]
struct Attachment {
    /// The space the URL routed this socket to.
    route: String,
    member: Option<Member>,
    /// Set instead of `member` on a phone deck socket.
    #[serde(default)]
    phone: Option<Phone>,
    /// The verified account the Worker attached to this socket (never from the client).
    #[serde(default)]
    uid: Option<String>,
}

/// A paired phone: not a room member. `owner` is the PC's member id.
#[derive(serde::Serialize, serde::Deserialize, Clone, Default)]
struct Phone {
    id: String,
    owner: String,
    /// The token this phone paired with; it dies when the PC revokes it.
    #[serde(default)]
    token: String,
    #[serde(default)]
    bucket: Bucket,
}

#[durable_object]
pub struct Space {
    state: State,
    env: Env,
    meta: RefCell<Option<Meta>>,
    chat: RefCell<Option<Chat>>,
    /// Rate limit for `deck_levels` per PC. Lost on hibernation, which only resets the budget.
    levels: RefCell<HashMap<String, Bucket>>,
    /// Rate limit for `game` per member. Lost on hibernation, which only resets the budget.
    game: RefCell<HashMap<String, Bucket>>,
    /// The tactics boards read from storage so far (one storage key per board, `tac:<board>`).
    tac: RefCell<tac::Board>,
    /// Rate limits for `tac` per sender (member or phone id): (live, edits).
    tac_rate: RefCell<HashMap<String, (Bucket, Bucket)>>,
    /// Every pairing attempt in this space is charged here. Kept in storage (`pair_guard`) so an evicted object
    /// does not hand out a fresh budget to someone guessing codes; `None` until read.
    pair_guard: RefCell<Option<Bucket>>,
    /// Cloudflare TURN credentials minted for this space (a few minutes).
    turn: TurnCache,
}

/// Random bytes from the platform CSPRNG.
fn random_bytes<const N: usize>() -> [u8; N] {
    let crypto = js_sys::Reflect::get(&js_sys::global(), &"crypto".into()).expect("crypto");
    let arr = js_sys::Uint8Array::new_with_length(N as u32);
    let f: js_sys::Function = js_sys::Reflect::get(&crypto, &"getRandomValues".into()).expect("getRandomValues").into();
    f.call1(&crypto, &arr).expect("getRandomValues call");
    let mut b = [0u8; N];
    arr.copy_to(&mut b);
    b
}

/// 128 bits as a base64url token.
fn new_deck_token() -> String {
    deck::token_from_bytes(&random_bytes::<16>())
}

fn new_deck_code() -> String {
    loop {
        if let Some(code) = deck::code_from_bytes(&random_bytes::<24>()) {
            return code;
        }
    }
}

fn squad_msg(sq: &crate::api::squads::Squad, role: crate::perm::Role) -> String {
    serde_json::json!({ "t": "squad", "id": sq.id, "name": sq.name, "color": sq.color, "glyph": sq.glyph, "role": role.as_str(), "locked": sq.locked != 0 }).to_string()
}

fn now_ms() -> u64 {
    js_sys::Date::now() as u64
}

fn random_id() -> String {
    const ALPHABET: &[u8] = b"abcdefghijkmnpqrstuvwxyz23456789";
    (0..10)
        .map(|_| ALPHABET[(js_sys::Math::random() * ALPHABET.len() as f64) as usize % ALPHABET.len()] as char)
        .collect()
}

impl DurableObject for Space {
    fn new(state: State, env: Env) -> Self {
        // Answered by the runtime without waking the object, so idle rooms stay asleep.
        if let Ok(pair) = WebSocketRequestResponsePair::new(r#"{"t":"ping"}"#, r#"{"t":"pong"}"#) {
            state.set_websocket_auto_response(&pair);
        }
        Space { state, env, meta: RefCell::new(None), chat: RefCell::new(None), levels: RefCell::new(HashMap::new()), game: RefCell::new(HashMap::new()), tac: RefCell::new(tac::Board::default()), tac_rate: RefCell::new(HashMap::new()), pair_guard: RefCell::new(None), turn: RefCell::new(None) }
    }

    async fn fetch(&self, req: Request) -> Result<Response> {
        if req.url()?.path() == "/peek" {
            return self.peek().await;
        }
        if req.url()?.path() == "/squad/changed" {
            let squad = req.url()?.query_pairs().find(|(k, _)| k == "squad").map(|(_, v)| v.to_string()).unwrap_or_default();
            self.squad_changed(&squad).await?;
            return Response::ok("ok");
        }
        if req.headers().get("Upgrade")?.as_deref() != Some("websocket") {
            return Response::error("expected a websocket", 426);
        }
        let uid = req.headers().get("x-callout-uid")?.filter(|u| !u.is_empty());
        let url = req.url()?;
        let query = |key: &str| url.query_pairs().find(|(k, _)| k == key).map(|(_, v)| v.to_string());
        let route = query("space").unwrap_or_default();
        let pair_code = query("pair").filter(|t| !t.is_empty());
        let deck_token = query("deck").filter(|t| !t.is_empty());
        let pair = WebSocketPair::new()?;
        self.state.accept_web_socket(&pair.server);
        if pair_code.is_some() || deck_token.is_some() {
            if pair_code.is_some() && self.pair_guard.borrow().is_none() {
                let stored = self.state.storage().get::<Bucket>("pair_guard").await.ok().flatten().unwrap_or_default();
                // A pairing that ran while this read was in flight already filled the cache: keep that.
                self.pair_guard.borrow_mut().get_or_insert(stored);
            }
            // No await between reading the sockets' attachments and writing them (see `websocket_message`).
            self.pair_phone(&pair.server, route, pair_code.as_deref(), deck_token.as_deref())?;
            if pair_code.is_some() {
                // One write per attempt, and only attempts cost one: right or wrong, it is the throttle.
                let guard = self.pair_guard.borrow().clone().unwrap_or_default();
                self.state.storage().put("pair_guard", &guard).await?;
            }
        } else {
            pair.server.serialize_attachment(Attachment { route, uid, ..Default::default() })?;
        }
        Response::from_websocket(pair.client)
    }

    async fn websocket_message(&self, ws: WebSocket, message: WebSocketIncomingMessage) -> Result<()> {
        let bytes = match message {
            WebSocketIncomingMessage::String(s) => s.into_bytes(),
            WebSocketIncomingMessage::Binary(b) => b,
        };
        if bytes.len() > core::MAX_FRAME_BYTES {
            let _ = ws.close(Some(1009), Some("message too big"));
            return Ok(());
        }
        let Ok(msg) = serde_json::from_slice::<In>(&bytes) else { return Ok(()) };
        let me = ws.deserialize_attachment::<Attachment>().ok().flatten().unwrap_or_default();
        let my_id = me.member.as_ref().map(|m| m.id().to_string());
        if msg.t.as_deref() == Some("tac") {
            return self.tac_message(&me, &bytes).await;
        }
        if me.phone.is_some() {
            return self.phone_message(&ws, me, &msg);
        }
        if msg.t.as_deref().is_some_and(|t| t.starts_with("deck_")) {
            return self.deck_member_message(&ws, &me, my_id.as_deref(), &msg, &bytes);
        }

        if msg.t.as_deref() == Some("game") {
            self.game_message(my_id.as_deref(), &bytes);
            return Ok(());
        }

        if matches!(msg.t.as_deref(), Some("clip_req" | "clip_part")) {
            self.clip_message(my_id.as_deref(), msg.t.as_deref() == Some("clip_req"), &bytes);
            return Ok(());
        }

        if my_id.is_some() && matches!(msg.t.as_deref(), Some("kick" | "lock")) {
            return self.host_action(&ws, &me, &msg).await;
        }
        // Everything that awaits comes first. The attachments are read-modify-write state, and Cloudflare lets
        // another message run while this one awaits storage, D1 or TURN: a copy read before an await and
        // written after it would silently undo what that message changed (a chat bucket, a deck token).
        // So the attachment is read again below, and nothing awaits until the new one is written.
        let join_info = if my_id.is_none() && msg.t.as_deref() == Some("join") { Some(self.join_identity(&me).await) } else { None };
        let ice = if matches!(join_info, Some(Ok(_))) { Some(ice_servers_for(&self.env, &self.turn, now_ms()).await) } else { None };
        let permanent = me.route.starts_with("sq-");
        let (meta, chat) = if self.load_members().1.is_empty() && !permanent { (None, Chat::default()) } else { self.load_state().await };

        // ---- no await from here until the attachments are written.
        let me = ws.deserialize_attachment::<Attachment>().ok().flatten().unwrap_or_default();
        let my_id = me.member.as_ref().map(|m| m.id().to_string());
        let (sockets, members) = self.load_members();
        let mut model = Model::new(meta, chat, members);
        model.permanent = permanent;

        let result = match (msg.t.as_deref().unwrap_or(""), &my_id) {
            ("ping", _) => {
                let _ = ws.send_with_str(r#"{"t":"pong"}"#);
                return Ok(());
            }
            ("join", Some(_)) => Err(core::Code::AlreadyJoined),
            ("join", None) => {
                let route = me.route.clone();
                // The socket was routed to this space by the URL; the join must agree.
                if core::join_space_name(&msg).as_deref() != Some(route.trim().to_lowercase().as_str()) {
                    Err(core::Code::BadRequest)
                } else if let Some(Err(code)) = &join_info {
                    Err(*code)
                } else {
                    model.join_account = join_info.as_ref().and_then(|j| j.as_ref().ok()).and_then(|j| j.acct.clone());
                    let mut id = random_id();
                    while model.members.iter().any(|m| m.id() == id) {
                        id = random_id();
                    }
                    let ice = ice.unwrap_or_else(|| serde_json::json!([]));
                    model.join(&id, &msg, &ice, now_ms()).inspect(|_| {
                        let joined = model.members.iter().find(|m| m.id() == id).cloned();
                        if let Some(m) = joined {
                            let _ = ws.serialize_attachment(Attachment { route: route.clone(), member: Some(m), phone: None, uid: me.uid.clone() });
                        }
                    })
                }
            }
            (_, Some(id)) => model.handle(id, &msg, now_ms()),
            _ => model.handle("", &msg, now_ms()),
        };

        match result {
            Ok(outs) => {
                // Keep the actor's attachment in sync (state, channel, order).
                if let Some(id) = &my_id {
                    if let Some(m) = model.members.iter().find(|m| m.id() == id) {
                        let _ = ws.serialize_attachment(Attachment { route: me.route.clone(), member: Some(m.clone()), phone: None, uid: me.uid.clone() });
                    }
                }
                // Caches first, so a message that runs while the writes below are in flight sees the new state.
                if let (true, Some(meta)) = (model.meta_dirty, &model.meta) {
                    *self.meta.borrow_mut() = Some(meta.clone());
                }
                if model.chat_dirty {
                    *self.chat.borrow_mut() = Some(model.chat.clone());
                }
                self.deliver(&model, &sockets, &ws, outs);
                if model.meta_dirty {
                    if let Some(meta) = &model.meta {
                        self.state.storage().put("meta", meta).await?;
                    }
                }
                if model.chat_dirty {
                    self.state.storage().put("chat", &model.chat).await?;
                }
                if let Some(Ok(info)) = &join_info {
                    self.after_join(&ws, info).await;
                }
            }
            Err(code) => {
                let _ = ws.send_with_str(core::error_for(code, &msg));
            }
        }
        Ok(())
    }

    async fn websocket_close(&self, ws: WebSocket, _code: usize, _reason: String, _was_clean: bool) -> Result<()> {
        let _ = ws.close(Some(1000), Some("bye"));
        self.on_gone(&ws).await
    }

    async fn websocket_error(&self, ws: WebSocket, _error: Error) -> Result<()> {
        self.on_gone(&ws).await
    }
}

/// What a join learned about the connection's account.
struct JoinInfo {
    acct: Option<core::Acct>,
    squad: Option<(crate::api::squads::Squad, crate::perm::Role)>,
}

impl Space {
    /// Who is here, for `GET /api/peek`. Answered from the open sockets; storage is read only when somebody is in
    /// (to learn whether the room has a password), and nothing is ever written.
    async fn peek(&self) -> Result<Response> {
        let (_, mut members) = self.load_members();
        if members.is_empty() {
            return Response::from_json(&serde_json::json!({ "n": 0, "people": [], "locked": false }));
        }
        let squad = self
            .state
            .get_websockets()
            .iter()
            .filter_map(|ws| ws.deserialize_attachment::<Attachment>().ok().flatten())
            .any(|a| a.member.is_some() && a.route.starts_with("sq-"));
        let locked = !squad && self.load_meta().await.is_some_and(|m| !m.password.is_empty());
        let n = members.len();
        if locked {
            // A room with a password tells strangers only that it is in use.
            return Response::from_json(&serde_json::json!({ "n": n, "locked": true }));
        }
        members.sort_by_key(|m| m.seq);
        let people: Vec<_> = members
            .iter()
            .take(8)
            .map(|m| match &m.peer.glyph {
                Some(g) => serde_json::json!({ "name": m.peer.name, "color": m.peer.color, "glyph": g }),
                None => serde_json::json!({ "name": m.peer.name, "color": m.peer.color }),
            })
            .collect();
        Response::from_json(&serde_json::json!({ "n": n, "people": people, "locked": false }))
    }

    fn db(&self) -> Result<D1Database> {
        self.env.d1("DB")
    }

    /// Decide who may enter and under what identity. `sq-*` rooms are squad rooms: only signed-in members.
    async fn join_identity(&self, me: &Attachment) -> std::result::Result<JoinInfo, Code> {
        use crate::perm::Role;
        let squad_id = me.route.strip_prefix("sq-");
        match (squad_id, &me.uid) {
            (Some(_), None) => Err(Code::NotMember),
            (Some(id), Some(uid)) => {
                let db = self.db().map_err(|_| Code::NotMember)?;
                match crate::api::squads::membership(&db, id, uid).await {
                    Ok(Some((sq, role))) => Ok(JoinInfo { acct: Some(core::Acct { uid: uid.clone(), host: role == Role::Host }), squad: Some((sq, role)) }),
                    _ => Err(Code::NotMember),
                }
            }
            (None, Some(uid)) => Ok(JoinInfo { acct: Some(core::Acct { uid: uid.clone(), host: false }), squad: None }),
            (None, None) => Ok(JoinInfo { acct: None, squad: None }),
        }
    }

    /// After a successful join: tell the joiner about the squad and tell friends where they are.
    async fn after_join(&self, ws: &WebSocket, info: &JoinInfo) {
        let (Some(acct), Some((sq, role))) = (&info.acct, &info.squad) else { return };
        let _ = ws.send_with_str(squad_msg(sq, *role));
        crate::hub::room_event(&self.env, &acct.uid, Some((&sq.id, &sq.name))).await;
    }

    /// The host's `kick` and `lock`. The role is checked here against the database, not trusted from the socket
    /// or from the message.
    async fn host_action(&self, ws: &WebSocket, me: &Attachment, msg: &In) -> Result<()> {
        use crate::perm::{self, Role};
        let deny = |code: Code| {
            let _ = ws.send_with_str(error_msg(code));
        };
        let (Some(squad_id), Some(uid)) = (me.route.strip_prefix("sq-"), me.uid.clone()) else {
            deny(Code::Forbidden);
            return Ok(());
        };
        let db = self.db()?;
        let Ok(Some((_, role))) = crate::api::squads::membership(&db, squad_id, &uid).await else {
            deny(Code::NotMember);
            return Ok(());
        };
        match msg.t.as_deref() {
            Some("lock") => {
                if perm::can_lock(role).is_err() {
                    deny(Code::Forbidden);
                    return Ok(());
                }
                let locked = msg.locked.unwrap_or(true);
                crate::db::exec(&db, "UPDATE squads SET locked = ? WHERE id = ?", &crate::args![locked, squad_id]).await?;
                self.squad_changed(squad_id).await?;
            }
            Some("kick") => {
                let (_, members) = self.load_members();
                let target = members.iter().find(|m| Some(m.id()) == msg.to.as_deref()).and_then(|m| m.acct.as_ref()).map(|a| a.uid.clone());
                let Some(target) = target else {
                    deny(Code::Forbidden);
                    return Ok(());
                };
                let target_role = crate::api::squads::membership(&db, squad_id, &target).await?.map(|(_, r)| r);
                if perm::can_kick(role, &uid, target_role, &target).is_err() {
                    deny(if role == Role::Host { Code::BadRequest } else { Code::Forbidden });
                    return Ok(());
                }
                crate::api::squads::remove_member_db(&db, squad_id, &target).await?;
                self.squad_changed(squad_id).await?;
            }
            _ => {}
        }
        Ok(())
    }

    /// Membership, roles, name or the lock changed (API or host action): re-read the database, send everyone who
    /// is no longer a member out, and tell the rest their role and the room state.
    async fn squad_changed(&self, squad_id: &str) -> Result<()> {
        use crate::perm::Role;
        let db = self.db()?;
        let mut roles_moved = false;
        let mut removed_ids: Vec<String> = Vec::new();
        for ws in self.state.get_websockets() {
            let Some(att) = ws.deserialize_attachment::<Attachment>().ok().flatten() else { continue };
            let Some(acct) = att.member.as_ref().and_then(|m| m.acct.clone()) else { continue };
            let found = crate::api::squads::membership(&db, squad_id, &acct.uid).await?;
            // Read again after the await: another message may have changed this socket's attachment meanwhile.
            let Some(mut att) = ws.deserialize_attachment::<Attachment>().ok().flatten() else { continue };
            let Some(mut m) = att.member.clone() else { continue };
            let Some(acct) = m.acct.clone() else { continue };
            match found {
                None => {
                    removed_ids.push(m.id().to_string());
                    let _ = ws.send_with_str(r#"{"t":"kicked"}"#);
                    let _ = ws.close(Some(4403), Some("removed"));
                }
                Some((sq, role)) => {
                    let host = role == Role::Host;
                    if host != acct.host {
                        m.acct = Some(core::Acct { uid: acct.uid.clone(), host });
                        m.peer.host = host;
                        att.member = Some(m);
                        let _ = ws.serialize_attachment(att);
                        roles_moved = true;
                    }
                    let _ = ws.send_with_str(squad_msg(&sq, role));
                }
            }
        }
        if roles_moved || !removed_ids.is_empty() {
            // A socket we closed ourselves is no longer listed when its close event arrives, so announce the
            // departure here.
            let (sockets, mut members) = self.load_members();
            let sockets: Vec<_> = sockets.into_iter().filter(|(_, id)| !removed_ids.contains(id)).collect();
            members.retain(|m| !removed_ids.contains(&m.id().to_string()));
            let meta = self.load_meta().await;
            let model = Model::new(meta, Chat::default(), members);
            let snap = serde_json::json!({ "t": "space", "channels": model.snapshot() }).to_string();
            for (s, _) in &sockets {
                let _ = s.send_with_str(&snap);
            }
        }
        Ok(())
    }

    /// Phone sockets paired to the member `owner`.
    fn phone_sockets(&self, owner: &str) -> Vec<(WebSocket, Phone)> {
        self.state
            .get_websockets()
            .into_iter()
            .filter_map(|ws| {
                let p = ws.deserialize_attachment::<Attachment>().ok().flatten()?.phone?;
                (p.owner == owner).then_some((ws, p))
            })
            .collect()
    }

    /// Say goodbye to every phone of `owner` and close them. They are not announced as left.
    fn kick_phones(&self, owner: &str, reason: &str) {
        for (ws, _) in self.phone_sockets(owner) {
            self.send_away(&ws, reason);
        }
    }

    fn send_away(&self, ws: &WebSocket, reason: &str) {
        let _ = ws.send_with_str(deck::bye_msg(reason));
        let _ = ws.serialize_attachment(Attachment::default());
        let _ = ws.close(Some(1000), Some("bye"));
    }

    /// A phone opened the socket with `?pair=<code>` (first time) or `?deck=<token>` (again).
    fn pair_phone(&self, ws: &WebSocket, route: String, code: Option<&str>, token: Option<&str>) -> Result<()> {
        let (sockets, members) = self.load_members();
        let mut model = Model::new(None, Chat::default(), members);
        let now = now_ms();
        let live: Vec<String> = self
            .state
            .get_websockets()
            .into_iter()
            .filter_map(|w| w.deserialize_attachment::<Attachment>().ok().flatten()?.phone.map(|p| p.token))
            .collect();
        let paired = match (code, token) {
            (Some(code), _) => model.deck_pair(code, &new_deck_token(), now, self.pair_guard.borrow_mut().get_or_insert_with(Bucket::default), &live).map(|(o, t)| (o, t, true)),
            (None, Some(token)) => model.deck_resume(token).map(|o| (o, token.to_string(), false)),
            (None, None) => Err(Code::DeckInvalid),
        };
        let (owner_id, token, fresh) = match paired {
            Ok(p) => p,
            Err(code) => {
                ws.serialize_attachment(Attachment { route, ..Default::default() })?;
                let _ = ws.send_with_str(error_msg(code));
                let _ = ws.close(Some(1000), Some(code.as_str()));
                return Ok(());
            }
        };
        let owner_ws = sockets.iter().find(|(_, mid)| *mid == owner_id).map(|(w, _)| w);
        if fresh {
            // The code is burned and a token added: keep that with the PC's socket.
            if let (Some(pc), Some(m)) = (owner_ws, model.members.iter().find(|m| m.id() == owner_id)) {
                let a = pc.deserialize_attachment::<Attachment>().ok().flatten().unwrap_or_default();
                pc.serialize_attachment(Attachment { route: a.route, member: Some(m.clone()), phone: None, uid: a.uid })?;
            }
        }
        // The same phone again: the newest socket wins.
        for (old, p) in self.phone_sockets(&owner_id) {
            if p.token == token {
                self.send_away(&old, "replaced");
                if let Some(pc) = owner_ws {
                    let left = self.phone_sockets(&owner_id).len();
                    let _ = pc.send_with_str(deck::left_msg(&p.id, left));
                }
            }
        }
        let id = random_id();
        ws.serialize_attachment(Attachment {
            route: route.clone(),
            member: None,
            phone: Some(Phone { id: id.clone(), owner: owner_id.clone(), token: token.clone(), bucket: Bucket::default() }),
            uid: None,
        })?;
        let _ = ws.send_with_str(deck::hello_msg(&id, &route, fresh.then_some(token.as_str())));
        if let Some(pc) = owner_ws {
            let count = self.phone_sockets(&owner_id).len();
            let _ = pc.send_with_str(deck::joined_msg(&id, count, fresh.then_some(token.as_str())));
        }
        Ok(())
    }

    /// A message from a paired phone: ping, or a command for its PC.
    fn phone_message(&self, ws: &WebSocket, me: Attachment, msg: &In) -> Result<()> {
        let Some(mut phone) = me.phone.clone() else { return Ok(()) };
        match msg.t.as_deref().unwrap_or("") {
            "ping" => {
                let _ = ws.send_with_str(r#"{"t":"pong"}"#);
            }
            "deck_cmd" => {
                let (sockets, members) = self.load_members();
                let live = Model::new(None, Chat::default(), members).token_valid(&phone.owner, &phone.token);
                let owner = sockets.iter().find(|(_, id)| *id == phone.owner).filter(|_| live);
                let Some((pc, _)) = owner else {
                    self.send_away(ws, "disconnected");
                    return Ok(());
                };
                match deck::cmd_out(&phone.id, &phone.owner, msg.action.as_deref().unwrap_or(""), msg.args.as_deref(), &mut phone.bucket, now_ms()) {
                    Ok(out) => {
                        let _ = pc.send_with_str(&out.text);
                    }
                    Err(code) => {
                        let _ = ws.send_with_str(error_msg(code));
                    }
                }
                let _ = ws.serialize_attachment(Attachment { phone: Some(phone), ..me });
            }
            _ => {}
        }
        Ok(())
    }

    /// `{t:"tac", ...}` (tactics board, see core/tac.rs) from a PC member or a paired phone. Phones talk to this
    /// object directly, so the board needs no relay through their PC: every member socket and every phone
    /// socket of the room gets the change. The board is stored per map, so late joiners and hibernation keep it.
    async fn tac_message(&self, me: &Attachment, raw: &[u8]) -> Result<()> {
        let from = match (&me.member, &me.phone) {
            (Some(m), _) => m.id().to_string(),
            (_, Some(p)) => p.id.clone(),
            _ => return Ok(()),
        };
        let Ok(v) = serde_json::from_slice::<serde_json::Value>(raw) else { return Ok(()) };
        let op = v.get("op").and_then(|o| o.as_str()).unwrap_or("");
        {
            let mut rate = self.tac_rate.borrow_mut();
            let (live, edit) = rate.entry(from.clone()).or_default();
            let ok = if op == "live" { live.take(now_ms() as f64, tac::LIVE_BURST, tac::LIVE_EVERY_MS) } else { edit.take(now_ms() as f64, tac::EDIT_BURST, tac::EDIT_EVERY_MS) };
            if !ok {
                return Ok(());
            }
        }
        if matches!(op, "plan_show" | "plan_get" | "plan_take" | "plan_hide") {
            // A phone takes a role for the person whose PC it belongs to.
            let who = me.member.as_ref().map(|m| m.id().to_string()).or(me.phone.as_ref().map(|p| p.owner.clone())).unwrap_or_default();
            return self.shown_message(me, &from, &who, &v, op).await;
        }
        let plan_op = op.starts_with("plan_");
        let Some(m) = v.get("m").and_then(|m| m.as_str()).filter(|m| if plan_op { tac::valid_key(m) } else { tac::valid_board_key(m) }).map(str::to_string) else { return Ok(()) };
        if plan_op {
            return self.plan_list(me, op, &m).await;
        }
        if op != "live" && !self.tac.borrow().boards.contains_key(&m) {
            if let Some(strokes) = self.state.storage().get::<Vec<tac::Stroke>>(&format!("tac:{m}")).await.ok().flatten() {
                // Another message may have filled it while this read was in flight: keep that.
                self.tac.borrow_mut().boards.entry(m.clone()).or_insert(strokes);
            }
        }
        // No await between changing the board and sending the change.
        if op == "get" {
            let text = tac::board_msg(&self.tac.borrow(), &m);
            for ws in self.state.get_websockets() {
                let Ok(Some(a)) = ws.deserialize_attachment::<Attachment>() else { continue };
                if a.member.as_ref().map(|x| x.id()) == me.member.as_ref().map(|x| x.id()) && a.phone.as_ref().map(|p| &p.id) == me.phone.as_ref().map(|p| &p.id) {
                    let _ = ws.send_with_str(&text);
                }
            }
            return Ok(());
        }
        let (out, changed) = tac::apply(&mut self.tac.borrow_mut(), &v, &from);
        if let Some(text) = out {
            for ws in self.state.get_websockets() {
                let Ok(Some(a)) = ws.deserialize_attachment::<Attachment>() else { continue };
                let id = a.member.as_ref().map(|m| m.id().to_string()).or(a.phone.map(|p| p.id));
                if id.is_some_and(|id| id != from) {
                    let _ = ws.send_with_str(&text);
                }
            }
        }
        if changed {
            let strokes = self.tac.borrow().strokes(&m).to_vec();
            let key = format!("tac:{m}");
            if strokes.is_empty() {
                self.state.storage().delete(&key).await?;
            } else {
                self.state.storage().put(&key, &strokes).await?;
            }
        }
        Ok(())
    }

    /// Sends `text` to the sockets of the sender only (a member's PC, or that one phone).
    fn reply_to(&self, me: &Attachment, text: &str) {
        for ws in self.state.get_websockets() {
            let Ok(Some(a)) = ws.deserialize_attachment::<Attachment>() else { continue };
            if a.member.as_ref().map(|x| x.id()) == me.member.as_ref().map(|x| x.id()) && a.phone.as_ref().map(|p| &p.id) == me.phone.as_ref().map(|p| &p.id) {
                let _ = ws.send_with_str(text);
            }
        }
    }

    /// `plan_list{m}`: the plans an older version kept in this room for a map (storage `plans:<map>`), read only, so
    /// people can copy them into their own playbook.
    async fn plan_list(&self, me: &Attachment, op: &str, m: &str) -> Result<()> {
        if op != "plan_list" {
            return Ok(());
        }
        if !self.tac.borrow().plans.contains_key(m) {
            let plans = self.state.storage().get::<Vec<tac::Plan>>(&format!("plans:{m}")).await.ok().flatten().unwrap_or_default();
            let mut b = self.tac.borrow_mut();
            if b.plans.len() < tac::MAX_MAPS {
                b.plans.entry(m.to_string()).or_insert(plans);
            }
        }
        self.reply_to(me, &tac::list_msg(&self.tac.borrow(), m));
        Ok(())
    }

    /// The plan on everyone's screen (`plan_show|get|take|hide`, see core/tac.rs apply_shown), kept in storage as
    /// `shown` so late joiners and a woken object still have it. Changes go to every socket, the sender's too: a deck
    /// tab speaks through its PC's socket, so the PC learns of it this way (clients apply the echo idempotently).
    async fn shown_message(&self, me: &Attachment, from: &str, who: &str, v: &serde_json::Value, op: &str) -> Result<()> {
        if !self.tac.borrow().shown_loaded {
            let shown = self.state.storage().get::<tac::Shown>("shown").await.ok().flatten();
            let mut b = self.tac.borrow_mut();
            if !b.shown_loaded {
                b.shown_loaded = true;
                b.shown = shown;
            }
        }
        // No await between changing it and sending the change.
        let out = tac::apply_shown(&mut self.tac.borrow_mut(), op, v, from, who, now_ms());
        if let Some(text) = &out.text {
            if out.reply {
                self.reply_to(me, text);
            } else {
                for ws in self.state.get_websockets() {
                    let Ok(Some(a)) = ws.deserialize_attachment::<Attachment>() else { continue };
                    if a.member.is_some() || a.phone.is_some() {
                        let _ = ws.send_with_str(text);
                    }
                }
            }
        }
        if out.changed {
            let shown = self.tac.borrow().shown.clone();
            match shown {
                Some(s) => self.state.storage().put("shown", &s).await?,
                None => {
                    self.state.storage().delete("shown").await?;
                }
            }
        }
        Ok(())
    }

    /// `{t:"game", ...}` from a member: sent on, with `from` set, to every other member of the room (all channels).
    /// Not stored. Dropped silently when too big or too often.
    fn game_message(&self, my_id: Option<&str>, raw: &[u8]) {
        let Some(id) = my_id else { return };
        let Some(text) = core::game_relay(raw, id) else { return };
        if !self.game.borrow_mut().entry(id.to_string()).or_default().take(now_ms() as f64, core::GAME_PER_SEC, 1000.0 / core::GAME_PER_SEC) {
            return;
        }
        let (sockets, _) = self.load_members();
        for (ws, _) in sockets.iter().filter(|(_, other)| other != id) {
            let _ = ws.send_with_str(&text);
        }
    }

    /// `clip_req` (to every other member) and `clip_part` (to the member in `to`), with `from` set. Not stored.
    /// Dropped silently when malformed or too often (see core/clip.rs).
    fn clip_message(&self, my_id: Option<&str>, is_req: bool, raw: &[u8]) {
        thread_local! {
            static CLIP_RATE: RefCell<HashMap<String, (Bucket, Bucket)>> = RefCell::new(HashMap::new());
        }
        let Some(id) = my_id else { return };
        let (to, text) = if is_req {
            let Some(text) = core::clip::req_relay(raw, id) else { return };
            (None, text)
        } else {
            let Some((to, text)) = core::clip::part_relay(raw, id) else { return };
            (Some(to), text)
        };
        let ok = CLIP_RATE.with(|r| {
            let mut r = r.borrow_mut();
            let (req, part) = r.entry(id.to_string()).or_default();
            if is_req { req.take(now_ms() as f64, core::clip::REQ_BURST, core::clip::REQ_EVERY_MS) } else { part.take(now_ms() as f64, core::clip::PART_BURST, core::clip::PART_EVERY_MS) }
        });
        if !ok {
            return;
        }
        let (sockets, _) = self.load_members();
        for (ws, other) in sockets.iter().filter(|(_, other)| other != id) {
            if to.as_deref().is_none_or(|t| t == other) {
                let _ = ws.send_with_str(&text);
            }
        }
    }

    /// `deck_open`, `deck_close` and the relayed `deck_state`/`deck_levels`/`deck_chat` from a PC.
    fn deck_member_message(&self, ws: &WebSocket, me: &Attachment, my_id: Option<&str>, msg: &In, raw: &[u8]) -> Result<()> {
        let t = msg.t.as_deref().unwrap_or("");
        let Some(id) = my_id else {
            if matches!(t, "deck_open" | "deck_close" | "deck_restore") {
                let _ = ws.send_with_str(error_msg(Code::BadRequest));
            }
            return Ok(());
        };
        let (_, members) = self.load_members();
        let mut model = Model::new(None, Chat::default(), members);
        let save = |model: &Model| {
            if let Some(m) = model.members.iter().find(|m| m.id() == id) {
                let _ = ws.serialize_attachment(Attachment { route: me.route.clone(), member: Some(m.clone()), phone: None, uid: me.uid.clone() });
            }
        };
        match t {
            "deck_open" => match model.deck_open(id, &new_deck_code(), now_ms()) {
                Ok((_, out)) => {
                    save(&model);
                    let _ = ws.send_with_str(&out.text);
                }
                Err(code) => {
                    let _ = ws.send_with_str(error_msg(code));
                }
            },
            "deck_restore" => match model.deck_restore(id, msg.tokens.as_deref().unwrap_or(&[]), now_ms()) {
                Ok(()) => save(&model),
                Err(code) => {
                    let _ = ws.send_with_str(error_msg(code));
                }
            },
            "deck_close" => match model.deck_close(id) {
                Ok(()) => {
                    save(&model);
                    self.kick_phones(id, "disconnected");
                }
                Err(code) => {
                    let _ = ws.send_with_str(error_msg(code));
                }
            },
            t if deck::is_relay(t) && model.deck_open_for(id) => {
                if t == "deck_levels" {
                    let mut levels = self.levels.borrow_mut();
                    let b = levels.entry(id.to_string()).or_default();
                    if !b.take(now_ms() as f64, deck::LEVELS_BURST, deck::LEVELS_EVERY_MS) {
                        return Ok(());
                    }
                }
                let text = String::from_utf8_lossy(raw).into_owned();
                for (phone_ws, p) in self.phone_sockets(id) {
                    if msg.to.as_deref().is_none_or(|to| to.is_empty() || to == p.id) {
                        let _ = phone_ws.send_with_str(&text);
                    }
                }
            }
            _ => {}
        }
        Ok(())
    }

    /// Every joined socket with its member record.
    fn load_members(&self) -> (Vec<(WebSocket, String)>, Vec<Member>) {
        let mut sockets = Vec::new();
        let mut members = Vec::new();
        for ws in self.state.get_websockets() {
            if let Ok(Some(Attachment { member: Some(m), .. })) = ws.deserialize_attachment::<Attachment>() {
                sockets.push((ws, m.id().to_string()));
                members.push(m);
            }
        }
        (sockets, members)
    }

    async fn load_state(&self) -> (Option<Meta>, Chat) {
        let meta = self.load_meta().await;
        let cached = self.chat.borrow().clone();
        let chat = match cached {
            Some(c) => c,
            None => {
                let c = self.state.storage().get::<Chat>("chat").await.ok().flatten().unwrap_or_default();
                *self.chat.borrow_mut() = Some(c.clone());
                c
            }
        };
        (meta, chat)
    }

    async fn load_meta(&self) -> Option<Meta> {
        if let Some(m) = self.meta.borrow().as_ref() {
            return Some(m.clone());
        }
        let loaded = self.state.storage().get::<Meta>("meta").await.ok().flatten();
        *self.meta.borrow_mut() = loaded.clone();
        loaded
    }

    fn deliver(&self, model: &Model, sockets: &[(WebSocket, String)], actor: &WebSocket, outs: Vec<Out>) {
        // The joiner is not in `sockets` yet (loaded before its attachment was set).
        let actor_id = model.members.iter().map(|m| m.id().to_string()).find(|id| !sockets.iter().any(|(_, s)| s == id));
        let send_to = |id: &str, text: &str| {
            if let Some((ws, _)) = sockets.iter().find(|(_, s)| s == id) {
                let _ = ws.send_with_str(text);
            } else if actor_id.as_deref() == Some(id) {
                let _ = actor.send_with_str(text);
            }
        };
        for out in outs {
            match &out.to {
                Target::One(id) => send_to(id, &out.text),
                Target::All => {
                    for m in &model.members {
                        send_to(m.id(), &out.text);
                    }
                }
                Target::Channel(ch) => {
                    for m in model.members.iter().filter(|m| &m.channel == ch) {
                        send_to(m.id(), &out.text);
                    }
                }
                Target::AllBut(skip) => {
                    for m in &model.members {
                        if m.id() != skip {
                            send_to(m.id(), &out.text);
                        }
                    }
                }
            }
        }
    }

    async fn on_gone(&self, ws: &WebSocket) -> Result<()> {
        let att = ws.deserialize_attachment::<Attachment>().ok().flatten().unwrap_or_default();
        if let Some(phone) = att.phone {
            // A phone left: tell its PC (if it is still here and still has the deck open).
            let _ = ws.serialize_attachment(Attachment::default());
            let (sockets, members) = self.load_members();
            if let Some((owner_ws, _)) = sockets.iter().find(|(_, id)| *id == phone.owner) {
                if members.iter().any(|m| m.id() == phone.owner && m.deck.is_some()) {
                    let count = self.phone_sockets(&phone.owner).iter().filter(|(_, p)| p.id != phone.id).count();
                    let _ = owner_ws.send_with_str(deck::left_msg(&phone.id, count));
                }
            }
            return Ok(());
        }
        let Some(me) = att.member else {
            return Ok(());
        };
        if let (Some(acct), Some(_)) = (&me.acct, att.route.strip_prefix("sq-")) {
            // Tell friends this user left the room, unless another of their sockets is still in it.
            let still_in = self.load_members().1.iter().filter(|m| m.id() != me.id()).any(|m| m.acct.as_ref().is_some_and(|a| a.uid == acct.uid));
            if !still_in {
                crate::hub::room_event(&self.env, &acct.uid, None).await;
            }
        }
        // The PC is gone: its token dies with it.
        self.kick_phones(me.id(), "pc_left");
        self.levels.borrow_mut().remove(me.id());
        let (sockets, members) = self.load_members();
        // The closing socket may still be listed.
        let sockets: Vec<_> = sockets.into_iter().filter(|(_, id)| id != me.id()).collect();
        let meta = self.load_meta().await;
        let mut model = Model::new(meta, Chat::default(), members);
        model.permanent = att.route.starts_with("sq-");
        let outs = model.leave(me.id());
        // The runtime may no longer list the closing socket, in which case `leave` found nobody to remove.
        model.tidy_empty();
        // Mark the socket as gone so a late listing cannot resurrect it.
        let _ = ws.serialize_attachment(Attachment::default());
        if model.members.is_empty() && att.route.starts_with("sq-") {
            // A squad's chat stays for the next time; its made channels do not (only the Lobby is kept), so they
            // cannot pile up. Written only when that changed something.
            if let (true, Some(meta)) = (model.meta_dirty, &model.meta) {
                *self.meta.borrow_mut() = Some(meta.clone());
                self.state.storage().put("meta", meta).await?;
            }
        } else if model.members.is_empty() {
            self.state.storage().delete_all().await?;
            *self.meta.borrow_mut() = None;
            *self.chat.borrow_mut() = None;
            *self.pair_guard.borrow_mut() = None;
            *self.tac.borrow_mut() = tac::Board::default();
            self.tac_rate.borrow_mut().clear();
            console_log!("space empty, state cleared");
        } else {
            for o in outs {
                for (s, _) in &sockets {
                    let _ = s.send_with_str(&o.text);
                }
            }
        }
        Ok(())
    }
}
