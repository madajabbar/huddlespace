//! SQLite lokal. Migrasi otomatis saat start, hanya aditif, dengan backup file
//! database sebelum migrasi yang mengubah skema diterapkan pada data lama.
//!
//! Aturan proyek: tidak ada DELETE massal / TRUNCATE / "cleanup". Logout hanya
//! menandai sesi `revoked_at`, tidak menghapus baris.

use std::{
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    time::{SystemTime, UNIX_EPOCH},
};

use rusqlite::{Connection, OptionalExtension, params};

/// Daftar migrasi berurutan. JANGAN mengubah migrasi yang sudah dirilis;
/// tambahkan migrasi baru di akhir. Hanya pernyataan aditif.
const MIGRATIONS: &[(i64, &str)] = &[
    (
        1,
        r#"
    CREATE TABLE IF NOT EXISTS users (
        id            INTEGER PRIMARY KEY AUTOINCREMENT,
        username      TEXT NOT NULL UNIQUE COLLATE NOCASE,
        display_name  TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        is_admin      INTEGER NOT NULL DEFAULT 0,
        avatar_json   TEXT,
        created_at    INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sessions (
        token_hash  TEXT PRIMARY KEY,
        user_id     INTEGER NOT NULL REFERENCES users(id),
        created_at  INTEGER NOT NULL,
        expires_at  INTEGER NOT NULL,
        revoked_at  INTEGER
    );
    CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);
    CREATE TABLE IF NOT EXISTS desk_claims (
        id           INTEGER PRIMARY KEY AUTOINCREMENT,
        desk_id      TEXT NOT NULL,
        user_id      INTEGER NOT NULL REFERENCES users(id),
        closed       INTEGER NOT NULL DEFAULT 0,
        claimed_at   INTEGER NOT NULL,
        released_at  INTEGER,
        released_by  INTEGER,
        release_note TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS desk_claims_active_desk ON desk_claims(desk_id) WHERE released_at IS NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS desk_claims_active_user ON desk_claims(user_id) WHERE released_at IS NULL;
    CREATE TABLE IF NOT EXISTS settings (
        key    TEXT PRIMARY KEY,
        value  TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS audit_log (
        id       INTEGER PRIMARY KEY AUTOINCREMENT,
        ts       INTEGER NOT NULL,
        user_id  INTEGER,
        action   TEXT NOT NULL,
        detail   TEXT
    );
    "#,
    ),
    // Tahap 2: foto wajah avatar (nama file di data/photos). Aditif.
    (2, "ALTER TABLE users ADD COLUMN photo TEXT;"),
    // Tahap 4: email + verifikasi + kode OTP (daftar / reset password / ganti
    // email). Aditif: akun lama tetap aktif (pending = 0) tanpa email.
    (
        3,
        r#"
    ALTER TABLE users ADD COLUMN email TEXT;
    ALTER TABLE users ADD COLUMN email_verified_at INTEGER;
    ALTER TABLE users ADD COLUMN pending INTEGER NOT NULL DEFAULT 0;
    CREATE UNIQUE INDEX IF NOT EXISTS users_email ON users(email COLLATE NOCASE) WHERE email IS NOT NULL;
    CREATE TABLE IF NOT EXISTS email_codes (
        id            INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id       INTEGER NOT NULL REFERENCES users(id),
        purpose       TEXT NOT NULL,
        email         TEXT NOT NULL,
        code_hash     TEXT NOT NULL,
        created_at    INTEGER NOT NULL,
        expires_at    INTEGER NOT NULL,
        attempts      INTEGER NOT NULL DEFAULT 0,
        used_at       INTEGER,
        superseded_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS email_codes_user ON email_codes(user_id, purpose);
    "#,
    ),
    // Avatar badan dari gambar unggahan (nama file di data/body-avatars). Aditif.
    (4, "ALTER TABLE users ADD COLUMN body_avatar TEXT;"),
    // Avatar 3D GLB/VRM unggahan (nama file di data/model-avatars). Aditif.
    (5, "ALTER TABLE users ADD COLUMN model_avatar TEXT;"),
    // Report kehadiran: satu baris per sesi terhubung di ruang (WebSocket
    // setelah login). `ended_at` kosong = masih berjalan; `last_seen_at`
    // diperbarui berkala supaya sesi yang ditinggal server mati bisa ditutup
    // jujur di tanda terakhirnya, bukan di waktu restart. Aditif.
    (
        6,
        r#"
    CREATE TABLE IF NOT EXISTS presence_sessions (
        id           INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id      INTEGER NOT NULL REFERENCES users(id),
        started_at   INTEGER NOT NULL,
        last_seen_at INTEGER NOT NULL,
        ended_at     INTEGER,
        end_reason   TEXT
    );
    CREATE INDEX IF NOT EXISTS presence_sessions_user_start
        ON presence_sessions(user_id, started_at);
    CREATE INDEX IF NOT EXISTS presence_sessions_start
        ON presence_sessions(started_at);
    "#,
    ),
    // SSO Google: `sub` Google yang tersambung ke akun ini (unik bila terisi).
    // Aditif: akun lama kosong, login password+OTP tidak berubah.
    (
        7,
        r#"
    ALTER TABLE users ADD COLUMN google_sub TEXT;
    CREATE UNIQUE INDEX IF NOT EXISTS users_google_sub
        ON users(google_sub) WHERE google_sub IS NOT NULL;
    "#,
    ),
];

/// Kolom `users` yang dibaca `map_user` (urutan penting).
const USER_COLS: &str = "id, username, display_name, password_hash, is_admin, avatar_json, photo, email, pending, body_avatar, model_avatar, google_sub";

pub fn now_secs() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

#[derive(Clone)]
pub struct Db {
    conn: Arc<Mutex<Connection>>,
}

#[derive(Debug, Clone)]
pub struct UserRow {
    pub id: i64,
    pub username: String,
    pub display_name: String,
    pub password_hash: String,
    pub is_admin: bool,
    pub avatar_json: Option<String>,
    pub photo: Option<String>,
    /// Avatar badan dari gambar (nama file di data/body-avatars), bila dipilih.
    pub body_avatar: Option<String>,
    /// Avatar 3D GLB/VRM (nama file di data/model-avatars), bila dipilih.
    pub model_avatar: Option<String>,
    /// Email terverifikasi (akun lama dari Tahap 1–3 bisa `None`).
    pub email: Option<String>,
    /// Akun baru yang belum memasukkan OTP: belum bisa masuk.
    pub pending: bool,
    /// `sub` Google yang tersambung (SSO), bila ada.
    pub google_sub: Option<String>,
}

/// Pengguna untuk daftar admin (tanpa hash/email).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AdminUserRow {
    pub id: i64,
    pub username: String,
    pub display_name: String,
    pub is_admin: bool,
    pub pending: bool,
}

#[derive(Debug, PartialEq, Eq)]
pub enum SetAdminError {
    NotFound,
    LastAdmin,
}

#[derive(Debug)]
pub enum CreateUserError {
    UsernameTaken,
    Db(rusqlite::Error),
}

/// Kode OTP terakhir (yang belum digantikan) untuk satu pengguna + tujuan.
#[derive(Debug, Clone)]
pub struct CodeRow {
    pub id: i64,
    pub email: String,
    pub code_hash: String,
    pub created_at: i64,
    pub expires_at: i64,
    pub attempts: i64,
    pub used_at: Option<i64>,
}

#[derive(Debug, PartialEq, Eq)]
pub enum EmailError {
    /// Email sudah dipakai akun aktif lain.
    Taken,
    Db(String),
}

fn current_version(conn: &Connection) -> rusqlite::Result<i64> {
    conn.execute_batch("CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at INTEGER NOT NULL);")?;
    conn.query_row(
        "SELECT COALESCE(MAX(version), 0) FROM schema_migrations",
        [],
        |r| r.get(0),
    )
}

impl Db {
    /// Buka (atau buat) `data_dir/gather.sqlite` dan jalankan migrasi tertunda.
    pub fn open(data_dir: &Path) -> Result<Db, String> {
        std::fs::create_dir_all(data_dir)
            .map_err(|e| format!("gagal membuat {}: {e}", data_dir.display()))?;
        let path = data_dir.join("gather.sqlite");
        let conn = Connection::open(&path).map_err(|e| format!("gagal membuka database: {e}"))?;
        conn.execute_batch(
            "PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;",
        )
        .map_err(|e| e.to_string())?;
        migrate(&conn, Some(&data_dir.join("backups")))
            .map_err(|e| format!("migrasi gagal: {e}"))?;
        Ok(Db {
            conn: Arc::new(Mutex::new(conn)),
        })
    }

    #[cfg(test)]
    fn open_file_for_tests(path: &Path) -> Db {
        Db {
            conn: Arc::new(Mutex::new(Connection::open(path).unwrap())),
        }
    }

    fn with<T>(&self, f: impl FnOnce(&Connection) -> rusqlite::Result<T>) -> rusqlite::Result<T> {
        let conn = self.conn.lock().unwrap_or_else(|p| p.into_inner());
        f(&conn)
    }

    /// Buat pengguna aktif. Pengguna pertama otomatis admin (dicek di transaksi
    /// yang sama). Dipakai tes; registrasi lewat web memakai `create_pending_user`.
    pub fn create_user(
        &self,
        username: &str,
        display_name: &str,
        password_hash: &str,
        avatar_json: &str,
    ) -> Result<UserRow, CreateUserError> {
        self.insert_user(username, display_name, password_hash, avatar_json, false)
    }

    /// Registrasi baru: akun `pending` (belum bisa masuk, bukan admin) sampai OTP
    /// email benar. Bila username dipegang akun pending lain, akun pending itu
    /// boleh dipakai ulang (lihat `reuse_pending_user`), bukan dihapus.
    pub fn create_pending_user(
        &self,
        username: &str,
        display_name: &str,
        password_hash: &str,
        avatar_json: &str,
    ) -> Result<UserRow, CreateUserError> {
        self.insert_user(username, display_name, password_hash, avatar_json, true)
    }

    fn insert_user(
        &self,
        username: &str,
        display_name: &str,
        password_hash: &str,
        avatar_json: &str,
        pending: bool,
    ) -> Result<UserRow, CreateUserError> {
        let mut conn = self.conn.lock().unwrap_or_else(|p| p.into_inner());
        let tx = conn.transaction().map_err(CreateUserError::Db)?;
        let taken: bool = tx
            .query_row(
                "SELECT 1 FROM users WHERE username = ?1",
                [username],
                |_| Ok(true),
            )
            .optional()
            .map_err(CreateUserError::Db)?
            .unwrap_or(false);
        if taken {
            return Err(CreateUserError::UsernameTaken);
        }
        let count: i64 = tx
            .query_row("SELECT COUNT(*) FROM users WHERE pending = 0", [], |r| {
                r.get(0)
            })
            .map_err(CreateUserError::Db)?;
        // Akun pending menjadi admin saat diaktifkan (bila saat itu belum ada akun aktif).
        let is_admin = count == 0 && !pending;
        tx.execute(
            "INSERT INTO users (username, display_name, password_hash, is_admin, avatar_json, created_at, pending) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            params![username, display_name, password_hash, is_admin as i64, avatar_json, now_secs(), pending as i64],
        )
        .map_err(CreateUserError::Db)?;
        let id = tx.last_insert_rowid();
        let detail = if pending {
            "menunggu verifikasi email"
        } else if is_admin {
            "admin pertama"
        } else {
            ""
        };
        tx.execute(
            "INSERT INTO audit_log (ts, user_id, action, detail) VALUES (?1, ?2, 'register', ?3)",
            params![now_secs(), id, detail],
        )
        .map_err(CreateUserError::Db)?;
        tx.commit().map_err(CreateUserError::Db)?;
        Ok(UserRow {
            id,
            username: username.to_string(),
            display_name: display_name.to_string(),
            password_hash: password_hash.to_string(),
            is_admin,
            avatar_json: Some(avatar_json.to_string()),
            photo: None,
            body_avatar: None,
            model_avatar: None,
            email: None,
            pending,
            google_sub: None,
        })
    }

    fn map_user(r: &rusqlite::Row) -> rusqlite::Result<UserRow> {
        Ok(UserRow {
            id: r.get(0)?,
            username: r.get(1)?,
            display_name: r.get(2)?,
            password_hash: r.get(3)?,
            is_admin: r.get::<_, i64>(4)? != 0,
            avatar_json: r.get(5)?,
            photo: r.get(6)?,
            email: r.get(7)?,
            pending: r.get::<_, i64>(8)? != 0,
            body_avatar: r.get(9)?,
            model_avatar: r.get(10)?,
            google_sub: r.get(11)?,
        })
    }

    pub fn user_by_username(&self, username: &str) -> rusqlite::Result<Option<UserRow>> {
        self.with(|c| {
            c.query_row(
                &format!("SELECT {USER_COLS} FROM users WHERE username = ?1"),
                [username],
                Self::map_user,
            )
            .optional()
        })
    }

    pub fn user_by_id(&self, id: i64) -> rusqlite::Result<Option<UserRow>> {
        self.with(|c| {
            c.query_row(
                &format!("SELECT {USER_COLS} FROM users WHERE id = ?1"),
                [id],
                Self::map_user,
            )
            .optional()
        })
    }

    /// Set / lepas foto wajah (nama file). Mengembalikan nama file lama (kalau ada).
    pub fn set_photo(&self, user_id: i64, photo: Option<&str>) -> rusqlite::Result<Option<String>> {
        self.with(|c| {
            let old: Option<String> = c
                .query_row("SELECT photo FROM users WHERE id = ?1", [user_id], |r| {
                    r.get(0)
                })
                .optional()?
                .flatten();
            c.execute(
                "UPDATE users SET photo = ?1 WHERE id = ?2",
                params![photo, user_id],
            )?;
            Ok(old)
        })
    }

    /// Set / lepas avatar badan. Mengembalikan nama file lama (kalau ada).
    pub fn set_body_avatar(
        &self,
        user_id: i64,
        body_avatar: Option<&str>,
    ) -> rusqlite::Result<Option<String>> {
        self.with(|c| {
            let old: Option<String> = c
                .query_row(
                    "SELECT body_avatar FROM users WHERE id = ?1",
                    [user_id],
                    |r| r.get(0),
                )
                .optional()?
                .flatten();
            c.execute(
                "UPDATE users SET body_avatar = ?1 WHERE id = ?2",
                params![body_avatar, user_id],
            )?;
            Ok(old)
        })
    }

    /// Set / lepas avatar 3D. Mengembalikan nama file lama (kalau ada).
    pub fn set_model_avatar(
        &self,
        user_id: i64,
        model_avatar: Option<&str>,
    ) -> rusqlite::Result<Option<String>> {
        self.with(|c| {
            let old: Option<String> = c
                .query_row(
                    "SELECT model_avatar FROM users WHERE id = ?1",
                    [user_id],
                    |r| r.get(0),
                )
                .optional()?
                .flatten();
            c.execute(
                "UPDATE users SET model_avatar = ?1 WHERE id = ?2",
                params![model_avatar, user_id],
            )?;
            Ok(old)
        })
    }

    pub fn set_avatar(&self, user_id: i64, avatar_json: &str) -> rusqlite::Result<()> {
        self.with(|c| {
            c.execute(
                "UPDATE users SET avatar_json = ?1 WHERE id = ?2",
                params![avatar_json, user_id],
            )
            .map(|_| ())
        })
    }

    pub fn create_session(
        &self,
        token_hash: &str,
        user_id: i64,
        ttl_secs: i64,
    ) -> rusqlite::Result<()> {
        let now = now_secs();
        self.with(|c| {
            c.execute(
                "INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?1, ?2, ?3, ?4)",
                params![token_hash, user_id, now, now + ttl_secs],
            )
            .map(|_| ())
        })
    }

    /// Pengguna untuk sesi yang masih berlaku (belum kedaluwarsa / dicabut).
    pub fn session_user(&self, token_hash: &str) -> rusqlite::Result<Option<UserRow>> {
        self.with(|c| {
            c.query_row(
                "SELECT u.id, u.username, u.display_name, u.password_hash, u.is_admin, u.avatar_json, u.photo, u.email, u.pending, u.body_avatar, u.model_avatar, u.google_sub
                 FROM sessions s JOIN users u ON u.id = s.user_id
                 WHERE s.token_hash = ?1 AND s.revoked_at IS NULL AND s.expires_at > ?2 AND u.pending = 0",
                params![token_hash, now_secs()],
                Self::map_user,
            )
            .optional()
        })
    }

    /// Logout: tandai satu sesi (berdasarkan hash token persis) sebagai dicabut.
    pub fn revoke_session(&self, token_hash: &str) -> rusqlite::Result<()> {
        self.with(|c| {
            c.execute(
                "UPDATE sessions SET revoked_at = ?1 WHERE token_hash = ?2 AND revoked_at IS NULL",
                params![now_secs(), token_hash],
            )
            .map(|_| ())
        })
    }

    /// Salinan database yang konsisten walau server sedang jalan (`VACUUM INTO`).
    /// File tujuan tidak boleh sudah ada.
    pub fn backup_to(&self, path: &Path) -> Result<(), String> {
        if path.exists() {
            return Err(format!("{} sudah ada", path.display()));
        }
        let p = path.to_string_lossy().to_string();
        self.with(|c| c.execute("VACUUM INTO ?1", [p]).map(|_| ()))
            .map_err(|e| e.to_string())
    }

    /// Cabut semua sesi aktif satu pengguna (setelah reset password). UPDATE, bukan DELETE.
    pub fn revoke_user_sessions(&self, user_id: i64) -> rusqlite::Result<usize> {
        self.with(|c| {
            c.execute(
                "UPDATE sessions SET revoked_at = ?1 WHERE user_id = ?2 AND revoked_at IS NULL",
                params![now_secs(), user_id],
            )
        })
    }

    /// Akun aktif dengan email ini (tanpa beda huruf besar/kecil).
    pub fn user_by_email(&self, email: &str) -> rusqlite::Result<Option<UserRow>> {
        self.with(|c| {
            c.query_row(
                &format!(
                    "SELECT {USER_COLS} FROM users WHERE email = ?1 COLLATE NOCASE AND pending = 0"
                ),
                [email],
                Self::map_user,
            )
            .optional()
        })
    }

    /// Akun dengan `sub` Google ini (aktif maupun pending).
    pub fn user_by_google_sub(&self, sub: &str) -> rusqlite::Result<Option<UserRow>> {
        self.with(|c| {
            c.query_row(
                &format!("SELECT {USER_COLS} FROM users WHERE google_sub = ?1"),
                [sub],
                Self::map_user,
            )
            .optional()
        })
    }

    /// Akun dengan email ini termasuk yang masih pending (untuk menyambung
    /// akun lama ke login Google; email Google sudah terverifikasi).
    pub fn user_by_email_including_pending(
        &self,
        email: &str,
    ) -> rusqlite::Result<Option<UserRow>> {
        self.with(|c| {
            c.query_row(
                &format!("SELECT {USER_COLS} FROM users WHERE email = ?1 COLLATE NOCASE"),
                [email],
                Self::map_user,
            )
            .optional()
        })
    }

    /// Sambungkan `sub` Google ke akun. `Ok(true)` bila baru tersambung /
    /// berubah, `Ok(false)` bila sudah sama. Gagal bila sub milik akun lain.
    pub fn link_google_sub(&self, user_id: i64, sub: &str) -> Result<bool, EmailError> {
        let dbe = |e: rusqlite::Error| EmailError::Db(e.to_string());
        let current = self.user_by_id(user_id).map_err(dbe)?;
        match current {
            Some(u) if u.google_sub.as_deref() == Some(sub) => return Ok(false),
            Some(_) => {}
            None => return Err(EmailError::Db("pengguna hilang".into())),
        }
        self.with(|c| {
            c.execute(
                "UPDATE users SET google_sub = ?1 WHERE id = ?2",
                params![sub, user_id],
            )
        })
        .map_err(|e| {
            if matches!(e, rusqlite::Error::SqliteFailure(ref f, _) if f.code == rusqlite::ErrorCode::ConstraintViolation) {
                EmailError::Taken
            } else {
                dbe(e)
            }
        })?;
        Ok(true)
    }

    /// Buat akun aktif dari pendaftaran Google (email sudah terverifikasi
    /// Google, kode undangan sudah diperiksa pemanggil). Admin bila belum ada
    /// akun aktif lain, sama seperti aktivasi OTP. Password hash dari token
    /// acak yang tidak diketahui siapa pun (bisa diganti lewat lupa password).
    pub fn create_google_user(
        &self,
        username: &str,
        display_name: &str,
        password_hash: &str,
        avatar_json: &str,
        email: &str,
        google_sub: &str,
    ) -> Result<UserRow, CreateUserError> {
        let mut conn = self.conn.lock().unwrap_or_else(|p| p.into_inner());
        let tx = conn.transaction().map_err(CreateUserError::Db)?;
        let taken: bool = tx
            .query_row(
                "SELECT 1 FROM users WHERE username = ?1",
                [username],
                |_| Ok(true),
            )
            .optional()
            .map_err(CreateUserError::Db)?
            .unwrap_or(false);
        if taken {
            return Err(CreateUserError::UsernameTaken);
        }
        let count: i64 = tx
            .query_row("SELECT COUNT(*) FROM users WHERE pending = 0", [], |r| {
                r.get(0)
            })
            .map_err(CreateUserError::Db)?;
        let is_admin = count == 0;
        let now = now_secs();
        tx.execute(
            "INSERT INTO users (username, display_name, password_hash, is_admin, avatar_json, created_at, pending, email, email_verified_at, google_sub) VALUES (?1, ?2, ?3, ?4, ?5, ?6, 0, ?7, ?8, ?9)",
            params![username, display_name, password_hash, is_admin as i64, avatar_json, now, email, now, google_sub],
        )
        .map_err(CreateUserError::Db)?;
        let id = tx.last_insert_rowid();
        tx.execute(
            "INSERT INTO audit_log (ts, user_id, action, detail) VALUES (?1, ?2, 'daftar_google', ?3)",
            params![now, id, if is_admin { "admin pertama" } else { "" }],
        )
        .map_err(CreateUserError::Db)?;
        tx.commit().map_err(CreateUserError::Db)?;
        Ok(UserRow {
            id,
            username: username.to_string(),
            display_name: display_name.to_string(),
            password_hash: password_hash.to_string(),
            is_admin,
            avatar_json: Some(avatar_json.to_string()),
            photo: None,
            body_avatar: None,
            model_avatar: None,
            email: Some(email.to_string()),
            pending: false,
            google_sub: Some(google_sub.to_string()),
        })
    }

    /// Apakah email dipakai akun lain (selain `except`).
    pub fn email_taken(&self, email: &str, except: Option<i64>) -> rusqlite::Result<bool> {
        self.with(|c| {
            c.query_row(
                "SELECT 1 FROM users WHERE email = ?1 COLLATE NOCASE AND id != ?2",
                params![email, except.unwrap_or(-1)],
                |_| Ok(true),
            )
            .optional()
            .map(|x| x.unwrap_or(false))
        })
    }

    /// Registrasi ulang di atas akun pending yang ditinggal: ganti nama/password.
    pub fn reuse_pending_user(
        &self,
        id: i64,
        display_name: &str,
        password_hash: &str,
    ) -> rusqlite::Result<bool> {
        self.with(|c| {
            c.execute(
                "UPDATE users SET display_name = ?1, password_hash = ?2, created_at = ?3 WHERE id = ?4 AND pending = 1",
                params![display_name, password_hash, now_secs(), id],
            )
            .map(|n| n == 1)
        })
    }

    /// Aktifkan akun pending setelah OTP benar: set email terverifikasi. Admin
    /// bila belum ada akun aktif lain (pengguna pertama). Transaksi tunggal.
    pub fn activate_user(&self, id: i64, email: &str) -> Result<UserRow, EmailError> {
        let dbe = |e: rusqlite::Error| EmailError::Db(e.to_string());
        {
            let mut conn = self.conn.lock().unwrap_or_else(|p| p.into_inner());
            let tx = conn.transaction().map_err(dbe)?;
            let taken = tx
                .query_row(
                    "SELECT 1 FROM users WHERE email = ?1 COLLATE NOCASE AND id != ?2",
                    params![email, id],
                    |_| Ok(true),
                )
                .optional()
                .map_err(dbe)?
                .unwrap_or(false);
            if taken {
                return Err(EmailError::Taken);
            }
            let active: i64 = tx
                .query_row("SELECT COUNT(*) FROM users WHERE pending = 0", [], |r| {
                    r.get(0)
                })
                .map_err(dbe)?;
            let now = now_secs();
            tx.execute(
                "UPDATE users SET pending = 0, email = ?1, email_verified_at = ?2, is_admin = CASE WHEN ?3 THEN 1 ELSE is_admin END WHERE id = ?4",
                params![email, now, active == 0, id],
            )
            .map_err(dbe)?;
            tx.execute(
                "INSERT INTO audit_log (ts, user_id, action, detail) VALUES (?1, ?2, 'email_verified', ?3)",
                params![now, id, if active == 0 { "akun aktif · admin pertama" } else { "akun aktif" }],
            )
            .map_err(dbe)?;
            tx.commit().map_err(dbe)?;
        }
        self.user_by_id(id)
            .map_err(dbe)?
            .ok_or_else(|| EmailError::Db("pengguna hilang".into()))
    }

    /// Akun aktif melengkapi / mengganti email (setelah OTP benar).
    pub fn set_user_email(&self, id: i64, email: &str) -> Result<(), EmailError> {
        let dbe = |e: rusqlite::Error| EmailError::Db(e.to_string());
        if self.email_taken(email, Some(id)).map_err(dbe)? {
            return Err(EmailError::Taken);
        }
        self.with(|c| {
            c.execute(
                "UPDATE users SET email = ?1, email_verified_at = ?2 WHERE id = ?3",
                params![email, now_secs(), id],
            )
        })
        .map_err(|e| {
            // Balapan dengan akun lain yang baru saja memakai email yang sama.
            if matches!(e, rusqlite::Error::SqliteFailure(ref f, _) if f.code == rusqlite::ErrorCode::ConstraintViolation) {
                EmailError::Taken
            } else {
                dbe(e)
            }
        })?;
        Ok(())
    }

    pub fn set_password(&self, id: i64, password_hash: &str) -> rusqlite::Result<()> {
        self.with(|c| {
            c.execute(
                "UPDATE users SET password_hash = ?1 WHERE id = ?2",
                params![password_hash, id],
            )
            .map(|_| ())
        })
    }

    /// Simpan kode OTP baru. Kode lama yang belum dipakai untuk tujuan yang
    /// sama ditandai `superseded_at` (tidak dihapus).
    pub fn new_email_code(
        &self,
        user_id: i64,
        purpose: &str,
        email: &str,
        code_hash: &str,
        ttl_secs: i64,
    ) -> rusqlite::Result<()> {
        let now = now_secs();
        self.with(|c| {
            c.execute(
                "UPDATE email_codes SET superseded_at = ?1 WHERE user_id = ?2 AND purpose = ?3 AND used_at IS NULL AND superseded_at IS NULL",
                params![now, user_id, purpose],
            )?;
            c.execute(
                "INSERT INTO email_codes (user_id, purpose, email, code_hash, created_at, expires_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                params![user_id, purpose, email, code_hash, now, now + ttl_secs],
            )
            .map(|_| ())
        })
    }

    /// Kode terbaru (belum digantikan) untuk pengguna + tujuan.
    pub fn latest_email_code(
        &self,
        user_id: i64,
        purpose: &str,
    ) -> rusqlite::Result<Option<CodeRow>> {
        self.with(|c| {
            c.query_row(
                "SELECT id, email, code_hash, created_at, expires_at, attempts, used_at FROM email_codes
                 WHERE user_id = ?1 AND purpose = ?2 AND superseded_at IS NULL ORDER BY id DESC LIMIT 1",
                params![user_id, purpose],
                |r| {
                    Ok(CodeRow {
                        id: r.get(0)?,
                        email: r.get(1)?,
                        code_hash: r.get(2)?,
                        created_at: r.get(3)?,
                        expires_at: r.get(4)?,
                        attempts: r.get(5)?,
                        used_at: r.get(6)?,
                    })
                },
            )
            .optional()
        })
    }

    pub fn email_code_attempt(&self, code_id: i64) -> rusqlite::Result<()> {
        self.with(|c| {
            c.execute(
                "UPDATE email_codes SET attempts = attempts + 1 WHERE id = ?1",
                [code_id],
            )
            .map(|_| ())
        })
    }

    /// Tandai kode terpakai. `false` bila sudah terpakai (sekali pakai).
    pub fn use_email_code(&self, code_id: i64) -> rusqlite::Result<bool> {
        self.with(|c| {
            c.execute(
                "UPDATE email_codes SET used_at = ?1 WHERE id = ?2 AND used_at IS NULL",
                params![now_secs(), code_id],
            )
            .map(|n| n == 1)
        })
    }

    /// Entri log audit terbaru (paling baru dulu).
    pub fn recent_audit(&self, limit: i64) -> rusqlite::Result<Vec<AuditRow>> {
        self.with(|c| {
            let mut st = c.prepare(
                "SELECT ts, user_id, action, detail FROM audit_log ORDER BY id DESC LIMIT ?1",
            )?;
            let rows = st.query_map([limit], |r| {
                Ok(AuditRow {
                    ts: r.get(0)?,
                    user_id: r.get(1)?,
                    action: r.get(2)?,
                    detail: r.get::<_, Option<String>>(3)?.unwrap_or_default(),
                })
            })?;
            rows.collect()
        })
    }

    /// Semua pengguna terdaftar untuk panel admin (admin dulu, lalu nama).
    pub fn list_users(&self) -> rusqlite::Result<Vec<AdminUserRow>> {
        self.with(|c| {
            let mut st = c.prepare(
                "SELECT id, username, display_name, is_admin, pending FROM users
                 ORDER BY is_admin DESC, display_name COLLATE NOCASE, id",
            )?;
            let rows = st.query_map([], |r| {
                Ok(AdminUserRow {
                    id: r.get(0)?,
                    username: r.get(1)?,
                    display_name: r.get(2)?,
                    is_admin: r.get::<_, i64>(3)? != 0,
                    pending: r.get::<_, i64>(4)? != 0,
                })
            })?;
            rows.collect()
        })
    }

    /// Beri/cabut admin dalam satu transaksi + log audit. Mencabut admin
    /// terakhir ditolak supaya selalu ada minimal satu admin.
    pub fn set_user_admin(
        &self,
        by_user: i64,
        target_id: i64,
        admin: bool,
    ) -> rusqlite::Result<Result<AdminUserRow, SetAdminError>> {
        let mut conn = self.conn.lock().unwrap_or_else(|p| p.into_inner());
        let tx = conn.transaction()?;
        let target = tx
            .query_row(
                "SELECT id, username, display_name, is_admin, pending FROM users WHERE id = ?1",
                [target_id],
                |r| {
                    Ok(AdminUserRow {
                        id: r.get(0)?,
                        username: r.get(1)?,
                        display_name: r.get(2)?,
                        is_admin: r.get::<_, i64>(3)? != 0,
                        pending: r.get::<_, i64>(4)? != 0,
                    })
                },
            )
            .optional()?;
        let Some(mut target) = target else {
            return Ok(Err(SetAdminError::NotFound));
        };
        if !admin && target.is_admin {
            let admins: i64 = tx.query_row(
                "SELECT COUNT(*) FROM users WHERE is_admin = 1 AND pending = 0",
                [],
                |r| r.get(0),
            )?;
            if admins <= 1 {
                return Ok(Err(SetAdminError::LastAdmin));
            }
        }
        if target.is_admin != admin {
            tx.execute(
                "UPDATE users SET is_admin = ?1 WHERE id = ?2",
                params![admin as i64, target_id],
            )?;
            tx.execute(
                "INSERT INTO audit_log (ts, user_id, action, detail) VALUES (?1, ?2, ?3, ?4)",
                params![
                    now_secs(),
                    by_user,
                    if admin { "grant_admin" } else { "revoke_admin" },
                    format!("{} ({})", target.display_name, target.username)
                ],
            )?;
            target.is_admin = admin;
        }
        tx.commit()?;
        Ok(Ok(target))
    }

    // ---------- sesi kehadiran (report harian) ----------

    /// Catat awal sesi kehadiran (koneksi WebSocket masuk ruang). Baris tidak
    /// pernah dihapus; selesai hanya mengisi `ended_at` + `end_reason`.
    pub fn start_presence_session(&self, user_id: i64) -> rusqlite::Result<i64> {
        self.start_presence_session_at(user_id, now_secs())
    }

    pub fn start_presence_session_at(
        &self,
        user_id: i64,
        started_at: i64,
    ) -> rusqlite::Result<i64> {
        self.with(|c| {
            c.execute(
                "INSERT INTO presence_sessions (user_id, started_at, last_seen_at) VALUES (?1, ?2, ?2)",
                params![user_id, started_at],
            )?;
            Ok(c.last_insert_rowid())
        })
    }

    /// Tanda masih terhubung (dipanggil berkala selama koneksi hidup).
    pub fn touch_presence_session(&self, id: i64) -> rusqlite::Result<()> {
        self.with(|c| {
            c.execute(
                "UPDATE presence_sessions SET last_seen_at = ?1 WHERE id = ?2 AND ended_at IS NULL",
                params![now_secs(), id],
            )
            .map(|_| ())
        })
    }

    /// Akhiri satu sesi. Idempoten: sesi yang sudah berakhir tidak ditimpa,
    /// jadi alasan pertama (mis. logout) menang atas disconnect sesudahnya.
    pub fn end_presence_session(&self, id: i64, reason: &str) -> rusqlite::Result<()> {
        self.end_presence_session_at(id, now_secs(), reason)
    }

    pub fn end_presence_session_at(
        &self,
        id: i64,
        ended_at: i64,
        reason: &str,
    ) -> rusqlite::Result<()> {
        self.with(|c| {
            c.execute(
                "UPDATE presence_sessions SET ended_at = MAX(?1, started_at), end_reason = ?2
                 WHERE id = ?3 AND ended_at IS NULL",
                params![ended_at, reason, id],
            )
            .map(|_| ())
        })
    }

    /// Akhiri semua sesi berjalan milik satu pengguna (logout).
    pub fn end_open_presence_sessions(
        &self,
        user_id: i64,
        reason: &str,
    ) -> rusqlite::Result<usize> {
        self.with(|c| {
            c.execute(
                "UPDATE presence_sessions
                 SET ended_at = MAX(?1, started_at), end_reason = ?2
                 WHERE user_id = ?3 AND ended_at IS NULL",
                params![now_secs(), reason, user_id],
            )
        })
    }

    /// Tutup sesi yang tertinggal terbuka oleh proses server sebelumnya
    /// (mati/restart tanpa disconnect bersih). Waktu selesai = tanda
    /// terakhir sesi itu terlihat, bukan waktu server hidup lagi, supaya
    /// durasi tidak menggelembung selama server mati.
    pub fn close_stale_presence_sessions(&self) -> rusqlite::Result<usize> {
        self.with(|c| {
            c.execute(
                "UPDATE presence_sessions
                 SET ended_at = MAX(last_seen_at, started_at), end_reason = 'server_restart'
                 WHERE ended_at IS NULL",
                [],
            )
        })
    }

    /// Sesi yang tumpang tindih rentang [from_ts, to_ts) untuk report.
    /// Sesi yang masih berjalan selalu ikut bila sudah mulai sebelum to_ts.
    pub fn presence_sessions_overlapping(
        &self,
        from_ts: i64,
        to_ts: i64,
    ) -> rusqlite::Result<Vec<crate::attendance::PresenceRow>> {
        self.with(|c| {
            let mut st = c.prepare(
                "SELECT ps.id, ps.user_id, u.username, u.display_name, u.email,
                        ps.started_at, ps.ended_at, ps.end_reason
                 FROM presence_sessions ps JOIN users u ON u.id = ps.user_id
                 WHERE ps.started_at < ?2 AND (ps.ended_at IS NULL OR ps.ended_at > ?1)
                 ORDER BY ps.started_at, ps.id",
            )?;
            let rows = st.query_map(params![from_ts, to_ts], |r| {
                Ok(crate::attendance::PresenceRow {
                    id: r.get(0)?,
                    user_id: r.get(1)?,
                    username: r.get(2)?,
                    display_name: r.get(3)?,
                    email: r.get(4)?,
                    started_at: r.get(5)?,
                    ended_at: r.get(6)?,
                    end_reason: r.get(7)?,
                })
            })?;
            rows.collect()
        })
    }

    pub fn audit(&self, user_id: Option<i64>, action: &str, detail: &str) -> rusqlite::Result<()> {
        self.audit_at(user_id, action, detail, now_secs())
    }

    /// Seperti `audit`, dengan waktu eksplisit (dipakai tes ekspor rentang).
    pub fn audit_at(
        &self,
        user_id: Option<i64>,
        action: &str,
        detail: &str,
        ts: i64,
    ) -> rusqlite::Result<()> {
        self.with(|c| {
            c.execute(
                "INSERT INTO audit_log (ts, user_id, action, detail) VALUES (?1, ?2, ?3, ?4)",
                params![ts, user_id, action, detail],
            )
            .map(|_| ())
        })
    }

    /// Baris log audit pada rentang [from_ts, to_ts), urut waktu menaik
    /// (paling lama dulu) untuk ekspor admin. Nama pengguna ikut dibaca
    /// lewat LEFT JOIN: peristiwa sistem (user_id kosong) dan pengguna
    /// yang sudah tidak ada tetap tampil. Pemanggil meminta
    /// `batas + 1` baris untuk mendeteksi pemotongan.
    pub fn audit_between(
        &self,
        from_ts: i64,
        to_ts: i64,
        limit: i64,
    ) -> rusqlite::Result<Vec<AuditExportRow>> {
        self.with(|c| {
            let mut st = c.prepare(
                "SELECT a.ts, a.user_id, u.username, u.display_name, a.action, a.detail
                 FROM audit_log a LEFT JOIN users u ON u.id = a.user_id
                 WHERE a.ts >= ?1 AND a.ts < ?2
                 ORDER BY a.ts ASC, a.id ASC LIMIT ?3",
            )?;
            let rows = st.query_map(params![from_ts, to_ts, limit], |r| {
                Ok(AuditExportRow {
                    ts: r.get(0)?,
                    user_id: r.get(1)?,
                    username: r.get(2)?,
                    display_name: r.get(3)?,
                    action: r.get(4)?,
                    detail: r.get::<_, Option<String>>(5)?.unwrap_or_default(),
                })
            })?;
            rows.collect()
        })
    }
}

/// Satu baris log audit untuk ekspor, sudah bergabung dengan nama pengguna.
#[derive(Debug, Clone)]
pub struct AuditExportRow {
    pub ts: i64,
    pub user_id: Option<i64>,
    pub username: Option<String>,
    pub display_name: Option<String>,
    pub action: String,
    pub detail: String,
}

#[derive(Debug, Clone, serde::Serialize)]
pub struct AuditRow {
    pub ts: i64,
    pub user_id: Option<i64>,
    pub action: String,
    pub detail: String,
}

#[derive(Debug, Clone, PartialEq)]
pub struct ClaimRow {
    pub desk_id: String,
    pub user_id: i64,
    pub display_name: String,
    pub closed: bool,
}

impl Db {
    /// Claim aktif (belum dilepas) beserta nama pemiliknya.
    pub fn active_claims(&self) -> rusqlite::Result<Vec<ClaimRow>> {
        self.with(|c| {
            let mut st = c.prepare(
                "SELECT dc.desk_id, dc.user_id, u.display_name, dc.closed FROM desk_claims dc
                 JOIN users u ON u.id = dc.user_id WHERE dc.released_at IS NULL ORDER BY dc.desk_id",
            )?;
            let rows = st.query_map([], |r| {
                Ok(ClaimRow { desk_id: r.get(0)?, user_id: r.get(1)?, display_name: r.get(2)?, closed: r.get::<_, i64>(3)? != 0 })
            })?;
            rows.collect()
        })
    }

    /// Claim meja untuk pengguna; claim lamanya (jika ada) dilepas di transaksi yang sama.
    pub fn claim_desk(&self, user_id: i64, desk_id: &str) -> rusqlite::Result<()> {
        let mut conn = self.conn.lock().unwrap_or_else(|p| p.into_inner());
        let tx = conn.transaction()?;
        let now = now_secs();
        tx.execute(
            "UPDATE desk_claims SET released_at = ?1, released_by = ?2, release_note = 'pindah meja'
             WHERE user_id = ?2 AND released_at IS NULL",
            params![now, user_id],
        )?;
        tx.execute(
            "INSERT INTO desk_claims (desk_id, user_id, closed, claimed_at) VALUES (?1, ?2, 0, ?3)",
            params![desk_id, user_id, now],
        )?;
        tx.execute(
            "INSERT INTO audit_log (ts, user_id, action, detail) VALUES (?1, ?2, 'claim_desk', ?3)",
            params![now, user_id, desk_id],
        )?;
        tx.commit()
    }

    /// Lepas claim aktif sebuah meja (baris ditandai, tidak dihapus).
    pub fn release_desk(&self, desk_id: &str, by_user: i64, note: &str) -> rusqlite::Result<bool> {
        let n = self.with(|c| {
            c.execute(
                "UPDATE desk_claims SET released_at = ?1, released_by = ?2, release_note = ?3
                 WHERE desk_id = ?4 AND released_at IS NULL",
                params![now_secs(), by_user, note, desk_id],
            )
        })?;
        if n > 0 {
            self.audit(
                Some(by_user),
                "release_desk",
                &format!("{desk_id} ({note})"),
            )?;
        }
        Ok(n > 0)
    }

    pub fn set_desk_closed(&self, desk_id: &str, closed: bool) -> rusqlite::Result<()> {
        self.with(|c| {
            c.execute(
                "UPDATE desk_claims SET closed = ?1 WHERE desk_id = ?2 AND released_at IS NULL",
                params![closed as i64, desk_id],
            )
            .map(|_| ())
        })
    }

    pub fn get_setting(&self, key: &str) -> rusqlite::Result<Option<String>> {
        self.with(|c| {
            c.query_row("SELECT value FROM settings WHERE key = ?1", [key], |r| {
                r.get(0)
            })
            .optional()
        })
    }

    /// Nama ruang saat ini (bawaan HuddleSpace bila belum pernah diubah admin).
    pub fn space_name(&self) -> rusqlite::Result<String> {
        Ok(self
            .get_setting(crate::brand::SPACE_NAME_SETTING)?
            .unwrap_or_else(|| crate::brand::PRODUCT_NAME.to_string()))
    }

    /// Simpan nama ruang baru dan catat di log audit (siapa, dari apa ke apa)
    /// dalam satu transaksi. Nama harus sudah divalidasi.
    pub fn set_space_name(&self, by_user: i64, name: &str) -> rusqlite::Result<String> {
        let old = self.space_name()?;
        self.with(|c| {
            let tx = c.unchecked_transaction()?;
            tx.execute(
                "INSERT INTO settings (key, value) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                params![crate::brand::SPACE_NAME_SETTING, name],
            )?;
            tx.execute(
                "INSERT INTO audit_log (ts, user_id, action, detail) VALUES (?1, ?2, 'set_space_name', ?3)",
                params![now_secs(), by_user, format!("dari \"{old}\" ke \"{name}\"")],
            )?;
            tx.commit()
        })?;
        Ok(old)
    }

    /// Daftar domain email yang boleh masuk (whitelist admin).
    /// Kosong = semua domain boleh.
    pub fn allowed_email_domains(&self) -> rusqlite::Result<Vec<String>> {
        Ok(self
            .get_setting("allowed_email_domains")?
            .map(|v| {
                v.split(',')
                    .map(|d| d.trim().to_lowercase())
                    .filter(|d| !d.is_empty())
                    .collect()
            })
            .unwrap_or_default())
    }

    /// Simpan whitelist domain email + log audit dalam satu transaksi.
    /// Daftar harus sudah divalidasi & dinormalisasi pemanggil.
    pub fn set_allowed_email_domains(
        &self,
        by_user: i64,
        domains: &[String],
    ) -> rusqlite::Result<()> {
        let old = self.allowed_email_domains()?;
        let value = domains.join(",");
        self.with(|c| {
            let tx = c.unchecked_transaction()?;
            tx.execute(
                "INSERT INTO settings (key, value) VALUES ('allowed_email_domains', ?1) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                params![value],
            )?;
            tx.execute(
                "INSERT INTO audit_log (ts, user_id, action, detail) VALUES (?1, ?2, 'set_email_domains', ?3)",
                params![
                    now_secs(),
                    by_user,
                    format!(
                        "dari [{}] ke [{}]",
                        if old.is_empty() { "semua domain".into() } else { old.join(", ") },
                        if domains.is_empty() { "semua domain".into() } else { domains.join(", ") }
                    )
                ],
            )?;
            tx.commit()
        })
    }

    pub fn set_setting(&self, key: &str, value: &str) -> rusqlite::Result<()> {
        self.with(|c| {
            c.execute("INSERT INTO settings (key, value) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET value = excluded.value", params![key, value])
                .map(|_| ())
        })
    }
}

/// Terapkan migrasi tertunda. Jika database sudah berisi skema (versi > 0) dan
/// ada migrasi baru, salin dulu ke `backup_dir` dengan `VACUUM INTO`.
pub fn migrate(conn: &Connection, backup_dir: Option<&Path>) -> rusqlite::Result<Option<PathBuf>> {
    migrate_with(conn, MIGRATIONS, backup_dir)
}

fn migrate_with(
    conn: &Connection,
    migrations: &[(i64, &str)],
    backup_dir: Option<&Path>,
) -> rusqlite::Result<Option<PathBuf>> {
    let version = current_version(conn)?;
    let pending: Vec<_> = migrations.iter().filter(|(v, _)| *v > version).collect();
    if pending.is_empty() {
        return Ok(None);
    }
    let mut backup = None;
    if version > 0
        && let Some(dir) = backup_dir
    {
        std::fs::create_dir_all(dir)
            .map_err(|e| rusqlite::Error::ToSqlConversionFailure(Box::new(e)))?;
        let file = dir.join(format!("gather-v{version}-{}.sqlite", now_secs()));
        conn.execute("VACUUM INTO ?1", [file.to_string_lossy().as_ref()])?;
        tracing::info!("backup database sebelum migrasi: {}", file.display());
        backup = Some(file);
    }
    for (v, sql) in pending {
        conn.execute_batch(&format!("BEGIN; {sql} INSERT INTO schema_migrations (version, applied_at) VALUES ({v}, {}); COMMIT;", now_secs()))?;
        tracing::info!("migrasi {v} diterapkan");
    }
    Ok(backup)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn migrations_apply_once_and_are_idempotent() {
        let dir = tempfile::tempdir().unwrap();
        let db = Db::open(dir.path()).unwrap();
        drop(db);
        // Buka ulang: tidak ada migrasi tertunda, data tidak tersentuh.
        let db = Db::open(dir.path()).unwrap();
        let u = db.create_user("mada", "Mada", "hash", "{}").unwrap();
        drop(db);
        let db = Db::open(dir.path()).unwrap();
        assert_eq!(db.user_by_id(u.id).unwrap().unwrap().username, "mada");
    }

    #[test]
    fn presence_sessions_lifecycle_and_stale_close() {
        let dir = tempfile::tempdir().unwrap();
        let db = Db::open(dir.path()).unwrap();
        let u = db.create_user("mada", "Mada", "hash", "{}").unwrap();

        // Sesi selesai normal; alasan pertama tidak ditimpa panggilan kedua.
        let s1 = db.start_presence_session_at(u.id, 1_000).unwrap();
        db.end_presence_session_at(s1, 4_600, "logout").unwrap();
        db.end_presence_session_at(s1, 9_999, "disconnect").unwrap();
        // Sesi masih berjalan.
        let s2 = db.start_presence_session_at(u.id, 5_000).unwrap();

        let rows = db.presence_sessions_overlapping(0, 10_000).unwrap();
        assert_eq!(rows.len(), 2);
        assert_eq!(rows[0].ended_at, Some(4_600));
        assert_eq!(rows[0].end_reason.as_deref(), Some("logout"));
        assert_eq!(rows[1].ended_at, None, "masih berjalan");

        // Rentang yang tidak tumpang tindih sesi selesai tidak mengambilnya,
        // tetapi sesi berjalan yang sudah mulai tetap ikut.
        let rows = db.presence_sessions_overlapping(4_700, 5_500).unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].id, s2);

        // Server mati: sesi terbuka ditutup di tanda terakhirnya.
        assert_eq!(db.close_stale_presence_sessions().unwrap(), 1);
        let rows = db.presence_sessions_overlapping(0, 10_000).unwrap();
        assert_eq!(rows[1].ended_at, Some(5_000), "last_seen_at awal = mulai");
        assert_eq!(rows[1].end_reason.as_deref(), Some("server_restart"));
        assert_eq!(db.close_stale_presence_sessions().unwrap(), 0);

        // Logout menutup semua sesi berjalan pengguna itu saja.
        let v = db.create_user("moona", "Moona", "hash", "{}").unwrap();
        db.start_presence_session(u.id).unwrap();
        let sv = db.start_presence_session(v.id).unwrap();
        assert_eq!(db.end_open_presence_sessions(u.id, "logout").unwrap(), 1);
        let rows = db.presence_sessions_overlapping(0, i64::MAX).unwrap();
        let open: Vec<_> = rows.iter().filter(|r| r.ended_at.is_none()).collect();
        assert_eq!(open.len(), 1);
        assert_eq!(open[0].id, sv);
    }

    #[test]
    fn backup_taken_before_schema_change_and_old_data_kept() {
        let dir = tempfile::tempdir().unwrap();
        let conn = Connection::open(dir.path().join("y.sqlite")).unwrap();
        let backups = dir.path().join("backups");
        let v1: &[(i64, &str)] = &[(1, "CREATE TABLE t (x INTEGER);")];
        // Database baru: tidak perlu backup.
        assert!(migrate_with(&conn, v1, Some(&backups)).unwrap().is_none());
        conn.execute("INSERT INTO t VALUES (7)", []).unwrap();
        // Tidak ada migrasi baru: tidak ada apa-apa.
        assert!(migrate_with(&conn, v1, Some(&backups)).unwrap().is_none());
        // Migrasi aditif baru pada DB berisi data: backup dibuat lebih dulu.
        let v2: &[(i64, &str)] = &[
            (1, "CREATE TABLE t (x INTEGER);"),
            (2, "ALTER TABLE t ADD COLUMN y TEXT;"),
        ];
        let file = migrate_with(&conn, v2, Some(&backups))
            .unwrap()
            .expect("backup harus dibuat");
        assert!(file.exists());
        let old = Connection::open(&file).unwrap();
        let x: i64 = old.query_row("SELECT x FROM t", [], |r| r.get(0)).unwrap();
        assert_eq!(x, 7, "backup berisi data lama");
        let x: i64 = conn.query_row("SELECT x FROM t", [], |r| r.get(0)).unwrap();
        assert_eq!(x, 7, "data lama tetap ada setelah migrasi");
        assert_eq!(current_version(&conn).unwrap(), 2);
    }

    #[test]
    fn desk_claims_one_per_user_and_desk_and_persist() {
        let dir = tempfile::tempdir().unwrap();
        let db = Db::open(dir.path()).unwrap();
        let a = db.create_user("a", "Ana", "h", "{}").unwrap();
        let b = db.create_user("b", "Budi", "h", "{}").unwrap();
        db.claim_desk(a.id, "desk-r1-c1").unwrap();
        // Meja yang sudah dimiliki tidak bisa di-claim orang lain (indeks unik).
        assert!(db.claim_desk(b.id, "desk-r1-c1").is_err());
        // Claim meja lain otomatis melepas meja lama.
        db.claim_desk(a.id, "desk-r1-c2").unwrap();
        db.set_desk_closed("desk-r1-c2", true).unwrap();
        drop(db);
        let db = Db::open(dir.path()).unwrap();
        let claims = db.active_claims().unwrap();
        assert_eq!(
            claims,
            vec![ClaimRow {
                desk_id: "desk-r1-c2".into(),
                user_id: a.id,
                display_name: "Ana".into(),
                closed: true
            }]
        );
        assert!(db.release_desk("desk-r1-c2", b.id, "admin").unwrap());
        assert!(db.active_claims().unwrap().is_empty());
        // Riwayat tetap tersimpan (tidak dihapus).
        let rows: i64 = db
            .with(|c| c.query_row("SELECT COUNT(*) FROM desk_claims", [], |r| r.get(0)))
            .unwrap();
        assert_eq!(rows, 2);
    }

    #[test]
    fn settings_roundtrip() {
        let dir = tempfile::tempdir().unwrap();
        let db = Db::open(dir.path()).unwrap();
        assert_eq!(db.get_setting("desk_grid").unwrap(), None);
        db.set_setting("desk_grid", "3x4").unwrap();
        db.set_setting("desk_grid", "4x5").unwrap();
        assert_eq!(db.get_setting("desk_grid").unwrap().as_deref(), Some("4x5"));
    }

    #[test]
    fn upgrade_from_stage1_db_backs_up_and_keeps_users() {
        let dir = tempfile::tempdir().unwrap();
        // Simulasikan DB Tahap 1: hanya migrasi 1, berisi satu pengguna.
        {
            let conn = Connection::open(dir.path().join("gather.sqlite")).unwrap();
            migrate_with(&conn, &MIGRATIONS[..1], None).unwrap();
            conn.execute(
                "INSERT INTO users (username, display_name, password_hash, is_admin, created_at) VALUES ('lama', 'Lama', 'h', 1, 0)",
                [],
            )
            .unwrap();
        }
        let db = Db::open(dir.path()).unwrap();
        let u = db
            .user_by_username("lama")
            .unwrap()
            .expect("pengguna lama tetap ada");
        assert!(u.is_admin && u.photo.is_none());
        let backups: Vec<_> = std::fs::read_dir(dir.path().join("backups"))
            .unwrap()
            .collect();
        assert_eq!(backups.len(), 1, "backup dibuat sebelum migrasi 2");
        assert_eq!(db.set_photo(u.id, Some("1-ab.jpg")).unwrap(), None);
        assert_eq!(
            db.set_photo(u.id, None).unwrap().as_deref(),
            Some("1-ab.jpg")
        );
    }

    #[test]
    fn first_user_is_admin_only() {
        let dir = tempfile::tempdir().unwrap();
        let db = Db::open(dir.path()).unwrap();
        let a = db.create_user("pertama", "Pertama", "h", "{}").unwrap();
        let b = db.create_user("kedua", "Kedua", "h", "{}").unwrap();
        assert!(a.is_admin);
        assert!(!b.is_admin);
    }

    #[test]
    fn username_unique_case_insensitive() {
        let dir = tempfile::tempdir().unwrap();
        let db = Db::open(dir.path()).unwrap();
        db.create_user("Moona", "Moona", "h", "{}").unwrap();
        assert!(matches!(
            db.create_user("moona", "x", "h", "{}"),
            Err(CreateUserError::UsernameTaken)
        ));
    }

    #[test]
    fn revoked_and_expired_sessions_are_rejected_without_deleting_rows() {
        let dir = tempfile::tempdir().unwrap();
        let db = Db::open(dir.path()).unwrap();
        let u = db.create_user("a", "A", "h", "{}").unwrap();
        db.create_session("t1", u.id, 3600).unwrap();
        db.create_session("t2", u.id, -1).unwrap();
        assert!(db.session_user("t1").unwrap().is_some());
        assert!(db.session_user("t2").unwrap().is_none(), "kedaluwarsa");
        db.revoke_session("t1").unwrap();
        assert!(db.session_user("t1").unwrap().is_none(), "dicabut");
        let rows: i64 = db
            .with(|c| c.query_row("SELECT COUNT(*) FROM sessions", [], |r| r.get(0)))
            .unwrap();
        assert_eq!(rows, 2, "baris sesi tidak dihapus");
    }

    #[test]
    fn upgrade_from_stage2_db_keeps_accounts_active_without_email() {
        let dir = tempfile::tempdir().unwrap();
        {
            let conn = Connection::open(dir.path().join("gather.sqlite")).unwrap();
            migrate_with(&conn, &MIGRATIONS[..2], None).unwrap();
            conn.execute(
                "INSERT INTO users (username, display_name, password_hash, is_admin, created_at, photo) VALUES ('lama', 'Lama', 'h', 1, 0, '1-ab.jpg')",
                [],
            )
            .unwrap();
        }
        let db = Db::open(dir.path()).unwrap();
        let u = db.user_by_username("lama").unwrap().unwrap();
        assert!(!u.pending && u.email.is_none() && u.is_admin);
        assert_eq!(u.photo.as_deref(), Some("1-ab.jpg"));
        let n = std::fs::read_dir(dir.path().join("backups"))
            .unwrap()
            .count();
        assert_eq!(n, 1, "backup dibuat sebelum migrasi 3");
        db.set_user_email(u.id, "lama@contoh.test").unwrap();
        assert_eq!(
            db.user_by_email("LAMA@contoh.test").unwrap().unwrap().id,
            u.id
        );
    }

    #[test]
    fn pending_user_becomes_admin_only_if_first_active_and_email_unique() {
        let dir = tempfile::tempdir().unwrap();
        let db = Db::open(dir.path()).unwrap();
        let a = db.create_pending_user("a", "A", "h", "{}").unwrap();
        let b = db.create_pending_user("b", "B", "h", "{}").unwrap();
        assert!(a.pending && !a.is_admin);
        // Akun pending tidak bisa dipakai lewat sesi.
        db.create_session("ta", a.id, 3600).unwrap();
        assert!(db.session_user("ta").unwrap().is_none());
        assert!(db.user_by_email("a@x.test").unwrap().is_none());
        let b = db.activate_user(b.id, "b@x.test").unwrap();
        assert!(b.is_admin && !b.pending, "aktif pertama = admin");
        assert!(matches!(
            db.activate_user(a.id, "B@x.test"),
            Err(EmailError::Taken)
        ));
        let a = db.activate_user(a.id, "a@x.test").unwrap();
        assert!(!a.is_admin);
        assert!(db.session_user("ta").unwrap().is_some());
        assert_eq!(db.set_user_email(a.id, "b@x.test"), Err(EmailError::Taken));
    }

    #[test]
    fn email_codes_superseded_and_single_use_without_delete() {
        let dir = tempfile::tempdir().unwrap();
        let db = Db::open(dir.path()).unwrap();
        let u = db.create_user("a", "A", "h", "{}").unwrap();
        db.new_email_code(u.id, "reset", "a@x.test", "h1", 600)
            .unwrap();
        db.new_email_code(u.id, "reset", "a@x.test", "h2", 600)
            .unwrap();
        let c = db.latest_email_code(u.id, "reset").unwrap().unwrap();
        assert_eq!(c.code_hash, "h2");
        db.email_code_attempt(c.id).unwrap();
        assert!(db.use_email_code(c.id).unwrap());
        assert!(!db.use_email_code(c.id).unwrap(), "sekali pakai");
        let c = db.latest_email_code(u.id, "reset").unwrap().unwrap();
        assert_eq!((c.attempts, c.used_at.is_some()), (1, true));
        let rows: i64 = db
            .with(|c| c.query_row("SELECT COUNT(*) FROM email_codes", [], |r| r.get(0)))
            .unwrap();
        assert_eq!(rows, 2, "kode lama tidak dihapus");
        db.create_session("t1", u.id, 3600).unwrap();
        db.create_session("t2", u.id, 3600).unwrap();
        assert_eq!(db.revoke_user_sessions(u.id).unwrap(), 2);
        assert!(db.session_user("t1").unwrap().is_none());
    }

    #[test]
    fn grant_and_revoke_admin_with_last_admin_guard() {
        let dir = tempfile::tempdir().unwrap();
        let db = Db::open(dir.path()).unwrap();
        let a = db.create_user("a", "A", "h", "{}").unwrap();
        let b = db.create_user("b", "B", "h", "{}").unwrap();
        assert!(a.is_admin && !b.is_admin);
        // Admin terakhir tidak bisa dicabut (termasuk oleh dirinya).
        assert_eq!(
            db.set_user_admin(a.id, a.id, false).unwrap(),
            Err(SetAdminError::LastAdmin)
        );
        assert_eq!(
            db.set_user_admin(a.id, 9999, true).unwrap(),
            Err(SetAdminError::NotFound)
        );
        let b2 = db.set_user_admin(a.id, b.id, true).unwrap().unwrap();
        assert!(b2.is_admin);
        assert!(db.user_by_id(b.id).unwrap().unwrap().is_admin);
        let users = db.list_users().unwrap();
        assert_eq!(users.len(), 2);
        assert!(users.iter().all(|u| u.is_admin));
        // Sekarang a boleh dicabut oleh b, lalu b jadi admin terakhir.
        assert!(
            !db.set_user_admin(b.id, a.id, false)
                .unwrap()
                .unwrap()
                .is_admin
        );
        assert_eq!(
            db.set_user_admin(b.id, b.id, false).unwrap(),
            Err(SetAdminError::LastAdmin)
        );
        let audit = db.recent_audit(10).unwrap();
        assert!(audit.iter().any(|r| r.action == "grant_admin"));
        assert!(audit.iter().any(|r| r.action == "revoke_admin"));
    }

    #[test]
    fn online_backup_copies_data() {
        let dir = tempfile::tempdir().unwrap();
        let db = Db::open(dir.path()).unwrap();
        db.create_user("a", "A", "h", "{}").unwrap();
        let out = dir.path().join("salinan.sqlite");
        db.backup_to(&out).unwrap();
        assert!(db.backup_to(&out).is_err(), "tidak menimpa file yang ada");
        let copy = Db::open_file_for_tests(&out);
        assert!(copy.user_by_username("a").unwrap().is_some());
    }

    #[test]
    fn audit_between_range_order_limit_and_system_rows() {
        let dir = tempfile::tempdir().unwrap();
        let db = Db::open(dir.path()).unwrap();
        let u = db.create_user("sari", "Sari", "h", "{}").unwrap();
        db.audit_at(Some(u.id), "mic_on", "area terbuka", 1_000)
            .unwrap();
        db.audit_at(Some(u.id), "mic_off", "area terbuka", 2_000)
            .unwrap();
        db.audit_at(None, "room_auto_unlock", "meeting-besar", 3_000)
            .unwrap();
        db.audit_at(Some(u.id), "mic_on", "di luar rentang", 9_000)
            .unwrap();
        let rows = db.audit_between(1_000, 9_000, 10).unwrap();
        assert_eq!(rows.len(), 3, "batas atas eksklusif");
        assert_eq!(rows[0].action, "mic_on");
        assert_eq!(rows[0].username.as_deref(), Some("sari"));
        assert_eq!(rows[0].display_name.as_deref(), Some("Sari"));
        assert_eq!(rows[1].action, "mic_off");
        assert_eq!(rows[2].action, "room_auto_unlock");
        assert!(rows[2].username.is_none() && rows[2].display_name.is_none());
        // Batas baris dihormati (pemanggil minta batas+1 untuk deteksi potong).
        assert_eq!(db.audit_between(0, 99_999, 2).unwrap().len(), 2);
    }
}
