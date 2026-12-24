//! Kendaraan, kursi, dan emote gerakan (Tahap 2).
//!
//! - Kendaraan (sepeda, mobil kecil): naik bila ≤ 1,6 m dan tidak dipakai
//!   orang lain; satu kendaraan satu pengemudi. Saat berkendara kecepatan boleh
//!   lebih tinggi, tapi tabrakan solid tetap berlaku, dan pintu ruangan serta
//!   zona meja (selain meja sendiri) jadi penghalang. Kendaraan yang ditinggal
//!   tetap di posisi terakhirnya (di memori server).
//! - Kursi/sofa: duduk bila ≤ 1,3 m dan di space yang sama; satu kursi satu
//!   orang. Saat duduk, gerak ditolak sampai berdiri (Stand); berdiri
//!   menempatkan avatar di titik kosong dekat kursi.
//! - Gerakan (jempol, tepuk tangan, hormat, selebrasi, backflip): disiarkan ke
//!   semua; tidak bisa diulang selama animasinya masih berjalan.

use super::*;

/// (jenis, durasi animasi ms)
pub const GESTURES: &[(&str, u64)] = &[
    ("thumbs", 1600),
    ("clap", 1800),
    ("salute", 1600),
    ("celebrate", 1800),
    ("backflip", 1100),
];
pub const MOUNT_RANGE: f64 = 1.6;
pub const SIT_RANGE: f64 = 1.3;
const AVATAR_CLEARANCE: f64 = 0.3;

#[derive(Debug, Clone)]
pub(super) struct Vehicle {
    pub kind: String,
    pub x: f64,
    pub z: f64,
    pub ry: f64,
    /// Tempat parkir awal (dipakai bila layout berubah dan kendaraan tertimpa).
    pub home: (f64, f64, f64),
}

pub(super) fn vehicles_from(world: &World) -> BTreeMap<String, Vehicle> {
    world
        .vehicles
        .iter()
        .map(|v| {
            (
                v.id.clone(),
                Vehicle {
                    kind: v.kind.clone(),
                    x: v.x,
                    z: v.z,
                    ry: v.ry,
                    home: (v.x, v.z, v.ry),
                },
            )
        })
        .collect()
}

fn hypot(ax: f64, az: f64, bx: f64, bz: f64) -> f64 {
    ((ax - bx).powi(2) + (az - bz).powi(2)).sqrt()
}

impl Hub {
    pub fn vehicle_views(&self) -> Vec<VehicleView> {
        self.vehicles
            .iter()
            .map(|(id, v)| VehicleView {
                id: id.clone(),
                kind: v.kind.clone(),
                x: v.x,
                z: v.z,
                ry: v.ry,
                driver: self.driver_of(id),
            })
            .collect()
    }

    pub(super) fn vehicles_msg(&self) -> Outbox {
        self.broadcast(
            ServerMsg::Vehicles {
                vehicles: self.vehicle_views(),
            },
            None,
        )
    }

    fn driver_of(&self, vehicle: &str) -> Option<PlayerId> {
        self.players
            .values()
            .find(|p| p.vehicle.as_deref() == Some(vehicle))
            .map(|p| p.info.id)
    }

    fn seat_taken_by(&self, seat: &str) -> Option<PlayerId> {
        self.players
            .values()
            .find(|p| p.seat.as_deref() == Some(seat))
            .map(|p| p.info.id)
    }

    pub(super) fn vehicle_speed(&self, vehicle: &str) -> f64 {
        match self.vehicles.get(vehicle).map(|v| v.kind.as_str()) {
            Some("car") => self.world.movement.car_speed,
            Some(_) => self.world.movement.bike_speed,
            None => self.world.movement.run_speed,
        }
    }

