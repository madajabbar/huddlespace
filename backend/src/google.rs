//! Login SSO Google (OAuth 2.0 authorization code + PKCE).
//!
//! Alur: `GET /api/auth/google/start` membuat `state` + `nonce` + pasangan
//! PKCE, menyimpannya di server (umur 10 menit, sekali pakai), menaruh
//! `state` di cookie httpOnly, lalu mengalihkan browser ke Google. Callback
//! menukar `code` di endpoint token Google, memverifikasi `id_token`
//! (tanda tangan RS256 terhadap JWKS Google, issuer, audience, expiry,
//! nonce, `email_verified`), lalu app.rs yang memutuskan akunnya.
//!
//! Parameter `hd` hanya petunjuk UX untuk pemilih akun Google dan TIDAK
//! pernah dipakai sebagai penjaga; whitelist domain ditegakkan app.rs dari
//! email terverifikasi di id_token.
//!
//! Penyedia Google di balik trait `GoogleProvider` supaya tes bisa memakai
//! mock tanpa memanggil Google sungguhan.

use std::{
    collections::HashMap,
    future::Future,
    pin::Pin,
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};

use rand_core::{OsRng, RngCore};
use serde::Deserialize;
use sha2::{Digest, Sha256};

use crate::auth;

pub const OAUTH_COOKIE: &str = "gr_google_oauth";
pub const TICKET_COOKIE: &str = "gr_google_daftar";
/// Umur state OAuth + tiket pendaftaran Google (detik).
pub const FLOW_TTL_SECS: u64 = 600;
/// Salah kode undangan sebanyak ini = tiket pendaftaran hangus.
pub const TICKET_MAX_ATTEMPTS: u32 = 5;

const AUTH_URL: &str = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL: &str = "https://oauth2.googleapis.com/token";
const JWKS_URL: &str = "https://www.googleapis.com/oauth2/v3/certs";
const ISSUERS: [&str; 2] = ["https://accounts.google.com", "accounts.google.com"];

/// Konfigurasi SSO dari `.env`. Hanya ada bila ketiganya terisi dan redirect
/// URI masuk akal; kalau tidak, SSO mati bersih (tombol tidak tampil).
#[derive(Clone)]
pub struct GoogleConfig {
    pub client_id: String,
    client_secret: String,
    pub redirect_uri: String,
}

impl std::fmt::Debug for GoogleConfig {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("GoogleConfig")
            .field("client_id", &self.client_id)
            .field("client_secret", &"<disembunyikan>")
            .field("redirect_uri", &self.redirect_uri)
            .finish()
    }
}

impl GoogleConfig {
    pub fn from_parts(
        client_id: Option<String>,
        client_secret: Option<String>,
        redirect_uri: Option<String>,
    ) -> Option<GoogleConfig> {
        let (client_id, client_secret, redirect_uri) =
            match (client_id, client_secret, redirect_uri) {
                (Some(a), Some(b), Some(c)) => (a, b, c),
                _ => return None,
            };
        // Redirect harus https, kecuali localhost untuk pengembangan.
        let ok = redirect_uri.starts_with("https://")
            || redirect_uri.starts_with("http://localhost")
            || redirect_uri.starts_with("http://127.0.0.1");
        if !ok {
            tracing::warn!(
                "GOOGLE_REDIRECT_URI harus https:// (atau http://localhost): SSO Google dimatikan"
            );
            return None;
        }
        Some(GoogleConfig {
            client_id,
            client_secret,
            redirect_uri,
        })
    }
}

/// Identitas terverifikasi dari id_token Google.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct GoogleIdentity {
    pub sub: String,
    /// Email huruf kecil.
    pub email: String,
    pub name: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum GoogleError {
    /// Endpoint token Google menolak / tidak terjangkau.
    TokenExchange(String),
    /// id_token tidak sah (tanda tangan/issuer/audience/expiry/nonce/format).
    InvalidToken(String),
    /// `email_verified` bukan true.
    EmailNotVerified,
}

impl GoogleError {
    /// Kode alasan singkat untuk log audit (tanpa isi token/secret).
    pub fn audit_detail(&self) -> &'static str {
        match self {
            GoogleError::TokenExchange(_) => "tukar_code_gagal",
            GoogleError::InvalidToken(_) => "id_token_tidak_sah",
            GoogleError::EmailNotVerified => "email_belum_terverifikasi",
        }
    }
}

