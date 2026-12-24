//! Tes integrasi SSO Google dengan mock penyedia (tanpa memanggil Google).
//! Alur sungguhan yang diuji: start (state+PKCE+cookie) -> callback ->
//! sesi / tiket kode undangan -> akun dibuat.

use std::{collections::HashMap, sync::Arc};

use axum::{
    Router,
    body::Body,
    http::{Request, StatusCode, header},
};
use gather_rust::{
    app::{AppState, router},
    config::Config,
    google::{GoogleConfig, GoogleError, GoogleFuture, GoogleIdentity, GoogleProvider},
};
use http_body_util::BodyExt;
use serde_json::{Value, json};
use tower::ServiceExt;

/// Mock: `code` menentukan identitas/galanya.
struct MockGoogle {
    by_code: HashMap<String, Result<GoogleIdentity, GoogleError>>,
}

impl GoogleProvider for MockGoogle {
    fn exchange_and_verify<'a>(
        &'a self,
        _cfg: &'a GoogleConfig,
        code: &'a str,
        code_verifier: &'a str,
        nonce: &'a str,
    ) -> GoogleFuture<'a> {
        assert!(!code_verifier.is_empty(), "PKCE verifier diteruskan");
        assert!(!nonce.is_empty(), "nonce diteruskan");
        let r = self
            .by_code
            .get(code)
            .cloned()
            .unwrap_or(Err(GoogleError::TokenExchange("code tak dikenal".into())));
        Box::pin(async move { r })
    }
}

fn identity(sub: &str, email: &str, name: &str) -> GoogleIdentity {
    GoogleIdentity {
        sub: sub.into(),
        email: email.into(),
        name: Some(name.into()),
    }
}

struct Api {
    app: Router,
    state: AppState,
    _dir: tempfile::TempDir,
}

impl Api {
    fn new(mock: MockGoogle) -> Api {
        Self::with_config(mock, true)
    }

    fn with_config(mock: MockGoogle, google_on: bool) -> Api {
        let dir = tempfile::tempdir().unwrap();
        let mut cfg = Config::for_tests(dir.path().to_path_buf());
        if google_on {
            cfg.google_client_id = Some("client-tes".into());
            cfg.google_client_secret = Some("secret-tes".into());
            cfg.google_redirect_uri =
                Some("https://huddlespace.drife.delivery/api/auth/google/callback".into());
        }
        let mut state = AppState::new(cfg).unwrap();
        state.set_google_provider(Arc::new(mock));
        Api {
            app: router(state.clone()),
            state,
            _dir: dir,
        }
    }

    /// (status, location, semua set-cookie, json)
    async fn call(
        &self,
        method: &str,
        path: &str,
        cookie: Option<&str>,
        body: Option<Value>,
    ) -> (StatusCode, Option<String>, Vec<String>, Value) {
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
        let location = res
            .headers()
            .get(header::LOCATION)
            .map(|v| v.to_str().unwrap().to_string());
        let cookies: Vec<String> = res
            .headers()
            .get_all(header::SET_COOKIE)
            .iter()
            .map(|v| v.to_str().unwrap().to_string())
            .collect();
        let bytes = res.into_body().collect().await.unwrap().to_bytes();
        let json = serde_json::from_slice(&bytes).unwrap_or(Value::Null);
        (status, location, cookies, json)
    }

    /// Daftar akun lokal aktif (OTP dari outbox dev), kembalikan cookie sesi.
    async fn register_local(&self, user: &str, email: &str) -> String {
        let (s, _, _, _) = self
            .call(
                "POST",
                "/api/register",
                None,
                Some(json!({ "username": user, "display_name": user, "password": "password-panjang", "invite_code": "kode-tes", "email": email })),
            )
            .await;
        assert_eq!(s, StatusCode::OK, "daftar {user}");
        let code = self.state.mailer.last_dev_code(email).expect("OTP dev");
        let (s, _, cookies, _) = self
            .call(
                "POST",
                "/api/register/verify",
                None,
                Some(json!({ "username": user, "code": code })),
            )
            .await;
        assert_eq!(s, StatusCode::OK, "verifikasi {user}");
        cookie_pair(&cookies, "gr_session").expect("cookie sesi")
    }

    /// GET start: kembalikan (location Google, cookie oauth, state).
    async fn google_start(&self) -> (String, String, String) {
        let (s, loc, cookies, _) = self.call("GET", "/api/auth/google/start", None, None).await;
        assert_eq!(s, StatusCode::FOUND);
        let loc = loc.expect("location");
        let cookie = cookie_pair(&cookies, "gr_google_oauth").expect("cookie oauth");
        let state = query_param(&loc, "state").expect("state di URL Google");
        (loc, cookie, state)
    }