    /// Penghalang tambahan saat berkendara: semua pintu ruangan (tidak masuk
    /// ruangan berpintu) dan zona meja selain meja milik pengemudi.
    pub(super) fn vehicle_barriers(&self, id: PlayerId, at: (f64, f64)) -> Vec<Rect> {
        let own = self.desk_of(id);
        self.world
            .doors
            .iter()
            .map(|d| d.rect)
            .chain(
                self.world
                    .zones
                    .iter()
                    .filter(|z| z.kind == ZoneKind::Desk && Some(&z.id) != own.as_ref())
                    .map(|z| z.rect),
            )
            .filter(|r| r.distance(at.0, at.1) > 0.0)
            .collect()
    }

    /// Titik bebas untuk avatar (pusat + 8 titik di lingkar radius avatar).
    pub(super) fn clear_for_avatar(&self, x: f64, z: f64, extra: &[Rect]) -> bool {
        let r = AVATAR_CLEARANCE;
        let d = r * std::f64::consts::FRAC_1_SQRT_2;
        self.world.in_bounds(x, z)
            && [
                (0.0, 0.0),
                (r, 0.0),
                (-r, 0.0),
                (0.0, r),
                (0.0, -r),
                (d, d),
                (d, -d),
                (-d, d),
                (-d, -d),
            ]
            .iter()
            .all(|(dx, dz)| !self.world.is_blocked(x + dx, z + dz, extra))
    }

    /// Cari titik bebas di sekitar (cx, cz) dengan arah hadap `ry`, di space
    /// yang sama. Urutan: kanan, kiri, belakang, depan; makin jauh.
    fn free_spot_near(
        &self,
        id: PlayerId,
        cx: f64,
        cz: f64,
        ry: f64,
        dists: &[f64],
        need_path: bool,
    ) -> Option<(f64, f64)> {
        let home = space::space_at(&self.world, cx, cz);
        let (fx, fz) = (-ry.sin(), -ry.cos());
        let (rx, rz) = (ry.cos(), -ry.sin());
        let dirs = [(rx, rz), (-rx, -rz), (-fx, -fz), (fx, fz)];
        for &d in dists {
            for (dx, dz) in dirs {
                let (x, z) = (cx + dx * d, cz + dz * d);
                let extra = self.extra_solids(id, (x, z));
                if self.clear_for_avatar(x, z, &extra)
                    && space::space_at(&self.world, x, z) == home
                    && (!need_path || !self.world.segment_blocked(cx, cz, x, z, &extra))
                {
                    return Some((x, z));
                }
            }
        }
        None
    }

    pub(super) fn handle_mount(&mut self, id: PlayerId, vid: &str) -> Outbox {
        let Some(v) = self.vehicles.get(vid).cloned() else {
            return err(id, "kendaraan tidak dikenal");
        };
        let p = &self.players[&id];
        if p.vehicle.is_some() {
            return err(id, "Kamu sudah berkendara.");
        }
        if p.seat.is_some() {
            return err(id, "Berdiri dulu sebelum naik kendaraan.");
        }
        if let Some(d) = self.driver_of(vid) {
            return err(
                id,
                &format!("Sedang dipakai {}.", self.players[&d].info.name),
            );
        }
        if hypot(p.x, p.z, v.x, v.z) > MOUNT_RANGE
            || space::space_at(&self.world, v.x, v.z) != p.space
        {
            return err(id, "Mendekatlah ke kendaraan dulu.");
        }
        let p = self.players.get_mut(&id).unwrap();
        let was_dancing = p.dancing;
        p.vehicle = Some(vid.to_string());
        p.dancing = false;
        p.moving = false;
        p.x = v.x;
        p.z = v.z;
        p.ry = v.ry;
        let mut out = Vec::new();
        if was_dancing {
            out.extend(self.broadcast(ServerMsg::Dance { id, on: false }, None));
        }
        out.extend(self.broadcast(
            ServerMsg::Ride {
                id,
                vehicle: Some(vid.to_string()),
                x: v.x,
                z: v.z,
                ry: v.ry,
            },
            None,
        ));
        out.extend(self.vehicles_msg());
        out.extend(self.recompute_for(id));
        out
    }

