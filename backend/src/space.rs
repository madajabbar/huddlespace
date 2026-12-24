//! Model space: siapa terhubung dengan siapa. Ini logika inti produk, murni
//! (tanpa I/O) supaya bisa dites menyeluruh.
//!
//! Aturan:
//! 1. Personal space (meja): hanya orang di meja yang sama yang terhubung.
//! 2. Ruangan bersama: hanya penghuni ruangan yang sama yang terhubung.
//! 3. Area terbuka: hanya yang berdekatan (radius proximity, dengan histeresis).
//!
//! Orang di zona berbeda (atau satu di zona, satu di area terbuka) tidak pernah
//! terhubung, sedekat apa pun posisinya — dinding/garis zona adalah batas privasi.

use std::collections::{BTreeMap, BTreeSet};

use serde::Serialize;

use crate::world::{World, ZoneKind};

pub type PlayerId = i64;

/// Space tempat seseorang berada.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub enum Space {
    Zone(String),
    Open,
}

/// Info space untuk dikirim ke klien.
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct SpaceInfo {
    /// "desk" | "room" | "open"
    pub kind: &'static str,
    pub id: Option<String>,
    pub name: String,
    /// Ruangan ini bisa dikunci (Tahap 2). Selalu false untuk meja / area terbuka.
    pub lockable: bool,
}

pub fn space_at(world: &World, x: f64, z: f64) -> Space {
    match world.zone_at(x, z) {
        Some(zone) => Space::Zone(zone.id.clone()),
        None => Space::Open,
    }
}

pub fn space_info(world: &World, space: &Space) -> SpaceInfo {
    match space {
        Space::Open => SpaceInfo {
            kind: "open",
            id: None,
            name: "Area terbuka".into(),
            lockable: false,
        },
        Space::Zone(id) => match world.zone(id) {
            Some(z) => SpaceInfo {
                kind: match z.kind {
                    ZoneKind::Desk => "desk",
                    ZoneKind::Room => "room",
                },
                id: Some(z.id.clone()),
                name: z.name.clone(),
                lockable: z.lockable,
            },
            None => SpaceInfo {
                kind: "open",
                id: None,
                name: "Area terbuka".into(),
                lockable: false,
            },
        },
    }
}

/// Posisi + space satu pemain, masukan untuk perhitungan koneksi.
#[derive(Debug, Clone)]
pub struct Placement {
    pub id: PlayerId,
    pub x: f64,
    pub z: f64,
    pub space: Space,
}

/// Pasangan terurut (id kecil, id besar).
pub type Link = (PlayerId, PlayerId);

pub fn link(a: PlayerId, b: PlayerId) -> Link {
    if a < b { (a, b) } else { (b, a) }
}

/// Apakah a dan b terhubung. `was_linked` dipakai untuk histeresis area terbuka.
pub fn linked(world: &World, a: &Placement, b: &Placement, was_linked: bool) -> bool {
    if a.id == b.id {
        return false;
    }
    match (&a.space, &b.space) {
        (Space::Zone(za), Space::Zone(zb)) => za == zb,
        (Space::Open, Space::Open) => {
            let d = ((a.x - b.x).powi(2) + (a.z - b.z).powi(2)).sqrt();
            d <= world.proximity.connect || (was_linked && d <= world.proximity.disconnect)
        }
        _ => false,
    }
}

/// Hitung seluruh koneksi dari posisi semua pemain + koneksi sebelumnya.
pub fn compute_links(
    world: &World,
    players: &[Placement],
    prev: &BTreeSet<Link>,
) -> BTreeSet<Link> {
    let mut out = BTreeSet::new();
    for (i, a) in players.iter().enumerate() {
        for b in players.iter().skip(i + 1) {
            let l = link(a.id, b.id);
            if linked(world, a, b, prev.contains(&l)) {
                out.insert(l);
            }
        }
    }
    out
}

/// Perbarui hanya link yang melibatkan `changed`; link pasangan lain tidak
/// disentuh. Hasilnya sama dengan `compute_links` penuh bila hanya pemain itu
/// yang berpindah/berubah space, tetapi biayanya O(N), bukan O(N^2).
pub fn update_links_for(
    world: &World,
    changed: &Placement,
    others: &[Placement],
    prev: &BTreeSet<Link>,
) -> BTreeSet<Link> {
    let mut out: BTreeSet<Link> = prev
        .iter()
        .copied()
        .filter(|(a, b)| *a != changed.id && *b != changed.id)
        .collect();
    for other in others {
        if other.id == changed.id {
            continue;
        }
        let l = link(changed.id, other.id);
        if linked(world, changed, other, prev.contains(&l)) {
            out.insert(l);
        }
    }
    out
}

