//! Fallback for sockets opened without `?space=`: the old Go server had one
//! `/ws` endpoint and learned the space from the first `join`. We accept the
//! socket here, wait for that `join`, then relay to the space's Durable Object.
//!
//! This socket does not hibernate while open (the Worker must stay up to
//! relay), so the web app avoids it by passing `?space=`. It exists for
//! compatibility with raw clients such as `e2e/channels.mjs`.

use futures::StreamExt;
use worker::*;

use crate::core::{self, error_msg, In};

pub fn accept(env: Env) -> Result<Response> {
    let pair = WebSocketPair::new()?;
    let server = pair.server;
    server.accept()?;
    wasm_bindgen_futures::spawn_local(async move {
        if let Err(e) = run(server, env).await {
            console_error!("gateway: {e}");
        }
    });
    Response::from_websocket(pair.client)
}

async fn run(client: WebSocket, env: Env) -> Result<()> {
    let mut upstream: Option<WebSocket> = None;
    let mut events = client.events()?;
    while let Some(event) = events.next().await {
        match event? {
            WebsocketEvent::Message(m) => {
                let text = match (m.text(), m.bytes()) {
                    (Some(t), _) => t,
                    (None, Some(b)) => String::from_utf8_lossy(&b).into_owned(),
                    _ => continue,
                };
                if text.len() > core::MAX_FRAME_BYTES {
                    let _ = client.close(Some(1009), Some("message too big"));
                    break;
                }
                if let Some(up) = &upstream {
                    up.send_with_str(&text)?;
                    continue;
                }
                let Ok(msg) = serde_json::from_str::<In>(&text) else { continue };
                match msg.t.as_deref().unwrap_or("") {
                    "ping" => client.send_with_str(r#"{"t":"pong"}"#)?,
                    "join" => match core::join_space_name(&msg) {
                        None => client.send_with_str(error_msg(core::Code::BadRequest))?,
                        Some(space) => {
                            let up = connect(&env, &space).await?;
                            let down = client.clone();
                            let up_task = up.clone();
                            wasm_bindgen_futures::spawn_local(async move {
                                let Ok(mut up_events) = up_task.events() else { return };
                                while let Some(Ok(ev)) = up_events.next().await {
                                    match ev {
                                        WebsocketEvent::Message(m) => {
                                            if let Some(t) = m.text() {
                                                let _ = down.send_with_str(t);
                                            }
                                        }
                                        WebsocketEvent::Close(_) => {
                                            let _ = down.close(Some(1000), Some("bye"));
                                            break;
                                        }
                                    }
                                }
                            });
                            up.send_with_str(&text)?;
                            upstream = Some(up);
                        }
                    },
                    // Not joined yet: same answers the Go server gave.
                    "move" | "create_channel" => client.send_with_str(error_msg(core::Code::BadRequest))?,
                    _ => {}
                }
            }
            WebsocketEvent::Close(_) => break,
        }
    }
    if let Some(up) = upstream {
        let _ = up.close(Some(1000), Some("bye"));
    }
    Ok(())
}

async fn connect(env: &Env, space: &str) -> Result<WebSocket> {
    let stub = env.durable_object("SPACE")?.get_by_name(space)?;
    let mut init = RequestInit::new();
    let headers = Headers::new();
    headers.set("Upgrade", "websocket")?;
    init.with_headers(headers);
    let req = Request::new_with_init(&format!("https://space.internal/ws?space={space}"), &init)?;
    let res = stub.fetch_with_request(req).await?;
    let ws = res.websocket().ok_or_else(|| Error::RustError("no websocket from space".into()))?;
    ws.accept()?;
    Ok(ws)
}
