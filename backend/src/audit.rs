//! Ekspor log audit untuk admin: label peristiwa Bahasa Indonesia dan
//! pembentukan CSV/JSON. Query + penegakan khusus admin ada di `app.rs`;
//! modul ini murni pembentukan keluaran supaya mudah dites.

use serde::Serialize;

use crate::attendance::{csv_cell, format_date, jakarta_day, jakarta_time};
use crate::db::AuditExportRow;

/// Batas baris satu ekspor. Bila rentang memuat lebih dari ini, ekspor
/// dipotong pada batas ini dan pemotongan dinyatakan di keluaran
/// (kolom `truncated` JSON, baris komentar CSV, header respons, toast UI).
pub const AUDIT_EXPORT_LIMIT: usize = 10_000;

/// Label peristiwa Bahasa Indonesia untuk panel admin dan ekspor.
/// Kode yang belum dikenal ditampilkan apa adanya (tidak disembunyikan).
pub fn audit_action_label(action: &str) -> &str {
    match action {
        "mic_on" => "Mic menyala",
        "mic_off" => "Mic mati",
        "audit_export" => "Ekspor log audit",
        "room_lock" => "Mengunci ruangan",
        "room_unlock" => "Membuka kunci ruangan",
        "room_force_unlock" => "Buka paksa ruangan (admin)",
        "room_auto_unlock" => "Ruangan terbuka otomatis (kosong)",
        "record_start" => "Mulai merekam",
        "record_stop" => "Berhenti merekam",
        "set_desk_grid" => "Ubah jumlah meja",
        "claim_desk" => "Claim meja",
        "release_desk" => "Lepas claim meja",
        "grant_admin" => "Menjadikan admin",
        "revoke_admin" => "Mencabut admin",
        "set_email_domains" => "Ubah domain email yang boleh masuk",
        "set_space_name" => "Ganti nama ruang",
        "register" => "Daftar akun",
        "daftar_google" => "Daftar lewat Google",
        "login_google" => "Masuk lewat Google",
        "login_google_ditolak" => "Masuk Google ditolak",
        "login_google_ditolak_domain" => "Masuk Google ditolak (domain)",
        "email_verified" => "Email terverifikasi",
        "email_set" => "Email ditautkan/diganti",
        "password_reset" => "Reset password",
        "akun_google_tersambung" => "Akun Google tersambung",
        "toa" => "Toa teks",
        "announce_voice" => "Pengumuman suara (podium)",
        "toa_stop_admin" => "Toa dimatikan admin",
        "mediashare_set" => "Media bersama dipasang/diganti",
        "mediashare_close" => "Media bersama ditutup",
        other => other,
    }
}

/// "2026-12-24 18:05:00 WIB" dari epoch detik UTC.
pub fn waktu_wib(ts: i64) -> String {
    format!("{} {} WIB", format_date(jakarta_day(ts)), jakarta_time(ts))
}

