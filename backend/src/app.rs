//! Router Axum: API REST (auth, avatar, admin), WebSocket presence, dan file
//! statis frontend (satu proses, satu port).

use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
    time::Instant,
};

use axum::{
    Json, Router,
    body::Bytes,
    extract::{
        State, WebSocketUpgrade,
        ws::{Message, WebSocket},
    },
    http::{HeaderMap, HeaderValue, StatusCode, header},
    response::{IntoResponse, Response},
    routing::{get, post, put},
};
use futures_util::{SinkExt, StreamExt};
use serde::Deserialize;
use serde_json::json;
use tokio::sync::mpsc;
use tower_http::{
    services::{ServeDir, ServeFile},
    set_header::SetResponseHeaderLayer,
};

use crate::{
    auth::{self, LoginLimiter},
    avatar::Avatar,
    config::Config,
    db::{CreateUserError, Db, UserRow},
    hub::{GridError, Hub, JoinInfo, Outbox},
    protocol::{ClientMsg, ServerMsg},
    space::PlayerId,
    world::WorldDef,
};

/// Pesan WS terbesar (SDP WebRTC dengan kamera + layar bisa > 16 KB).
const WS_MAX_MESSAGE: usize = 64 * 1024;
/// Foto wajah: maks 2 MB (klien sudah mengompres ke JPEG kecil).
pub const PHOTO_MAX_BYTES: usize = 2 * 1024 * 1024;

/// Hub + koneksi aktif di bawah satu kunci, supaya urutan pesan konsisten.
pub struct Presence {
    pub hub: Hub,
    conns: HashMap<PlayerId, (u64, mpsc::UnboundedSender<String>)>,
    next_conn: u64,
}

impl Presence {
    fn dispatch(&self, out: Outbox) {
        for (to, msg) in out {
            if let Some((_, tx)) = self.conns.get(&to)
                && let Ok(s) = serde_json::to_string(&msg)
            {
                let _ = tx.send(s);
            }
        }
    }
}

#[derive(Clone)]
pub struct AppState {
    pub db: Db,
    pub config: Arc<Config>,
    pub presence: Arc<Mutex<Presence>>,
    pub limiter: Arc<LoginLimiter>,
}

impl AppState {
    pub fn new(config: Config) -> Result<AppState, String> {
        let db = Db::open(&config.data_dir)?;
        let hub = Hub::new(WorldDef::embedded(), db.clone())?;
        Ok(AppState {
            db,
            config: Arc::new(config),
            presence: Arc::new(Mutex::new(Presence {
                hub,
                conns: HashMap::new(),
                next_conn: 0,
            })),
            limiter: Arc::new(LoginLimiter::default()),
        })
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
    let api = Router::new()
        .route("/api/health", get(|| async { Json(json!({ "ok": true })) }))
        .route("/api/config", get(public_config))
        .route("/api/register", post(register))
        .route("/api/login", post(login))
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
        .route("/api/ice", get(ice_servers))
        .route("/api/world", get(world))
        .route("/api/admin/desk-grid", put(admin_desk_grid))
        .route("/api/admin/audit", get(admin_audit))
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
    })
}

fn with_session(state: &AppState, user: &UserRow) -> Response {
    let token = auth::new_session_token();
    if let Err(e) =
        state
            .db
            .create_session(&auth::token_hash(&token), user.id, auth::SESSION_TTL_SECS)
    {
        tracing::error!("gagal membuat sesi: {e}");
        return api_error(StatusCode::INTERNAL_SERVER_ERROR, "gagal membuat sesi");
    }
    let mut res = Json(json!({ "user": user_json(user) })).into_response();
    if let Ok(v) = HeaderValue::from_str(&auth::session_cookie(&token, state.config.cookie_secure))
    {
        res.headers_mut().insert(header::SET_COOKIE, v);
    }
    res
}

// ---------- handlers ----------

async fn public_config(State(state): State<AppState>) -> Json<serde_json::Value> {
    Json(json!({ "registration_open": state.config.invite_code.is_some() }))
}

#[derive(Deserialize)]
struct RegisterReq {
    username: String,
    display_name: String,
    password: String,
    invite_code: String,
}

