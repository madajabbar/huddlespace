//! HTTPS lokal: sertifikat dari CA lokal milik kantor sendiri (dibuat program,
//! bukan dari internet). Teman cukup mempercayai `ca.crt` sekali di laptopnya;
//! setelah itu `https://<ip-laptop-kantor>:8788` dianggap aman oleh browser dan
//! mic/kamera/share screen bisa dipakai.
//!
//! File di folder sertifikat (default `data/certs/`):
//! - `ca.crt`      — dibagikan ke teman untuk dipercayai (publik, aman dibagi)
//! - `ca.key`      — kunci CA, RAHASIA, tetap di laptop kantor (dipakai bila
//!   sertifikat server dibuat ulang, supaya teman tidak perlu mempercayai ulang)
//! - `server.crt`  — sertifikat server + CA (rantai)
//! - `server.key`  — kunci server, RAHASIA
//! - `hosts.txt`   — nama/IP yang tercakup sertifikat server

use std::{
    fs,
    net::IpAddr,
    path::{Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};

use rcgen::{
    BasicConstraints, CertificateParams, DnType, ExtendedKeyUsagePurpose, IsCa, Issuer, KeyPair,
    KeyUsagePurpose,
};

pub struct CertPaths {
    pub dir: PathBuf,
    pub ca_cert: PathBuf,
    pub cert: PathBuf,
    pub key: PathBuf,
}

impl CertPaths {
    pub fn in_dir(dir: &Path) -> CertPaths {
        CertPaths {
            dir: dir.to_path_buf(),
            ca_cert: dir.join("ca.crt"),
            cert: dir.join("server.crt"),
            key: dir.join("server.key"),
        }
    }
}

/// Tanggal sipil (UTC) dari detik epoch: (tahun, bulan, hari).
fn ymd_from_secs(secs: i64) -> (i32, u8, u8) {
    // Algoritma "days from civil" kebalikan (Howard Hinnant).
    let z = secs.div_euclid(86_400) + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = (doy - (153 * mp + 2) / 5 + 1) as u8;
    let m = if mp < 10 { mp + 3 } else { mp - 9 } as u8;
    (if m <= 2 { y + 1 } else { y } as i32, m, d)
}

fn now_secs() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

fn ca_params() -> Result<CertificateParams, String> {
    let mut p = CertificateParams::new(Vec::<String>::new()).map_err(|e| e.to_string())?;
    p.is_ca = IsCa::Ca(BasicConstraints::Unconstrained);
    p.distinguished_name
        .push(DnType::CommonName, "HuddleSpace CA lokal");
    p.distinguished_name
        .push(DnType::OrganizationName, "HuddleSpace (kantor lokal)");
    p.key_usages = vec![
        KeyUsagePurpose::KeyCertSign,
        KeyUsagePurpose::CrlSign,
        KeyUsagePurpose::DigitalSignature,
    ];
    let (y, m, d) = ymd_from_secs(now_secs() - 86_400);
    p.not_before = rcgen::date_time_ymd(y, m, d);
    p.not_after = rcgen::date_time_ymd(y + 10, m, d.min(28));
    Ok(p)
}

/// Normalisasi daftar host: buang kosong/duplikat, selalu ada localhost + 127.0.0.1.
pub fn normalize_hosts(hosts: &[String]) -> Vec<String> {
    let mut out: Vec<String> = vec!["localhost".into(), "127.0.0.1".into()];
    for h in hosts {
        let h = h
            .trim()
            .trim_matches(|c| c == '[' || c == ']')
            .to_lowercase();
        if !h.is_empty() && !out.contains(&h) {
            out.push(h);
        }
    }
    out
}

/// Buat (atau perbarui) sertifikat di `dir`. CA dipakai ulang bila `ca.key`
/// sudah ada, jadi teman yang sudah mempercayai `ca.crt` tidak perlu mengulang.
/// Mengembalikan `true` bila sertifikat server ditulis ulang.
pub fn ensure_certs(dir: &Path, hosts: &[String], force: bool) -> Result<bool, String> {
    let paths = CertPaths::in_dir(dir);
    let hosts = normalize_hosts(hosts);
    let hosts_txt = hosts.join("\n");
    let hosts_file = dir.join("hosts.txt");
    let up_to_date = paths.cert.exists()
        && paths.key.exists()
        && paths.ca_cert.exists()
        && fs::read_to_string(&hosts_file).is_ok_and(|s| s.trim() == hosts_txt);
    if up_to_date && !force {
        return Ok(false);
    }
    fs::create_dir_all(dir).map_err(|e| format!("gagal membuat {}: {e}", dir.display()))?;
    let ca_key_path = dir.join("ca.key");
    let ca_key = match fs::read_to_string(&ca_key_path) {
        Ok(pem) => KeyPair::from_pem(&pem).map_err(|e| format!("ca.key rusak: {e}"))?,
        Err(_) => {
            let k = KeyPair::generate().map_err(|e| e.to_string())?;
            write_secret(&ca_key_path, &k.serialize_pem())?;
            k
        }
    };
    let ca = ca_params()?;
    let ca_cert = ca.self_signed(&ca_key).map_err(|e| e.to_string())?;
    let issuer = Issuer::new(ca, &ca_key);

    // Sertifikat server: masa berlaku < 825 hari (batas macOS/iOS untuk semua sertifikat TLS).
    let mut p = CertificateParams::new(hosts.clone()).map_err(|e| e.to_string())?;
    p.distinguished_name.push(DnType::CommonName, "HuddleSpace");
    p.extended_key_usages = vec![ExtendedKeyUsagePurpose::ServerAuth];
    p.key_usages = vec![
        KeyUsagePurpose::DigitalSignature,
        KeyUsagePurpose::KeyEncipherment,
    ];
    let (y, m, d) = ymd_from_secs(now_secs() - 86_400);
    p.not_before = rcgen::date_time_ymd(y, m, d);
    p.not_after = rcgen::date_time_ymd(y + 2, m, d.min(28));
    let key = KeyPair::generate().map_err(|e| e.to_string())?;
    let cert = p.signed_by(&key, &issuer).map_err(|e| e.to_string())?;

    write_file(&paths.ca_cert, &ca_cert.pem())?;
    write_file(&paths.cert, &format!("{}{}", cert.pem(), ca_cert.pem()))?;
    write_secret(&paths.key, &key.serialize_pem())?;
    write_file(&hosts_file, &hosts_txt)?;
    Ok(true)
}

fn write_file(path: &Path, content: &str) -> Result<(), String> {
    fs::write(path, content).map_err(|e| format!("gagal menulis {}: {e}", path.display()))
}

/// Tulis file rahasia (izin 600 di Linux/macOS, termasuk di dalam Docker).
fn write_secret(path: &Path, content: &str) -> Result<(), String> {
    write_file(path, content)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(path, fs::Permissions::from_mode(0o600));
    }
    Ok(())
}

