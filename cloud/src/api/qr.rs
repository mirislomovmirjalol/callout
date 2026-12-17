//! QR sign-in of a club PC. See cloud/README.md for the flow.
//!
//! Secrets: the PC holds the poll key (never shown, never in a URL); the QR carries only the single-use code.
//! The 2-digit number is known to the database and the PC, never to the phone until it picks one of three.

use serde::Deserialize;
use serde_json::json;
use super::{err, ok, Ctx, R};
use crate::authcore::{self, Kind};
use crate::util::{ct_eq, new_token, now_ms, random_bytes, b64url};
use crate::{args, db};

/// The whole request, however often its QR is refreshed.
const HARD_TTL_MS: u64 = 10 * 60_000;
/// One QR stays the same for this long; then the computer asks for a new one.
const CODE_TTL_MS: u64 = 5 * 60_000;
const MAX_REFRESHES: u32 = 9;
/// Once approved, the PC must collect its session within this time.
const CLAIM_WINDOW_MS: u64 = 2 * 60_000;

#[derive(Deserialize)]
struct Row {
    id: String,
    poll_hash: String,
    status: String,
    approver_id: Option<String>,
    label: String,
    city: String,
    code_expires: u64,
    hard_expires: u64,
    refreshes: u32,
}

const COLS: &str = "id, poll_hash, status, approver_id, label, city, match_num, code_expires, hard_expires, refreshes, created_at";

#[derive(Deserialize)]
struct PollBody {
    id: String,
    #[serde(rename = "pollKey")]
    poll_key: String,
}

async fn by_poll(ctx: &Ctx, b: &PollBody) -> R<Row> {
    if !authcore::valid_token_shape(&b.poll_key) || !authcore::plain_token(&b.id, 40) {
        return Err(err(400, "bad_request"));
    }
    let row: Option<Row> = db::one(&ctx.db, &format!("SELECT {COLS} FROM login_requests WHERE id = ?"), &args![b.id]).await?;
    let row = row.ok_or(err(404, "gone"))?;
    // Same answer for a wrong key and an unknown request, compared in constant time.
    if !ct_eq(&row.poll_hash, &authcore::token_hash(&b.poll_key)) {
        return Err(err(404, "gone"));
    }
    Ok(row)
}

fn status_of(r: &Row, now: u64) -> &'static str {
    match r.status.as_str() {
        "pending" if now >= r.hard_expires => "gone",
        "pending" if now >= r.code_expires => "expired",
        "approved" if now >= r.hard_expires => "gone",
        "approved" => "approved",
        "denied" => "denied",
        "claimed" => "claimed",
        _ => "pending",
    }
}

pub async fn start(ctx: &mut Ctx) -> R {
    ctx.limit_ip("qr_start", 6, 5_000).await?;
    let (id, poll, code, now) = (b64url(&random_bytes(16)), new_token(), new_token(), now_ms());
    let m = authcore::random_match();
    let label = authcore::describe_browser(&ctx.ua);
    db::exec(
        &ctx.db,
        "INSERT INTO login_requests (id, poll_hash, code_hash, match_num, status, label, city, created_at, code_expires, hard_expires) VALUES (?,?,?,?, 'pending', ?,?,?,?,?)",
        &args![id, authcore::token_hash(&poll), authcore::token_hash(&code), m, label, ctx.city, now, now + CODE_TTL_MS, now + HARD_TTL_MS],
    )
    .await?;
    ok(json!({ "id": id, "pollKey": poll, "code": code, "match": m, "codeExpiresAt": now + CODE_TTL_MS, "expiresAt": now + HARD_TTL_MS, "link": format!("/q/{code}") }))
}

/// A fresh QR for the same request (the old code stops working).
pub async fn refresh(ctx: &mut Ctx) -> R {
    ctx.limit_ip("qr_refresh", 12, 5_000).await?;
    let b: PollBody = ctx.body().await?;
    let row = by_poll(ctx, &b).await?;
    let now = now_ms();
    if row.status != "pending" || now >= row.hard_expires {
        return Err(err(409, status_of(&row, now)));
    }
    if row.refreshes >= MAX_REFRESHES {
        return Err(err(429, "too_many_refreshes"));
    }
    let (code, m) = (new_token(), authcore::random_match());
    let n = db::exec(
        &ctx.db,
        "UPDATE login_requests SET code_hash = ?, match_num = ?, code_expires = ?, refreshes = refreshes + 1 WHERE id = ? AND status = 'pending' AND hard_expires > ?",
        &args![authcore::token_hash(&code), m, now + CODE_TTL_MS, row.id, now],
    )
    .await?;
    if n != 1 {
        return Err(err(409, "gone"));
    }
    ok(json!({ "code": code, "match": m, "codeExpiresAt": now + CODE_TTL_MS, "link": format!("/q/{code}") }))
}

/// Light polling fallback for the WebSocket: one D1 read, so keep it at one call a second.
pub async fn poll(ctx: &mut Ctx) -> R {
    let b: PollBody = ctx.body().await?;
    ctx.limit(&format!("qr_poll:{}", b.id), 8, 1_000).await?;
    let row = by_poll(ctx, &b).await?;
    ok(json!({ "status": status_of(&row, now_ms()), "codeExpiresAt": row.code_expires }))
}