pub type GoogleFuture<'a> =
    Pin<Box<dyn Future<Output = Result<GoogleIdentity, GoogleError>> + Send + 'a>>;

/// Penukar code + verifikator id_token. Implementasi sungguhan memanggil
/// Google; tes menyuntikkan mock lewat `AppState::set_google_provider`.
pub trait GoogleProvider: Send + Sync {
    fn exchange_and_verify<'a>(
        &'a self,
        cfg: &'a GoogleConfig,
        code: &'a str,
        code_verifier: &'a str,
        nonce: &'a str,
    ) -> GoogleFuture<'a>;
}

// ---------- encoding kecil (base64url, persen) ----------

const B64: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

pub fn b64url_encode(data: &[u8]) -> String {
    let mut out = String::with_capacity(data.len().div_ceil(3) * 4);
    for chunk in data.chunks(3) {
        let b = [
            chunk[0],
            *chunk.get(1).unwrap_or(&0),
            *chunk.get(2).unwrap_or(&0),
        ];
        let n = ((b[0] as u32) << 16) | ((b[1] as u32) << 8) | b[2] as u32;
        out.push(B64[(n >> 18) as usize & 63] as char);
        out.push(B64[(n >> 12) as usize & 63] as char);
        if chunk.len() > 1 {
            out.push(B64[(n >> 6) as usize & 63] as char);
        }
        if chunk.len() > 2 {
            out.push(B64[n as usize & 63] as char);
        }
    }
    out
}

pub fn b64url_decode(s: &str) -> Option<Vec<u8>> {
    let mut vals = Vec::with_capacity(s.len());
    for c in s.bytes() {
        if c == b'=' {
            break;
        }
        vals.push(B64.iter().position(|&x| x == c)? as u32);
    }
    let mut out = Vec::with_capacity(vals.len() * 3 / 4);
    for chunk in vals.chunks(4) {
        if chunk.len() == 1 {
            return None;
        }
        let mut n = 0u32;
        for (i, v) in chunk.iter().enumerate() {
            n |= v << (18 - 6 * i);
        }
        out.push((n >> 16) as u8);
        if chunk.len() > 2 {
            out.push((n >> 8) as u8);
        }
        if chunk.len() > 3 {
            out.push(n as u8);
        }
    }
    Some(out)
}

fn percent_encode(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(b as char)
            }
            _ => out.push_str(&format!("%{b:02X}")),
        }
    }
    out
}

fn random_b64url(bytes: usize) -> String {
    let mut b = vec![0u8; bytes];
    OsRng.fill_bytes(&mut b);
    b64url_encode(&b)
}

// ---------- state OAuth (server-side, sekali pakai) ----------

struct Pending {
    nonce: String,
    code_verifier: String,
    expires: Instant,
}

/// State yang sedang berjalan, dikunci hash SHA-256 dari state (state mentah
/// hanya ada di cookie httpOnly + URL Google).
#[derive(Default)]
pub struct PendingFlows {
    inner: Mutex<HashMap<String, Pending>>,
}

pub struct StartedFlow {
    pub state: String,
    pub nonce: String,
    pub code_challenge: String,
}

impl PendingFlows {
    /// Buat state/nonce/PKCE baru. Mengembalikan yang perlu dikirim ke Google.
    pub fn start(&self) -> StartedFlow {
        let state = random_b64url(32);
        let nonce = random_b64url(32);
        let code_verifier = random_b64url(48);
        let code_challenge = b64url_encode(&Sha256::digest(code_verifier.as_bytes()));
        let mut m = self.inner.lock().unwrap_or_else(|p| p.into_inner());
        let now = Instant::now();
        m.retain(|_, p| p.expires > now);
        m.insert(
            auth::token_hash(&state),
            Pending {
                nonce: nonce.clone(),
                code_verifier,
                expires: now + Duration::from_secs(FLOW_TTL_SECS),
            },
        );
        StartedFlow {
            state,
            nonce,
            code_challenge,
        }
    }