    pub(super) fn handle_dismount(&mut self, id: PlayerId) -> Outbox {
        let Some(vid) = self.players[&id].vehicle.clone() else {
            return err(id, "Kamu tidak sedang berkendara.");
        };
        let v = self.vehicles[&vid].clone();
        // Turun dulu (supaya penghalang khusus kendaraan tidak dihitung), lalu
        // cari titik bebas di samping kendaraan.
        self.players.get_mut(&id).unwrap().vehicle = None;
        let side = if v.kind == "car" {
            self.world.movement.car_radius
        } else {
            self.world.movement.bike_radius
        };
        let dists = [side + 0.45, side + 0.8, side + 1.2];
        let (x, z) = self
            .free_spot_near(id, v.x, v.z, v.ry, &dists, true)
            .unwrap_or((v.x, v.z));
        let p = self.players.get_mut(&id).unwrap();
        p.x = x;
        p.z = z;
        p.moving = false;
        let ry = p.ry;
        let mut out = self.broadcast(
            ServerMsg::Ride {
                id,
                vehicle: None,
                x,
                z,
                ry,
            },
            None,
        );
        out.extend(self.vehicles_msg());
        out.extend(self.recompute_for(id));
        out
    }

    pub(super) fn handle_sit(&mut self, id: PlayerId, sid: &str) -> Outbox {
        let Some(seat) = self.world.seat(sid).cloned() else {
            return err(id, "kursi tidak dikenal");
        };
        let p = &self.players[&id];
        if p.vehicle.is_some() {
            return err(id, "Turun dari kendaraan dulu.");
        }
        if p.seat.as_deref() == Some(sid) {
            return vec![];
        }
        if self.seat_taken_by(sid).is_some() {
            return err(id, "Kursi itu sudah diduduki.");
        }
        if hypot(p.x, p.z, seat.x, seat.z) > SIT_RANGE
            || space::space_at(&self.world, seat.x, seat.z) != p.space
        {
            return err(id, "Mendekatlah ke kursi dulu.");
        }
        let p = self.players.get_mut(&id).unwrap();
        let was_dancing = p.dancing;
        p.seat = Some(sid.to_string());
        p.dancing = false;
        p.moving = false;
        p.x = seat.x;
        p.z = seat.z;
        p.ry = seat.ry;
        let mut out = Vec::new();
        if was_dancing {
            out.extend(self.broadcast(ServerMsg::Dance { id, on: false }, None));
        }
        out.extend(self.broadcast(
            ServerMsg::Seat {
                id,
                seat: Some(sid.to_string()),
                x: seat.x,
                z: seat.z,
                ry: seat.ry,
            },
            None,
        ));
        out.extend(self.recompute_for(id));
        out
    }

    pub(super) fn handle_stand(&mut self, id: PlayerId) -> Outbox {
        let Some(sid) = self.players[&id].seat.clone() else {
            // Sudah berdiri menurut server: tetap jawab (hanya ke pengirim)
            // supaya klien yang mengira masih duduk tidak menunggu selamanya
            // dengan semua input gerak terkunci.
            let p = &self.players[&id];
            return vec![(
                id,
                ServerMsg::Seat {
                    id,
                    seat: None,
                    x: p.x,
                    z: p.z,
                    ry: p.ry,
                },
            )];
        };
        let (px, pz, pry) = {
            let p = &self.players[&id];
            (p.x, p.z, p.ry)
        };
        let (x, z) = match self.world.seat(&sid) {
            Some(s) => self.stand_spot(id, s.x, s.z, s.ry),
            None => (px, pz),
        };
        self.stand_at(id, x, z, pry)
    }

    /// Titik berdiri dekat kursi (kursi/sofa bisa berada di dalam benda padat).
    fn stand_spot(&mut self, id: PlayerId, sx: f64, sz: f64, ry: f64) -> (f64, f64) {
        self.free_spot_near(id, sx, sz, ry, &[0.7, 0.95, 1.2, 1.6, 2.0], false)
            .unwrap_or_else(|| self.spawn_point())
    }

