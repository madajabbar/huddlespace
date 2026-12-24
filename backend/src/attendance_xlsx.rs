//! Report kehadiran format Excel (.xlsx) untuk admin/manajer.
//!
//! Workbook empat sheet dari `Report` yang sama dengan CSV/JSON (logika
//! pecah hari, gabungan interval, dan zona Asia/Jakarta tidak diduplikasi):
//! Ringkasan (satu baris per orang + kartu angka kunci), Matriks Harian
//! (orang x tanggal, jam numerik + skala warna), Detail Sesi (satu baris
//! per potongan sesi), dan Harian (satu baris per orang per hari).
//!
//! Angka jam selalu ditulis sebagai angka Excel (bukan teks) dengan dua
//! desimal; tanggal dan jam dinding ditulis sebagai nilai tanggal/waktu
//! Excel supaya bisa diurutkan dan dihitung ulang oleh pembaca.

use std::collections::BTreeMap;

use rust_xlsxwriter::{
    Color, ConditionalFormat3ColorScale, DocProperties, ExcelDateTime, Format, FormatAlign,
    FormatBorder, Workbook, Worksheet, XlsxError,
};

use crate::attendance::{Report, format_date, jakarta_day, jakarta_time, parse_date};

// Palet city-pop hangat HuddleSpace, versi terang yang terbaca dicetak:
// krem sebagai latar, teal untuk header/teks utama, coral untuk aksen.
const CREAM: u32 = 0xFFF6E8;
const CREAM_BAND: u32 = 0xFBF1DE;
const CREAM_DARK: u32 = 0xF3E5CC;
const TEAL_DEEP: u32 = 0x0E5A52;
const TEAL: u32 = 0x0E7C6B;
const CORAL: u32 = 0xE4572E;
const CORAL_DARK: u32 = 0xB84A2B;
const BRASS: u32 = 0xD6A54E;
const INK: u32 = 0x2B2118;
const MUTED: u32 = 0x7A6A58;
const SAND_BORDER: u32 = 0xE3D5BC;
const WHITE: u32 = 0xFFFFFF;

const MONTHS_ID: [&str; 12] = [
    "Januari",
    "Februari",
    "Maret",
    "April",
    "Mei",
    "Juni",
    "Juli",
    "Agustus",
    "September",
    "Oktober",
    "November",
    "Desember",
];
const MONTHS_ID_SHORT: [&str; 12] = [
    "Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des",
];
/// Indeks 0 = Minggu.
const DAYS_ID: [&str; 7] = [
    "Minggu", "Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu",
];

const NOTE_DEPLOY: &str = "Pencatatan kehadiran dimulai sejak fitur report terpasang di server; \
    hari sebelum itu kosong bukan berarti tidak hadir.";
const NOTE_DEFINISI: &str = "Durasi dihitung dari sesi terhubung di ruang (masuk setelah login \
    sampai terputus/logout). Sesi melewati tengah malam dipecah per hari; sesi yang masih \
    berjalan dihitung sampai waktu report dibuat.";

/// Baris pertama setelah blok judul (judul memakai baris 0..=5).
const TITLE_ROWS: u32 = 6;

fn ymd(days: i64) -> (i64, usize, i64) {
    let s = format_date(days);
    let mut it = s.split('-');
    let y: i64 = it.next().unwrap_or("1970").parse().unwrap_or(1970);
    let m: usize = it.next().unwrap_or("1").parse().unwrap_or(1);
    let d: i64 = it.next().unwrap_or("1").parse().unwrap_or(1);
    (y, m.clamp(1, 12), d)
}

/// 0 = Minggu .. 6 = Sabtu (epoch 1970-01-01 adalah Kamis).
fn weekday(days: i64) -> usize {
    (days + 4).rem_euclid(7) as usize
}

/// "24 Desember 2026".
fn tanggal_id(days: i64) -> String {
    let (y, m, d) = ymd(days);
    format!("{d} {} {y}", MONTHS_ID[m - 1])
}

/// "24 Des 2026".
fn tanggal_id_singkat(days: i64) -> String {
    let (y, m, d) = ymd(days);
    format!("{d} {} {y}", MONTHS_ID_SHORT[m - 1])
}

/// Label rentang yang ringkas: "18-24 Desember 2026" bila sebulan.
fn rentang_id(from_days: i64, to_days: i64) -> String {
    if from_days == to_days {
        return tanggal_id(from_days);
    }
    let (yf, mf, df) = ymd(from_days);
    let (yt, mt, dt) = ymd(to_days);
    if yf == yt && mf == mt {
        format!("{df}-{dt} {} {yf}", MONTHS_ID[mf - 1])
    } else if yf == yt {
        format!(
            "{df} {} - {dt} {} {yf}",
            MONTHS_ID[mf - 1],
            MONTHS_ID[mt - 1]
        )
    } else {
        format!("{} - {}", tanggal_id(from_days), tanggal_id(to_days))
    }
}

/// Angka desimal gaya Indonesia untuk teks kartu: "42,50".
fn angka_id(value: f64) -> String {
    format!("{value:.2}").replace('.', ",")
}

/// "42 jam 30 menit" / "45 menit 10 detik" / "30 detik".
fn durasi_terbaca(secs: i64) -> String {
    let secs = secs.max(0);
    let (h, m, s) = (secs / 3600, (secs % 3600) / 60, secs % 60);
    if h > 0 {
        format!("{h} jam {m} menit")
    } else if m > 0 {
        if s > 0 {
            format!("{m} menit {s} detik")
        } else {
            format!("{m} menit")
        }
    } else {
        format!("{s} detik")
    }
}

fn jam_dari_detik(secs: i64) -> f64 {
    secs as f64 / 3600.0
}

/// "HH:MM:SS" (boleh "24:00:00") -> pecahan hari Excel.
fn waktu_excel(hms: &str) -> f64 {
    let mut it = hms.split(':');
    let h: f64 = it.next().and_then(|v| v.parse().ok()).unwrap_or(0.0);
    let m: f64 = it.next().and_then(|v| v.parse().ok()).unwrap_or(0.0);
    let s: f64 = it.next().and_then(|v| v.parse().ok()).unwrap_or(0.0);
    (h * 3600.0 + m * 60.0 + s) / 86_400.0
}

fn tanggal_excel(days: i64) -> Result<ExcelDateTime, XlsxError> {
    let (y, m, d) = ymd(days);
    ExcelDateTime::from_ymd(y as u16, m as u8, d as u8)
}

// ---------- agregasi per orang ----------

#[derive(Debug, Clone)]
struct PersonSummary {
    username: String,
    display_name: String,
    email: Option<String>,
    total_seconds: i64,
    days_present: usize,
    session_count: usize,
    /// Jam dinding masuk paling awal ("HH:MM:SS") dalam rentang.
    earliest_start: String,
    /// Jam dinding keluar paling akhir ("HH:MM:SS", boleh "24:00:00").
    latest_end: String,
    /// Total detik per tanggal ("YYYY-MM-DD") untuk matriks.
    per_day: BTreeMap<String, i64>,
}

