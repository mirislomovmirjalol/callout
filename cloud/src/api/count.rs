//! `POST /api/count {step}`: one more for a step of a new player today. Each device sends a step at most once a
//! day (web/src/lib/app/count.ts); this keeps only the totals. Read them with
//! `wrangler d1 execute callout --remote --command "SELECT * FROM counts ORDER BY day DESC"`.

use serde::Deserialize;
use serde_json::json;

use super::{err, ok, Ctx, R};
use crate::{args, db};

pub const STEPS: [&str; 5] = ["opened", "shared", "scanned", "replay", "back"];

#[derive(Deserialize)]
struct Body {
    step: String,
}

/// `YYYY-MM-DD` (UTC) of a Unix time in ms.
pub fn day_of(ms: u64) -> String {
    let days = (ms / 86_400_000) as i64;
    // Civil from days (Howard Hinnant's algorithm).
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + if m <= 2 { 1 } else { 0 };
    format!("{y:04}-{m:02}-{d:02}")
}

pub async fn add(ctx: &mut Ctx) -> R {
    ctx.limit_ip("count", 30, 20_000).await?;
    let b: Body = ctx.body().await?;
    if !STEPS.contains(&b.step.as_str()) {
        return Err(err(400, "bad_step"));
    }
    let day = day_of(crate::util::now_ms());
    db::exec(&ctx.db, "INSERT INTO counts (day, step, n) VALUES (?, ?, 1) ON CONFLICT(day, step) DO UPDATE SET n = n + 1", &args![day, b.step]).await?;
    ok(json!({ "ok": true }))
}

#[cfg(test)]
mod tests {
    use super::day_of;

    #[test]
    fn days() {
        assert_eq!(day_of(0), "1970-01-01");
        assert_eq!(day_of(1_765_929_600_000), "2025-12-17");
        assert_eq!(day_of(951_782_400_000), "2000-02-29");
    }
}