    fn stand_at(&mut self, id: PlayerId, x: f64, z: f64, ry: f64) -> Outbox {
        let p = self.players.get_mut(&id).unwrap();
        p.seat = None;
        p.x = x;
        p.z = z;
        let mut out = self.broadcast(
            ServerMsg::Seat {
                id,
                seat: None,
                x,
                z,
                ry,
            },
            None,
        );
        out.extend(self.recompute_for(id));
        out
    }

    pub(super) fn handle_gesture(&mut self, id: PlayerId, kind: &str, now: Instant) -> Outbox {
        let Some(&(_, ms)) = GESTURES.iter().find(|(k, _)| *k == kind) else {
            return err(id, "gerakan tidak dikenal");
        };
        let p = self.players.get_mut(&id).unwrap();
        if p.vehicle.is_some() {
            return err(id, "Turun dari kendaraan dulu.");
        }
        if matches!(kind, "celebrate" | "backflip") && p.seat.is_some() {
            return err(id, "Berdiri dulu.");
        }
        // Animasi sebelumnya belum selesai → abaikan (anti-spam).
        if p.busy_until.is_some_and(|t| now < t) {
            return vec![];
        }
        p.busy_until = Some(now + Duration::from_millis(ms));
        let was_dancing = p.dancing;
        p.dancing = false;
        let mut out = Vec::new();
        if was_dancing {
            out.extend(self.broadcast(ServerMsg::Dance { id, on: false }, None));
        }
        out.extend(self.broadcast(
            ServerMsg::Gesture {
                id,
                kind: kind.to_string(),
            },
            None,
        ));
        out
    }

    /// Setelah layout berubah (grid meja): yang duduk di kursi yang hilang
    /// berdiri; kendaraan (dan pengemudinya) yang tertimpa benda padat atau kini
    /// berada di zona meja dikembalikan ke parkiran awal.
    pub(super) fn after_layout_change(&mut self) -> Outbox {
        let mut out = Vec::new();
        let lost_seat: Vec<PlayerId> = self
            .players
            .values()
            .filter(|p| {
                p.seat
                    .as_ref()
                    .is_some_and(|s| self.world.seat(s).is_none())
            })
            .map(|p| p.info.id)
            .collect();
        for id in lost_seat {
            let (x, z, ry) = {
                let p = &self.players[&id];
                (p.x, p.z, p.ry)
            };
            out.extend(self.stand_at(id, x, z, ry));
        }
        let bad: Vec<String> = self
            .vehicles
            .iter()
            .filter(|(_, v)| {
                self.world.is_blocked(v.x, v.z, &[])
                    || self
                        .world
                        .zone_at(v.x, v.z)
                        .is_some_and(|z| z.kind == ZoneKind::Desk)
            })
            .map(|(id, _)| id.clone())
            .collect();
        if bad.is_empty() {
            return out;
        }
        for vid in &bad {
            if let Some(driver) = self.driver_of(vid) {
                let p = self.players.get_mut(&driver).unwrap();
                p.vehicle = None;
                let (x, z, ry) = (p.x, p.z, p.ry);
                out.extend(self.broadcast(
                    ServerMsg::Ride {
                        id: driver,
                        vehicle: None,
                        x,
                        z,
                        ry,
                    },
                    None,
                ));
            }
            let v = self.vehicles.get_mut(vid).unwrap();
            (v.x, v.z, v.ry) = v.home;
        }
        out.extend(self.vehicles_msg());
        out
    }
}

#[cfg(test)]
mod tests {
    use super::super::testkit::*;
    use super::*;

    const TO_SOUTH: &[(f64, f64)] = &[(48.0, 18.25), (37.0, 30.0), (37.0, 36.5)];
    /// Di samping sepeda-2 (17,3; 41).
    const TO_BIKE: &[(f64, f64)] = &[
        (48.0, 18.25),
        (37.0, 30.0),
        (37.0, 36.5),
        (17.3, 38.0),
        (17.3, 39.8),
    ];
    /// Di samping mobil-1 (23; 40,6).
    const TO_CAR: &[(f64, f64)] = &[
        (48.0, 18.25),
        (37.0, 30.0),
        (37.0, 36.5),
        (23.0, 38.0),
        (23.0, 39.2),
    ];
    /// Di depan sofa Lounge (dudukan di x 4,5).
    const TO_SOFA: &[(f64, f64)] = &[
        (48.0, 18.25),
        (37.0, 30.0),
        (37.0, 36.5),
        (14.0, 38.0),
        (14.0, 41.5),
        (4.5, 41.65),
    ];