/// Host bawaan untuk sertifikat: localhost + IP LAN + nama komputer.
pub fn default_hosts(lan_ip: Option<IpAddr>) -> Vec<String> {
    let mut v = Vec::new();
    if let Some(ip) = lan_ip {
        v.push(ip.to_string());
    }
    for var in ["COMPUTERNAME", "HOSTNAME"] {
        if let Ok(h) = std::env::var(var) {
            let h = h.trim().to_lowercase();
            if !h.is_empty() {
                v.push(h);
            }
        }
    }
    v
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn civil_date_from_epoch() {
        assert_eq!(ymd_from_secs(0), (1970, 1, 1));
        assert_eq!(ymd_from_secs(951_782_400), (2000, 2, 29));
        assert_eq!(ymd_from_secs(1_797_465_600), (2026, 12, 17));
    }

    #[test]
    #[allow(deprecated)]
    fn certs_created_reused_and_ca_kept_on_host_change() {
        let _ = rustls::crypto::ring::default_provider().install_default();
        let dir = tempfile::tempdir().unwrap();
        let hosts = vec!["192.168.1.20".to_string()];
        assert!(ensure_certs(dir.path(), &hosts, false).unwrap());
        assert!(
            !ensure_certs(dir.path(), &hosts, false).unwrap(),
            "tidak dibuat ulang"
        );
        let ca1 = fs::read_to_string(dir.path().join("ca.key")).unwrap();
        let hosts2 = vec!["192.168.1.21".to_string(), "kantor".to_string()];
        assert!(
            ensure_certs(dir.path(), &hosts2, false).unwrap(),
            "host berubah"
        );
        let ca2 = fs::read_to_string(dir.path().join("ca.key")).unwrap();
        assert_eq!(ca1, ca2, "kunci CA dipakai ulang");
        // Sertifikat bisa dimuat rustls (rantai + kunci cocok).
        let paths = CertPaths::in_dir(dir.path());
        let certs: Vec<_> = <rustls::pki_types::CertificateDer as rustls::pki_types::pem::PemObject>::pem_file_iter(&paths.cert)
            .unwrap()
            .map(|c| c.unwrap())
            .collect();
        assert_eq!(certs.len(), 2, "server + CA");
        let key =
            <rustls::pki_types::PrivateKeyDer as rustls::pki_types::pem::PemObject>::from_pem_file(
                &paths.key,
            )
            .unwrap();
        rustls::ServerConfig::builder()
            .with_no_client_auth()
            .with_single_cert(certs, key)
            .expect("sertifikat & kunci cocok");
        assert_eq!(
            fs::read_to_string(dir.path().join("hosts.txt")).unwrap(),
            "localhost\n127.0.0.1\n192.168.1.21\nkantor"
        );
    }
}