async fn register(State(state): State<AppState>, Json(req): Json<RegisterReq>) -> Response {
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
    for check in [
        auth::validate_username(&username),
        auth::validate_display_name(&display),
        auth::validate_password(&req.password),
    ] {
        if let Err(e) = check {
            return api_error(StatusCode::BAD_REQUEST, e);
        }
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
    let avatar = serde_json::to_string(&Avatar::default()).unwrap_or_default();
    match state.db.create_user(&username, &display, &hash, &avatar) {
        Ok(user) => with_session(&state, &user),
        Err(CreateUserError::UsernameTaken) => {
            api_error(StatusCode::CONFLICT, "username sudah dipakai")
        }
        Err(CreateUserError::Db(e)) => {
            tracing::error!("registrasi gagal: {e}");
            api_error(StatusCode::INTERNAL_SERVER_ERROR, "registrasi gagal")
        }
    }
}

#[derive(Deserialize)]
struct LoginReq {
    username: String,
    password: String,
}

async fn login(State(state): State<AppState>, Json(req): Json<LoginReq>) -> Response {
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
        (true, Some(u)) => {
            state.limiter.success(&username);
            with_session(&state, &u)
        }
        _ => {
            state.limiter.fail(&username, Instant::now());
            api_error(StatusCode::UNAUTHORIZED, "username atau password salah")
        }
    }
}

async fn logout(State(state): State<AppState>, headers: HeaderMap) -> Response {
    if let Some((_, th)) = current_user(&state, &headers) {
        let _ = state.db.revoke_session(&th);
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
    matches!(ext, "jpg" | "png")
        && !uid.is_empty()
        && uid.len() <= 12
        && uid.bytes().all(|b| b.is_ascii_digit())
        && rand.len() == 16
        && rand
            .bytes()
            .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
}

/// Kenali JPEG/PNG dari byte awalnya (bukan dari header Content-Type klien).
pub fn sniff_image(b: &[u8]) -> Option<&'static str> {
    if b.len() > 3 && b[..3] == [0xFF, 0xD8, 0xFF] {
        Some("jpg")
    } else if b.len() > 8 && b[..8] == [0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A] {
        Some("png")
    } else {
        None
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
        return api_error(StatusCode::PAYLOAD_TOO_LARGE, "foto maksimal 2 MB");
    }
    let Some(ext) = sniff_image(&body) else {
        return api_error(StatusCode::BAD_REQUEST, "foto harus JPG atau PNG");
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
            let ct = if file.ends_with(".png") {
                "image/png"
            } else {
                "image/jpeg"
            };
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
    let (tx, mut rx) = mpsc::unbounded_channel::<String>();
    let id = user.id;

    let conn_id = {
        let mut p = state.presence();
        p.next_conn += 1;
        let conn_id = p.next_conn;
        // Akun yang sama dibuka lagi: tutup koneksi lama.
        if let Some((_, old)) = p.conns.remove(&id) {
            let _ = old.send(
                serde_json::to_string(&ServerMsg::Kicked {
                    reason: "Akunmu dibuka di tab/perangkat lain.".into(),
                })
                .unwrap_or_default(),
            );
            let out = p.hub.leave(id);
            p.dispatch(out);
        }
        p.conns.insert(id, (conn_id, tx));
        let info = JoinInfo {
            id,
            name: user.display_name.clone(),
            avatar: Avatar::from_db(user.avatar_json.as_deref()),
            is_admin: user.is_admin,
            photo: user.photo.clone(),
        };
        let out = p.hub.join(info, Instant::now());
        p.dispatch(out);
        conn_id
    };
    tracing::info!("{} terhubung", user.username);

    let writer = tokio::spawn(async move {
        while let Some(s) = rx.recv().await {
            let kicked = s.contains("\"t\":\"kicked\"");
            if sink.send(Message::Text(s.into())).await.is_err() {
                break;
            }
            if kicked {
                break;
            }
        }
        let _ = sink.send(Message::Close(None)).await;
    });

    while let Some(Ok(msg)) = stream.next().await {
        let text = match msg {
            Message::Text(t) => t,
            Message::Close(_) => break,
            _ => continue,
        };
        let parsed: Result<ClientMsg, _> = serde_json::from_str(text.as_str());
        let mut p = state.presence();
        // Koneksi ini sudah digantikan tab lain: abaikan.
        if p.conns.get(&id).map(|(c, _)| *c) != Some(conn_id) {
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
        if p.conns.get(&id).map(|(c, _)| *c) == Some(conn_id) {
            p.conns.remove(&id);
            let out = p.hub.leave(id);
            p.dispatch(out);
        }
    }
    writer.abort();
    tracing::info!("{} terputus", user.username);
}
