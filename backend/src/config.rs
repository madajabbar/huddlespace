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
    /// Paksa atribut `Secure` pada cookie (otomatis aktif saat TLS).
    pub cookie_secure: bool,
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
        let tls = tls_cert.is_some() && tls_key.is_some();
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
            stun_urls: var("GR_STUN_URLS")
                .map(|s| {
                    s.split(',')
                        .map(|x| x.trim().to_string())
                        .filter(|x| !x.is_empty())
                        .collect()
                })
                .unwrap_or_default(),
            turn_url: var("GR_TURN_URL"),
            turn_username: var("GR_TURN_USERNAME"),
            turn_credential: var("GR_TURN_CREDENTIAL"),
            tls_cert,
            tls_key,
            cookie_secure: tls
                || var("GR_COOKIE_SECURE")
                    .is_some_and(|v| v == "1" || v.eq_ignore_ascii_case("true")),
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
            cookie_secure: false,
        }
    }
}
