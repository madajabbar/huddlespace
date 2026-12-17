//! Arena boxing (Tahap 3).
//!
//! Aturan (semuanya divalidasi server):
//! - Hanya pemain yang berada di dalam zona arena (`arena: true`) yang bisa
//!   memukul dan dipukul. Di luar arena tidak ada serangan sama sekali;
//!   penonton di luar tali ring tidak bisa kena.
//! - Pukulan: jarak ≤ 1,5 m, lawan kira-kira di depan (≤ 70° dari arah hadap),
//!   cooldown 400 ms. Kena = HP berkurang + terdorong sedikit (tetap di dalam
//!   ring); ditangkis = kerusakan kecil tanpa dorongan.
//! - HP habis = KO 3 detik (tidak bisa bergerak/memukul), lalu bangun dengan
//!   HP penuh. Yang meng-KO mendapat 1 poin kemenangan.
//! - Skor berlaku per sesi arena: dikosongkan saat arena tidak berpenghuni.
//! - Keluar arena = HP pulih penuh, tangkisan lepas, mode boxing mati.

use super::*;

pub const MAX_HP: i32 = 100;
pub const PUNCH_RANGE: f64 = 1.5;
/// cos(70°): lawan harus berada dalam kerucut di depan pemukul.
const PUNCH_CONE_COS: f64 = 0.34;
pub const PUNCH_COOLDOWN: Duration = Duration::from_millis(400);
pub const PUNCH_DAMAGE: i32 = 12;
pub const BLOCKED_DAMAGE: i32 = 3;
pub const KO_DURATION: Duration = Duration::from_secs(3);
const KNOCKBACK: f64 = 0.45;

impl Hub {
    fn in_arena(&self, id: PlayerId) -> Option<String> {
        let p = self.players.get(&id)?;
        match &p.space {
            Space::Zone(z) if self.world.zone(z).is_some_and(|zn| zn.arena) => Some(z.clone()),
            _ => None,
        }
    }

    /// Petinju = pemain yang sedang di arena mana pun.
    pub fn fighter_views(&self) -> Vec<FighterView> {
        self.players
            .values()
            .filter(|p| self.in_arena(p.info.id).is_some())
            .map(|p| FighterView {
                id: p.info.id,
                hp: p.hp,
                blocking: p.blocking,
                ko: p.ko_until.is_some(),
                wins: self.arena_wins.get(&p.info.id).copied().unwrap_or(0),
            })
            .collect()
    }

    fn boxing_msg(&self) -> Outbox {
        self.broadcast(
            ServerMsg::Boxing {
                fighters: self.fighter_views(),
            },
            None,
        )
    }

    pub(super) fn handle_block(&mut self, id: PlayerId, on: bool) -> Outbox {
        if self.in_arena(id).is_none() {
            return if on {
                err(id, "Tangkis hanya bisa di dalam arena boxing.")
            } else {
                vec![]
            };
        }
        let p = self.players.get_mut(&id).unwrap();
        if p.blocking == on || (on && p.ko_until.is_some()) {
            return vec![];
        }
        p.blocking = on;
        self.boxing_msg()
    }