    async fn google_callback(
        &self,
        code: &str,
        cookie: &str,
        state: &str,
    ) -> (StatusCode, Option<String>, Vec<String>, Value) {
        self.call(
            "GET",
            &format!("/api/auth/google/callback?code={code}&state={state}"),
            Some(cookie),
            None,
        )
        .await
    }

    async fn me(&self, cookie: &str) -> (StatusCode, Value) {
        let (s, _, _, b) = self.call("GET", "/api/me", Some(cookie), None).await;
        (s, b)
    }

    fn audit_actions(&self) -> Vec<String> {
        self.state
            .db
            .recent_audit(50)
            .unwrap()
            .into_iter()
            .map(|a| a.action)
            .collect()
    }
}

fn cookie_pair(cookies: &[String], name: &str) -> Option<String> {
    cookies
        .iter()
        .find(|c| c.starts_with(&format!("{name}=")))
        .map(|c| c.split(';').next().unwrap().to_string())
        .filter(|c| c.len() > name.len() + 1)
}

fn query_param(url: &str, key: &str) -> Option<String> {
    url.split('?')
        .nth(1)?
        .split('&')
        .find_map(|kv| kv.strip_prefix(&format!("{key}=")))
        .map(str::to_string)
}

#[tokio::test]
async fn sso_off_when_env_empty_or_partial() {
    let api = Api::with_config(
        MockGoogle {
            by_code: HashMap::new(),
        },
        false,
    );
    let (s, _, _, cfg) = api.call("GET", "/api/config", None, None).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(cfg["google_sso"], false, "tombol tidak tampil");
    let (s, loc, cookies, _) = api.call("GET", "/api/auth/google/start", None, None).await;
    assert_eq!(s, StatusCode::FOUND);
    assert!(loc.unwrap().contains("google_error="), "ditolak aman");
    assert!(cookie_pair(&cookies, "gr_session").is_none());
    let (s, loc, _, _) = api
        .call(
            "GET",
            "/api/auth/google/callback?code=x&state=y",
            None,
            None,
        )
        .await;
    assert_eq!(s, StatusCode::FOUND);
    assert!(loc.unwrap().contains("google_error="));
    let (s, _, _, _) = api
        .call(
            "POST",
            "/api/auth/google/register",
            None,
            Some(json!({ "invite_code": "kode-tes" })),
        )
        .await;
    assert_eq!(s, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn start_url_has_pkce_state_nonce_and_config_flag() {
    let api = Api::new(MockGoogle {
        by_code: HashMap::new(),
    });
    let (_, _, _, cfg) = api.call("GET", "/api/config", None, None).await;
    assert_eq!(cfg["google_sso"], true);
    let (loc, cookie, _state) = api.google_start().await;
    assert!(loc.starts_with("https://accounts.google.com/o/oauth2/v2/auth?"));
    assert!(loc.contains("code_challenge_method=S256"));
    assert!(loc.contains("code_challenge="));
    assert!(loc.contains("nonce="));
    assert!(loc.contains("scope=openid%20email%20profile"));
    assert!(loc.contains(
        "redirect_uri=https%3A%2F%2Fhuddlespace.drife.delivery%2Fapi%2Fauth%2Fgoogle%2Fcallback"
    ));
    assert!(!loc.contains("secret-tes"), "secret tidak ke browser");
    assert!(cookie.starts_with("gr_google_oauth="));
}

#[tokio::test]
async fn wrong_state_is_rejected_without_session() {
    let mut by_code = HashMap::new();
    by_code.insert(
        "sah".into(),
        Ok(identity("sub-1", "budi@kantor.test", "Budi")),
    );
    let api = Api::new(MockGoogle { by_code });
    let (_loc, cookie, _state) = api.google_start().await;
    let (s, loc, cookies, _) = api.google_callback("sah", &cookie, "state-palsu").await;
    assert_eq!(s, StatusCode::FOUND);
    assert!(loc.unwrap().contains("google_error="));
    assert!(cookie_pair(&cookies, "gr_session").is_none(), "tanpa sesi");
    assert!(api.audit_actions().contains(&"login_google_ditolak".into()));
    // Tanpa cookie oauth sama sekali juga ditolak.
    let (_loc, _cookie, state) = api.google_start().await;
    let (s, loc, cookies, _) = api
        .call(
            "GET",
            &format!("/api/auth/google/callback?code=sah&state={state}"),
            None,
            None,
        )
        .await;
    assert_eq!(s, StatusCode::FOUND);
    assert!(loc.unwrap().contains("google_error="));
    assert!(cookie_pair(&cookies, "gr_session").is_none());
}

#[tokio::test]
async fn domain_whitelist_rejects_outside_and_allows_inside() {
    let mut by_code = HashMap::new();
    by_code.insert(
        "luar".into(),
        Ok(identity("sub-luar", "orang@gmail.test", "Orang Luar")),
    );
    by_code.insert(
        "dalam".into(),
        Ok(identity("sub-dalam", "sari@kantor.test", "Sari")),
    );
    let api = Api::new(MockGoogle { by_code });
    let admin_cookie = api.register_local("admin", "admin@kantor.test").await;
    let (s, me) = api.me(&admin_cookie).await;
    assert_eq!(s, StatusCode::OK);
    let admin_id = me["user"]["id"].as_i64().unwrap();
    api.state
        .db
        .set_allowed_email_domains(admin_id, &["kantor.test".to_string()])
        .unwrap();

    // Di luar whitelist: ditolak pesan jelas, tidak ada tiket/akun.
    let (_l, cookie, state) = api.google_start().await;
    let (s, loc, cookies, _) = api.google_callback("luar", &cookie, &state).await;
    assert_eq!(s, StatusCode::FOUND);
    let loc = loc.unwrap();
    assert!(loc.contains("google_error="), "{loc}");
    assert!(
        loc.contains("kantor.test"),
        "pesan menyebut domain yang diizinkan: {loc}"
    );
    assert!(cookie_pair(&cookies, "gr_session").is_none());
    assert!(cookie_pair(&cookies, "gr_google_daftar").is_none());
    assert!(
        api.audit_actions()
            .contains(&"login_google_ditolak_domain".into())
    );
    assert_eq!(
        api.state.db.list_users().unwrap().len(),
        1,
        "akun tidak dibuat"
    );

    // Di dalam whitelist: lanjut ke tiket kode undangan.
    let (_l, cookie, state) = api.google_start().await;
    let (s, loc, cookies, _) = api.google_callback("dalam", &cookie, &state).await;
    assert_eq!(s, StatusCode::FOUND);
    assert_eq!(loc.as_deref(), Some("/?google_daftar=1"));
    assert!(cookie_pair(&cookies, "gr_google_daftar").is_some());
}

#[tokio::test]
async fn unverified_email_is_rejected() {
    let mut by_code = HashMap::new();
    by_code.insert("belum".into(), Err(GoogleError::EmailNotVerified));
    let api = Api::new(MockGoogle { by_code });
    let (_l, cookie, state) = api.google_start().await;
    let (s, loc, cookies, _) = api.google_callback("belum", &cookie, &state).await;
    assert_eq!(s, StatusCode::FOUND);
    assert!(loc.unwrap().contains("google_error="));
    assert!(cookie_pair(&cookies, "gr_session").is_none());
    assert!(api.state.db.list_users().unwrap().is_empty());
}

#[tokio::test]
async fn existing_account_is_linked_not_duplicated() {
    let mut by_code = HashMap::new();
    by_code.insert(
        "sah".into(),
        Ok(identity("sub-mada", "mada@kantor.test", "Mada Google")),
    );
    let api = Api::new(MockGoogle { by_code });
    api.register_local("mada", "Mada@Kantor.test").await;

    let (_l, cookie, state) = api.google_start().await;
    let (s, loc, cookies, _) = api.google_callback("sah", &cookie, &state).await;
    assert_eq!(s, StatusCode::FOUND);
    assert_eq!(loc.as_deref(), Some("/"), "langsung masuk kantor");
    let session = cookie_pair(&cookies, "gr_session").expect("sesi Google");
    let (s, me) = api.me(&session).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(me["user"]["username"], "mada", "akun lama yang sama");
    assert_eq!(api.state.db.list_users().unwrap().len(), 1, "tidak dobel");
    let actions = api.audit_actions();
    assert!(actions.contains(&"akun_google_tersambung".into()));
    assert!(actions.contains(&"login_google".into()));

    // Login Google kedua: tetap akun sama, tidak menyambung ulang.
    let (_l, cookie, state) = api.google_start().await;
    let (s, loc, cookies, _) = api.google_callback("sah", &cookie, &state).await;
    assert_eq!(s, StatusCode::FOUND);
    assert_eq!(loc.as_deref(), Some("/"));
    assert!(cookie_pair(&cookies, "gr_session").is_some());
    assert_eq!(api.state.db.list_users().unwrap().len(), 1);
    let linked = api
        .audit_actions()
        .iter()
        .filter(|a| *a == "akun_google_tersambung")
        .count();
    assert_eq!(linked, 1);
}

#[tokio::test]
async fn new_google_account_needs_invite_code() {
    let mut by_code = HashMap::new();
    by_code.insert(
        "baru".into(),
        Ok(identity(
            "sub-budi",
            "budi.santoso@kantor.test",
            "Budi Santoso",
        )),
    );
    by_code.insert(
        "kedua".into(),
        Ok(identity("sub-sari", "sari@kantor.test", "Sari")),
    );
    let api = Api::new(MockGoogle { by_code });

    let (_l, cookie, state) = api.google_start().await;
    let (s, loc, cookies, _) = api.google_callback("baru", &cookie, &state).await;
    assert_eq!(s, StatusCode::FOUND);
    assert_eq!(loc.as_deref(), Some("/?google_daftar=1"));
    assert!(
        cookie_pair(&cookies, "gr_session").is_none(),
        "belum ada sesi"
    );
    let ticket = cookie_pair(&cookies, "gr_google_daftar").expect("tiket");
    assert!(
        api.state.db.list_users().unwrap().is_empty(),
        "akun belum dibuat"
    );

    let (s, _, _, pending) = api
        .call("GET", "/api/auth/google/pending", Some(&ticket), None)
        .await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(pending["email"], "budi.santoso@kantor.test");

    // Kode undangan salah: ditolak, akun tetap tidak dibuat.
    let (s, _, cookies, body) = api
        .call(
            "POST",
            "/api/auth/google/register",
            Some(&ticket),
            Some(json!({ "invite_code": "salah" })),
        )
        .await;
    assert_eq!(s, StatusCode::FORBIDDEN);
    assert_eq!(body["error"], "kode undangan salah");
    assert!(cookie_pair(&cookies, "gr_session").is_none());
    assert!(api.state.db.list_users().unwrap().is_empty());

    // Kode benar: akun dibuat + sesi. Pengguna pertama = admin.
    let (s, _, cookies, body) = api
        .call(
            "POST",
            "/api/auth/google/register",
            Some(&ticket),
            Some(json!({ "invite_code": "kode-tes" })),
        )
        .await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(body["user"]["username"], "budi.santoso");
    assert_eq!(body["user"]["display_name"], "Budi Santoso");
    assert_eq!(body["user"]["email"], "budi.santoso@kantor.test");
    assert_eq!(body["user"]["is_admin"], true, "pengguna pertama admin");
    let session = cookie_pair(&cookies, "gr_session").expect("sesi");
    let (s, me) = api.me(&session).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(me["user"]["username"], "budi.santoso");
    let actions = api.audit_actions();
    assert!(actions.contains(&"daftar_google".into()));
    assert!(actions.contains(&"login_google".into()));

    // Akun Google kedua tidak otomatis admin.
    let (_l, cookie, state) = api.google_start().await;
    let (_s, _loc, cookies, _) = api.google_callback("kedua", &cookie, &state).await;
    let ticket = cookie_pair(&cookies, "gr_google_daftar").expect("tiket kedua");
    let (s, _, _, body) = api
        .call(
            "POST",
            "/api/auth/google/register",
            Some(&ticket),
            Some(json!({ "invite_code": "kode-tes" })),
        )
        .await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(body["user"]["username"], "sari");
    assert_eq!(body["user"]["is_admin"], false);
}

#[tokio::test]
async fn username_collision_gets_numeric_suffix() {
    let mut by_code = HashMap::new();
    by_code.insert(
        "baru".into(),
        Ok(identity("sub-budi2", "budi@kantor.test", "Budi Google")),
    );
    let api = Api::new(MockGoogle { by_code });
    api.register_local("budi", "budi.lokal@kantor.test").await;

    let (_l, cookie, state) = api.google_start().await;
    let (_s, _loc, cookies, _) = api.google_callback("baru", &cookie, &state).await;
    let ticket = cookie_pair(&cookies, "gr_google_daftar").expect("tiket");
    let (s, _, _, body) = api
        .call(
            "POST",
            "/api/auth/google/register",
            Some(&ticket),
            Some(json!({ "invite_code": "kode-tes" })),
        )
        .await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(
        body["user"]["username"], "budi2",
        "tabrakan diberi suffix angka"
    );
    assert_eq!(api.state.db.list_users().unwrap().len(), 2);
}