    impl T {
        /// Satu langkah (dx, dz) setelah `ms` milidetik; true bila diterima.
        fn step(&mut self, id: PlayerId, dx: f64, dz: f64, ms: u64) -> bool {
            let (x, z) = self.h.position(id).unwrap();
            self.t += Duration::from_millis(ms);
            let out = self.h.handle(
                id,
                ClientMsg::Move {
                    x: x + dx,
                    z: z + dz,
                    ry: 0.0,
                    moving: true,
                    running: true,
                },
                self.t,
            );
            !out.iter()
                .any(|(to, m)| *to == id && matches!(m, ServerMsg::Correct { .. }))
        }
    }

    fn vehicle(t: &T, id: &str) -> VehicleView {
        t.h.vehicle_views()
            .into_iter()
            .find(|v| v.id == id)
            .unwrap()
    }

    fn sofa_seat(t: &T) -> String {
        t.h.world()
            .seats
            .iter()
            .filter(|s| s.zone.as_deref() == Some("lounge"))
            .min_by(|a, b| {
                let da = hypot(a.x, a.z, 4.5, 41.65);
                let db = hypot(b.x, b.z, 4.5, 41.65);
                da.total_cmp(&db)
            })
            .unwrap()
            .id
            .clone()
    }

    #[test]
    fn mount_needs_proximity_and_one_driver_per_vehicle() {
        let mut t = setup(2);
        let out = t.send(
            1,
            ClientMsg::Mount {
                vehicle: "sepeda-2".into(),
            },
        );
        assert!(has_error(&out, 1), "terlalu jauh");
        t.walk(1, TO_BIKE);
        t.walk(2, TO_BIKE);
        let out = t.send(
            1,
            ClientMsg::Mount {
                vehicle: "sepeda-2".into(),
            },
        );
        // Semua klien tahu siapa naik apa; posisi pengemudi = posisi kendaraan.
        assert!(out.iter().any(|(to, m)| *to == 2
            && matches!(m, ServerMsg::Ride { id: 1, vehicle: Some(v), .. } if v == "sepeda-2")));
        assert_eq!(t.h.position(1), Some((17.3, 41.0)));
        assert_eq!(vehicle(&t, "sepeda-2").driver, Some(1));
        let out = t.send(
            2,
            ClientMsg::Mount {
                vehicle: "sepeda-2".into(),
            },
        );
        assert!(has_error(&out, 2), "sedang dipakai");
        let out = t.send(
            1,
            ClientMsg::Mount {
                vehicle: "sepeda-1".into(),
            },
        );
        assert!(has_error(&out, 1), "sudah berkendara");
        let out = t.send(
            1,
            ClientMsg::Mount {
                vehicle: "tidak-ada".into(),
            },
        );
        assert!(has_error(&out, 1));
    }

    #[test]
    fn vehicles_are_faster_than_running_but_still_capped() {
        let mut t = setup(2);
        t.walk(1, TO_CAR);
        t.walk(2, TO_BIKE);
        // Pejalan: 1,9 m dalam 100 ms terlalu cepat (langkah kecil dulu supaya
        // dt tidak dihitung dari diam lama).
        assert!(t.step(1, 0.0, -0.1, 100));
        assert!(!t.step(1, 0.0, -1.9, 100));
        t.send(
            1,
            ClientMsg::Mount {
                vehicle: "mobil-1".into(),
            },
        );
        t.send(
            2,
            ClientMsg::Mount {
                vehicle: "sepeda-2".into(),
            },
        );
        // Mobil (10 m/s): 1,9 m / 100 ms boleh, 2,6 m tidak.
        assert!(t.step(1, 0.0, -0.1, 100));
        assert!(t.step(1, 0.0, -1.9, 100));
        assert!(!t.step(1, 0.0, -2.6, 100));
        // Sepeda (8 m/s): 1,9 m boleh, 2,2 m tidak.
        assert!(t.step(2, 0.0, -0.1, 100));
        assert!(t.step(2, 0.0, -1.9, 100));
        assert!(!t.step(2, 0.0, -2.2, 100));
        // Posisi kendaraan ikut pengemudi.
        let v = vehicle(&t, "mobil-1");
        assert!((v.z - (40.6 - 2.0)).abs() < 1e-9, "{v:?}");
        assert_eq!(v.driver, Some(1));
    }