    pub(super) fn handle_punch(&mut self, id: PlayerId, ry: Option<f64>, now: Instant) -> Outbox {
        let Some(arena) = self.in_arena(id) else {
            return err(id, "Pukulan hanya bisa di dalam arena boxing.");
        };
        {
            let p = self.players.get_mut(&id).unwrap();
            if p.ko_until.is_some() || p.seat.is_some() || p.vehicle.is_some() {
                return vec![];
            }
            if p.last_punch
                .is_some_and(|t| now.saturating_duration_since(t) < PUNCH_COOLDOWN)
            {
                return vec![];
            }
            if let Some(r) = ry.filter(|r| r.is_finite()) {
                p.ry = r;
            }
            p.last_punch = Some(now);
            // Memukul melepas tangkisan.
            p.blocking = false;
        }
        let me = &self.players[&id];
        let (fx, fz) = (-me.ry.sin(), -me.ry.cos());
        // Lawan terdekat di depan, di arena yang sama, tidak sedang KO.
        let target = self
            .players
            .values()
            .filter(|o| o.info.id != id && o.ko_until.is_none())
            .filter(|o| self.in_arena(o.info.id).as_deref() == Some(arena.as_str()))
            .filter_map(|o| {
                let (dx, dz) = (o.x - me.x, o.z - me.z);
                let d = (dx * dx + dz * dz).sqrt();
                let facing = if d < 1e-6 {
                    1.0
                } else {
                    (dx * fx + dz * fz) / d
                };
                (d <= PUNCH_RANGE && facing >= PUNCH_CONE_COS).then_some((o.info.id, d))
            })
            .min_by(|a, b| a.1.total_cmp(&b.1))
            .map(|(t, _)| t);

        let Some(t) = target else {
            return self.broadcast(
                ServerMsg::Punch {
                    id,
                    target: None,
                    blocked: false,
                },
                None,
            );
        };
        let (mx, mz) = (me.x, me.z);
        let blocked = self.players[&t].blocking;
        let mut out = self.broadcast(
            ServerMsg::Punch {
                id,
                target: Some(t),
                blocked,
            },
            None,
        );
        let tp = self.players.get_mut(&t).unwrap();
        tp.hp = (tp.hp
            - if blocked {
                BLOCKED_DAMAGE
            } else {
                PUNCH_DAMAGE
            })
        .max(0);
        let ko = tp.hp == 0;
        if ko {
            tp.ko_until = Some(now + KO_DURATION);
            tp.blocking = false;
            *self.arena_wins.entry(id).or_insert(0) += 1;
            let (a, b) = (
                self.players[&id].info.name.clone(),
                self.players[&t].info.name.clone(),
            );
            for pid in self.occupants(&arena) {
                out.push((
                    pid,
                    ServerMsg::Notice {
                        message: format!("🥊 {a} meng-KO {b}!"),
                    },
                ));
            }
        }
        if !blocked {
            out.extend(self.knockback(t, mx, mz, &arena, now));
        }
        out.extend(self.boxing_msg());
        out
    }

    /// Dorong yang kena menjauh dari pemukul, hanya bila tetap di dalam ring
    /// dan tidak menembus apa pun.
    fn knockback(&mut self, t: PlayerId, fx: f64, fz: f64, arena: &str, now: Instant) -> Outbox {
        let tp = &self.players[&t];
        let (dx, dz) = (tp.x - fx, tp.z - fz);
        let d = (dx * dx + dz * dz).sqrt();
        let (ux, uz) = if d < 1e-6 {
            (-tp.ry.sin(), -tp.ry.cos())
        } else {
            (dx / d, dz / d)
        };
        let (ox, oz, ry) = (tp.x, tp.z, tp.ry);
        let zone = self.world.zone(arena).map(|z| z.rect);
        let extra = self.extra_solids(t, (ox, oz));
        for k in [1.0, 0.6, 0.3] {
            let (nx, nz) = (ox + ux * KNOCKBACK * k, oz + uz * KNOCKBACK * k);
            let inside = zone.is_some_and(|r| {
                r.contains(nx, nz) && r.distance(nx, nz) == 0.0 && {
                    // Jangan sampai menempel tali: sisakan ruang radius avatar.
                    let m = 0.35;
                    nx > r.x + m && nx < r.x + r.w - m && nz > r.z + m && nz < r.z + r.d - m
                }
            });
            if inside
                && !self.world.segment_blocked(ox, oz, nx, nz, &extra)
                && self.clear_for_avatar(nx, nz, &extra)
            {
                let p = self.players.get_mut(&t).unwrap();
                p.x = nx;
                p.z = nz;
                p.last_move_at = now;
                let mut out = vec![(t, ServerMsg::Correct { x: nx, z: nz })];
                out.extend(self.broadcast(
                    ServerMsg::Move {
                        id: t,
                        x: nx,
                        z: nz,
                        ry,
                        moving: false,
                        running: false,
                    },
                    Some(t),
                ));
                return out;
            }
        }
        vec![]
    }

    /// Pulih dari KO.
    pub(super) fn boxing_tick(&mut self, now: Instant) -> Outbox {
        let mut changed = false;
        for p in self.players.values_mut() {
            if p.ko_until.is_some_and(|t| now >= t) {
                p.ko_until = None;
                p.hp = MAX_HP;
                changed = true;
            }
        }
        if changed { self.boxing_msg() } else { vec![] }
    }

