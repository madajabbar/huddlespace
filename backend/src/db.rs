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
];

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
}

#[derive(Debug)]
pub enum CreateUserError {
    UsernameTaken,
    Db(rusqlite::Error),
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

    fn with<T>(&self, f: impl FnOnce(&Connection) -> rusqlite::Result<T>) -> rusqlite::Result<T> {
        let conn = self.conn.lock().unwrap_or_else(|p| p.into_inner());
        f(&conn)
    }

    /// Buat pengguna. Pengguna pertama otomatis admin (dicek di transaksi yang sama).
    pub fn create_user(
        &self,
        username: &str,
        display_name: &str,
        password_hash: &str,
        avatar_json: &str,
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
            .query_row("SELECT COUNT(*) FROM users", [], |r| r.get(0))
            .map_err(CreateUserError::Db)?;
        let is_admin = count == 0;
        tx.execute(
            "INSERT INTO users (username, display_name, password_hash, is_admin, avatar_json, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            params![username, display_name, password_hash, is_admin as i64, avatar_json, now_secs()],
        )
        .map_err(CreateUserError::Db)?;
        let id = tx.last_insert_rowid();
        tx.execute(
            "INSERT INTO audit_log (ts, user_id, action, detail) VALUES (?1, ?2, 'register', ?3)",
            params![now_secs(), id, if is_admin { "admin pertama" } else { "" }],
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
        })
    }

    pub fn user_by_username(&self, username: &str) -> rusqlite::Result<Option<UserRow>> {
        self.with(|c| {
            c.query_row(
                "SELECT id, username, display_name, password_hash, is_admin, avatar_json, photo FROM users WHERE username = ?1",
                [username],
                Self::map_user,
            )
            .optional()
        })
    }

    pub fn user_by_id(&self, id: i64) -> rusqlite::Result<Option<UserRow>> {
        self.with(|c| {
            c.query_row(
                "SELECT id, username, display_name, password_hash, is_admin, avatar_json, photo FROM users WHERE id = ?1",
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
                "SELECT u.id, u.username, u.display_name, u.password_hash, u.is_admin, u.avatar_json, u.photo
                 FROM sessions s JOIN users u ON u.id = s.user_id
                 WHERE s.token_hash = ?1 AND s.revoked_at IS NULL AND s.expires_at > ?2",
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

    pub fn audit(&self, user_id: Option<i64>, action: &str, detail: &str) -> rusqlite::Result<()> {
        self.with(|c| {
            c.execute(
                "INSERT INTO audit_log (ts, user_id, action, detail) VALUES (?1, ?2, ?3, ?4)",
                params![now_secs(), user_id, action, detail],
            )
            .map(|_| ())
        })
    }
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
}