/// Daftar teman terhubung per pemain.
pub fn peers_of(
    links: &BTreeSet<Link>,
    ids: impl IntoIterator<Item = PlayerId>,
) -> BTreeMap<PlayerId, BTreeSet<PlayerId>> {
    let mut m: BTreeMap<PlayerId, BTreeSet<PlayerId>> =
        ids.into_iter().map(|i| (i, BTreeSet::new())).collect();
    for &(a, b) in links {
        m.entry(a).or_default().insert(b);
        m.entry(b).or_default().insert(a);
    }
    m
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::world::desk_id;

    fn w() -> World {
        World::load_embedded()
    }

    fn p(world: &World, id: PlayerId, x: f64, z: f64) -> Placement {
        Placement {
            id,
            x,
            z,
            space: space_at(world, x, z),
        }
    }

    fn links(world: &World, ps: &[Placement]) -> BTreeSet<Link> {
        compute_links(world, ps, &BTreeSet::new())
    }

    fn desk(r: u32, c: u32) -> Space {
        Space::Zone(desk_id(r, c))
    }

    // Meja baris 1 kolom 1: x 13..18, z 13.5..17.5. Kolom 2: x 19..24.

    // --- Personal space (meja) ---

    #[test]
    fn alone_at_own_desk_connects_to_nobody() {
        let world = w();
        // Satu orang di meja, satu lagi di lorong tepat di luar garis meja.
        let ps = [p(&world, 1, 15.0, 17.0), p(&world, 2, 15.0, 17.8)];
        assert_eq!(ps[0].space, desk(1, 1));
        assert_eq!(ps[1].space, Space::Open);
        assert!(
            links(&world, &ps).is_empty(),
            "jarak 0,8 m tapi beda space: tidak boleh terhubung"
        );
    }

    #[test]
    fn same_desk_connects() {
        let world = w();
        let ps = [p(&world, 1, 13.2, 17.2), p(&world, 2, 17.8, 13.7)];
        assert_eq!(links(&world, &ps), BTreeSet::from([(1, 2)]));
    }

    #[test]
    fn neighbouring_desks_do_not_connect() {
        let world = w();
        // Meja kolom 1 berakhir di x=18, kolom 2 mulai di x=19 → jarak 1,2 m.
        let ps = [p(&world, 1, 17.9, 16.0), p(&world, 2, 19.1, 16.0)];
        assert_eq!(ps[0].space, desk(1, 1));
        assert_eq!(ps[1].space, desk(1, 2));
        assert!(links(&world, &ps).is_empty());
    }

    // --- Ruangan bersama ---

    #[test]
    fn room_occupants_all_connect_regardless_of_distance() {
        let world = w();
        let ps = [
            p(&world, 1, 1.0, 1.0),
            p(&world, 2, 13.0, 9.0),
            p(&world, 3, 7.0, 8.5),
        ];
        assert!(
            ps.iter()
                .all(|x| x.space == Space::Zone("meeting-besar".into()))
        );
        assert_eq!(links(&world, &ps), BTreeSet::from([(1, 2), (1, 3), (2, 3)]));
    }

    #[test]
    fn outside_room_does_not_hear_inside_and_vice_versa() {
        let world = w();
        // Di dalam meeting dekat pintu (z 9.7) vs di luar pintu (z 10.5): 0,8 m.
        let ps = [p(&world, 1, 7.0, 9.7), p(&world, 2, 7.0, 10.5)];
        assert_eq!(ps[0].space, Space::Zone("meeting-besar".into()));
        assert_eq!(ps[1].space, Space::Open);
        assert!(links(&world, &ps).is_empty());
    }

    #[test]
    fn different_rooms_do_not_connect() {
        let world = w();
        // Bilik Fokus 1 dan 2 bersebelahan.
        let ps = [p(&world, 1, 26.7, 3.0), p(&world, 2, 27.3, 3.0)];
        assert!(links(&world, &ps).is_empty());
    }

    #[test]
    fn open_shared_areas_without_doors_are_still_scoped() {
        let world = w();
        // Lounge tidak berpintu, tapi tetap space bersama: orang di luar garis tidak terhubung.
        let ps = [
            p(&world, 1, 11.5, 36.0),
            p(&world, 2, 12.5, 36.0),
            p(&world, 3, 2.0, 37.0),
        ];
        assert_eq!(ps[0].space, Space::Zone("lounge".into()));
        assert_eq!(ps[1].space, Space::Open);
        assert_eq!(links(&world, &ps), BTreeSet::from([(1, 3)]));
    }

    #[test]
    fn room_and_desk_do_not_connect() {
        let world = w();
        let ps = [p(&world, 1, 10.5, 20.0), p(&world, 2, 13.5, 20.0)];
        assert_eq!(ps[0].space, Space::Zone("presentasi".into()));
        assert_eq!(ps[1].space, desk(2, 1));
        assert!(links(&world, &ps).is_empty());
    }

    // --- Area terbuka (proximity) ---

    #[test]
    fn open_area_connects_within_radius_only() {
        let world = w();
        let near = [p(&world, 1, 53.0, 20.0), p(&world, 2, 55.0, 20.0)];
        assert_eq!(links(&world, &near), BTreeSet::from([(1, 2)]));
        let far = [
            p(&world, 1, 52.0, 20.0),
            p(&world, 2, 52.0 + world.proximity.connect + 0.5, 20.0),
        ];
        assert!(links(&world, &far).is_empty());
    }

    #[test]
    fn open_area_is_not_transitive() {
        let world = w();
        // A–B 3 m, B–C 3 m, A–C 4,24 m: A dan C tidak terhubung.
        let ps = [
            p(&world, 1, 51.0, 20.0),
            p(&world, 2, 54.0, 20.0),
            p(&world, 3, 54.0, 17.0),
        ];
        assert!(ps.iter().all(|x| x.space == Space::Open));
        let l = links(&world, &ps);
        assert!(l.contains(&(1, 2)) && l.contains(&(2, 3)));
        assert!(!l.contains(&(1, 3)));
    }

    #[test]
    fn open_area_hysteresis() {
        let world = w();
        let between = (world.proximity.connect + world.proximity.disconnect) / 2.0;
        let ps = [p(&world, 1, 51.0, 20.0), p(&world, 2, 51.0 + between, 20.0)];
        // Belum terhubung: jarak di antara connect dan disconnect → tetap tidak terhubung.
        assert!(compute_links(&world, &ps, &BTreeSet::new()).is_empty());
        // Sudah terhubung: jarak sama → tetap terhubung (tidak berkedip).
        let prev = BTreeSet::from([(1, 2)]);
        assert_eq!(compute_links(&world, &ps, &prev), prev);
        // Melewati disconnect → putus.
        let ps2 = [
            p(&world, 1, 51.0, 20.0),
            p(&world, 2, 51.0 + world.proximity.disconnect + 0.1, 20.0),
        ];
        assert!(compute_links(&world, &ps2, &prev).is_empty());
    }

    #[test]
    fn hysteresis_does_not_leak_across_zone_boundary() {
        let world = w();
        // Sebelumnya terhubung di area terbuka; lalu satu masuk meja → putus segera.
        let prev = BTreeSet::from([(1, 2)]);
        let ps = [p(&world, 1, 15.0, 18.2), p(&world, 2, 15.0, 17.2)];
        assert_eq!(ps[1].space, desk(1, 1));
        assert!(compute_links(&world, &ps, &prev).is_empty());
    }

    #[test]
    fn walking_into_desk_joins_its_occupant() {
        let world = w();
        // Pemilik di meja; tamu mendekat dari lorong lalu masuk garis meja.
        let owner = p(&world, 1, 15.0, 16.5);
        let guest_outside = p(&world, 2, 15.0, 18.0);
        let l1 = links(&world, &[owner.clone(), guest_outside]);
        assert!(l1.is_empty());
        let guest_inside = p(&world, 2, 15.0, 17.2);
        let l2 = compute_links(&world, &[owner, guest_inside], &l1);
        assert_eq!(l2, BTreeSet::from([(1, 2)]));
    }

    #[test]
    fn incremental_update_matches_full_compute() {
        let world = w();
        // Tiga orang berdekatan di area terbuka + satu di meja.
        let mut ps = vec![
            p(&world, 1, 51.0, 20.0),
            p(&world, 2, 54.0, 20.0),
            p(&world, 3, 54.0, 17.0),
            p(&world, 4, 15.0, 16.5),
        ];
        let prev = compute_links(&world, &ps, &BTreeSet::new());
        // Pemain 1 menjauh: link 1-2 dan 1-3 putus, link 2-3 tetap.
        ps[0] = p(&world, 1, 58.0, 40.0);
        let inc = update_links_for(&world, &ps[0], &ps[1..], &prev);
        assert_eq!(inc, compute_links(&world, &ps, &prev));
        assert!(inc.contains(&(2, 3)));
        // Pemain 1 masuk meja pemain 4: link baru hanya 1-4.
        ps[0] = p(&world, 1, 15.5, 16.5);
        let inc = update_links_for(&world, &ps[0], &ps[1..], &inc);
        assert_eq!(inc, compute_links(&world, &ps, &prev));
        assert!(inc.contains(&(1, 4)));
    }

    #[test]
    fn peers_map() {
        let l = BTreeSet::from([(1, 2), (2, 3)]);
        let m = peers_of(&l, [1, 2, 3, 4]);
        assert_eq!(m[&1], BTreeSet::from([2]));
        assert_eq!(m[&2], BTreeSet::from([1, 3]));
        assert!(m[&4].is_empty());
    }

    #[test]
    fn space_info_labels() {
        let world = w();
        assert_eq!(space_info(&world, &Space::Open).kind, "open");
        let d = space_info(&world, &desk(1, 3));
        assert_eq!((d.kind, d.name.as_str()), ("desk", "Meja A3"));
        let r = space_info(&world, &Space::Zone("pantry".into()));
        assert_eq!((r.kind, r.name.as_str()), ("room", "Pantry"));
    }
}
