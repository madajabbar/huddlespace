//! Kunci ruangan + ketuk pintu (Tahap 2).
//!
//! Aturan:
//! - Hanya penghuni ruangan berpintu yang bisa dikunci yang boleh mengunci.
//! - Pintu ruangan terkunci padat bagi yang di luar; yang di dalam tetap bisa keluar.
//! - Penghuni mana pun boleh membuka kunci; admin boleh membuka paksa dari mana
//!   saja (tercatat di log audit).
//! - Ruangan terkunci yang kosong dibuka otomatis supaya tidak terkunci selamanya.
//! - Orang di luar bisa mengetuk (≤ 2 m dari ruangan); semua penghuni diberi tahu.

use super::*;

#[derive(Debug, Clone)]
pub(super) struct Lock {
    pub by: PlayerId,
    pub by_name: String,
}

impl Hub {
    pub fn lock_views(&self) -> Vec<LockView> {
        self.locks
            .iter()
            .map(|(room, l)| LockView {
                room: room.clone(),
                by: l.by,
                by_name: l.by_name.clone(),
            })
            .collect()
    }

    pub fn is_locked(&self, room: &str) -> bool {
        self.locks.contains_key(room)
    }

    fn locks_msg(&self) -> Outbox {
        self.broadcast(
            ServerMsg::Locks {
                locks: self.lock_views(),
            },
            None,
        )
    }

    /// Pemain yang berada di dalam zona ini.
    pub(super) fn occupants(&self, zone: &str) -> Vec<PlayerId> {
        self.players
            .values()
            .filter(|p| matches!(&p.space, Space::Zone(z) if z == zone))
            .map(|p| p.info.id)
            .collect()
    }

    /// Pintu ruangan terkunci yang padat bagi pemain di posisi `at`.
    pub(super) fn locked_doors_for(&self, at: (f64, f64)) -> Vec<Rect> {
        self.world
            .doors
            .iter()
            .filter(|d| self.locks.contains_key(&d.room))
            // Penghuni (di dalam ruangan) selalu boleh keluar.
            .filter(|d| {
                !self
                    .world
                    .zone(&d.room)
                    .is_some_and(|z| z.rect.contains(at.0, at.1))
            })
            .map(|d| d.rect)
            // Yang sedang berdiri tepat di ambang pintu tidak terkurung.
            .filter(|r| r.distance(at.0, at.1) > 0.0)
            .collect()
    }

    /// Ruangan berpintu yang bisa dikunci, tempat pemain ini berada.
    fn lockable_room_of(&self, id: PlayerId) -> Option<Zone> {
        match &self.players.get(&id)?.space {
            Space::Zone(z) => self
                .world
                .zone(z)
                .filter(|z| z.kind == ZoneKind::Room && z.lockable)
                .cloned(),
            Space::Open => None,
        }
    }

    pub(super) fn handle_lock(&mut self, id: PlayerId, on: bool) -> Outbox {
        let Some(room) = self.lockable_room_of(id) else {
            return err(
                id,
                "Kunci hanya bisa dipakai dari dalam ruangan berpintu (bukan meja atau area terbuka).",
            );
        };
        let name = self.players[&id].info.name.clone();
        if on {
            if self.locks.contains_key(&room.id) {
                return err(id, "Ruangan ini sudah terkunci.");
            }
            self.locks.insert(
                room.id.clone(),
                Lock {
                    by: id,
                    by_name: name.clone(),
                },
            );
            let _ = self.db.audit(Some(id), "room_lock", &room.id);
        } else {
            if self.locks.remove(&room.id).is_none() {
                return err(id, "Ruangan ini tidak terkunci.");
            }
            let _ = self.db.audit(Some(id), "room_unlock", &room.id);
        }
        let mut out = self.locks_msg();
        let verb = if on { "mengunci" } else { "membuka kunci" };
        for pid in self.occupants(&room.id) {
            out.push((
                pid,
                ServerMsg::Notice {
                    message: format!("{name} {verb} {}.", room.name),
                },
            ));
        }
        out
    }

    pub(super) fn handle_admin_unlock(&mut self, id: PlayerId, room: &str) -> Outbox {
        if !self.players[&id].info.is_admin {
            return err(id, "khusus admin");
        }
        let Some(lock) = self.locks.remove(room) else {
            return err(id, "Ruangan itu tidak terkunci.");
        };
        let room_name = self
            .world
            .zone(room)
            .map(|z| z.name.clone())
            .unwrap_or_else(|| room.to_string());
        let _ = self.db.audit(
            Some(id),
            "room_force_unlock",
            &format!("{room} (dikunci oleh {})", lock.by_name),
        );
        let mut out = self.locks_msg();
        for pid in self.occupants(room) {
            out.push((
                pid,
                ServerMsg::Notice {
                    message: format!("Admin membuka kunci {room_name}."),
                },
            ));
        }
        out.push((
            id,
            ServerMsg::Notice {
                message: format!("Kunci {room_name} dibuka paksa (tercatat di log)."),
            },
        ));
        out
    }

