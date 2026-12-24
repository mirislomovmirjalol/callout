//! The WebSocket to `{server}/ws`, with the same keepalive and reconnect rules as web/src/lib/call/signaling.ts.

use crate::protocol::{ClientMsg, ServerMsg, parse_server};
use futures_util::{SinkExt, StreamExt};
use std::{
    sync::{
        Arc,
        atomic::{AtomicBool, AtomicU32, Ordering},
    },
    time::{Duration, Instant},
};
use tokio::sync::mpsc;
use tokio_tungstenite::tungstenite::{self, client::IntoClientRequest, http::HeaderValue};

const PING_INTERVAL: Duration = Duration::from_secs(10);
const DEAD_AFTER: Duration = Duration::from_secs(25);
const CONNECT_TIMEOUT: Duration = Duration::from_secs(10);
const BACKOFF_MIN_MS: u64 = 500;
const BACKOFF_MAX_MS: u64 = 8_000;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SocketStatus {
    Connecting,
    Open,
    Reconnecting,
    Closed,
}

#[derive(Debug)]
pub enum SigEvent {
    Status(SocketStatus),
    /// The socket is open: send the join now.
    Open,
    Msg(ServerMsg),
    /// Round trip to the server, ms.
    Latency(u32),
}

/// Handle to the socket task. Dropping it closes the socket for good.
pub struct Signaling {
    tx: mpsc::UnboundedSender<ClientMsg>,
    open: Arc<AtomicBool>,
    attempt: Arc<AtomicU32>,
}

/// `http(s)://host[:port]` to the websocket URL and the matching Origin header value.
pub fn ws_url(server: &str) -> Option<(String, String)> {
    let server = server.trim().trim_end_matches('/');
    let (scheme, rest) = server.split_once("://")?;
    let ws = match scheme.to_ascii_lowercase().as_str() {
        "http" => "ws",
        "https" => "wss",
        _ => return None,
    };
    if rest.is_empty() || rest.contains('/') {
        return None;
    }
    Some((format!("{ws}://{rest}/ws"), format!("{}://{rest}", scheme.to_ascii_lowercase())))
}

impl Signaling {
    /// Starts connecting. Events carry `tag` so the receiver can drop those of an older socket.
    pub fn connect(server: &str, tag: u64, events: mpsc::UnboundedSender<(u64, SigEvent)>) -> anyhow::Result<Self> {
        let (url, origin) = ws_url(server).ok_or_else(|| anyhow::anyhow!("bad server address"))?;
        let (tx, rx) = mpsc::unbounded_channel();
        let open = Arc::new(AtomicBool::new(false));
        let attempt = Arc::new(AtomicU32::new(0));
        tokio::spawn(run(url, origin, tag, events, rx, open.clone(), attempt.clone()));
        Ok(Self { tx, open, attempt })
    }

    /// False when the socket is not open right now (the message is dropped, as in the web app).
    pub fn send(&self, msg: ClientMsg) -> bool {
        if !self.open.load(Ordering::Acquire) {
            return false;
        }
        self.tx.send(msg).is_ok()
    }

    /// Call once the server accepted us so the next outage starts at the minimum delay.
    pub fn reset_backoff(&self) {
        self.attempt.store(0, Ordering::Relaxed);
    }
}

fn backoff(attempt: u32) -> Duration {
    Duration::from_millis(BACKOFF_MAX_MS.min(BACKOFF_MIN_MS.saturating_mul(1u64 << attempt.min(10))))
}

