//! Konfigurasi dari `.env` / variabel lingkungan. Lihat `.env.example`.

use std::{env, net::IpAddr, path::PathBuf};

#[derive(Debug, Clone)]
pub struct Config {
    pub host: IpAddr,
    pub port: u16,
    pub data_dir: PathBuf,
    pub static_dir: PathBuf,
    /// Kode undangan untuk registrasi. `None` = registrasi ditutup.
    pub invite_code: Option<String>,
    pub stun_urls: Vec<String>,
    pub turn_url: Option<String>,
    pub turn_username: Option<String>,
    pub turn_credential: Option<String>,
    pub tls_cert: Option<PathBuf>,
    pub tls_key: Option<PathBuf>,
    /// Buat sertifikat lokal otomatis di `data/certs` bila belum ada (Docker).
    pub tls_auto: bool,
    /// Nama/IP tambahan untuk sertifikat otomatis (mis. IP LAN laptop kantor).
    pub tls_hosts: Vec<String>,
    /// Paksa atribut `Secure` pada cookie (otomatis aktif saat TLS).
    pub cookie_secure: bool,
    /// Resend: kunci API dan alamat pengirim. Tanpa kunci = mode dev (OTP di log).
    pub resend_api_key: Option<String>,
    pub resend_from: Option<String>,
    /// Hanya untuk skrip uji: di mode dev, sertakan kode OTP di respons API.
    pub dev_expose_otp: bool,
    /// Batas permintaan kirim kode OTP per IP per jam (default 20).
    pub otp_ip_limit: usize,
    /// Percayai header X-Forwarded-For (hanya bila di belakang reverse proxy).
    pub trust_proxy: bool,
    /// SSO Google: ketiganya harus terisi supaya tombol "Masuk dengan Google"
    /// tampil. Secret tidak pernah dicatat ke log/repo.
    pub google_client_id: Option<String>,
    pub google_client_secret: Option<String>,
    pub google_redirect_uri: Option<String>,
}

fn list(name: &str) -> Vec<String> {
    var(name)
        .map(|s| {
            s.split(',')
                .map(|x| x.trim().to_string())
                .filter(|x| !x.is_empty())
                .collect()
        })
        .unwrap_or_default()
}

fn flag(name: &str) -> bool {
    var(name).is_some_and(|v| v == "1" || v.eq_ignore_ascii_case("true"))
}

fn var(name: &str) -> Option<String> {
    env::var(name)
        .ok()
        .map(|v| v.trim().to_string())
        .filter(|v| !v.is_empty())
}

impl Config {
    pub fn from_env() -> Result<Config, String> {
        let host = var("GR_HOST").unwrap_or_else(|| "0.0.0.0".into());
        let host: IpAddr = host
            .parse()
            .map_err(|_| format!("GR_HOST tidak valid: {host}"))?;
        let port = var("GR_PORT").unwrap_or_else(|| "8788".into());
        let port: u16 = port
            .parse()
            .map_err(|_| format!("GR_PORT tidak valid: {port}"))?;
        let tls_cert = var("GR_TLS_CERT").map(PathBuf::from);
        let tls_key = var("GR_TLS_KEY").map(PathBuf::from);
        let tls_auto = flag("GR_TLS_AUTO");
        let tls = (tls_cert.is_some() && tls_key.is_some()) || tls_auto;
        let resend_api_key = var("RESEND_API_KEY").filter(|k| !k.starts_with("re_ganti"));
        Ok(Config {
            host,
            port,
            data_dir: var("GR_DATA_DIR")
                .map(PathBuf::from)
                .unwrap_or_else(|| PathBuf::from("data")),
            static_dir: var("GR_STATIC_DIR")
                .map(PathBuf::from)
                .unwrap_or_else(|| PathBuf::from("frontend/dist")),
            invite_code: var("GR_INVITE_CODE"),
            stun_urls: list("GR_STUN_URLS"),
            turn_url: var("GR_TURN_URL"),
            turn_username: var("GR_TURN_USERNAME"),
            turn_credential: var("GR_TURN_CREDENTIAL"),
            tls_cert,
            tls_key,
            tls_auto,
            tls_hosts: list("GR_TLS_HOSTS"),
            cookie_secure: tls || flag("GR_COOKIE_SECURE"),
            dev_expose_otp: resend_api_key.is_none() && flag("GR_DEV_EXPOSE_OTP"),
            resend_api_key,
            resend_from: var("RESEND_FROM"),
            trust_proxy: flag("GR_TRUST_PROXY"),
            google_client_id: var("GOOGLE_CLIENT_ID"),
            google_client_secret: var("GOOGLE_CLIENT_SECRET"),
            google_redirect_uri: var("GOOGLE_REDIRECT_URI"),
            otp_ip_limit: var("GR_OTP_IP_LIMIT")
                .and_then(|v| v.parse().ok())
                .filter(|n: &usize| *n > 0)
                .unwrap_or(20),
        })
    }

    /// Konfigurasi untuk tes: data di folder sementara, kode undangan tetap.
    pub fn for_tests(data_dir: PathBuf) -> Config {
        Config {
            host: "127.0.0.1".parse().unwrap(),
            port: 0,
            static_dir: data_dir.join("static-missing"),
            data_dir,
            invite_code: Some("kode-tes".into()),
            stun_urls: vec![],
            turn_url: None,
            turn_username: None,
            turn_credential: None,
            tls_cert: None,
            tls_key: None,
            tls_auto: false,
            tls_hosts: vec![],
            cookie_secure: false,
            resend_api_key: None,
            resend_from: None,
            dev_expose_otp: false,
            trust_proxy: false,
            otp_ip_limit: 20,
            google_client_id: None,
            google_client_secret: None,
            google_redirect_uri: None,
        }
    }

    /// Konfigurasi SSO Google bila lengkap; `None` = SSO mati bersih.
    pub fn google(&self) -> Option<crate::google::GoogleConfig> {
        crate::google::GoogleConfig::from_parts(
            self.google_client_id.clone(),
            self.google_client_secret.clone(),
            self.google_redirect_uri.clone(),
        )
    }
}