    /// Ambil + hanguskan state. `None` = state salah/kedaluwarsa/sudah dipakai.
    pub fn take(&self, state: &str) -> Option<(String, String)> {
        let mut m = self.inner.lock().unwrap_or_else(|p| p.into_inner());
        let p = m.remove(&auth::token_hash(state))?;
        if p.expires <= Instant::now() {
            return None;
        }
        Some((p.nonce, p.code_verifier))
    }
}

// ---------- tiket pendaftaran akun Google baru ----------

struct Ticket {
    identity: GoogleIdentity,
    attempts: u32,
    expires: Instant,
}

/// Akun Google sah yang belum terdaftar: menunggu kode undangan kantor.
/// Tiket di cookie httpOnly, isinya (sub/email/nama) hanya di server.
#[derive(Default)]
pub struct RegistrationTickets {
    inner: Mutex<HashMap<String, Ticket>>,
}

impl RegistrationTickets {
    pub fn create(&self, identity: GoogleIdentity) -> String {
        let token = auth::new_session_token();
        let mut m = self.inner.lock().unwrap_or_else(|p| p.into_inner());
        let now = Instant::now();
        m.retain(|_, t| t.expires > now);
        m.insert(
            auth::token_hash(&token),
            Ticket {
                identity,
                attempts: 0,
                expires: now + Duration::from_secs(FLOW_TTL_SECS),
            },
        );
        token
    }

    pub fn peek(&self, token: &str) -> Option<GoogleIdentity> {
        let m = self.inner.lock().unwrap_or_else(|p| p.into_inner());
        m.get(&auth::token_hash(token))
            .filter(|t| t.expires > Instant::now())
            .map(|t| t.identity.clone())
    }

    /// Catat satu percobaan kode undangan salah. Tiket hangus setelah
    /// `TICKET_MAX_ATTEMPTS` kali salah.
    pub fn wrong_attempt(&self, token: &str) {
        let mut m = self.inner.lock().unwrap_or_else(|p| p.into_inner());
        let key = auth::token_hash(token);
        if let Some(t) = m.get_mut(&key) {
            t.attempts += 1;
            if t.attempts >= TICKET_MAX_ATTEMPTS {
                m.remove(&key);
            }
        }
    }

    pub fn consume(&self, token: &str) -> Option<GoogleIdentity> {
        let mut m = self.inner.lock().unwrap_or_else(|p| p.into_inner());
        let t = m.remove(&auth::token_hash(token))?;
        if t.expires <= Instant::now() {
            return None;
        }
        Some(t.identity)
    }
}

// ---------- URL otorisasi + cookie ----------

/// URL halaman login Google. `hd_hint` hanya petunjuk pemilih akun (domain
/// tunggal dari whitelist), bukan penjaga.
pub fn auth_url(cfg: &GoogleConfig, flow: &StartedFlow, hd_hint: Option<&str>) -> String {
    let mut q = vec![
        ("client_id", cfg.client_id.as_str()),
        ("redirect_uri", cfg.redirect_uri.as_str()),
        ("response_type", "code"),
        ("scope", "openid email profile"),
        ("state", flow.state.as_str()),
        ("nonce", flow.nonce.as_str()),
        ("code_challenge", flow.code_challenge.as_str()),
        ("code_challenge_method", "S256"),
        ("prompt", "select_account"),
    ];
    if let Some(hd) = hd_hint {
        q.push(("hd", hd));
    }
    let qs: Vec<String> = q
        .iter()
        .map(|(k, v)| format!("{k}={}", percent_encode(v)))
        .collect();
    format!("{AUTH_URL}?{}", qs.join("&"))
}

fn cookie(name: &str, value: &str, max_age: u64, secure: bool) -> String {
    format!(
        "{name}={value}; Path=/; HttpOnly; SameSite=Lax; Max-Age={max_age}{}",
        if secure { "; Secure" } else { "" }
    )
}

pub fn oauth_cookie(state: &str, secure: bool) -> String {
    cookie(OAUTH_COOKIE, state, FLOW_TTL_SECS, secure)
}

pub fn clear_oauth_cookie(secure: bool) -> String {
    cookie(OAUTH_COOKIE, "", 0, secure)
}

pub fn ticket_cookie(token: &str, secure: bool) -> String {
    cookie(TICKET_COOKIE, token, FLOW_TTL_SECS, secure)
}

pub fn clear_ticket_cookie(secure: bool) -> String {
    cookie(TICKET_COOKIE, "", 0, secure)
}

