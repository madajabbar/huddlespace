use std::net::{SocketAddr, UdpSocket};

use gather_rust::{app, config::Config};

/// IP LAN laptop ini (tanpa mengirim paket: hanya menanyakan rute OS).
fn lan_ip() -> Option<std::net::IpAddr> {
    let s = UdpSocket::bind("0.0.0.0:0").ok()?;
    s.connect("192.0.2.1:80").ok()?;
    s.local_addr().ok().map(|a| a.ip())
}

/// Path di `.env` relatif terhadap folder kerja. Beri tahu di mana data &
/// frontend dicari, dan peringatkan bila server tampaknya dijalankan dari
/// folder `backend/` (data akan terpisah dan frontend tidak ditemukan).
fn warn_paths(config: &Config) {
    let abs = |p: &std::path::Path| std::path::absolute(p).unwrap_or_else(|_| p.to_path_buf());
    tracing::info!("Folder data: {}", abs(&config.data_dir).display());
    if !config.static_dir.join("index.html").exists() {
        tracing::warn!(
            "Frontend tidak ditemukan di {}.",
            abs(&config.static_dir).display()
        );
        let from_backend = std::env::current_dir().ok().is_some_and(|d| {
            d.ends_with("backend") && d.join("../frontend/dist/index.html").exists()
        });
        if from_backend {
            tracing::warn!(
                "Server tampaknya dijalankan dari folder backend/. Jalankan dari folder akar repo, mis.: cargo run --release --manifest-path backend/Cargo.toml"
            );
        }
    }
}

/// Folder sertifikat otomatis.
fn cert_dir(config: &Config) -> std::path::PathBuf {
    config.data_dir.join("certs")
}

fn cert_hosts(config: &Config) -> Vec<String> {
    let mut h = config.tls_hosts.clone();
    h.extend(gather_rust::tls::default_hosts(lan_ip()));
    h
}

/// `gather-rust gen-cert [--force]`: buat sertifikat HTTPS lokal di data/certs.
fn gen_cert(config: &Config, force: bool) -> i32 {
    let dir = cert_dir(config);
    let hosts = cert_hosts(config);
    match gather_rust::tls::ensure_certs(&dir, &hosts, force) {
        Ok(changed) => {
            let abs = std::path::absolute(&dir).unwrap_or(dir.clone());
            println!(
                "{} sertifikat di {}",
                if changed {
                    "Dibuat"
                } else {
                    "Sudah ada (tidak diubah)"
                },
                abs.display()
            );
            println!(
                "Berlaku untuk: {}",
                gather_rust::tls::normalize_hosts(&hosts).join(", ")
            );
            println!(
                "Bagikan file ca.crt ke teman untuk dipercayai (lihat README). JANGAN bagikan ca.key / server.key."
            );
            0
        }
        Err(e) => {
            eprintln!("Gagal membuat sertifikat: {e}");
            1
        }
    }
}

/// `gather-rust backup`: salinan database konsisten (aman saat server jalan)
/// ke `<GR_DATA_DIR>/backups/manual-<waktu>.sqlite`.
fn backup(config: &Config) -> i32 {
    let db = match gather_rust::db::Db::open(&config.data_dir) {
        Ok(d) => d,
        Err(e) => {
            eprintln!("Gagal membuka database: {e}");
            return 1;
        }
    };
    let dir = config.data_dir.join("backups");
    if let Err(e) = std::fs::create_dir_all(&dir) {
        eprintln!("Gagal membuat {}: {e}", dir.display());
        return 1;
    }
    let file = dir.join(format!("manual-{}.sqlite", gather_rust::db::now_secs()));
    match db.backup_to(&file) {
        Ok(()) => {
            println!(
                "Backup database: {}",
                std::path::absolute(&file).unwrap_or(file).display()
            );
            println!(
                "Foto wajah ada di {}/photos (salin foldernya juga).",
                config.data_dir.display()
            );
            0
        }
        Err(e) => {
            eprintln!("Backup gagal: {e}");
            1
        }
    }
}

/// `gather-rust healthcheck`: dipakai Docker. Sukses bila port menerima koneksi
/// (dan, tanpa TLS, `/api/health` menjawab 200).
fn healthcheck(config: &Config) -> i32 {
    use std::io::{Read, Write};
    let addr = SocketAddr::from(([127, 0, 0, 1], config.port));
    let Ok(mut s) = std::net::TcpStream::connect_timeout(&addr, std::time::Duration::from_secs(3))
    else {
        eprintln!("tidak ada yang mendengar di {addr}");
        return 1;
    };
    if config.cookie_secure && (config.tls_auto || config.tls_cert.is_some()) {
        return 0; // HTTPS: cukup port hidup (sertifikat lokal tidak diverifikasi di sini)
    }
    let _ = s.set_read_timeout(Some(std::time::Duration::from_secs(3)));
    let _ = s.write_all(b"GET /api/health HTTP/1.0\r\nHost: localhost\r\n\r\n");
    let mut buf = [0u8; 64];
    let n = s.read(&mut buf).unwrap_or(0);
    if String::from_utf8_lossy(&buf[..n]).contains(" 200 ") {
        0
    } else {
        1
    }
}