#[derive(Debug, Clone, Serialize)]
pub struct AuditExportItem {
    pub ts: i64,
    pub waktu_wib: String,
    pub user_id: Option<i64>,
    /// Nama tampil pengguna; "sistem" bila peristiwa tanpa pengguna.
    pub pengguna: String,
    pub username: Option<String>,
    /// Label peristiwa Bahasa Indonesia.
    pub peristiwa: String,
    /// Kode peristiwa mentah (mis. "mic_on").
    pub kode_peristiwa: String,
    pub detail: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct AuditExport {
    pub from: String,
    pub to: String,
    pub timezone: String,
    pub limit: usize,
    pub rows: usize,
    pub truncated: bool,
    pub note: String,
    pub items: Vec<AuditExportItem>,
}

pub fn build_export(rows: &[AuditExportRow], from: &str, to: &str, truncated: bool) -> AuditExport {
    let items = rows
        .iter()
        .map(|r| AuditExportItem {
            ts: r.ts,
            waktu_wib: waktu_wib(r.ts),
            user_id: r.user_id,
            pengguna: r
                .display_name
                .clone()
                .unwrap_or_else(|| "sistem".to_string()),
            username: r.username.clone(),
            peristiwa: audit_action_label(&r.action).to_string(),
            kode_peristiwa: r.action.clone(),
            detail: r.detail.clone(),
        })
        .collect::<Vec<_>>();
    AuditExport {
        from: from.to_string(),
        to: to.to_string(),
        timezone: "Asia/Jakarta".to_string(),
        limit: AUDIT_EXPORT_LIMIT,
        rows: items.len(),
        truncated,
        note: if truncated {
            format!(
                "Terpotong: rentang ini memuat lebih dari {AUDIT_EXPORT_LIMIT} baris; \
                 hanya {AUDIT_EXPORT_LIMIT} baris pertama (paling lama) yang diekspor. \
                 Persempit rentang tanggal untuk sisanya."
            )
        } else {
            "Seluruh baris log audit pada rentang ini ikut diekspor.".to_string()
        },
        items,
    }
}

/// CSV satu baris per peristiwa, urut waktu menaik. Diawali BOM UTF-8
/// supaya Excel membaca nama beraksen dengan benar.
pub fn export_csv(export: &AuditExport) -> String {
    let mut out =
        String::from("\u{feff}waktu_wib,pengguna,username,peristiwa,kode_peristiwa,detail\n");
    for it in &export.items {
        let cells = [
            it.waktu_wib.clone(),
            it.pengguna.clone(),
            it.username.clone().unwrap_or_default(),
            it.peristiwa.clone(),
            it.kode_peristiwa.clone(),
            it.detail.clone(),
        ];
        out.push_str(
            &cells
                .iter()
                .map(|c| csv_cell(c))
                .collect::<Vec<_>>()
                .join(","),
        );
        out.push('\n');
    }
    if export.truncated {
        out.push_str(&format!(
            "# Terpotong: hanya {} baris pertama dari rentang ini yang diekspor; persempit rentang tanggal untuk sisanya.\n",
            AUDIT_EXPORT_LIMIT
        ));
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn row(ts: i64, action: &str) -> AuditExportRow {
        AuditExportRow {
            ts,
            user_id: Some(7),
            username: Some("sari".to_string()),
            display_name: Some("Sari, \"Bos\"".to_string()),
            action: action.to_string(),
            detail: "area terbuka".to_string(),
        }
    }

    #[test]
    fn labels_mic_dan_ekspor_bahasa_indonesia() {
        assert_eq!(audit_action_label("mic_on"), "Mic menyala");
        assert_eq!(audit_action_label("mic_off"), "Mic mati");
        assert_eq!(audit_action_label("audit_export"), "Ekspor log audit");
        assert_eq!(audit_action_label("kode_baru"), "kode_baru");
    }

    #[test]
    fn csv_waktu_wib_escape_dan_tanda_terpotong() {
        // 2026-12-24 11:05:00 UTC = 18:05:00 WIB.
        let ts =
            crate::attendance::day_start_ts(crate::attendance::parse_date("2026-12-24").unwrap())
                + 18 * 3600
                + 5 * 60;
        let export = build_export(&[row(ts, "mic_on")], "2026-12-24", "2026-12-24", true);
        assert_eq!(export.items[0].waktu_wib, "2026-12-24 18:05:00 WIB");
        assert!(export.truncated);
        assert!(export.note.contains("Terpotong"));
        let csv = export_csv(&export);
        assert!(csv.starts_with('\u{feff}'));
        assert!(csv.contains("waktu_wib,pengguna,username,peristiwa,kode_peristiwa,detail"));
        assert!(
            csv.contains(
                "2026-12-24 18:05:00 WIB,\"Sari, \"\"Bos\"\"\",sari,Mic menyala,mic_on,area terbuka"
            ),
            "{csv}"
        );
        assert!(
            csv.contains("# Terpotong: hanya 10000 baris pertama"),
            "{csv}"
        );
        let utuh = build_export(&[row(ts, "mic_off")], "2026-12-24", "2026-12-24", false);
        assert!(!export_csv(&utuh).contains("Terpotong"));
    }
}
