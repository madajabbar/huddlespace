//! Router Axum: API REST (auth, avatar, admin), WebSocket presence, dan file
//! statis frontend (satu proses, satu port).

use std::{
    collections::{HashMap, VecDeque},
    net::SocketAddr,
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};

use axum::{
    Json, Router,
    body::{Body, Bytes},
    extract::{
        ConnectInfo, FromRequestParts, Path, Query, Request, State, WebSocketUpgrade,
        ws::{Message, WebSocket},
    },
    http::{HeaderMap, HeaderValue, StatusCode, header, request::Parts},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::{get, post, put},
};
use futures_util::{SinkExt, StreamExt};
use serde::Deserialize;
use serde_json::json;
use tokio::sync::Notify;
use tower_http::{
    services::{ServeDir, ServeFile},
    set_header::SetResponseHeaderLayer,
};

use crate::{
    attendance, attendance_xlsx, audit,
    auth::{self, LoginLimiter, RateLimiter},
    avatar::Avatar,
    brand,
    config::Config,
    db::{CreateUserError, Db, EmailError, SetAdminError, UserRow},
    google::{GoogleProvider, PendingFlows, RealGoogleProvider, RegistrationTickets},
    hub::{GridError, Hub, JoinInfo, Outbox},
    mail::{self, Mailer},
    model,
    protocol::{ClientMsg, ServerMsg},
    space::PlayerId,
    world::WorldDef,
};

/// Pesan WS terbesar (SDP WebRTC dengan kamera + layar bisa > 16 KB).
const WS_MAX_MESSAGE: usize = 64 * 1024;
/// Foto wajah: maks 2 MB (klien sudah mengompres ke JPEG kecil).
pub const PHOTO_MAX_BYTES: usize = 2 * 1024 * 1024;
pub const BODY_AVATAR_MAX_BYTES: usize = 4 * 1024 * 1024;
pub const MEDIASHARE_IMAGE_MAX_BYTES: usize = 5 * 1024 * 1024;
/// Avatar 3D GLB/VRM: maks 50 MB sebelum optimasi server.
pub const MODEL_AVATAR_MAX_BYTES: usize = 50 * 1024 * 1024;

/// Kapasitas antrean keluar per koneksi. Pesan gerak basi boleh dibuang/
/// digabung; pesan penting tidak pernah dibuang diam-diam (lihat Outbound).
const OUTBOUND_CAPACITY: usize = 256;

#[derive(Debug)]
struct QueuedMsg {
    text: Arc<str>,
    /// `Some(id)` untuk pesan gerak pemain itu: boleh digabung/dibuang basi.
    move_of: Option<PlayerId>,
    kicked: bool,
}

#[derive(Debug, Default)]
struct OutboundInner {
    queue: VecDeque<QueuedMsg>,
    /// Antrean penuh pesan penting: koneksi ditutup supaya klien tersambung
    /// ulang dan sinkron dari Welcome, bukan kehilangan chat/sinyal diam-diam.
    overflow: bool,
    closed: bool,
}

/// Antrean keluar satu koneksi WebSocket, berbatas.
///
/// Kebijakan saat penuh: pesan gerak masuk menggantikan gerak tertua (atau
/// gerak pemain yang sama digabung jadi posisi terbaru); pesan penting
/// menggeser gerak tertua; bila antrean penuh pesan penting semua, koneksi
/// ditandai overflow dan writer menutupnya untuk reconnect/resync.
#[derive(Debug)]
struct Outbound {
    inner: Mutex<OutboundInner>,
    notify: Notify,
}

impl Outbound {
    fn new() -> Arc<Self> {
        Arc::new(Outbound {
            inner: Mutex::new(OutboundInner::default()),
            notify: Notify::new(),
        })
    }

    /// Masukkan pesan. Mengembalikan false bila koneksi harus ditutup
    /// (overflow pesan penting / sudah tertutup).
    fn enqueue(&self, text: Arc<str>, move_of: Option<PlayerId>, kicked: bool) -> bool {
        let ok = {
            let mut inner = self.inner.lock().unwrap();
            if inner.closed || inner.overflow {
                false
            } else {
                // Gabung gerak pemain yang sama: posisi lama tidak berguna lagi.
                if let Some(mover) = move_of
                    && let Some(pos) = inner.queue.iter().position(|q| q.move_of == Some(mover))
                {
                    inner.queue.remove(pos);
                }
                if inner.queue.len() >= OUTBOUND_CAPACITY {
                    // Geser gerak tertua untuk memberi tempat.
                    match inner.queue.iter().position(|q| q.move_of.is_some()) {
                        Some(pos) => {
                            inner.queue.remove(pos);
                        }
                        None => {
                            if move_of.is_some() {
                                // Penuh pesan penting: gerak ini yang dibuang.
                                return true;
                            }
                            inner.overflow = true;
                            self.notify.notify_waiters();
                            return false;
                        }
                    }
                }
                inner.queue.push_back(QueuedMsg {
                    text,
                    move_of,
                    kicked,
                });
                true
            }
        };
        self.notify.notify_waiters();
        ok
    }

    async fn recv(&self) -> Option<QueuedMsg> {
        loop {
            let notified = self.notify.notified();
            tokio::pin!(notified);
            notified.as_mut().enable();
            {
                let mut inner = self.inner.lock().unwrap();
                if let Some(msg) = inner.queue.pop_front() {
                    return Some(msg);
                }
                if inner.closed || inner.overflow {
                    return None;
                }
            }
            notified.await;
        }
    }

    fn close(&self) {
        self.inner.lock().unwrap().closed = true;
        self.notify.notify_waiters();
    }

    #[cfg(test)]
    fn queued_texts(&self) -> Vec<String> {
        self.inner
            .lock()
            .unwrap()
            .queue
            .iter()
            .map(|q| q.text.to_string())
            .collect()
    }
}

/// Hub + koneksi aktif di bawah satu kunci, supaya urutan pesan konsisten.
pub struct Presence {
    pub hub: Hub,
    /// id pemain -> (nomor koneksi, antrean keluar, id sesi kehadiran bila tercatat)
    conns: HashMap<PlayerId, (u64, Arc<Outbound>, Option<i64>)>,
    next_conn: u64,
}

impl Presence {
    fn dispatch(&self, out: Outbox) {
        // Pesan siaran yang sama untuk banyak penerima diserialisasi sekali:
        // outbox mengelompokkan penerima pesan identik secara berurutan.
        let mut last: Option<(ServerMsg, Arc<str>)> = None;
        for (to, msg) in out {
            let Some((_, tx, _)) = self.conns.get(&to) else {
                continue;
            };
            let text: Arc<str> = match &last {
                Some((prev, text)) if *prev == msg => text.clone(),
                _ => {
                    let Ok(s) = serde_json::to_string(&msg) else {
                        continue;
                    };
                    let text: Arc<str> = Arc::from(s.as_str());
                    last = Some((msg.clone(), text.clone()));
                    text
                }
            };
            let move_of = match &msg {
                ServerMsg::Move { id, .. } => Some(*id),
                _ => None,
            };
            let kicked = matches!(msg, ServerMsg::Kicked { .. });
            tx.enqueue(text, move_of, kicked);
        }
    }
}

#[derive(Clone)]
pub struct AppState {
    pub db: Db,
    pub config: Arc<Config>,
    pub presence: Arc<Mutex<Presence>>,
    pub limiter: Arc<LoginLimiter>,
    pub mailer: Arc<Mailer>,
    pub rate: Arc<RateLimiter>,
    /// Penukar code Google (mock di tes lewat `set_google_provider`).
    pub google_provider: Arc<dyn GoogleProvider>,
    pub google_pending: Arc<PendingFlows>,
    pub google_tickets: Arc<RegistrationTickets>,
}

impl AppState {
    pub fn new(config: Config) -> Result<AppState, String> {
        let db = Db::open(&config.data_dir)?;
        // Sesi kehadiran yang masih terbuka pasti milik proses sebelumnya
        // (proses ini belum menerima koneksi): tutup di tanda terakhirnya
        // supaya report tidak menggelembung selama server mati.
        match db.close_stale_presence_sessions() {
            Ok(0) => {}
            Ok(n) => tracing::info!("{n} sesi kehadiran tertinggal ditutup (server restart)"),
            Err(e) => tracing::error!("menutup sesi kehadiran tertinggal gagal: {e}"),
        }
        let hub = Hub::new(WorldDef::embedded(), db.clone())?;
        let config = Arc::new(config);
        Ok(AppState {
            db,
            config: config.clone(),
            presence: Arc::new(Mutex::new(Presence {
                hub,
                conns: HashMap::new(),
                next_conn: 0,
            })),
            limiter: Arc::new(LoginLimiter::default()),
            mailer: Arc::new(Mailer::new(
                config.resend_api_key.clone(),
                config.resend_from.clone(),
            )),
            rate: Arc::new(RateLimiter::default()),
            google_provider: Arc::new(RealGoogleProvider::default()),
            google_pending: Arc::new(PendingFlows::default()),
            google_tickets: Arc::new(RegistrationTickets::default()),
        })
    }

    /// Ganti penyedia Google (tes memakai mock, tanpa memanggil Google).
    pub fn set_google_provider(&mut self, provider: Arc<dyn GoogleProvider>) {
        self.google_provider = provider;
    }

    /// Jalankan detak hub (±50 ms): pendaratan loncat, pulih KO, toa
    /// kedaluwarsa, dan pengatur waktu game. Butuh runtime Tokio.
    pub fn start_ticker(&self) {
        let presence = self.presence.clone();
        tokio::spawn(async move {
            let mut iv = tokio::time::interval(std::time::Duration::from_millis(50));
            iv.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
            loop {
                iv.tick().await;
                let mut p = presence.lock().unwrap_or_else(|p| p.into_inner());
                let out = p.hub.tick(Instant::now());
                if !out.is_empty() {
                    p.dispatch(out);
                }
            }
        });
    }

    fn presence(&self) -> std::sync::MutexGuard<'_, Presence> {
        self.presence.lock().unwrap_or_else(|p| p.into_inner())
    }
}

pub fn router(state: AppState) -> Router {
    let static_dir = state.config.static_dir.clone();
    let index = static_dir.join("index.html");
    // Penanda versi build untuk auto-refresh klien (lihat build_version).
    let build = build_version(&index);
    let build_api = build.clone();
    let api = Router::new()
        .route("/api/health", get(|| async { Json(json!({ "ok": true })) }))
        .route(
            "/api/version",
            get(move || {
                let v = build_api.clone();
                async move {
                    (
                        [(header::CACHE_CONTROL, "no-store")],
                        Json(json!({ "version": v })),
                    )
                }
            }),
        )
        .route("/api/config", get(public_config))
        .route("/api/register", post(register))
        .route("/api/register/verify", post(register_verify))
        .route("/api/register/resend", post(register_resend))
        .route("/api/login", post(login))
        .route("/api/login/verify", post(login_verify))
        .route("/api/login/email", post(login_email))
        .route("/api/login/email/verify", post(login_email_verify))
        .route("/api/auth/google/start", get(google_start))
        .route("/api/auth/google/callback", get(google_callback))
        .route("/api/auth/google/pending", get(google_pending))
        .route("/api/auth/google/register", post(google_register))
        .route("/api/password/forgot", post(password_forgot))
        .route("/api/password/reset", post(password_reset))
        .route("/api/me/email", post(me_email))
        .route("/api/me/email/verify", post(me_email_verify))
        .route("/api/logout", post(logout))
        .route("/api/me", get(me))
        .route("/api/me/avatar", put(save_avatar))
        .route(
            "/api/me/photo",
            post(upload_photo)
                .delete(delete_photo)
                .layer(axum::extract::DefaultBodyLimit::max(PHOTO_MAX_BYTES)),
        )
        .route("/api/photos/{file}", get(get_photo))
        .route(
            "/api/me/body-avatar",
            post(upload_body_avatar)
                .delete(delete_body_avatar)
                .layer(axum::extract::DefaultBodyLimit::max(BODY_AVATAR_MAX_BYTES)),
        )
        .route("/api/body-avatars/{file}", get(get_body_avatar))
        .route(
            "/api/me/model-avatar",
            post(upload_model_avatar)
                .delete(delete_model_avatar)
                .layer(axum::extract::DefaultBodyLimit::max(MODEL_AVATAR_MAX_BYTES)),
        )
        .route("/api/model-avatars/{file}", get(get_model_avatar))
        .route(
            "/api/mediashare/image",
            post(upload_mediashare_image).layer(axum::extract::DefaultBodyLimit::max(
                MEDIASHARE_IMAGE_MAX_BYTES,
            )),
        )
        .route("/api/mediashare/images/{file}", get(get_mediashare_image))
        .route("/api/ice", get(ice_servers))
        .route("/api/world", get(world))
        .route("/api/admin/desk-grid", put(admin_desk_grid))
        .route("/api/admin/audit", get(admin_audit))
        .route("/api/admin/audit/export", get(admin_audit_export))
        .route("/api/admin/space-name", put(admin_space_name))
        .route("/api/admin/users", get(admin_users))
        .route("/api/admin/attendance", get(admin_attendance))
        .route("/api/admin/users/{id}/admin", put(admin_set_admin))
        .route(
            "/api/admin/email-domains",
            get(admin_email_domains).put(admin_set_email_domains),
        )
        .route("/ws", get(ws_handler));
    let statics = if index.exists() {
        Router::new().fallback_service(ServeDir::new(&static_dir).fallback(ServeFile::new(index)))
    } else {
        Router::new().fallback(|| async {
            (
                StatusCode::SERVICE_UNAVAILABLE,
                "Frontend belum di-build. Jalankan: cd frontend && npm install && npm run build",
            )
        })
    };
    api.merge(statics)
        .layer(middleware::from_fn_with_state(build, cache_and_version))
        .layer(SetResponseHeaderLayer::overriding(
            header::X_CONTENT_TYPE_OPTIONS,
            HeaderValue::from_static("nosniff"),
        ))
        .layer(SetResponseHeaderLayer::overriding(
            header::REFERRER_POLICY,
            HeaderValue::from_static("no-referrer"),
        ))
        .with_state(state)
}

