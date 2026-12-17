//! Pengiriman email OTP lewat Resend (https://resend.com). Tanpa
//! `RESEND_API_KEY` server berjalan dalam **mode dev**: email tidak dikirim,
//! isinya (termasuk kode OTP) dicatat ke log server supaya tetap bisa diuji.

use std::{sync::Mutex, time::Duration};

use serde_json::json;

const RESEND_URL: &str = "https://api.resend.com/emails";

#[derive(Debug, Clone)]
pub struct SentMail {
    pub to: String,
    pub subject: String,
    pub code: String,
}

pub struct Mailer {
    api_key: Option<String>,
    from: String,
    /// Mode dev: email terakhir yang "dikirim" (untuk tes; maks 50).
    pub dev_outbox: Mutex<Vec<SentMail>>,
}

impl Mailer {
    pub fn new(api_key: Option<String>, from: Option<String>) -> Mailer {
        Mailer {
            api_key,
            from: from.unwrap_or_else(|| "Gather Rust <onboarding@resend.dev>".into()),
            dev_outbox: Mutex::new(Vec::new()),
        }
    }

    pub fn dev_mode(&self) -> bool {
        self.api_key.is_none()
    }

    /// Kirim email berisi kode. Mode dev: catat ke log. Gagal = pesan galat
    /// untuk log (jangan diteruskan mentah ke klien).
    pub async fn send_code(
        &self,
        to: &str,
        subject: &str,
        intro: &str,
        code: &str,
    ) -> Result<(), String> {
        let Some(key) = self.api_key.clone() else {
            tracing::warn!("[MODE DEV] Email ke {to} — {subject}: kode OTP {code}");
            let mut o = self.dev_outbox.lock().unwrap_or_else(|p| p.into_inner());
            if o.len() >= 50 {
                o.remove(0);
            }
            o.push(SentMail {
                to: to.into(),
                subject: subject.into(),
                code: code.into(),
            });
            return Ok(());
        };
        let text = format!(
            "{intro}\n\nKode: {code}\n\nKode berlaku 10 menit dan hanya bisa dipakai sekali. \
             Jika kamu tidak meminta kode ini, abaikan email ini.\n\n— Gather Rust"
        );
        let html = format!(
            "<p>{}</p><p style=\"font-size:28px;letter-spacing:6px;font-weight:bold\">{code}</p>\
             <p>Kode berlaku 10 menit dan hanya bisa dipakai sekali. Jika kamu tidak meminta kode ini, abaikan email ini.</p>\
             <p>— Gather Rust</p>",
            html_escape(intro)
        );
        let body = json!({ "from": self.from, "to": [to], "subject": subject, "text": text, "html": html });
        let to_log = to.to_string();
        tokio::task::spawn_blocking(move || {
            let agent: ureq::Agent = ureq::Agent::config_builder()
                .timeout_global(Some(Duration::from_secs(15)))
                .build()
                .into();
            agent
                .post(RESEND_URL)
                .header("Authorization", &format!("Bearer {key}"))
                .send_json(&body)
                .map(|_| ())
                .map_err(|e| format!("Resend menolak / tidak terjangkau: {e}"))
        })
        .await
        .map_err(|e| e.to_string())?
        .inspect(|_| tracing::info!("email OTP terkirim ke {to_log}"))
    }

    /// Kode terakhir yang dicatat mode dev untuk alamat ini (tes).
    pub fn last_dev_code(&self, to: &str) -> Option<String> {
        self.dev_outbox
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .iter()
            .rev()
            .find(|m| m.to.eq_ignore_ascii_case(to))
            .map(|m| m.code.clone())
    }
}

fn html_escape(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
}

/// Samarkan alamat email untuk ditampilkan: `mada@contoh.com` → `ma•••@contoh.com`.
pub fn mask_email(email: &str) -> String {
    match email.split_once('@') {
        Some((user, domain)) => {
            let keep: String = user.chars().take(2).collect();
            format!("{keep}•••@{domain}")
        }
        None => "•••".into(),
    }
}

/// Validasi format email sederhana (bukan RFC penuh: cukup untuk menolak salah ketik).
pub fn validate_email(e: &str) -> Result<(), &'static str> {
    let bad = "format email tidak valid";
    if e.len() > 254 || e.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return Err(bad);
    }
    let (user, domain) = e.split_once('@').ok_or(bad)?;
    if user.is_empty()
        || domain.contains('@')
        || !domain.contains('.')
        || domain.starts_with('.')
        || domain.ends_with('.')
        || domain.contains("..")
    {
        return Err(bad);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn email_validation_and_mask() {
        for ok in ["a@b.co", "mada.j+x@contoh.co.id"] {
            assert!(validate_email(ok).is_ok(), "{ok}");
        }
        for bad in [
            "", "a", "a@b", "@b.co", "a@b..co", "a b@c.co", "a@@b.co", "a@.b.co",
        ] {
            assert!(validate_email(bad).is_err(), "{bad}");
        }
        assert_eq!(mask_email("mada@contoh.com"), "ma•••@contoh.com");
    }

    #[tokio::test]
    async fn dev_mode_logs_instead_of_sending() {
        let m = Mailer::new(None, None);
        assert!(m.dev_mode());
        m.send_code("A@x.test", "Kode", "Halo", "123456")
            .await
            .unwrap();
        assert_eq!(m.last_dev_code("a@x.test").as_deref(), Some("123456"));
    }
}
