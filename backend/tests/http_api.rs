//! Tes integrasi API HTTP lewat router Axum (tanpa membuka port).

use axum::{
    Router,
    body::Body,
    http::{Request, StatusCode, header},
};
use gather_rust::{
    app::{AppState, router},
    config::Config,
};
use http_body_util::BodyExt;
use serde_json::{Value, json};
use tower::ServiceExt;

struct Api {
    app: Router,
    _dir: tempfile::TempDir,
}

impl Api {
    fn new() -> Api {
        let dir = tempfile::tempdir().unwrap();
        let state = AppState::new(Config::for_tests(dir.path().to_path_buf())).unwrap();
        Api {
            app: router(state),
            _dir: dir,
        }
    }

    async fn call(
        &self,
        method: &str,
        path: &str,
        cookie: Option<&str>,
        body: Option<Value>,
    ) -> (StatusCode, Value, Option<String>) {
        let mut req = Request::builder().method(method).uri(path);
        if let Some(c) = cookie {
            req = req.header(header::COOKIE, c);
        }
        let req = match body {
            Some(b) => req
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(b.to_string()))
                .unwrap(),
            None => req.body(Body::empty()).unwrap(),
        };
        let res = self.app.clone().oneshot(req).await.unwrap();
        let status = res.status();
        let set_cookie = res
            .headers()
            .get(header::SET_COOKIE)
            .map(|v| v.to_str().unwrap().split(';').next().unwrap().to_string());
        let bytes = res.into_body().collect().await.unwrap().to_bytes();
        let json = serde_json::from_slice(&bytes).unwrap_or(Value::Null);
        (status, json, set_cookie)
    }

    async fn register(&self, user: &str) -> (StatusCode, Value, Option<String>) {
        self.call(
            "POST",
            "/api/register",
            None,
            Some(json!({ "username": user, "display_name": user.to_uppercase(), "password": "password-panjang", "invite_code": "kode-tes" })),
        )
        .await
    }
}

#[tokio::test]
async fn registration_requires_valid_invite_and_first_user_is_admin() {
    let api = Api::new();
    let (s, _, _) = api
        .call("POST", "/api/register", None, Some(json!({ "username": "mada", "display_name": "Mada", "password": "password-panjang", "invite_code": "salah" })))
        .await;
    assert_eq!(s, StatusCode::FORBIDDEN);

    let (s, body, cookie) = api.register("mada").await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(body["user"]["is_admin"], true);
    let cookie = cookie.expect("cookie sesi");

    let (s, body, _) = api.call("GET", "/api/me", Some(&cookie), None).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(body["user"]["username"], "mada");

    let (s, body, _) = api.register("moona").await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(
        body["user"]["is_admin"], false,
        "hanya pengguna pertama yang admin"
    );

    let (s, _, _) = api.register("MADA").await;
    assert_eq!(
        s,
        StatusCode::CONFLICT,
        "username unik tanpa peduli huruf besar"
    );
}

#[tokio::test]
async fn cookie_is_httponly_and_login_logout_work() {
    let api = Api::new();
    let req = Request::builder()
        .method("POST")
        .uri("/api/register")
        .header(header::CONTENT_TYPE, "application/json")
        .body(Body::from(json!({ "username": "ana", "display_name": "Ana", "password": "password-panjang", "invite_code": "kode-tes" }).to_string()))
        .unwrap();
    let res = api.app.clone().oneshot(req).await.unwrap();
    let raw = res
        .headers()
        .get(header::SET_COOKIE)
        .unwrap()
        .to_str()
        .unwrap()
        .to_string();
    assert!(raw.contains("HttpOnly") && raw.contains("SameSite=Lax"));

    let (s, _, _) = api
        .call(
            "POST",
            "/api/login",
            None,
            Some(json!({ "username": "ana", "password": "salah-salah" })),
        )
        .await;
    assert_eq!(s, StatusCode::UNAUTHORIZED);
    let (s, _, cookie) = api
        .call(
            "POST",
            "/api/login",
            None,
            Some(json!({ "username": "ANA", "password": "password-panjang" })),
        )
        .await;
    assert_eq!(s, StatusCode::OK);
    let cookie = cookie.unwrap();

    let (s, _, _) = api.call("POST", "/api/logout", Some(&cookie), None).await;
    assert_eq!(s, StatusCode::OK);
    let (s, _, _) = api.call("GET", "/api/me", Some(&cookie), None).await;
    assert_eq!(s, StatusCode::UNAUTHORIZED, "sesi dicabut setelah logout");
}