/// The PC collects its own session. Atomic: only one caller can move `approved` to `claimed`.
pub async fn claim(ctx: &mut Ctx) -> R {
    ctx.limit_ip("qr_claim", 10, 3_000).await?;
    let b: PollBody = ctx.body().await?;
    let row = by_poll(ctx, &b).await?;
    let now = now_ms();
    let n = db::exec(&ctx.db, "UPDATE login_requests SET status = 'claimed' WHERE id = ? AND status = 'approved' AND hard_expires > ?", &args![row.id, now]).await?;
    if n != 1 {
        return Err(err(409, status_of(&row, now)));
    }
    let user = row.approver_id.ok_or(err(500, "server_error"))?;
    ctx.new_device(&user, Kind::Pc, "qr", &row.label, &row.city).await?;
    ok(json!({ "ok": true }))
}

/// `GET /api/qr/ws?id=`: the PC learns "approved" or "denied" the moment it happens. No secret travels here:
/// the message only says to call `claim` or give up.
pub async fn ws(ctx: &mut Ctx) -> R {
    if ctx.req.headers().get("Upgrade")?.as_deref().map(str::to_lowercase).as_deref() != Some("websocket") {
        return Err(err(426, "expected_websocket"));
    }
    let id = ctx.url.query_pairs().find(|(k, _)| k == "id").map(|(_, v)| v.to_string()).unwrap_or_default();
    if !authcore::plain_token(&id, 40) {
        return Err(err(400, "bad_request"));
    }
    ctx.limit_ip("qr_ws", 10, 3_000).await?;
    let origin = ctx.req.headers().get("Origin")?;
    if origin.is_some() && !authcore::origin_ok(origin.as_deref(), &ctx.own_origin(), &ctx.var("ALLOWED_ORIGINS").unwrap_or_default()) {
        return Err(err(403, "bad_origin"));
    }
    Ok(crate::hub::forward_ws(&ctx.env, &format!("login-{id}"), "/login/ws").await?)
}

#[derive(Deserialize)]
struct InfoRow {
    id: String,
    label: String,
    city: String,
    created_at: u64,
    code_expires: u64,
    match_num: u32,
}

async fn by_code(ctx: &Ctx, code: &str) -> R<InfoRow> {
    if !authcore::valid_token_shape(code) {
        return Err(err(404, "not_found"));
    }
    let now = now_ms();
    db::one(&ctx.db, "SELECT id, label, city, created_at, code_expires, match_num FROM login_requests WHERE code_hash = ? AND status = 'pending' AND code_expires > ? AND hard_expires > ?", &args![authcore::token_hash(code), now, now])
        .await?
        .ok_or(err(404, "not_found"))
}

/// What the phone shows before approving: which PC asks, from where, when, and three numbers to pick from.
pub async fn info(ctx: &mut Ctx) -> R {
    ctx.limit_ip("qr_info", 12, 4_000).await?;
    let code = ctx.url.query_pairs().find(|(k, _)| k == "code").map(|(_, v)| v.to_string()).unwrap_or_default();
    let r = by_code(ctx, &code).await?;
    let signed = ctx.session().await?;
    let personal = signed.as_ref().is_some_and(|s| s.kind == Kind::Phone);
    let mut out = json!({ "signedIn": signed.is_some(), "personal": personal, "label": r.label, "city": r.city, "requestedAt": r.created_at, "expiresAt": r.code_expires, "now": now_ms() });
    if personal {
        out["choices"] = json!(authcore::match_choices(r.match_num, &random_bytes(32)));
    }
    ok(out)
}

#[derive(Deserialize)]
struct Approve {
    code: String,
    /// Optional: the phone may just tap Sign in.
    number: Option<u32>,
}

pub async fn approve(ctx: &mut Ctx) -> R {
    let s = ctx.need_personal().await?;
    ctx.limit(&format!("qr_approve:{}", s.user_id), 10, 3_000).await?;
    let b: Approve = ctx.body().await?;
    let r = by_code(ctx, &b.code).await?;
    let hash = authcore::token_hash(&b.code);
    let now = now_ms();
    if b.number.is_some_and(|n| n != r.match_num) {
        // One wrong pick burns the request: three choices must not be guessable by retrying.
        db::exec(&ctx.db, "UPDATE login_requests SET status = 'denied' WHERE code_hash = ? AND status = 'pending'", &args![hash]).await?;
        crate::hub::notify_login(&ctx.env, &r.id, "denied").await;
        return Err(err(403, "wrong_number"));
    }
    let n = db::exec(
        &ctx.db,
        "UPDATE login_requests SET status = 'approved', approver_id = ?, hard_expires = ? WHERE code_hash = ? AND status = 'pending' AND code_expires > ?",
        &args![s.user_id, now + CLAIM_WINDOW_MS, hash, now],
    )
    .await?;
    if n != 1 {
        return Err(err(404, "not_found"));
    }
    crate::hub::notify_login(&ctx.env, &r.id, "approved").await;
    ok(json!({ "ok": true }))
}

#[derive(Deserialize)]
struct Deny {
    code: String,
}

pub async fn deny(ctx: &mut Ctx) -> R {
    let s = ctx.need_personal().await?;
    ctx.limit(&format!("qr_approve:{}", s.user_id), 10, 3_000).await?;
    let b: Deny = ctx.body().await?;
    let r = by_code(ctx, &b.code).await?;
    db::exec(&ctx.db, "UPDATE login_requests SET status = 'denied' WHERE code_hash = ? AND status = 'pending'", &args![authcore::token_hash(&b.code)]).await?;
    crate::hub::notify_login(&ctx.env, &r.id, "denied").await;
    ok(json!({ "ok": true }))
}
