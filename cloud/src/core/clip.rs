//! Multi-angle clips: a member asks the room for its views of a moment (`clip_req`), teammates answer with
//! chunks sent to the asker only (`clip_part`). The server relays, sets `from`, and keeps nothing.
use serde_json::{json, Value};

/// A request: at most 3 in a burst, then one a second per member.
pub const REQ_BURST: f64 = 3.0;
pub const REQ_EVERY_MS: f64 = 1000.0;
/// Parts are at most one frame (64 KiB) each, so a count is a byte budget: 100 parts at once (~4 MB),
/// then 50 a second (~2 MB/s) per member.
pub const PART_BURST: f64 = 100.0;
pub const PART_EVERY_MS: f64 = 20.0;
const REQ_MAX_BYTES: usize = 512;
const ID_MAX: usize = 64;

fn id_ok(v: &Value) -> Option<&str> {
    v.as_str().filter(|s| !s.is_empty() && s.len() <= ID_MAX)
}

/// The `clip_req` other members get: `{t, from, id, endAgoMs, ms}` and nothing else. `None` when malformed.
pub fn req_relay(raw: &[u8], from: &str) -> Option<String> {
    if raw.len() > REQ_MAX_BYTES {
        return None;
    }
    let v: Value = serde_json::from_slice(raw).ok()?;
    let o = v.as_object().filter(|o| o.get("t").and_then(Value::as_str) == Some("clip_req"))?;
    let id = id_ok(o.get("id")?)?;
    let end = o.get("endAgoMs")?.as_f64().filter(|n| (0.0..=120_000.0).contains(n))?;
    let ms = o.get("ms")?.as_f64().filter(|n| (1.0..=60_000.0).contains(n))?;
    Some(json!({ "t": "clip_req", "from": from, "id": id, "endAgoMs": end, "ms": ms }).to_string())
}

/// `(to, message)` for a `clip_part`: the message has `from` set and `to` removed. `None` when malformed.
pub fn part_relay(raw: &[u8], from: &str) -> Option<(String, String)> {
    let mut v: Value = serde_json::from_slice(raw).ok()?;
    let o = v.as_object_mut().filter(|o| o.get("t").and_then(Value::as_str) == Some("clip_part"))?;
    let to = id_ok(o.get("to")?)?.to_string();
    id_ok(o.get("id")?)?;
    let (seq, total) = (o.get("seq")?.as_u64()?, o.get("total")?.as_u64()?);
    if total == 0 || total > 1000 || seq >= total || !o.get("mime")?.is_string() || !o.get("data")?.is_string() {
        return None;
    }
    o.remove("to");
    o.insert("from".into(), from.into());
    Some((to, serde_json::to_string(&v).ok()?))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn requests_and_parts_are_checked_and_stamped() {
        let r = req_relay(br#"{"t":"clip_req","id":"c1","endAgoMs":4000,"ms":8000,"x":1}"#, "abc").unwrap();
        assert_eq!(serde_json::from_str::<Value>(&r).unwrap(), json!({ "t": "clip_req", "from": "abc", "id": "c1", "endAgoMs": 4000.0, "ms": 8000.0 }));
        assert!(req_relay(br#"{"t":"clip_req","id":"c1","endAgoMs":-1,"ms":8000}"#, "abc").is_none());
        let (to, p) = part_relay(br#"{"t":"clip_part","to":"bek","id":"c1","seq":0,"total":2,"mime":"video/mp4","data":"AA=="}"#, "abc").unwrap();
        assert_eq!(to, "bek");
        let p: Value = serde_json::from_str(&p).unwrap();
        assert_eq!(p["from"], "abc");
        assert!(p.get("to").is_none());
        assert!(part_relay(br#"{"t":"clip_part","to":"bek","id":"c1","seq":2,"total":2,"mime":"m","data":""}"#, "abc").is_none());
    }
}
