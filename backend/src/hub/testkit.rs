//! Perkakas tes bersama untuk modul hub.

use super::*;

pub(crate) struct T {
    pub(crate) h: Hub,
    pub(crate) t: Instant,
    pub(crate) _dir: tempfile::TempDir,
    pub(crate) db: Db,
}

/// Hub dengan DB sementara dan `n` pengguna (id 1..=n; id 1 admin).
pub(crate) fn setup(n: i64) -> T {
    let dir = tempfile::tempdir().unwrap();
    let db = Db::open(dir.path()).unwrap();
    for i in 1..=n {
        let u = db
            .create_user(&format!("p{i}"), &format!("P{i}"), "h", "{}")
            .unwrap();
        assert_eq!(u.id, i);
    }
    let mut h = Hub::new(WorldDef::embedded(), db.clone()).unwrap();
    let t = Instant::now();
    for i in 1..=n {
        h.join(
            JoinInfo {
                id: i,
                name: format!("P{i}"),
                avatar: Avatar::default(),
                is_admin: i == 1,
                photo: None,
                body_avatar: None,
                model_avatar: None,
            },
            t,
        );
    }
    T {
        h,
        t,
        _dir: dir,
        db,
    }
}

impl T {
    pub(crate) fn send(&mut self, id: PlayerId, msg: ClientMsg) -> Outbox {
        self.t += Duration::from_millis(400);
        self.h.handle(id, msg, self.t)
    }

    /// Jalan sah dengan langkah kecil lewat titik-titik jalur. Panik bila ditolak.
    pub(crate) fn walk(&mut self, id: PlayerId, path: &[(f64, f64)]) -> Outbox {
        let (all, ok) = self.try_walk(id, path);
        assert!(ok, "langkah ditolak, posisi {:?}", self.h.position(id));
        all
    }

    /// Seperti `walk`, tapi berhenti saat ditolak; mengembalikan (outbox, berhasil).
    pub(crate) fn try_walk(&mut self, id: PlayerId, path: &[(f64, f64)]) -> (Outbox, bool) {
        let mut all = Vec::new();
        for &(tx, tz) in path {
            loop {
                let (x, z) = self.h.position(id).unwrap();
                let (dx, dz) = (tx - x, tz - z);
                let d = (dx * dx + dz * dz).sqrt();
                if d < 1e-9 {
                    break;
                }
                let step = d.min(0.4);
                self.t += Duration::from_millis(100);
                let out = self.h.handle(
                    id,
                    ClientMsg::Move {
                        x: x + dx / d * step,
                        z: z + dz / d * step,
                        ry: 0.0,
                        moving: true,
                        running: false,
                    },
                    self.t,
                );
                let rejected = out
                    .iter()
                    .any(|(to, m)| *to == id && matches!(m, ServerMsg::Correct { .. }));
                all.extend(out);
                if rejected {
                    return (all, false);
                }
            }
        }
        (all, true)
    }
}

pub(crate) fn chat_recipients(out: &Outbox) -> BTreeSet<PlayerId> {
    out.iter()
        .filter(|(_, m)| matches!(m, ServerMsg::Chat { .. }))
        .map(|(to, _)| *to)
        .collect()
}

pub(crate) fn has_error(out: &Outbox, id: PlayerId) -> bool {
    out.iter()
        .any(|(to, m)| *to == id && matches!(m, ServerMsg::Error { .. }))
}

// Jalur umum. Spawn di area timur (54,20); lorong utara z≈11.8; lorong antar
// baris meja z≈18.2 (baris A: z 13.5..17.5, baris B: 19..23).
pub(crate) const TO_AISLE: &[(f64, f64)] = &[(48.0, 18.25)];
/// Masuk Meja A1 (x 13..18) dari lorong.
pub(crate) const TO_DESK_A1: &[(f64, f64)] = &[(48.0, 18.25), (13.6, 18.25), (13.6, 17.0)];
pub(crate) const TO_DESK_A1_B: &[(f64, f64)] = &[(48.0, 18.4), (17.5, 18.4), (17.5, 17.0)];
/// Masuk Ruang Meeting Besar lewat pintu (x 6..8, z 10).
pub(crate) const TO_MEETING: &[(f64, f64)] =
    &[(48.0, 18.25), (47.5, 11.8), (7.0, 11.8), (7.0, 8.5)];
