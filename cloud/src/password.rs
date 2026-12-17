//! Username and password sign-in, the pure parts: name and password rules, the argon2id hash, and the failure
//! counter that slows down guessing. No runtime access here, so it is unit-tested with `cargo test`.
//! The hashing itself runs inside the Hub Durable Object (see `hub.rs`), never in a Worker request.

use argon2::password_hash::{PasswordHash, PasswordHasher, PasswordVerifier, SaltString};
use argon2::{Algorithm, Argon2, Params, Version};
use serde::{Deserialize, Serialize};

/// argon2id with the OWASP minimum: 19 MiB, 2 passes, 1 lane.
pub const M_COST: u32 = 19456;
pub const T_COST: u32 = 2;
pub const P_COST: u32 = 1;

pub const MIN_PASSWORD: usize = 8;
pub const MAX_PASSWORD: usize = 128;

/// Wrong guesses a name tolerates before it is slowed down, then one more try per `FAIL_EVERY_MS`.
pub const FAIL_BURST: f64 = 8.0;
pub const FAIL_EVERY_MS: f64 = 120_000.0;

fn argon() -> Argon2<'static> {
    // The constants above are valid, so this cannot fail.
    let params = Params::new(M_COST, T_COST, P_COST, None).expect("argon2 params");
    Argon2::new(Algorithm::Argon2id, Version::V0x13, params)
}

/// `3 to 20 of a-z 0-9 _`, case does not matter. Returns the lower-case form that is stored.
pub fn valid_username(raw: &str) -> Option<String> {
    let u = raw.trim().to_ascii_lowercase();
    let ok = (3..=20).contains(&u.len()) && u.bytes().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'_');
    ok.then_some(u)
}

const COMMON: [&str; 24] = [
    "password", "password1", "password12", "password123", "12345678", "123456789", "1234567890", "12341234", "87654321", "11111111",
    "00000000", "qwerty123", "qwertyui", "qwertyuiop", "iloveyou", "letmein1", "welcome1", "admin123", "abcd1234", "abc12345",
    "a1b2c3d4", "football", "baseball", "monkey123",
];

/// 8 to 128 characters, not the username, not one repeated character, not one of the most common passwords.
pub fn password_ok(password: &str, username: &str) -> bool {
    let n = password.chars().count();
    if !(MIN_PASSWORD..=MAX_PASSWORD).contains(&n) {
        return false;
    }
    let lower = password.to_lowercase();
    let first = password.chars().next();
    !(lower == username || COMMON.contains(&lower.as_str()) || password.chars().all(|c| Some(c) == first))
}

/// PHC string `$argon2id$v=19$m=19456,t=2,p=1$<salt>$<hash>`. `salt` is 16 random bytes.
pub fn hash(password: &str, salt: &[u8]) -> Option<String> {
    let salt = SaltString::encode_b64(salt).ok()?;
    argon().hash_password(password.as_bytes(), &salt).ok().map(|h| h.to_string())
}

/// Checks `password` against a stored PHC string (the comparison inside is constant time). Anything that is not an
/// argon2id string we made ourselves (other algorithm, other cost) is a mismatch, so a bad row cannot make a request
/// expensive.
pub fn verify(password: &str, phc: &str) -> bool {
    let Ok(parsed) = PasswordHash::new(phc) else { return false };
    let ours = parsed.algorithm.as_str() == "argon2id"
        && parsed.params.get_decimal("m") == Some(M_COST)
        && parsed.params.get_decimal("t") == Some(T_COST)
        && parsed.params.get_decimal("p") == Some(P_COST);
    ours && argon().verify_password(password.as_bytes(), &parsed).is_ok()
}

/// What an unknown username is checked against, so it costs the same work as a known one. It is the hash of a random
/// string that is written nowhere.
pub const DUMMY_PHC: &str = "$argon2id$v=19$m=19456,t=2,p=1$B1sDyCwR+kIMY4IFR94SCQ$fJJVXpdwubyI1dOAji046KceD36ZKxTIOpyKi+2ARu0";

/// Failed attempts of one username: a count that drains by one every `FAIL_EVERY_MS`. Kept in the username's own
/// Durable Object storage, so a restart does not hand a guesser a fresh budget.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, Default, PartialEq)]
pub struct Fails {
    pub n: f64,
    pub at: f64,
}