/// Penanda versi build: hash isi `index.html` (berubah bila aset frontend
/// ber-hash berubah) + sidik binary server (ukuran + waktu ubah berkas exe,
/// berubah tiap rebuild Docker walau frontend sama). Restart tanpa rebuild
/// menghasilkan versi yang sama, jadi klien tidak memuat ulang sia-sia.
fn build_version(index: &std::path::Path) -> String {
    use sha2::{Digest, Sha256};
    let mut h = Sha256::new();
    if let Ok(bytes) = std::fs::read(index) {
        h.update(&bytes);
    }
    if let Ok(exe) = std::env::current_exe()
        && let Ok(md) = std::fs::metadata(&exe)
    {
        h.update(md.len().to_le_bytes());
        if let Ok(t) = md.modified()
            && let Ok(d) = t.duration_since(std::time::UNIX_EPOCH)
        {
            h.update(d.as_secs().to_le_bytes());
            h.update(d.subsec_nanos().to_le_bytes());
        }
    }
    hex::encode(&h.finalize()[..8])
}

/// Header cache + suntik penanda versi ke HTML:
/// - `/assets/*` (nama berkas ber-hash Vite): cache panjang immutable.
/// - HTML (`index.html` + fallback SPA): `no-cache` supaya selalu
///   revalidasi, dan disuntik `<meta name="gr-build">` berisi versi build
///   yang dimuat klien; klien membandingkannya dengan `/api/version`.
async fn cache_and_version(State(build): State<String>, req: Request, next: Next) -> Response {
    let path = req.uri().path().to_string();
    let res = next.run(req).await;
    if path.starts_with("/assets/") {
        let mut res = res;
        res.headers_mut().insert(
            header::CACHE_CONTROL,
            HeaderValue::from_static("public, max-age=31536000, immutable"),
        );
        return res;
    }
    let is_html = res
        .headers()
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .is_some_and(|v| v.starts_with("text/html"));
    if !is_html {
        return res;
    }
    let (mut parts, body) = res.into_parts();
    parts
        .headers
        .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-cache"));
    if parts.status != StatusCode::OK {
        return Response::from_parts(parts, body);
    }
    let Ok(bytes) = axum::body::to_bytes(body, 1024 * 1024).await else {
        return Response::from_parts(parts, Body::empty());
    };
    let html = String::from_utf8_lossy(&bytes);
    let injected = if html.contains("name=\"gr-build\"") {
        html.into_owned()
    } else if let Some(pos) = html.find("</head>") {
        format!(
            "{}<meta name=\"gr-build\" content=\"{build}\" />{}",
            &html[..pos],
            &html[pos..]
        )
    } else {
        html.into_owned()
    };
    // Badan berubah karena suntikan: panjang & ETag lama tidak berlaku lagi.
    parts.headers.remove(header::CONTENT_LENGTH);
    parts.headers.remove(header::ETAG);
    Response::from_parts(parts, Body::from(injected))
}

// ---------- helper ----------

fn api_error(status: StatusCode, msg: &str) -> Response {
    (status, Json(json!({ "error": msg }))).into_response()
}

fn current_user(state: &AppState, headers: &HeaderMap) -> Option<(UserRow, String)> {
    let cookie = headers.get(header::COOKIE)?.to_str().ok()?;
    let token = auth::read_session_cookie(cookie)?;
    let th = auth::token_hash(&token);
    state.db.session_user(&th).ok().flatten().map(|u| (u, th))
}

fn user_json(u: &UserRow) -> serde_json::Value {
    json!({
        "id": u.id,
        "username": u.username,
        "display_name": u.display_name,
        "is_admin": u.is_admin,
        "avatar": Avatar::from_db(u.avatar_json.as_deref()),
        "photo": u.photo,
        "body_avatar": u.body_avatar,
        "model_avatar": u.model_avatar,
        "email": u.email,
        "need_email": u.email.is_none(),
    })
}

/// Buat sesi + cookie-nya. Err = respons galat siap kirim.
fn make_session_cookie(state: &AppState, user: &UserRow) -> Result<String, Response> {
    let token = auth::new_session_token();
    if let Err(e) =
        state
            .db
            .create_session(&auth::token_hash(&token), user.id, auth::SESSION_TTL_SECS)
    {
        tracing::error!("gagal membuat sesi: {e}");
        return Err(api_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "gagal membuat sesi",
        ));
    }
    Ok(auth::session_cookie(&token, state.config.cookie_secure))
}

fn with_session(state: &AppState, user: &UserRow) -> Response {
    match make_session_cookie(state, user) {
        Ok(cookie) => {
            let mut res = Json(json!({ "user": user_json(user) })).into_response();
            if let Ok(v) = HeaderValue::from_str(&cookie) {
                res.headers_mut().insert(header::SET_COOKIE, v);
            }
            res
        }
        Err(res) => res,
    }
}

// ---------- handlers ----------

async fn public_config(State(state): State<AppState>) -> Json<serde_json::Value> {
    Json(json!({
        "registration_open": state.config.invite_code.is_some(),
        "email_dev_mode": state.mailer.dev_mode(),
        "space_name": state.presence().hub.space_name(),
        "allowed_email_domains": state.db.allowed_email_domains().unwrap_or_default(),
        // Hanya boolean: client id/secret tidak pernah dikirim ke browser.
        "google_sso": state.config.google().is_some(),
    }))
}

// ---------- email OTP ----------

/// IP klien untuk pembatas laju. `X-Forwarded-For` hanya dipercaya bila
/// `GR_TRUST_PROXY=1` (server di belakang reverse proxy milik sendiri).
pub struct ClientIp(pub String);

impl FromRequestParts<AppState> for ClientIp {
    type Rejection = std::convert::Infallible;

    async fn from_request_parts(
        parts: &mut Parts,
        state: &AppState,
    ) -> Result<Self, Self::Rejection> {
        if state.config.trust_proxy
            && let Some(ip) = parts
                .headers
                .get("x-forwarded-for")
                .and_then(|v| v.to_str().ok())
                .and_then(|v| v.split(',').next())
                .map(|v| v.trim().to_string())
                .filter(|v| !v.is_empty())
        {
            return Ok(ClientIp(ip));
        }
        Ok(ClientIp(
            parts
                .extensions
                .get::<ConnectInfo<SocketAddr>>()
                .map(|c| c.0.ip().to_string())
                .unwrap_or_else(|| "lokal".into()),
        ))
    }
}

const HOUR: Duration = Duration::from_secs(3600);
const TEN_MIN: Duration = Duration::from_secs(600);
/// Pengiriman kode per alamat email per jam.
const SENDS_PER_EMAIL_HOUR: usize = 5;
/// Percobaan memasukkan kode per IP per 10 menit.
const CHECKS_PER_IP_10MIN: usize = 30;

const PURPOSE_VERIFY: &str = "verify";
const PURPOSE_RESET: &str = "reset";
const PURPOSE_EMAIL: &str = "email";
const PURPOSE_LOGIN: &str = "login";

fn too_many(msg: &str) -> Response {
    api_error(StatusCode::TOO_MANY_REQUESTS, msg)
}

fn rate_ok(state: &AppState, key: String, max: usize, window: Duration) -> bool {
    state.rate.allow(&key, max, window, Instant::now())
}

fn normalize_email(e: &str) -> String {
    e.trim().to_lowercase()
}

/// Domain dari alamat email (setelah '@' terakhir), huruf kecil.
fn email_domain(email: &str) -> Option<String> {
    email
        .rsplit_once('@')
        .map(|(_, d)| d.trim().to_lowercase())
        .filter(|d| !d.is_empty())
}

/// Validasi satu domain whitelist: tanpa '@', label alfanumerik/minus
/// dipisah titik, minimal satu titik, TLD huruf >= 2.
fn validate_domain(raw: &str) -> Result<String, String> {
    let d = raw.trim().trim_start_matches('@').to_lowercase();
    let labels: Vec<&str> = d.split('.').collect();
    let ok = d.len() <= 253
        && labels.len() >= 2
        && labels.iter().all(|l| {
            !l.is_empty()
                && l.len() <= 63
                && !l.starts_with('-')
                && !l.ends_with('-')
                && l.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
        })
        && labels
            .last()
            .is_some_and(|t| t.len() >= 2 && t.chars().all(|c| c.is_ascii_alphabetic()));
    if ok {
        Ok(d)
    } else {
        Err(format!(
            "domain \"{raw}\" tidak valid (contoh: kantor.co.id, tanpa @)"
        ))
    }
}

/// Bila whitelist admin terisi, hanya domain email dalam daftar yang boleh.
/// Kosong = semua boleh. Err berisi pesan penolakan untuk pengguna.
fn check_email_domain(state: &AppState, email: &str) -> Result<(), String> {
    let allowed = state.db.allowed_email_domains().unwrap_or_default();
    if allowed.is_empty() {
        return Ok(());
    }
    match email_domain(email) {
        Some(d) if allowed.contains(&d) => Ok(()),
        _ => Err(format!(
            "email dengan domain ini tidak diizinkan masuk. Gunakan email kantor berdomain: {}",
            allowed.join(", ")
        )),
    }
}

/// Detik sampai kode baru boleh diminta (0 = boleh sekarang).
fn resend_wait(state: &AppState, user_id: i64, purpose: &str) -> i64 {
    match state.db.latest_email_code(user_id, purpose) {
        Ok(Some(c)) if c.used_at.is_none() => {
            (c.created_at + auth::OTP_RESEND_SECS - crate::db::now_secs()).max(0)
        }
        _ => 0,
    }
}

/// Email berisi kode yang siap dikirim (kode sudah tersimpan di DB).
struct PreparedCode {
    code: String,
    to: String,
    subject: &'static str,
    intro: String,
}

impl PreparedCode {
    async fn send(self, state: &AppState) -> Result<String, String> {
        state
            .mailer
            .send_code(&self.to, self.subject, &self.intro, &self.code)
            .await
            .map(|_| self.code)
    }
}

/// Buat kode baru dan simpan hash-nya (sinkron, supaya jeda kirim ulang
/// langsung berlaku untuk permintaan berikutnya). Email dikirim lewat `send`.
fn prepare_code(
    state: &AppState,
    user: &UserRow,
    purpose: &str,
    email: &str,
) -> Result<PreparedCode, String> {
    let code = auth::new_otp();
    state
        .db
        .new_email_code(
            user.id,
            purpose,
            email,
            &auth::otp_hash(user.id, purpose, &code),
            auth::OTP_TTL_SECS,
        )
        .map_err(|e| e.to_string())?;
    let (subject, intro) = match purpose {
        PURPOSE_VERIFY => (
            "Kode verifikasi akun HuddleSpace",
            format!(
                "Halo {}, masukkan kode ini untuk mengaktifkan akun HuddleSpace kamu (username: {}).",
                user.display_name, user.username
            ),
        ),
        PURPOSE_LOGIN => (
            "Kode masuk HuddleSpace",
            format!(
                "Halo {}, masukkan kode ini untuk masuk ke HuddleSpace (username: {}). Bila bukan kamu yang meminta, abaikan email ini dan ganti passwordmu.",
                user.display_name, user.username
            ),
        ),
        PURPOSE_RESET => (
            "Kode reset password HuddleSpace",
            format!(
                "Halo {}, ada permintaan reset password untuk akun HuddleSpace kamu (username: {}).",
                user.display_name, user.username
            ),
        ),
        _ => (
            "Kode verifikasi email HuddleSpace",
            format!(
                "Halo {}, masukkan kode ini untuk menautkan email ini ke akun HuddleSpace kamu (username: {}).",
                user.display_name, user.username
            ),
        ),
    };
    Ok(PreparedCode {
        code,
        to: email.to_string(),
        subject,
        intro,
    })
}

/// Buat + kirim kode. `Ok(kode)` (kode hanya diteruskan ke klien bila
/// `GR_DEV_EXPOSE_OTP` di mode dev).
async fn issue_code(
    state: &AppState,
    user: &UserRow,
    purpose: &str,
    email: &str,
) -> Result<String, String> {
    prepare_code(state, user, purpose, email)?.send(state).await
}

fn pending_json(
    state: &AppState,
    username: &str,
    email: &str,
    code: Option<String>,
) -> serde_json::Value {
    let mut v = json!({
        "pending": true,
        "username": username,
        "email": mail::mask_email(email),
        "dev_mode": state.mailer.dev_mode(),
        "resend_after": auth::OTP_RESEND_SECS,
    });
    if state.config.dev_expose_otp
        && let Some(c) = code
    {
        v["dev_code"] = json!(c);
    }
    v
}

/// Periksa kode untuk pengguna + tujuan. Salah = percobaan bertambah.
/// Benar = kode ditandai terpakai (sekali pakai) dan barisnya dikembalikan.
fn check_code(
    state: &AppState,
    user_id: i64,
    purpose: &str,
    code: &str,
) -> Result<crate::db::CodeRow, String> {
    let generic = "kode salah atau sudah kedaluwarsa".to_string();
    let Some(c) = state.db.latest_email_code(user_id, purpose).ok().flatten() else {
        return Err(generic);
    };
    if c.used_at.is_some() || c.expires_at <= crate::db::now_secs() {
        return Err("kode sudah kedaluwarsa atau sudah dipakai, minta kode baru".into());
    }
    if c.attempts >= auth::OTP_MAX_ATTEMPTS {
        return Err("terlalu banyak percobaan salah, minta kode baru".into());
    }
    if !auth::hash_eq(&c.code_hash, &auth::otp_hash(user_id, purpose, code)) {
        let _ = state.db.email_code_attempt(c.id);
        let left = auth::OTP_MAX_ATTEMPTS - c.attempts - 1;
        return Err(if left > 0 {
            format!("kode salah (sisa {left} percobaan)")
        } else {
            "kode salah, kode ini hangus. Minta kode baru".into()
        });
    }
    match state.db.use_email_code(c.id) {
        Ok(true) => Ok(c),
        _ => Err("kode sudah dipakai, minta kode baru".into()),
    }
}

#[derive(Deserialize)]
struct RegisterReq {
    username: String,
    display_name: String,
    password: String,
    invite_code: String,
    #[serde(default)]
    email: String,
}