/// Ambil nilai cookie bernama `name` dari header `Cookie`.
pub fn read_cookie(header: &str, name: &str) -> Option<String> {
    header
        .split(';')
        .filter_map(|kv| kv.trim().split_once('='))
        .find(|(k, _)| *k == name)
        .map(|(_, v)| v.to_string())
        .filter(|v| !v.is_empty())
}

/// URL redirect balik ke halaman login dengan pesan galat Bahasa Indonesia.
pub fn error_redirect(msg: &str) -> String {
    format!("/?google_error={}", percent_encode(msg))
}

// ---------- username / nama tampilan dari akun Google ----------

/// Kandidat username ke-`n` dari bagian lokal email: huruf kecil, karakter
/// di luar `[a-z0-9._-]` jadi titik, titik beruntun diringkas, 3-24 karakter.
/// `n = 0` tanpa suffix; `n >= 1` suffix angka mulai 2 (`budi`, `budi2`, ...).
pub fn username_candidate(email: &str, n: u32) -> String {
    let local = email.split('@').next().unwrap_or("").to_lowercase();
    let mut base = String::new();
    for c in local.chars() {
        let c = if c.is_ascii_alphanumeric() || c == '_' || c == '-' {
            c
        } else {
            '.'
        };
        if c == '.' && (base.is_empty() || base.ends_with('.')) {
            continue;
        }
        base.push(c);
    }
    while base.ends_with('.') {
        base.pop();
    }
    if base.is_empty() {
        base = "pengguna".into();
    }
    let suffix = if n == 0 {
        String::new()
    } else {
        (n + 1).to_string()
    };
    let max_base = 24usize.saturating_sub(suffix.len());
    let mut base: String = base.chars().take(max_base).collect();
    while base.ends_with('.') {
        base.pop();
    }
    // Username minimal 3 karakter: tambal dengan angka bila terlalu pendek.
    let mut candidate = format!("{base}{suffix}");
    while candidate.chars().count() < 3 {
        candidate.push('1');
    }
    candidate
}

/// Nama tampilan dari Google: buang karakter kontrol, potong 32 karakter,
/// cadangan bagian lokal email.
pub fn display_name(name: Option<&str>, email: &str) -> String {
    let cleaned: String = name
        .unwrap_or("")
        .chars()
        .filter(|c| !c.is_control())
        .collect();
    let trimmed = cleaned.trim();
    let fallback = email.split('@').next().unwrap_or("Pengguna");
    let chosen = if trimmed.is_empty() {
        fallback
    } else {
        trimmed
    };
    let out: String = chosen.chars().take(32).collect();
    let out = out.trim().to_string();
    if out.is_empty() {
        "Pengguna".into()
    } else {
        out
    }
}

// ---------- verifikasi id_token ----------

#[derive(Debug, Clone, Deserialize)]
pub struct Jwk {
    pub kid: String,
    pub n: String,
    pub e: String,
}

#[derive(Deserialize)]
struct Jwks {
    keys: Vec<Jwk>,
}

#[derive(Debug, Deserialize)]
struct Claims {
    iss: String,
    aud: String,
    sub: String,
    email: Option<String>,
    email_verified: Option<serde_json::Value>,
    name: Option<String>,
    nonce: Option<String>,
    exp: i64,
}

fn invalid(msg: &str) -> GoogleError {
    GoogleError::InvalidToken(msg.into())
}

/// Periksa isi klaim id_token (tanpa tanda tangan; dipisah supaya bisa dites).
fn validate_claims(
    claims: Claims,
    cfg: &GoogleConfig,
    nonce: &str,
    now_secs: i64,
) -> Result<GoogleIdentity, GoogleError> {
    if !ISSUERS.contains(&claims.iss.as_str()) {
        return Err(invalid("issuer bukan Google"));
    }
    if claims.aud != cfg.client_id {
        return Err(invalid("audience bukan client id HuddleSpace"));
    }
    if claims.exp <= now_secs {
        return Err(invalid("id_token kedaluwarsa"));
    }
    if claims.nonce.as_deref() != Some(nonce) {
        return Err(invalid("nonce tidak cocok"));
    }
    let verified = match &claims.email_verified {
        Some(serde_json::Value::Bool(true)) => true,
        Some(serde_json::Value::String(s)) => s == "true",
        _ => false,
    };
    if !verified {
        return Err(GoogleError::EmailNotVerified);
    }
    let email = claims
        .email
        .map(|e| e.trim().to_lowercase())
        .filter(|e| e.contains('@'))
        .ok_or_else(|| invalid("email tidak ada di id_token"))?;
    if claims.sub.is_empty() {
        return Err(invalid("sub kosong"));
    }
    Ok(GoogleIdentity {
        sub: claims.sub,
        email,
        name: claims.name,
    })
}