fn summarize(report: &Report) -> Vec<PersonSummary> {
    let mut map: BTreeMap<i64, PersonSummary> = BTreeMap::new();
    for day in &report.days {
        let entry = map.entry(day.user_id).or_insert_with(|| PersonSummary {
            username: day.username.clone(),
            display_name: day.display_name.clone(),
            email: day.email.clone(),
            total_seconds: 0,
            days_present: 0,
            session_count: 0,
            // Sentinel; diisi dari potongan sesi sungguhan di bawah.
            earliest_start: "99:99:99".to_string(),
            latest_end: String::new(),
            per_day: BTreeMap::new(),
        });
        // Nama terbaru menang (baris report urut tanggal menaik).
        entry.username = day.username.clone();
        entry.display_name = day.display_name.clone();
        if day.email.is_some() {
            entry.email = day.email.clone();
        }
        entry.total_seconds += day.total_seconds;
        entry.days_present += 1;
        entry.session_count += day.session_count;
        // Jam masuk/keluar sungguhan: potongan lanjutan tengah malam bukan
        // jam masuk 00:00 / jam keluar 24:00, jadi dilewati bila ada sesi
        // lain; nilai awal dari hari pertama tetap jadi cadangan.
        for slice in &day.sessions {
            if !slice.continued_from_previous_day && slice.start < entry.earliest_start {
                entry.earliest_start = slice.start.clone();
            }
            if !slice.continues_next_day && slice.end > entry.latest_end {
                entry.latest_end = slice.end.clone();
            }
        }
        *entry.per_day.entry(day.date.clone()).or_insert(0) += day.total_seconds;
    }
    let mut people: Vec<PersonSummary> = map.into_values().collect();
    for person in &mut people {
        // Seluruh rentang hanya potongan lanjutan satu sesi panjang.
        if person.earliest_start == "99:99:99" {
            person.earliest_start = "00:00:00".to_string();
        }
        if person.latest_end.is_empty() {
            person.latest_end = "24:00:00".to_string();
        }
    }
    people.sort_by(|a, b| {
        b.total_seconds
            .cmp(&a.total_seconds)
            .then_with(|| {
                a.display_name
                    .to_lowercase()
                    .cmp(&b.display_name.to_lowercase())
            })
            .then_with(|| a.username.cmp(&b.username))
    });
    people
}

/// Email untuk sel Excel; akun tanpa email ditampilkan "—" (bukan kosong
/// membingungkan, dan tetap teks biasa bukan angka).
fn email_label(email: &Option<String>) -> &str {
    match email.as_deref() {
        Some(e) if !e.trim().is_empty() => e,
        _ => "—",
    }
}

/// (tanggal, total detik semua orang) hari tersibuk; seri -> paling awal.
fn busiest_day(report: &Report) -> Option<(i64, i64)> {
    let mut per_day: BTreeMap<i64, i64> = BTreeMap::new();
    for day in &report.days {
        if let Some(days) = parse_date(&day.date) {
            *per_day.entry(days).or_insert(0) += day.total_seconds;
        }
    }
    per_day
        .into_iter()
        .max_by(|a, b| a.1.cmp(&b.1).then_with(|| b.0.cmp(&a.0)))
}

// ---------- format sel ----------

struct Formats {
    title_space: Format,
    title_main: Format,
    title_sub: Format,
    title_meta: Format,
    title_note: Format,
    accent: Format,
    header: Format,
    header_weekend: Format,
    header_left: Format,
    kpi_label: Format,
    kpi_value: Format,
    kpi_value_small: Format,
    empty_note: Format,
}

fn base() -> Format {
    Format::new()
        .set_font_name("Calibri")
        .set_font_size(11.0)
        .set_font_color(Color::RGB(INK))
}

fn cell_border(fmt: Format) -> Format {
    fmt.set_border(FormatBorder::Thin)
        .set_border_color(Color::RGB(SAND_BORDER))
}

impl Formats {
    fn new() -> Self {
        let title_bg = |fmt: Format| fmt.set_background_color(Color::RGB(CREAM));
        Formats {
            title_space: title_bg(base())
                .set_bold()
                .set_font_size(11.0)
                .set_font_color(Color::RGB(CORAL_DARK))
                .set_align(FormatAlign::VerticalCenter),
            title_main: title_bg(base())
                .set_bold()
                .set_font_size(19.0)
                .set_font_color(Color::RGB(TEAL_DEEP))
                .set_align(FormatAlign::VerticalCenter),
            title_sub: title_bg(base())
                .set_bold()
                .set_font_size(12.0)
                .set_font_color(Color::RGB(TEAL))
                .set_align(FormatAlign::VerticalCenter),
            title_meta: title_bg(base())
                .set_font_size(10.0)
                .set_font_color(Color::RGB(MUTED))
                .set_align(FormatAlign::VerticalCenter),
            title_note: title_bg(base())
                .set_italic()
                .set_font_size(9.5)
                .set_font_color(Color::RGB(MUTED))
                .set_text_wrap()
                .set_align(FormatAlign::VerticalCenter),
            accent: Format::new().set_background_color(Color::RGB(CORAL)),
            header: cell_border(base())
                .set_bold()
                .set_font_color(Color::RGB(WHITE))
                .set_background_color(Color::RGB(TEAL_DEEP))
                .set_align(FormatAlign::Center)
                .set_align(FormatAlign::VerticalCenter)
                .set_text_wrap()
                .set_border_bottom(FormatBorder::Medium)
                .set_border_bottom_color(Color::RGB(CORAL)),
            header_weekend: cell_border(base())
                .set_bold()
                .set_font_color(Color::RGB(WHITE))
                .set_background_color(Color::RGB(CORAL_DARK))
                .set_align(FormatAlign::Center)
                .set_align(FormatAlign::VerticalCenter)
                .set_text_wrap()
                .set_border_bottom(FormatBorder::Medium)
                .set_border_bottom_color(Color::RGB(CORAL)),
            header_left: cell_border(base())
                .set_bold()
                .set_font_color(Color::RGB(WHITE))
                .set_background_color(Color::RGB(TEAL_DEEP))
                .set_align(FormatAlign::Left)
                .set_align(FormatAlign::VerticalCenter)
                .set_border_bottom(FormatBorder::Medium)
                .set_border_bottom_color(Color::RGB(CORAL)),
            kpi_label: cell_border(base())
                .set_bold()
                .set_font_size(9.5)
                .set_font_color(Color::RGB(MUTED))
                .set_background_color(Color::RGB(CREAM_DARK))
                .set_align(FormatAlign::Center)
                .set_align(FormatAlign::VerticalCenter)
                .set_border_top(FormatBorder::Medium)
                .set_border_top_color(Color::RGB(CORAL)),
            kpi_value: cell_border(base())
                .set_bold()
                .set_font_size(16.0)
                .set_font_color(Color::RGB(TEAL_DEEP))
                .set_background_color(Color::RGB(WHITE))
                .set_align(FormatAlign::Center)
                .set_align(FormatAlign::VerticalCenter),
            kpi_value_small: cell_border(base())
                .set_bold()
                .set_font_size(12.0)
                .set_font_color(Color::RGB(TEAL_DEEP))
                .set_background_color(Color::RGB(WHITE))
                .set_align(FormatAlign::Center)
                .set_align(FormatAlign::VerticalCenter)
                .set_text_wrap(),
            empty_note: base()
                .set_italic()
                .set_font_color(Color::RGB(MUTED))
                .set_align(FormatAlign::VerticalCenter),
        }
    }
}