#[tokio::main]
async fn main() {
    let _ = dotenvy::dotenv();
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| "info,tower_http=warn".into()),
        )
        .init();
    // Penyedia kripto rustls: ring (tanpa aws-lc, supaya build Windows/Docker
    // tidak butuh CMake/NASM). Fungsi ini ditandai deprecated karena belum
    // mendukung algoritme pasca-kuantum; cukup untuk HTTPS LAN.
    #[allow(deprecated)]
    let _ = rustls::crypto::ring::default_provider().install_default();

    let config = match Config::from_env() {
        Ok(c) => c,
        Err(e) => {
            eprintln!("Konfigurasi tidak valid: {e}");
            std::process::exit(1);
        }
    };
    let args: Vec<String> = std::env::args().skip(1).collect();
    match args.first().map(String::as_str) {
        Some("gen-cert") => {
            std::process::exit(gen_cert(&config, args.iter().any(|a| a == "--force")))
        }
        Some("healthcheck") => std::process::exit(healthcheck(&config)),
        Some("backup") => std::process::exit(backup(&config)),
        Some("--help" | "-h" | "help") => {
            println!("gather-rust            jalankan server (konfigurasi dari .env)");
            println!(
                "gather-rust gen-cert   buat sertifikat HTTPS lokal di <GR_DATA_DIR>/certs (--force = buat ulang)"
            );
            println!(
                "gather-rust backup     salin database (aman saat server jalan) ke <GR_DATA_DIR>/backups"
            );
            println!("gather-rust healthcheck  cek server hidup (untuk Docker)");
            return;
        }
        Some(other) => {
            eprintln!("Perintah tidak dikenal: {other}. Coba: gather-rust --help");
            std::process::exit(2);
        }
        None => {}
    }

    if config.invite_code.is_none() {
        tracing::warn!("GR_INVITE_CODE belum diatur: registrasi akun baru DITUTUP.");
    }
    if config.resend_api_key.is_none() {
        tracing::warn!(
            "RESEND_API_KEY kosong: MODE DEV email. Kode OTP tidak dikirim, hanya dicatat di log ini."
        );
    }
    if config.dev_expose_otp {
        tracing::warn!(
            "GR_DEV_EXPOSE_OTP=1: kode OTP ikut di respons API. HANYA untuk pengujian, jangan dipakai di kantor."
        );
    }
    warn_paths(&config);

    // TLS: path manual (GR_TLS_CERT/KEY) atau sertifikat otomatis (GR_TLS_AUTO).
    let tls_files = match (&config.tls_cert, &config.tls_key) {
        (Some(c), Some(k)) => Some((c.clone(), k.clone())),
        (Some(_), None) | (None, Some(_)) => {
            eprintln!(
                "GR_TLS_CERT dan GR_TLS_KEY harus diisi keduanya (atau kosongkan dua-duanya)."
            );
            std::process::exit(1);
        }
        (None, None) if config.tls_auto => {
            let dir = cert_dir(&config);
            match gather_rust::tls::ensure_certs(&dir, &cert_hosts(&config), false) {
                Ok(changed) => {
                    if changed {
                        tracing::info!(
                            "Sertifikat HTTPS lokal dibuat di {} untuk: {}",
                            dir.display(),
                            gather_rust::tls::normalize_hosts(&cert_hosts(&config)).join(", ")
                        );
                    }
                    let p = gather_rust::tls::CertPaths::in_dir(&dir);
                    Some((p.cert, p.key))
                }
                Err(e) => {
                    eprintln!("Gagal menyiapkan sertifikat HTTPS: {e}");
                    std::process::exit(1);
                }
            }
        }
        _ => None,
    };

    let addr = SocketAddr::new(config.host, config.port);
    let state = match app::AppState::new(config.clone()) {
        Ok(s) => s,
        Err(e) => {
            eprintln!("Gagal menyiapkan server: {e}");
            std::process::exit(1);
        }
    };
    state.start_ticker();
    let service = app::router(state).into_make_service_with_connect_info::<SocketAddr>();
    let scheme = if tls_files.is_some() { "https" } else { "http" };
    tracing::info!(
        "Gather Rust berjalan di {scheme}://localhost:{}",
        config.port
    );
    if config.host.is_unspecified() {
        if let Some(ip) = lan_ip() {
            tracing::info!("Dari komputer lain di LAN: {scheme}://{ip}:{}", config.port);
        }
    } else {
        tracing::info!(
            "Hanya bisa diakses dari {} (GR_HOST). Pakai 0.0.0.0 agar teman di LAN bisa masuk.",
            config.host
        );
    }

    if let Some((cert, key)) = tls_files {
        let tls = match axum_server::tls_rustls::RustlsConfig::from_pem_file(&cert, &key).await {
            Ok(t) => t,
            Err(e) => {
                eprintln!(
                    "Gagal memuat sertifikat {} / {}: {e}",
                    cert.display(),
                    key.display()
                );
                std::process::exit(1);
            }
        };
        tracing::info!("Mode HTTPS aktif: mic/kamera/share bisa dipakai dari laptop teman.");
        if let Err(e) = axum_server::bind_rustls(addr, tls).serve(service).await {
            eprintln!("Server berhenti: {e}");
            std::process::exit(1);
        }
    } else {
        tracing::warn!(
            "Mode HTTP: mic/kamera/share screen hanya jalan di localhost. Untuk teman di LAN aktifkan HTTPS (GR_TLS_AUTO=1, lihat README)."
        );
        let listener = match tokio::net::TcpListener::bind(addr).await {
            Ok(l) => l,
            Err(e) => {
                eprintln!("Gagal membuka port {addr}: {e}");
                std::process::exit(1);
            }
        };
        if let Err(e) = axum::serve(listener, service).await {
            eprintln!("Server berhenti: {e}");
        }
    }
}