/// Verifikasi penuh id_token: format JWT, alg RS256, tanda tangan terhadap
/// kunci JWKS berkid sama, lalu klaimnya.
pub fn verify_id_token(
    token: &str,
    cfg: &GoogleConfig,
    nonce: &str,
    jwks: &[Jwk],
    now_secs: i64,
) -> Result<GoogleIdentity, GoogleError> {
    let mut parts = token.split('.');
    let (Some(header_b64), Some(payload_b64), Some(sig_b64), None) =
        (parts.next(), parts.next(), parts.next(), parts.next())
    else {
        return Err(invalid("format JWT salah"));
    };
    let header: serde_json::Value = b64url_decode(header_b64)
        .and_then(|b| serde_json::from_slice(&b).ok())
        .ok_or_else(|| invalid("header JWT tidak terbaca"))?;
    if header.get("alg").and_then(|v| v.as_str()) != Some("RS256") {
        return Err(invalid("alg bukan RS256"));
    }
    let kid = header
        .get("kid")
        .and_then(|v| v.as_str())
        .ok_or_else(|| invalid("kid tidak ada"))?;
    let jwk = jwks
        .iter()
        .find(|k| k.kid == kid)
        .ok_or_else(|| invalid("kid tidak dikenal"))?;
    let n = b64url_decode(&jwk.n).ok_or_else(|| invalid("kunci JWKS rusak"))?;
    let e = b64url_decode(&jwk.e).ok_or_else(|| invalid("kunci JWKS rusak"))?;
    let sig = b64url_decode(sig_b64).ok_or_else(|| invalid("tanda tangan rusak"))?;
    let signed = format!("{header_b64}.{payload_b64}");
    ring::signature::RsaPublicKeyComponents { n: &n, e: &e }
        .verify(
            &ring::signature::RSA_PKCS1_2048_8192_SHA256,
            signed.as_bytes(),
            &sig,
        )
        .map_err(|_| invalid("tanda tangan tidak sah"))?;
    let claims: Claims = b64url_decode(payload_b64)
        .and_then(|b| serde_json::from_slice(&b).ok())
        .ok_or_else(|| invalid("klaim JWT tidak terbaca"))?;
    validate_claims(claims, cfg, nonce, now_secs)
}

// ---------- penyedia sungguhan (Google) ----------

/// Penyedia produksi: tukar code di Google + verifikasi id_token dengan JWKS
/// Google (di-cache 1 jam; kid tak dikenal = ambil ulang sekali).
type JwksCache = Arc<Mutex<Option<(Instant, Vec<Jwk>)>>>;

#[derive(Clone)]
pub struct RealGoogleProvider {
    jwks_cache: JwksCache,
}

impl Default for RealGoogleProvider {
    fn default() -> Self {
        RealGoogleProvider {
            jwks_cache: Arc::new(Mutex::new(None)),
        }
    }
}

fn http_agent() -> ureq::Agent {
    ureq::Agent::config_builder()
        .timeout_global(Some(Duration::from_secs(15)))
        .build()
        .into()
}

impl RealGoogleProvider {
    fn jwks(&self, force_refresh: bool) -> Result<Vec<Jwk>, GoogleError> {
        {
            let cache = self.jwks_cache.lock().unwrap_or_else(|p| p.into_inner());
            if !force_refresh
                && let Some((at, keys)) = &*cache
                && at.elapsed() < Duration::from_secs(3600)
            {
                return Ok(keys.clone());
            }
        }
        let mut res = http_agent()
            .get(JWKS_URL)
            .call()
            .map_err(|e| GoogleError::TokenExchange(format!("ambil JWKS gagal: {e}")))?;
        let jwks: Jwks = res
            .body_mut()
            .read_json()
            .map_err(|e| GoogleError::TokenExchange(format!("JWKS tidak terbaca: {e}")))?;
        let mut cache = self.jwks_cache.lock().unwrap_or_else(|p| p.into_inner());
        *cache = Some((Instant::now(), jwks.keys.clone()));
        Ok(jwks.keys)
    }

