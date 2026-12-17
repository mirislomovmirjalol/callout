//! CS2 Game State Integration. See design/SPEC-clips.md, part 1.
//!
//! `POST /api/gsi/token` makes the token for the config file, `DELETE` forgets it. `POST /api/gsi` is the game itself:
//! no cookies, no Origin, never the database. The token names the user (`g_<userId>_<random>`); only its hash is kept,
//! in that user's Hub object, which also does the diffing (`core::gsi`).

use futures::StreamExt;
use serde::Deserialize;
use serde_json::json;
use worker::*;

use super::{ok, Ctx, R};
use crate::authcore::Kind;
use crate::util::{new_id, now_ms, sha256_hex};

/// What a payload from the game may weigh.
const MAX_BODY: usize = 64 * 1024;
/// A club PC's token lives as long as its session, at most this.
const CLUB_TTL_MS: u64 = 12 * 3600 * 1000;

pub fn token_hash(token: &str) -> String {
    sha256_hex(token)
}

use crate::core::gsi::{token_user, Throttle};

thread_local! {
    /// Per isolate: at most ~60 posts a second reach one user's object, whatever tokens they carry. 2000 users at most.
    static EDGE: std::cell::RefCell<Throttle> = std::cell::RefCell::new(Throttle::new(2000, 60.0));
}

/// Plain http on purpose: the game's HTTP client is not known to speak TLS, and what it sends is only game state.
fn config_text(origin: &str, token: &str) -> String {
    format!(
        "\"Callout\"\n{{\n \"uri\" \"{origin}/api/gsi\"\n \"timeout\" \"1.0\"\n \"buffer\" \"0.0\"\n \"throttle\" \"0.1\"\n \"heartbeat\" \"10.0\"\n \"auth\"\n {{\n  \"token\" \"{token}\"\n }}\n \"data\"\n {{\n  \"provider\" \"1\"\n  \"map\" \"1\"\n  \"round\" \"1\"\n  \"player_id\" \"1\"\n  \"player_state\" \"1\"\n  \"player_match_stats\" \"1\"\n  \"player_position\" \"1\"\n  \"player_weapons\" \"1\"\n  \"map_round_wins\" \"1\"\n  \"phase_countdowns\" \"1\"\n }}\n}}\n"
    )
}

pub async fn make_token(ctx: &mut Ctx) -> R {
    let s = ctx.need_user().await?;
    // Keep the key the game already has: CS2 reads its file only when it starts.
    let token = match crate::hub::gsi_get(&ctx.env, &s.user_id).await.filter(|t| token_user(t) == Some(s.user_id.as_str())) {
        Some(t) => t,
        None => {
            ctx.limit(&format!("gsitok:{}", s.user_id), 6, 60_000).await?;
            let token = format!("g_{}_{}", s.user_id, new_id(32));
            let exp = (s.kind == Kind::Pc).then(|| (now_ms() + CLUB_TTL_MS).min(s.expires_at));
            crate::hub::gsi_set(&ctx.env, &s.user_id, Some((&token, &token_hash(&token), exp))).await?;
            token
        }
    };
    ok(json!({ "token": token, "cfg": config_text(&ctx.own_origin().replacen("https://", "http://", 1), &token) }))
}

pub async fn drop_token(ctx: &mut Ctx) -> R {
    let s = ctx.need_user().await?;
    crate::hub::gsi_set(&ctx.env, &s.user_id, None).await?;
    ok(json!({ "ok": true }))
}

#[derive(Deserialize)]
struct Probe {
    auth: Option<ProbeAuth>,
}
#[derive(Deserialize)]
struct ProbeAuth {
    token: Option<String>,
}

/// The game's POST. Always answers 200 with an empty body (the game retries on anything else); the work is handed
/// to the user's Hub object after the answer is sent.
pub async fn ingest(mut req: Request, env: Env, cx: Context) -> Result<Response> {
    let done = || Response::empty();
    let declared = req.headers().get("Content-Length").ok().flatten().and_then(|v| v.trim().parse::<usize>().ok());
    if declared.is_some_and(|n| n > MAX_BODY) {
        return done();
    }
    let mut bytes: Vec<u8> = Vec::new();
    if let Ok(mut stream) = req.stream() {
        while let Some(Ok(chunk)) = stream.next().await {
            bytes.extend_from_slice(&chunk);
            if bytes.len() > MAX_BODY {
                return done();
            }
        }
    }
    let ua = req.headers().get("User-Agent").ok().flatten().unwrap_or_default();
    console_log!("gsi in: {} bytes, ua {:?}", bytes.len(), ua);
    let Some(token) = serde_json::from_slice::<Probe>(&bytes).ok().and_then(|p| p.auth?.token) else {
        console_log!("gsi: no token in body: {:?}", String::from_utf8_lossy(&bytes[..bytes.len().min(300)]));
        return done();
    };
    let Some(user) = token_user(&token).map(String::from) else { return done() };
    if !EDGE.with(|t| t.borrow_mut().allow(&user, now_ms())) {
        return done();
    }
    cx.wait_until(async move {
        crate::hub::gsi_post(&env, &user, bytes).await;
    });
    done()
}
