//! Report kehadiran harian dari catatan sesi kehadiran (`presence_sessions`).
//!
//! Satu sesi kehadiran = satu koneksi WebSocket yang berhasil masuk ruang
//! (setelah login). Sesi berakhir saat koneksi terputus, pengguna logout,
//! atau akun dibuka di tab/perangkat lain. Report mengelompokkan sesi per
//! akun per hari kalender Asia/Jakarta (UTC+7, tanpa DST): sesi yang melewati
//! tengah malam dipecah ke hari-hari yang dilaluinya, dan total durasi adalah
//! gabungan (union) interval hari itu sehingga sesi yang tumpang tindih tidak
//! terhitung dobel.

use serde::Serialize;

/// Asia/Jakarta = UTC+7 sepanjang tahun (tidak ada daylight saving).
pub const JAKARTA_OFFSET_SECS: i64 = 7 * 3600;
const DAY_SECS: i64 = 86_400;

/// Satu baris sesi kehadiran mentah dari database (epoch detik UTC).
#[derive(Debug, Clone)]
pub struct PresenceRow {
    pub id: i64,
    pub user_id: i64,
    pub username: String,
    pub display_name: String,
    /// Email akun saat ini; `None` untuk akun lama tanpa email.
    pub email: Option<String>,
    pub started_at: i64,
    /// `None` = sesi masih berjalan.
    pub ended_at: Option<i64>,
    pub end_reason: Option<String>,
}

/// Potongan satu sesi di dalam satu hari Jakarta.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct SessionSlice {
    pub session_id: i64,
    /// Jam mulai potongan ini di hari tersebut, "HH:MM:SS" Asia/Jakarta.
    pub start: String,
    /// Jam selesai potongan ini; "24:00:00" bila sesi lanjut ke hari berikut.
    pub end: String,
    pub start_ts: i64,
    pub end_ts: i64,
    pub seconds: i64,
    pub duration_label: String,
    /// Sesi aslinya masih berjalan (belum ada waktu selesai).
    pub running: bool,
    /// Alasan sesi berakhir, bahasa Indonesia; "berjalan" bila masih berjalan.
    pub end_reason: String,
    pub continued_from_previous_day: bool,
    pub continues_next_day: bool,
}

/// Ringkasan satu akun pada satu hari.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct DayRow {
    pub date: String,
    pub user_id: i64,
    pub username: String,
    pub display_name: String,
    /// Email akun (dekat nama di panel/CSV/JSON/Excel); `None` bila akun
    /// belum punya email.
    pub email: Option<String>,
    /// Jam mulai pertama hari itu, "HH:MM:SS" Asia/Jakarta.
    pub first_start: String,
    /// Jam akhir terakhir hari itu; "24:00:00" bila lanjut ke hari berikut.
    pub last_end: String,
    /// Total durasi hari itu (gabungan interval, tanpa dobel hitung).
    pub total_seconds: i64,
    pub total_label: String,
    pub session_count: usize,
    /// Ada sesi akun ini yang masih berjalan pada hari tersebut.
    pub running: bool,
    pub sessions: Vec<SessionSlice>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct Report {
    pub from: String,
    pub to: String,
    pub timezone: String,
    /// Keterangan sumber data, supaya pembaca report tidak salah tafsir.
    pub note: String,
    pub days: Vec<DayRow>,
}

/// Label alasan berakhir untuk ditampilkan ke admin/manajer.
pub fn end_reason_label(code: Option<&str>) -> String {
    match code {
        None => "berjalan".to_string(),
        Some("disconnect") => "terputus".to_string(),
        Some("logout") => "keluar (logout)".to_string(),
        Some("replaced") => "digantikan tab/perangkat lain".to_string(),
        Some("server_restart") => "server berhenti/restart".to_string(),
        Some(other) => other.to_string(),
    }
}

/// "7j 30m 5d" / "45m 10d" / "30d".
pub fn duration_label(secs: i64) -> String {
    let secs = secs.max(0);
    let (h, m, s) = (secs / 3600, (secs % 3600) / 60, secs % 60);
    if h > 0 {
        format!("{h}j {m}m {s}d")
    } else if m > 0 {
        format!("{m}m {s}d")
    } else {
        format!("{s}d")
    }
}

// ---------- tanggal sipil (algoritma Howard Hinnant) ----------