    fn exchange_blocking(
        &self,
        cfg: &GoogleConfig,
        code: &str,
        code_verifier: &str,
        nonce: &str,
    ) -> Result<GoogleIdentity, GoogleError> {
        let form = [
            ("code", code),
            ("client_id", cfg.client_id.as_str()),
            ("client_secret", cfg.client_secret.as_str()),
            ("redirect_uri", cfg.redirect_uri.as_str()),
            ("grant_type", "authorization_code"),
            ("code_verifier", code_verifier),
        ];
        let mut res = http_agent()
            .post(TOKEN_URL)
            .send_form(form)
            .map_err(|e| GoogleError::TokenExchange(format!("tukar code ditolak: {e}")))?;
        let body: serde_json::Value = res
            .body_mut()
            .read_json()
            .map_err(|e| GoogleError::TokenExchange(format!("respons token rusak: {e}")))?;
        let id_token = body
            .get("id_token")
            .and_then(|v| v.as_str())
            .ok_or_else(|| GoogleError::TokenExchange("respons tanpa id_token".into()))?;
        let now = crate::db::now_secs();
        match verify_id_token(id_token, cfg, nonce, &self.jwks(false)?, now) {
            Err(GoogleError::InvalidToken(m)) if m == "kid tidak dikenal" => {
                // Google baru merotasi kunci: ambil JWKS segar, coba sekali lagi.
                verify_id_token(id_token, cfg, nonce, &self.jwks(true)?, now)
            }
            other => other,
        }
    }
}