/// Format sel data; `band` = baris selang-seling krem.
fn data_fmt(band: bool) -> Format {
    let fmt = cell_border(base()).set_align(FormatAlign::VerticalCenter);
    if band {
        fmt.set_background_color(Color::RGB(CREAM_BAND))
    } else {
        fmt.set_background_color(Color::RGB(WHITE))
    }
}

/// Kolom total per orang (matriks): tebal krem tanpa garis pemisah baris.
fn total_col_fmt() -> Format {
    cell_border(base())
        .set_bold()
        .set_font_color(Color::RGB(TEAL_DEEP))
        .set_background_color(Color::RGB(CREAM_DARK))
        .set_align(FormatAlign::Center)
        .set_align(FormatAlign::VerticalCenter)
}

fn total_fmt() -> Format {
    cell_border(base())
        .set_bold()
        .set_font_color(Color::RGB(TEAL_DEEP))
        .set_background_color(Color::RGB(CREAM_DARK))
        .set_align(FormatAlign::VerticalCenter)
        .set_border_top(FormatBorder::Medium)
        .set_border_top_color(Color::RGB(TEAL_DEEP))
}

// ---------- blok judul + setup sheet ----------

struct TitleBlock<'a> {
    space_name: &'a str,
    sheet_title: &'a str,
    range_label: &'a str,
    generated_label: &'a str,
    note: String,
}

fn write_title_block(
    ws: &mut Worksheet,
    fmts: &Formats,
    title: &TitleBlock<'_>,
    last_col: u16,
) -> Result<(), XlsxError> {
    let space_line = if title.space_name.trim().eq_ignore_ascii_case("HuddleSpace") {
        "HUDDLESPACE".to_string()
    } else {
        format!("{}  •  HUDDLESPACE", title.space_name.trim().to_uppercase())
    };
    let rows: [(u32, f64, String, &Format); 5] = [
        (0, 20.0, space_line, &fmts.title_space),
        (1, 30.0, "Laporan Kehadiran".to_string(), &fmts.title_main),
        (
            2,
            22.0,
            format!("{} — {}", title.sheet_title, title.range_label),
            &fmts.title_sub,
        ),
        (
            3,
            18.0,
            format!(
                "Dibuat {} WIB  •  Zona waktu Asia/Jakarta  •  Khusus admin",
                title.generated_label
            ),
            &fmts.title_meta,
        ),
        (4, 48.0, title.note.clone(), &fmts.title_note),
    ];
    for (row, height, text, fmt) in rows {
        ws.set_row_height(row, height)?;
        if last_col > 0 {
            ws.merge_range(row, 0, row, last_col, &text, fmt)?;
        } else {
            ws.write_string_with_format(row, 0, &text, fmt)?;
        }
        // Isi latar krem sampai kolom terakhir (sel merge hanya mewarnai
        // sel kiri-atas di beberapa pembaca).
        for col in 1..=last_col {
            ws.write_blank(row, col, fmt)?;
        }
    }
    ws.set_row_height(5, 5.0)?;
    for col in 0..=last_col {
        ws.write_blank(5, col, &fmts.accent)?;
    }
    Ok(())
}

fn setup_sheet(
    ws: &mut Worksheet,
    name: &str,
    tab_color: u32,
    space_name: &str,
) -> Result<(), XlsxError> {
    ws.set_name(name)?;
    ws.set_tab_color(Color::RGB(tab_color));
    ws.set_screen_gridlines(false);
    ws.set_default_row_height(19.0);
    ws.set_paper_size(9); // A4
    ws.set_landscape();
    ws.set_print_fit_to_pages(1, 0);
    ws.set_margins(0.4, 0.4, 0.5, 0.5, 0.3, 0.3);
    ws.set_print_center_horizontally(true);
    let space_escaped = space_name.replace('&', "&&");
    ws.set_footer(format!(
        "&L{space_escaped} — Laporan Kehadiran&CHalaman &P dari &N&RAsia/Jakarta"
    ));
    Ok(())
}

fn finish_sheet(
    ws: &mut Worksheet,
    header_row: u32,
    last_row: u32,
    last_col: u16,
    freeze_col: u16,
    repeat_cols: Option<(u16, u16)>,
) -> Result<(), XlsxError> {
    ws.set_freeze_panes(header_row + 1, freeze_col)?;
    ws.set_print_area(0, 0, last_row, last_col)?;
    ws.set_repeat_rows(header_row, header_row)?;
    if let Some((first, last)) = repeat_cols {
        ws.set_repeat_columns(first, last)?;
    }
    ws.set_selection(header_row + 1, freeze_col, header_row + 1, freeze_col)?;
    Ok(())
}

fn write_headers(
    ws: &mut Worksheet,
    fmts: &Formats,
    header_row: u32,
    headers: &[&str],
) -> Result<(), XlsxError> {
    ws.set_row_height(header_row, 34.0)?;
    for (col, header) in headers.iter().enumerate() {
        let fmt = if col == 0 {
            &fmts.header_left
        } else {
            &fmts.header
        };
        ws.write_string_with_format(header_row, col as u16, *header, fmt)?;
    }
    Ok(())
}

fn write_empty_row(
    ws: &mut Worksheet,
    fmts: &Formats,
    row: u32,
    last_col: u16,
) -> Result<(), XlsxError> {
    ws.set_row_height(row, 22.0)?;
    let text = "Belum ada sesi kehadiran pada rentang ini.";
    if last_col > 0 {
        ws.merge_range(row, 0, row, last_col, text, &fmts.empty_note)?;
    } else {
        ws.write_string_with_format(row, 0, text, &fmts.empty_note)?;
    }
    Ok(())
}

// ---------- sheet Ringkasan ----------

const RINGKASAN_HEADERS: [&str; 10] = [
    "Nama",
    "Username",
    "Email",
    "Total jam",
    "Total durasi",
    "Hari hadir",
    "Rata-rata jam / hari hadir",
    "Masuk paling awal",
    "Keluar paling akhir",
    "Jumlah sesi",
];
const RINGKASAN_WIDTHS: [f64; 10] = [27.0, 19.0, 30.0, 13.0, 17.0, 11.0, 16.0, 16.0, 16.0, 12.0];