    #[test]
    fn vehicles_respect_walls_doors_and_desks() {
        let mut t = setup(2);
        t.walk(1, TO_CAR);
        t.send(
            1,
            ClientMsg::Mount {
                vehicle: "mobil-1".into(),
            },
        );
        // Masuk zona meja orang lain/kosong ditolak, pejalan kaki boleh.
        t.walk(1, &[(27.5, 38.0), (27.5, 29.0)]);
        let (ok_drive, _) = (t.step(1, 0.0, -0.8, 200), ());
        assert!(!ok_drive, "mobil tidak boleh masuk zona meja");
        t.walk(
            2,
            &[
                (48.0, 18.25),
                (37.0, 30.0),
                (37.0, 36.5),
                (27.5, 38.0),
                (27.5, 29.0),
            ],
        );
        assert!(
            t.step(2, 0.0, -0.8, 200),
            "pejalan kaki boleh masuk meja kosong"
        );
        // Pintu ruangan tertutup bagi kendaraan.
        t.walk(1, &[(37.0, 36.5), (37.0, 11.8), (7.0, 11.8)]);
        let (_, ok) = t.try_walk(1, &[(7.0, 8.5)]);
        assert!(!ok, "mobil tidak boleh masuk ruangan berpintu");
        // Dinding kaca tetap padat.
        let (_, ok) = t.try_walk(1, &[(12.0, 11.8), (12.0, 8.0)]);
        assert!(!ok);
    }

    #[test]
    fn dismount_parks_vehicle_where_left_and_frees_it() {
        let mut t = setup(2);
        t.walk(1, TO_BIKE);
        t.send(
            1,
            ClientMsg::Mount {
                vehicle: "sepeda-2".into(),
            },
        );
        t.walk(1, &[(17.3, 38.0), (30.0, 38.0)]);
        let out = t.send(1, ClientMsg::Dismount);
        assert!(out.iter().any(|(to, m)| *to == 2
            && matches!(
                m,
                ServerMsg::Ride {
                    id: 1,
                    vehicle: None,
                    ..
                }
            )));
        let v = vehicle(&t, "sepeda-2");
        assert_eq!((v.x, v.z, v.driver), (30.0, 38.0, None));
        let (x, z) = t.h.position(1).unwrap();
        assert!(
            hypot(x, z, 30.0, 38.0) > 0.5,
            "turun di samping, bukan di atas sepeda"
        );
        assert!(!t.h.world().is_blocked(x, z, &[]));
        // Orang lain bisa memakainya di tempat barunya.
        t.walk(
            2,
            &[(48.0, 18.25), (37.0, 30.0), (37.0, 36.5), (31.0, 38.0)],
        );
        let out = t.send(
            2,
            ClientMsg::Mount {
                vehicle: "sepeda-2".into(),
            },
        );
        assert!(!has_error(&out, 2));
    }

    #[test]
    fn disconnect_while_driving_leaves_vehicle_parked() {
        let mut t = setup(2);
        t.walk(1, TO_CAR);
        t.send(
            1,
            ClientMsg::Mount {
                vehicle: "mobil-1".into(),
            },
        );
        t.walk(1, &[(23.0, 38.0)]);
        let out = t.h.leave(1);
        let parked = out
            .iter()
            .find_map(|(to, m)| match m {
                ServerMsg::Vehicles { vehicles } if *to == 2 => {
                    vehicles.iter().find(|v| v.id == "mobil-1").cloned()
                }
                _ => None,
            })
            .expect("siaran kendaraan");
        assert_eq!((parked.x, parked.z, parked.driver), (23.0, 38.0, None));
    }

