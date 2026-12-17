//! `GET /api/peek?rooms=a,b`: who is in these rooms right now, for the Home screen. Public and rate limited per
//! visitor. It asks each room's Durable Object, which answers from its open sockets without touching storage
//! (an empty room costs one cheap call), so it never creates storage and never keeps an object awake.

use futures::future::join_all;
use serde_json::{json, Map, Value};
use worker::*;

use super::{err, ok, Ctx, R};
use crate::core::valid_space;
use crate::db::Arg;

pub const MAX_ROOMS: usize = 8;

/// The rooms asked for: lower case, valid, no repeats, at most `MAX_ROOMS`.
pub fn parse_rooms(raw: &str) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for r in raw.split(',') {
        let r = r.trim().to_lowercase();
        if valid_space(&r) && !out.contains(&r) {
            out.push(r);
        }
        if out.len() == MAX_ROOMS {
            break;
        }
    }
    out
}

pub async fn peek(ctx: &mut Ctx) -> R {
    // One poll every 12 seconds from a club of twenty people is two a second at worst.
    ctx.limit_ip("peek", 60, 500).await?;
    let raw = ctx.url.query_pairs().find(|(k, _)| k == "rooms").map(|(_, v)| v.to_string()).unwrap_or_default();
    if raw.len() > 600 {
        return Err(err(400, "bad_request"));
    }
    let mut rooms = parse_rooms(&raw);
    // A squad's room answers only to its members.
    let squads: Vec<String> = rooms.iter().filter_map(|r| r.strip_prefix("sq-").map(String::from)).collect();
    if !squads.is_empty() {
        let member: Vec<String> = match ctx.session().await? {
            Some(s) => {
                let marks = vec!["?"; squads.len()].join(",");
                let mut a = vec![s.user_id.js()];
                a.extend(squads.iter().map(|id| id.js()));
                let rows: Vec<Value> = crate::db::all(&ctx.db, &format!("SELECT squad_id FROM squad_members WHERE user_id = ? AND squad_id IN ({marks})"), &a).await?;
                rows.iter().filter_map(|r| r["squad_id"].as_str().map(String::from)).collect()
            }
            None => vec![],
        };
        rooms.retain(|r| r.strip_prefix("sq-").is_none_or(|id| member.iter().any(|m| m == id)));
    }
    let env = &ctx.env;
    let answers = join_all(rooms.iter().map(|room| async move {
        let stub = env.durable_object("SPACE").and_then(|ns| ns.get_by_name(room)).ok()?;
        let mut res = stub.fetch_with_request(Request::new("https://space.internal/peek", Method::Get).ok()?).await.ok()?;
        res.json::<Value>().await.ok()
    }))
    .await;
    let mut out = Map::new();
    for (room, answer) in rooms.into_iter().zip(answers) {
        if let Some(a) = answer {
            out.insert(room, a);
        }
    }
    ok(json!({ "rooms": out }))
}

#[cfg(test)]
mod tests {
    use super::parse_rooms;

    #[test]
    fn rooms_are_cleaned_and_capped() {
        assert_eq!(parse_rooms("a, B ,a,,x y,sq-abc"), ["a", "b", "sq-abc"]);
        assert_eq!(parse_rooms(""), Vec::<String>::new());
        let many = (0..20).map(|i| format!("r{i}")).collect::<Vec<_>>().join(",");
        assert_eq!(parse_rooms(&many).len(), 8);
        assert!(parse_rooms("-bad,Ünï,../etc").is_empty());
    }
}
