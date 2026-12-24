//! Loncat & double jump (Tahap 3).
//!
//! - Spasi = loncat sekali (`Jump { n: 1 }`), terlihat semua orang.
//! - Spasi lagi di udara = double jump (`n: 2`), lebih tinggi. Selama double
//!   jump, furnitur yang bisa dilompati (meja — `movement.jumpOver`) dan zona
//!   meja tertutup tidak menghalangi, jadi pemain bisa melewati meja orang lain.
//!   Dinding, kaca, dan pintu ruangan terkunci tetap padat.
//! - Saat mendarat, posisi yang berada di dalam meja atau di dalam personal
//!   space meja tertutup milik orang lain ditolak: pemain didorong ke titik
//!   bebas terdekat (tanpa menembus dinding), supaya privasi meja tidak bocor.
//! - Server yang mencatat waktu loncat. Double jump hanya sah sekali, sesaat
//!   setelah loncat pertama; loncat baru hanya setelah mendarat. Jadi klien
//!   tidak bisa "terbang" melewati meja berkali-kali.

use super::*;

/// Lama loncat pertama dan double jump (detik), sama dengan animasi klien.
pub const JUMP1_SECS: f64 = 0.6;
pub const JUMP2_SECS: f64 = 0.8;
/// Double jump sah bila ditekan dalam rentang ini setelah loncat pertama.
const DOUBLE_MIN: f64 = 0.04;
const DOUBLE_MAX: f64 = 0.58;
/// Kelonggaran latensi sebelum server menganggap pemain sudah mendarat.
const LAND_SLACK: f64 = 0.2;

#[derive(Debug, Clone)]
pub(super) struct JumpState {
    pub t0: Instant,
    pub double_at: Option<Instant>,
}

impl JumpState {
    fn lands_at(&self) -> Instant {
        let a = self.t0 + Duration::from_secs_f64(JUMP1_SECS + LAND_SLACK);
        match self.double_at {
            Some(d) => a.max(d + Duration::from_secs_f64(JUMP2_SECS + LAND_SLACK)),
            None => a,
        }
    }
}

impl Hub {
    pub(super) fn handle_jump(&mut self, id: PlayerId, n: u8, now: Instant) -> Outbox {
        // Loncatan lama sudah selesai → daratkan dulu.
        let mut out = self.land_if_due(id, now);
        let p = self.players.get_mut(&id).unwrap();
        if p.seat.is_some() || p.vehicle.is_some() || p.ko_until.is_some() {
            return out;
        }
        match (n, &mut p.jump) {
            (1, None) => {
                p.jump = Some(JumpState {
                    t0: now,
                    double_at: None,
                });
            }
            (2, Some(j)) if j.double_at.is_none() => {
                let since = now.saturating_duration_since(j.t0).as_secs_f64();
                if !(DOUBLE_MIN..=DOUBLE_MAX).contains(&since) {
                    return out;
                }
                j.double_at = Some(now);
            }
            // Loncat saat masih di udara / double kedua kali: abaikan.
            _ => return out,
        }
        let was_dancing = p.dancing;
        p.dancing = false;
        if was_dancing {
            out.extend(self.broadcast(ServerMsg::Dance { id, on: false }, None));
        }
        out.extend(self.broadcast(ServerMsg::Jump { id, n }, Some(id)));
        out
    }

    /// Penghalang saat double jump: hanya pintu ruangan terkunci (meja tertutup
    /// boleh dilompati; mendarat di dalamnya ditolak saat mendarat).
    pub(super) fn air_solids(&self, _id: PlayerId, at: (f64, f64)) -> Vec<Rect> {
        self.locked_doors_for(at)
    }

    /// Apakah titik ini tidak boleh jadi tempat mendarat bagi pemain ini.
    fn bad_landing(&self, id: PlayerId, x: f64, z: f64) -> bool {
        self.world.is_blocked(x, z, &[]) || self.in_foreign_closed_desk(id, x, z)
    }

    fn in_foreign_closed_desk(&self, id: PlayerId, x: f64, z: f64) -> bool {
        self.claims.iter().any(|(desk, c)| {
            c.closed
                && c.owner != id
                && self
                    .world
                    .zone(desk)
                    .is_some_and(|zn| zn.rect.contains(x, z))
        })
    }