    /// Ruangan terkunci yang kini kosong dibuka otomatis.
    pub(super) fn release_empty_locks(&mut self) -> Outbox {
        let empty: Vec<String> = self
            .locks
            .keys()
            .filter(|r| self.occupants(r).is_empty())
            .cloned()
            .collect();
        if empty.is_empty() {
            return vec![];
        }
        for r in &empty {
            self.locks.remove(r);
            let _ = self.db.audit(None, "room_auto_unlock", r);
        }
        self.locks_msg()
    }

    /// Ketuk pintu ruangan (sudah lolos cek jarak & batas frekuensi).
    pub(super) fn knock_room(&mut self, id: PlayerId, zone: &Zone, name: String) -> Outbox {
        if !self.locks.contains_key(&zone.id) {
            return vec![(
                id,
                ServerMsg::Notice {
                    message: format!("{} tidak terkunci — masuk saja.", zone.name),
                },
            )];
        }
        let mut out: Outbox = self
            .occupants(&zone.id)
            .into_iter()
            .map(|pid| {
                (
                    pid,
                    ServerMsg::Knock {
                        from: id,
                        name: name.clone(),
                        zone: zone.id.clone(),
                        zone_name: zone.name.clone(),
                    },
                )
            })
            .collect();
        out.push((
            id,
            ServerMsg::Notice {
                message: format!("Ketukan terkirim ke penghuni {}.", zone.name),
            },
        ));
        out
    }
}

#[cfg(test)]
mod tests {
    use super::super::testkit::*;
    use super::*;

    const ROOM: &str = "meeting-besar";
    /// Berdiri di luar pintu Ruang Meeting Besar (pintu di x 6..8, z = 10).
    const OUTSIDE_DOOR: &[(f64, f64)] = &[(48.0, 18.25), (47.5, 11.8), (7.0, 11.8)];
    const BACK_OUT: &[(f64, f64)] = &[(7.0, 11.8), (20.0, 11.8)];

    fn locks_of(out: &Outbox, to: PlayerId) -> Option<Vec<String>> {
        out.iter().rev().find_map(|(t, m)| match m {
            ServerMsg::Locks { locks } if *t == to => {
                Some(locks.iter().map(|l| l.room.clone()).collect())
            }
            _ => None,
        })
    }

    fn knocked(out: &Outbox) -> BTreeSet<PlayerId> {
        out.iter()
            .filter(|(_, m)| matches!(m, ServerMsg::Knock { .. }))
            .map(|(to, _)| *to)
            .collect()
    }

    #[test]
    fn locked_door_blocks_outsiders_and_knock_reaches_all_occupants() {
        let mut t = setup(4);
        t.walk(2, TO_MEETING);
        t.walk(3, TO_MEETING);
        let out = t.send(2, ClientMsg::Lock { on: true });
        // Semua orang (termasuk yang jauh) melihat badge kunci.
        for id in 1..=4 {
            assert_eq!(
                locks_of(&out, id),
                Some(vec![ROOM.to_string()]),
                "pemain {id}"
            );
        }
        assert!(t.h.is_locked(ROOM));

        // Orang luar tertahan di pintu.
        let (_, ok) = t.try_walk(4, TO_MEETING);
        assert!(!ok, "pintu terkunci harus menahan orang luar");
        let (x, z) = t.h.position(4).unwrap();
        assert!(z > 10.0, "tetap di luar, posisi ({x},{z})");

        // Mengetuk dari dekat pintu: kedua penghuni diberi tahu.
        let out = t.send(4, ClientMsg::Knock { zone: ROOM.into() });
        assert_eq!(knocked(&out), BTreeSet::from([2, 3]));
        // Ketukan beruntun dibatasi.
        let out = t.send(4, ClientMsg::Knock { zone: ROOM.into() });
        assert!(knocked(&out).is_empty());

        // Orang luar tidak bisa membuka kunci.
        let out = t.send(4, ClientMsg::Lock { on: false });
        assert!(has_error(&out, 4));
        assert!(t.h.is_locked(ROOM));

        // Penghuni lain (bukan yang mengunci) boleh membuka.
        let out = t.send(3, ClientMsg::Lock { on: false });
        assert_eq!(locks_of(&out, 4), Some(vec![]));
        t.walk(4, &[(7.0, 8.5)]);
    }