fn write_ringkasan(
    ws: &mut Worksheet,
    fmts: &Formats,
    title: &TitleBlock<'_>,
    report: &Report,
    people: &[PersonSummary],
) -> Result<(), XlsxError> {
    let last_col = (RINGKASAN_HEADERS.len() - 1) as u16;
    for (col, width) in RINGKASAN_WIDTHS.iter().enumerate() {
        ws.set_column_width(col as u16, *width)?;
    }
    write_title_block(ws, fmts, title, last_col)?;

    // Kartu angka kunci: 4 kartu, masing-masing selebar 2 kolom
    // (kartu terakhir 3 kolom agar rata dengan lebar tabel).
    let total_seconds: i64 = people.iter().map(|p| p.total_seconds).sum();
    let total_hours = jam_dari_detik(total_seconds);
    let avg_per_person = if people.is_empty() {
        0.0
    } else {
        total_hours / people.len() as f64
    };
    let busiest = match busiest_day(report) {
        Some((days, secs)) => format!(
            "{} ({}) • {} jam",
            DAYS_ID[weekday(days)],
            tanggal_id_singkat(days),
            angka_id(jam_dari_detik(secs))
        ),
        None => "—".to_string(),
    };
    let cards: [(&str, KpiValue); 4] = [
        ("TOTAL ORANG", KpiValue::Number(people.len() as f64, "0")),
        ("TOTAL JAM", KpiValue::Number(total_hours, "0.00")),
        (
            "RATA-RATA JAM / ORANG",
            KpiValue::Number(avg_per_person, "0.00"),
        ),
        ("HARI TERSIBUK", KpiValue::Text(busiest)),
    ];
    let card_cols: [(u16, u16); 4] = [(0, 1), (2, 3), (4, 5), (6, 9)];
    let label_row = TITLE_ROWS;
    let value_row = TITLE_ROWS + 1;
    ws.set_row_height(label_row, 18.0)?;
    ws.set_row_height(value_row, 30.0)?;
    for ((label, value), (first, last)) in cards.iter().zip(card_cols) {
        ws.merge_range(label_row, first, label_row, last, label, &fmts.kpi_label)?;
        for col in (first + 1)..=last {
            ws.write_blank(label_row, col, &fmts.kpi_label)?;
        }
        match value {
            KpiValue::Number(number, num_format) => {
                let fmt = fmts.kpi_value.clone().set_num_format(*num_format);
                ws.merge_range(value_row, first, value_row, last, "", &fmt)?;
                ws.write_number_with_format(value_row, first, *number, &fmt)?;
            }
            KpiValue::Text(text) => {
                ws.merge_range(
                    value_row,
                    first,
                    value_row,
                    last,
                    text,
                    &fmts.kpi_value_small,
                )?;
            }
        }
        for col in (first + 1)..=last {
            ws.write_blank(value_row, col, &fmts.kpi_value)?;
        }
    }
    ws.set_row_height(TITLE_ROWS + 2, 9.0)?;

    let header_row = TITLE_ROWS + 3;
    write_headers(ws, fmts, header_row, &RINGKASAN_HEADERS)?;

    let mut row = header_row + 1;
    if people.is_empty() {
        write_empty_row(ws, fmts, row, last_col)?;
        row += 1;
    }
    for (i, person) in people.iter().enumerate() {
        let band = i % 2 == 1;
        let hours = jam_dari_detik(person.total_seconds);
        let avg = if person.days_present > 0 {
            hours / person.days_present as f64
        } else {
            0.0
        };
        ws.write_string_with_format(row, 0, &person.display_name, &data_fmt(band))?;
        ws.write_string_with_format(
            row,
            1,
            &person.username,
            &data_fmt(band).set_font_color(Color::RGB(MUTED)),
        )?;
        ws.write_string_with_format(
            row,
            2,
            email_label(&person.email),
            &data_fmt(band).set_font_color(Color::RGB(MUTED)),
        )?;
        ws.write_number_with_format(
            row,
            3,
            hours,
            &data_fmt(band)
                .set_bold()
                .set_align(FormatAlign::Center)
                .set_num_format("0.00"),
        )?;
        ws.write_string_with_format(
            row,
            4,
            durasi_terbaca(person.total_seconds),
            &data_fmt(band),
        )?;
        ws.write_number_with_format(
            row,
            5,
            person.days_present as f64,
            &data_fmt(band)
                .set_align(FormatAlign::Center)
                .set_num_format("0"),
        )?;
        ws.write_number_with_format(
            row,
            6,
            avg,
            &data_fmt(band)
                .set_align(FormatAlign::Center)
                .set_num_format("0.00"),
        )?;
        ws.write_number_with_format(
            row,
            7,
            waktu_excel(&person.earliest_start),
            &data_fmt(band)
                .set_align(FormatAlign::Center)
                .set_num_format("hh:mm:ss"),
        )?;
        ws.write_number_with_format(
            row,
            8,
            waktu_excel(&person.latest_end),
            &data_fmt(band)
                .set_align(FormatAlign::Center)
                .set_num_format("[hh]:mm:ss"),
        )?;
        ws.write_number_with_format(
            row,
            9,
            person.session_count as f64,
            &data_fmt(band)
                .set_align(FormatAlign::Center)
                .set_num_format("0"),
        )?;
        row += 1;
    }

    // Baris total.
    let total_row = row;
    ws.set_row_height(total_row, 22.0)?;
    let label = format!("TOTAL ({} orang)", people.len());
    ws.merge_range(total_row, 0, total_row, 2, &label, &total_fmt())?;
    ws.write_blank(total_row, 1, &total_fmt())?;
    ws.write_blank(total_row, 2, &total_fmt())?;
    ws.write_number_with_format(
        total_row,
        3,
        total_hours,
        &total_fmt().set_num_format("0.00"),
    )?;
    ws.write_string_with_format(total_row, 4, durasi_terbaca(total_seconds), &total_fmt())?;
    let person_days: usize = people.iter().map(|p| p.days_present).sum();
    ws.write_number_with_format(
        total_row,
        5,
        person_days as f64,
        &total_fmt()
            .set_align(FormatAlign::Center)
            .set_num_format("0"),
    )?;
    for col in 6..=8 {
        ws.write_blank(total_row, col, &total_fmt())?;
    }
    let sessions: usize = people.iter().map(|p| p.session_count).sum();
    ws.write_number_with_format(
        total_row,
        9,
        sessions as f64,
        &total_fmt()
            .set_align(FormatAlign::Center)
            .set_num_format("0"),
    )?;

    let filter_last = if people.is_empty() {
        header_row
    } else {
        total_row - 1
    };
    ws.autofilter(header_row, 0, filter_last, last_col)?;
    finish_sheet(ws, header_row, total_row, last_col, 0, None)
}

