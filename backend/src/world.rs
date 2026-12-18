//! Layout dunia. Definisi dasar dibaca dari `shared/world.json` (ruangan, furnitur,
//! grid meja); server membangkitkan dinding ruangan, pintu, dan meja dari data itu,
//! lalu mengirim layout lengkap ke klien lewat `/api/world`. Jadi satu sumber
//! kebenaran untuk logika space di server dan render di klien.
//!
//! Jumlah meja = baris × kolom grid, disimpan di database dan bisa diubah admin
//! tanpa mengubah kode. ID meja stabil (`desk-r{baris}-c{kolom}`) sehingga claim
//! tetap menempel saat grid diperbesar.

use serde::{Deserialize, Serialize};

/// JSON definisi dunia, ditanam saat kompilasi supaya exe tidak butuh file luar.
pub const WORLD_JSON: &str = include_str!("../../shared/world.json");

const WALL_T: f64 = 0.3;

#[derive(Debug, Clone, Copy, Deserialize, Serialize, PartialEq)]
pub struct Rect {
    pub x: f64,
    pub z: f64,
    pub w: f64,
    pub d: f64,
}

impl Rect {
    /// Titik di dalam persegi (batas kiri/atas inklusif, kanan/bawah eksklusif).
    pub fn contains(&self, x: f64, z: f64) -> bool {
        x >= self.x && x < self.x + self.w && z >= self.z && z < self.z + self.d
    }
    /// Titik benar-benar di dalam (tanpa batas) — dipakai untuk benda padat.
    pub fn contains_strict(&self, x: f64, z: f64) -> bool {
        x > self.x && x < self.x + self.w && z > self.z && z < self.z + self.d
    }
    pub fn overlaps(&self, o: &Rect) -> bool {
        self.x < o.x + o.w && o.x < self.x + self.w && self.z < o.z + o.d && o.z < self.z + self.d
    }
    /// Jarak dari titik ke persegi (0 bila di dalam).
    pub fn distance(&self, x: f64, z: f64) -> f64 {
        let dx = (self.x - x).max(0.0).max(x - (self.x + self.w));
        let dz = (self.z - z).max(0.0).max(z - (self.z + self.d));
        (dx * dx + dz * dz).sqrt()
    }
}