#[tokio::test]
async fn protected_routes_need_session() {
    let api = Api::new();
    for (m, p) in [("GET", "/api/me"), ("GET", "/api/world"), ("GET", "/ws")] {
        let (s, _, _) = api.call(m, p, None, None).await;
        assert_eq!(s, StatusCode::UNAUTHORIZED, "{p}");
    }
    let (s, _, _) = api
        .call("GET", "/api/me", Some("gr_session=palsu"), None)
        .await;
    assert_eq!(s, StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn avatar_is_validated_and_saved() {
    let api = Api::new();
    let (_, _, cookie) = api.register("budi").await;
    let cookie = cookie.unwrap();
    let bad = json!({ "avatar": { "skin": "merah", "hair_style": "short", "hair_color": "#000000", "shirt": "#000000", "pants": "#000000" } });
    let (s, _, _) = api
        .call("PUT", "/api/me/avatar", Some(&cookie), Some(bad))
        .await;
    assert_eq!(s, StatusCode::BAD_REQUEST);
    let good = json!({ "avatar": { "skin": "#8d5524", "hair_style": "bun", "hair_color": "#aa3355", "shirt": "#118ab2", "pants": "#222222", "glasses": true, "hat": false, "headphones": true } });
    let (s, _, _) = api
        .call("PUT", "/api/me/avatar", Some(&cookie), Some(good))
        .await;
    assert_eq!(s, StatusCode::OK);
    let (_, me, _) = api.call("GET", "/api/me", Some(&cookie), None).await;
    assert_eq!(me["user"]["avatar"]["hair_style"], "bun");
    assert_eq!(me["user"]["avatar"]["headphones"], true);
}

#[tokio::test]
async fn world_endpoint_and_admin_desk_grid() {
    let api = Api::new();
    let (_, _, admin) = api.register("admin").await;
    let (_, _, user) = api.register("biasa").await;
    let (admin, user) = (admin.unwrap(), user.unwrap());

    let (s, w, _) = api.call("GET", "/api/world", Some(&user), None).await;
    assert_eq!(s, StatusCode::OK);
    let desks = w["zones"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|z| z["kind"] == "desk")
        .count();
    assert_eq!(desks, 12);
    assert!(w["walls"].as_array().unwrap().len() > 10);

    let (s, _, _) = api
        .call(
            "PUT",
            "/api/admin/desk-grid",
            Some(&user),
            Some(json!({ "rows": 4, "cols": 6 })),
        )
        .await;
    assert_eq!(s, StatusCode::FORBIDDEN, "bukan admin");
    let (s, body, _) = api
        .call(
            "PUT",
            "/api/admin/desk-grid",
            Some(&admin),
            Some(json!({ "rows": 4, "cols": 6 })),
        )
        .await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(body["desks"], 24);
    let (_, w, _) = api.call("GET", "/api/world", Some(&user), None).await;
    assert_eq!(
        w["zones"]
            .as_array()
            .unwrap()
            .iter()
            .filter(|z| z["kind"] == "desk")
            .count(),
        24
    );
}

#[tokio::test]
async fn registration_closed_without_invite_code() {
    let dir = tempfile::tempdir().unwrap();
    let mut cfg = Config::for_tests(dir.path().to_path_buf());
    cfg.invite_code = None;
    let app = router(AppState::new(cfg).unwrap());
    let req = Request::builder()
        .method("POST")
        .uri("/api/register")
        .header(header::CONTENT_TYPE, "application/json")
        .body(Body::from(json!({ "username": "x_x", "display_name": "X", "password": "password-panjang", "invite_code": "" }).to_string()))
        .unwrap();
    assert_eq!(
        app.oneshot(req).await.unwrap().status(),
        StatusCode::FORBIDDEN
    );
}

impl Api {
    /// Kirim byte mentah (unggah foto); mengembalikan status, JSON, dan byte jawaban.
    async fn raw(
        &self,
        method: &str,
        path: &str,
        cookie: Option<&str>,
        body: Vec<u8>,
    ) -> (StatusCode, Value, Vec<u8>, Option<String>) {
        let mut req = Request::builder().method(method).uri(path);
        if let Some(c) = cookie {
            req = req.header(header::COOKIE, c);
        }
        let req = req
            .header(header::CONTENT_TYPE, "application/octet-stream")
            .body(Body::from(body))
            .unwrap();
        let res = self.app.clone().oneshot(req).await.unwrap();
        let status = res.status();
        let ct = res
            .headers()
            .get(header::CONTENT_TYPE)
            .map(|v| v.to_str().unwrap().to_string());
        let bytes = res.into_body().collect().await.unwrap().to_bytes().to_vec();
        let json = serde_json::from_slice(&bytes).unwrap_or(Value::Null);
        (status, json, bytes, ct)
    }
}

/// JPEG mini yang sah secara tanda tangan (isi tidak didekode server).
fn tiny_jpeg() -> Vec<u8> {
    let mut v = vec![
        0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, b'J', b'F', b'I', b'F', 0x00,
    ];
    v.extend(std::iter::repeat_n(0x55, 600));
    v.extend([0xFF, 0xD9]);
    v
}

#[tokio::test]
async fn photo_upload_serve_replace_and_remove() {
    let api = Api::new();
    let (_, _, c1) = api.register("mada").await;
    let c1 = c1.unwrap();
    let (_, _, c2) = api.register("moona").await;
    let c2 = c2.unwrap();

    // Tanpa sesi ditolak.
    let (s, ..) = api.raw("POST", "/api/me/photo", None, tiny_jpeg()).await;
    assert_eq!(s, StatusCode::UNAUTHORIZED);
    // Bukan JPG/PNG ditolak (dicek dari isi, bukan header).
    let (s, ..) = api
        .raw(
            "POST",
            "/api/me/photo",
            Some(&c1),
            b"<html>bukan foto</html>".to_vec(),
        )
        .await;
    assert_eq!(s, StatusCode::BAD_REQUEST);
    // Lebih dari 2 MB ditolak.
    let mut big = tiny_jpeg();
    big.resize(2 * 1024 * 1024 + 10, 0x55);
    let (s, ..) = api.raw("POST", "/api/me/photo", Some(&c1), big).await;
    assert_eq!(s, StatusCode::PAYLOAD_TOO_LARGE);

    // Unggah sah.
    let (s, body, ..) = api
        .raw("POST", "/api/me/photo", Some(&c1), tiny_jpeg())
        .await;
    assert_eq!(s, StatusCode::OK, "{body}");
    let name = body["photo"].as_str().unwrap().to_string();
    assert!(name.starts_with("1-") && name.ends_with(".jpg"), "{name}");
    // /api/me memuat foto.
    let (_, me, _) = api.call("GET", "/api/me", Some(&c1), None).await;
    assert_eq!(me["user"]["photo"], name.as_str());
    // Pengguna lain yang masuk bisa melihat; tanpa sesi tidak.
    let path = format!("/api/photos/{name}");
    let (s, _, bytes, ct) = api.raw("GET", &path, Some(&c2), vec![]).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(ct.as_deref(), Some("image/jpeg"));
    assert_eq!(bytes, tiny_jpeg());
    let (s, ..) = api.raw("GET", &path, None, vec![]).await;
    assert_eq!(s, StatusCode::UNAUTHORIZED);
    // Nama aneh / path traversal ditolak.
    for bad in [
        "..%2Fgather.sqlite",
        "1-zzzzzzzzzzzzzzzz.jpg",
        "1-0123456789abcdef.gif",
        "gather.sqlite",
    ] {
        let (s, ..) = api
            .raw("GET", &format!("/api/photos/{bad}"), Some(&c2), vec![])
            .await;
        assert_eq!(s, StatusCode::NOT_FOUND, "{bad}");
    }

    // Ganti foto: nama baru, yang lama tidak disajikan lagi.
    let (_, body, ..) = api
        .raw("POST", "/api/me/photo", Some(&c1), tiny_jpeg())
        .await;
    let name2 = body["photo"].as_str().unwrap().to_string();
    assert_ne!(name, name2);
    let (s, ..) = api.raw("GET", &path, Some(&c2), vec![]).await;
    assert_eq!(s, StatusCode::NOT_FOUND);
    // Foto lama dipindah (tidak dihapus) ke photos/removed.
    assert!(
        api._dir
            .path()
            .join("photos")
            .join("removed")
            .join(&name)
            .exists()
    );

    // Hapus foto → kembali ke wajah biasa.
    let (s, body, ..) = api.raw("DELETE", "/api/me/photo", Some(&c1), vec![]).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(body["photo"], Value::Null);
    let (_, me, _) = api.call("GET", "/api/me", Some(&c1), None).await;
    assert_eq!(me["user"]["photo"], Value::Null);
    let (s, ..) = api
        .raw("GET", &format!("/api/photos/{name2}"), Some(&c2), vec![])
        .await;
    assert_eq!(s, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn ice_config_needs_session_and_audit_log_is_admin_only() {
    let api = Api::new();
    let (s, ..) = api.call("GET", "/api/ice", None, None).await;
    assert_eq!(s, StatusCode::UNAUTHORIZED);
    let (_, _, admin) = api.register("mada").await;
    let admin = admin.unwrap();
    let (_, _, user) = api.register("moona").await;
    let user = user.unwrap();
    // Tanpa STUN/TURN di konfigurasi: daftar kosong (cukup kandidat LAN).
    let (s, body, _) = api.call("GET", "/api/ice", Some(&user), None).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(body["iceServers"], json!([]));

    let (s, ..) = api.call("GET", "/api/admin/audit", Some(&user), None).await;
    assert_eq!(s, StatusCode::FORBIDDEN);
    // Admin mengubah grid → tercatat dan terbaca di log.
    api.call(
        "PUT",
        "/api/admin/desk-grid",
        Some(&admin),
        Some(json!({ "rows": 4, "cols": 4 })),
    )
    .await;
    let (s, body, _) = api
        .call("GET", "/api/admin/audit", Some(&admin), None)
        .await;
    assert_eq!(s, StatusCode::OK);
    let items = body["items"].as_array().unwrap();
    assert!(
        items
            .iter()
            .any(|i| i["action"] == "set_desk_grid" && i["who"] == "MADA"),
        "{body}"
    );
}
