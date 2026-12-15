//! One Durable Object per space, using the WebSocket Hibernation API.
//!
//! Members live in the WebSocket attachments, so the object can be evicted
//! from memory while sockets stay connected. The password and channel list are
//! kept in storage while the space has members.

use std::cell::RefCell;

use worker::*;

use crate::core::{self, error_msg, Chat, In, Member, Meta, Out, Space as Model, Target};
use crate::ice::ice_servers;

/// Stored with each hibernatable socket. `member` is set once it has joined.
#[derive(serde::Serialize, serde::Deserialize, Clone, Default)]
struct Attachment {
    /// The space the URL routed this socket to.
    route: String,
    member: Option<Member>,
}

#[durable_object]
pub struct Space {
    state: State,
    env: Env,
    meta: RefCell<Option<Meta>>,
    chat: RefCell<Option<Chat>>,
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
        Space { state, env, meta: RefCell::new(None), chat: RefCell::new(None) }
    }

    async fn fetch(&self, req: Request) -> Result<Response> {
        if req.headers().get("Upgrade")?.as_deref() != Some("websocket") {
            return Response::error("expected a websocket", 426);
        }
        let route = req
            .url()?
            .query_pairs()
            .find(|(k, _)| k == "space")
            .map(|(_, v)| v.to_string())
            .unwrap_or_default();
        let pair = WebSocketPair::new()?;
        self.state.accept_web_socket(&pair.server);
        pair.server.serialize_attachment(Attachment { route, member: None })?;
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

        let (sockets, members) = self.load_members();
        let (meta, chat) = if members.is_empty() { (None, Chat::default()) } else { self.load_state().await };
        let mut model = Model::new(meta, chat, members);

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
                } else {
                    let mut id = random_id();
                    while model.members.iter().any(|m| m.id() == id) {
                        id = random_id();
                    }
                    let ice = ice_servers(&self.env);
                    model.join(&id, &msg, &ice, now_ms()).map(|outs| {
                        let joined = model.members.iter().find(|m| m.id() == id).cloned();
                        if let Some(m) = joined {
                            let _ = ws.serialize_attachment(Attachment { route: route.clone(), member: Some(m) });
                        }
                        outs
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
                        let _ = ws.serialize_attachment(Attachment { route: me.route.clone(), member: Some(m.clone()) });
                    }
                }
                if model.meta_dirty {
                    if let Some(meta) = &model.meta {
                        self.state.storage().put("meta", meta).await?;
                        *self.meta.borrow_mut() = Some(meta.clone());
                    }
                }
                if model.chat_dirty {
                    self.state.storage().put("chat", &model.chat).await?;
                    *self.chat.borrow_mut() = Some(model.chat.clone());
                }
                self.deliver(&model, &sockets, &ws, outs);
            }
            Err(code) => {
                let _ = ws.send_with_str(error_msg(code));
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

impl Space {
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
        let Ok(Some(Attachment { member: Some(me), .. })) = ws.deserialize_attachment::<Attachment>() else {
            return Ok(());
        };
        let (sockets, members) = self.load_members();
        // The closing socket may still be listed.
        let sockets: Vec<_> = sockets.into_iter().filter(|(_, id)| id != me.id()).collect();
        let meta = self.load_meta().await;
        let mut model = Model::new(meta, Chat::default(), members);
        let outs = model.leave(me.id());
        // Mark the socket as gone so a late listing cannot resurrect it.
        let _ = ws.serialize_attachment(Attachment::default());
        if model.members.is_empty() {
            self.state.storage().delete_all().await?;
            *self.meta.borrow_mut() = None;
            *self.chat.borrow_mut() = None;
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