    #[test]
    fn occupants_can_always_leave_a_locked_room() {
        let mut t = setup(2);
        t.walk(1, TO_MEETING);
        t.walk(2, TO_MEETING);
        t.send(1, ClientMsg::Lock { on: true });
        t.walk(2, &[(7.0, 11.8)]);
        t.walk(2, BACK_OUT);
        assert!(t.h.is_locked(ROOM), "masih ada penghuni → tetap terkunci");
    }

    #[test]
    fn empty_locked_room_unlocks_itself_also_on_disconnect() {
        let mut t = setup(3);
        t.walk(2, TO_MEETING);
        t.send(2, ClientMsg::Lock { on: true });
        let out = t.walk(2, &[(7.0, 11.8)]);
        assert_eq!(locks_of(&out, 1), Some(vec![]), "kosong → kunci lepas");

        t.walk(2, &[(7.0, 8.5)]);
        t.send(2, ClientMsg::Lock { on: true });
        let out = t.h.leave(2);
        assert_eq!(locks_of(&out, 3), Some(vec![]));
        assert!(!t.h.is_locked(ROOM));
    }

    #[test]
    fn lock_only_inside_lockable_rooms() {
        let mut t = setup(2);
        // Area terbuka.
        let out = t.send(1, ClientMsg::Lock { on: true });
        assert!(has_error(&out, 1));
        // Meja (personal space punya aturan buka/tutup sendiri).
        t.walk(1, TO_DESK_A1);
        let out = t.send(1, ClientMsg::Lock { on: true });
        assert!(has_error(&out, 1));
        // Ruangan tanpa pintu (Area Presentasi) tidak bisa dikunci.
        t.walk(
            2,
            &[
                (48.0, 18.25),
                (47.5, 11.8),
                (12.0, 11.8),
                (12.0, 16.0),
                (9.5, 16.0),
            ],
        );
        let out = t.send(2, ClientMsg::Lock { on: true });
        assert!(has_error(&out, 2));
        assert!(t.h.lock_views().is_empty());
    }

    #[test]
    fn admin_force_unlock_is_logged_and_occupants_told() {
        let mut t = setup(3);
        t.walk(2, TO_MEETING);
        t.send(2, ClientMsg::Lock { on: true });
        // Bukan admin → ditolak.
        let out = t.send(3, ClientMsg::AdminUnlock { room: ROOM.into() });
        assert!(has_error(&out, 3));
        assert!(t.h.is_locked(ROOM));
        // Admin (id 1) dari jauh.
        let out = t.send(1, ClientMsg::AdminUnlock { room: ROOM.into() });
        assert_eq!(locks_of(&out, 3), Some(vec![]));
        assert!(out.iter().any(|(to, m)| *to == 2
            && matches!(m, ServerMsg::Notice { message } if message.contains("Admin"))));
        let log = t.db.recent_audit(20).unwrap();
        assert!(
            log.iter()
                .any(|a| a.action == "room_force_unlock" && a.user_id == Some(1)),
            "{log:?}"
        );
        assert!(
            log.iter()
                .any(|a| a.action == "room_lock" && a.user_id == Some(2))
        );
    }

    #[test]
    fn knock_on_unlocked_room_says_come_in_and_needs_proximity() {
        let mut t = setup(2);
        // Terlalu jauh.
        let out = t.send(2, ClientMsg::Knock { zone: ROOM.into() });
        assert!(has_error(&out, 2));
        t.walk(2, OUTSIDE_DOOR);
        let out = t.send(2, ClientMsg::Knock { zone: ROOM.into() });
        assert!(knocked(&out).is_empty());
        assert!(out.iter().any(|(to, m)| *to == 2
            && matches!(m, ServerMsg::Notice { message } if message.contains("masuk saja"))));
    }

    #[test]
    fn welcome_carries_current_locks() {
        let mut t = setup(2);
        t.walk(2, TO_MEETING);
        t.send(2, ClientMsg::Lock { on: true });
        t.db.create_user("p3", "P3", "h", "{}").unwrap();
        let out = t.h.join(
            JoinInfo {
                id: 3,
                name: "P3".into(),
                avatar: Avatar::default(),
                is_admin: false,
                photo: None,
                body_avatar: None,
                model_avatar: None,
            },
            t.t,
        );
        let welcome = out
            .iter()
            .find_map(|(to, m)| match m {
                ServerMsg::Welcome { locks, .. } if *to == 3 => Some(locks.clone()),
                _ => None,
            })
            .unwrap();
        assert_eq!(welcome.len(), 1);
        assert_eq!(welcome[0].by, 2);
    }
}