// ---------- Definisi (dari JSON) ----------

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct Bounds {
    pub w: f64,
    pub d: f64,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct Spawn {
    pub x: f64,
    pub z: f64,
    pub jitter: f64,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct Proximity {
    /// Jarak untuk mulai terhubung di area terbuka.
    pub connect: f64,
    /// Jarak untuk putus (lebih besar = histeresis, supaya tidak berkedip).
    pub disconnect: f64,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Movement {
    pub walk_speed: f64,
    pub run_speed: f64,
    pub radius: f64,
    pub send_hz: f64,
    pub bike_speed: f64,
    pub car_speed: f64,
    pub bike_radius: f64,
    pub car_radius: f64,
    /// Jenis furnitur yang bisa dilompati dengan double jump (meja-meja).
    #[serde(default)]
    pub jump_over: Vec<String>,
}

/// Kendaraan terparkir di awal (posisi berikutnya disimpan di memori server).
#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct VehicleDef {
    pub id: String,
    /// "bike" | "car"
    pub kind: String,
    pub x: f64,
    pub z: f64,
    #[serde(default)]
    pub ry: f64,
}

/// Tempat duduk yang dibangkitkan dari furnitur (kursi, bangku, sofa, ...).
/// `ry` = arah hadap avatar saat duduk (konvensi sama dengan avatar: hadap (-sin ry, -cos ry)).
#[derive(Debug, Clone, Serialize)]
pub struct Seat {
    pub id: String,
    pub x: f64,
    pub z: f64,
    pub ry: f64,
    /// Tinggi dudukan (m).
    pub h: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub zone: Option<String>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct WallDef {
    pub x: f64,
    pub z: f64,
    pub w: f64,
    pub d: f64,
    pub style: String,
    pub h: f64,
}

#[derive(Debug, Clone, Deserialize)]
pub struct DoorDef {
    pub side: String,
    pub at: f64,
    pub width: f64,
}

#[derive(Debug, Clone, Deserialize)]
pub struct RoomDef {
    pub id: String,
    pub name: String,
    pub rect: Rect,
    pub style: String,
    pub door: Option<DoorDef>,
    pub lockable: bool,
    #[serde(default)]
    pub floor: Option<String>,
    #[serde(default)]
    pub skip: Vec<String>,
    /// Arena boxing: hanya di sini pemain bisa saling pukul.
    #[serde(default)]
    pub arena: bool,
    /// Tempat main game (lobby game party & papan).
    #[serde(default)]
    pub games: bool,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct Pt {
    pub x: f64,
    pub z: f64,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct Size {
    pub w: f64,
    pub d: f64,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct Offset {
    pub dx: f64,
    pub dz: f64,
    pub w: f64,
    pub d: f64,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeskGrid {
    pub origin: Pt,
    pub pitch: Pt,
    pub zone: Size,
    pub max_rows: u32,
    pub max_cols: u32,
    pub default_rows: u32,
    pub default_cols: u32,
    pub desk: Offset,
    pub chair: Offset,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct Furniture {
    #[serde(rename = "type")]
    pub kind: String,
    pub x: f64,
    pub z: f64,
    pub w: f64,
    pub d: f64,
    #[serde(default)]
    pub collide: bool,
    #[serde(default)]
    pub rot: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub zone: Option<String>,
}

impl Furniture {
    pub fn rect(&self) -> Rect {
        Rect {
            x: self.x,
            z: self.z,
            w: self.w,
            d: self.d,
        }
    }
}

/// Podium pengumuman suara: persegi panggung Area Presentasi di sisi kiri
/// denah. Naik/berdiri di atasnya membuka mode pengumuman suara sekantor
/// (seperti toa, tapi ngomong). `height` = tinggi permukaan podium untuk
/// tampilan avatar di klien.
#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AnnounceSpot {
    pub x: f64,
    pub z: f64,
    pub w: f64,
    pub d: f64,
    #[serde(default)]
    pub height: f64,
    #[serde(default = "default_announce_label")]
    pub label: String,
}

fn default_announce_label() -> String {
    "Podium Area Presentasi".into()
}

impl AnnounceSpot {
    pub fn contains(&self, x: f64, z: f64) -> bool {
        x >= self.x && x <= self.x + self.w && z >= self.z && z <= self.z + self.d
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorldDef {
    pub version: u32,
    pub name: String,
    pub bounds: Bounds,
    pub spawn: Spawn,
    pub proximity: Proximity,
    pub movement: Movement,
    pub statuses: Vec<String>,
    pub emotes: Vec<String>,
    pub outer_walls: Vec<WallDef>,
    pub rooms: Vec<RoomDef>,
    pub desk_grid: DeskGrid,
    pub furniture: Vec<Furniture>,
    #[serde(default)]
    pub vehicles: Vec<VehicleDef>,
    #[serde(default)]
    pub decor: Vec<serde_json::Value>,
    #[serde(default)]
    pub announce_spot: Option<AnnounceSpot>,
}

impl WorldDef {
    pub fn embedded() -> WorldDef {
        serde_json::from_str(WORLD_JSON).expect("shared/world.json tidak valid")
    }
}

// ---------- Layout jadi (dikirim ke klien) ----------

#[derive(Debug, Clone, Copy, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum ZoneKind {
    Room,
    Desk,
}

#[derive(Debug, Clone, Serialize)]
pub struct Zone {
    pub id: String,
    pub kind: ZoneKind,
    pub name: String,
    pub rect: Rect,
    pub lockable: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub door: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub floor: Option<String>,
    /// Posisi grid untuk meja (baris, kolom), dimulai dari 1.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub grid: Option<(u32, u32)>,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub arena: bool,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub games: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct Door {
    pub id: String,
    pub room: String,
    pub rect: Rect,
    pub side: String,
    pub lockable: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct GridState {
    pub rows: u32,
    pub cols: u32,
    #[serde(rename = "maxRows")]
    pub max_rows: u32,
    #[serde(rename = "maxCols")]
    pub max_cols: u32,
}

#[derive(Debug, Clone, Serialize)]
pub struct World {
    pub version: u32,
    pub name: String,
    pub bounds: Bounds,
    pub spawn: Spawn,
    pub proximity: Proximity,
    pub movement: Movement,
    pub statuses: Vec<String>,
    pub emotes: Vec<String>,
    pub zones: Vec<Zone>,
    pub walls: Vec<WallDef>,
    pub doors: Vec<Door>,
    pub furniture: Vec<Furniture>,
    pub decor: Vec<serde_json::Value>,
    pub grid: GridState,
    pub vehicles: Vec<VehicleDef>,
    pub seats: Vec<Seat>,
    #[serde(rename = "announceSpot", skip_serializing_if = "Option::is_none")]
    pub announce_spot: Option<AnnounceSpot>,
    /// Persegi padat (dinding + furnitur yang bertabrakan).
    #[serde(skip)]
    pub solids: Vec<Rect>,
    /// Seperti `solids` tapi tanpa furnitur yang bisa dilompati (meja) —
    /// dipakai saat pemain sedang tinggi di udara (double jump).
    #[serde(skip)]
    pub hard_solids: Vec<Rect>,
    /// Furnitur padat yang bisa dilompati (meja).
    #[serde(skip)]
    pub low_solids: Vec<Rect>,
}

/// Bangkitkan tempat duduk dari furnitur. ID berdasar posisi supaya stabil
/// walau grid meja berubah.
fn seats_for(furniture: &[Furniture]) -> Vec<Seat> {
    let mut out = Vec::new();
    for f in furniture {
        let rot = -f.rot.to_radians();
        let (h, extra_turn) = match f.kind.as_str() {
            "chair" => (0.46, 0.0),
            "stool" => (0.62, 0.0),
            "bench" => (0.49, 0.0),
            // Sofa menghadap +z bila tidak diputar (sandaran di -z); kursi menghadap -z.
            "sofa" => (0.45, std::f64::consts::PI),
            "beanbag" => (0.32, 0.0),
            _ => continue,
        };
        let ry = rot + extra_turn;
        let (cx, cz) = (f.x + f.w / 2.0, f.z + f.d / 2.0);
        // Furnitur panjang (sofa, bangku) punya beberapa dudukan di sepanjang sisi panjangnya.
        let long = f.w.max(f.d);
        let n = if matches!(f.kind.as_str(), "sofa" | "bench") {
            ((long / 1.2).floor() as usize).max(1)
        } else {
            1
        };
        // Sedikit maju ke arah hadap supaya avatar tidak "tenggelam" di sandaran sofa.
        let fwd = if f.kind == "sofa" { 0.15 } else { 0.0 };
        let (fx, fz) = (-ry.sin() * fwd, -ry.cos() * fwd);
        for i in 0..n {
            let off = -long / 2.0 + (i as f64 + 0.5) * long / n as f64;
            let (x, z) = if f.w >= f.d {
                (cx + off, cz)
            } else {
                (cx, cz + off)
            };
            let (x, z) = (x + fx, z + fz);
            out.push(Seat {
                id: format!(
                    "seat-{}-{}",
                    (x * 100.0).round() as i64,
                    (z * 100.0).round() as i64
                ),
                x,
                z,
                ry,
                h,
                zone: None,
            });
        }
    }
    out
}

pub fn desk_id(row: u32, col: u32) -> String {
    format!("desk-r{row}-c{col}")
}

fn wall_height(style: &str) -> f64 {
    match style {
        "half" => 1.1,
        "ring" => 1.0,
        _ => 2.4,
    }
}

/// Bangkitkan dinding sebuah ruangan (dengan celah pintu) + rect pintu.
fn room_walls(room: &RoomDef, bounds: &Bounds) -> (Vec<WallDef>, Option<Door>) {
    let mut walls = Vec::new();
    let mut door = None;
    if room.style == "none" {
        return (walls, None);
    }
    let r = room.rect;
    let h = wall_height(&room.style);
    let eps = 1e-6;
    for side in ["N", "S", "W", "E"] {
        if room.skip.iter().any(|s| s == side) {
            continue;
        }
        // Sisi yang menempel batas dunia sudah tertutup dinding luar.
        let on_boundary = match side {
            "N" => r.z.abs() < eps,
            "S" => (r.z + r.d - bounds.d).abs() < eps,
            "W" => r.x.abs() < eps,
            _ => (r.x + r.w - bounds.w).abs() < eps,
        };
        if on_boundary {
            continue;
        }
        let horizontal = side == "N" || side == "S";
        // Garis tepi dan rentang sepanjang sisi (diperpanjang setengah tebal di ujung).
        let line = match side {
            "N" => r.z,
            "S" => r.z + r.d,
            "W" => r.x,
            _ => r.x + r.w,
        };
        let (start, end) = if horizontal {
            (r.x - WALL_T / 2.0, r.x + r.w + WALL_T / 2.0)
        } else {
            (r.z - WALL_T / 2.0, r.z + r.d + WALL_T / 2.0)
        };
        let mk = |a: f64, b: f64| -> Rect {
            if horizontal {
                Rect {
                    x: a,
                    z: line - WALL_T / 2.0,
                    w: b - a,
                    d: WALL_T,
                }
            } else {
                Rect {
                    x: line - WALL_T / 2.0,
                    z: a,
                    w: WALL_T,
                    d: b - a,
                }
            }
        };
        let gap = room.door.as_ref().filter(|d| d.side == side).map(|d| {
            let c = if horizontal { r.x + d.at } else { r.z + d.at };
            (c - d.width / 2.0, c + d.width / 2.0)
        });
        let segments = match gap {
            Some((g0, g1)) => {
                door = Some(Door {
                    id: format!("door-{}", room.id),
                    room: room.id.clone(),
                    rect: mk(g0, g1),
                    side: side.to_string(),
                    lockable: room.lockable,
                });
                vec![(start, g0), (g1, end)]
            }
            None => vec![(start, end)],
        };
        for (a, b) in segments {
            if b - a > 0.01 {
                let rr = mk(a, b);
                walls.push(WallDef {
                    x: rr.x,
                    z: rr.z,
                    w: rr.w,
                    d: rr.d,
                    style: room.style.clone(),
                    h,
                });
            }
        }
    }
    (walls, door)
}

impl World {
    /// Layout dengan grid meja default (dipakai tes dan saat DB belum punya setelan).
    pub fn load_embedded() -> World {
        let def = WorldDef::embedded();
        let (r, c) = (def.desk_grid.default_rows, def.desk_grid.default_cols);
        World::build(&def, r, c)
    }

    /// Bangun layout lengkap dari definisi + jumlah baris/kolom meja.
    pub fn build(def: &WorldDef, rows: u32, cols: u32) -> World {
        let g = &def.desk_grid;
        let rows = rows.clamp(1, g.max_rows);
        let cols = cols.clamp(1, g.max_cols);
        let mut zones = Vec::new();
        let mut walls = def.outer_walls.clone();
        let mut doors = Vec::new();
        for room in &def.rooms {
            let (w, d) = room_walls(room, &def.bounds);
            walls.extend(w);
            zones.push(Zone {
                id: room.id.clone(),
                kind: ZoneKind::Room,
                name: room.name.clone(),
                rect: room.rect,
                lockable: room.lockable,
                door: d.as_ref().map(|d| d.id.clone()),
                floor: room.floor.clone(),
                grid: None,
                arena: room.arena,
                games: room.games,
            });
            doors.extend(d);
        }
        let mut furniture = def.furniture.clone();
        for row in 1..=rows {
            for col in 1..=cols {
                let zx = g.origin.x + (col - 1) as f64 * g.pitch.x;
                let zz = g.origin.z + (row - 1) as f64 * g.pitch.z;
                let id = desk_id(row, col);
                zones.push(Zone {
                    id: id.clone(),
                    kind: ZoneKind::Desk,
                    name: format!("Meja {}{col}", (b'A' + (row - 1) as u8) as char),
                    rect: Rect {
                        x: zx,
                        z: zz,
                        w: g.zone.w,
                        d: g.zone.d,
                    },
                    lockable: false,
                    door: None,
                    floor: None,
                    grid: Some((row, col)),
                    arena: false,
                    games: false,
                });
                furniture.push(Furniture {
                    kind: "desk".into(),
                    x: zx + g.desk.dx,
                    z: zz + g.desk.dz,
                    w: g.desk.w,
                    d: g.desk.d,
                    collide: true,
                    rot: 0.0,
                    zone: Some(id.clone()),
                });
                furniture.push(Furniture {
                    kind: "chair".into(),
                    x: zx + g.chair.dx,
                    z: zz + g.chair.dz,
                    w: g.chair.w,
                    d: g.chair.d,
                    collide: false,
                    rot: 0.0,
                    zone: Some(id),
                });
            }
        }
        let wall_rects: Vec<Rect> = walls
            .iter()
            .map(|r| Rect {
                x: r.x,
                z: r.z,
                w: r.w,
                d: r.d,
            })
            .collect();
        let jumpable = |f: &Furniture| def.movement.jump_over.contains(&f.kind);
        let low_solids: Vec<Rect> = furniture
            .iter()
            .filter(|f| f.collide && jumpable(f))
            .map(Furniture::rect)
            .collect();
        let hard_solids: Vec<Rect> = wall_rects
            .iter()
            .copied()
            .chain(
                furniture
                    .iter()
                    .filter(|f| f.collide && !jumpable(f))
                    .map(Furniture::rect),
            )
            .collect();
        let solids = hard_solids
            .iter()
            .chain(low_solids.iter())
            .copied()
            .collect();
        let mut seats = seats_for(&furniture);
        for st in &mut seats {
            st.zone = zones
                .iter()
                .find(|z| z.rect.contains(st.x, st.z))
                .map(|z| z.id.clone());
        }
        World {
            version: def.version,
            name: def.name.clone(),
            bounds: def.bounds.clone(),
            spawn: def.spawn.clone(),
            proximity: def.proximity.clone(),
            movement: def.movement.clone(),
            statuses: def.statuses.clone(),
            emotes: def.emotes.clone(),
            zones,
            walls,
            doors,
            furniture,
            decor: def.decor.clone(),
            grid: GridState {
                rows,
                cols,
                max_rows: g.max_rows,
                max_cols: g.max_cols,
            },
            vehicles: def.vehicles.clone(),
            seats,
            announce_spot: def.announce_spot.clone(),
            solids,
            hard_solids,
            low_solids,
        }
    }

    /// Zona arena boxing (kalau ada) yang berisi titik ini.
    pub fn arena_at(&self, x: f64, z: f64) -> Option<&Zone> {
        self.zone_at(x, z).filter(|z| z.arena)
    }

    /// Seperti `segment_blocked`, tapi furnitur yang bisa dilompati diabaikan.
    pub fn segment_blocked_hard(&self, ax: f64, az: f64, bx: f64, bz: f64, extra: &[Rect]) -> bool {
        let dist = ((bx - ax).powi(2) + (bz - az).powi(2)).sqrt();
        let steps = (dist / 0.05).ceil().max(1.0) as usize;
        (0..=steps).any(|i| {
            let t = i as f64 / steps as f64;
            let (x, z) = (ax + (bx - ax) * t, az + (bz - az) * t);
            self.hard_solids
                .iter()
                .chain(extra.iter())
                .any(|r| r.contains_strict(x, z))
        })
    }

    pub fn seat(&self, id: &str) -> Option<&Seat> {
        self.seats.iter().find(|s| s.id == id)
    }

    /// Zona (ruangan/meja) yang berisi titik ini. Zona tidak tumpang tindih (dites).
    pub fn zone_at(&self, x: f64, z: f64) -> Option<&Zone> {
        self.zones.iter().find(|zn| zn.rect.contains(x, z))
    }

    pub fn zone(&self, id: &str) -> Option<&Zone> {
        self.zones.iter().find(|z| z.id == id)
    }

    pub fn desk_ids(&self) -> impl Iterator<Item = &str> {
        self.zones
            .iter()
            .filter(|z| z.kind == ZoneKind::Desk)
            .map(|z| z.id.as_str())
    }

    pub fn in_bounds(&self, x: f64, z: f64) -> bool {
        x.is_finite()
            && z.is_finite()
            && x >= 0.0
            && z >= 0.0
            && x <= self.bounds.w
            && z <= self.bounds.d
    }

    /// Apakah titik berada di dalam benda padat. `extra` = penghalang dinamis
    /// (meja tertutup milik orang lain; pintu terkunci pada Tahap 2).
    pub fn is_blocked(&self, x: f64, z: f64, extra: &[Rect]) -> bool {
        self.solids
            .iter()
            .chain(extra.iter())
            .any(|r| r.contains_strict(x, z))
    }

    /// Apakah lintasan lurus a→b menembus benda padat (dicek per 0,05 m) —
    /// mencegah "melompati" kaca/meja dengan satu pesan gerak.
    pub fn segment_blocked(&self, ax: f64, az: f64, bx: f64, bz: f64, extra: &[Rect]) -> bool {
        let dist = ((bx - ax).powi(2) + (bz - az).powi(2)).sqrt();
        let steps = (dist / 0.05).ceil().max(1.0) as usize;
        (0..=steps).any(|i| {
            let t = i as f64 / steps as f64;
            self.is_blocked(ax + (bx - ax) * t, az + (bz - az) * t, extra)
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn check_layout(w: &World) {
        for (i, a) in w.zones.iter().enumerate() {
            let r = a.rect;
            assert!(
                r.x >= 0.0 && r.z >= 0.0 && r.x + r.w <= w.bounds.w && r.z + r.d <= w.bounds.d,
                "{} keluar batas",
                a.id
            );
            for b in w.zones.iter().skip(i + 1) {
                assert!(
                    !r.overlaps(&b.rect),
                    "zona {} dan {} tumpang tindih",
                    a.id,
                    b.id
                );
            }
        }
        // Furnitur padat tidak boleh menutup celah pintu.
        for d in &w.doors {
            let (cx, cz) = (d.rect.x + d.rect.w / 2.0, d.rect.z + d.rect.d / 2.0);
            assert!(!w.is_blocked(cx, cz, &[]), "pintu {} tertutup", d.id);
        }
        // Tiap meja: titik masuk di tepi selatan zona bisa dilalui dari lorong.
        for z in w.zones.iter().filter(|z| z.kind == ZoneKind::Desk) {
            let (x, zz) = (z.rect.x + 0.6, z.rect.z + z.rect.d - 0.2);
            assert!(!w.is_blocked(x, zz, &[]), "pintu masuk {} terhalang", z.id);
            assert!(
                !w.is_blocked(x, zz + 0.6, &[]),
                "lorong depan {} terhalang",
                z.id
            );
        }
        let s = &w.spawn;
        for (dx, dz) in [
            (0.0, 0.0),
            (s.jitter, s.jitter),
            (-s.jitter, -s.jitter),
            (s.jitter, -s.jitter),
            (-s.jitter, s.jitter),
        ] {
            let (x, z) = (s.x + dx, s.z + dz);
            assert!(
                w.in_bounds(x, z) && !w.is_blocked(x, z, &[]),
                "spawn terhalang di {x},{z}"
            );
            assert!(w.zone_at(x, z).is_none(), "spawn harus di area terbuka");
        }
    }

    #[test]
    fn default_layout_is_valid() {
        let w = World::load_embedded();
        assert_eq!(w.desk_ids().count(), 12, "default 12 meja");
        check_layout(&w);
    }

    #[test]
    fn every_grid_size_is_valid() {
        // Admin bisa memilih ukuran grid apa pun dalam batas; semuanya harus tetap sah.
        let def = WorldDef::embedded();
        for r in 1..=def.desk_grid.max_rows {
            for c in 1..=def.desk_grid.max_cols {
                let w = World::build(&def, r, c);
                assert_eq!(w.desk_ids().count() as u32, r * c);
                check_layout(&w);
            }
        }
    }

    #[test]
    fn grid_is_clamped() {
        let def = WorldDef::embedded();
        let w = World::build(&def, 99, 0);
        assert_eq!((w.grid.rows, w.grid.cols), (def.desk_grid.max_rows, 1));
    }

    #[test]
    fn desk_ids_stable_when_grid_grows() {
        let def = WorldDef::embedded();
        let small = World::build(&def, 2, 2);
        let big = World::build(&def, 4, 6);
        for id in small.desk_ids() {
            let a = small.zone(id).unwrap().rect;
            let b = big.zone(id).unwrap().rect;
            assert_eq!(a, b, "meja {id} tidak boleh pindah saat grid membesar");
        }
    }

    #[test]
    fn required_shared_rooms_exist() {
        let w = World::load_embedded();
        for id in [
            "meeting-besar",
            "meeting-kecil",
            "focus-1",
            "focus-2",
            "pantry",
            "lounge",
            "game",
            "presentasi",
            "santai",
        ] {
            let z = w
                .zone(id)
                .unwrap_or_else(|| panic!("ruangan {id} tidak ada"));
            assert_eq!(z.kind, ZoneKind::Room);
        }
        // Lounge dan Area Presentasi terbuka tanpa pintu dan tidak bisa dikunci.
        assert!(!w.zone("lounge").unwrap().lockable && w.zone("lounge").unwrap().door.is_none());
        assert!(!w.zone("presentasi").unwrap().lockable);
        // Ruangan berpintu bisa dikunci dan punya rect pintu.
        for z in w.zones.iter().filter(|z| z.lockable) {
            assert!(
                w.doors.iter().any(|d| d.room == z.id),
                "{} lockable tanpa pintu",
                z.id
            );
        }
    }

    #[test]
    fn glass_meeting_wall_is_solid_and_door_is_the_only_way_in() {
        let w = World::load_embedded();
        // Kaca selatan Ruang Meeting Besar di z=10; pintu di x 6..8.
        assert!(w.is_blocked(3.0, 10.0, &[]));
        assert!(w.segment_blocked(3.0, 10.6, 3.0, 9.4, &[]), "menembus kaca");
        assert!(!w.segment_blocked(7.0, 10.6, 7.0, 9.4, &[]), "lewat pintu");
        // Penghalang dinamis (pintu terkunci) ikut dihitung.
        let door = w
            .doors
            .iter()
            .find(|d| d.room == "meeting-besar")
            .unwrap()
            .rect;
        assert!(w.segment_blocked(7.0, 10.6, 7.0, 9.4, &[door]));
    }

    #[test]
    fn seats_generated_with_correct_facing() {
        let w = World::load_embedded();
        // Kursi meja (rot 0) menghadap meja di utara (-z) → ry 0, dan ada di zona meja.
        let desk = w.zones.iter().find(|z| z.kind == ZoneKind::Desk).unwrap();
        let chair = w
            .seats
            .iter()
            .find(|s| s.zone.as_deref() == Some(desk.id.as_str()))
            .expect("kursi meja");
        assert!(chair.ry.abs() < 1e-9);
        // Sofa di Lounge menghadap +z (ry = π) dan punya beberapa dudukan.
        let lounge: Vec<_> = w
            .seats
            .iter()
            .filter(|s| s.zone.as_deref() == Some("lounge"))
            .collect();
        assert!(lounge.len() >= 6, "sofa lounge: {}", lounge.len());
        // Bangku Area Presentasi menghadap panggung di barat (-x) → ry = π/2.
        let bench = w
            .seats
            .iter()
            .find(|s| s.zone.as_deref() == Some("presentasi"))
            .unwrap();
        assert!(
            (bench.ry - std::f64::consts::FRAC_PI_2).abs() < 1e-9,
            "ry bangku {}",
            bench.ry
        );
        // ID unik.
        let mut ids: Vec<_> = w.seats.iter().map(|s| s.id.clone()).collect();
        ids.sort();
        let n = ids.len();
        ids.dedup();
        assert_eq!(n, ids.len());
    }

    #[test]
    fn vehicles_parked_in_open_area() {
        let def = WorldDef::embedded();
        assert!(
            def.vehicles.iter().any(|v| v.kind == "bike")
                && def.vehicles.iter().any(|v| v.kind == "car")
        );
        for r in 1..=def.desk_grid.max_rows {
            for c in 1..=def.desk_grid.max_cols {
                let w = World::build(&def, r, c);
                for v in &w.vehicles {
                    assert!(
                        w.zone_at(v.x, v.z).is_none(),
                        "{} harus di area terbuka",
                        v.id
                    );
                    let rad = if v.kind == "car" {
                        w.movement.car_radius
                    } else {
                        w.movement.bike_radius
                    };
                    for (dx, dz) in [(0.0, 0.0), (rad, 0.0), (-rad, 0.0), (0.0, rad), (0.0, -rad)] {
                        assert!(!w.is_blocked(v.x + dx, v.z + dz, &[]), "{} terhalang", v.id);
                    }
                }
            }
        }
    }

    #[test]
    fn desks_and_big_furniture_are_solid() {
        let w = World::load_embedded();
        let desk = w.furniture.iter().find(|f| f.kind == "desk").unwrap();
        assert!(w.is_blocked(desk.x + desk.w / 2.0, desk.z + desk.d / 2.0, &[]));
        for kind in ["sofa", "counter", "meeting-table"] {
            let f = w.furniture.iter().find(|f| f.kind == kind).unwrap();
            assert!(f.collide, "{kind} harus padat");
            assert!(w.is_blocked(f.x + f.w / 2.0, f.z + f.d / 2.0, &[]));
        }
    }

    #[test]
    fn arena_and_game_corner_exist_and_desks_are_jumpable() {
        let w = World::load_embedded();
        let arena = w.zones.iter().find(|z| z.arena).expect("arena boxing");
        assert!(!arena.lockable, "arena terbuka (tanpa kunci)");
        assert!(w.zones.iter().any(|z| z.games && z.id == "game"));
        // Tali ring padat (dinding keras), kecuali celah masuk.
        let r = arena.rect;
        assert!(w.segment_blocked_hard(r.x + 1.0, r.z - 0.6, r.x + 1.0, r.z + 0.6, &[]));
        let door = w.doors.iter().find(|d| d.room == arena.id).unwrap();
        let cx = door.rect.x + door.rect.w / 2.0;
        assert!(!w.segment_blocked(cx, r.z - 0.6, cx, r.z + 0.6, &[]));
        // Meja hanya ada di daftar "bisa dilompati"; dinding tidak.
        let desk = w
            .furniture
            .iter()
            .find(|f| f.kind == "desk")
            .unwrap()
            .rect();
        assert!(w.low_solids.contains(&desk));
        assert!(!w.hard_solids.contains(&desk));
        let (cx, cz) = (desk.x + desk.w / 2.0, desk.z + desk.d / 2.0);
        assert!(w.is_blocked(cx, cz, &[]));
        assert!(!w.segment_blocked_hard(cx, desk.z - 0.5, cx, desk.z + desk.d + 0.5, &[]));
        assert!(w.solids.len() == w.hard_solids.len() + w.low_solids.len());
    }

    #[test]
    fn announce_spot_is_presentation_stage_and_walkable() {
        let w = World::load_embedded();
        let spot = w.announce_spot.as_ref().expect("podium pengumuman");
        assert_eq!(spot.label, "Podium Area Presentasi");
        let stage = w.furniture.iter().find(|f| f.kind == "stage").unwrap();
        assert!(!stage.collide, "podium harus bisa dinaiki");
        // Zona pengumuman = persegi podium persis.
        assert_eq!(
            (spot.x, spot.z, spot.w, spot.d),
            (stage.x, stage.z, stage.w, stage.d)
        );
        let (cx, cz) = (stage.x + stage.w / 2.0, stage.z + stage.d / 2.0);
        assert!(spot.contains(cx, cz));
        assert!(!w.is_blocked(cx, cz, &[]), "tengah podium tidak terhalang");
        // Lingkaran lama dekat spawn bukan lagi zona pengumuman.
        assert!(!spot.contains(52.5, 24.5));
        assert!(!spot.contains(w.spawn.x, w.spawn.z));
        // Klien membaca `announceSpot` (camelCase) dari layout dunia.
        let json = serde_json::to_value(&w).unwrap();
        assert_eq!(json["announceSpot"]["label"], "Podium Area Presentasi");
        assert_eq!(json["announceSpot"]["w"], 2.6);
    }

    #[test]
    fn zone_lookup() {
        let w = World::load_embedded();
        assert_eq!(w.zone_at(7.0, 8.0).unwrap().id, "meeting-besar");
        assert_eq!(w.zone_at(14.0, 17.0).unwrap().id, desk_id(1, 1));
        assert!(w.zone_at(54.0, 20.0).is_none());
    }
}
