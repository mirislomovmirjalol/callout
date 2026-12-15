//! ICE servers handed out in `welcome`, mirroring `server/ice.go`.
//!
//! STUN is always included and is enough for most home connections. A TURN
//! relay is only needed behind strict NATs. Today a static TURN server can be
//! configured with the `TURN_URLS`, `TURN_USERNAME` and `TURN_CREDENTIAL`
//! variables (set TURN_CREDENTIAL as a secret).
//!
//! TODO(cloudflare-realtime-turn): the Go server also supports Cloudflare
//! Realtime TURN through `CF_TURN_KEY_ID` + `CF_TURN_API_TOKEN`. Port that
//! here once a TURN key exists: POST
//! `https://rtc.live.cloudflare.com/v1/turn/keys/<key id>/credentials/generate-ice-servers`
//! with `{"ttl":86400}` and `Authorization: Bearer <token>`, drop the port-53
//! URLs, keep the entry that has a username, and cache the result for about
//! 12 hours (the credentials live 24h) in the Space object. It is left out on
//! purpose: nothing paid is enabled.

use serde_json::{json, Value};
use worker::Env;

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
