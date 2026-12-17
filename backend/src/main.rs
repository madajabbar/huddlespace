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

#[tokio::main]
async fn main() {
    let _ = dotenvy::dotenv();
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| "info,tower_http=warn".into()),
        )
        .init();

    let config = match Config::from_env() {
        Ok(c) => c,
        Err(e) => {
            eprintln!("Konfigurasi tidak valid: {e}");
            std::process::exit(1);
        }
    };
    if config.invite_code.is_none() {
        tracing::warn!("GR_INVITE_CODE belum diatur: registrasi akun baru DITUTUP.");
    }
    if config.tls_cert.is_some() || config.tls_key.is_some() {
        tracing::warn!(
            "GR_TLS_CERT/GR_TLS_KEY terisi, tetapi mode HTTPS baru tersedia di Tahap 4. Server berjalan di HTTP."
        );
    }
    warn_paths(&config);
    let addr = SocketAddr::new(config.host, config.port);
    let state = match app::AppState::new(config.clone()) {
        Ok(s) => s,
        Err(e) => {
            eprintln!("Gagal menyiapkan server: {e}");
            std::process::exit(1);
        }
    };
    state.start_ticker();
    let listener = match tokio::net::TcpListener::bind(addr).await {
        Ok(l) => l,
        Err(e) => {
            eprintln!("Gagal membuka port {addr}: {e}");
            std::process::exit(1);
        }
    };
    tracing::info!("Gather Rust berjalan di http://localhost:{}", config.port);
    if config.host.is_unspecified() {
        if let Some(ip) = lan_ip() {
            tracing::info!("Dari komputer lain di LAN: http://{ip}:{}", config.port);
        }
    } else {
        tracing::info!(
            "Hanya bisa diakses dari {} (GR_HOST). Pakai 0.0.0.0 agar teman di LAN bisa masuk.",
            config.host
        );
    }
    tracing::warn!(
        "Mode HTTP: mic/kamera/share screen hanya jalan di localhost. Untuk teman di LAN perlu HTTPS (Tahap 4)."
    );
    if let Err(e) = axum::serve(listener, app::router(state)).await {
        eprintln!("Server berhenti: {e}");
    }
}
