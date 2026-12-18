//! `GET /api/data` and `PUT /api/data/:key`: the few things that follow a person to any club PC.

use serde::Deserialize;
use serde_json::{json, Value};

use super::{err, ok, json_status, Ctx, R};
use crate::util::now_ms;
use crate::{args, authcore, db};

pub const KEYS: [&str; 4] = ["rooms", "places", "prefs", "plans"];
/// What one value may weigh once written as JSON.
pub const MAX_V_BYTES: usize = 12 * 1024;
/// The playbook (every plan of every map, drawings included) is bigger than the rest.
pub const MAX_PLANS_BYTES: usize = 96 * 1024;

pub fn max_bytes(key: &str) -> usize {
    if key == "plans" { MAX_PLANS_BYTES } else { MAX_V_BYTES }
}

#[derive(Deserialize)]
struct Row {
    key: String,
    v: String,
    at: u64,
}

pub async fn get(ctx: &mut Ctx) -> R {
    let s = ctx.need_user().await?;
    let rows: Vec<Row> = db::all(&ctx.db, "SELECT key, v, at FROM user_data WHERE user_id = ?", &args![s.user_id]).await?;
    let mut data = json!({ "rooms": null, "places": null, "prefs": null, "plans": null });
    for r in rows {
        if let Ok(v) = serde_json::from_str::<Value>(&r.v) {
            data[r.key.as_str()] = json!({ "v": v, "at": r.at });
        }
    }
    ok(json!({ "data": data, "here": authcore::here_id(&s.user_id, &ctx.ip) }))
}

#[derive(Deserialize)]
struct Put {
    v: Value,
    /// The `at` this writer last saw for the key; none (or 0) for the first write.
    #[serde(default)]
    base: Option<f64>,
}

pub async fn put(ctx: &mut Ctx, key: &str) -> R {
    if !KEYS.contains(&key) {
        return Err(err(404, "not_found"));
    }
    let s = ctx.need_user().await?;
    // Each write is a D1 row write, and a page that loops must not eat the day's allowance.
    ctx.limit(&format!("data_put:{}", s.user_id), 20, 3_000).await?;
    let b: Put = ctx.body().await?;
    if !(b.v.is_object() || b.v.is_array()) {
        return Err(err(400, "bad_request"));
    }
    let text = serde_json::to_string(&b.v).map_err(|_| err(400, "bad_request"))?;
    if text.len() > max_bytes(key) {
        return Err(err(413, "too_big"));
    }
    let base = b.base.filter(|x| x.is_finite() && *x >= 1.0 && *x < 9_007_199_254_740_992.0).map(|x| x as u64);
    // One statement decides: a first write inserts; a later one replaces only the value whose `at` is the base, and
    // always moves `at` forward, even inside one millisecond.
    let written: Option<Value> = db::one(
        &ctx.db,
        "INSERT INTO user_data (user_id, key, v, at) VALUES (?, ?, ?, ?) \
         ON CONFLICT (user_id, key) DO UPDATE SET v = excluded.v, at = MAX(excluded.at, user_data.at + 1) \
         WHERE user_data.at IS ? RETURNING at",
        &args![s.user_id, key, text, now_ms(), base],
    )
    .await?;
    if let Some(row) = written {
        return ok(json!({ "ok": true, "at": row["at"] }));
    }
    let cur: Option<Row> = db::one(&ctx.db, "SELECT key, v, at FROM user_data WHERE user_id = ? AND key = ?", &args![s.user_id, key]).await?;
    let (v, at) = match cur {
        Some(r) => (serde_json::from_str::<Value>(&r.v).unwrap_or(Value::Null), json!(r.at)),
        None => (Value::Null, Value::Null),
    };
    json_status(json!({ "error": "stale", "v": v, "at": at }), 409)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn plans_have_their_own_cap() {
        assert!(KEYS.contains(&"plans"));
        assert_eq!(max_bytes("plans"), 96 * 1024);
        assert_eq!(max_bytes("rooms"), MAX_V_BYTES);
    }
}