enum KpiValue {
    Number(f64, &'static str),
    Text(String),
}

// ---------- sheet Matriks Harian ----------

fn write_matriks(
    ws: &mut Worksheet,
    fmts: &Formats,
    title: &TitleBlock<'_>,
    from_days: i64,
    to_days: i64,
    people: &[PersonSummary],
) -> Result<(), XlsxError> {
    let dates: Vec<i64> = (from_days..=to_days).collect();
    let first_date_col: u16 = 3;
    let total_col = first_date_col + dates.len() as u16;
    let last_col = total_col;

    ws.set_column_width(0, 27.0)?;
    ws.set_column_width(1, 19.0)?;
    ws.set_column_width(2, 30.0)?;
    for i in 0..dates.len() {
        ws.set_column_width(first_date_col + i as u16, 10.5)?;
    }
    ws.set_column_width(total_col, 13.0)?;
    write_title_block(ws, fmts, title, last_col)?;

    let header_row = TITLE_ROWS;
    ws.set_row_height(header_row, 38.0)?;
    ws.write_string_with_format(header_row, 0, "Nama", &fmts.header_left)?;
    ws.write_string_with_format(header_row, 1, "Username", &fmts.header)?;
    ws.write_string_with_format(header_row, 2, "Email", &fmts.header)?;
    for (i, days) in dates.iter().enumerate() {
        let col = first_date_col + i as u16;
        let weekend = matches!(weekday(*days), 0 | 6);
        let fmt = if weekend {
            fmts.header_weekend.clone()
        } else {
            fmts.header.clone()
        }
        .set_num_format("[$-421]ddd dd mmm");
        ws.write_datetime_with_format(header_row, col, tanggal_excel(*days)?, &fmt)?;
    }
    ws.write_string_with_format(header_row, total_col, "Total jam", &fmts.header)?;

    let mut row = header_row + 1;
    if people.is_empty() {
        write_empty_row(ws, fmts, row, last_col)?;
        row += 1;
    }
    let data_first_row = header_row + 1;
    for (i, person) in people.iter().enumerate() {
        let band = i % 2 == 1;
        ws.write_string_with_format(row, 0, &person.display_name, &data_fmt(band))?;
        ws.write_string_with_format(
            row,
            1,
            &person.username,
            &data_fmt(band).set_font_color(Color::RGB(MUTED)),
        )?;
        ws.write_string_with_format(
            row,
            2,
            email_label(&person.email),
            &data_fmt(band).set_font_color(Color::RGB(MUTED)),
        )?;
        for (j, days) in dates.iter().enumerate() {
            let col = first_date_col + j as u16;
            match person.per_day.get(&format_date(*days)) {
                Some(secs) => {
                    ws.write_number_with_format(
                        row,
                        col,
                        jam_dari_detik(*secs),
                        &data_fmt(band)
                            .set_align(FormatAlign::Center)
                            .set_num_format("0.00"),
                    )?;
                }
                // Tidak hadir: sel benar-benar kosong (hanya latar garis).
                None => {
                    ws.write_blank(row, col, &data_fmt(band))?;
                }
            }
        }
        ws.write_number_with_format(
            row,
            total_col,
            jam_dari_detik(person.total_seconds),
            &total_col_fmt().set_num_format("0.00"),
        )?;
        row += 1;
    }
    let data_last_row = row - 1;

    // Skala warna krem -> kuning keemasan -> coral pada sel jam harian.
    if !people.is_empty() && !dates.is_empty() {
        let scale = ConditionalFormat3ColorScale::new()
            .set_minimum_color(Color::RGB(0xFFF3D6))
            .set_midpoint_color(Color::RGB(0xF2C063))
            .set_maximum_color(Color::RGB(0xE4572E));
        ws.add_conditional_format(
            data_first_row,
            first_date_col,
            data_last_row,
            total_col - 1,
            &scale,
        )?;
    }

    // Baris total per hari + jumlah orang hadir per hari.
    let total_row = row;
    ws.set_row_height(total_row, 22.0)?;
    ws.merge_range(
        total_row,
        0,
        total_row,
        2,
        "TOTAL jam per hari",
        &total_fmt(),
    )?;
    ws.write_blank(total_row, 1, &total_fmt())?;
    ws.write_blank(total_row, 2, &total_fmt())?;
    let mut grand_seconds: i64 = 0;
    for (j, days) in dates.iter().enumerate() {
        let col = first_date_col + j as u16;
        let key = format_date(*days);
        let secs: i64 = people
            .iter()
            .map(|p| p.per_day.get(&key).copied().unwrap_or(0))
            .sum();
        grand_seconds += secs;
        if secs > 0 {
            ws.write_number_with_format(
                total_row,
                col,
                jam_dari_detik(secs),
                &total_fmt()
                    .set_align(FormatAlign::Center)
                    .set_num_format("0.00"),
            )?;
        } else {
            ws.write_blank(total_row, col, &total_fmt())?;
        }
    }
    ws.write_number_with_format(
        total_row,
        total_col,
        jam_dari_detik(grand_seconds),
        &total_fmt().set_num_format("0.00"),
    )?;

    let count_row = total_row + 1;
    let count_fmt = data_fmt(false)
        .set_italic()
        .set_font_color(Color::RGB(MUTED));
    ws.merge_range(count_row, 0, count_row, 2, "Orang hadir", &count_fmt)?;
    ws.write_blank(count_row, 1, &count_fmt)?;
    ws.write_blank(count_row, 2, &count_fmt)?;
    for (j, days) in dates.iter().enumerate() {
        let col = first_date_col + j as u16;
        let key = format_date(*days);
        let count = people
            .iter()
            .filter(|p| p.per_day.contains_key(&key))
            .count();
        if count > 0 {
            ws.write_number_with_format(
                count_row,
                col,
                count as f64,
                &count_fmt
                    .clone()
                    .set_align(FormatAlign::Center)
                    .set_num_format("0"),
            )?;
        } else {
            ws.write_blank(count_row, col, &count_fmt)?;
        }
    }
    ws.write_number_with_format(
        count_row,
        total_col,
        people.len() as f64,
        &count_fmt.set_align(FormatAlign::Center).set_num_format("0"),
    )?;

    ws.set_zoom(90);
    finish_sheet(ws, header_row, count_row, last_col, 3, Some((0, 2)))
}

// ---------- sheet Detail Sesi ----------

const DETAIL_HEADERS: [&str; 11] = [
    "Tanggal",
    "Nama",
    "Username",
    "Email",
    "Mulai",
    "Selesai",
    "Durasi (jam)",
    "Durasi",
    "Alasan berakhir",
    "Sedang berjalan",
    "Keterangan",
];
const DETAIL_WIDTHS: [f64; 11] = [
    16.0, 27.0, 19.0, 30.0, 11.0, 11.0, 13.0, 17.0, 30.0, 15.0, 30.0,
];

fn write_detail(
    ws: &mut Worksheet,
    fmts: &Formats,
    title: &TitleBlock<'_>,
    report: &Report,
) -> Result<(), XlsxError> {
    let last_col = (DETAIL_HEADERS.len() - 1) as u16;
    for (col, width) in DETAIL_WIDTHS.iter().enumerate() {
        ws.set_column_width(col as u16, *width)?;
    }
    write_title_block(ws, fmts, title, last_col)?;
    let header_row = TITLE_ROWS;
    write_headers(ws, fmts, header_row, &DETAIL_HEADERS)?;

    // Satu baris per potongan sesi per hari, urut tanggal lalu jam mulai.
    let mut slices: Vec<(&crate::attendance::DayRow, &crate::attendance::SessionSlice)> = report
        .days
        .iter()
        .flat_map(|day| day.sessions.iter().map(move |s| (day, s)))
        .collect();
    slices.sort_by(|a, b| {
        a.0.date
            .cmp(&b.0.date)
            .then_with(|| a.1.start_ts.cmp(&b.1.start_ts))
            .then_with(|| {
                a.0.display_name
                    .to_lowercase()
                    .cmp(&b.0.display_name.to_lowercase())
            })
            .then_with(|| a.1.session_id.cmp(&b.1.session_id))
    });

    let mut row = header_row + 1;
    if slices.is_empty() {
        write_empty_row(ws, fmts, row, last_col)?;
        row += 1;
    }
    for (i, (day, slice)) in slices.iter().enumerate() {
        let band = i % 2 == 1;
        let days = parse_date(&day.date).unwrap_or(0);
        ws.write_datetime_with_format(
            row,
            0,
            tanggal_excel(days)?,
            &data_fmt(band)
                .set_align(FormatAlign::Center)
                .set_num_format("[$-421]dd mmm yyyy"),
        )?;
        ws.write_string_with_format(row, 1, &day.display_name, &data_fmt(band))?;
        ws.write_string_with_format(
            row,
            2,
            &day.username,
            &data_fmt(band).set_font_color(Color::RGB(MUTED)),
        )?;
        ws.write_string_with_format(
            row,
            3,
            email_label(&day.email),
            &data_fmt(band).set_font_color(Color::RGB(MUTED)),
        )?;
        ws.write_number_with_format(
            row,
            4,
            waktu_excel(&slice.start),
            &data_fmt(band)
                .set_align(FormatAlign::Center)
                .set_num_format("hh:mm:ss"),
        )?;
        ws.write_number_with_format(
            row,
            5,
            waktu_excel(&slice.end),
            &data_fmt(band)
                .set_align(FormatAlign::Center)
                .set_num_format("[hh]:mm:ss"),
        )?;
        ws.write_number_with_format(
            row,
            6,
            jam_dari_detik(slice.seconds),
            &data_fmt(band)
                .set_bold()
                .set_align(FormatAlign::Center)
                .set_num_format("0.00"),
        )?;
        ws.write_string_with_format(row, 7, durasi_terbaca(slice.seconds), &data_fmt(band))?;
        ws.write_string_with_format(row, 8, &slice.end_reason, &data_fmt(band).set_text_wrap())?;
        let running_fmt = if slice.running {
            data_fmt(band)
                .set_bold()
                .set_font_color(Color::RGB(CORAL_DARK))
        } else {
            data_fmt(band).set_font_color(Color::RGB(MUTED))
        }
        .set_align(FormatAlign::Center);
        ws.write_string_with_format(
            row,
            9,
            if slice.running { "Ya" } else { "Tidak" },
            &running_fmt,
        )?;
        let keterangan = match (slice.continued_from_previous_day, slice.continues_next_day) {
            (true, true) => "Lanjutan hari sebelumnya, lanjut hari berikutnya",
            (true, false) => "Lanjutan hari sebelumnya",
            (false, true) => "Lanjut hari berikutnya",
            (false, false) => "—",
        };
        ws.write_string_with_format(
            row,
            10,
            keterangan,
            &data_fmt(band)
                .set_font_color(Color::RGB(MUTED))
                .set_text_wrap(),
        )?;
        row += 1;
    }

    let last_row = row - 1;
    let filter_last = if slices.is_empty() {
        header_row
    } else {
        last_row
    };
    ws.autofilter(header_row, 0, filter_last, last_col)?;
    finish_sheet(ws, header_row, last_row, last_col, 0, None)
}

// ---------- sheet Harian ----------

const HARIAN_HEADERS: [&str; 11] = [
    "Tanggal",
    "Nama",
    "Username",
    "Email",
    "Masuk pertama",
    "Keluar terakhir",
    "Total jam",
    "Total durasi",
    "Total detik",
    "Jumlah sesi",
    "Sedang berjalan",
];
const HARIAN_WIDTHS: [f64; 11] = [
    16.0, 27.0, 19.0, 30.0, 15.0, 16.0, 12.0, 17.0, 12.0, 12.0, 15.0,
];

fn write_harian(
    ws: &mut Worksheet,
    fmts: &Formats,
    title: &TitleBlock<'_>,
    report: &Report,
) -> Result<(), XlsxError> {
    let last_col = (HARIAN_HEADERS.len() - 1) as u16;
    for (col, width) in HARIAN_WIDTHS.iter().enumerate() {
        ws.set_column_width(col as u16, *width)?;
    }
    write_title_block(ws, fmts, title, last_col)?;
    let header_row = TITLE_ROWS;
    write_headers(ws, fmts, header_row, &HARIAN_HEADERS)?;

    let mut row = header_row + 1;
    if report.days.is_empty() {
        write_empty_row(ws, fmts, row, last_col)?;
        row += 1;
    }
    for (i, day) in report.days.iter().enumerate() {
        let band = i % 2 == 1;
        let days = parse_date(&day.date).unwrap_or(0);
        ws.write_datetime_with_format(
            row,
            0,
            tanggal_excel(days)?,
            &data_fmt(band)
                .set_align(FormatAlign::Center)
                .set_num_format("[$-421]dd mmm yyyy"),
        )?;
        ws.write_string_with_format(row, 1, &day.display_name, &data_fmt(band))?;
        ws.write_string_with_format(
            row,
            2,
            &day.username,
            &data_fmt(band).set_font_color(Color::RGB(MUTED)),
        )?;
        ws.write_string_with_format(
            row,
            3,
            email_label(&day.email),
            &data_fmt(band).set_font_color(Color::RGB(MUTED)),
        )?;
        ws.write_number_with_format(
            row,
            4,
            waktu_excel(&day.first_start),
            &data_fmt(band)
                .set_align(FormatAlign::Center)
                .set_num_format("hh:mm:ss"),
        )?;
        ws.write_number_with_format(
            row,
            5,
            waktu_excel(&day.last_end),
            &data_fmt(band)
                .set_align(FormatAlign::Center)
                .set_num_format("[hh]:mm:ss"),
        )?;
        ws.write_number_with_format(
            row,
            6,
            jam_dari_detik(day.total_seconds),
            &data_fmt(band)
                .set_bold()
                .set_align(FormatAlign::Center)
                .set_num_format("0.00"),
        )?;
        ws.write_string_with_format(row, 7, durasi_terbaca(day.total_seconds), &data_fmt(band))?;
        ws.write_number_with_format(
            row,
            8,
            day.total_seconds as f64,
            &data_fmt(band)
                .set_align(FormatAlign::Center)
                .set_num_format("0"),
        )?;
        ws.write_number_with_format(
            row,
            9,
            day.session_count as f64,
            &data_fmt(band)
                .set_align(FormatAlign::Center)
                .set_num_format("0"),
        )?;
        let running_fmt = if day.running {
            data_fmt(band)
                .set_bold()
                .set_font_color(Color::RGB(CORAL_DARK))
        } else {
            data_fmt(band).set_font_color(Color::RGB(MUTED))
        }
        .set_align(FormatAlign::Center);
        ws.write_string_with_format(
            row,
            10,
            if day.running { "Ya" } else { "Tidak" },
            &running_fmt,
        )?;
        row += 1;
    }

    let total_row = row;
    ws.set_row_height(total_row, 22.0)?;
    let total_seconds: i64 = report.days.iter().map(|d| d.total_seconds).sum();
    ws.merge_range(total_row, 0, total_row, 5, "TOTAL", &total_fmt())?;
    for col in 1..=5 {
        ws.write_blank(total_row, col, &total_fmt())?;
    }
    ws.write_number_with_format(
        total_row,
        6,
        jam_dari_detik(total_seconds),
        &total_fmt().set_num_format("0.00"),
    )?;
    ws.write_string_with_format(total_row, 7, durasi_terbaca(total_seconds), &total_fmt())?;
    ws.write_number_with_format(
        total_row,
        8,
        total_seconds as f64,
        &total_fmt().set_num_format("0"),
    )?;
    let sessions: usize = report.days.iter().map(|d| d.session_count).sum();
    ws.write_number_with_format(
        total_row,
        9,
        sessions as f64,
        &total_fmt()
            .set_align(FormatAlign::Center)
            .set_num_format("0"),
    )?;
    ws.write_blank(total_row, 10, &total_fmt())?;

    let filter_last = if report.days.is_empty() {
        header_row
    } else {
        total_row - 1
    };
    ws.autofilter(header_row, 0, filter_last, last_col)?;
    finish_sheet(ws, header_row, total_row, last_col, 0, None)
}

// ---------- pintu masuk ----------

/// Bangun workbook Excel report kehadiran. `generated_at` epoch detik UTC;
/// label waktu dibuat ditampilkan dalam Asia/Jakarta.
pub fn report_xlsx(
    report: &Report,
    space_name: &str,
    generated_at: i64,
) -> Result<Vec<u8>, XlsxError> {
    let from_days = parse_date(&report.from).unwrap_or(0);
    let to_days = parse_date(&report.to).unwrap_or(from_days);
    let range_days = (to_days - from_days + 1).max(1);
    let range_label = format!("{} ({} hari)", rentang_id(from_days, to_days), range_days);
    let generated_label = format!(
        "{} pukul {}",
        tanggal_id(jakarta_day(generated_at)),
        jakarta_time(generated_at)[..5].replace(':', ".")
    );
    let people = summarize(report);
    let fmts = Formats::new();

    let mut workbook = Workbook::new();
    let properties = DocProperties::new()
        .set_title(format!("Laporan Kehadiran {space_name} — {range_label}"))
        .set_subject("Report kehadiran harian (Asia/Jakarta)")
        .set_company(space_name)
        .set_author("HuddleSpace")
        .set_category("Kehadiran")
        .set_comment(format!("{NOTE_DEFINISI} {NOTE_DEPLOY}"));
    workbook.set_properties(&properties);

    let note_umum = format!("{NOTE_DEFINISI} {NOTE_DEPLOY}");
    let sheets: [(&str, u32, &str, String); 4] = [
        (
            "Ringkasan",
            CORAL,
            "Ringkasan per orang",
            format!(
                "Satu baris per orang, urut total jam terbesar. Jam masuk/keluar adalah jam \
                 dinding paling awal/akhir dalam rentang. {note_umum}"
            ),
        ),
        (
            "Matriks Harian",
            TEAL,
            "Matriks harian (jam per orang per hari)",
            format!(
                "Sel berisi total jam hari itu; kosong berarti tidak ada sesi tercatat. Warna \
                 makin pekat berarti jam makin banyak. {note_umum}"
            ),
        ),
        (
            "Detail Sesi",
            BRASS,
            "Detail sesi",
            format!(
                "Satu baris per potongan sesi per hari. Sesi yang tumpang tindih tampil apa \
                 adanya, jadi jumlah durasi di sheet ini bisa lebih besar daripada total \
                 gabungan di Ringkasan. {NOTE_DEPLOY}"
            ),
        ),
        (
            "Harian",
            TEAL_DEEP,
            "Harian per orang",
            format!("Satu baris per orang per hari. {note_umum}"),
        ),
    ];

    for (index, (name, tab_color, sheet_title, note)) in sheets.iter().enumerate() {
        let title = TitleBlock {
            space_name,
            sheet_title,
            range_label: &range_label,
            generated_label: &generated_label,
            note: note.clone(),
        };
        let ws = workbook.add_worksheet();
        setup_sheet(ws, name, *tab_color, space_name)?;
        match index {
            0 => write_ringkasan(ws, &fmts, &title, report, &people)?,
            1 => write_matriks(ws, &fmts, &title, from_days, to_days, &people)?,
            2 => write_detail(ws, &fmts, &title, report)?,
            _ => write_harian(ws, &fmts, &title, report)?,
        }
    }

    workbook.save_to_buffer()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::attendance::{PresenceRow, build_report, day_start_ts};
    use std::io::Read;

    fn ts(date: &str, h: i64, m: i64) -> i64 {
        day_start_ts(parse_date(date).unwrap()) + h * 3600 + m * 60
    }

    fn row(
        id: i64,
        user_id: i64,
        username: &str,
        name: &str,
        start: i64,
        end: Option<i64>,
        reason: Option<&str>,
    ) -> PresenceRow {
        PresenceRow {
            id,
            user_id,
            username: username.to_string(),
            display_name: name.to_string(),
            email: (username == "sari").then(|| "sari@contoh.test".to_string()),
            started_at: start,
            ended_at: end,
            end_reason: reason.map(str::to_string),
        }
    }

    /// Sari: 22 Des 22:00 -> 23 Des 01:30 (lewat tengah malam) + 23 Des
    /// 08:00-12:00 = 7,5 jam, 2 hari, 3 potongan sesi.
    /// Bima: 23 Des 09:00 masih berjalan (dihitung s.d. 12:00) tumpang
    /// tindih sesi 10:00-11:00 = gabungan 3 jam, 1 hari, 2 sesi.
    fn sample_report() -> Report {
        let rows = vec![
            row(
                1,
                7,
                "sari",
                "Sari Wulandari",
                ts("2026-12-22", 22, 0),
                Some(ts("2026-12-23", 1, 30)),
                Some("disconnect"),
            ),
            row(
                2,
                7,
                "sari",
                "Sari Wulandari",
                ts("2026-12-23", 8, 0),
                Some(ts("2026-12-23", 12, 0)),
                Some("logout"),
            ),
            row(
                3,
                8,
                "bima",
                "Bima Prasetyo",
                ts("2026-12-23", 9, 0),
                None,
                None,
            ),
            row(
                4,
                8,
                "bima",
                "Bima Prasetyo",
                ts("2026-12-23", 10, 0),
                Some(ts("2026-12-23", 11, 0)),
                Some("disconnect"),
            ),
        ];
        build_report(
            &rows,
            parse_date("2026-12-22").unwrap(),
            parse_date("2026-12-23").unwrap(),
            ts("2026-12-23", 12, 0),
        )
    }

    fn unzip(bytes: &[u8], name: &str) -> String {
        let mut archive = zip::ZipArchive::new(std::io::Cursor::new(bytes.to_vec()))
            .expect("xlsx adalah zip valid");
        let mut file = archive
            .by_name(name)
            .unwrap_or_else(|_| panic!("{name} ada"));
        let mut text = String::new();
        file.read_to_string(&mut text).unwrap();
        text
    }

    /// Nilai numerik sel `r="C11"` dari XML sheet; None bila sel kosong/teks.
    fn cell_number(xml: &str, cell_ref: &str) -> Option<f64> {
        let marker = format!("<c r=\"{cell_ref}\"");
        let start = xml.find(&marker)?;
        let rest = &xml[start..];
        let tag_end = rest.find('>')?;
        let tag = &rest[..tag_end];
        if tag.contains("t=\"s\"") || tag.contains("t=\"str\"") || tag.ends_with('/') {
            return None;
        }
        let value_start = rest.find("<v>")? + 3;
        let value_end = rest[value_start..].find("</v>")? + value_start;
        rest[value_start..value_end].parse().ok()
    }

    #[test]
    fn summarize_sorts_by_total_and_skips_midnight_continuation_times() {
        let people = summarize(&sample_report());
        assert_eq!(people.len(), 2);
        let sari = &people[0];
        assert_eq!(sari.username, "sari");
        assert_eq!(sari.email.as_deref(), Some("sari@contoh.test"));
        assert_eq!(email_label(&sari.email), "sari@contoh.test");
        assert_eq!(email_label(&None), "—");
        assert_eq!(sari.total_seconds, 27_000);
        assert_eq!(sari.days_present, 2);
        assert_eq!(sari.session_count, 3);
        // Bukan 00:00/24:00 dari potongan lanjutan tengah malam.
        assert_eq!(sari.earliest_start, "08:00:00");
        assert_eq!(sari.latest_end, "12:00:00");
        let bima = &people[1];
        assert_eq!(bima.total_seconds, 3 * 3600, "tumpang tindih tidak dobel");
        assert_eq!(bima.days_present, 1);
    }

    #[test]
    fn labels_indonesia() {
        let from = parse_date("2026-12-18").unwrap();
        let to = parse_date("2026-12-24").unwrap();
        assert_eq!(rentang_id(from, to), "18-24 Desember 2026");
        assert_eq!(tanggal_id(to), "24 Desember 2026");
        assert_eq!(durasi_terbaca(27_000), "7 jam 30 menit");
        assert_eq!(durasi_terbaca(90), "1 menit 30 detik");
        assert_eq!(angka_id(10.5), "10,50");
    }

    #[test]
    fn xlsx_has_four_sheets_numeric_hours_and_styling() {
        let report = sample_report();
        let bytes = report_xlsx(&report, "Kantor Pusat", ts("2026-12-23", 13, 45)).unwrap();
        assert_eq!(&bytes[..2], b"PK");

        let workbook = unzip(&bytes, "xl/workbook.xml");
        let positions: Vec<usize> = ["Ringkasan", "Matriks Harian", "Detail Sesi", "Harian"]
            .iter()
            .map(|name| {
                workbook
                    .find(&format!("name=\"{name}\""))
                    .unwrap_or_else(|| panic!("sheet {name} ada"))
            })
            .collect();
        assert!(positions.windows(2).all(|w| w[0] < w[1]), "urutan sheet");
        assert!(
            workbook.contains("Print_Titles"),
            "baris header berulang cetak"
        );
        assert!(workbook.contains("Print_Area"), "area cetak");

        let strings = unzip(&bytes, "xl/sharedStrings.xml");
        for expected in [
            "Laporan Kehadiran",
            "KANTOR PUSAT",
            "Sari Wulandari",
            "Email",
            "sari@contoh.test",
            "HARI TERSIBUK",
            "TOTAL (2 orang)",
            "Pencatatan kehadiran dimulai sejak fitur report terpasang",
            "Lanjutan hari sebelumnya",
        ] {
            assert!(strings.contains(expected), "sharedStrings: {expected}");
        }

        let styles = unzip(&bytes, "xl/styles.xml");
        for color in ["0E5A52", "E4572E", "FFF6E8"] {
            assert!(styles.contains(color), "warna {color} di styles");
        }

        // Ringkasan: KPI baris 8, data mulai baris 11, total baris 13.
        let ringkasan = unzip(&bytes, "xl/worksheets/sheet1.xml");
        assert_eq!(cell_number(&ringkasan, "A8"), Some(2.0), "total orang");
        assert_eq!(cell_number(&ringkasan, "C8"), Some(10.5), "total jam KPI");
        assert_eq!(cell_number(&ringkasan, "E8"), Some(5.25), "rata-rata/orang");
        // Kolom C = Email (teks), angka mulai kolom D.
        assert_eq!(cell_number(&ringkasan, "C11"), None, "email bukan angka");
        assert_eq!(cell_number(&ringkasan, "D11"), Some(7.5), "total jam Sari");
        assert_eq!(cell_number(&ringkasan, "D12"), Some(3.0), "total jam Bima");
        assert_eq!(cell_number(&ringkasan, "D13"), Some(10.5), "baris total");
        assert_eq!(cell_number(&ringkasan, "F11"), Some(2.0), "hari hadir");
        assert_eq!(cell_number(&ringkasan, "G11"), Some(3.75), "rata-rata/hari");
        assert_eq!(cell_number(&ringkasan, "J11"), Some(3.0), "jumlah sesi");
        // Jam masuk paling awal 08:00 sebagai pecahan hari numerik.
        let masuk = cell_number(&ringkasan, "H11").expect("jam masuk numerik");
        assert!((masuk - 8.0 / 24.0).abs() < 1e-9, "{masuk}");
        assert!(ringkasan.contains("state=\"frozen\""), "header beku");
        assert!(ringkasan.contains("<autoFilter"), "filter ringkasan");
        assert!(ringkasan.contains("<mergeCell"), "blok judul/kartu merge");

        // Matriks: data mulai baris 8; C=Email, D=22 Des, E=23 Des, F=total.
        let matriks = unzip(&bytes, "xl/worksheets/sheet2.xml");
        assert_eq!(cell_number(&matriks, "C8"), None, "email bukan angka");
        assert_eq!(cell_number(&matriks, "D8"), Some(2.0));
        assert_eq!(cell_number(&matriks, "E8"), Some(5.5));
        assert_eq!(cell_number(&matriks, "F8"), Some(7.5));
        assert_eq!(cell_number(&matriks, "D9"), None, "tidak hadir = kosong");
        assert_eq!(cell_number(&matriks, "E9"), Some(3.0));
        assert_eq!(cell_number(&matriks, "D10"), Some(2.0), "total per hari");
        assert_eq!(cell_number(&matriks, "E10"), Some(8.5));
        assert_eq!(
            cell_number(&matriks, "F10"),
            Some(10.5),
            "total keseluruhan"
        );
        assert!(matriks.contains("conditionalFormatting"), "skala warna");
        assert!(matriks.contains("colorScale"), "skala warna");
        assert!(matriks.contains("orientation=\"landscape\""), "landscape");
        assert!(matriks.contains("state=\"frozen\""), "header+nama beku");

        // Detail Sesi: 5 potongan, email kolom D (teks), durasi jam numerik kolom G.
        let detail = unzip(&bytes, "xl/worksheets/sheet3.xml");
        assert_eq!(cell_number(&detail, "D8"), None, "email bukan angka");
        assert_eq!(cell_number(&detail, "G8"), Some(2.0), "22 Des 22:00-24:00");
        assert_eq!(
            cell_number(&detail, "G9"),
            Some(1.5),
            "lanjutan 00:00-01:30"
        );
        assert_eq!(cell_number(&detail, "G10"), Some(4.0), "08:00-12:00");
        assert!(detail.contains("<autoFilter"), "filter detail");
        assert!(detail.contains("state=\"frozen\""), "header beku detail");

        // Harian: email kolom D (teks), total jam kolom G, total baris terakhir.
        let harian = unzip(&bytes, "xl/worksheets/sheet4.xml");
        assert_eq!(cell_number(&harian, "D8"), None, "email bukan angka");
        assert_eq!(cell_number(&harian, "G8"), Some(2.0));
        assert_eq!(cell_number(&harian, "G11"), Some(10.5), "total harian");
        assert!(harian.contains("<autoFilter"), "filter harian");
    }

    #[test]
    fn xlsx_empty_report_still_has_four_sheets() {
        let report = build_report(
            &[],
            parse_date("2026-12-18").unwrap(),
            parse_date("2026-12-24").unwrap(),
            ts("2026-12-24", 9, 0),
        );
        let bytes = report_xlsx(&report, "HuddleSpace", ts("2026-12-24", 9, 5)).unwrap();
        let workbook = unzip(&bytes, "xl/workbook.xml");
        for name in ["Ringkasan", "Matriks Harian", "Detail Sesi", "Harian"] {
            assert!(workbook.contains(&format!("name=\"{name}\"")), "{name}");
        }
        let strings = unzip(&bytes, "xl/sharedStrings.xml");
        assert!(strings.contains("Belum ada sesi kehadiran pada rentang ini."));
        assert!(strings.contains("18-24 Desember 2026 (7 hari)"));
        let ringkasan = unzip(&bytes, "xl/worksheets/sheet1.xml");
        assert_eq!(cell_number(&ringkasan, "A8"), Some(0.0));
        assert_eq!(cell_number(&ringkasan, "C8"), Some(0.0));
    }
}