    #[test]
    fn sit_one_per_seat_and_moving_requires_standing() {
        let mut t = setup(2);
        let seat = sofa_seat(&t);
        let out = t.send(1, ClientMsg::Sit { seat: seat.clone() });
        assert!(has_error(&out, 1), "terlalu jauh");
        t.walk(1, TO_SOFA);
        t.walk(2, TO_SOFA);
        let out = t.send(1, ClientMsg::Sit { seat: seat.clone() });
        let s = t.h.world().seat(&seat).unwrap().clone();
        assert!(out.iter().any(|(to, m)| *to == 2
            && matches!(m, ServerMsg::Seat { id: 1, seat: Some(_), ry, .. } if (*ry - s.ry).abs() < 1e-9)));
        assert_eq!(t.h.position(1), Some((s.x, s.z)));
        let out = t.send(2, ClientMsg::Sit { seat: seat.clone() });
        assert!(has_error(&out, 2), "satu kursi satu orang");
        // Gerak saat duduk ditolak.
        assert!(!t.step(1, 0.0, -0.3, 200));
        // Joget/backflip harus berdiri; jempol boleh sambil duduk.
        assert!(has_error(&t.send(1, ClientMsg::Dance { on: true }), 1));
        assert!(has_error(
            &t.send(
                1,
                ClientMsg::Gesture {
                    kind: "backflip".into()
                }
            ),
            1
        ));
        assert!(!has_error(
            &t.send(
                1,
                ClientMsg::Gesture {
                    kind: "thumbs".into()
                }
            ),
            1
        ));
        // Berdiri: titik bebas dekat sofa, lalu bisa berjalan lagi.
        let out = t.send(1, ClientMsg::Stand);
        let (x, z) = t.h.position(1).unwrap();
        assert!(out.iter().any(|(_, m)| matches!(
            m,
            ServerMsg::Seat {
                id: 1,
                seat: None,
                ..
            }
        )));
        assert!(!t.h.world().is_blocked(x, z, &[]));
        assert!(hypot(x, z, s.x, s.z) < 2.1);
        assert!(t.step(1, 0.0, -0.3, 200));
        // Kursi kosong lagi → orang lain boleh duduk.
        assert!(!has_error(&t.send(2, ClientMsg::Sit { seat }), 2));
    }

    /// Regresi bug "avatar macet sampai reload" (testing Iofi, 17 Des 2026):
    /// klien yang mengira masih duduk mengirim `Stand`; server yang menganggap
    /// pemain sudah berdiri dulu tidak menjawab apa pun, sehingga klien
    /// menunggu selamanya dengan semua input gerak diabaikan. Sekarang server
    /// selalu menjawab dengan state sebenarnya, hanya ke pengirim.
    #[test]
    fn stand_when_already_standing_still_answers_sender_only() {
        let mut t = setup(2);
        t.walk(1, TO_SOFA);
        let (x, z) = t.h.position(1).unwrap();
        let out = t.send(1, ClientMsg::Stand);
        assert_eq!(out.len(), 1, "hanya satu balasan: {out:?}");
        assert!(matches!(
            &out[0],
            (1, ServerMsg::Seat { id: 1, seat: None, x: sx, z: sz, .. })
                if (*sx - x).abs() < 1e-9 && (*sz - z).abs() < 1e-9
        ));
        // Posisi tidak berubah dan tetap bisa berjalan.
        assert_eq!(t.h.position(1), Some((x, z)));
        assert!(t.step(1, 0.0, -0.3, 200));
    }