/// Registrasi: akun dibuat `pending`, kode OTP dikirim ke email. Akun aktif
/// (dan sesi dibuat) setelah `/api/register/verify` dengan kode yang benar.
async fn register(
    State(state): State<AppState>,
    ClientIp(ip): ClientIp,
    Json(req): Json<RegisterReq>,
) -> Response {
    let Some(expected) = state.config.invite_code.clone() else {
        return api_error(
            StatusCode::FORBIDDEN,
            "registrasi ditutup (kode undangan belum diatur di server)",
        );
    };
    if !auth::invite_matches(&req.invite_code, &expected) {
        return api_error(StatusCode::FORBIDDEN, "kode undangan salah");
    }
    let username = req.username.trim().to_string();
    let display = req.display_name.trim().to_string();
    let email = normalize_email(&req.email);
    if email.is_empty() {
        return api_error(StatusCode::BAD_REQUEST, "email wajib diisi");
    }
    for check in [
        auth::validate_username(&username),
        auth::validate_display_name(&display),
        auth::validate_password(&req.password),
        mail::validate_email(&email),
    ] {
        if let Err(e) = check {
            return api_error(StatusCode::BAD_REQUEST, e);
        }
    }
    if let Err(e) = check_email_domain(&state, &email) {
        return api_error(StatusCode::FORBIDDEN, &e);
    }
    if !rate_ok(
        &state,
        format!("send-ip:{ip}"),
        state.config.otp_ip_limit,
        HOUR,
    ) {
        return too_many("terlalu banyak permintaan dari alamat ini, coba lagi nanti");
    }
    match state.db.email_taken(&email, None) {
        Ok(false) => {}
        Ok(true) => return api_error(StatusCode::CONFLICT, "email sudah dipakai akun lain"),
        Err(e) => {
            tracing::error!("cek email gagal: {e}");
            return api_error(StatusCode::INTERNAL_SERVER_ERROR, "registrasi gagal");
        }
    }
    // Username dipegang akun pending yang ditinggal? Boleh dipakai ulang bila
    // emailnya sama, atau kode terakhirnya sudah lewat masa berlaku.
    let existing = state.db.user_by_username(&username).ok().flatten();
    if let Some(u) = &existing {
        if !u.pending {
            return api_error(StatusCode::CONFLICT, "username sudah dipakai");
        }
        let last = state
            .db
            .latest_email_code(u.id, PURPOSE_VERIFY)
            .ok()
            .flatten();
        let stale = last
            .as_ref()
            .is_none_or(|c| c.expires_at <= crate::db::now_secs() || c.email == email);
        if !stale {
            return api_error(
                StatusCode::CONFLICT,
                "username ini sedang menunggu verifikasi email. Coba lagi 10 menit lagi atau pakai username lain",
            );
        }
    }
    if !rate_ok(
        &state,
        format!("send-email:{email}"),
        SENDS_PER_EMAIL_HOUR,
        HOUR,
    ) {
        return too_many("terlalu banyak kode dikirim ke email ini, coba lagi 1 jam lagi");
    }
    let pw = req.password.clone();
    let hash = match tokio::task::spawn_blocking(move || auth::hash_password(&pw)).await {
        Ok(Ok(h)) => h,
        _ => {
            return api_error(
                StatusCode::INTERNAL_SERVER_ERROR,
                "gagal memproses password",
            );
        }
    };
    let user = match existing {
        Some(u) => match state.db.reuse_pending_user(u.id, &display, &hash) {
            Ok(true) => state.db.user_by_id(u.id).ok().flatten(),
            _ => None,
        },
        None => {
            let avatar = serde_json::to_string(&Avatar::default()).unwrap_or_default();
            match state
                .db
                .create_pending_user(&username, &display, &hash, &avatar)
            {
                Ok(u) => Some(u),
                Err(CreateUserError::UsernameTaken) => {
                    return api_error(StatusCode::CONFLICT, "username sudah dipakai");
                }
                Err(CreateUserError::Db(e)) => {
                    tracing::error!("registrasi gagal: {e}");
                    None
                }
            }
        }
    };
    let Some(user) = user else {
        return api_error(StatusCode::INTERNAL_SERVER_ERROR, "registrasi gagal");
    };
    match issue_code(&state, &user, PURPOSE_VERIFY, &email).await {
        Ok(code) => Json(pending_json(&state, &user.username, &email, Some(code))).into_response(),
        Err(e) => {
            tracing::error!("gagal mengirim OTP registrasi ke {email}: {e}");
            api_error(
                StatusCode::BAD_GATEWAY,
                "akun dibuat tetapi email verifikasi gagal dikirim. Coba \"Kirim ulang kode\" sebentar lagi",
            )
        }
    }
}

#[derive(Deserialize)]
struct VerifyReq {
    username: String,
    code: String,
}

async fn register_verify(
    State(state): State<AppState>,
    ClientIp(ip): ClientIp,
    Json(req): Json<VerifyReq>,
) -> Response {
    if !rate_ok(
        &state,
        format!("check-ip:{ip}"),
        CHECKS_PER_IP_10MIN,
        TEN_MIN,
    ) {
        return too_many("terlalu banyak percobaan, coba lagi 10 menit lagi");
    }
    let Some(user) = state
        .db
        .user_by_username(req.username.trim())
        .ok()
        .flatten()
    else {
        return api_error(StatusCode::BAD_REQUEST, "kode salah atau sudah kedaluwarsa");
    };
    if !user.pending {
        return api_error(
            StatusCode::BAD_REQUEST,
            "akun ini sudah aktif, silakan masuk",
        );
    }
    let code = match check_code(&state, user.id, PURPOSE_VERIFY, &req.code) {
        Ok(c) => c,
        Err(e) => return api_error(StatusCode::BAD_REQUEST, &e),
    };
    match state.db.activate_user(user.id, &code.email) {
        Ok(u) => {
            tracing::info!("akun {} aktif (email terverifikasi)", u.username);
            with_session(&state, &u)
        }
        Err(EmailError::Taken) => api_error(
            StatusCode::CONFLICT,
            "email ini baru saja dipakai akun lain. Daftar ulang dengan email lain",
        ),
        Err(EmailError::Db(e)) => {
            tracing::error!("aktivasi gagal: {e}");
            api_error(StatusCode::INTERNAL_SERVER_ERROR, "aktivasi gagal")
        }
    }
}

#[derive(Deserialize)]
struct ResendReq {
    username: String,
}

async fn register_resend(
    State(state): State<AppState>,
    ClientIp(ip): ClientIp,
    Json(req): Json<ResendReq>,
) -> Response {
    if !rate_ok(
        &state,
        format!("send-ip:{ip}"),
        state.config.otp_ip_limit,
        HOUR,
    ) {
        return too_many("terlalu banyak permintaan dari alamat ini, coba lagi nanti");
    }
    let user = state
        .db
        .user_by_username(req.username.trim())
        .ok()
        .flatten()
        .filter(|u| u.pending);
    let last = user.as_ref().and_then(|u| {
        state
            .db
            .latest_email_code(u.id, PURPOSE_VERIFY)
            .ok()
            .flatten()
    });
    let (Some(user), Some(last)) = (user, last) else {
        return api_error(
            StatusCode::BAD_REQUEST,
            "tidak ada pendaftaran yang menunggu verifikasi untuk username ini",
        );
    };
    let wait = resend_wait(&state, user.id, PURPOSE_VERIFY);
    if wait > 0 {
        return (
            StatusCode::TOO_MANY_REQUESTS,
            Json(json!({ "error": format!("tunggu {wait} detik lagi sebelum kirim ulang"), "retry_after": wait })),
        )
            .into_response();
    }
    if !rate_ok(
        &state,
        format!("send-email:{}", last.email),
        SENDS_PER_EMAIL_HOUR,
        HOUR,
    ) {
        return too_many("terlalu banyak kode dikirim ke email ini, coba lagi 1 jam lagi");
    }
    match issue_code(&state, &user, PURPOSE_VERIFY, &last.email).await {
        Ok(code) => Json(pending_json(
            &state,
            &user.username,
            &last.email,
            Some(code),
        ))
        .into_response(),
        Err(e) => {
            tracing::error!("gagal mengirim ulang OTP ke {}: {e}", last.email);
            api_error(
                StatusCode::BAD_GATEWAY,
                "email gagal dikirim, coba lagi sebentar lagi",
            )
        }
    }
}

#[derive(Deserialize)]
struct ForgotReq {
    email: String,
}

/// Lupa password: selalu menjawab sama (tidak membocorkan apakah email terdaftar).
async fn password_forgot(
    State(state): State<AppState>,
    ClientIp(ip): ClientIp,
    Json(req): Json<ForgotReq>,
) -> Response {
    let email = normalize_email(&req.email);
    if let Err(e) = mail::validate_email(&email) {
        return api_error(StatusCode::BAD_REQUEST, e);
    }
    if !rate_ok(
        &state,
        format!("send-ip:{ip}"),
        state.config.otp_ip_limit,
        HOUR,
    ) {
        return too_many("terlalu banyak permintaan dari alamat ini, coba lagi nanti");
    }
    let mut body = json!({
        "ok": true,
        "dev_mode": state.mailer.dev_mode(),
        "message": "Bila email itu terdaftar, kode reset sudah dikirim. Cek kotak masuk (dan folder spam).",
    });
    let user = state.db.user_by_email(&email).ok().flatten();
    // Batas per email & jeda kirim ulang diterapkan diam-diam (respons tetap sama).
    let Some(user) = user.filter(|u| {
        resend_wait(&state, u.id, PURPOSE_RESET) == 0
            && rate_ok(
                &state,
                format!("send-email:{email}"),
                SENDS_PER_EMAIL_HOUR,
                HOUR,
            )
    }) else {
        return Json(body).into_response();
    };
    let prepared = match prepare_code(&state, &user, PURPOSE_RESET, &email) {
        Ok(p) => p,
        Err(e) => {
            tracing::error!("gagal membuat kode reset: {e}");
            return Json(body).into_response();
        }
    };
    if state.config.dev_expose_otp {
        if let Ok(code) = prepared.send(&state).await {
            body["dev_code"] = json!(code);
        }
    } else {
        // Kirim di latar supaya lama respons tidak membedakan email terdaftar / tidak.
        let st = state.clone();
        tokio::spawn(async move {
            if let Err(e) = prepared.send(&st).await {
                tracing::error!("gagal mengirim kode reset ke {email}: {e}");
            }
        });
    }
    Json(body).into_response()
}

#[derive(Deserialize)]
struct ResetReq {
    email: String,
    code: String,
    password: String,
}

async fn password_reset(
    State(state): State<AppState>,
    ClientIp(ip): ClientIp,
    Json(req): Json<ResetReq>,
) -> Response {
    if !rate_ok(
        &state,
        format!("check-ip:{ip}"),
        CHECKS_PER_IP_10MIN,
        TEN_MIN,
    ) {
        return too_many("terlalu banyak percobaan, coba lagi 10 menit lagi");
    }
    if let Err(e) = auth::validate_password(&req.password) {
        return api_error(StatusCode::BAD_REQUEST, e);
    }
    let email = normalize_email(&req.email);
    let Some(user) = state.db.user_by_email(&email).ok().flatten() else {
        return api_error(StatusCode::BAD_REQUEST, "kode salah atau sudah kedaluwarsa");
    };
    if let Err(e) = check_code(&state, user.id, PURPOSE_RESET, &req.code) {
        return api_error(StatusCode::BAD_REQUEST, &e);
    }
    let pw = req.password.clone();
    let hash = match tokio::task::spawn_blocking(move || auth::hash_password(&pw)).await {
        Ok(Ok(h)) => h,
        _ => {
            return api_error(
                StatusCode::INTERNAL_SERVER_ERROR,
                "gagal memproses password",
            );
        }
    };
    if let Err(e) = state.db.set_password(user.id, &hash) {
        tracing::error!("reset password gagal: {e}");
        return api_error(StatusCode::INTERNAL_SERVER_ERROR, "reset password gagal");
    }
    let revoked = state.db.revoke_user_sessions(user.id).unwrap_or(0);
    state.limiter.success(&user.username);
    let _ = state.db.audit(
        Some(user.id),
        "password_reset",
        &format!("lewat email · {revoked} sesi dicabut"),
    );
    Json(json!({ "ok": true, "username": user.username })).into_response()
}

#[derive(Deserialize)]
struct MeEmailReq {
    email: String,
}

/// Akun lama (tanpa email) / ganti email: kirim OTP ke alamat baru.
async fn me_email(
    State(state): State<AppState>,
    headers: HeaderMap,
    ClientIp(ip): ClientIp,
    Json(req): Json<MeEmailReq>,
) -> Response {
    let Some((user, _)) = current_user(&state, &headers) else {
        return api_error(StatusCode::UNAUTHORIZED, "belum masuk");
    };
    let email = normalize_email(&req.email);
    if let Err(e) = mail::validate_email(&email) {
        return api_error(StatusCode::BAD_REQUEST, e);
    }
    if user.email.as_deref() == Some(email.as_str()) {
        return api_error(StatusCode::BAD_REQUEST, "itu sudah email akunmu");
    }
    if state.db.email_taken(&email, Some(user.id)).unwrap_or(true) {
        return api_error(StatusCode::CONFLICT, "email sudah dipakai akun lain");
    }
    let wait = resend_wait(&state, user.id, PURPOSE_EMAIL);
    if wait > 0 {
        return (
            StatusCode::TOO_MANY_REQUESTS,
            Json(json!({ "error": format!("tunggu {wait} detik lagi sebelum minta kode baru"), "retry_after": wait })),
        )
            .into_response();
    }
    if !rate_ok(
        &state,
        format!("send-ip:{ip}"),
        state.config.otp_ip_limit,
        HOUR,
    ) || !rate_ok(
        &state,
        format!("send-email:{email}"),
        SENDS_PER_EMAIL_HOUR,
        HOUR,
    ) {
        return too_many("terlalu banyak kode dikirim, coba lagi nanti");
    }
    match issue_code(&state, &user, PURPOSE_EMAIL, &email).await {
        Ok(code) => {
            let mut v = pending_json(&state, &user.username, &email, Some(code));
            v["pending"] = json!(false);
            Json(v).into_response()
        }
        Err(e) => {
            tracing::error!("gagal mengirim OTP email ke {email}: {e}");
            api_error(
                StatusCode::BAD_GATEWAY,
                "email gagal dikirim, coba lagi sebentar lagi",
            )
        }
    }
}

#[derive(Deserialize)]
struct CodeReq {
    code: String,
}