    /// Titik bebas terdekat untuk mendarat: tidak di dalam benda padat / meja
    /// tertutup orang lain, dan bisa dicapai lurus tanpa menembus dinding.
    pub(super) fn nearest_landing(&self, id: PlayerId, x: f64, z: f64) -> Option<(f64, f64)> {
        let doors = self.locked_doors_for((x, z));
        let mut r: f64 = 0.15;
        while r <= 6.0 {
            let n = ((r * 12.0).ceil() as usize).max(12);
            for i in 0..n {
                let a = i as f64 / n as f64 * std::f64::consts::TAU;
                let (cx, cz) = (x + r * a.cos(), z + r * a.sin());
                if !self.bad_landing(id, cx, cz)
                    && self.clear_for_avatar(cx, cz, &[])
                    && !self.world.segment_blocked_hard(x, z, cx, cz, &doors)
                {
                    return Some((cx, cz));
                }
            }
            r += 0.15;
        }
        None
    }

    /// Daratkan pemain bila loncatannya sudah selesai. Bila ia mendarat di
    /// tempat terlarang, pindahkan ke titik bebas terdekat dan kabari semua.
    pub(super) fn land_if_due(&mut self, id: PlayerId, now: Instant) -> Outbox {
        let Some(p) = self.players.get(&id) else {
            return vec![];
        };
        let Some(j) = &p.jump else {
            return vec![];
        };
        if now < j.lands_at() {
            return vec![];
        }
        let (x, z, ry) = (p.x, p.z, p.ry);
        self.players.get_mut(&id).unwrap().jump = None;
        if !self.bad_landing(id, x, z) {
            return vec![];
        }
        let (nx, nz) = self
            .nearest_landing(id, x, z)
            .unwrap_or_else(|| self.spawn_point());
        let p = self.players.get_mut(&id).unwrap();
        p.x = nx;
        p.z = nz;
        p.last_move_at = now;
        let mut out = vec![(id, ServerMsg::Correct { x: nx, z: nz })];
        out.extend(self.broadcast(
            ServerMsg::Move {
                id,
                x: nx,
                z: nz,
                ry,
                moving: false,
                running: false,
            },
            Some(id),
        ));
        out.extend(self.recompute_for(id));
        out
    }

    pub(super) fn jump_tick(&mut self, now: Instant) -> Outbox {
        let due: Vec<PlayerId> = self
            .players
            .values()
            .filter(|p| p.jump.as_ref().is_some_and(|j| now >= j.lands_at()))
            .map(|p| p.info.id)
            .collect();
        let mut out = Vec::new();
        for id in due {
            out.extend(self.land_if_due(id, now));
        }
        out
    }
}

#[cfg(test)]
mod tests {
    use super::super::testkit::*;
    use super::*;
    use crate::world::desk_id;

    /// Langkah kecil di udara (tanpa menunggu 400 ms seperti `send`).
    fn air_step(s: &mut T, id: PlayerId, x: f64, z: f64) -> Outbox {
        s.t += Duration::from_millis(60);
        s.h.handle(
            id,
            ClientMsg::Move {
                x,
                z,
                ry: 0.0,
                moving: true,
                running: true,
            },
            s.t,
        )
    }

    fn rejected(out: &Outbox, id: PlayerId) -> bool {
        out.iter()
            .any(|(to, m)| *to == id && matches!(m, ServerMsg::Correct { .. }))
    }

    /// Loncat ganda lalu bergerak lurus ke (tx, tz) dengan langkah 0,3 m.
    fn double_jump_to(s: &mut T, id: PlayerId, tx: f64, tz: f64) -> bool {
        s.t += Duration::from_millis(50);
        s.h.handle(id, ClientMsg::Jump { n: 1 }, s.t);
        s.t += Duration::from_millis(150);
        s.h.handle(id, ClientMsg::Jump { n: 2 }, s.t);
        loop {
            let (x, z) = s.h.position(id).unwrap();
            let d = ((tx - x).powi(2) + (tz - z).powi(2)).sqrt();
            if d < 1e-6 {
                return true;
            }
            let k = (0.3 / d).min(1.0);
            if rejected(&air_step(s, id, x + (tx - x) * k, z + (tz - z) * k), id) {
                return false;
            }
        }
    }

    #[test]
    fn single_jump_is_broadcast_and_cannot_cross_desks() {
        let mut s = setup(2);
        s.walk(1, &[(48.0, 18.25), (15.5, 18.25), (15.5, 18.0)]);
        let out = s.send(1, ClientMsg::Jump { n: 1 });
        assert!(
            out.iter()
                .any(|(to, m)| *to == 2 && matches!(m, ServerMsg::Jump { id: 1, n: 1 }))
        );
        // Loncat biasa tidak melewati meja A1 (z 14.3..15.4).
        let (_, ok) = s.try_walk(1, &[(15.5, 13.8)]);
        assert!(!ok, "loncat biasa tetap terhalang meja");
    }

