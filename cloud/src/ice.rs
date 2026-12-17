//! ICE servers handed out in `welcome`, mirroring `server/ice.go`.
//!
//! STUN is always included and is enough for most home connections. A TURN
//! relay is only needed behind strict NATs. Today a static TURN server can be
//! configured with the `TURN_URLS`, `TURN_USERNAME` and `TURN_CREDENTIAL`
//! variables (set TURN_CREDENTIAL as a secret).
//!
//! With the secrets `TURN_KEY_ID` and `TURN_KEY_API_TOKEN` set, short-lived
//! Cloudflare Realtime TURN credentials are minted through the
//! `generate-ice-servers` API (TTL one hour) and cached per space for a few
//! minutes. Without them the response is STUN only, as before.

use serde_json::{json, Value};
use std::cell::RefCell;

use worker::{Env, Fetch, Headers, Method, Request, RequestInit};

/// Lifetime asked for the minted credentials.
const TURN_TTL_SECS: u32 = 3600;
/// How long a space reuses the credentials it minted (well inside the TTL).
const CACHE_MS: u64 = 5 * 60 * 1000;

/// Credentials minted for one space: when (ms) and the TURN entries.
pub type TurnCache = RefCell<Option<(u64, Vec<Value>)>>;

/// Pull the usable servers out of a `generate-ice-servers` reply: only entries with
/// a username (the TURN one), without the port-53 URLs that browsers warn about.
pub fn parse_ice_servers(body: &str) -> Vec<Value> {
    let Ok(v) = serde_json::from_str::<Value>(body) else { return vec![] };
    let list = match v.get("iceServers") {
        Some(Value::Array(a)) => a.clone(),
        Some(o @ Value::Object(_)) => vec![o.clone()],
        _ => return vec![],
    };
    list.into_iter()
        .filter_map(|s| {
            let user = s.get("username").and_then(Value::as_str).unwrap_or("");
            let cred = s.get("credential").and_then(Value::as_str).unwrap_or("");
            if user.is_empty() || cred.is_empty() {
                return None;
            }
            let urls: Vec<String> = match s.get("urls") {
                Some(Value::String(u)) => vec![u.clone()],
                Some(Value::Array(a)) => a.iter().filter_map(|u| u.as_str().map(String::from)).collect(),
                _ => vec![],
            };
            let urls: Vec<String> = urls.into_iter().filter(|u| !is_port_53(u)).collect();
            if urls.is_empty() {
                return None;
            }
            Some(json!({ "urls": urls, "username": user, "credential": cred }))
        })
        .collect()
}

fn is_port_53(url: &str) -> bool {
    let host_port = url.split_once(':').map_or(url, |(_, r)| r).split('?').next().unwrap_or("");
    host_port.rsplit_once(':').is_some_and(|(_, p)| p == "53")
}

fn secret(env: &Env, name: &str) -> Option<String> {
    env.secret(name)
        .map(|v| v.to_string())
        .or_else(|_| env.var(name).map(|v| v.to_string()))
        .ok()
        .filter(|v| !v.is_empty())
}

async fn mint(key_id: &str, token: &str) -> Option<Vec<Value>> {
    let url = format!("https://rtc.live.cloudflare.com/v1/turn/keys/{key_id}/credentials/generate-ice-servers");
    let headers = Headers::new();
    headers.set("Authorization", &format!("Bearer {token}")).ok()?;
    headers.set("Content-Type", "application/json").ok()?;
    let mut init = RequestInit::new();
    init.with_method(Method::Post)
        .with_headers(headers)
        .with_body(Some(json!({ "ttl": TURN_TTL_SECS }).to_string().into()));
    let req = Request::new_with_init(&url, &init).ok()?;
    let mut res = Fetch::Request(req).send().await.ok()?;
    if !(200..300).contains(&res.status_code()) {
        worker::console_warn!("cloudflare turn: status {}", res.status_code());
        return None;
    }
    let servers = parse_ice_servers(&res.text().await.ok()?);
    (!servers.is_empty()).then_some(servers)
}