async fn me_email_verify(
    State(state): State<AppState>,
    headers: HeaderMap,
    ClientIp(ip): ClientIp,
    Json(req): Json<CodeReq>,
) -> Response {
    let Some((user, _)) = current_user(&state, &headers) else {
        return api_error(StatusCode::UNAUTHORIZED, "belum masuk");
    };
    if !rate_ok(
        &state,
        format!("check-ip:{ip}"),
        CHECKS_PER_IP_10MIN,
        TEN_MIN,
    ) {
        return too_many("terlalu banyak percobaan, coba lagi 10 menit lagi");
    }
    let code = match check_code(&state, user.id, PURPOSE_EMAIL, &req.code) {
        Ok(c) => c,
        Err(e) => return api_error(StatusCode::BAD_REQUEST, &e),
    };
    match state.db.set_user_email(user.id, &code.email) {
        Ok(()) => {
            let _ = state
                .db
                .audit(Some(user.id), "email_set", &mail::mask_email(&code.email));
            match state.db.user_by_id(user.id).ok().flatten() {
                Some(u) => Json(json!({ "user": user_json(&u) })).into_response(),
                None => api_error(StatusCode::INTERNAL_SERVER_ERROR, "gagal"),
            }
        }
        Err(EmailError::Taken) => api_error(StatusCode::CONFLICT, "email sudah dipakai akun lain"),
        Err(EmailError::Db(e)) => {
            tracing::error!("simpan email gagal: {e}");
            api_error(StatusCode::INTERNAL_SERVER_ERROR, "gagal menyimpan email")
        }
    }
}

#[derive(Deserialize)]
struct LoginReq {
    username: String,
    password: String,
}

/// Masuk langkah 1: username + password. Password benar saja TIDAK membuat
/// sesi — kode OTP dikirim ke email akun dan wajib diverifikasi di
/// `/api/login/verify`. Akun lama tanpa email diarahkan menautkan email
/// lewat OTP (`/api/login/email`), jadi tidak ada jalur masuk tanpa OTP.
async fn login(
    State(state): State<AppState>,
    ClientIp(ip): ClientIp,
    Json(req): Json<LoginReq>,
) -> Response {
    let username = req.username.trim().to_string();
    if state.limiter.is_blocked(&username, Instant::now()) {
        return api_error(
            StatusCode::TOO_MANY_REQUESTS,
            "terlalu banyak percobaan gagal, coba lagi 10 menit lagi",
        );
    }
    let user = state.db.user_by_username(&username).ok().flatten();
    let pw = req.password.clone();
    let hash = user.as_ref().map(|u| u.password_hash.clone());
    let ok = tokio::task::spawn_blocking(move || match hash {
        Some(h) => auth::verify_password(&pw, &h),
        None => {
            auth::dummy_verify(&pw);
            false
        }
    })
    .await
    .unwrap_or(false);
    match (ok, user) {
        (true, Some(u)) if u.pending => {
            state.limiter.success(&username);
            let email = state
                .db
                .latest_email_code(u.id, PURPOSE_VERIFY)
                .ok()
                .flatten()
                .map(|c| mail::mask_email(&c.email))
                .unwrap_or_default();
            (
                StatusCode::FORBIDDEN,
                Json(json!({
                    "error": "akun belum aktif: masukkan kode OTP yang dikirim ke email saat mendaftar",
                    "need_verify": true,
                    "username": u.username,
                    "email": email,
                    "dev_mode": state.mailer.dev_mode(),
                })),
            )
                .into_response()
        }
        (true, Some(u)) => {
            state.limiter.success(&username);
            let Some(email) = u.email.clone() else {
                // Akun lama belum punya email: wajib tautkan email via OTP dulu.
                return Json(json!({
                    "need_email": true,
                    "username": u.username,
                    "dev_mode": state.mailer.dev_mode(),
                }))
                .into_response();
            };
            if let Err(e) = check_email_domain(&state, &email) {
                return api_error(StatusCode::FORBIDDEN, &e);
            }
            if !rate_ok(
                &state,
                format!("send-ip:{ip}"),
                state.config.otp_ip_limit,
                HOUR,
            ) {
                return too_many("terlalu banyak permintaan dari alamat ini, coba lagi nanti");
            }
            let wait = resend_wait(&state, u.id, PURPOSE_LOGIN);
            if wait > 0 {
                // Kode sebelumnya masih berlaku; jangan kirim ulang terlalu cepat.
                let mut v = pending_json(&state, &u.username, &email, None);
                v["need_otp"] = json!(true);
                v["resend_after"] = json!(wait);
                return Json(v).into_response();
            }
            if !rate_ok(
                &state,
                format!("send-email:{email}"),
                SENDS_PER_EMAIL_HOUR,
                HOUR,
            ) {
                return too_many("terlalu banyak kode dikirim ke email ini, coba lagi 1 jam lagi");
            }
            match issue_code(&state, &u, PURPOSE_LOGIN, &email).await {
                Ok(code) => {
                    let mut v = pending_json(&state, &u.username, &email, Some(code));
                    v["need_otp"] = json!(true);
                    Json(v).into_response()
                }
                Err(e) => {
                    tracing::error!("gagal mengirim OTP masuk ke {email}: {e}");
                    api_error(
                        StatusCode::BAD_GATEWAY,
                        "kode masuk gagal dikirim ke email. Coba lagi sebentar lagi",
                    )
                }
            }
        }
        _ => {
            state.limiter.fail(&username, Instant::now());
            api_error(StatusCode::UNAUTHORIZED, "username atau password salah")
        }
    }
}

/// Masuk langkah 2: verifikasi OTP login. Sesi hanya dibuat di sini
/// (dan di aktivasi daftar / tautan email yang sama-sama OTP).
async fn login_verify(
    State(state): State<AppState>,
    ClientIp(ip): ClientIp,
    Json(req): Json<VerifyReq>,
) -> Response {
    if !rate_ok(
        &state,
        format!("check-ip:{ip}"),
        CHECKS_PER_IP_10MIN,
        TEN_MIN,
    ) {
        return too_many("terlalu banyak percobaan, coba lagi 10 menit lagi");
    }
    let Some(user) = state
        .db
        .user_by_username(req.username.trim())
        .ok()
        .flatten()
        .filter(|u| !u.pending)
    else {
        return api_error(StatusCode::BAD_REQUEST, "kode salah atau sudah kedaluwarsa");
    };
    if let Some(email) = &user.email
        && let Err(e) = check_email_domain(&state, email)
    {
        return api_error(StatusCode::FORBIDDEN, &e);
    }
    if let Err(e) = check_code(&state, user.id, PURPOSE_LOGIN, &req.code) {
        return api_error(StatusCode::BAD_REQUEST, &e);
    }
    tracing::info!("akun {} masuk (OTP terverifikasi)", user.username);
    with_session(&state, &user)
}

#[derive(Deserialize)]
struct LoginEmailReq {
    username: String,
    password: String,
    email: String,
}

/// Akun lama tanpa email: password diverifikasi ulang, lalu OTP dikirim ke
/// email yang akan ditautkan. Whitelist domain ditegakkan di sini juga.
async fn login_email(
    State(state): State<AppState>,
    ClientIp(ip): ClientIp,
    Json(req): Json<LoginEmailReq>,
) -> Response {
    let username = req.username.trim().to_string();
    let email = normalize_email(&req.email);
    if let Err(e) = mail::validate_email(&email) {
        return api_error(StatusCode::BAD_REQUEST, e);
    }
    if let Err(e) = check_email_domain(&state, &email) {
        return api_error(StatusCode::FORBIDDEN, &e);
    }
    if state.limiter.is_blocked(&username, Instant::now()) {
        return api_error(
            StatusCode::TOO_MANY_REQUESTS,
            "terlalu banyak percobaan gagal, coba lagi 10 menit lagi",
        );
    }
    let user = state.db.user_by_username(&username).ok().flatten();
    let pw = req.password.clone();
    let hash = user.as_ref().map(|u| u.password_hash.clone());
    let ok = tokio::task::spawn_blocking(move || match hash {
        Some(h) => auth::verify_password(&pw, &h),
        None => {
            auth::dummy_verify(&pw);
            false
        }
    })
    .await
    .unwrap_or(false);
    let (true, Some(u)) = (ok, user) else {
        state.limiter.fail(&username, Instant::now());
        return api_error(StatusCode::UNAUTHORIZED, "username atau password salah");
    };
    if u.pending {
        return api_error(
            StatusCode::FORBIDDEN,
            "akun belum aktif: masukkan kode OTP yang dikirim ke email saat mendaftar",
        );
    }
    if u.email.is_some() {
        return api_error(
            StatusCode::CONFLICT,
            "akun ini sudah punya email; masuk dengan kode OTP seperti biasa",
        );
    }
    match state.db.email_taken(&email, Some(u.id)) {
        Ok(false) => {}
        Ok(true) => return api_error(StatusCode::CONFLICT, "email sudah dipakai akun lain"),
        Err(e) => {
            tracing::error!("cek email gagal: {e}");
            return api_error(StatusCode::INTERNAL_SERVER_ERROR, "gagal menautkan email");
        }
    }
    if !rate_ok(
        &state,
        format!("send-ip:{ip}"),
        state.config.otp_ip_limit,
        HOUR,
    ) {
        return too_many("terlalu banyak permintaan dari alamat ini, coba lagi nanti");
    }
    let wait = resend_wait(&state, u.id, PURPOSE_EMAIL);
    if wait > 0 {
        let mut v = pending_json(&state, &u.username, &email, None);
        v["need_otp"] = json!(true);
        v["resend_after"] = json!(wait);
        return Json(v).into_response();
    }
    if !rate_ok(
        &state,
        format!("send-email:{email}"),
        SENDS_PER_EMAIL_HOUR,
        HOUR,
    ) {
        return too_many("terlalu banyak kode dikirim ke email ini, coba lagi 1 jam lagi");
    }
    state.limiter.success(&username);
    match issue_code(&state, &u, PURPOSE_EMAIL, &email).await {
        Ok(code) => {
            let mut v = pending_json(&state, &u.username, &email, Some(code));
            v["need_otp"] = json!(true);
            Json(v).into_response()
        }
        Err(e) => {
            tracing::error!("gagal mengirim OTP tautan email ke {email}: {e}");
            api_error(
                StatusCode::BAD_GATEWAY,
                "kode verifikasi gagal dikirim. Coba lagi sebentar lagi",
            )
        }
    }
}

/// Verifikasi OTP tautan email akun lama: email tersimpan, lalu sesi dibuat
/// (OTP baru saja terbukti, setara langkah OTP login).
async fn login_email_verify(
    State(state): State<AppState>,
    ClientIp(ip): ClientIp,
    Json(req): Json<VerifyReq>,
) -> Response {
    if !rate_ok(
        &state,
        format!("check-ip:{ip}"),
        CHECKS_PER_IP_10MIN,
        TEN_MIN,
    ) {
        return too_many("terlalu banyak percobaan, coba lagi 10 menit lagi");
    }
    let Some(user) = state
        .db
        .user_by_username(req.username.trim())
        .ok()
        .flatten()
        .filter(|u| !u.pending && u.email.is_none())
    else {
        return api_error(StatusCode::BAD_REQUEST, "kode salah atau sudah kedaluwarsa");
    };
    let code = match check_code(&state, user.id, PURPOSE_EMAIL, &req.code) {
        Ok(c) => c,
        Err(e) => return api_error(StatusCode::BAD_REQUEST, &e),
    };
    if let Err(e) = check_email_domain(&state, &code.email) {
        return api_error(StatusCode::FORBIDDEN, &e);
    }
    match state.db.set_user_email(user.id, &code.email) {
        Ok(()) => {
            let u = state.db.user_by_id(user.id).ok().flatten().unwrap_or(user);
            tracing::info!("akun {} menautkan email (OTP terverifikasi)", u.username);
            with_session(&state, &u)
        }
        Err(EmailError::Taken) => api_error(StatusCode::CONFLICT, "email sudah dipakai akun lain"),
        Err(EmailError::Db(e)) => {
            tracing::error!("simpan email gagal: {e}");
            api_error(StatusCode::INTERNAL_SERVER_ERROR, "gagal menyimpan email")
        }
    }
}

// ---------- login SSO Google ----------
//
// Tombol hanya tampil bila GOOGLE_CLIENT_ID/SECRET/REDIRECT_URI lengkap
// (lihat /api/config). Login Google sah menggantikan password+OTP untuk sesi
// itu; jalur password+OTP lama tetap tersedia. Whitelist domain admin tetap
// ditegakkan dari email terverifikasi Google.

fn redirect_response(location: &str, cookies: &[String]) -> Response {
    let mut res = (StatusCode::FOUND, [(header::LOCATION, location)]).into_response();
    for c in cookies {
        if let Ok(v) = HeaderValue::from_str(c) {
            res.headers_mut().append(header::SET_COOKIE, v);
        }
    }
    res
}

/// Balik ke halaman login dengan pesan galat + cookie OAuth dibersihkan.
fn google_error(state: &AppState, msg: &str) -> Response {
    redirect_response(
        &crate::google::error_redirect(msg),
        &[crate::google::clear_oauth_cookie(
            state.config.cookie_secure,
        )],
    )
}

async fn google_start(State(state): State<AppState>, ClientIp(ip): ClientIp) -> Response {
    let Some(cfg) = state.config.google() else {
        return google_error(
            &state,
            "Masuk dengan Google belum dikonfigurasi di server. Silakan masuk dengan username dan password.",
        );
    };
    if !rate_ok(
        &state,
        format!("google-ip:{ip}"),
        CHECKS_PER_IP_10MIN,
        TEN_MIN,
    ) {
        return google_error(
            &state,
            "Terlalu banyak percobaan masuk, coba lagi 10 menit lagi.",
        );
    }
    let flow = state.google_pending.start();
    // hd hanya petunjuk pemilih akun bila whitelist tepat satu domain.
    let domains = state.db.allowed_email_domains().unwrap_or_default();
    let hd = if domains.len() == 1 {
        Some(domains[0].as_str())
    } else {
        None
    };
    let url = crate::google::auth_url(&cfg, &flow, hd);
    redirect_response(
        &url,
        &[crate::google::oauth_cookie(
            &flow.state,
            state.config.cookie_secure,
        )],
    )
}

#[derive(Deserialize)]
struct GoogleCallbackQuery {
    code: Option<String>,
    state: Option<String>,
    error: Option<String>,
}