impl Fails {
    pub fn level(&self, now: f64) -> f64 {
        (self.n - (now - self.at).max(0.0) / FAIL_EVERY_MS).max(0.0)
    }
    /// Too many recent failures: the next attempt is refused without looking at the password.
    pub fn blocked(&self, now: f64) -> bool {
        self.level(now) + 1.0 > FAIL_BURST
    }
    pub fn fail(&mut self, now: f64) {
        self.n = self.level(now) + 1.0;
        self.at = now;
    }
    /// How long until the count is back to zero (the stored state can then be dropped).
    pub fn drained_in_ms(&self, now: f64) -> f64 {
        self.level(now) * FAIL_EVERY_MS
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn usernames() {
        assert_eq!(valid_username("  Ana_9 ").as_deref(), Some("ana_9"));
        assert_eq!(valid_username("abc").as_deref(), Some("abc"));
        assert_eq!(valid_username("ab"), None);
        assert_eq!(valid_username(&"a".repeat(21)), None);
        assert!(valid_username(&"a".repeat(20)).is_some());
        for bad in ["a b c", "ana-9", "ana.9", "ana@x", "ана", "a\u{0}bc", "ANA\n"] {
            // trim removes the trailing newline of the last one, which is then a fine name
            if bad == "ANA\n" {
                assert_eq!(valid_username(bad).as_deref(), Some("ana"));
            } else {
                assert_eq!(valid_username(bad), None, "{bad:?}");
            }
        }
    }

    #[test]
    fn password_rules() {
        assert!(password_ok("correct horse", "ana"));
        assert!(password_ok("пароль-длинный", "ana"));
        assert!(!password_ok("short", "ana"));
        assert!(!password_ok(&"x".repeat(129), "ana"));
        assert!(password_ok(&"xy".repeat(64), "ana"));
        assert!(!password_ok("aaaaaaaa", "ana"));
        assert!(!password_ok("Password1", "ana"));
        assert!(!password_ok("anaana12", "anaana12"));
        assert!(!password_ok("12345678", "ana"));
    }

    // The memory cost makes this slow in a debug build; one round trip covers hash, verify and the PHC format.
    #[test]
    fn hash_and_verify() {
        let phc = hash("correct horse", b"0123456789abcdef").unwrap();
        assert!(phc.starts_with("$argon2id$v=19$m=19456,t=2,p=1$"), "{phc}");
        assert!(verify("correct horse", &phc));
        assert!(!verify("correct horsf", &phc));
        assert!(!verify("", &phc));
        let other = hash("correct horse", b"fedcba9876543210").unwrap();
        assert_ne!(phc, other, "a different salt gives a different hash");
        assert!(!verify("x", "garbage"));
        assert!(!verify("x", ""));
        // Another algorithm or cost in the row is refused, not run.
        assert!(!verify("correct horse", &phc.replace("m=19456", "m=65536")));
        assert!(!verify("correct horse", &phc.replace("argon2id", "argon2i")));
    }

    #[test]
    fn the_dummy_hash_is_well_formed_and_costs_the_same() {
        let parsed = PasswordHash::new(DUMMY_PHC).expect("DUMMY_PHC parses");
        assert_eq!(parsed.algorithm.as_str(), "argon2id");
        assert_eq!(parsed.params.get_decimal("m"), Some(M_COST));
        assert_eq!(parsed.params.get_decimal("t"), Some(T_COST));
        assert_eq!(parsed.params.get_decimal("p"), Some(P_COST));
        // It runs the full computation and simply does not match.
        assert!(!verify("anything at all", DUMMY_PHC));
    }

    #[test]
    fn failures_drain_and_block() {
        let mut f = Fails::default();
        let t0 = 1_000_000.0;
        for i in 0..8 {
            assert!(!f.blocked(t0 + i as f64), "attempt {i} is allowed");
            f.fail(t0 + i as f64);
        }
        assert!(f.blocked(t0 + 10.0), "eight misses in a row block the ninth try");
        assert!(f.blocked(t0 + FAIL_EVERY_MS * 0.5));
        assert!(!f.blocked(t0 + FAIL_EVERY_MS * 1.2), "one more try after two minutes");
        f.fail(t0 + FAIL_EVERY_MS * 1.2);
        assert!(f.blocked(t0 + FAIL_EVERY_MS * 1.3));
        // A day later it has drained completely, and the stored state can go.
        assert_eq!(f.level(t0 + 86_400_000.0), 0.0);
        assert!(f.drained_in_ms(t0) > FAIL_EVERY_MS * 7.0);
        assert_eq!(Fails::default().drained_in_ms(t0), 0.0);
    }
}