    /// Setelah space dihitung ulang: yang keluar arena pulih penuh; skor
    /// dikosongkan bila arena kosong. Kirim status bila ada perubahan.
    pub(super) fn boxing_on_space_change(&mut self) -> Outbox {
        let outside: Vec<PlayerId> = self
            .players
            .values()
            .filter(|p| p.hp != MAX_HP || p.blocking || p.ko_until.is_some())
            .map(|p| p.info.id)
            .filter(|id| self.in_arena(*id).is_none())
            .collect();
        let mut changed = !outside.is_empty();
        for id in outside {
            let p = self.players.get_mut(&id).unwrap();
            p.hp = MAX_HP;
            p.blocking = false;
            p.ko_until = None;
        }
        let anyone_in_arena = self.players.keys().any(|id| self.in_arena(*id).is_some());
        if !anyone_in_arena && !self.arena_wins.is_empty() {
            self.arena_wins.clear();
            changed = true;
        }
        // Daftar petinju berubah (ada yang masuk/keluar arena)?
        let now_ids: BTreeSet<PlayerId> = self.fighter_views().iter().map(|f| f.id).collect();
        if now_ids != self.sent_fighters {
            self.sent_fighters = now_ids;
            changed = true;
        }
        if changed { self.boxing_msg() } else { vec![] }
    }
}

#[cfg(test)]
mod tests {
    use super::super::testkit::*;
    use super::*;

    /// Masuk ring lewat celah tali di sisi utara (x 41.5..43.5, z 37.5).
    const INTO_RING: &[(f64, f64)] = &[(48.0, 18.25), (49.0, 36.5), (42.5, 36.5), (42.5, 39.0)];

    /// Hadapkan pemain ke titik (x, z) lewat ry.
    fn ry_to(s: &T, id: PlayerId, x: f64, z: f64) -> f64 {
        let (px, pz) = s.h.position(id).unwrap();
        (-(x - px)).atan2(-(z - pz))
    }

    fn punch(s: &mut T, id: PlayerId, at: PlayerId) -> Outbox {
        let (x, z) = s.h.position(at).unwrap();
        let ry = ry_to(s, id, x, z);
        s.send(id, ClientMsg::Punch { ry: Some(ry) })
    }

    fn hp(s: &T, id: PlayerId) -> i32 {
        s.h.fighter_views()
            .iter()
            .find(|f| f.id == id)
            .map(|f| f.hp)
            .unwrap_or(-1)
    }

    fn setup_ring() -> T {
        let mut s = setup(3);
        s.walk(1, INTO_RING);
        s.walk(2, INTO_RING);
        s.walk(2, &[(42.5, 40.0)]);
        s.walk(1, &[(42.5, 39.0)]);
        s
    }

    #[test]
    fn no_punching_outside_the_arena() {
        let mut s = setup(2);
        assert!(has_error(&s.send(1, ClientMsg::Punch { ry: None }), 1));
        assert!(has_error(&s.send(1, ClientMsg::Block { on: true }), 1));
        assert!(s.h.fighter_views().is_empty());
    }

    #[test]
    fn punch_hits_opponent_in_front_and_knocks_back() {
        let mut s = setup_ring();
        assert_eq!(s.h.fighter_views().len(), 2);
        let before = s.h.position(2).unwrap();
        let out = punch(&mut s, 1, 2);
        assert!(out.iter().any(|(to, m)| *to == 3
            && matches!(
                m,
                ServerMsg::Punch {
                    id: 1,
                    target: Some(2),
                    blocked: false
                }
            )));
        assert_eq!(hp(&s, 2), MAX_HP - PUNCH_DAMAGE);
        let after = s.h.position(2).unwrap();
        assert!(
            after.1 > before.1,
            "terdorong menjauh: {before:?} → {after:?}"
        );
        assert!(
            out.iter()
                .any(|(to, m)| *to == 2 && matches!(m, ServerMsg::Correct { .. }))
        );
    }