async fn google_callback(
    State(state): State<AppState>,
    ClientIp(ip): ClientIp,
    headers: HeaderMap,
    Query(q): Query<GoogleCallbackQuery>,
) -> Response {
    let Some(cfg) = state.config.google() else {
        return google_error(
            &state,
            "Masuk dengan Google belum dikonfigurasi di server. Silakan masuk dengan username dan password.",
        );
    };
    if q.error.is_some() {
        return google_error(&state, "Masuk dengan Google dibatalkan. Silakan coba lagi.");
    }
    if !rate_ok(
        &state,
        format!("google-ip:{ip}"),
        CHECKS_PER_IP_10MIN,
        TEN_MIN,
    ) {
        return google_error(
            &state,
            "Terlalu banyak percobaan masuk, coba lagi 10 menit lagi.",
        );
    }
    // State wajib cocok dengan cookie httpOnly dari langkah start (anti-CSRF)
    // dan hanya bisa dipakai sekali.
    let cookie_state = headers
        .get(header::COOKIE)
        .and_then(|v| v.to_str().ok())
        .and_then(|h| crate::google::read_cookie(h, crate::google::OAUTH_COOKIE));
    let (Some(code), Some(given_state), Some(cookie_state)) = (q.code, q.state, cookie_state)
    else {
        let _ = state.db.audit(None, "login_google_ditolak", "state_hilang");
        return google_error(
            &state,
            "Sesi masuk Google tidak sah. Silakan coba lagi dari tombol \"Masuk dengan Google\".",
        );
    };
    if !auth::hash_eq(
        &auth::token_hash(&given_state),
        &auth::token_hash(&cookie_state),
    ) {
        let _ = state
            .db
            .audit(None, "login_google_ditolak", "state_tidak_cocok");
        return google_error(
            &state,
            "Sesi masuk Google tidak sah. Silakan coba lagi dari tombol \"Masuk dengan Google\".",
        );
    }
    let Some((nonce, verifier)) = state.google_pending.take(&given_state) else {
        let _ = state
            .db
            .audit(None, "login_google_ditolak", "state_kedaluwarsa");
        return google_error(
            &state,
            "Sesi masuk Google sudah kedaluwarsa. Silakan coba lagi.",
        );
    };
    let identity = match state
        .google_provider
        .exchange_and_verify(&cfg, &code, &verifier, &nonce)
        .await
    {
        Ok(id) => id,
        Err(e) => {
            tracing::warn!("login Google ditolak: {}", e.audit_detail());
            let _ = state
                .db
                .audit(None, "login_google_ditolak", e.audit_detail());
            let msg = match e {
                crate::google::GoogleError::EmailNotVerified => {
                    "Email akun Google ini belum terverifikasi, jadi belum bisa dipakai masuk. Verifikasi dulu emailnya di Google, atau masuk dengan username dan password."
                }
                _ => {
                    "Masuk dengan Google gagal diverifikasi. Silakan coba lagi, atau masuk dengan username dan password."
                }
            };
            return google_error(&state, msg);
        }
    };
    // Whitelist domain admin tetap berlaku untuk akun Google.
    if let Err(e) = check_email_domain(&state, &identity.email) {
        let _ = state.db.audit(
            None,
            "login_google_ditolak_domain",
            &mail::mask_email(&identity.email),
        );
        return google_error(&state, &e);
    }
    // Akun lama: cari dari sub Google dulu, lalu email sama (tanpa beda huruf
    // besar/kecil, termasuk akun pending yang belum verifikasi OTP).
    let existing = match state.db.user_by_google_sub(&identity.sub) {
        Ok(Some(u)) => Some(u),
        Ok(None) => state
            .db
            .user_by_email_including_pending(&identity.email)
            .ok()
            .flatten(),
        Err(e) => {
            tracing::error!("cari akun Google gagal: {e}");
            None
        }
    };
    let Some(user) = existing else {
        // Akun Google baru: wajib kode undangan kantor dulu, akun belum dibuat.
        let ticket = state.google_tickets.create(identity);
        return redirect_response(
            "/?google_daftar=1",
            &[
                crate::google::clear_oauth_cookie(state.config.cookie_secure),
                crate::google::ticket_cookie(&ticket, state.config.cookie_secure),
            ],
        );
    };
    // Akun pending dengan email sama: Google membuktikan email itu, aktifkan.
    let user = if user.pending {
        match state.db.activate_user(user.id, &identity.email) {
            Ok(u) => u,
            Err(EmailError::Taken) => {
                return google_error(
                    &state,
                    "Email ini sudah dipakai akun lain. Masuk dengan username dan password akun itu.",
                );
            }
            Err(EmailError::Db(e)) => {
                tracing::error!("aktivasi akun lewat Google gagal: {e}");
                return google_error(&state, "Masuk dengan Google gagal. Silakan coba lagi.");
            }
        }
    } else {
        user
    };
    match state.db.link_google_sub(user.id, &identity.sub) {
        Ok(true) => {
            let _ = state.db.audit(
                Some(user.id),
                "akun_google_tersambung",
                &mail::mask_email(&identity.email),
            );
        }
        Ok(false) => {}
        Err(EmailError::Taken) => {
            let _ = state
                .db
                .audit(Some(user.id), "login_google_ditolak", "sub_milik_akun_lain");
            return google_error(
                &state,
                "Akun Google ini sudah tersambung ke akun HuddleSpace lain.",
            );
        }
        Err(EmailError::Db(e)) => {
            tracing::error!("sambung akun Google gagal: {e}");
            return google_error(&state, "Masuk dengan Google gagal. Silakan coba lagi.");
        }
    }
    let _ = state.db.audit(
        Some(user.id),
        "login_google",
        &mail::mask_email(&identity.email),
    );
    tracing::info!("akun {} masuk (Google SSO)", user.username);
    // Sesi sama seperti jalur OTP: report kehadiran mencatat saat WebSocket
    // terhubung, tidak ada jalur khusus.
    match make_session_cookie(&state, &user) {
        Ok(cookie) => redirect_response(
            "/",
            &[
                cookie,
                crate::google::clear_oauth_cookie(state.config.cookie_secure),
            ],
        ),
        Err(res) => res,
    }
}

/// Info tiket pendaftaran Google untuk form kode undangan (email/nama sendiri).
async fn google_pending(State(state): State<AppState>, headers: HeaderMap) -> Response {
    if state.config.google().is_none() {
        return api_error(StatusCode::NOT_FOUND, "SSO Google tidak aktif");
    }
    let ticket = headers
        .get(header::COOKIE)
        .and_then(|v| v.to_str().ok())
        .and_then(|h| crate::google::read_cookie(h, crate::google::TICKET_COOKIE));
    match ticket.and_then(|t| state.google_tickets.peek(&t)) {
        Some(id) => Json(json!({
            "email": id.email,
            "name": crate::google::display_name(id.name.as_deref(), &id.email),
        }))
        .into_response(),
        None => api_error(
            StatusCode::NOT_FOUND,
            "tidak ada pendaftaran Google yang menunggu. Masuk lagi lewat tombol \"Masuk dengan Google\"",
        ),
    }
}

#[derive(Deserialize)]
struct GoogleRegisterReq {
    invite_code: String,
}

/// Selesaikan pendaftaran akun Google baru dengan kode undangan kantor.
/// Kode salah = ditolak, akun tidak dibuat (tiket hangus setelah 5x salah).
async fn google_register(
    State(state): State<AppState>,
    ClientIp(ip): ClientIp,
    headers: HeaderMap,
    Json(req): Json<GoogleRegisterReq>,
) -> Response {
    if state.config.google().is_none() {
        return api_error(StatusCode::NOT_FOUND, "SSO Google tidak aktif");
    }
    if !rate_ok(
        &state,
        format!("google-daftar-ip:{ip}"),
        CHECKS_PER_IP_10MIN,
        TEN_MIN,
    ) {
        return too_many("terlalu banyak percobaan, coba lagi 10 menit lagi");
    }
    let Some(ticket) = headers
        .get(header::COOKIE)
        .and_then(|v| v.to_str().ok())
        .and_then(|h| crate::google::read_cookie(h, crate::google::TICKET_COOKIE))
    else {
        return api_error(
            StatusCode::BAD_REQUEST,
            "sesi pendaftaran Google tidak ditemukan. Masuk lagi lewat tombol \"Masuk dengan Google\"",
        );
    };
    let Some(identity) = state.google_tickets.peek(&ticket) else {
        return api_error(
            StatusCode::BAD_REQUEST,
            "sesi pendaftaran Google sudah kedaluwarsa. Masuk lagi lewat tombol \"Masuk dengan Google\"",
        );
    };
    // Whitelist diperiksa ulang (admin bisa mengubahnya di tengah jalan).
    if let Err(e) = check_email_domain(&state, &identity.email) {
        let _ = state.db.audit(
            None,
            "login_google_ditolak_domain",
            &mail::mask_email(&identity.email),
        );
        return api_error(StatusCode::FORBIDDEN, &e);
    }
    let Some(expected) = state.config.invite_code.clone() else {
        return api_error(
            StatusCode::FORBIDDEN,
            "registrasi ditutup (kode undangan belum diatur di server)",
        );
    };
    if !auth::invite_matches(&req.invite_code, &expected) {
        state.google_tickets.wrong_attempt(&ticket);
        let _ = state
            .db
            .audit(None, "login_google_ditolak", "kode_undangan_salah");
        return api_error(StatusCode::FORBIDDEN, "kode undangan salah");
    }
    // Email/sub bisa saja baru dipakai akun lain selama tiket menunggu.
    if state
        .db
        .user_by_email_including_pending(&identity.email)
        .ok()
        .flatten()
        .is_some()
        || state
            .db
            .user_by_google_sub(&identity.sub)
            .ok()
            .flatten()
            .is_some()
    {
        state.google_tickets.consume(&ticket);
        return api_error(
            StatusCode::CONFLICT,
            "email ini sudah punya akun. Masuk lagi lewat tombol \"Masuk dengan Google\"",
        );
    }
    let display = crate::google::display_name(identity.name.as_deref(), &identity.email);
    // Password acak yang tidak diketahui siapa pun: akun Google tidak punya
    // password yang bisa ditebak; pemilik bisa membuat password lewat
    // "Lupa password?" (OTP email) bila ingin jalur password+OTP juga.
    let random_pw = auth::new_session_token();
    let hash = match tokio::task::spawn_blocking(move || auth::hash_password(&random_pw)).await {
        Ok(Ok(h)) => h,
        _ => return api_error(StatusCode::INTERNAL_SERVER_ERROR, "pendaftaran gagal"),
    };
    let avatar = serde_json::to_string(&Avatar::default()).unwrap_or_default();
    let mut created = None;
    for n in 0..100u32 {
        let username = crate::google::username_candidate(&identity.email, n);
        if state
            .db
            .user_by_username(&username)
            .ok()
            .flatten()
            .is_some()
        {
            continue;
        }
        match state.db.create_google_user(
            &username,
            &display,
            &hash,
            &avatar,
            &identity.email,
            &identity.sub,
        ) {
            Ok(u) => {
                created = Some(u);
                break;
            }
            Err(CreateUserError::UsernameTaken) => continue,
            Err(CreateUserError::Db(e)) => {
                tracing::error!("daftar Google gagal: {e}");
                break;
            }
        }
    }
    let Some(user) = created else {
        return api_error(StatusCode::INTERNAL_SERVER_ERROR, "pendaftaran gagal");
    };
    state.google_tickets.consume(&ticket);
    let _ = state.db.audit(
        Some(user.id),
        "login_google",
        &mail::mask_email(&identity.email),
    );
    tracing::info!("akun {} daftar + masuk (Google SSO)", user.username);
    let mut res = with_session(&state, &user);
    if let Ok(v) = HeaderValue::from_str(&crate::google::clear_ticket_cookie(
        state.config.cookie_secure,
    )) {
        res.headers_mut().append(header::SET_COOKIE, v);
    }
    res
}

async fn logout(State(state): State<AppState>, headers: HeaderMap) -> Response {
    if let Some((u, th)) = current_user(&state, &headers) {
        let _ = state.db.revoke_session(&th);
        // Report kehadiran: alasan berakhirnya "logout", bukan disconnect
        // yang menyusul saat klien menutup WebSocket sesudah ini.
        let _ = state.db.end_open_presence_sessions(u.id, "logout");
    }
    let mut res = Json(json!({ "ok": true })).into_response();
    if let Ok(v) = HeaderValue::from_str(&auth::clear_cookie(state.config.cookie_secure)) {
        res.headers_mut().insert(header::SET_COOKIE, v);
    }
    res
}

async fn me(State(state): State<AppState>, headers: HeaderMap) -> Response {
    match current_user(&state, &headers) {
        Some((u, _)) => Json(json!({ "user": user_json(&u) })).into_response(),
        None => api_error(StatusCode::UNAUTHORIZED, "belum masuk"),
    }
}

#[derive(Deserialize)]
struct AvatarReq {
    avatar: Avatar,
}

async fn save_avatar(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(req): Json<AvatarReq>,
) -> Response {
    let Some((u, _)) = current_user(&state, &headers) else {
        return api_error(StatusCode::UNAUTHORIZED, "belum masuk");
    };
    if let Err(e) = req.avatar.validate() {
        return api_error(StatusCode::BAD_REQUEST, &e);
    }
    let s = serde_json::to_string(&req.avatar).unwrap_or_default();
    if let Err(e) = state.db.set_avatar(u.id, &s) {
        tracing::error!("simpan avatar gagal: {e}");
        return api_error(StatusCode::INTERNAL_SERVER_ERROR, "gagal menyimpan avatar");
    }
    let mut p = state.presence();
    let out = p.hub.set_avatar(u.id, req.avatar.clone());
    p.dispatch(out);
    Json(json!({ "avatar": req.avatar })).into_response()
}

// ---------- foto wajah avatar ----------

fn photos_dir(state: &AppState) -> std::path::PathBuf {
    state.config.data_dir.join("photos")
}

/// Nama file foto yang sah: `<id>-<16 hex>.jpg|png` (tanpa path).
pub fn valid_photo_name(name: &str) -> bool {
    let Some((stem, ext)) = name.rsplit_once('.') else {
        return false;
    };
    let Some((uid, rand)) = stem.split_once('-') else {
        return false;
    };
    matches!(ext, "jpg" | "png" | "webp")
        && !uid.is_empty()
        && uid.len() <= 12
        && uid.bytes().all(|b| b.is_ascii_digit())
        && rand.len() == 16
        && rand
            .bytes()
            .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
}