    #[test]
    fn cannot_sit_through_a_wall() {
        let mut t = setup(1);
        // Berdiri di lorong tepat di luar dinding kaca selatan Ruang Meeting
        // Besar; kursi di dalam berjarak < 1,3 m tidak boleh diduduki.
        t.walk(1, &[(48.0, 18.25), (47.5, 11.8), (9.0, 11.8), (9.0, 10.5)]);
        let near_inside =
            t.h.world()
                .seats
                .iter()
                .filter(|s| s.zone.as_deref() == Some("meeting-besar"))
                .min_by(|a, b| hypot(a.x, a.z, 9.0, 10.5).total_cmp(&hypot(b.x, b.z, 9.0, 10.5)))
                .unwrap()
                .clone();
        let out = t.send(
            1,
            ClientMsg::Sit {
                seat: near_inside.id,
            },
        );
        assert!(has_error(&out, 1));
    }

    #[test]
    fn gestures_broadcast_and_cannot_be_spammed() {
        let mut t = setup(3);
        let out = t.send(
            2,
            ClientMsg::Gesture {
                kind: "backflip".into(),
            },
        );
        for id in 1..=3 {
            assert!(out.iter().any(|(to, m)| *to == id
                && matches!(m, ServerMsg::Gesture { id: 2, kind } if kind == "backflip")));
        }
        // 400 ms kemudian, backflip masih berjalan → diabaikan.
        assert!(
            t.send(
                2,
                ClientMsg::Gesture {
                    kind: "backflip".into()
                }
            )
            .is_empty()
        );
        assert!(
            t.send(
                2,
                ClientMsg::Gesture {
                    kind: "clap".into()
                }
            )
            .is_empty()
        );
        t.t += Duration::from_millis(800);
        assert!(
            !t.send(
                2,
                ClientMsg::Gesture {
                    kind: "celebrate".into()
                }
            )
            .is_empty()
        );
        assert!(has_error(
            &t.send(
                3,
                ClientMsg::Gesture {
                    kind: "moonwalk".into()
                }
            ),
            3
        ));
        for k in ["thumbs", "clap", "salute"] {
            t.t += Duration::from_secs(2);
            assert!(
                !t.send(1, ClientMsg::Gesture { kind: k.into() }).is_empty(),
                "{k}"
            );
        }
    }

    #[test]
    fn no_gestures_or_dance_while_driving() {
        let mut t = setup(1);
        t.walk(1, TO_BIKE);
        t.send(
            1,
            ClientMsg::Mount {
                vehicle: "sepeda-2".into(),
            },
        );
        assert!(has_error(
            &t.send(
                1,
                ClientMsg::Gesture {
                    kind: "backflip".into()
                }
            ),
            1
        ));
        assert!(has_error(&t.send(1, ClientMsg::Dance { on: true }), 1));
        assert!(has_error(
            &t.send(
                1,
                ClientMsg::Sit {
                    seat: sofa_seat(&t)
                }
            ),
            1
        ));
    }

    #[test]
    fn shrinking_grid_stands_up_players_on_removed_desk_chairs() {
        let mut t = setup(2);
        t.h.set_grid(1, 4, 6, false).unwrap();
        // Kursi meja r4-c1 (zona z 30..34, x 13..18).
        let chair =
            t.h.world()
                .seats
                .iter()
                .find(|s| s.zone.as_deref() == Some("desk-r4-c1"))
                .unwrap()
                .clone();
        t.walk(
            2,
            &[(49.5, 18.25), (49.5, 36.0), (15.5, 36.0), (15.5, 33.5)],
        );
        assert!(!has_error(
            &t.send(
                2,
                ClientMsg::Sit {
                    seat: chair.id.clone()
                }
            ),
            2
        ));
        let out = t.h.set_grid(1, 3, 4, true).unwrap();
        assert!(out.iter().any(|(to, m)| *to == 2
            && matches!(
                m,
                ServerMsg::Seat {
                    id: 2,
                    seat: None,
                    ..
                }
            )));
        assert!(t.step(2, 0.0, 0.3, 200), "bisa berjalan lagi");
    }

    #[test]
    fn walking_south_area_is_open() {
        // Jalur dasar tes kendaraan harus sah untuk pejalan kaki.
        let mut t = setup(1);
        t.walk(1, TO_SOUTH);
    }
}