    #[test]
    fn punch_misses_when_facing_away_or_too_far_and_has_cooldown() {
        let mut s = setup_ring();
        // Membelakangi lawan.
        let (x, z) = s.h.position(2).unwrap();
        let away = ry_to(&s, 1, x, z) + std::f64::consts::PI;
        let out = s.send(1, ClientMsg::Punch { ry: Some(away) });
        assert!(
            out.iter()
                .any(|(_, m)| matches!(m, ServerMsg::Punch { target: None, .. }))
        );
        assert_eq!(hp(&s, 2), MAX_HP);
        // Cooldown: dua pukulan dalam 100 ms → yang kedua diabaikan.
        let ry = ry_to(&s, 1, x, z);
        s.t += Duration::from_millis(500);
        s.h.handle(1, ClientMsg::Punch { ry: Some(ry) }, s.t);
        let out = s.h.handle(
            1,
            ClientMsg::Punch { ry: Some(ry) },
            s.t + Duration::from_millis(100),
        );
        assert!(out.is_empty(), "cooldown");
        assert_eq!(hp(&s, 2), MAX_HP - PUNCH_DAMAGE);
        // Terlalu jauh.
        s.walk(2, &[(42.5, 43.0)]);
        let out = punch(&mut s, 1, 2);
        assert!(
            out.iter()
                .any(|(_, m)| matches!(m, ServerMsg::Punch { target: None, .. }))
        );
    }

    #[test]
    fn block_reduces_damage_without_knockback() {
        let mut s = setup_ring();
        s.send(2, ClientMsg::Block { on: true });
        let before = s.h.position(2).unwrap();
        let out = punch(&mut s, 1, 2);
        assert!(
            out.iter()
                .any(|(_, m)| matches!(m, ServerMsg::Punch { blocked: true, .. }))
        );
        assert_eq!(hp(&s, 2), MAX_HP - BLOCKED_DAMAGE);
        assert_eq!(s.h.position(2).unwrap(), before);
    }

    #[test]
    fn ko_scores_a_win_then_recovers_and_spectators_cannot_be_hit() {
        let mut s = setup_ring();
        // Penonton (P3) berdiri di luar tali, tepat di depan P1 → tidak bisa kena.
        let mut punches = 0;
        while hp(&s, 2) > 0 {
            // Kejar lawan yang terdorong supaya tetap dalam jangkauan.
            let (x, z) = s.h.position(2).unwrap();
            let (px, pz) = s.h.position(1).unwrap();
            let d = ((x - px).powi(2) + (z - pz).powi(2)).sqrt();
            if d > 1.0 {
                s.walk(1, &[(x, z - 0.8)]);
            }
            punch(&mut s, 1, 2);
            punches += 1;
            assert!(punches < 20);
        }
        let f = s.h.fighter_views();
        let p2 = f.iter().find(|f| f.id == 2).unwrap();
        assert!(p2.ko);
        assert_eq!(f.iter().find(|f| f.id == 1).unwrap().wins, 1);
        // KO: tidak bisa bergerak, tidak bisa dipukul lagi.
        let (x, z) = s.h.position(2).unwrap();
        let (_, ok) = s.try_walk(2, &[(x + 0.3, z)]);
        assert!(!ok, "KO tidak bisa bergerak");
        // Setelah 3 detik: bangun dengan HP penuh.
        s.t += KO_DURATION + Duration::from_millis(10);
        let out = s.h.tick(s.t);
        assert!(
            out.iter()
                .any(|(_, m)| matches!(m, ServerMsg::Boxing { .. }))
        );
        assert_eq!(hp(&s, 2), MAX_HP);
        assert!(!s.h.fighter_views().iter().any(|f| f.ko));
    }

    #[test]
    fn leaving_the_ring_restores_hp_and_empty_arena_resets_score() {
        let mut s = setup_ring();
        punch(&mut s, 1, 2);
        assert!(hp(&s, 2) < MAX_HP);
        s.walk(2, &[(42.5, 38.5), (42.5, 36.5)]);
        assert!(
            !s.h.fighter_views().iter().any(|f| f.id == 2),
            "di luar arena bukan petinju lagi"
        );
        assert_eq!(s.h.players[&2].hp, MAX_HP);
        // Penonton di luar ring tidak kena walau berdiri dekat & di depan.
        let (x, z) = s.h.position(2).unwrap();
        s.walk(1, &[(x, z + 1.2)]);
        let ry = ry_to(&s, 1, x, z);
        let out = s.send(1, ClientMsg::Punch { ry: Some(ry) });
        assert!(
            out.iter()
                .any(|(_, m)| matches!(m, ServerMsg::Punch { target: None, .. }))
        );
        // Skor dikosongkan saat arena kosong.
        s.h.arena_wins.insert(1, 3);
        s.walk(1, &[(42.5, 36.5)]);
        assert!(s.h.arena_wins.is_empty());
    }
}