/// Kenali JPEG/PNG/WebP dari byte awalnya (bukan dari header Content-Type klien).
pub fn sniff_image(b: &[u8]) -> Option<&'static str> {
    if b.len() > 3 && b[..3] == [0xFF, 0xD8, 0xFF] {
        Some("jpg")
    } else if b.len() > 8 && b[..8] == [0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A] {
        Some("png")
    } else if b.len() > 12 && &b[..4] == b"RIFF" && &b[8..12] == b"WEBP" {
        Some("webp")
    } else {
        None
    }
}

fn image_content_type(file: &str) -> &'static str {
    if file.ends_with(".png") {
        "image/png"
    } else if file.ends_with(".webp") {
        "image/webp"
    } else {
        "image/jpeg"
    }
}

/// Foto lama tidak dihapus: dipindah ke `photos/removed/` (tidak disajikan lagi).
/// Brief melarang program menghapus data pengguna; operator bisa mengosongkan
/// folder itu sendiri bila perlu.
fn retire_photo(state: &AppState, name: &str) {
    if !valid_photo_name(name) {
        return;
    }
    let dir = photos_dir(state);
    let removed = dir.join("removed");
    if let Err(e) = std::fs::create_dir_all(&removed)
        .and_then(|_| std::fs::rename(dir.join(name), removed.join(name)))
    {
        tracing::warn!("memindah foto lama {name} gagal: {e}");
    }
}

async fn upload_photo(State(state): State<AppState>, headers: HeaderMap, body: Bytes) -> Response {
    let Some((u, _)) = current_user(&state, &headers) else {
        return api_error(StatusCode::UNAUTHORIZED, "belum masuk");
    };
    if body.len() > PHOTO_MAX_BYTES {
        return api_error(
            StatusCode::PAYLOAD_TOO_LARGE,
            "Foto terlalu besar: maksimal 2 MB. Kecilkan dulu gambarnya, lalu unggah lagi.",
        );
    }
    let Some(ext) = sniff_image(&body) else {
        return api_error(
            StatusCode::BAD_REQUEST,
            "Format foto tidak didukung. Pakai gambar PNG, JPG, atau WebP.",
        );
    };
    // Nama acak baru tiap unggah → URL berubah, cache lama tidak terpakai.
    let name = format!("{}-{:016x}.{ext}", u.id, rand_u64());
    let dir = photos_dir(&state);
    if let Err(e) =
        std::fs::create_dir_all(&dir).and_then(|_| std::fs::write(dir.join(&name), &body))
    {
        tracing::error!("simpan foto gagal: {e}");
        return api_error(StatusCode::INTERNAL_SERVER_ERROR, "gagal menyimpan foto");
    }
    match state.db.set_photo(u.id, Some(&name)) {
        Ok(old) => {
            if let Some(old) = old {
                retire_photo(&state, &old);
            }
        }
        Err(e) => {
            tracing::error!("simpan foto (db) gagal: {e}");
            return api_error(StatusCode::INTERNAL_SERVER_ERROR, "gagal menyimpan foto");
        }
    }
    let mut p = state.presence();
    let out = p.hub.set_photo(u.id, Some(name.clone()));
    p.dispatch(out);
    Json(json!({ "photo": name })).into_response()
}

fn rand_u64() -> u64 {
    use rand_core::{OsRng, RngCore};
    OsRng.next_u64()
}

async fn delete_photo(State(state): State<AppState>, headers: HeaderMap) -> Response {
    let Some((u, _)) = current_user(&state, &headers) else {
        return api_error(StatusCode::UNAUTHORIZED, "belum masuk");
    };
    match state.db.set_photo(u.id, None) {
        Ok(Some(old)) => retire_photo(&state, &old),
        Ok(None) => {}
        Err(e) => {
            tracing::error!("hapus foto (db) gagal: {e}");
            return api_error(StatusCode::INTERNAL_SERVER_ERROR, "gagal menghapus foto");
        }
    }
    let mut p = state.presence();
    let out = p.hub.set_photo(u.id, None);
    p.dispatch(out);
    Json(json!({ "photo": null })).into_response()
}

async fn get_photo(
    State(state): State<AppState>,
    headers: HeaderMap,
    axum::extract::Path(file): axum::extract::Path<String>,
) -> Response {
    if current_user(&state, &headers).is_none() {
        return api_error(StatusCode::UNAUTHORIZED, "belum masuk");
    }
    if !valid_photo_name(&file) {
        return api_error(StatusCode::NOT_FOUND, "tidak ada");
    }
    match std::fs::read(photos_dir(&state).join(&file)) {
        Ok(bytes) => {
            let ct = image_content_type(&file);
            (
                [
                    (header::CONTENT_TYPE, ct),
                    // Nama file berubah tiap unggah, jadi aman di-cache lama.
                    (
                        header::CACHE_CONTROL,
                        "private, max-age=31536000, immutable",
                    ),
                ],
                bytes,
            )
                .into_response()
        }
        Err(_) => api_error(StatusCode::NOT_FOUND, "tidak ada"),
    }
}

// ---------- avatar badan dari gambar ----------

fn body_avatars_dir(state: &AppState) -> std::path::PathBuf {
    state.config.data_dir.join("body-avatars")
}

/// File lama tidak dihapus: dipindah ke `body-avatars/removed/`.
fn retire_body_avatar(state: &AppState, name: &str) {
    if !valid_photo_name(name) {
        return;
    }
    let dir = body_avatars_dir(state);
    let removed = dir.join("removed");
    if let Err(e) = std::fs::create_dir_all(&removed)
        .and_then(|_| std::fs::rename(dir.join(name), removed.join(name)))
    {
        tracing::warn!("memindah avatar badan lama {name} gagal: {e}");
    }
}

async fn upload_body_avatar(
    State(state): State<AppState>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let Some((u, _)) = current_user(&state, &headers) else {
        return api_error(StatusCode::UNAUTHORIZED, "belum masuk");
    };
    if body.is_empty() {
        return api_error(
            StatusCode::BAD_REQUEST,
            "Gambarnya kosong. Pilih file PNG, JPG, atau WebP.",
        );
    }
    if body.len() > BODY_AVATAR_MAX_BYTES {
        return api_error(
            StatusCode::PAYLOAD_TOO_LARGE,
            "Gambar avatar badan terlalu besar: maksimal 4 MB. Kecilkan dulu gambarnya, lalu unggah lagi.",
        );
    }
    let Some(ext) = sniff_image(&body) else {
        return api_error(
            StatusCode::BAD_REQUEST,
            "Format gambar tidak didukung. Pakai PNG (boleh transparan), JPG, atau WebP.",
        );
    };
    let name = format!("{}-{:016x}.{ext}", u.id, rand_u64());
    let dir = body_avatars_dir(&state);
    if let Err(e) =
        std::fs::create_dir_all(&dir).and_then(|_| std::fs::write(dir.join(&name), &body))
    {
        tracing::error!("simpan avatar badan gagal: {e}");
        return api_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "gagal menyimpan avatar badan",
        );
    }
    match state.db.set_body_avatar(u.id, Some(&name)) {
        Ok(old) => {
            if let Some(old) = old {
                retire_body_avatar(&state, &old);
            }
        }
        Err(e) => {
            tracing::error!("simpan avatar badan (db) gagal: {e}");
            return api_error(
                StatusCode::INTERNAL_SERVER_ERROR,
                "gagal menyimpan avatar badan",
            );
        }
    }
    let mut p = state.presence();
    let out = p.hub.set_body_avatar(u.id, Some(name.clone()));
    p.dispatch(out);
    Json(json!({ "body_avatar": name })).into_response()
}

async fn delete_body_avatar(State(state): State<AppState>, headers: HeaderMap) -> Response {
    let Some((u, _)) = current_user(&state, &headers) else {
        return api_error(StatusCode::UNAUTHORIZED, "belum masuk");
    };
    match state.db.set_body_avatar(u.id, None) {
        Ok(Some(old)) => retire_body_avatar(&state, &old),
        Ok(None) => {}
        Err(e) => {
            tracing::error!("hapus avatar badan (db) gagal: {e}");
            return api_error(
                StatusCode::INTERNAL_SERVER_ERROR,
                "gagal menghapus avatar badan",
            );
        }
    }
    let mut p = state.presence();
    let out = p.hub.set_body_avatar(u.id, None);
    p.dispatch(out);
    Json(json!({ "body_avatar": null })).into_response()
}

async fn get_body_avatar(
    State(state): State<AppState>,
    headers: HeaderMap,
    axum::extract::Path(file): axum::extract::Path<String>,
) -> Response {
    if current_user(&state, &headers).is_none() {
        return api_error(StatusCode::UNAUTHORIZED, "belum masuk");
    }
    if !valid_photo_name(&file) {
        return api_error(StatusCode::NOT_FOUND, "tidak ada");
    }
    match std::fs::read(body_avatars_dir(&state).join(&file)) {
        Ok(bytes) => (
            [
                (header::CONTENT_TYPE, image_content_type(&file)),
                (
                    header::CACHE_CONTROL,
                    "private, max-age=31536000, immutable",
                ),
            ],
            bytes,
        )
            .into_response(),
        Err(_) => api_error(StatusCode::NOT_FOUND, "tidak ada"),
    }
}

// ---------- avatar 3D GLB/VRM ----------

fn model_avatars_dir(state: &AppState) -> std::path::PathBuf {
    state.config.data_dir.join("model-avatars")
}

/// Nama file model yang sah: `<id>-<16 hex>.glb|vrm` (tanpa path).
pub fn valid_model_name(name: &str) -> bool {
    let Some((stem, ext)) = name.rsplit_once('.') else {
        return false;
    };
    let Some((uid, rand)) = stem.split_once('-') else {
        return false;
    };
    matches!(ext, "glb" | "vrm")
        && !uid.is_empty()
        && uid.len() <= 12
        && uid.bytes().all(|b| b.is_ascii_digit())
        && rand.len() == 16
        && rand
            .bytes()
            .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
}

/// File lama tidak dihapus: dipindah ke `model-avatars/removed/`.
fn retire_model_avatar(state: &AppState, name: &str) {
    if !valid_model_name(name) {
        return;
    }
    let dir = model_avatars_dir(state);
    let removed = dir.join("removed");
    if let Err(e) = std::fs::create_dir_all(&removed)
        .and_then(|_| std::fs::rename(dir.join(name), removed.join(name)))
    {
        tracing::warn!("memindah avatar 3D lama {name} gagal: {e}");
    }
}

async fn upload_model_avatar(
    State(state): State<AppState>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let Some((u, _)) = current_user(&state, &headers) else {
        return api_error(StatusCode::UNAUTHORIZED, "belum masuk");
    };
    if body.is_empty() {
        return api_error(
            StatusCode::BAD_REQUEST,
            "Filenya kosong. Pilih file model .glb atau .vrm.",
        );
    }
    if body.len() > MODEL_AVATAR_MAX_BYTES {
        return api_error(
            StatusCode::PAYLOAD_TOO_LARGE,
            "Model 3D terlalu besar: maksimal 50 MB. Kecilkan dulu modelnya, lalu unggah lagi.",
        );
    }
    // Ekstensi dari nama file klien; isi tetap divalidasi magic bytes glTF
    // di model::process_glb (bukan hanya ekstensi).
    let file_name = headers
        .get("x-file-name")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_ascii_lowercase();
    let ext = if file_name.ends_with(".vrm") {
        "vrm"
    } else if file_name.ends_with(".glb") {
        "glb"
    } else {
        return api_error(
            StatusCode::BAD_REQUEST,
            "Format model tidak didukung. Pakai file .glb atau .vrm.",
        );
    };
    let original_bytes = body.len();
    // Optimasi CPU-berat (dekode tekstur 4096 dsb.) di luar runtime async.
    let processed = match tokio::task::spawn_blocking(move || model::process_glb(&body)).await {
        Ok(Ok(p)) => p,
        Ok(Err(msg)) => return api_error(StatusCode::BAD_REQUEST, &msg),
        Err(e) => {
            tracing::error!("optimasi avatar 3D gagal: {e}");
            return api_error(
                StatusCode::INTERNAL_SERVER_ERROR,
                "gagal memproses model 3D",
            );
        }
    };
    let stored_bytes = processed.bytes.len();
    let name = format!("{}-{:016x}.{ext}", u.id, rand_u64());
    let dir = model_avatars_dir(&state);
    if let Err(e) = std::fs::create_dir_all(&dir)
        .and_then(|_| std::fs::write(dir.join(&name), &processed.bytes))
    {
        tracing::error!("simpan avatar 3D gagal: {e}");
        return api_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "gagal menyimpan avatar 3D",
        );
    }
    match state.db.set_model_avatar(u.id, Some(&name)) {
        Ok(old) => {
            if let Some(old) = old {
                retire_model_avatar(&state, &old);
            }
        }
        Err(e) => {
            tracing::error!("simpan avatar 3D (db) gagal: {e}");
            return api_error(
                StatusCode::INTERNAL_SERVER_ERROR,
                "gagal menyimpan avatar 3D",
            );
        }
    }
    let mut p = state.presence();
    let out = p.hub.set_model_avatar(u.id, Some(name.clone()));
    p.dispatch(out);
    Json(json!({
        "model_avatar": name,
        "original_bytes": original_bytes,
        "stored_bytes": stored_bytes,
        "triangles": processed.triangles,
        "textures_resized": processed.textures_resized,
    }))
    .into_response()
}

async fn delete_model_avatar(State(state): State<AppState>, headers: HeaderMap) -> Response {
    let Some((u, _)) = current_user(&state, &headers) else {
        return api_error(StatusCode::UNAUTHORIZED, "belum masuk");
    };
    match state.db.set_model_avatar(u.id, None) {
        Ok(Some(old)) => retire_model_avatar(&state, &old),
        Ok(None) => {}
        Err(e) => {
            tracing::error!("hapus avatar 3D (db) gagal: {e}");
            return api_error(
                StatusCode::INTERNAL_SERVER_ERROR,
                "gagal menghapus avatar 3D",
            );
        }
    }
    let mut p = state.presence();
    let out = p.hub.set_model_avatar(u.id, None);
    p.dispatch(out);
    Json(json!({ "model_avatar": null })).into_response()
}

