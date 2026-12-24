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
    state: AppState,
    _dir: tempfile::TempDir,
}

impl Api {
    fn new() -> Api {
        let dir = tempfile::tempdir().unwrap();
        let state = AppState::new(Config::for_tests(dir.path().to_path_buf())).unwrap();
        Api {
            app: router(state.clone()),
            state,
            _dir: dir,
        }
    }

    /// "Restart server": state + router baru dari folder data yang sama.
    fn restart(self) -> Api {
        let state = AppState::new(Config::for_tests(self._dir.path().to_path_buf())).unwrap();
        Api {
            app: router(state.clone()),
            state,
            _dir: self._dir,
        }
    }

    /// Kode OTP terakhir yang "dikirim" mode dev ke alamat ini.
    fn otp(&self, email: &str) -> String {
        self.state
            .mailer
            .last_dev_code(email)
            .expect("kode OTP di outbox dev")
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

    /// Seperti `call`, tetapi mengembalikan header + badan mentah (CSV).
    async fn call_raw(
        &self,
        path: &str,
        cookie: Option<&str>,
    ) -> (StatusCode, Option<String>, Option<String>, String) {
        let mut req = Request::builder().method("GET").uri(path);
        if let Some(c) = cookie {
            req = req.header(header::COOKIE, c);
        }
        let res = self
            .app
            .clone()
            .oneshot(req.body(Body::empty()).unwrap())
            .await
            .unwrap();
        let status = res.status();
        let ctype = res
            .headers()
            .get(header::CONTENT_TYPE)
            .map(|v| v.to_str().unwrap().to_string());
        let cdisp = res
            .headers()
            .get(header::CONTENT_DISPOSITION)
            .map(|v| v.to_str().unwrap().to_string());
        let bytes = res.into_body().collect().await.unwrap().to_bytes();
        (
            status,
            ctype,
            cdisp,
            String::from_utf8_lossy(&bytes).into_owned(),
        )
    }

    /// Daftar tanpa verifikasi: akun pending.
    async fn register_pending(&self, user: &str) -> (StatusCode, Value, Option<String>) {
        self.call(
            "POST",
            "/api/register",
            None,
            Some(json!({ "username": user, "display_name": user.to_uppercase(), "password": "password-panjang", "invite_code": "kode-tes", "email": format!("{user}@contoh.test") })),
        )
        .await
    }

    /// Daftar + masukkan OTP dari outbox dev: akun aktif + cookie sesi.
    async fn register(&self, user: &str) -> (StatusCode, Value, Option<String>) {
        let (s, b, c) = self.register_pending(user).await;
        if s != StatusCode::OK {
            return (s, b, c);
        }
        let code = self.otp(&format!("{user}@contoh.test"));
        self.call(
            "POST",
            "/api/register/verify",
            None,
            Some(json!({ "username": user, "code": code })),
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
    api.register_pending("ana").await;
    let code = api.otp("ana@contoh.test");
    let req = Request::builder()
        .method("POST")
        .uri("/api/register/verify")
        .header(header::CONTENT_TYPE, "application/json")
        .body(Body::from(
            json!({ "username": "ana", "code": code }).to_string(),
        ))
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
    // Password benar saja tidak cukup: OTP wajib, belum ada sesi.
    let (s, b, cookie) = api
        .call(
            "POST",
            "/api/login",
            None,
            Some(json!({ "username": "ANA", "password": "password-panjang" })),
        )
        .await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(b["need_otp"], true);
    assert!(cookie.is_none(), "sesi hanya setelah OTP login");
    let code = api.otp("ana@contoh.test");
    let wrong = if code == "000000" { "111111" } else { "000000" };
    let (s, _, _) = api
        .call(
            "POST",
            "/api/login/verify",
            None,
            Some(json!({ "username": "ana", "code": wrong })),
        )
        .await;
    assert_eq!(s, StatusCode::BAD_REQUEST, "OTP login salah ditolak");
    let (s, _, cookie) = api
        .call(
            "POST",
            "/api/login/verify",
            None,
            Some(json!({ "username": "ana", "code": code })),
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

    /// Seperti `raw`, plus header permintaan tambahan dan header jawaban.
    async fn raw_ex(
        &self,
        method: &str,
        path: &str,
        cookie: Option<&str>,
        headers: &[(&str, &str)],
        body: Vec<u8>,
    ) -> (StatusCode, Value, Vec<u8>, Vec<(String, String)>) {
        let mut req = Request::builder().method(method).uri(path);
        if let Some(c) = cookie {
            req = req.header(header::COOKIE, c);
        }
        for (k, v) in headers {
            req = req.header(*k, *v);
        }
        let req = req.body(Body::from(body)).unwrap();
        let res = self.app.clone().oneshot(req).await.unwrap();
        let status = res.status();
        let hdrs = res
            .headers()
            .iter()
            .map(|(k, v)| (k.as_str().to_string(), v.to_str().unwrap_or("").to_string()))
            .collect();
        let bytes = res.into_body().collect().await.unwrap().to_bytes().to_vec();
        let json = serde_json::from_slice(&bytes).unwrap_or(Value::Null);
        (status, json, bytes, hdrs)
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

/// GLB mini sah: satu segitiga, tanpa tekstur.
fn tiny_glb() -> Vec<u8> {
    let mut bin = Vec::new();
    for v in [0.0f32, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0, 0.0] {
        bin.extend_from_slice(&v.to_le_bytes());
    }
    for i in [0u32, 1, 2] {
        bin.extend_from_slice(&i.to_le_bytes());
    }
    let root = json!({
        "asset": {"version": "2.0"},
        "scene": 0, "scenes": [{"nodes": [0]}], "nodes": [{"mesh": 0}],
        "meshes": [{"primitives": [{"attributes": {"POSITION": 0}, "indices": 1}]}],
        "accessors": [
            {"bufferView": 0, "componentType": 5126, "count": 3, "type": "VEC3", "min": [0,0,0], "max": [1,1,0]},
            {"bufferView": 1, "componentType": 5125, "count": 3, "type": "SCALAR"}
        ],
        "bufferViews": [
            {"buffer": 0, "byteOffset": 0, "byteLength": 36},
            {"buffer": 0, "byteOffset": 36, "byteLength": 12}
        ],
        "buffers": [{"byteLength": bin.len()}]
    });
    let mut j = serde_json::to_vec(&root).unwrap();
    while !j.len().is_multiple_of(4) {
        j.push(b' ');
    }
    while !bin.len().is_multiple_of(4) {
        bin.push(0);
    }
    let total = 12 + 8 + j.len() + 8 + bin.len();
    let mut out = Vec::new();
    out.extend_from_slice(b"glTF");
    out.extend_from_slice(&2u32.to_le_bytes());
    out.extend_from_slice(&(total as u32).to_le_bytes());
    out.extend_from_slice(&(j.len() as u32).to_le_bytes());
    out.extend_from_slice(b"JSON");
    out.extend_from_slice(&j);
    out.extend_from_slice(&(bin.len() as u32).to_le_bytes());
    out.extend_from_slice(b"BIN\0");
    out.extend_from_slice(&bin);
    out
}

#[tokio::test]
async fn model_avatar_upload_serve_etag_replace_and_remove() {
    let api = Api::new();
    let (_, _, c1) = api.register("mada").await;
    let c1 = c1.unwrap();
    let (_, _, c2) = api.register("moona").await;
    let c2 = c2.unwrap();
    let glb = tiny_glb();

    // Tanpa sesi ditolak.
    let (s, ..) = api
        .raw_ex(
            "POST",
            "/api/me/model-avatar",
            None,
            &[("x-file-name", "a.glb")],
            glb.clone(),
        )
        .await;
    assert_eq!(s, StatusCode::UNAUTHORIZED);
    // Ekstensi salah ditolak.
    let (s, body, ..) = api
        .raw_ex(
            "POST",
            "/api/me/model-avatar",
            Some(&c1),
            &[("x-file-name", "a.obj")],
            glb.clone(),
        )
        .await;
    assert_eq!(s, StatusCode::BAD_REQUEST, "{body}");
    // Ekstensi benar tapi isi bukan GLB (magic bytes) ditolak.
    let (s, body, ..) = api
        .raw_ex(
            "POST",
            "/api/me/model-avatar",
            Some(&c1),
            &[("x-file-name", "a.vrm")],
            b"<html>bukan model</html>".to_vec(),
        )
        .await;
    assert_eq!(s, StatusCode::BAD_REQUEST, "{body}");
    assert!(
        body["error"].as_str().unwrap().contains("GLB/VRM"),
        "{body}"
    );

    // Unggah sah (.vrm juga diterima; isinya GLB).
    let (s, body, ..) = api
        .raw_ex(
            "POST",
            "/api/me/model-avatar",
            Some(&c1),
            &[("x-file-name", "avatar.vrm")],
            glb.clone(),
        )
        .await;
    assert_eq!(s, StatusCode::OK, "{body}");
    let name = body["model_avatar"].as_str().unwrap().to_string();
    assert!(name.starts_with("1-") && name.ends_with(".vrm"), "{name}");
    assert_eq!(body["original_bytes"], glb.len());
    assert_eq!(body["triangles"], 1);
    let (_, me, _) = api.call("GET", "/api/me", Some(&c1), None).await;
    assert_eq!(me["user"]["model_avatar"], name.as_str());

    // Orang lain yang masuk bisa memuat; ETag + immutable; 304 bila cocok.
    let path = format!("/api/model-avatars/{name}");
    let (s, _, bytes, hdrs) = api.raw_ex("GET", &path, Some(&c2), &[], vec![]).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(&bytes[0..4], b"glTF");
    let get = |k: &str| hdrs.iter().find(|(n, _)| n == k).map(|(_, v)| v.clone());
    assert_eq!(get("content-type").as_deref(), Some("model/gltf-binary"));
    assert!(get("cache-control").unwrap().contains("immutable"));
    let etag = get("etag").expect("etag");
    let (s, _, bytes, _) = api
        .raw_ex("GET", &path, Some(&c2), &[("if-none-match", &etag)], vec![])
        .await;
    assert_eq!(s, StatusCode::NOT_MODIFIED);
    assert!(bytes.is_empty());
    // Tanpa sesi / nama aneh ditolak.
    let (s, ..) = api.raw_ex("GET", &path, None, &[], vec![]).await;
    assert_eq!(s, StatusCode::UNAUTHORIZED);
    let (s, ..) = api
        .raw_ex(
            "GET",
            "/api/model-avatars/..%2Fgather.sqlite",
            Some(&c2),
            &[],
            vec![],
        )
        .await;
    assert_eq!(s, StatusCode::NOT_FOUND);

    // Ganti model: nama baru, lama dipindah ke removed (tidak dihapus).
    let (s, body, ..) = api
        .raw_ex(
            "POST",
            "/api/me/model-avatar",
            Some(&c1),
            &[("x-file-name", "baru.glb")],
            glb.clone(),
        )
        .await;
    assert_eq!(s, StatusCode::OK, "{body}");
    let name2 = body["model_avatar"].as_str().unwrap().to_string();
    assert_ne!(name, name2);
    let (s, ..) = api.raw_ex("GET", &path, Some(&c2), &[], vec![]).await;
    assert_eq!(s, StatusCode::NOT_FOUND);
    assert!(
        api._dir
            .path()
            .join("model-avatars")
            .join("removed")
            .join(&name)
            .exists(),
        "model lama di removed/"
    );

    // Hapus -> kembali bawaan/gambar; file dipindah ke removed.
    let (s, body, ..) = api
        .raw_ex("DELETE", "/api/me/model-avatar", Some(&c1), &[], vec![])
        .await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(body["model_avatar"], Value::Null);
    let (_, me, _) = api.call("GET", "/api/me", Some(&c1), None).await;
    assert_eq!(me["user"]["model_avatar"], Value::Null);
    assert!(
        api._dir
            .path()
            .join("model-avatars")
            .join("removed")
            .join(&name2)
            .exists()
    );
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

#[tokio::test]
async fn register_needs_email_and_otp_before_login() {
    let api = Api::new();
    let (s, b, _) = api
        .call("POST", "/api/register", None, Some(json!({ "username": "tanpa", "display_name": "T", "password": "password-panjang", "invite_code": "kode-tes" })))
        .await;
    assert_eq!(s, StatusCode::BAD_REQUEST, "email wajib: {b}");
    let (s, b, cookie) = api.register_pending("rina").await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(b["pending"], true);
    assert_eq!(b["dev_mode"], true);
    assert!(b.get("dev_code").is_none(), "kode tidak bocor di respons");
    assert!(cookie.is_none(), "belum ada sesi sebelum OTP");
    // Login sebelum verifikasi: ditolak dengan petunjuk.
    let (s, b, _) = api
        .call(
            "POST",
            "/api/login",
            None,
            Some(json!({ "username": "rina", "password": "password-panjang" })),
        )
        .await;
    assert_eq!(s, StatusCode::FORBIDDEN);
    assert_eq!(b["need_verify"], true);
    // Kode salah menghitung percobaan; kode benar mengaktifkan akun.
    let code = api.otp("rina@contoh.test");
    let wrong = if code == "000000" { "111111" } else { "000000" };
    let (s, b, _) = api
        .call(
            "POST",
            "/api/register/verify",
            None,
            Some(json!({ "username": "rina", "code": wrong })),
        )
        .await;
    assert_eq!(s, StatusCode::BAD_REQUEST);
    assert!(b["error"].as_str().unwrap().contains("sisa 4"), "{b}");
    // Kirim ulang terlalu cepat ditolak.
    let (s, b, _) = api
        .call(
            "POST",
            "/api/register/resend",
            None,
            Some(json!({ "username": "rina" })),
        )
        .await;
    assert_eq!(s, StatusCode::TOO_MANY_REQUESTS);
    assert!(b["retry_after"].as_i64().unwrap() > 0);
    let (s, b, cookie) = api
        .call(
            "POST",
            "/api/register/verify",
            None,
            Some(json!({ "username": "rina", "code": code })),
        )
        .await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(b["user"]["email"], "rina@contoh.test");
    assert_eq!(b["user"]["is_admin"], true, "akun aktif pertama = admin");
    assert!(cookie.is_some());
    // Kode sekali pakai.
    let (s, _, _) = api
        .call(
            "POST",
            "/api/register/verify",
            None,
            Some(json!({ "username": "rina", "code": code })),
        )
        .await;
    assert_eq!(s, StatusCode::BAD_REQUEST);
    // Email sama tidak bisa dipakai akun lain.
    let (s, _, _) = api
        .call("POST", "/api/register", None, Some(json!({ "username": "rina2", "display_name": "R", "password": "password-panjang", "invite_code": "kode-tes", "email": "RINA@contoh.test" })))
        .await;
    assert_eq!(s, StatusCode::CONFLICT);
}

#[tokio::test]
async fn too_many_wrong_codes_burn_the_code() {
    let api = Api::new();
    api.register_pending("budi").await;
    let code = api.otp("budi@contoh.test");
    let wrong = if code == "000000" { "111111" } else { "000000" };
    for _ in 0..5 {
        api.call(
            "POST",
            "/api/register/verify",
            None,
            Some(json!({ "username": "budi", "code": wrong })),
        )
        .await;
    }
    let (s, b, _) = api
        .call(
            "POST",
            "/api/register/verify",
            None,
            Some(json!({ "username": "budi", "code": code })),
        )
        .await;
    assert_eq!(s, StatusCode::BAD_REQUEST, "kode hangus setelah 5x salah");
    assert!(b["error"].as_str().unwrap().contains("minta kode baru"));
}

#[tokio::test]
async fn forgot_password_does_not_leak_and_reset_revokes_sessions() {
    let api = Api::new();
    let (_, _, old_cookie) = api.register("sari").await;
    let old_cookie = old_cookie.unwrap();
    let (s1, b1, _) = api
        .call(
            "POST",
            "/api/password/forgot",
            None,
            Some(json!({ "email": "sari@contoh.test" })),
        )
        .await;
    let (s2, b2, _) = api
        .call(
            "POST",
            "/api/password/forgot",
            None,
            Some(json!({ "email": "tidak-ada@contoh.test" })),
        )
        .await;
    assert_eq!((s1, s2), (StatusCode::OK, StatusCode::OK));
    assert_eq!(b1, b2, "jawaban sama untuk email terdaftar / tidak");
    // Kode dikirim di latar: tunggu sebentar.
    let mut code = None;
    for _ in 0..50 {
        tokio::time::sleep(std::time::Duration::from_millis(20)).await;
        let outbox = api.state.mailer.dev_outbox.lock().unwrap();
        code = outbox
            .iter()
            .rev()
            .find(|m| m.subject.contains("reset"))
            .map(|m| m.code.clone());
        if code.is_some() {
            break;
        }
    }
    let code = code.expect("kode reset terkirim");
    let (s, _, _) = api
        .call(
            "POST",
            "/api/password/reset",
            None,
            Some(json!({ "email": "sari@contoh.test", "code": code, "password": "pendek" })),
        )
        .await;
    assert_eq!(s, StatusCode::BAD_REQUEST, "password baru divalidasi");
    let (s, _, _) = api
        .call("POST", "/api/password/reset", None, Some(json!({ "email": "sari@contoh.test", "code": code, "password": "password-baru-123" })))
        .await;
    assert_eq!(s, StatusCode::OK);
    let (s, _, _) = api.call("GET", "/api/me", Some(&old_cookie), None).await;
    assert_eq!(s, StatusCode::UNAUTHORIZED, "sesi lama dicabut");
    let (s, _, _) = api
        .call("POST", "/api/password/reset", None, Some(json!({ "email": "sari@contoh.test", "code": code, "password": "password-lain-123" })))
        .await;
    assert_eq!(s, StatusCode::BAD_REQUEST, "kode reset sekali pakai");
    let (s, _, _) = api
        .call(
            "POST",
            "/api/login",
            None,
            Some(json!({ "username": "sari", "password": "password-baru-123" })),
        )
        .await;
    assert_eq!(s, StatusCode::OK);
}

#[tokio::test]
async fn old_account_without_email_can_login_and_add_email() {
    let api = Api::new();
    // Akun lama (Tahap 1–3): dibuat langsung di DB tanpa email.
    let hash = gather_rust::auth::hash_password("password-lama-1").unwrap();
    api.state
        .db
        .create_user("lama", "Lama", &hash, "{}")
        .unwrap();
    // Tanpa email tidak ada sesi: wajib tautkan email lewat OTP dulu.
    let (s, b, cookie) = api
        .call(
            "POST",
            "/api/login",
            None,
            Some(json!({ "username": "lama", "password": "password-lama-1" })),
        )
        .await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(b["need_email"], true);
    assert!(cookie.is_none(), "tidak ada bypass tanpa OTP");
    let (s, _, _) = api
        .call(
            "POST",
            "/api/login/email",
            None,
            Some(json!({ "username": "lama", "password": "password-lama-1", "email": "bukan-email" })),
        )
        .await;
    assert_eq!(s, StatusCode::BAD_REQUEST);
    let (s, b, _) = api
        .call(
            "POST",
            "/api/login/email",
            None,
            Some(json!({ "username": "lama", "password": "password-lama-1", "email": "Lama@Contoh.test" })),
        )
        .await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(b["need_otp"], true);
    let code = api.otp("lama@contoh.test");
    let (s, b, cookie) = api
        .call(
            "POST",
            "/api/login/email/verify",
            None,
            Some(json!({ "username": "lama", "code": code })),
        )
        .await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(b["user"]["email"], "lama@contoh.test");
    assert_eq!(b["user"]["need_email"], false);
    assert!(cookie.is_some(), "sesi setelah OTP tautan email");
}

#[tokio::test]
async fn otp_requests_are_rate_limited_per_email() {
    let api = Api::new();
    api.register("dina").await;
    // 5 kode per email per jam: permintaan berikutnya diam-diam tidak dikirim.
    let count = || {
        api.state
            .mailer
            .dev_outbox
            .lock()
            .unwrap()
            .iter()
            .filter(|m| m.to == "dina@contoh.test")
            .count()
    };
    let before = count();
    for _ in 0..8 {
        let (s, _, _) = api
            .call(
                "POST",
                "/api/password/forgot",
                None,
                Some(json!({ "email": "dina@contoh.test" })),
            )
            .await;
        assert_eq!(s, StatusCode::OK);
    }
    tokio::time::sleep(std::time::Duration::from_millis(300)).await;
    // Jeda kirim ulang 60 detik: hanya satu kode reset yang benar-benar dikirim.
    assert_eq!(count() - before, 1);
}

#[tokio::test]
async fn admin_can_rename_space_validated_persisted_and_audited() {
    let api = Api::new();
    let (s, body, _) = api.call("GET", "/api/config", None, None).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(
        body["space_name"], "HuddleSpace",
        "nama bawaan di layar masuk"
    );
    let (_, _, admin) = api.register("mada").await;
    let admin = admin.unwrap();
    let (_, _, user) = api.register("moona").await;
    let user = user.unwrap();
    let put = |cookie: Option<String>, name: Value| {
        let api = &api;
        async move {
            api.call(
                "PUT",
                "/api/admin/space-name",
                cookie.as_deref(),
                Some(json!({ "name": name })),
            )
            .await
        }
    };

    // Bukan admin / belum masuk: ditolak.
    let (s, ..) = put(Some(user.clone()), json!("Kantor Moona")).await;
    assert_eq!(s, StatusCode::FORBIDDEN);
    let (s, ..) = put(None, json!("Kantor Siapa")).await;
    assert_eq!(s, StatusCode::UNAUTHORIZED);
    // Kosong / terlalu panjang / multi-baris: ditolak.
    for bad in [json!("   "), json!("x".repeat(41)), json!("dua\nbaris")] {
        let (s, body, _) = put(Some(admin.clone()), bad.clone()).await;
        assert_eq!(s, StatusCode::BAD_REQUEST, "{bad} → {body}");
    }
    let (_, body, _) = api.call("GET", "/api/config", None, None).await;
    assert_eq!(
        body["space_name"], "HuddleSpace",
        "penolakan tidak mengubah nama"
    );

    // Admin mengganti nama (dipangkas).
    let (s, body, _) = put(Some(admin.clone()), json!("  Tim <Hore>  ")).await;
    assert_eq!(s, StatusCode::OK, "{body}");
    assert_eq!(body["space_name"], "Tim <Hore>");
    let (_, body, _) = api.call("GET", "/api/config", None, None).await;
    assert_eq!(body["space_name"], "Tim <Hore>");
    let (_, body, _) = api
        .call("GET", "/api/admin/audit", Some(&admin), None)
        .await;
    assert!(
        body["items"]
            .as_array()
            .unwrap()
            .iter()
            .any(|i| i["action"] == "set_space_name"
                && i["who"] == "MADA"
                && i["detail"] == "dari \"HuddleSpace\" ke \"Tim <Hore>\""),
        "{body}"
    );

    // Restart server: nama tetap.
    let api = api.restart();
    let (_, body, _) = api.call("GET", "/api/config", None, None).await;
    assert_eq!(
        body["space_name"], "Tim <Hore>",
        "nama bertahan setelah restart"
    );
}

#[tokio::test]
async fn email_domain_whitelist_gates_register_and_login() {
    let api = Api::new();
    let (_, _, admin) = api.register("bos").await;
    let admin = admin.unwrap();
    let (_, _, member) = api.register("anggota").await;
    let member = member.unwrap();

    // Non-admin tidak bisa mengubah whitelist.
    let (s, _, _) = api
        .call(
            "PUT",
            "/api/admin/email-domains",
            Some(&member),
            Some(json!({ "domains": ["kantor.co.id"] })),
        )
        .await;
    assert_eq!(s, StatusCode::FORBIDDEN);
    // Format domain tidak valid ditolak.
    let (s, _, _) = api
        .call(
            "PUT",
            "/api/admin/email-domains",
            Some(&admin),
            Some(json!({ "domains": ["bukan domain"] })),
        )
        .await;
    assert_eq!(s, StatusCode::BAD_REQUEST);
    // Admin memasang whitelist (dinormalisasi huruf kecil, '@' dibuang).
    let (s, b, _) = api
        .call(
            "PUT",
            "/api/admin/email-domains",
            Some(&admin),
            Some(json!({ "domains": ["@Kantor.co.id"] })),
        )
        .await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(b["domains"][0], "kantor.co.id");

    // Daftar domain luar ditolak; domain kantor lolos sampai OTP.
    let (s, b, _) = api.register_pending("luar").await;
    assert_eq!(s, StatusCode::FORBIDDEN, "{b}");
    let (s, _, _) = api
        .call(
            "POST",
            "/api/register",
            None,
            Some(json!({ "username": "dalam", "display_name": "Dalam", "password": "password-panjang", "invite_code": "kode-tes", "email": "dalam@kantor.co.id" })),
        )
        .await;
    assert_eq!(s, StatusCode::OK);

    // Login akun domain luar (anggota@contoh.test) ditolak sebelum OTP.
    let (s, b, cookie) = api
        .call(
            "POST",
            "/api/login",
            None,
            Some(json!({ "username": "anggota", "password": "password-panjang" })),
        )
        .await;
    assert_eq!(s, StatusCode::FORBIDDEN, "{b}");
    assert!(cookie.is_none());
    // Sesi yang sedang berjalan tidak diputus perubahan whitelist.
    let (s, _, _) = api.call("GET", "/api/me", Some(&member), None).await;
    assert_eq!(s, StatusCode::OK);

    // Kosongkan whitelist: semua domain boleh lagi.
    let (s, _, _) = api
        .call(
            "PUT",
            "/api/admin/email-domains",
            Some(&admin),
            Some(json!({ "domains": [] })),
        )
        .await;
    assert_eq!(s, StatusCode::OK);
    let (s, b, _) = api
        .call(
            "POST",
            "/api/login",
            None,
            Some(json!({ "username": "anggota", "password": "password-panjang" })),
        )
        .await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(b["need_otp"], true);
}

#[tokio::test]
async fn admin_attendance_report_json_csv_xlsx_and_admin_only() {
    use gather_rust::attendance::{day_start_ts, jakarta_day, parse_date};
    let api = Api::new();
    let (_, _, admin) = api.register("bos").await;
    let admin = admin.unwrap();
    let (_, member_body, member) = api.register("anggota").await;
    let member = member.unwrap();
    let member_id = member_body["user"]["id"].as_i64().unwrap();

    // Sesi anggota melewati tengah malam Jakarta: 22 Des 22:00 -> 23 Des 01:30.
    let start = day_start_ts(parse_date("2026-12-22").unwrap()) + 22 * 3600;
    let sid = api
        .state
        .db
        .start_presence_session_at(member_id, start)
        .unwrap();
    api.state
        .db
        .end_presence_session_at(sid, start + 3 * 3600 + 1800, "disconnect")
        .unwrap();
    // Sesi kedua hari yang sama: 08:00-12:00 logout.
    let start2 = day_start_ts(parse_date("2026-12-23").unwrap()) + 8 * 3600;
    let sid2 = api
        .state
        .db
        .start_presence_session_at(member_id, start2)
        .unwrap();
    api.state
        .db
        .end_presence_session_at(sid2, start2 + 4 * 3600, "logout")
        .unwrap();

    let path = "/api/admin/attendance?from=2026-12-22&to=2026-12-23";
    // Belum masuk 401, bukan admin 403 (ditegakkan server).
    let (s, _, _) = api.call("GET", path, None, None).await;
    assert_eq!(s, StatusCode::UNAUTHORIZED);
    let (s, _, _) = api.call("GET", path, Some(&member), None).await;
    assert_eq!(s, StatusCode::FORBIDDEN, "report kehadiran khusus admin");
    let (s, _, _, _) = api
        .call_raw(&format!("{path}&format=csv"), Some(&member))
        .await;
    assert_eq!(s, StatusCode::FORBIDDEN, "CSV juga khusus admin");
    let (s, _, _, _) = api
        .call_raw(&format!("{path}&format=xlsx"), Some(&member))
        .await;
    assert_eq!(s, StatusCode::FORBIDDEN, "Excel juga khusus admin");

    // Admin: JSON terpecah per hari dengan total yang benar.
    let (s, b, _) = api.call("GET", path, Some(&admin), None).await;
    assert_eq!(s, StatusCode::OK, "{b}");
    assert_eq!(b["timezone"], "Asia/Jakarta");
    let days = b["days"].as_array().unwrap();
    assert_eq!(days.len(), 2, "{b}");
    assert_eq!(days[0]["date"], "2026-12-22");
    assert_eq!(days[0]["username"], "anggota");
    assert_eq!(
        days[0]["email"], "anggota@contoh.test",
        "email di JSON report"
    );
    assert_eq!(days[0]["first_start"], "22:00:00");
    assert_eq!(days[0]["last_end"], "24:00:00");
    assert_eq!(days[0]["total_seconds"], 7200);
    assert_eq!(days[1]["date"], "2026-12-23");
    assert_eq!(days[1]["first_start"], "00:00:00");
    assert_eq!(days[1]["last_end"], "12:00:00");
    assert_eq!(days[1]["total_seconds"], 5400 + 4 * 3600);
    assert_eq!(days[1]["session_count"], 2);
    assert_eq!(days[1]["sessions"][1]["end_reason"], "keluar (logout)");

    // CSV unduhan: header, nama file, isi.
    let (s, ctype, cdisp, body) = api
        .call_raw(&format!("{path}&format=csv"), Some(&admin))
        .await;
    assert_eq!(s, StatusCode::OK);
    assert!(ctype.unwrap().starts_with("text/csv"));
    assert!(
        cdisp
            .unwrap()
            .contains("kehadiran-2026-12-22-sd-2026-12-23.csv")
    );
    assert!(
        body.contains("tanggal,username,nama,email,masuk_pertama"),
        "{body}"
    );
    assert!(
        body.contains("2026-12-23,anggota,ANGGOTA,anggota@contoh.test,00:00:00,12:00:00,19800"),
        "email di CSV report: {body}"
    );

    // Excel unduhan: header, nama file, badan zip xlsx.
    let (s, ctype, cdisp, body) = api
        .call_raw(&format!("{path}&format=xlsx"), Some(&admin))
        .await;
    assert_eq!(s, StatusCode::OK);
    assert!(ctype.unwrap().contains("spreadsheetml.sheet"));
    assert!(
        cdisp
            .unwrap()
            .contains("kehadiran-2026-12-22-sd-2026-12-23.xlsx")
    );
    assert!(body.starts_with("PK"), "xlsx adalah zip");

    // Tanggal/format tidak valid ditolak jelas.
    for bad in [
        "/api/admin/attendance?from=2026-02-30&to=2026-12-23",
        "/api/admin/attendance?from=2026-12-23&to=2026-12-22",
        "/api/admin/attendance?from=2020-01-01&to=2026-12-23",
        "/api/admin/attendance?format=pdf",
    ] {
        let (s, _, _) = api.call("GET", bad, Some(&admin), None).await;
        assert_eq!(s, StatusCode::BAD_REQUEST, "{bad}");
    }

    // Sesi yang masih berjalan ditandai berjalan pada report hari ini.
    let now = gather_rust::db::now_secs();
    api.state
        .db
        .start_presence_session_at(member_id, now - 1800)
        .unwrap();
    let today = gather_rust::attendance::format_date(jakarta_day(now));
    let (s, b, _) = api
        .call(
            "GET",
            &format!("/api/admin/attendance?from={today}&to={today}"),
            Some(&admin),
            None,
        )
        .await;
    assert_eq!(s, StatusCode::OK, "{b}");
    let row = b["days"]
        .as_array()
        .unwrap()
        .iter()
        .find(|d| d["username"] == "anggota")
        .expect("baris anggota hari ini");
    assert_eq!(row["running"], true);
    assert!(row["total_seconds"].as_i64().unwrap() >= 1800);
}

#[tokio::test]
async fn admin_audit_export_csv_json_admin_only_and_recorded() {
    use gather_rust::attendance::{format_date, jakarta_day};
    let api = Api::new();
    let (_, _, admin) = api.register("bos").await;
    let admin = admin.unwrap();
    let (_, member_body, member) = api.register("anggota").await;
    let member = member.unwrap();
    let member_id = member_body["user"]["id"].as_i64().unwrap();

    // Peristiwa mic anggota hari ini (seperti dicatat hub saat transisi).
    api.state
        .db
        .audit(Some(member_id), "mic_on", "area terbuka")
        .unwrap();
    api.state
        .db
        .audit(Some(member_id), "mic_off", "area terbuka")
        .unwrap();
    let today = format_date(jakarta_day(gather_rust::db::now_secs()));
    let base = format!("/api/admin/audit/export?from={today}&to={today}");

    // Belum masuk 401; bukan admin 403 untuk CSV maupun JSON (unduhan
    // ditegakkan server, bukan hanya tombol disembunyikan).
    let (s, _, _) = api.call("GET", &base, None, None).await;
    assert_eq!(s, StatusCode::UNAUTHORIZED);
    for format in ["csv", "json"] {
        let (s, _, _, _) = api
            .call_raw(&format!("{base}&format={format}"), Some(&member))
            .await;
        assert_eq!(s, StatusCode::FORBIDDEN, "ekspor {format} khusus admin");
    }

    // Admin CSV: header, nama file, kolom waktu WIB/pengguna/peristiwa/detail.
    let (s, ctype, cdisp, body) = api
        .call_raw(&format!("{base}&format=csv"), Some(&admin))
        .await;
    assert_eq!(s, StatusCode::OK, "{body}");
    assert!(ctype.unwrap().starts_with("text/csv"));
    assert!(
        cdisp
            .unwrap()
            .contains(&format!("log-audit-{today}-sd-{today}.csv"))
    );
    assert!(
        body.contains("waktu_wib,pengguna,username,peristiwa,kode_peristiwa,detail"),
        "{body}"
    );
    assert!(
        body.contains("WIB,ANGGOTA,anggota,Mic menyala,mic_on,area terbuka"),
        "{body}"
    );
    assert!(
        body.contains("WIB,ANGGOTA,anggota,Mic mati,mic_off,area terbuka"),
        "{body}"
    );

    // Admin JSON: metadata rentang/batas/terpotong + item berlabel Indonesia.
    let (s, b, _) = api
        .call("GET", &format!("{base}&format=json"), Some(&admin), None)
        .await;
    assert_eq!(s, StatusCode::OK, "{b}");
    assert_eq!(b["from"], today);
    assert_eq!(b["to"], today);
    assert_eq!(b["timezone"], "Asia/Jakarta");
    assert_eq!(b["limit"], 10000);
    assert_eq!(b["truncated"], false);
    let items = b["items"].as_array().unwrap();
    assert_eq!(b["rows"].as_u64().unwrap() as usize, items.len());
    let mic_on = items
        .iter()
        .find(|i| i["kode_peristiwa"] == "mic_on")
        .expect("mic_on di ekspor JSON");
    assert_eq!(mic_on["peristiwa"], "Mic menyala");
    assert_eq!(mic_on["pengguna"], "ANGGOTA");
    assert_eq!(mic_on["username"], "anggota");
    assert!(mic_on["waktu_wib"].as_str().unwrap().ends_with("WIB"));

    // Ekspor tercatat di log audit (panel admin melihatnya)...
    let (s, b, _) = api
        .call("GET", "/api/admin/audit", Some(&admin), None)
        .await;
    assert_eq!(s, StatusCode::OK, "{b}");
    assert!(
        b["items"]
            .as_array()
            .unwrap()
            .iter()
            .any(|i| i["action"] == "audit_export"),
        "ekspor tercatat: {b}"
    );
    // ...dan ekspor berikutnya memuat catatan ekspor sebelumnya.
    let (s, b, _) = api
        .call("GET", &format!("{base}&format=json"), Some(&admin), None)
        .await;
    assert_eq!(s, StatusCode::OK, "{b}");
    assert!(
        b["items"]
            .as_array()
            .unwrap()
            .iter()
            .any(|i| i["kode_peristiwa"] == "audit_export" && i["peristiwa"] == "Ekspor log audit"),
        "{b}"
    );

    // Tanggal/format tidak valid ditolak jelas.
    for bad in [
        "/api/admin/audit/export?from=2026-02-30&to=2026-12-23",
        "/api/admin/audit/export?from=2026-12-23&to=2026-12-22",
        "/api/admin/audit/export?from=2020-01-01&to=2026-12-23",
        "/api/admin/audit/export?format=xlsx",
    ] {
        let (s, _, _) = api.call("GET", bad, Some(&admin), None).await;
        assert_eq!(s, StatusCode::BAD_REQUEST, "{bad}");
    }
}

#[tokio::test]
async fn version_endpoint_matches_injected_meta_and_cache_headers() {
    // Frontend contoh: index.html + satu aset ber-hash.
    let dir = tempfile::tempdir().unwrap();
    let static_dir = dir.path().join("static");
    std::fs::create_dir_all(static_dir.join("assets")).unwrap();
    std::fs::write(
        static_dir.join("index.html"),
        "<!DOCTYPE html><html><head><title>HuddleSpace</title></head>\
         <body><script src=\"/assets/index-abc123.js\"></script></body></html>",
    )
    .unwrap();
    std::fs::write(static_dir.join("assets/index-abc123.js"), "console.log(1)").unwrap();
    let mut config = Config::for_tests(dir.path().to_path_buf());
    config.static_dir = static_dir;
    let app = router(AppState::new(config).unwrap());

    let mut results = Vec::new();
    for path in ["/", "/assets/index-abc123.js", "/api/version"] {
        let res = app
            .clone()
            .oneshot(Request::builder().uri(path).body(Body::empty()).unwrap())
            .await
            .unwrap();
        let status = res.status();
        let cache = res
            .headers()
            .get(header::CACHE_CONTROL)
            .map(|v| v.to_str().unwrap().to_string());
        let bytes = res.into_body().collect().await.unwrap().to_bytes();
        results.push((status, cache, String::from_utf8_lossy(&bytes).into_owned()));
    }

    // index.html: tidak di-cache agresif + meta versi tersuntik.
    assert_eq!(results[0].0, StatusCode::OK);
    assert_eq!(results[0].1.as_deref(), Some("no-cache"));
    let meta = results[0]
        .2
        .split("name=\"gr-build\" content=\"")
        .nth(1)
        .and_then(|s| s.split('"').next())
        .expect("meta gr-build tersuntik di index.html");
    assert!(!meta.is_empty());
    // Aset ber-hash: cache panjang immutable.
    assert_eq!(results[1].0, StatusCode::OK);
    assert_eq!(
        results[1].1.as_deref(),
        Some("public, max-age=31536000, immutable")
    );
    // Endpoint versi: no-store, dan sama dengan meta yang dimuat klien.
    assert_eq!(results[2].0, StatusCode::OK);
    assert_eq!(results[2].1.as_deref(), Some("no-store"));
    let api: Value = serde_json::from_str(&results[2].2).unwrap();
    assert_eq!(api["version"], meta);
}
