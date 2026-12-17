//! Akun lokal: hash argon2, token sesi acak (yang disimpan hanya hash SHA-256-nya),
//! validasi input, pembatas percobaan login.

use std::{
    collections::HashMap,
    sync::{Mutex, OnceLock},
    time::{Duration, Instant},
};

use argon2::{Argon2, PasswordHash, PasswordHasher, PasswordVerifier, password_hash::SaltString};
use rand_core::{OsRng, RngCore};
use sha2::{Digest, Sha256};

pub const SESSION_COOKIE: &str = "gr_session";
pub const SESSION_TTL_SECS: i64 = 30 * 24 * 3600;

pub fn hash_password(password: &str) -> Result<String, String> {
    let salt = SaltString::generate(&mut OsRng);
    Argon2::default()
        .hash_password(password.as_bytes(), &salt)
        .map(|h| h.to_string())
        .map_err(|e| e.to_string())
}

pub fn verify_password(password: &str, hash: &str) -> bool {
    PasswordHash::new(hash).is_ok_and(|h| {
        Argon2::default()
            .verify_password(password.as_bytes(), &h)
            .is_ok()
    })
}

/// Verifikasi tiruan saat username tidak ada, supaya waktu respons serupa
/// (mempersulit menebak username mana yang terdaftar).
pub fn dummy_verify(password: &str) {
    static DUMMY: OnceLock<String> = OnceLock::new();
    let h = DUMMY.get_or_init(|| hash_password("tidak-dipakai-sama-sekali").unwrap_or_default());
    let _ = verify_password(password, h);
}

pub fn new_session_token() -> String {
    let mut b = [0u8; 32];
    OsRng.fill_bytes(&mut b);
    hex::encode(b)
}

pub fn token_hash(token: &str) -> String {
    hex::encode(Sha256::digest(token.as_bytes()))
}

/// Bandingkan kode undangan tanpa bocoran waktu (bandingkan digest, panjang tetap).
pub fn invite_matches(given: &str, expected: &str) -> bool {
    let a = Sha256::digest(given.trim().as_bytes());
    let b = Sha256::digest(expected.as_bytes());
    a.iter()
        .zip(b.iter())
        .fold(0u8, |acc, (x, y)| acc | (x ^ y))
        == 0
}

pub fn validate_username(u: &str) -> Result<(), &'static str> {
    let ok_len = (3..=24).contains(&u.chars().count());
    let ok_chars = u
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '.' || c == '-');
    if ok_len && ok_chars {
        Ok(())
    } else {
        Err("username 3–24 karakter: huruf, angka, titik, minus, garis bawah")
    }
}

pub fn validate_display_name(n: &str) -> Result<(), &'static str> {
    let len = n.chars().count();
    if (1..=32).contains(&len) && !n.chars().any(|c| c.is_control()) {
        Ok(())
    } else {
        Err("nama tampilan 1–32 karakter")
    }
}

pub fn validate_password(p: &str) -> Result<(), &'static str> {
    if (8..=128).contains(&p.chars().count()) {
        Ok(())
    } else {
        Err("password minimal 8 karakter")
    }
}

pub fn session_cookie(token: &str, secure: bool) -> String {
    format!(
        "{SESSION_COOKIE}={token}; Path=/; HttpOnly; SameSite=Lax; Max-Age={SESSION_TTL_SECS}{}",
        if secure { "; Secure" } else { "" }
    )
}

pub fn clear_cookie(secure: bool) -> String {
    format!(
        "{SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0{}",
        if secure { "; Secure" } else { "" }
    )
}

/// Ambil nilai cookie sesi dari header `Cookie`.
pub fn read_session_cookie(header: &str) -> Option<String> {
    header
        .split(';')
        .filter_map(|kv| kv.trim().split_once('='))
        .find(|(k, _)| *k == SESSION_COOKIE)
        .map(|(_, v)| v.to_string())
        .filter(|v| !v.is_empty())
}

/// Batasi percobaan login gagal per username (di memori).
#[derive(Default)]
pub struct LoginLimiter {
    fails: Mutex<HashMap<String, (u32, Instant)>>,
}

const MAX_FAILS: u32 = 5;
const FAIL_WINDOW: Duration = Duration::from_secs(10 * 60);

impl LoginLimiter {
    pub fn is_blocked(&self, user: &str, now: Instant) -> bool {
        let m = self.fails.lock().unwrap_or_else(|p| p.into_inner());
        m.get(&user.to_lowercase())
            .is_some_and(|(n, t)| *n >= MAX_FAILS && now.duration_since(*t) < FAIL_WINDOW)
    }
    pub fn fail(&self, user: &str, now: Instant) {
        let mut m = self.fails.lock().unwrap_or_else(|p| p.into_inner());
        let e = m.entry(user.to_lowercase()).or_insert((0, now));
        if now.duration_since(e.1) >= FAIL_WINDOW {
            *e = (0, now);
        }
        e.0 += 1;
    }
    pub fn success(&self, user: &str) {
        self.fails
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .remove(&user.to_lowercase());
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn password_hash_roundtrip() {
        let h = hash_password("rahasia-sekali").unwrap();
        assert!(h.starts_with("$argon2id$"));
        assert!(verify_password("rahasia-sekali", &h));
        assert!(!verify_password("salah", &h));
        assert!(!verify_password("x", "bukan-hash"));
    }

    #[test]
    fn invite_compare() {
        assert!(invite_matches(" kode-ku ", "kode-ku"));
        assert!(!invite_matches("kode", "kode-ku"));
    }

    #[test]
    fn tokens_are_random_and_hashed() {
        let a = new_session_token();
        let b = new_session_token();
        assert_ne!(a, b);
        assert_eq!(a.len(), 64);
        assert_ne!(token_hash(&a), a);
    }

    #[test]
    fn cookie_parsing_and_flags() {
        assert_eq!(
            read_session_cookie("a=1; gr_session=abc; b=2").as_deref(),
            Some("abc")
        );
        assert_eq!(read_session_cookie("gr_session="), None);
        assert!(session_cookie("t", true).contains("Secure"));
        assert!(session_cookie("t", false).contains("HttpOnly"));
    }

    #[test]
    fn input_validation() {
        assert!(validate_username("mada_22").is_ok());
        assert!(validate_username("ab").is_err());
        assert!(validate_username("nama spasi").is_err());
        assert!(validate_display_name("Mada 🌙").is_ok());
        assert!(validate_display_name("").is_err());
        assert!(validate_password("1234567").is_err());
    }

    #[test]
    fn limiter_blocks_after_repeated_failures() {
        let l = LoginLimiter::default();
        let t = Instant::now();
        for _ in 0..MAX_FAILS {
            assert!(!l.is_blocked("Mada", t));
            l.fail("Mada", t);
        }
        assert!(l.is_blocked("mada", t));
        assert!(!l.is_blocked("mada", t + FAIL_WINDOW));
        l.success("MADA");
        assert!(!l.is_blocked("mada", t));
    }
}