async fn get_model_avatar(
    State(state): State<AppState>,
    headers: HeaderMap,
    axum::extract::Path(file): axum::extract::Path<String>,
) -> Response {
    if current_user(&state, &headers).is_none() {
        return api_error(StatusCode::UNAUTHORIZED, "belum masuk");
    }
    if !valid_model_name(&file) {
        return api_error(StatusCode::NOT_FOUND, "tidak ada");
    }
    // Nama file unik per versi unggahan: aman di-cache immutable; ETag
    // untuk revalidasi murah bila cache dibersihkan sebagian.
    let etag = format!("\"{file}\"");
    if headers
        .get(header::IF_NONE_MATCH)
        .and_then(|v| v.to_str().ok())
        .is_some_and(|v| v.split(',').any(|t| t.trim() == etag || t.trim() == "*"))
    {
        return (
            StatusCode::NOT_MODIFIED,
            [
                (header::ETAG, etag),
                (
                    header::CACHE_CONTROL,
                    "private, max-age=31536000, immutable".to_string(),
                ),
            ],
        )
            .into_response();
    }
    match std::fs::read(model_avatars_dir(&state).join(&file)) {
        Ok(bytes) => (
            [
                (header::CONTENT_TYPE, "model/gltf-binary".to_string()),
                (
                    header::CACHE_CONTROL,
                    "private, max-age=31536000, immutable".to_string(),
                ),
                (header::ETAG, etag),
            ],
            bytes,
        )
            .into_response(),
        Err(_) => api_error(StatusCode::NOT_FOUND, "tidak ada"),
    }
}

// ---------- gambar mediashare ----------

fn mediashare_dir(state: &AppState) -> std::path::PathBuf {
    state.config.data_dir.join("mediashare")
}

async fn upload_mediashare_image(
    State(state): State<AppState>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let Some((u, _)) = current_user(&state, &headers) else {
        return api_error(StatusCode::UNAUTHORIZED, "belum masuk");
    };
    if body.is_empty() {
        return api_error(
            StatusCode::BAD_REQUEST,
            "Gambarnya kosong. Pilih file PNG, JPG, atau WebP.",
        );
    }
    if body.len() > MEDIASHARE_IMAGE_MAX_BYTES {
        return api_error(
            StatusCode::PAYLOAD_TOO_LARGE,
            "Gambar mediashare terlalu besar: maksimal 5 MB.",
        );
    }
    let Some(ext) = sniff_image(&body) else {
        return api_error(
            StatusCode::BAD_REQUEST,
            "Format gambar tidak didukung. Pakai PNG, JPG, atau WebP.",
        );
    };
    let name = format!("{}-{:016x}.{ext}", u.id, rand_u64());
    let dir = mediashare_dir(&state);
    if let Err(e) =
        std::fs::create_dir_all(&dir).and_then(|_| std::fs::write(dir.join(&name), &body))
    {
        tracing::error!("simpan gambar mediashare gagal: {e}");
        return api_error(StatusCode::INTERNAL_SERVER_ERROR, "gagal menyimpan gambar");
    }
    Json(json!({ "image": name })).into_response()
}

async fn get_mediashare_image(
    State(state): State<AppState>,
    headers: HeaderMap,
    axum::extract::Path(file): axum::extract::Path<String>,
) -> Response {
    if current_user(&state, &headers).is_none() {
        return api_error(StatusCode::UNAUTHORIZED, "belum masuk");
    }
    if !valid_photo_name(&file) {
        return api_error(StatusCode::NOT_FOUND, "tidak ada");
    }
    match std::fs::read(mediashare_dir(&state).join(&file)) {
        Ok(bytes) => (
            [
                (header::CONTENT_TYPE, image_content_type(&file)),
                (
                    header::CACHE_CONTROL,
                    "private, max-age=31536000, immutable",
                ),
            ],
            bytes,
        )
            .into_response(),
        Err(_) => api_error(StatusCode::NOT_FOUND, "tidak ada"),
    }
}

// ---------- WebRTC: server ICE ----------

/// Daftar server ICE (STUN/TURN) dari konfigurasi. Butuh sesi karena
/// kredensial TURN tidak untuk publik. Kosong = cukup kandidat LAN.
async fn ice_servers(State(state): State<AppState>, headers: HeaderMap) -> Response {
    if current_user(&state, &headers).is_none() {
        return api_error(StatusCode::UNAUTHORIZED, "belum masuk");
    }
    let c = &state.config;
    let mut servers = Vec::new();
    if !c.stun_urls.is_empty() {
        servers.push(json!({ "urls": c.stun_urls }));
    }
    if let Some(url) = &c.turn_url {
        servers.push(json!({
            "urls": url,
            "username": c.turn_username.clone().unwrap_or_default(),
            "credential": c.turn_credential.clone().unwrap_or_default(),
        }));
    }
    Json(json!({ "iceServers": servers })).into_response()
}

// ---------- admin: log audit ----------

async fn admin_audit(State(state): State<AppState>, headers: HeaderMap) -> Response {
    let Some((u, _)) = current_user(&state, &headers) else {
        return api_error(StatusCode::UNAUTHORIZED, "belum masuk");
    };
    if !u.is_admin {
        return api_error(StatusCode::FORBIDDEN, "khusus admin");
    }
    match state.db.recent_audit(80) {
        Ok(rows) => {
            let mut names: HashMap<i64, String> = HashMap::new();
            let items: Vec<_> = rows
                .into_iter()
                .map(|r| {
                    let who = r.user_id.map(|id| {
                        names
                            .entry(id)
                            .or_insert_with(|| {
                                state
                                    .db
                                    .user_by_id(id)
                                    .ok()
                                    .flatten()
                                    .map(|u| u.display_name)
                                    .unwrap_or_else(|| format!("#{id}"))
                            })
                            .clone()
                    });
                    json!({ "ts": r.ts, "who": who, "action": r.action, "detail": r.detail })
                })
                .collect();
            Json(json!({ "items": items })).into_response()
        }
        Err(e) => {
            tracing::error!("baca audit gagal: {e}");
            api_error(StatusCode::INTERNAL_SERVER_ERROR, "gagal membaca log")
        }
    }
}

#[derive(Deserialize)]
struct AuditExportQuery {
    /// Tanggal awal inklusif "YYYY-MM-DD" (Asia/Jakarta). Bawaan: 6 hari
    /// sebelum tanggal akhir.
    from: Option<String>,
    /// Tanggal akhir inklusif "YYYY-MM-DD" (Asia/Jakarta). Bawaan: hari ini.
    to: Option<String>,
    /// "csv" (bawaan) atau "json".
    format: Option<String>,
}

/// Ekspor log audit per rentang tanggal (khusus admin, ditegakkan server
/// untuk semua format termasuk unduhan): kolom waktu WIB, pengguna,
/// peristiwa, detail. Maks. `audit::AUDIT_EXPORT_LIMIT` baris; bila
/// terpotong dinyatakan di isi file + header `X-Audit-Truncated`.
/// Ekspor yang berhasil tercatat di log audit (`audit_export`) sebelum
/// file dikirim; bila pencatatan gagal, file tidak dikirim.
async fn admin_audit_export(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(q): Query<AuditExportQuery>,
) -> Response {
    let admin = match require_admin(&state, &headers) {
        Ok(u) => u,
        Err(r) => return r,
    };
    let now = crate::db::now_secs();
    let to_days = match q.to.as_deref() {
        Some(s) => match attendance::parse_date(s) {
            Some(d) => d,
            None => {
                return api_error(
                    StatusCode::BAD_REQUEST,
                    "tanggal akhir tidak valid, pakai format YYYY-MM-DD",
                );
            }
        },
        None => attendance::jakarta_day(now),
    };
    let from_days = match q.from.as_deref() {
        Some(s) => match attendance::parse_date(s) {
            Some(d) => d,
            None => {
                return api_error(
                    StatusCode::BAD_REQUEST,
                    "tanggal awal tidak valid, pakai format YYYY-MM-DD",
                );
            }
        },
        None => to_days - 6,
    };
    if from_days > to_days {
        return api_error(
            StatusCode::BAD_REQUEST,
            "tanggal awal tidak boleh setelah tanggal akhir",
        );
    }
    if to_days - from_days > 365 {
        return api_error(
            StatusCode::BAD_REQUEST,
            "rentang ekspor maksimal 366 hari; persempit tanggalnya",
        );
    }
    let format = q.format.as_deref().unwrap_or("csv");
    if format != "csv" && format != "json" {
        return api_error(StatusCode::BAD_REQUEST, "format harus csv atau json");
    }
    // Minta satu baris lebih dari batas untuk mendeteksi pemotongan.
    let mut rows = match state.db.audit_between(
        attendance::day_start_ts(from_days),
        attendance::day_start_ts(to_days + 1),
        audit::AUDIT_EXPORT_LIMIT as i64 + 1,
    ) {
        Ok(r) => r,
        Err(e) => {
            tracing::error!("ekspor audit gagal dibaca: {e}");
            return api_error(StatusCode::INTERNAL_SERVER_ERROR, "gagal membaca log audit");
        }
    };
    let truncated = rows.len() > audit::AUDIT_EXPORT_LIMIT;
    rows.truncate(audit::AUDIT_EXPORT_LIMIT);
    let from = attendance::format_date(from_days);
    let to = attendance::format_date(to_days);
    let export = audit::build_export(&rows, &from, &to, truncated);
    let filename = format!("log-audit-{from}-sd-{to}.{format}");
    // Catat dulu, baru kirim: ekspor tanpa jejak audit tidak boleh keluar.
    let detail = format!(
        "{format} {from} s.d. {to}, {} baris{}",
        export.rows,
        if truncated {
            " (terpotong, batas 10000)"
        } else {
            ""
        }
    );
    if let Err(e) = state.db.audit(Some(admin.id), "audit_export", &detail) {
        tracing::error!("catat ekspor audit gagal: {e}");
        return api_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "gagal mencatat ekspor log audit",
        );
    }
    let rows_count = export.rows;
    let mut res = if format == "json" {
        Json(export).into_response()
    } else {
        let mut r = audit::export_csv(&export).into_response();
        r.headers_mut().insert(
            header::CONTENT_TYPE,
            HeaderValue::from_static("text/csv; charset=utf-8"),
        );
        r
    };
    if let Ok(v) = HeaderValue::from_str(&format!("attachment; filename=\"{filename}\"")) {
        res.headers_mut().insert(header::CONTENT_DISPOSITION, v);
    }
    if let Ok(v) = HeaderValue::from_str(&rows_count.to_string()) {
        res.headers_mut()
            .insert(header::HeaderName::from_static("x-audit-rows"), v);
    }
    res.headers_mut().insert(
        header::HeaderName::from_static("x-audit-truncated"),
        HeaderValue::from_static(if truncated { "true" } else { "false" }),
    );
    res
}

fn require_admin(state: &AppState, headers: &HeaderMap) -> Result<UserRow, Response> {
    let Some((u, _)) = current_user(state, headers) else {
        return Err(api_error(StatusCode::UNAUTHORIZED, "belum masuk"));
    };
    if !u.is_admin {
        return Err(api_error(StatusCode::FORBIDDEN, "khusus admin"));
    }
    Ok(u)
}

#[derive(Deserialize)]
struct AttendanceQuery {
    /// Tanggal awal inklusif "YYYY-MM-DD" (Asia/Jakarta). Bawaan: 6 hari
    /// sebelum tanggal akhir (report seminggu terakhir).
    from: Option<String>,
    /// Tanggal akhir inklusif "YYYY-MM-DD" (Asia/Jakarta). Bawaan: hari ini.
    to: Option<String>,
    /// "json" (bawaan), "csv" atau "xlsx" (unduhan).
    format: Option<String>,
    /// "1" = paksa unduhan (untuk JSON); CSV/Excel selalu unduhan.
    unduh: Option<String>,
}