impl GoogleProvider for RealGoogleProvider {
    fn exchange_and_verify<'a>(
        &'a self,
        cfg: &'a GoogleConfig,
        code: &'a str,
        code_verifier: &'a str,
        nonce: &'a str,
    ) -> GoogleFuture<'a> {
        Box::pin(async move {
            let cfg = cfg.clone();
            let code = code.to_string();
            let verifier = code_verifier.to_string();
            let nonce = nonce.to_string();
            // ureq sinkron: jalankan di thread blocking (cache JWKS berbagi Arc).
            let provider = self.clone();
            tokio::task::spawn_blocking(move || {
                provider.exchange_blocking(&cfg, &code, &verifier, &nonce)
            })
            .await
            .map_err(|e| GoogleError::TokenExchange(format!("tugas tukar code gagal: {e}")))?
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn cfg() -> GoogleConfig {
        GoogleConfig::from_parts(
            Some("client-tes".into()),
            Some("secret-tes".into()),
            Some("https://huddlespace.drife.delivery/api/auth/google/callback".into()),
        )
        .unwrap()
    }

    #[test]
    fn config_needs_all_three_and_https_redirect() {
        assert!(GoogleConfig::from_parts(None, None, None).is_none());
        assert!(
            GoogleConfig::from_parts(Some("a".into()), None, Some("https://x.test/cb".into()))
                .is_none(),
            "tidak lengkap = mati"
        );
        assert!(
            GoogleConfig::from_parts(
                Some("a".into()),
                Some("b".into()),
                Some("http://kantor.test/cb".into())
            )
            .is_none(),
            "http non-localhost ditolak"
        );
        assert!(
            GoogleConfig::from_parts(
                Some("a".into()),
                Some("b".into()),
                Some("http://localhost:8788/api/auth/google/callback".into())
            )
            .is_some()
        );
        assert!(
            !format!("{:?}", cfg()).contains("secret-tes"),
            "secret tidak di Debug"
        );
    }

    #[test]
    fn b64url_roundtrip() {
        for data in [&b""[..], b"a", b"ab", b"abc", b"abcd", &[0xff, 0x00, 0xfe]] {
            assert_eq!(b64url_decode(&b64url_encode(data)).unwrap(), data);
        }
        assert_eq!(b64url_decode("bukan base64!"), None);
    }

    #[test]
    fn username_candidates_sanitize_and_suffix() {
        assert_eq!(
            username_candidate("Budi.Santoso@kantor.test", 0),
            "budi.santoso"
        );
        assert_eq!(
            username_candidate("budi+promo@kantor.test", 0),
            "budi.promo"
        );
        assert_eq!(username_candidate("budi@kantor.test", 1), "budi2");
        assert_eq!(username_candidate("budi@kantor.test", 2), "budi3");
        assert_eq!(username_candidate("ab@kantor.test", 0), "ab1");
        assert_eq!(username_candidate("...@kantor.test", 0), "pengguna");
        let long = username_candidate("nama.yang.sangat.panjang.sekali@kantor.test", 1);
        assert!(long.chars().count() <= 24 && long.ends_with('2'), "{long}");
        assert!(auth::validate_username(&long).is_ok());
    }

    #[test]
    fn pending_flow_is_single_use() {
        let flows = PendingFlows::default();
        let f = flows.start();
        assert_eq!(f.code_challenge.len(), 43, "SHA-256 base64url");
        assert!(flows.take("state-salah").is_none());
        let (nonce, verifier) = flows.take(&f.state).expect("state sah");
        assert_eq!(nonce, f.nonce);
        assert_eq!(
            b64url_encode(&Sha256::digest(verifier.as_bytes())),
            f.code_challenge,
            "PKCE S256"
        );
        assert!(flows.take(&f.state).is_none(), "sekali pakai");
    }

    #[test]
    fn ticket_burns_after_wrong_attempts() {
        let tickets = RegistrationTickets::default();
        let id = GoogleIdentity {
            sub: "s1".into(),
            email: "a@kantor.test".into(),
            name: None,
        };
        let token = tickets.create(id.clone());
        assert_eq!(tickets.peek(&token), Some(id.clone()));
        for _ in 0..TICKET_MAX_ATTEMPTS {
            tickets.wrong_attempt(&token);
        }
        assert_eq!(tickets.peek(&token), None, "hangus setelah batas salah");
        let token2 = tickets.create(id.clone());
        assert_eq!(tickets.consume(&token2), Some(id));
        assert_eq!(tickets.consume(&token2), None, "sekali pakai");
    }

    // Vektor tes RSA-2048 yang dibuat khusus untuk tes ini (kunci privatnya
    // sudah dibuang; token hanya sah untuk client-tes/nonce-tes di bawah).
    const TEST_N: &str = concat!(
        "wcATR_JgcKv6ZD7o9ybqC0ODD19yOMtabEO-m2UBLY6yvzlGKJCZWRqCUbPZaias",
        "ifVfvALVhJuJAbukxz7yeO4tgLs1Pwnz1R2wuQmIWtQ_WsV1b7_oS-XjwWiDKFJR",
        "fKI6M3v3KkXix8NUamm6uWbNBmOXZ7ZIHQkqT9a31q4XES-UYZCaNxUhtC2zLpRE",
        "cu2a9rsM2wMYklWrfDl2jB8AqCDq0HmOpLj3N7tcSZVFiz_2T5oBlG6WEcjWjb0v",
        "8LGj_MBXuDbkybnhilmwu-0f4_Ny01ly7m3kMHowecfEpDHbNFGPVQT8CV8YIyZu",
        "l853EnFwmxf1ZNOyVZkYQQ"
    );
    const TEST_TOKEN: &str = concat!(
        "eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCIsImtpZCI6InRlcy0xIn0.eyJpc3Mi",
        "OiJodHRwczovL2FjY291bnRzLmdvb2dsZS5jb20iLCJhdWQiOiJjbGllbnQtdGVz",
        "Iiwic3ViIjoic3ViLXRlcy0xMjMiLCJlbWFpbCI6IkJ1ZGlAS2FudG9yLlRlc3Qi",
        "LCJlbWFpbF92ZXJpZmllZCI6dHJ1ZSwibmFtZSI6IkJ1ZGkgU2FudG9zbyIsIm5v",
        "bmNlIjoibm9uY2UtdGVzIiwiZXhwIjo0MTAyNDQ0ODAwLCJpYXQiOjE3MDAwMDAw",
        "MDB9.l_GYVHb-cKrwHhfuV7TSPcy0QKVaZnrjht_KVt6LxNuEsFobzTxMxxyWIV4",
        "VvjKiPQQ3XN7CqN86p70mxOMHS5YKIqfefUVjfidKczXkj5UwfHzVT2VW7NGihUc",
        "nVw-LJrMrmIZQU4lN9MIbC2F2Lop4ZxI0pzxUT-Amr5f9VLQjlwqsElVWO9057k8",
        "SIC_CF9C9Q8ui5dwOE_OpXDZLes23irTKea17kYEn7PZQVYqqsMI4h3bsOoVzsMb",
        "aX36F1tv-fz7NJReVLzxskwr_VGWuYDBO-ZmqHz6Pqij6K9afZtM_w63xwyf6uSf",
        "YsQ982Sor_cPx70CpknWVX5m7uw"
    );

    fn test_jwks() -> Vec<Jwk> {
        vec![Jwk {
            kid: "tes-1".into(),
            n: TEST_N.into(),
            e: "AQAB".into(),
        }]
    }

    #[test]
    fn id_token_signature_and_claims_verified() {
        let id = verify_id_token(TEST_TOKEN, &cfg(), "nonce-tes", &test_jwks(), 1_800_000_000)
            .expect("token sah");
        assert_eq!(id.sub, "sub-tes-123");
        assert_eq!(id.email, "budi@kantor.test", "email huruf kecil");
        assert_eq!(id.name.as_deref(), Some("Budi Santoso"));
        // Tanda tangan diubah satu karakter = ditolak.
        let mut bad = TEST_TOKEN.to_string();
        bad.replace_range(bad.len() - 2..bad.len() - 1, "A");
        assert!(matches!(
            verify_id_token(&bad, &cfg(), "nonce-tes", &test_jwks(), 1_800_000_000),
            Err(GoogleError::InvalidToken(_))
        ));
        // Nonce salah + kedaluwarsa ditolak.
        assert!(
            verify_id_token(
                TEST_TOKEN,
                &cfg(),
                "nonce-lain",
                &test_jwks(),
                1_800_000_000
            )
            .is_err()
        );
        assert!(
            verify_id_token(TEST_TOKEN, &cfg(), "nonce-tes", &test_jwks(), 4_200_000_000).is_err()
        );
        // kid tak dikenal ditolak.
        assert!(verify_id_token(TEST_TOKEN, &cfg(), "nonce-tes", &[], 1_800_000_000).is_err());
    }

    fn claims() -> Claims {
        Claims {
            iss: "https://accounts.google.com".into(),
            aud: "client-tes".into(),
            sub: "s1".into(),
            email: Some("a@kantor.test".into()),
            email_verified: Some(serde_json::json!(true)),
            name: None,
            nonce: Some("n1".into()),
            exp: 2_000_000_000,
        }
    }

    #[test]
    fn claims_reject_wrong_audience_issuer_and_unverified_email() {
        let now = 1_800_000_000;
        assert!(validate_claims(claims(), &cfg(), "n1", now).is_ok());
        let mut c = claims();
        c.aud = "client-lain".into();
        assert!(matches!(
            validate_claims(c, &cfg(), "n1", now),
            Err(GoogleError::InvalidToken(_))
        ));
        let mut c = claims();
        c.iss = "https://penipu.test".into();
        assert!(validate_claims(c, &cfg(), "n1", now).is_err());
        let mut c = claims();
        c.email_verified = Some(serde_json::json!(false));
        assert_eq!(
            validate_claims(c, &cfg(), "n1", now),
            Err(GoogleError::EmailNotVerified)
        );
        let mut c = claims();
        c.email_verified = None;
        assert_eq!(
            validate_claims(c, &cfg(), "n1", now),
            Err(GoogleError::EmailNotVerified)
        );
    }

    #[test]
    fn auth_url_has_pkce_state_nonce_and_hd_hint() {
        let flows = PendingFlows::default();
        let f = flows.start();
        let url = auth_url(&cfg(), &f, Some("kantor.test"));
        assert!(url.starts_with("https://accounts.google.com/o/oauth2/v2/auth?"));
        assert!(url.contains("code_challenge_method=S256"));
        assert!(url.contains(&format!("state={}", f.state)));
        assert!(url.contains("scope=openid%20email%20profile"));
        assert!(url.contains("hd=kantor.test"));
        assert!(url.contains(
            "redirect_uri=https%3A%2F%2Fhuddlespace.drife.delivery%2Fapi%2Fauth%2Fgoogle%2Fcallback"
        ));
    }
}