fn days_from_civil(y: i64, m: i64, d: i64) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = y - era * 400;
    let mp = (m + 9) % 12;
    let doy = (153 * mp + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

fn civil_from_days(z: i64) -> (i64, i64, i64) {
    let z = z + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    (if m <= 2 { y + 1 } else { y }, m, d)
}

/// Parse "YYYY-MM-DD" yang benar-benar ada di kalender → hari sejak epoch.
pub fn parse_date(s: &str) -> Option<i64> {
    let mut it = s.split('-');
    let (y, m, d) = (it.next()?, it.next()?, it.next()?);
    if it.next().is_some() || y.len() != 4 || m.len() != 2 || d.len() != 2 {
        return None;
    }
    let (y, m, d): (i64, i64, i64) = (y.parse().ok()?, m.parse().ok()?, d.parse().ok()?);
    if !(1..=12).contains(&m) || !(1..=31).contains(&d) {
        return None;
    }
    let days = days_from_civil(y, m, d);
    // Tolak tanggal mustahil (mis. 2026-02-30) lewat perjalanan pulang-pergi.
    (civil_from_days(days) == (y, m, d)).then_some(days)
}

pub fn format_date(days: i64) -> String {
    let (y, m, d) = civil_from_days(days);
    format!("{y:04}-{m:02}-{d:02}")
}

/// Epoch detik tengah malam Asia/Jakarta pada hari `days`.
pub fn day_start_ts(days: i64) -> i64 {
    days * DAY_SECS - JAKARTA_OFFSET_SECS
}

/// Hari Jakarta (sejak epoch) yang memuat epoch detik `ts`.
pub fn jakarta_day(ts: i64) -> i64 {
    (ts + JAKARTA_OFFSET_SECS).div_euclid(DAY_SECS)
}

/// Jam dinding Asia/Jakarta "HH:MM:SS" untuk epoch detik `ts`.
/// `ts` tepat di tengah malam akhir hari ditampilkan "24:00:00" oleh pemanggil
/// lewat `time_in_day` bila itu ujung potongan sesi.
pub fn jakarta_time(ts: i64) -> String {
    let t = (ts + JAKARTA_OFFSET_SECS).rem_euclid(DAY_SECS);
    format!("{:02}:{:02}:{:02}", t / 3600, (t % 3600) / 60, t % 60)
}

fn time_in_day(ts: i64, day: i64) -> String {
    if ts == day_start_ts(day + 1) {
        "24:00:00".to_string()
    } else {
        jakarta_time(ts)
    }
}

/// Bangun report untuk rentang hari Jakarta `from_days..=to_days`.
/// `now` dipakai sebagai ujung sementara sesi yang masih berjalan.
pub fn build_report(rows: &[PresenceRow], from_days: i64, to_days: i64, now: i64) -> Report {
    // (hari, user_id) -> baris ringkasan yang sedang dibangun
    let mut map: std::collections::BTreeMap<(i64, i64), DayRow> = Default::default();
    for row in rows {
        let end_eff = row.ended_at.unwrap_or(now).max(row.started_at);
        let first_day = jakarta_day(row.started_at).max(from_days);
        // Hari terakhir yang disentuh sesi; sesi yang selesai tepat tengah
        // malam tidak membuat baris kosong di hari berikutnya.
        let last_touch = if end_eff > row.started_at {
            end_eff - 1
        } else {
            row.started_at
        };
        let last_day = jakarta_day(last_touch).min(to_days);
        if first_day > last_day {
            continue;
        }
        for day in first_day..=last_day {
            let clip_start = row.started_at.max(day_start_ts(day));
            let clip_end = end_eff.min(day_start_ts(day + 1));
            if clip_end < clip_start {
                continue;
            }
            let slice = SessionSlice {
                session_id: row.id,
                start: time_in_day(clip_start, day),
                end: time_in_day(clip_end, day),
                start_ts: clip_start,
                end_ts: clip_end,
                seconds: clip_end - clip_start,
                duration_label: duration_label(clip_end - clip_start),
                running: row.ended_at.is_none(),
                end_reason: end_reason_label(row.end_reason.as_deref()),
                continued_from_previous_day: row.started_at < day_start_ts(day),
                continues_next_day: end_eff > day_start_ts(day + 1),
            };
            let entry = map.entry((day, row.user_id)).or_insert_with(|| DayRow {
                date: format_date(day),
                user_id: row.user_id,
                username: row.username.clone(),
                display_name: row.display_name.clone(),
                email: row.email.clone(),
                first_start: String::new(),
                last_end: String::new(),
                total_seconds: 0,
                total_label: String::new(),
                session_count: 0,
                running: false,
                sessions: Vec::new(),
            });
            if row.email.is_some() {
                entry.email = row.email.clone();
            }
            entry.running |= slice.running;
            entry.sessions.push(slice);
        }
    }
    let mut days: Vec<DayRow> = map.into_values().collect();
    for day in &mut days {
        day.sessions.sort_by_key(|s| (s.start_ts, s.session_id));
        day.session_count = day.sessions.len();
        if let (Some(first), Some(last)) = (day.sessions.first(), day.sessions.last()) {
            day.first_start = first.start.clone();
            // Akhir terakhir = ujung potongan yang paling akhir selesai.
            let last_end_ts = day
                .sessions
                .iter()
                .map(|s| s.end_ts)
                .max()
                .unwrap_or(last.end_ts);
            let day_num = parse_date(&day.date).unwrap_or(0);
            day.last_end = time_in_day(last_end_ts, day_num);
        }
        // Total = gabungan interval (tumpang tindih tidak dobel).
        let mut total = 0i64;
        let mut cur: Option<(i64, i64)> = None;
        for s in &day.sessions {
            match cur {
                Some((a, b)) if s.start_ts <= b => cur = Some((a, b.max(s.end_ts))),
                Some((a, b)) => {
                    total += b - a;
                    cur = Some((s.start_ts, s.end_ts));
                }
                None => cur = Some((s.start_ts, s.end_ts)),
            }
        }
        if let Some((a, b)) = cur {
            total += b - a;
        }
        day.total_seconds = total;
        day.total_label = duration_label(total);
    }
    days.sort_by(|a, b| {
        a.date
            .cmp(&b.date)
            .then_with(|| {
                a.display_name
                    .to_lowercase()
                    .cmp(&b.display_name.to_lowercase())
            })
            .then_with(|| a.username.cmp(&b.username))
    });
    Report {
        from: format_date(from_days),
        to: format_date(to_days),
        timezone: "Asia/Jakarta".to_string(),
        note: "Durasi dihitung dari sesi terhubung di ruang (masuk setelah login sampai \
               terputus/logout). Sesi melewati tengah malam dipecah per hari; sesi yang \
               masih berjalan dihitung sampai waktu report dibuat."
            .to_string(),
        days,
    }
}

pub(crate) fn csv_cell(s: &str) -> String {
    // Cegah formula injection saat dibuka di spreadsheet.
    let guarded = if s.starts_with(['=', '+', '-', '@', '\t', '\r']) {
        format!("'{s}")
    } else {
        s.to_string()
    };
    if guarded.contains([',', '"', '\n', '\r', ';']) {
        format!("\"{}\"", guarded.replace('"', "\"\""))
    } else {
        guarded
    }
}

/// CSV satu baris per akun per hari, detail sesi di kolom terakhir.
/// Diawali BOM UTF-8 supaya Excel membaca nama beraksen dengan benar.
pub fn report_csv(report: &Report) -> String {
    let mut out = String::from(
        "\u{feff}tanggal,username,nama,email,masuk_pertama,keluar_terakhir,total_detik,total_durasi,jumlah_sesi,sedang_berjalan,detail_sesi\n",
    );
    for d in &report.days {
        let detail = d
            .sessions
            .iter()
            .map(|s| {
                let mut t = format!(
                    "{}-{} ({}, {})",
                    s.start, s.end, s.duration_label, s.end_reason
                );
                if s.continued_from_previous_day {
                    t.push_str(" [lanjutan hari sebelumnya]");
                }
                if s.continues_next_day {
                    t.push_str(" [lanjut hari berikutnya]");
                }
                t
            })
            .collect::<Vec<_>>()
            .join("; ");
        let cells = [
            d.date.clone(),
            d.username.clone(),
            d.display_name.clone(),
            d.email.clone().unwrap_or_default(),
            d.first_start.clone(),
            d.last_end.clone(),
            d.total_seconds.to_string(),
            d.total_label.clone(),
            d.session_count.to_string(),
            if d.running { "ya" } else { "tidak" }.to_string(),
            detail,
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
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ts(date: &str, h: i64, m: i64, s: i64) -> i64 {
        day_start_ts(parse_date(date).unwrap()) + h * 3600 + m * 60 + s
    }

    fn row(id: i64, user: i64, start: i64, end: Option<i64>) -> PresenceRow {
        PresenceRow {
            id,
            user_id: user,
            username: format!("user{user}"),
            display_name: format!("User {user}"),
            email: Some(format!("user{user}@contoh.test")),
            started_at: start,
            ended_at: end,
            end_reason: end.map(|_| "disconnect".to_string()),
        }
    }

    #[test]
    fn parse_date_rejects_impossible_dates() {
        assert!(parse_date("2026-12-23").is_some());
        assert!(parse_date("2024-02-29").is_some());
        assert!(parse_date("2026-02-29").is_none());
        assert!(parse_date("2026-02-30").is_none());
        assert!(parse_date("2026-13-01").is_none());
        assert!(parse_date("23-12-2026").is_none());
        assert!(parse_date("2026-12-23x").is_none());
        assert_eq!(format_date(parse_date("2026-01-05").unwrap()), "2026-01-05");
    }

    #[test]
    fn jakarta_day_boundary_is_utc_plus_7() {
        // 2026-12-23 00:30 WIB = 2026-12-22 17:30 UTC.
        let t = ts("2026-12-23", 0, 30, 0);
        assert_eq!(jakarta_time(t), "00:30:00");
        assert_eq!(format_date(jakarta_day(t)), "2026-12-23");
        assert_eq!(jakarta_time(t - 3600), "23:30:00");
        assert_eq!(format_date(jakarta_day(t - 3600)), "2026-12-22");
    }

    #[test]
    fn session_crossing_midnight_is_split_per_day() {
        let rows = vec![row(
            1,
            7,
            ts("2026-12-22", 22, 0, 0),
            Some(ts("2026-12-23", 1, 30, 0)),
        )];
        let r = build_report(
            &rows,
            parse_date("2026-12-22").unwrap(),
            parse_date("2026-12-23").unwrap(),
            ts("2026-12-23", 12, 0, 0),
        );
        assert_eq!(r.days.len(), 2);
        let (d1, d2) = (&r.days[0], &r.days[1]);
        assert_eq!(d1.date, "2026-12-22");
        assert_eq!(d1.first_start, "22:00:00");
        assert_eq!(d1.last_end, "24:00:00");
        assert_eq!(d1.total_seconds, 2 * 3600);
        assert!(d1.sessions[0].continues_next_day);
        assert_eq!(d2.date, "2026-12-23");
        assert_eq!(d2.first_start, "00:00:00");
        assert_eq!(d2.last_end, "01:30:00");
        assert_eq!(d2.total_seconds, 90 * 60);
        assert!(d2.sessions[0].continued_from_previous_day);
    }

    #[test]
    fn overlapping_sessions_are_not_double_counted() {
        let rows = vec![
            row(
                1,
                7,
                ts("2026-12-23", 8, 0, 0),
                Some(ts("2026-12-23", 12, 0, 0)),
            ),
            row(
                2,
                7,
                ts("2026-12-23", 11, 0, 0),
                Some(ts("2026-12-23", 13, 0, 0)),
            ),
            row(
                3,
                7,
                ts("2026-12-23", 15, 0, 0),
                Some(ts("2026-12-23", 16, 0, 0)),
            ),
        ];
        let day = parse_date("2026-12-23").unwrap();
        let r = build_report(&rows, day, day, ts("2026-12-23", 20, 0, 0));
        assert_eq!(r.days.len(), 1);
        let d = &r.days[0];
        assert_eq!(d.session_count, 3);
        assert_eq!(d.first_start, "08:00:00");
        assert_eq!(d.last_end, "16:00:00");
        assert_eq!(d.total_seconds, 6 * 3600, "08-13 gabungan + 15-16");
        assert!(!d.running);
    }

    #[test]
    fn running_session_counts_until_now_and_is_marked() {
        let rows = vec![row(1, 7, ts("2026-12-23", 9, 0, 0), None)];
        let day = parse_date("2026-12-23").unwrap();
        let r = build_report(&rows, day, day, ts("2026-12-23", 10, 30, 0));
        let d = &r.days[0];
        assert!(d.running);
        assert_eq!(d.total_seconds, 90 * 60);
        assert_eq!(d.last_end, "10:30:00");
        assert_eq!(d.sessions[0].end_reason, "berjalan");
    }

    #[test]
    fn csv_escapes_and_guards_formulas() {
        let mut rows = vec![row(
            1,
            7,
            ts("2026-12-23", 8, 0, 0),
            Some(ts("2026-12-23", 9, 0, 0)),
        )];
        rows[0].display_name = "=SUM(A1), \"Bos\"".to_string();
        let day = parse_date("2026-12-23").unwrap();
        let csv = report_csv(&build_report(&rows, day, day, ts("2026-12-23", 20, 0, 0)));
        assert!(csv.starts_with('\u{feff}'));
        assert!(csv.contains("\"'=SUM(A1), \"\"Bos\"\"\""), "{csv}");
        assert!(
            csv.contains("tanggal,username,nama,email,masuk_pertama"),
            "{csv}"
        );
        assert!(csv.contains("user7@contoh.test"), "email di CSV: {csv}");
        let report = build_report(&rows, day, day, ts("2026-12-23", 20, 0, 0));
        assert_eq!(report.days[0].email.as_deref(), Some("user7@contoh.test"));
        assert!(csv.contains("08:00:00-09:00:00 (1j 0m 0d, terputus)"));
    }
}