/// Report kehadiran harian per akun (khusus admin, ditegakkan server):
/// total durasi terhubung di ruang, jam mulai pertama, jam akhir terakhir,
/// dan detail sesi per hari Asia/Jakarta. Lihat `attendance.rs`.
async fn admin_attendance(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(q): Query<AttendanceQuery>,
) -> Response {
    if let Err(r) = require_admin(&state, &headers) {
        return r;
    }
    let now = crate::db::now_secs();
    let to_days = match q.to.as_deref() {
        Some(s) => match attendance::parse_date(s) {
            Some(d) => d,
            None => {
                return api_error(
                    StatusCode::BAD_REQUEST,
                    "tanggal akhir tidak valid, pakai format YYYY-MM-DD",
                );
            }
        },
        None => attendance::jakarta_day(now),
    };
    let from_days = match q.from.as_deref() {
        Some(s) => match attendance::parse_date(s) {
            Some(d) => d,
            None => {
                return api_error(
                    StatusCode::BAD_REQUEST,
                    "tanggal awal tidak valid, pakai format YYYY-MM-DD",
                );
            }
        },
        None => to_days - 6,
    };
    if from_days > to_days {
        return api_error(
            StatusCode::BAD_REQUEST,
            "tanggal awal tidak boleh setelah tanggal akhir",
        );
    }
    if to_days - from_days > 365 {
        return api_error(
            StatusCode::BAD_REQUEST,
            "rentang report maksimal 366 hari; persempit tanggalnya",
        );
    }
    let format = q.format.as_deref().unwrap_or("json");
    if format != "json" && format != "csv" && format != "xlsx" {
        return api_error(StatusCode::BAD_REQUEST, "format harus json, csv, atau xlsx");
    }
    let rows = match state.db.presence_sessions_overlapping(
        attendance::day_start_ts(from_days),
        attendance::day_start_ts(to_days + 1),
    ) {
        Ok(r) => r,
        Err(e) => {
            tracing::error!("report kehadiran gagal dibaca: {e}");
            return api_error(
                StatusCode::INTERNAL_SERVER_ERROR,
                "gagal membaca report kehadiran",
            );
        }
    };
    let report = attendance::build_report(&rows, from_days, to_days, now);
    let filename = format!("kehadiran-{}-sd-{}.{}", report.from, report.to, format);
    if format == "csv" {
        let mut res = attendance::report_csv(&report).into_response();
        res.headers_mut().insert(
            header::CONTENT_TYPE,
            HeaderValue::from_static("text/csv; charset=utf-8"),
        );
        if let Ok(v) = HeaderValue::from_str(&format!("attachment; filename=\"{filename}\"")) {
            res.headers_mut().insert(header::CONTENT_DISPOSITION, v);
        }
        return res;
    }
    if format == "xlsx" {
        let space_name = state.presence().hub.space_name().to_string();
        let bytes = match attendance_xlsx::report_xlsx(&report, &space_name, now) {
            Ok(b) => b,
            Err(e) => {
                tracing::error!("report Excel gagal dibuat: {e}");
                return api_error(
                    StatusCode::INTERNAL_SERVER_ERROR,
                    "gagal membuat report Excel",
                );
            }
        };
        let mut res = bytes.into_response();
        res.headers_mut().insert(
            header::CONTENT_TYPE,
            HeaderValue::from_static(
                "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            ),
        );
        if let Ok(v) = HeaderValue::from_str(&format!("attachment; filename=\"{filename}\"")) {
            res.headers_mut().insert(header::CONTENT_DISPOSITION, v);
        }
        return res;
    }
    let mut res = Json(report).into_response();
    if q.unduh.as_deref() == Some("1")
        && let Ok(v) = HeaderValue::from_str(&format!("attachment; filename=\"{filename}\""))
    {
        res.headers_mut().insert(header::CONTENT_DISPOSITION, v);
    }
    res
}

async fn admin_users(State(state): State<AppState>, headers: HeaderMap) -> Response {
    if let Err(r) = require_admin(&state, &headers) {
        return r;
    }
    match state.db.list_users() {
        Ok(users) => Json(json!({
            "users": users.iter().map(|u| json!({
                "id": u.id, "username": u.username, "display_name": u.display_name,
                "is_admin": u.is_admin, "pending": u.pending,
            })).collect::<Vec<_>>()
        }))
        .into_response(),
        Err(e) => {
            tracing::error!("daftar pengguna gagal: {e}");
            api_error(StatusCode::INTERNAL_SERVER_ERROR, "gagal membaca pengguna")
        }
    }
}

#[derive(Deserialize)]
struct SetAdminReq {
    is_admin: bool,
}

async fn admin_set_admin(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<i64>,
    Json(req): Json<SetAdminReq>,
) -> Response {
    let u = match require_admin(&state, &headers) {
        Ok(u) => u,
        Err(r) => return r,
    };
    match state.db.set_user_admin(u.id, id, req.is_admin) {
        Ok(Ok(t)) => Json(json!({
            "user": { "id": t.id, "username": t.username, "display_name": t.display_name,
                      "is_admin": t.is_admin, "pending": t.pending }
        }))
        .into_response(),
        Ok(Err(SetAdminError::NotFound)) => {
            api_error(StatusCode::NOT_FOUND, "pengguna tidak ditemukan")
        }
        Ok(Err(SetAdminError::LastAdmin)) => api_error(
            StatusCode::CONFLICT,
            "admin terakhir tidak bisa dicabut; jadikan pengguna lain admin dulu",
        ),
        Err(e) => {
            tracing::error!("ubah admin gagal: {e}");
            api_error(StatusCode::INTERNAL_SERVER_ERROR, "gagal mengubah admin")
        }
    }
}

async fn admin_email_domains(State(state): State<AppState>, headers: HeaderMap) -> Response {
    let u = match require_admin(&state, &headers) {
        Ok(u) => u,
        Err(r) => return r,
    };
    Json(json!({
        "domains": state.db.allowed_email_domains().unwrap_or_default(),
        "my_email": u.email,
    }))
    .into_response()
}

#[derive(Deserialize)]
struct EmailDomainsReq {
    domains: Vec<String>,
}

/// Admin mengatur whitelist domain email. Kosong = semua domain boleh.
/// Tidak memutus sesi yang sedang berjalan; penegakan di daftar + login.
async fn admin_set_email_domains(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(req): Json<EmailDomainsReq>,
) -> Response {
    let u = match require_admin(&state, &headers) {
        Ok(u) => u,
        Err(r) => return r,
    };
    if req.domains.len() > 50 {
        return api_error(StatusCode::BAD_REQUEST, "maksimal 50 domain");
    }
    let mut domains: Vec<String> = Vec::new();
    for raw in &req.domains {
        if raw.trim().is_empty() {
            continue;
        }
        match validate_domain(raw) {
            Ok(d) => {
                if !domains.contains(&d) {
                    domains.push(d);
                }
            }
            Err(e) => return api_error(StatusCode::BAD_REQUEST, &e),
        }
    }
    match state.db.set_allowed_email_domains(u.id, &domains) {
        Ok(()) => Json(json!({ "domains": domains })).into_response(),
        Err(e) => {
            tracing::error!("simpan whitelist domain gagal: {e}");
            api_error(
                StatusCode::INTERNAL_SERVER_ERROR,
                "gagal menyimpan daftar domain",
            )
        }
    }
}

async fn world(State(state): State<AppState>, headers: HeaderMap) -> Response {
    if current_user(&state, &headers).is_none() {
        return api_error(StatusCode::UNAUTHORIZED, "belum masuk");
    }
    let w = state.presence().hub.world_json();
    Json((*w).clone()).into_response()
}

#[derive(Deserialize)]
struct GridReq {
    rows: u32,
    cols: u32,
    #[serde(default)]
    force: bool,
}

#[derive(Deserialize)]
struct SpaceNameReq {
    name: String,
}

/// Admin mengganti nama ruang. Tersimpan di DB, tercatat di audit, dan
/// disiarkan lewat WebSocket ke semua yang sedang online (tanpa restart).
async fn admin_space_name(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(req): Json<SpaceNameReq>,
) -> Response {
    let Some((u, _)) = current_user(&state, &headers) else {
        return api_error(StatusCode::UNAUTHORIZED, "belum masuk");
    };
    if !u.is_admin {
        return api_error(StatusCode::FORBIDDEN, "khusus admin");
    }
    let name = match brand::validate_space_name(&req.name) {
        Ok(n) => n,
        Err(e) => return api_error(StatusCode::BAD_REQUEST, &e),
    };
    let mut p = state.presence();
    match p.hub.set_space_name(u.id, &name) {
        Ok(out) => {
            p.dispatch(out);
            Json(json!({ "space_name": name })).into_response()
        }
        Err(e) => {
            tracing::error!("ubah nama ruang gagal: {e}");
            api_error(
                StatusCode::INTERNAL_SERVER_ERROR,
                "gagal menyimpan nama ruang",
            )
        }
    }
}

async fn admin_desk_grid(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(req): Json<GridReq>,
) -> Response {
    let Some((u, _)) = current_user(&state, &headers) else {
        return api_error(StatusCode::UNAUTHORIZED, "belum masuk");
    };
    if !u.is_admin {
        return api_error(StatusCode::FORBIDDEN, "khusus admin");
    }
    let mut p = state.presence();
    match p.hub.set_grid(u.id, req.rows, req.cols, req.force) {
        Ok(out) => {
            p.dispatch(out);
            let g = &p.hub.world().grid;
            Json(json!({ "rows": g.rows, "cols": g.cols, "desks": g.rows * g.cols })).into_response()
        }
        Err(GridError::Conflicts(c)) => (
            StatusCode::CONFLICT,
            Json(json!({ "error": "mengurangi meja akan melepas claim aktif; konfirmasi untuk melanjutkan", "conflicts": c })),
        )
            .into_response(),
        Err(GridError::Db(e)) => {
            tracing::error!("ubah grid gagal: {e}");
            api_error(StatusCode::INTERNAL_SERVER_ERROR, "gagal menyimpan grid")
        }
    }
}

// ---------- WebSocket ----------

/// Tolak WebSocket dari situs lain (Origin harus sama dengan Host).
fn origin_ok(headers: &HeaderMap) -> bool {
    let Some(origin) = headers.get(header::ORIGIN).and_then(|v| v.to_str().ok()) else {
        return true; // klien non-browser (mis. skrip smoke test) tidak mengirim Origin
    };
    let host = headers
        .get(header::HOST)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("");
    let origin_host = origin.split("://").nth(1).unwrap_or("");
    !host.is_empty() && origin_host == host
}

async fn ws_handler(
    State(state): State<AppState>,
    headers: HeaderMap,
    ws: Result<WebSocketUpgrade, axum::extract::ws::rejection::WebSocketUpgradeRejection>,
) -> Response {
    if !origin_ok(&headers) {
        return api_error(StatusCode::FORBIDDEN, "origin tidak diizinkan");
    }
    let Some((user, _)) = current_user(&state, &headers) else {
        return api_error(StatusCode::UNAUTHORIZED, "belum masuk");
    };
    let ws = match ws {
        Ok(ws) => ws,
        Err(e) => return e.into_response(),
    };
    ws.max_message_size(WS_MAX_MESSAGE)
        .on_upgrade(move |socket| run_socket(state, user, socket))
}

async fn run_socket(state: AppState, user: UserRow, socket: WebSocket) {
    let (mut sink, mut stream) = socket.split();
    let tx = Outbound::new();
    let rx = tx.clone();
    let id = user.id;

    // Catat sesi kehadiran sebelum masuk hub; gagal catat tidak boleh
    // menghalangi orang masuk ruang (cukup dicatat di log server).
    let presence_id = match state.db.start_presence_session(id) {
        Ok(pid) => Some(pid),
        Err(e) => {
            tracing::error!("catat sesi kehadiran {} gagal: {e}", user.username);
            None
        }
    };
    let mut replaced_presence: Option<i64> = None;
    let conn_id = {
        let mut p = state.presence();
        p.next_conn += 1;
        let conn_id = p.next_conn;
        // Akun yang sama dibuka lagi: tutup koneksi lama.
        if let Some((_, old, old_presence)) = p.conns.remove(&id) {
            replaced_presence = old_presence;
            let _ = old.enqueue(
                Arc::from(
                    serde_json::to_string(&ServerMsg::Kicked {
                        reason: "Akunmu dibuka di tab/perangkat lain.".into(),
                    })
                    .unwrap_or_default()
                    .as_str(),
                ),
                None,
                true,
            );
            let out = p.hub.leave(id);
            p.dispatch(out);
        }
        p.conns.insert(id, (conn_id, tx.clone(), presence_id));
        let info = JoinInfo {
            id,
            name: user.display_name.clone(),
            avatar: Avatar::from_db(user.avatar_json.as_deref()),
            is_admin: user.is_admin,
            photo: user.photo.clone(),
            body_avatar: user.body_avatar.clone(),
            model_avatar: user.model_avatar.clone(),
        };
        let out = p.hub.join(info, Instant::now());
        p.dispatch(out);
        conn_id
    };
    if let Some(old_pid) = replaced_presence {
        let _ = state.db.end_presence_session(old_pid, "replaced");
    }
    tracing::info!("{} terhubung", user.username);

    let writer = tokio::spawn(async move {
        while let Some(msg) = rx.recv().await {
            let kicked = msg.kicked;
            if sink
                .send(Message::Text(msg.text.as_ref().into()))
                .await
                .is_err()
            {
                break;
            }
            if kicked {
                break;
            }
        }
        let _ = sink.send(Message::Close(None)).await;
    });

    // Tanda masih terhubung untuk report kehadiran: bila server mati
    // mendadak, sesi ditutup di tanda terakhir ini (maks. meleset ±60 detik).
    let mut touch = tokio::time::interval(Duration::from_secs(60));
    touch.tick().await; // tick pertama langsung; lewati
    loop {
        let msg = tokio::select! {
            m = stream.next() => match m {
                Some(Ok(msg)) => msg,
                _ => break,
            },
            _ = touch.tick() => {
                if let Some(pid) = presence_id {
                    let _ = state.db.touch_presence_session(pid);
                }
                continue;
            }
        };
        let text = match msg {
            Message::Text(t) => t,
            Message::Close(_) => break,
            _ => continue,
        };
        let parsed: Result<ClientMsg, _> = serde_json::from_str(text.as_str());
        let mut p = state.presence();
        // Koneksi ini sudah digantikan tab lain: abaikan.
        if p.conns.get(&id).map(|(c, _, _)| *c) != Some(conn_id) {
            break;
        }
        let out = match parsed {
            Ok(m) => p.hub.handle(id, m, Instant::now()),
            Err(_) => vec![(
                id,
                ServerMsg::Error {
                    message: "pesan tidak dikenal".into(),
                },
            )],
        };
        p.dispatch(out);
    }

    {
        let mut p = state.presence();
        if p.conns.get(&id).map(|(c, _, _)| *c) == Some(conn_id) {
            p.conns.remove(&id);
            let out = p.hub.leave(id);
            p.dispatch(out);
        }
    }
    // Akhiri sesi kehadiran. Bila sudah diakhiri lebih dulu (logout /
    // digantikan tab lain), panggilan ini tidak menimpa alasan pertama.
    if let Some(pid) = presence_id {
        let _ = state.db.end_presence_session(pid, "disconnect");
    }
    tx.close();
    writer.abort();
    tracing::info!("{} terputus", user.username);
}

#[cfg(test)]
mod outbound_tests {
    use super::*;

    fn text(s: &str) -> Arc<str> {
        Arc::from(s)
    }

    #[test]
    fn move_messages_coalesce_per_mover() {
        let q = Outbound::new();
        assert!(q.enqueue(text("move-1a"), Some(1), false));
        assert!(q.enqueue(text("chat"), None, false));
        assert!(q.enqueue(text("move-1b"), Some(1), false));
        assert!(q.enqueue(text("move-2a"), Some(2), false));
        assert_eq!(q.queued_texts(), vec!["chat", "move-1b", "move-2a"]);
    }

    #[test]
    fn full_queue_evicts_oldest_move_not_important() {
        let q = Outbound::new();
        for i in 0..OUTBOUND_CAPACITY {
            assert!(q.enqueue(text(&format!("move-{i}")), Some(i as PlayerId), false));
        }
        // Pesan penting masuk: gerak tertua tergeser, kapasitas tetap.
        assert!(q.enqueue(text("chat-penting"), None, false));
        let texts = q.queued_texts();
        assert_eq!(texts.len(), OUTBOUND_CAPACITY);
        assert!(!texts.contains(&"move-0".to_string()));
        assert_eq!(texts.last().unwrap(), "chat-penting");
    }

    #[test]
    fn full_of_important_overflows_instead_of_dropping() {
        let q = Outbound::new();
        for i in 0..OUTBOUND_CAPACITY {
            assert!(q.enqueue(text(&format!("penting-{i}")), None, false));
        }
        // Gerak baru dibuang (boleh), antrean tidak berubah.
        assert!(q.enqueue(text("move-baru"), Some(9), false));
        assert_eq!(q.queued_texts().len(), OUTBOUND_CAPACITY);
        // Pesan penting berikutnya: overflow, bukan dibuang diam-diam.
        assert!(!q.enqueue(text("chat-baru"), None, false));
        assert!(!q.queued_texts().contains(&"chat-baru".to_string()));
    }
}