/// STUN, a configured static TURN, and Cloudflare TURN when its secrets are set.
pub async fn ice_servers_for(env: &Env, cache: &TurnCache, now_ms: u64) -> Value {
    let mut servers = match ice_servers(env) {
        Value::Array(a) => a,
        _ => vec![],
    };
    let (Some(key_id), Some(token)) = (secret(env, "TURN_KEY_ID"), secret(env, "TURN_KEY_API_TOKEN")) else {
        return Value::Array(servers);
    };
    let fresh = cache.borrow().as_ref().filter(|(at, _)| now_ms < at + CACHE_MS).map(|(_, s)| s.clone());
    let turn = match fresh {
        Some(s) => s,
        None => match mint(&key_id, &token).await {
            Some(s) => {
                *cache.borrow_mut() = Some((now_ms, s.clone()));
                s
            }
            // A stale set is better than none while the API is down.
            None => cache.borrow().as_ref().map(|(_, s)| s.clone()).unwrap_or_default(),
        },
    };
    servers.extend(turn);
    Value::Array(servers)
}

pub fn ice_servers(env: &Env) -> Value {
    let mut servers = vec![json!({ "urls": ["stun:stun.cloudflare.com:3478", "stun:stun.l.google.com:19302"] })];
    if let Ok(urls) = env.var("TURN_URLS") {
        let list: Vec<String> = urls
            .to_string()
            .split(',')
            .map(|u| u.trim().to_string())
            .filter(|u| !u.is_empty())
            .collect();
        if !list.is_empty() {
            let username = env.var("TURN_USERNAME").map(|v| v.to_string()).unwrap_or_default();
            let credential = env
                .secret("TURN_CREDENTIAL")
                .map(|v| v.to_string())
                .or_else(|_| env.var("TURN_CREDENTIAL").map(|v| v.to_string()))
                .unwrap_or_default();
            let mut s = json!({ "urls": list });
            if !username.is_empty() {
                s["username"] = json!(username);
            }
            if !credential.is_empty() {
                s["credential"] = json!(credential);
            }
            servers.push(s);
        }
    }
    Value::Array(servers)
}

#[cfg(test)]
mod tests {
    use super::*;

    const BODY: &str = r#"{"iceServers":[
        {"urls":["stun:stun.cloudflare.com:3478","stun:stun.cloudflare.com:53"]},
        {"urls":["turn:turn.cloudflare.com:3478?transport=udp","turn:turn.cloudflare.com:53?transport=udp","turns:turn.cloudflare.com:5349?transport=tcp","turns:turn.cloudflare.com:443?transport=tcp"],
         "username":"u1","credential":"c1"}]}"#;

    #[test]
    fn keeps_turn_entry_and_drops_port_53() {
        let s = parse_ice_servers(BODY);
        assert_eq!(s.len(), 1);
        assert_eq!(s[0]["username"], "u1");
        assert_eq!(s[0]["credential"], "c1");
        let urls: Vec<&str> = s[0]["urls"].as_array().unwrap().iter().map(|u| u.as_str().unwrap()).collect();
        assert_eq!(urls, ["turn:turn.cloudflare.com:3478?transport=udp", "turns:turn.cloudflare.com:5349?transport=tcp", "turns:turn.cloudflare.com:443?transport=tcp"]);
    }

    #[test]
    fn accepts_the_single_object_shape() {
        let s = parse_ice_servers(r#"{"iceServers":{"urls":"turn:t.example:3478","username":"a","credential":"b"}}"#);
        assert_eq!(s, vec![json!({"urls":["turn:t.example:3478"],"username":"a","credential":"b"})]);
    }

    #[test]
    fn garbage_gives_nothing() {
        assert!(parse_ice_servers("nope").is_empty());
        assert!(parse_ice_servers(r#"{"iceServers":[{"urls":["stun:x:3478"]}]}"#).is_empty());
        assert!(parse_ice_servers("{}").is_empty());
    }
}