    #[test]
    fn double_jump_crosses_other_peoples_desk_but_not_glass() {
        let mut s = setup(2);
        // P2 punya Meja A1 (terbuka).
        s.walk(2, TO_DESK_A1);
        s.send(2, ClientMsg::Claim);
        s.walk(2, &[(13.6, 18.25), (30.0, 18.25)]);
        // P1 di lorong utara meja A1 (z 13.5 = tepi zona; lorong z≈12.5).
        s.walk(
            1,
            &[(48.0, 18.25), (47.5, 11.8), (15.5, 11.8), (15.5, 13.0)],
        );
        assert!(
            double_jump_to(&mut s, 1, 15.5, 16.8),
            "double jump melewati meja"
        );
        assert_eq!(s.h.position(1).unwrap(), (15.5, 16.8));
        // Kaca Ruang Meeting Besar (z = 10) tetap padat walau double jump.
        s.t += Duration::from_secs(2);
        s.h.tick(s.t);
        s.walk(1, &[(13.6, 18.25), (13.6, 11.8), (3.0, 11.8), (3.0, 10.6)]);
        s.t += Duration::from_secs(2);
        assert!(
            !double_jump_to(&mut s, 1, 3.0, 8.5),
            "kaca tidak bisa dilompati"
        );
        assert!(s.h.position(1).unwrap().1 > 10.0);
    }

    #[test]
    fn cannot_double_jump_twice_or_without_first_jump() {
        let mut s = setup(1);
        s.walk(1, &[(48.0, 18.25), (15.5, 18.25), (15.5, 18.0)]);
        // Double tanpa loncat pertama: diabaikan.
        assert!(s.send(1, ClientMsg::Jump { n: 2 }).is_empty());
        s.send(1, ClientMsg::Jump { n: 1 });
        // Terlambat (> 0,58 s setelah loncat pertama): diabaikan.
        s.t += Duration::from_millis(300);
        let out = s.h.handle(1, ClientMsg::Jump { n: 2 }, s.t);
        assert!(out.is_empty(), "double terlambat");
        // Tanpa double, meja tetap padat.
        let (_, ok) = s.try_walk(1, &[(15.5, 13.8)]);
        assert!(!ok);
    }

    #[test]
    fn landing_inside_closed_desk_pushes_out_and_desk_landing_too() {
        let mut s = setup(2);
        // P2 menutup Meja A1.
        s.walk(2, TO_DESK_A1);
        s.send(2, ClientMsg::Claim);
        s.send(2, ClientMsg::DeskMode { closed: true });
        s.walk(2, &[(13.6, 18.25), (30.0, 18.25)]);
        s.walk(
            1,
            &[(48.0, 18.25), (47.5, 11.8), (15.5, 11.8), (15.5, 13.0)],
        );
        // Lompat ke dalam personal space meja tertutup (di belakang meja).
        assert!(double_jump_to(&mut s, 1, 15.5, 16.6));
        s.t += Duration::from_secs(2);
        let out = s.h.tick(s.t);
        assert!(rejected(&out, 1), "didorong keluar saat mendarat");
        let (x, z) = s.h.position(1).unwrap();
        let zone = s.h.world().zone(&desk_id(1, 1)).unwrap().rect;
        assert!(
            !zone.contains(x, z),
            "tidak boleh mendarat di meja tertutup: {x},{z}"
        );
        assert!(!s.h.world().is_blocked(x, z, &[]));
        // P2 lain di dekatnya melihat posisi barunya.
        assert!(
            out.iter()
                .any(|(to, m)| *to == 2 && matches!(m, ServerMsg::Move { id: 1, .. }))
        );

        // Mendarat tepat di atas meja (tanpa pemilik tertutup): didorong ke samping.
        s.walk(
            1,
            &[
                (x, 18.25),
                (12.4, 18.25),
                (12.4, 12.6),
                (21.5, 12.6),
                (21.5, 13.0),
            ],
        );
        assert!(double_jump_to(&mut s, 1, 21.5, 14.8), "ke atas Meja A2");
        s.t += Duration::from_secs(2);
        let out = s.h.tick(s.t);
        assert!(rejected(&out, 1));
        let (x, z) = s.h.position(1).unwrap();
        assert!(!s.h.world().is_blocked(x, z, &[]), "tidak di dalam meja");
    }

    #[test]
    fn cannot_jump_while_seated_or_driving() {
        let mut s = setup(1);
        s.walk(1, &[(48.0, 18.25), (17.5, 18.25), (16.3, 16.8)]);
        let sid =
            s.h.world()
                .seats
                .iter()
                .find(|st| st.zone.as_deref() == Some(desk_id(1, 1).as_str()))
                .unwrap()
                .id
                .clone();
        s.send(1, ClientMsg::Sit { seat: sid });
        assert!(s.send(1, ClientMsg::Jump { n: 1 }).is_empty());
    }
}