async fn run(
    url: String,
    origin: String,
    tag: u64,
    events: mpsc::UnboundedSender<(u64, SigEvent)>,
    mut rx: mpsc::UnboundedReceiver<ClientMsg>,
    open: Arc<AtomicBool>,
    attempt: Arc<AtomicU32>,
) {
    let emit = |e: SigEvent| events.send((tag, e)).is_ok();
    loop {
        let n = attempt.load(Ordering::Relaxed);
        if !emit(SigEvent::Status(if n == 0 { SocketStatus::Connecting } else { SocketStatus::Reconnecting })) {
            return;
        }
        let ws = match connect_once(&url, &origin).await {
            Ok(ws) => Some(ws),
            Err(err) => {
                log::debug!("signaling connect failed: {err}");
                None
            }
        };
        if let Some(ws) = ws {
            open.store(true, Ordering::Release);
            let keep_going = session(ws, &events, tag, &mut rx).await;
            open.store(false, Ordering::Release);
            // Whatever was queued for the dead socket is stale.
            while rx.try_recv().is_ok() {}
            if !keep_going {
                return;
            }
        }
        if !emit(SigEvent::Status(SocketStatus::Reconnecting)) {
            return;
        }
        let delay = backoff(attempt.load(Ordering::Relaxed));
        attempt.fetch_add(1, Ordering::Relaxed);
        tokio::select! {
            _ = tokio::time::sleep(delay) => {}
            msg = rx.recv() => { if msg.is_none() { return; } }
        }
    }
}

type Ws = tokio_tungstenite::WebSocketStream<tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>>;

async fn connect_once(url: &str, origin: &str) -> anyhow::Result<Ws> {
    let mut request = url.into_client_request()?;
    // The server checks Origin only when it is present; ours is its own origin, like a page served by it.
    request.headers_mut().insert("Origin", HeaderValue::from_str(origin)?);
    let (ws, _) = tokio::time::timeout(CONNECT_TIMEOUT, tokio_tungstenite::connect_async(request)).await??;
    Ok(ws)
}

/// Runs one connected socket. Returns false when the owner went away (stop for good).
async fn session(
    mut ws: Ws,
    events: &mpsc::UnboundedSender<(u64, SigEvent)>,
    tag: u64,
    rx: &mut mpsc::UnboundedReceiver<ClientMsg>,
) -> bool {
    let emit = |e: SigEvent| events.send((tag, e)).is_ok();
    if !emit(SigEvent::Status(SocketStatus::Open)) || !emit(SigEvent::Open) {
        return false;
    }
    let mut tick = tokio::time::interval(PING_INTERVAL);
    let mut ping_sent = Instant::now();
    let mut outstanding: Option<Instant> = None;
    loop {
        tokio::select! {
            incoming = ws.next() => {
                let Some(Ok(frame)) = incoming else { return true };
                match frame {
                    tungstenite::Message::Text(text) => match parse_server(text.as_str()) {
                        Some(ServerMsg::Pong) => {
                            outstanding = None;
                            if !emit(SigEvent::Latency(ping_sent.elapsed().as_millis() as u32)) { return false; }
                        }
                        Some(msg) => { if !emit(SigEvent::Msg(msg)) { return false; } }
                        None => {}
                    },
                    tungstenite::Message::Close(_) => return true,
                    _ => {}
                }
            }
            out = rx.recv() => {
                let Some(msg) = out else {
                    let _ = ws.close(None).await;
                    return false;
                };
                if ws.send(tungstenite::Message::text(msg.to_json())).await.is_err() { return true; }
            }
            _ = tick.tick() => {
                // Judge by the age of an unanswered ping: a late timer must not look like a dead socket.
                if outstanding.is_some_and(|since| since.elapsed() > DEAD_AFTER) { return true; }
                ping_sent = Instant::now();
                if ws.send(tungstenite::Message::text(ClientMsg::Ping.to_json())).await.is_err() { return true; }
                outstanding.get_or_insert(ping_sent);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn urls() {
        assert_eq!(ws_url("http://localhost:8080").unwrap(), ("ws://localhost:8080/ws".into(), "http://localhost:8080".into()));
        assert_eq!(ws_url("https://a.example.com/").unwrap().0, "wss://a.example.com/ws");
        assert!(ws_url("ftp://x").is_none());
        assert!(ws_url("https://x/y").is_none());
    }

    #[test]
    fn backoff_steps() {
        let ms: Vec<u64> = (0..7).map(|n| backoff(n).as_millis() as u64).collect();
        assert_eq!(ms, vec![500, 1000, 2000, 4000, 8000, 8000, 8000]);
        assert_eq!(backoff(u32::MAX).as_millis(), 8000);
    }
}
