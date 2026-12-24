//! State presence di server: posisi, status, animasi, space, koneksi, cakupan
//! chat, dan claim meja. Setiap operasi mengembalikan daftar pesan keluar
//! `(penerima, pesan)` — lapisan WebSocket hanya mengirimkannya. Tidak ada
//! socket di sini, jadi seluruh aturan bisa dites langsung.

use std::{
    collections::{BTreeMap, BTreeSet, HashMap, VecDeque},
    sync::Arc,
    time::{Duration, Instant},
};

use crate::{
    avatar::Avatar,
    db::{Db, now_secs},
    protocol::{
        ClaimView, ClientMsg, FighterView, GamePlayerView, LockView, PlayerView, RollView,
        ServerMsg, SessionView, ShareView, ToaView, VehicleView,
    },
    space::{self, Link, Placement, PlayerId, Space},
    world::{Rect, World, WorldDef, Zone, ZoneKind},
};

mod boxing;
mod games;
mod jump;
mod media;
mod mediashare;
mod motion;
mod rooms;
#[cfg(test)]
mod testkit;
mod toa;

pub type Outbox = Vec<(PlayerId, ServerMsg)>;

pub const CHAT_MAX_CHARS: usize = 500;
const CHAT_WINDOW: Duration = Duration::from_secs(5);
const CHAT_MAX_IN_WINDOW: usize = 6;
const GESTURE_MIN_GAP: Duration = Duration::from_millis(250);
const KNOCK_MIN_GAP: Duration = Duration::from_secs(3);
/// Jeda minimum colek untuk pasangan pengirim→tujuan yang sama (anti-spam).
const POKE_COOLDOWN: Duration = Duration::from_secs(5);
/// Seberapa dekat (m) ke garis meja untuk bisa mengetuk.
const KNOCK_RANGE: f64 = 2.0;
/// Batas dt untuk cek kecepatan: setelah diam lama, gerakan pertama tetap kecil.
const MAX_DT: f64 = 0.5;
const SPEED_TOLERANCE: f64 = 1.5;
const DIST_SLACK: f64 = 0.75;
pub const GRID_SETTING: &str = "desk_grid";
/// Radius (m) penerima gerak laju penuh: peer space sama selalu penuh,
/// selebihnya yang masih mungkin terlihat kamera (jarak kamera maks 34 m,
/// FOV 42 derajat) menerima tiap pesan gerak. Yang lebih jauh menerima
/// pembaruan berkala + posisi berhenti, cukup untuk minimap.
const MOVE_FULL_RATE_RADIUS: f64 = 24.0;
const MOVE_DISTANT_INTERVAL: Duration = Duration::from_secs(1);
/// Anti-spam log mic: maks. transisi mic yang diterima per pengguna dalam
/// jendela ini. Transisi berlebih diabaikan server (keadaan mic tidak
/// berubah, tidak disiarkan, tidak dicatat) sampai jendela bergeser;
/// perubahan kamera pada pesan yang sama tetap diproses. Batas ini jauh
/// di atas toggling manual manusia, jadi pemakaian normal tidak kena.
pub const MIC_CHANGE_WINDOW: Duration = Duration::from_secs(10);
pub const MIC_CHANGE_MAX_IN_WINDOW: usize = 20;

#[derive(Debug, Clone)]
pub struct JoinInfo {
    pub id: PlayerId,
    pub name: String,
    pub avatar: Avatar,
    pub is_admin: bool,
    /// Nama file foto wajah (di data/photos), bila ada.
    pub photo: Option<String>,
    /// Nama file avatar badan (di data/body-avatars), bila dipilih.
    pub body_avatar: Option<String>,
    /// Nama file avatar 3D GLB/VRM (di data/model-avatars), bila dipilih.
    pub model_avatar: Option<String>,
}

#[derive(Debug, Clone)]
struct Player {
    info: JoinInfo,
    status: String,
    x: f64,
    z: f64,
    ry: f64,
    moving: bool,
    dancing: bool,
    last_move_at: Instant,
    space: Space,
    /// Space + peers terakhir yang dikirim ke pemain ini.
    sent_space: Option<Space>,
    sent_peers: BTreeSet<PlayerId>,
    chat_times: VecDeque<Instant>,
    last_gesture: Option<Instant>,
    last_knock: Option<Instant>,
    // ---- Tahap 2 ----
    mic: bool,
    /// Waktu transisi mic yang diterima (anti-spam log mic_on/mic_off).
    mic_change_times: VecDeque<Instant>,
    cam: bool,
    screen: bool,
    screen_stream: Option<String>,
    recording: bool,
    /// Space saat mulai berbagi layar/merekam; pindah space → berhenti otomatis.
    media_space: Option<Space>,
    seat: Option<String>,
    vehicle: Option<String>,
    /// Animasi gerakan (backflip, tepuk tangan, ...) berjalan sampai waktu ini.
    busy_until: Option<Instant>,
    // ---- Tahap 3 ----
    /// Loncatan yang sedang berjalan.
    jump: Option<jump::JumpState>,
    /// Boxing: HP, tangkis, cooldown pukulan, KO.
    hp: i32,
    blocking: bool,
    last_punch: Option<Instant>,
    ko_until: Option<Instant>,
    /// Waktu mulai toa terakhir (cooldown).
    toa_last: Option<Instant>,
    /// Zona game yang daftar sesinya terakhir dikirim ke pemain ini.
    sent_games: Option<String>,
}

impl Player {
    fn view(&self) -> PlayerView {
        PlayerView {
            id: self.info.id,
            name: self.info.name.clone(),
            avatar: self.info.avatar.clone(),
            status: self.status.clone(),
            x: self.x,
            z: self.z,
            ry: self.ry,
            moving: self.moving,
            dancing: self.dancing,
            is_admin: self.info.is_admin,
            mic: self.mic,
            cam: self.cam,
            screen: self.screen,
            recording: self.recording,
            screen_stream: self.screen_stream.clone(),
            photo: self.info.photo.clone(),
            body_avatar: self.info.body_avatar.clone(),
            model_avatar: self.info.model_avatar.clone(),
            seat: self.seat.clone(),
            vehicle: self.vehicle.clone(),
        }
    }
}

#[derive(Debug, Clone)]
struct Claim {
    owner: PlayerId,
    owner_name: String,
    closed: bool,
}

#[derive(Debug)]
pub enum GridError {
    /// Mengurangi meja akan melepas claim aktif ini; ulangi dengan `force`.
    Conflicts(Vec<ClaimView>),
    Db(String),
}

pub struct Hub {
    def: WorldDef,
    world: Arc<World>,
    world_json: Arc<serde_json::Value>,
    db: Db,
    players: BTreeMap<PlayerId, Player>,
    links: BTreeSet<Link>,
    /// Adjacency dari `links`, dipelihara inkremental supaya `peers()` tidak
    /// memindai seluruh link dan recompute gerak hanya menyentuh yang berubah.
    peer_sets: BTreeMap<PlayerId, BTreeSet<PlayerId>>,
    /// Terakhir kali gerak pemain jauh dikirim ke penerima jauh (per pasangan).
    distant_move_sent: HashMap<(PlayerId, PlayerId), Instant>,
    claims: BTreeMap<String, Claim>,
    spawn_counter: u64,
    /// Ruangan terkunci: id ruangan → siapa yang mengunci.
    locks: BTreeMap<String, rooms::Lock>,
    vehicles: BTreeMap<String, motion::Vehicle>,
    // ---- Tahap 3 ----
    /// Skor KO per sesi arena (dikosongkan saat arena kosong).
    arena_wins: BTreeMap<PlayerId, u32>,
    /// Petinju yang terakhir diumumkan (untuk mendeteksi masuk/keluar arena).
    sent_fighters: BTreeSet<PlayerId>,
    toa: Option<toa::Toa>,
    sessions: BTreeMap<u32, games::Session>,
    next_session: u32,
    /// Generator acak (dadu, jeda Duel Refleks). Bisa di-seed di tes.
    rng: u64,
    /// Nama ruang (cache dari tabel settings).
    space_name: String,
    /// Colek terakhir per pasangan (pengirim, tujuan) untuk cooldown anti-spam.
    poke_last: HashMap<(PlayerId, PlayerId), Instant>,
    /// Mediashare aktif per zona (satu per space).
    mediashares: BTreeMap<String, mediashare::Share>,
}

fn parse_grid(s: &str) -> Option<(u32, u32)> {
    let (r, c) = s.split_once('x')?;
    Some((r.trim().parse().ok()?, c.trim().parse().ok()?))
}

impl Hub {
    pub fn new(def: WorldDef, db: Db) -> Result<Hub, String> {
        let (rows, cols) = db
            .get_setting(GRID_SETTING)
            .map_err(|e| e.to_string())?
            .as_deref()
            .and_then(parse_grid)
            .unwrap_or((def.desk_grid.default_rows, def.desk_grid.default_cols));
        let world = Arc::new(World::build(&def, rows, cols));
        let claims = db
            .active_claims()
            .map_err(|e| e.to_string())?
            .into_iter()
            .map(|c| {
                (
                    c.desk_id,
                    Claim {
                        owner: c.user_id,
                        owner_name: c.display_name,
                        closed: c.closed,
                    },
                )
            })
            .collect();
        let world_json = Arc::new(serde_json::to_value(&*world).map_err(|e| e.to_string())?);
        let vehicles = motion::vehicles_from(&world);
        let space_name = db.space_name().map_err(|e| e.to_string())?;
        Ok(Hub {
            def,
            world,
            world_json,
            db,
            players: BTreeMap::new(),
            links: BTreeSet::new(),
            peer_sets: BTreeMap::new(),
            distant_move_sent: HashMap::new(),
            claims,
            spawn_counter: 0,
            locks: BTreeMap::new(),
            vehicles,
            arena_wins: BTreeMap::new(),
            sent_fighters: BTreeSet::new(),
            toa: None,
            sessions: BTreeMap::new(),
            next_session: 0,
            rng: {
                use rand_core::{OsRng, RngCore};
                OsRng.next_u64() | 1
            },
            space_name,
            poke_last: HashMap::new(),
            mediashares: BTreeMap::new(),
        })
    }

    /// Seed generator acak (untuk tes yang butuh hasil dadu tetap).
    pub fn seed(&mut self, seed: u64) {
        self.rng = seed | 1;
    }

    /// xorshift64* — cukup untuk dadu & jeda acak.
    fn rand_u32(&mut self) -> u32 {
        let mut x = self.rng;
        x ^= x >> 12;
        x ^= x << 25;
        x ^= x >> 27;
        self.rng = x;
        (x.wrapping_mul(0x2545_F491_4F6C_DD1D) >> 32) as u32
    }

    /// Bilangan acak di [lo, hi].
    fn rand_range(&mut self, lo: u32, hi: u32) -> u32 {
        lo + self.rand_u32() % (hi - lo + 1)
    }

    pub fn world(&self) -> &World {
        &self.world
    }

    pub fn world_json(&self) -> Arc<serde_json::Value> {
        self.world_json.clone()
    }

    pub fn contains(&self, id: PlayerId) -> bool {
        self.players.contains_key(&id)
    }

    pub fn position(&self, id: PlayerId) -> Option<(f64, f64)> {
        self.players.get(&id).map(|p| (p.x, p.z))
    }

    pub fn peers(&self, id: PlayerId) -> BTreeSet<PlayerId> {
        self.peer_sets.get(&id).cloned().unwrap_or_default()
    }

    /// Claim yang terlihat di layout saat ini (meja yang ada).
    pub fn claim_views(&self) -> Vec<ClaimView> {
        self.claims
            .iter()
            .filter(|(desk, _)| self.world.zone(desk).is_some())
            .map(|(desk, c)| ClaimView {
                desk: desk.clone(),
                owner: c.owner,
                owner_name: c.owner_name.clone(),
                closed: c.closed,
            })
            .collect()
    }

    fn claims_msg(&self) -> Outbox {
        self.broadcast(
            ServerMsg::Claims {
                claims: self.claim_views(),
            },
            None,
        )
    }

    fn desk_of(&self, user: PlayerId) -> Option<String> {
        self.claims
            .iter()
            .find(|(_, c)| c.owner == user)
            .map(|(d, _)| d.clone())
    }

    /// Penghalang dinamis untuk pemain ini (selain dinding & furnitur):
    /// - meja tertutup milik orang lain yang tidak sedang ia tempati;
    /// - pintu ruangan terkunci, bagi yang di luar ruangan itu;
    /// - saat berkendara: semua pintu ruangan dan zona meja selain mejanya sendiri.
    ///
    /// Penghalang yang sudah menaungi posisinya sekarang diabaikan supaya tidak
    /// ada yang terkurung.
    fn extra_solids(&self, id: PlayerId, at: (f64, f64)) -> Vec<Rect> {
        let mut out: Vec<Rect> = self
            .claims
            .iter()
            .filter(|(_, c)| c.closed && c.owner != id)
            .filter_map(|(desk, _)| self.world.zone(desk))
            .map(|z| z.rect)
            .filter(|r| !r.contains(at.0, at.1))
            .collect();
        out.extend(self.locked_doors_for(at));
        if self.players.get(&id).is_some_and(|p| p.vehicle.is_some()) {
            out.extend(self.vehicle_barriers(id, at));
        }
        out
    }

    fn spawn_point(&mut self) -> (f64, f64) {
        let s = self.world.spawn.clone();
        // Sebar di sekitar titik spawn supaya avatar tidak bertumpuk (deterministik).
        for _ in 0..32 {
            self.spawn_counter = self.spawn_counter.wrapping_add(1);
            let k = self.spawn_counter as f64;
            let (x, z) = (
                s.x + s.jitter * (k * 2.399).sin(),
                s.z + s.jitter * (k * 2.399).cos(),
            );
            if self.world.in_bounds(x, z) && !self.world.is_blocked(x, z, &[]) {
                return (x, z);
            }
        }
        (s.x, s.z)
    }

    fn broadcast(&self, msg: ServerMsg, except: Option<PlayerId>) -> Outbox {
        self.players
            .keys()
            .filter(|id| Some(**id) != except)
            .map(|id| (*id, msg.clone()))
            .collect()
    }

    pub fn join(&mut self, info: JoinInfo, now: Instant) -> Outbox {
        let id = info.id;
        let (x, z) = self.spawn_point();
        let player = Player {
            space: space::space_at(&self.world, x, z),
            info,
            status: "available".into(),
            x,
            z,
            ry: 0.0,
            moving: false,
            dancing: false,
            last_move_at: now,
            sent_space: None,
            sent_peers: BTreeSet::new(),
            chat_times: VecDeque::new(),
            last_gesture: None,
            last_knock: None,
            mic: false,
            mic_change_times: VecDeque::new(),
            cam: false,
            screen: false,
            screen_stream: None,
            recording: false,
            media_space: None,
            seat: None,
            vehicle: None,
            busy_until: None,
            jump: None,
            hp: boxing::MAX_HP,
            blocking: false,
            last_punch: None,
            ko_until: None,
            toa_last: None,
            sent_games: None,
        };
        let view = player.view();
        self.players.insert(id, player);
        self.peer_sets.entry(id).or_default();
        let mut out = self.broadcast(ServerMsg::Join { player: view }, Some(id));
        out.push((
            id,
            ServerMsg::Welcome {
                you: id,
                players: self.players.values().map(Player::view).collect(),
                claims: self.claim_views(),
                world: self.world_json.clone(),
                locks: self.lock_views(),
                vehicles: self.vehicle_views(),
                boxing: self.fighter_views(),
                toa: self.toa_view(now),
                space_name: self.space_name.clone(),
            },
        ));
        out.extend(self.recompute_for(id));
        out
    }

    pub fn leave(&mut self, id: PlayerId) -> Outbox {
        let Some(p) = self.players.remove(&id) else {
            return vec![];
        };
        let mut out = self.broadcast(ServerMsg::Leave { id }, None);
        // Kendaraan yang ditinggal tetap terparkir di posisi terakhirnya.
        if p.vehicle.is_some() {
            out.extend(self.vehicles_msg());
        }
        if p.recording {
            let _ = self.db.audit(Some(id), "record_stop", "keluar");
        }
        if p.mic {
            // Keluar saat mic menyala = mic mati; tercatat supaya pasangan
            // mic_on/mic_off di log audit tidak menggantung.
            let _ = self.db.audit(Some(id), "mic_off", "keluar");
        }
        out.extend(self.toa_on_leave(id));
        out.extend(self.games_on_leave(id));
        let affected = self.remove_links_of(id);
        self.distant_move_sent
            .retain(|(mover, to), _| *mover != id && *to != id);
        out.extend(self.space_updates(affected));
        out.extend(self.recompute_side_effects());
        out
    }

    /// Hapus seluruh link pemain yang keluar; kembalikan mantan peer-nya.
    fn remove_links_of(&mut self, id: PlayerId) -> BTreeSet<PlayerId> {
        let old = self.peer_sets.remove(&id).unwrap_or_default();
        for peer in &old {
            self.links.remove(&space::link(id, *peer));
            if let Some(set) = self.peer_sets.get_mut(peer) {
                set.remove(&id);
            }
        }
        old
    }

    /// Foto wajah diganti/dihapus lewat REST; kabari semua klien.
    pub fn set_photo(&mut self, id: PlayerId, photo: Option<String>) -> Outbox {
        match self.players.get_mut(&id) {
            Some(p) => {
                p.info.photo = photo.clone();
                self.broadcast(ServerMsg::Photo { id, photo }, None)
            }
            None => vec![],
        }
    }

    /// Avatar badan diganti/dihapus lewat REST; kabari semua klien.
    pub fn set_body_avatar(&mut self, id: PlayerId, body_avatar: Option<String>) -> Outbox {
        match self.players.get_mut(&id) {
            Some(p) => {
                p.info.body_avatar = body_avatar.clone();
                self.broadcast(ServerMsg::BodyAvatar { id, body_avatar }, None)
            }
            None => vec![],
        }
    }

    /// Avatar 3D diganti/dihapus lewat REST; kabari semua klien.
    pub fn set_model_avatar(&mut self, id: PlayerId, model_avatar: Option<String>) -> Outbox {
        match self.players.get_mut(&id) {
            Some(p) => {
                p.info.model_avatar = model_avatar.clone();
                self.broadcast(ServerMsg::ModelAvatar { id, model_avatar }, None)
            }
            None => vec![],
        }
    }

    pub fn set_avatar(&mut self, id: PlayerId, avatar: Avatar) -> Outbox {
        match self.players.get_mut(&id) {
            Some(p) => {
                p.info.avatar = avatar.clone();
                self.broadcast(ServerMsg::Avatar { id, avatar }, None)
            }
            None => vec![],
        }
    }

    /// Hitung ulang space & koneksi semua orang (join massal / layout berubah),
    /// lalu terapkan akibatnya.
    fn recompute(&mut self) -> Outbox {
        let mut out = self.recompute_links();
        out.extend(self.recompute_side_effects());
        out
    }

    /// Versi inkremental untuk satu pemain yang bergerak/berubah space:
    /// hanya link pemain itu yang dihitung ulang (O(N), bukan O(N^2)).
    fn recompute_for(&mut self, id: PlayerId) -> Outbox {
        let mut out = self.recompute_links_for(id);
        out.extend(self.recompute_side_effects());
        out
    }

    /// Akibat pindah space: berbagi layar/rekaman berhenti, ruangan terkunci
    /// kosong dibuka, boxing/game/mediashare menyesuaikan.
    fn recompute_side_effects(&mut self) -> Outbox {
        let mut out = self.stop_media_on_space_change();
        out.extend(self.release_empty_locks());
        out.extend(self.boxing_on_space_change());
        out.extend(self.games_on_space_change());
        self.mediashare_prune_empty();
        out
    }

    /// Dipanggil berkala (\u{2248}50 ms): pendaratan loncat, pulih dari KO, toa
    /// kedaluwarsa, dan pengatur waktu game.
    pub fn tick(&mut self, now: Instant) -> Outbox {
        let mut out = self.jump_tick(now);
        out.extend(self.boxing_tick(now));
        out.extend(self.toa_tick(now));
        out.extend(self.games_tick(now));
        out
    }

    /// Hitung ulang space semua orang dan koneksi; kirim `Space` hanya ke yang berubah.
    fn recompute_links(&mut self) -> Outbox {
        for p in self.players.values_mut() {
            p.space = space::space_at(&self.world, p.x, p.z);
        }
        let placements: Vec<Placement> = self
            .players
            .values()
            .map(|p| Placement {
                id: p.info.id,
                x: p.x,
                z: p.z,
                space: p.space.clone(),
            })
            .collect();
        self.links = space::compute_links(&self.world, &placements, &self.links);
        self.peer_sets = space::peers_of(&self.links, self.players.keys().copied());
        let everyone: BTreeSet<PlayerId> = self.players.keys().copied().collect();
        self.space_updates(everyone)
    }

    /// Hitung ulang space + link satu pemain saja. Pemain lain hanya
    /// diperiksa sebagai calon pasangan pemain itu; link antar mereka tidak
    /// disentuh. `Space` hanya dikirim ke pemain itu dan peer lama/baru.
    fn recompute_links_for(&mut self, id: PlayerId) -> Outbox {
        let Some(me) = self.players.get(&id) else {
            return vec![];
        };
        let (x, z) = (me.x, me.z);
        let new_space = space::space_at(&self.world, x, z);
        if let Some(p) = self.players.get_mut(&id) {
            p.space = new_space.clone();
        }
        let changed = Placement {
            id,
            x,
            z,
            space: new_space,
        };
        let others: Vec<Placement> = self
            .players
            .values()
            .filter(|p| p.info.id != id)
            .map(|p| Placement {
                id: p.info.id,
                x: p.x,
                z: p.z,
                space: p.space.clone(),
            })
            .collect();
        let old_peers = self.peers(id);
        // O(N): hanya pasangan pemain ini yang diperiksa; set link diubah
        // seperlunya (hapus yang putus, tambah yang baru), tidak dibangun ulang.
        let new_peers: BTreeSet<PlayerId> = others
            .iter()
            .filter(|other| {
                space::linked(&self.world, &changed, other, old_peers.contains(&other.id))
            })
            .map(|other| other.id)
            .collect();
        for peer in old_peers.difference(&new_peers) {
            self.links.remove(&space::link(id, *peer));
        }
        for peer in new_peers.difference(&old_peers) {
            self.links.insert(space::link(id, *peer));
        }
        for peer in old_peers.difference(&new_peers) {
            if let Some(set) = self.peer_sets.get_mut(peer) {
                set.remove(&id);
            }
        }
        for peer in new_peers.difference(&old_peers) {
            self.peer_sets.entry(*peer).or_default().insert(id);
        }
        self.peer_sets.insert(id, new_peers.clone());
        let mut affected: BTreeSet<PlayerId> = old_peers.union(&new_peers).copied().collect();
        affected.insert(id);
        self.space_updates(affected)
    }

    /// Kirim `Space` (+ mediashare space itu) hanya ke pemain dalam `ids`
    /// yang space/peer-nya berubah dari yang terakhir dikirim.
    fn space_updates(&mut self, ids: BTreeSet<PlayerId>) -> Outbox {
        // View mediashare per zona (dihitung sebelum iterasi mut).
        let share_views: BTreeMap<String, ShareView> = self
            .mediashares
            .iter()
            .map(|(zone, s)| (zone.clone(), s.view(zone, Instant::now())))
            .collect();
        let mut out = Vec::new();
        for id in ids {
            let my_peers = self.peers(id);
            let Some(p) = self.players.get_mut(&id) else {
                continue;
            };
            if p.sent_space.as_ref() != Some(&p.space) || p.sent_peers != my_peers {
                out.push((
                    id,
                    ServerMsg::Space {
                        space: space::space_info(&self.world, &p.space),
                        peers: my_peers.iter().copied().collect(),
                    },
                ));
                p.sent_space = Some(p.space.clone());
                p.sent_peers = my_peers;
                // Masuk space baru: kirim mediashare space itu (atau None).
                let share = match &p.space {
                    Space::Zone(z) => share_views.get(z).cloned(),
                    Space::Open => None,
                };
                out.push((id, ServerMsg::Mediashare { share }));
            }
        }
        out
    }

    /// Siaran gerak terbatas relevansi: peer space sama dan yang dalam
    /// radius terlihat menerima tiap pesan (12 Hz); yang lebih jauh menerima
    /// pembaruan berkala 1 detik dan selalu posisi berhenti, sehingga
    /// minimap tetap hidup tanpa banjir pesan ke seluruh kantor.
    #[allow(clippy::too_many_arguments)]
    fn move_outbox(
        &mut self,
        id: PlayerId,
        x: f64,
        z: f64,
        ry: f64,
        moving: bool,
        running: bool,
        now: Instant,
    ) -> Outbox {
        let peers = self.peers(id);
        let my_space = self.players.get(&id).map(|p| p.space.clone());
        let msg = ServerMsg::Move {
            id,
            x,
            z,
            ry,
            moving,
            running,
        };
        let mut out = Vec::new();
        let recipients: Vec<(PlayerId, bool)> = self
            .players
            .values()
            .filter(|p| p.info.id != id)
            .map(|p| {
                let near = peers.contains(&p.info.id)
                    || my_space.as_ref() == Some(&p.space)
                    || ((p.x - x).powi(2) + (p.z - z).powi(2)).sqrt() <= MOVE_FULL_RATE_RADIUS;
                (p.info.id, near)
            })
            .collect();
        for (to, near) in recipients {
            let due = !moving
                || self
                    .distant_move_sent
                    .get(&(id, to))
                    .is_none_or(|t| now.saturating_duration_since(*t) >= MOVE_DISTANT_INTERVAL);
            if near || due {
                if !near {
                    self.distant_move_sent.insert((id, to), now);
                }
                out.push((to, msg.clone()));
            }
        }
        out
    }

    pub fn handle(&mut self, id: PlayerId, msg: ClientMsg, now: Instant) -> Outbox {
        if !self.players.contains_key(&id) {
            return vec![];
        }
        match msg {
            ClientMsg::Move {
                x,
                z,
                ry,
                moving,
                running,
            } => self.handle_move(id, x, z, ry, moving, running, now),
            ClientMsg::Chat { text } => self.handle_chat(id, text, now),
            ClientMsg::Wave => {
                if !self.gesture_ok(id, now) {
                    return vec![];
                }
                self.wave_outbox(id, false, None)
            }
            ClientMsg::Poke { to } => self.handle_poke(id, to, now),
            ClientMsg::Dance { on } => {
                let p = self.players.get_mut(&id).unwrap();
                if p.dancing == on {
                    return vec![];
                }
                if on && (p.seat.is_some() || p.vehicle.is_some()) {
                    return err(id, "Berdiri dulu untuk berjoget.");
                }
                p.dancing = on;
                self.broadcast(ServerMsg::Dance { id, on }, None)
            }
            ClientMsg::Emote { emoji } => {
                if !self.world.emotes.contains(&emoji) {
                    return err(id, "emote tidak dikenal");
                }
                if !self.gesture_ok(id, now) {
                    return vec![];
                }
                self.broadcast(ServerMsg::Emote { id, emoji }, None)
            }
            ClientMsg::Status { status } => {
                if !self.world.statuses.contains(&status) {
                    return err(id, "status tidak dikenal");
                }
                self.players.get_mut(&id).unwrap().status = status.clone();
                self.broadcast(ServerMsg::Status { id, status }, None)
            }
            ClientMsg::Claim => self.handle_claim(id),
            ClientMsg::Release => match self.desk_of(id) {
                Some(desk) => self.release(&desk, id, "dilepas pemilik"),
                None => err(id, "kamu belum punya meja"),
            },
            ClientMsg::DeskMode { closed } => self.handle_desk_mode(id, closed),
            ClientMsg::Knock { zone } => self.handle_knock(id, &zone, now),
            ClientMsg::AdminRelease { desk } => {
                if !self.players[&id].info.is_admin {
                    return err(id, "khusus admin");
                }
                if !self.claims.contains_key(&desk) {
                    return err(id, "meja itu belum di-claim");
                }
                let mut out = self.release(&desk, id, "dilepas admin");
                out.push((
                    id,
                    ServerMsg::Notice {
                        message: "Claim meja dilepas.".into(),
                    },
                ));
                out
            }
            ClientMsg::Rtc { to, data } => self.handle_rtc(id, to, data),
            ClientMsg::Media { mic, cam } => self.handle_media(id, mic, cam, now),
            ClientMsg::Share { on, stream } => self.handle_share(id, on, stream),
            ClientMsg::Record { on } => self.handle_record(id, on),
            ClientMsg::Lock { on } => self.handle_lock(id, on),
            ClientMsg::AdminUnlock { room } => self.handle_admin_unlock(id, &room),
            ClientMsg::Mount { vehicle } => self.handle_mount(id, &vehicle),
            ClientMsg::Dismount => self.handle_dismount(id),
            ClientMsg::Sit { seat } => self.handle_sit(id, &seat),
            ClientMsg::Stand => self.handle_stand(id),
            ClientMsg::Gesture { kind } => self.handle_gesture(id, &kind, now),
            ClientMsg::Jump { n } => self.handle_jump(id, n, now),
            ClientMsg::Punch { ry } => self.handle_punch(id, ry, now),
            ClientMsg::Block { on } => self.handle_block(id, on),
            ClientMsg::Toa { text } => self.handle_toa(id, text, now),
            ClientMsg::Announce => self.handle_announce(id, now),
            ClientMsg::ToaStop { id: target } => self.handle_toa_stop(id, target),
            ClientMsg::GameCreate { kind } => self.game_create(id, &kind, now),
            ClientMsg::GameJoin { session } => self.game_join(id, session, now),
            ClientMsg::GameLeave => self.game_leave(id, now),
            ClientMsg::GameStart => self.game_start(id, now),
            ClientMsg::GameRoll => self.game_roll(id, now),
            ClientMsg::GameReact => self.game_react(id, now),
            ClientMsg::MediashareSet { url, image } => {
                self.handle_mediashare_set(id, url, image, now)
            }
            ClientMsg::MediashareClose => self.handle_mediashare_close(id, now),
            ClientMsg::MediashareControl {
                playing,
                position_secs,
            } => self.handle_mediashare_control(id, playing, position_secs, now),
            ClientMsg::Ping => vec![(id, ServerMsg::Pong)],
        }
    }

    /// Lambaian hanya untuk pengirim + orang yang terhubung dengannya
    /// (space yang sama, model space tidak dilanggar). `extra` dipakai
    /// colek supaya tujuannya ikut melihat animasi pengirim.
    fn wave_outbox(&self, id: PlayerId, poke: bool, extra: Option<PlayerId>) -> Outbox {
        let mut to: BTreeSet<PlayerId> = self.peers(id);
        to.insert(id);
        if let Some(x) = extra {
            to.insert(x);
        }
        to.into_iter()
            .map(|to| (to, ServerMsg::Wave { id, poke }))
            .collect()
    }

    /// Colek: validasi pengirim & tujuan online, bukan diri sendiri, cooldown
    /// per pasangan. Tujuan dapat toast + penanda, pengirim animasi wave
    /// (disiarkan seperti wave biasa) dan penanda di atas tujuan.
    fn handle_poke(&mut self, id: PlayerId, to: PlayerId, now: Instant) -> Outbox {
        if to == id {
            return err(id, "Tidak bisa mencolek diri sendiri.");
        }
        let Some(target) = self.players.get(&to) else {
            return err(id, "Orang itu sedang tidak online.");
        };
        let target_name = target.info.name.clone();
        if let Some(last) = self.poke_last.get(&(id, to)) {
            let since = now.saturating_duration_since(*last);
            if since < POKE_COOLDOWN {
                let wait = (POKE_COOLDOWN - since).as_secs().max(1);
                return err(
                    id,
                    &format!("Baru saja mencolek {target_name}. Tunggu {wait} detik lagi."),
                );
            }
        }
        self.poke_last.insert((id, to), now);
        let name = self.players[&id].info.name.clone();
        // Animasi lambaian pengirim: pengirim + space yang sama + tujuan
        // colek (tujuan boleh di space lain, tapi popup/bunyi wave tidak
        // dobel karena poke=true).
        let mut out = self.wave_outbox(id, true, Some(to));
        let poke = ServerMsg::Poke { from: id, to, name };
        out.push((to, poke.clone()));
        out.push((id, poke));
        out.push((
            id,
            ServerMsg::Notice {
                message: format!("Kamu mencolek {target_name} 👋"),
            },
        ));
        out
    }

    fn gesture_ok(&mut self, id: PlayerId, now: Instant) -> bool {
        let p = self.players.get_mut(&id).unwrap();
        if p.last_gesture
            .is_some_and(|t| now.duration_since(t) < GESTURE_MIN_GAP)
        {
            return false;
        }
        p.last_gesture = Some(now);
        true
    }

    #[allow(clippy::too_many_arguments)]
    fn handle_move(
        &mut self,
        id: PlayerId,
        x: f64,
        z: f64,
        ry: f64,
        moving: bool,
        running: bool,
        now: Instant,
    ) -> Outbox {
        // Loncatan yang sudah selesai: daratkan dulu (bisa terdorong keluar meja).
        let mut landed = self.land_if_due(id, now);
        if !landed.is_empty() {
            return std::mem::take(&mut landed);
        }
        let world = self.world.clone();
        let (px, pz) = self.position(id).unwrap();
        // Sedang double jump: meja bisa dilompati, dinding/kaca/pintu terkunci tetap padat.
        let high = self.players[&id]
            .jump
            .as_ref()
            .is_some_and(|j| j.double_at.is_some());
        let extra = if high {
            self.air_solids(id, (px, pz))
        } else {
            self.extra_solids(id, (px, pz))
        };
        let vehicle = self.players[&id].vehicle.clone();
        let max_speed = match &vehicle {
            Some(v) => self.vehicle_speed(v),
            None => world.movement.run_speed,
        };
        let p = self.players.get_mut(&id).unwrap();
        let reject = |p: &Player| vec![(id, ServerMsg::Correct { x: p.x, z: p.z })];

        // Sedang duduk: harus berdiri (Stand) dulu. KO di ring: tidak bisa bergerak.
        if p.seat.is_some() || p.ko_until.is_some() {
            return reject(p);
        }
        if !world.in_bounds(x, z) || !ry.is_finite() {
            return reject(p);
        }
        let dt = now
            .saturating_duration_since(p.last_move_at)
            .as_secs_f64()
            .min(MAX_DT);
        let dist = ((x - p.x).powi(2) + (z - p.z).powi(2)).sqrt();
        let allowed = max_speed * dt * SPEED_TOLERANCE + DIST_SLACK;
        if dist > allowed {
            return reject(p);
        }
        let blocked = if high {
            world.segment_blocked_hard(p.x, p.z, x, z, &extra)
        } else {
            world.segment_blocked(p.x, p.z, x, z, &extra)
        };
        if blocked {
            return reject(p);
        }

        let stop_dance = p.dancing && dist > 0.05;
        if stop_dance {
            p.dancing = false;
        }
        p.x = x;
        p.z = z;
        p.ry = ry;
        p.moving = moving;
        p.last_move_at = now;
        if let Some(v) = vehicle.and_then(|v| self.vehicles.get_mut(&v)) {
            v.x = x;
            v.z = z;
            v.ry = ry;
        }

        let mut out: Outbox = Vec::new();
        if stop_dance {
            out.extend(self.broadcast(ServerMsg::Dance { id, on: false }, None));
        }
        out.extend(self.recompute_for(id));
        out.extend(self.move_outbox(id, x, z, ry, moving, running, now));
        out
    }

    fn handle_chat(&mut self, id: PlayerId, text: String, now: Instant) -> Outbox {
        let text = text.trim().to_string();
        if text.is_empty() {
            return vec![];
        }
        if text.chars().count() > CHAT_MAX_CHARS {
            return err(id, &format!("pesan maksimal {CHAT_MAX_CHARS} karakter"));
        }
        {
            let p = self.players.get_mut(&id).unwrap();
            while p
                .chat_times
                .front()
                .is_some_and(|t| now.duration_since(*t) > CHAT_WINDOW)
            {
                p.chat_times.pop_front();
            }
            if p.chat_times.len() >= CHAT_MAX_IN_WINDOW {
                return err(id, "terlalu cepat, tunggu sebentar");
            }
            p.chat_times.push_back(now);
        }
        // Penerima = pengirim + orang yang terhubung dengannya saat ini (ditentukan server).
        let peers = self.peers(id);
        let p = &self.players[&id];
        let msg = ServerMsg::Chat {
            from: id,
            name: p.info.name.clone(),
            text,
            scope: space::space_info(&self.world, &p.space),
            ts: now_secs(),
            delivered_to: peers.len(),
        };
        std::iter::once(id)
            .chain(peers)
            .map(|to| (to, msg.clone()))
            .collect()
    }

    // ---------- Claim meja ----------

    fn handle_claim(&mut self, id: PlayerId) -> Outbox {
        let desk = match &self.players[&id].space {
            Space::Zone(z) if self.world.zone(z).is_some_and(|z| z.kind == ZoneKind::Desk) => {
                z.clone()
            }
            _ => {
                return err(
                    id,
                    "berdirilah di dalam personal space meja untuk meng-claim",
                );
            }
        };
        if let Some(c) = self.claims.get(&desk) {
            return if c.owner == id {
                err(id, "meja ini sudah milikmu")
            } else {
                err(id, &format!("meja ini milik {}", c.owner_name))
            };
        }
        if let Err(e) = self.db.claim_desk(id, &desk) {
            tracing::error!("claim gagal: {e}");
            return err(id, "gagal menyimpan claim");
        }
        // Satu akun satu meja: claim lama ikut dilepas (sudah di DB, sinkronkan memori).
        self.claims.retain(|_, c| c.owner != id);
        let name = self.players[&id].info.name.clone();
        self.claims.insert(
            desk.clone(),
            Claim {
                owner: id,
                owner_name: name,
                closed: false,
            },
        );
        let mut out = self.claims_msg();
        let zname = self
            .world
            .zone(&desk)
            .map(|z| z.name.clone())
            .unwrap_or_default();
        out.push((
            id,
            ServerMsg::Notice {
                message: format!("{zname} sekarang mejamu."),
            },
        ));
        out
    }

    fn release(&mut self, desk: &str, by: PlayerId, note: &str) -> Outbox {
        if let Err(e) = self.db.release_desk(desk, by, note) {
            tracing::error!("release gagal: {e}");
            return err(by, "gagal melepas claim");
        }
        self.claims.remove(desk);
        self.claims_msg()
    }

    fn handle_desk_mode(&mut self, id: PlayerId, closed: bool) -> Outbox {
        let Some(desk) = self.desk_of(id) else {
            return err(id, "kamu belum punya meja");
        };
        if let Err(e) = self.db.set_desk_closed(&desk, closed) {
            tracing::error!("set mode meja gagal: {e}");
            return err(id, "gagal menyimpan pengaturan meja");
        }
        self.claims.get_mut(&desk).unwrap().closed = closed;
        self.claims_msg()
    }

    fn handle_knock(&mut self, id: PlayerId, zone_id: &str, now: Instant) -> Outbox {
        let Some(zone) = self.world.zone(zone_id).cloned() else {
            return err(id, "tempat tidak dikenal");
        };
        let (x, z) = self.position(id).unwrap();
        if zone.rect.contains(x, z) {
            return err(id, "kamu sudah di dalam");
        }
        if zone.rect.distance(x, z) > KNOCK_RANGE {
            return err(id, "mendekatlah dulu untuk mengetuk");
        }
        let p = self.players.get_mut(&id).unwrap();
        if p.last_knock
            .is_some_and(|t| now.duration_since(t) < KNOCK_MIN_GAP)
        {
            return vec![];
        }
        p.last_knock = Some(now);
        let name = p.info.name.clone();
        if zone.kind == ZoneKind::Room {
            return self.knock_room(id, &zone, name);
        }
        // Tahap 1: ketuk meja (pemilik). Tahap 2 menambah ketuk pintu ruangan terkunci.
        let Some(claim) = self.claims.get(zone_id) else {
            return err(id, "meja ini tidak punya pemilik");
        };
        if claim.owner == id {
            return err(id, "ini mejamu sendiri");
        }
        if !self.players.contains_key(&claim.owner) {
            return vec![(
                id,
                ServerMsg::Notice {
                    message: format!("{} sedang offline.", claim.owner_name),
                },
            )];
        }
        vec![
            (
                claim.owner,
                ServerMsg::Knock {
                    from: id,
                    name,
                    zone: zone.id.clone(),
                    zone_name: zone.name.clone(),
                },
            ),
            (
                id,
                ServerMsg::Notice {
                    message: format!("Ketukan terkirim ke {}.", claim.owner_name),
                },
            ),
        ]
    }

    // ---------- Admin: grid meja ----------

    /// Ubah jumlah meja (baris × kolom). Meja yang hilang tapi masih di-claim
    /// hanya dilepas bila `force` (konfirmasi admin); kalau tidak, dikembalikan
    /// sebagai konflik dan tidak ada yang berubah.
    /// Ganti nama ruang (admin; nama sudah divalidasi `brand::validate_space_name`).
    /// Tersimpan + tercatat di audit, lalu disiarkan ke semua yang online.
    pub fn set_space_name(&mut self, admin: PlayerId, name: &str) -> Result<Outbox, String> {
        self.db
            .set_space_name(admin, name)
            .map_err(|e| e.to_string())?;
        self.space_name = name.to_string();
        Ok(self.broadcast(
            ServerMsg::SpaceName {
                name: self.space_name.clone(),
            },
            None,
        ))
    }

    pub fn space_name(&self) -> &str {
        &self.space_name
    }

    pub fn set_grid(
        &mut self,
        admin: PlayerId,
        rows: u32,
        cols: u32,
        force: bool,
    ) -> Result<Outbox, GridError> {
        let new_world = World::build(&self.def, rows, cols);
        let keep: BTreeSet<&str> = new_world.desk_ids().collect();
        let lost: Vec<ClaimView> = self
            .claim_views()
            .into_iter()
            .filter(|c| !keep.contains(c.desk.as_str()))
            .collect();
        if !lost.is_empty() && !force {
            return Err(GridError::Conflicts(lost));
        }
        let (r, c) = (new_world.grid.rows, new_world.grid.cols);
        self.db
            .set_setting(GRID_SETTING, &format!("{r}x{c}"))
            .map_err(|e| GridError::Db(e.to_string()))?;
        for claim in &lost {
            self.db
                .release_desk(&claim.desk, admin, "meja dihapus admin")
                .map_err(|e| GridError::Db(e.to_string()))?;
            self.claims.remove(&claim.desk);
        }
        let _ = self
            .db
            .audit(Some(admin), "set_desk_grid", &format!("{r}x{c}"));
        self.world = Arc::new(new_world);
        self.world_json =
            Arc::new(serde_json::to_value(&*self.world).map_err(|e| GridError::Db(e.to_string()))?);

        let mut out = self.broadcast(
            ServerMsg::Layout {
                world: self.world_json.clone(),
            },
            None,
        );
        out.extend(self.after_layout_change());
        // Pemain yang kini tertimpa meja baru dipindah ke titik spawn.
        let stuck: Vec<PlayerId> = self
            .players
            .values()
            .filter(|p| p.seat.is_none() && self.world.is_blocked(p.x, p.z, &[]))
            .map(|p| p.info.id)
            .collect();
        for id in stuck {
            let (x, z) = self.spawn_point();
            let p = self.players.get_mut(&id).unwrap();
            p.x = x;
            p.z = z;
            out.push((id, ServerMsg::Correct { x, z }));
            out.extend(self.broadcast(
                ServerMsg::Move {
                    id,
                    x,
                    z,
                    ry: 0.0,
                    moving: false,
                    running: false,
                },
                Some(id),
            ));
        }
        out.extend(self.claims_msg());
        out.extend(self.recompute());
        Ok(out)
    }
}

fn err(id: PlayerId, message: &str) -> Outbox {
    vec![(
        id,
        ServerMsg::Error {
            message: message.to_string(),
        },
    )]
}

/// Kumpulkan outbox per penerima (berguna di tes).
pub fn by_recipient(out: &Outbox) -> HashMap<PlayerId, Vec<&ServerMsg>> {
    let mut m: HashMap<PlayerId, Vec<&ServerMsg>> = HashMap::new();
    for (to, msg) in out {
        m.entry(*to).or_default().push(msg);
    }
    m
}

#[cfg(test)]
mod tests {
    use super::testkit::*;
    use super::*;
    use crate::world::desk_id;

    #[test]
    fn space_name_defaults_broadcasts_persists_and_is_audited() {
        let mut s = setup(2);
        assert_eq!(s.h.space_name(), "HuddleSpace", "bawaan");
        let out = s.h.set_space_name(1, "Tim Hore").unwrap();
        let by = by_recipient(&out);
        for id in [1, 2] {
            assert!(
                by[&id]
                    .iter()
                    .any(|m| matches!(m, ServerMsg::SpaceName { name } if name == "Tim Hore")),
                "semua yang online menerima nama baru"
            );
        }
        // Yang baru masuk menerima nama di welcome.
        let out = s.h.join(
            JoinInfo {
                id: 3,
                name: "P3".into(),
                avatar: Avatar::default(),
                is_admin: false,
                photo: None,
                body_avatar: None,
                model_avatar: None,
            },
            s.t,
        );
        assert!(out.iter().any(|(to, m)| *to == 3
            && matches!(m, ServerMsg::Welcome { space_name, .. } if space_name == "Tim Hore")));
        // "Restart": hub baru dari DB yang sama tetap memakai nama baru.
        let h2 = Hub::new(WorldDef::embedded(), s.db.clone()).unwrap();
        assert_eq!(h2.space_name(), "Tim Hore");
        let audit = s.db.recent_audit(5).unwrap();
        assert!(audit.iter().any(|a| a.action == "set_space_name"
            && a.user_id == Some(1)
            && a.detail == "dari \"HuddleSpace\" ke \"Tim Hore\""));
    }

    #[test]
    fn join_sends_welcome_and_notifies_others() {
        let mut s = setup(1);
        let out = s.h.join(
            JoinInfo {
                id: 2,
                name: "P2".into(),
                avatar: Avatar::default(),
                is_admin: false,
                photo: None,
                body_avatar: None,
                model_avatar: None,
            },
            s.t,
        );
        let m = by_recipient(&out);
        assert!(
            m[&2]
                .iter()
                .any(|x| matches!(x, ServerMsg::Welcome { players, .. } if players.len() == 2))
        );
        assert!(
            m[&1]
                .iter()
                .any(|x| matches!(x, ServerMsg::Join { player } if player.id == 2))
        );
        // Keduanya spawn berdekatan di area terbuka → terhubung.
        assert!(
            m[&1]
                .iter()
                .any(|x| matches!(x, ServerMsg::Space { peers, .. } if peers == &vec![2]))
        );
        assert!(
            m[&2]
                .iter()
                .any(|x| matches!(x, ServerMsg::Space { peers, .. } if peers == &vec![1]))
        );
    }

    #[test]
    fn chat_reaches_only_connected_peers_in_each_space_model() {
        let mut s = setup(4);
        s.walk(1, TO_DESK_A1);
        s.walk(2, TO_DESK_A1_B);
        s.walk(3, TO_MEETING);
        let out = s.send(
            1,
            ClientMsg::Chat {
                text: "halo meja".into(),
            },
        );
        assert_eq!(chat_recipients(&out), BTreeSet::from([1, 2]));
        let scope = out
            .iter()
            .find_map(|(_, m)| {
                if let ServerMsg::Chat { scope, .. } = m {
                    Some(scope.clone())
                } else {
                    None
                }
            })
            .unwrap();
        assert_eq!((scope.kind, scope.name.as_str()), ("desk", "Meja A1"));
        let out = s.send(
            3,
            ClientMsg::Chat {
                text: "sendirian".into(),
            },
        );
        assert_eq!(
            chat_recipients(&out),
            BTreeSet::from([3]),
            "sendirian di ruangan: hanya diri sendiri"
        );
        let out = s.send(
            4,
            ClientMsg::Chat {
                text: "ada orang?".into(),
            },
        );
        assert_eq!(chat_recipients(&out), BTreeSet::from([4]));
    }

    #[test]
    fn room_peers_hear_each_other_but_not_outside() {
        let mut s = setup(3);
        s.walk(1, TO_MEETING);
        s.walk(
            2,
            &[
                (48.0, 18.25),
                (47.5, 11.6),
                (6.8, 11.6),
                (6.8, 9.0),
                (2.0, 8.5),
            ],
        );
        s.walk(3, &[(48.0, 18.25), (47.5, 11.8), (7.0, 11.8), (7.0, 10.6)]);
        assert_eq!(s.h.peers(1), BTreeSet::from([2]));
        assert!(s.h.peers(3).is_empty(), "di luar pintu tidak terhubung");
        let out = s.send(
            2,
            ClientMsg::Chat {
                text: "rapat".into(),
            },
        );
        assert_eq!(chat_recipients(&out), BTreeSet::from([1, 2]));
    }

    #[test]
    fn space_message_sent_when_moving_between_spaces() {
        let mut s = setup(1);
        let out = s.walk(1, TO_DESK_A1);
        let spaces: Vec<_> = out
            .iter()
            .filter_map(|(to, m)| {
                if let (1, ServerMsg::Space { space, .. }) = (*to, m) {
                    Some(space.name.clone())
                } else {
                    None
                }
            })
            .collect();
        assert_eq!(spaces.last().map(String::as_str), Some("Meja A1"));
    }

    #[test]
    fn rejects_teleport_wall_jump_desk_and_out_of_bounds() {
        let mut s = setup(1);
        let start = s.h.position(1).unwrap();
        let out = s.send(
            1,
            ClientMsg::Move {
                x: 2.0,
                z: 2.0,
                ry: 0.0,
                moving: true,
                running: true,
            },
        );
        assert!(
            matches!(out.as_slice(), [(1, ServerMsg::Correct { .. })]),
            "teleport"
        );
        assert_eq!(s.h.position(1).unwrap(), start);
        let out = s.send(
            1,
            ClientMsg::Move {
                x: f64::NAN,
                z: 1.0,
                ry: 0.0,
                moving: true,
                running: false,
            },
        );
        assert!(
            matches!(out.as_slice(), [(1, ServerMsg::Correct { .. })]),
            "NaN"
        );
        // Menembus kaca Ruang Meeting Besar (z=10) di luar pintu.
        s.walk(1, &[(48.0, 18.25), (47.5, 11.8), (3.0, 11.8), (3.0, 10.4)]);
        let (ok_out, ok) = s.try_walk(1, &[(3.0, 9.0)]);
        assert!(!ok, "kaca harus padat: {ok_out:?}");
        assert!(s.h.position(1).unwrap().1 > 10.0);
        // Menembus meja: Meja A1 di x 14.3..16.7, z 14.3..15.4.
        s.walk(1, &[(3.0, 11.8), (15.5, 11.8), (15.5, 13.8)]);
        let (_, ok) = s.try_walk(1, &[(15.5, 16.0)]);
        assert!(!ok, "meja harus padat");
    }

    #[test]
    fn idle_then_big_jump_is_rejected() {
        let mut s = setup(1);
        let (x, z) = s.h.position(1).unwrap();
        s.t += Duration::from_secs(60);
        let out = s.h.handle(
            1,
            ClientMsg::Move {
                x: x - 8.0,
                z,
                ry: 0.0,
                moving: true,
                running: true,
            },
            s.t,
        );
        assert!(matches!(out.as_slice(), [(1, ServerMsg::Correct { .. })]));
    }

    #[test]
    fn distant_move_updates_are_throttled_but_stop_always_sent() {
        let mut s = setup(2);
        s.walk(1, TO_MEETING);
        // P2 masih di spawn, jauh dari P1: gerak pertama terkirim (berkala),
        // gerak berikutnya dalam 1 detik ditahan, posisi berhenti terkirim.
        let (x, z) = s.h.position(1).unwrap();
        let mv = |x: f64, moving: bool| ClientMsg::Move {
            x,
            z,
            ry: 0.0,
            moving,
            running: false,
        };
        let t = s.t + Duration::from_secs(2);
        let out = s.h.handle(1, mv(x + 0.2, true), t);
        assert!(
            out.iter()
                .any(|(to, m)| *to == 2 && matches!(m, ServerMsg::Move { id: 1, .. }))
        );
        let out =
            s.h.handle(1, mv(x + 0.4, true), t + Duration::from_millis(100));
        assert!(
            !out.iter()
                .any(|(to, m)| *to == 2 && matches!(m, ServerMsg::Move { id: 1, .. }))
        );
        let out =
            s.h.handle(1, mv(x + 0.4, false), t + Duration::from_millis(200));
        assert!(
            out.iter()
                .any(|(to, m)| *to == 2 && matches!(m, ServerMsg::Move { id: 1, .. }))
        );
    }

    #[test]
    fn dance_stops_when_walking_and_gestures_broadcast_to_all() {
        let mut s = setup(2);
        let out = s.send(1, ClientMsg::Dance { on: true });
        assert_eq!(out.len(), 2);
        let out = s.walk(1, TO_AISLE);
        assert!(
            out.iter()
                .any(|(to, m)| *to == 2 && matches!(m, ServerMsg::Dance { id: 1, on: false }))
        );
        // Wave hanya ke space yang sama: P1 sudah di lorong, P2 masih di
        // spawn (beda space), jadi hanya pengirim yang menerimanya.
        let out = s.send(1, ClientMsg::Wave);
        assert_eq!(by_recipient(&out).len(), 1);
        // Spam wave dalam 250 ms diabaikan.
        assert!(
            s.h.handle(1, ClientMsg::Wave, s.t + Duration::from_millis(50))
                .is_empty()
        );
    }

    #[test]
    fn validates_emote_status_and_chat() {
        let mut s = setup(1);
        assert!(has_error(
            &s.send(
                1,
                ClientMsg::Emote {
                    emoji: "💣<b>".into()
                }
            ),
            1
        ));
        assert!(has_error(
            &s.send(
                1,
                ClientMsg::Status {
                    status: "hacker".into()
                }
            ),
            1
        ));
        assert!(matches!(
            s.send(
                1,
                ClientMsg::Status {
                    status: "dnd".into()
                }
            )[0]
            .1,
            ServerMsg::Status { .. }
        ));
        assert!(s.send(1, ClientMsg::Chat { text: "   ".into() }).is_empty());
        assert!(has_error(
            &s.send(
                1,
                ClientMsg::Chat {
                    text: "a".repeat(CHAT_MAX_CHARS + 1)
                }
            ),
            1
        ));
        let t = s.t;
        for i in 0..CHAT_MAX_IN_WINDOW {
            assert!(matches!(
                s.h.handle(
                    1,
                    ClientMsg::Chat {
                        text: format!("m{i}")
                    },
                    t
                )[0]
                .1,
                ServerMsg::Chat { .. }
            ));
        }
        assert!(has_error(
            &s.h.handle(
                1,
                ClientMsg::Chat {
                    text: "spam".into()
                },
                t
            ),
            1
        ));
    }

    #[test]
    fn leave_updates_peers() {
        let mut s = setup(2);
        assert_eq!(s.h.peers(1), BTreeSet::from([2]));
        let out = s.h.leave(2);
        assert!(
            out.iter()
                .any(|(to, m)| *to == 1 && matches!(m, ServerMsg::Leave { id: 2 }))
        );
        assert!(
            out.iter().any(|(to, m)| *to == 1
                && matches!(m, ServerMsg::Space { peers, .. } if peers.is_empty()))
        );
        assert!(s.h.peers(1).is_empty());
    }

    // ---------- Claim meja ----------

    #[test]
    fn claim_requires_standing_in_free_desk() {
        let mut s = setup(2);
        assert!(
            has_error(&s.send(2, ClientMsg::Claim), 2),
            "di area terbuka tidak bisa claim"
        );
        s.walk(2, TO_DESK_A1);
        let out = s.send(2, ClientMsg::Claim);
        assert!(out.iter().any(|(to, m)| *to == 1 && matches!(m, ServerMsg::Claims { claims } if claims.len() == 1 && claims[0].owner == 2)));
        // Orang lain tidak bisa merebut meja yang sudah dimiliki.
        s.walk(1, TO_DESK_A1_B);
        assert!(has_error(&s.send(1, ClientMsg::Claim), 1));
        assert_eq!(s.h.claim_views()[0].owner, 2);
    }

    #[test]
    fn one_desk_per_account_and_claims_persist_across_restart() {
        let mut s = setup(1);
        s.walk(1, TO_DESK_A1);
        s.send(1, ClientMsg::Claim);
        // Pindah ke Meja A2 (x 19..24) dan claim → A1 otomatis lepas.
        s.walk(1, &[(13.6, 18.25), (20.0, 18.25), (20.0, 17.0)]);
        s.send(1, ClientMsg::Claim);
        let v = s.h.claim_views();
        assert_eq!(v.len(), 1);
        assert_eq!(v[0].desk, desk_id(1, 2));
        // "Restart server": hub baru dari DB yang sama, pemilik offline.
        let h2 = Hub::new(WorldDef::embedded(), s.db.clone()).unwrap();
        let v2 = h2.claim_views();
        assert_eq!(v2.len(), 1);
        assert_eq!(
            (v2[0].desk.as_str(), v2[0].owner_name.as_str()),
            (desk_id(1, 2).as_str(), "P1")
        );
    }

    #[test]
    fn release_by_owner_and_by_admin_only() {
        let mut s = setup(3);
        s.walk(2, TO_DESK_A1);
        s.send(2, ClientMsg::Claim);
        // Bukan admin tidak bisa melepas claim orang lain.
        assert!(has_error(
            &s.send(
                3,
                ClientMsg::AdminRelease {
                    desk: desk_id(1, 1)
                }
            ),
            3
        ));
        assert_eq!(s.h.claim_views().len(), 1);
        // Admin (id 1) bisa.
        s.send(
            1,
            ClientMsg::AdminRelease {
                desk: desk_id(1, 1),
            },
        );
        assert!(s.h.claim_views().is_empty());
        // Pemilik bisa melepas sendiri.
        s.send(2, ClientMsg::Claim);
        s.send(2, ClientMsg::Release);
        assert!(s.h.claim_views().is_empty());
        assert!(has_error(&s.send(2, ClientMsg::Release), 2));
    }

    #[test]
    fn closed_desk_blocks_others_and_knock_notifies_owner() {
        let mut s = setup(3);
        s.walk(2, TO_DESK_A1);
        s.send(2, ClientMsg::Claim);
        s.send(2, ClientMsg::DeskMode { closed: true });
        assert!(s.h.claim_views()[0].closed);
        // Tamu tidak bisa masuk garis meja tertutup.
        let (_, ok) = s.try_walk(3, TO_DESK_A1_B);
        assert!(!ok, "meja tertutup harus menghalangi");
        let (x, z) = s.h.position(3).unwrap();
        assert!(s.h.world().zone_at(x, z).is_none(), "tamu tetap di luar");
        // Mengetuk dari dekat → pemilik menerima notifikasi.
        let out = s.send(
            3,
            ClientMsg::Knock {
                zone: desk_id(1, 1),
            },
        );
        assert!(
            out.iter()
                .any(|(to, m)| *to == 2 && matches!(m, ServerMsg::Knock { from: 3, .. }))
        );
        // Mengetuk dari jauh ditolak.
        assert!(has_error(
            &s.send(
                1,
                ClientMsg::Knock {
                    zone: desk_id(1, 1)
                }
            ),
            1
        ));
        // Pemilik membuka meja → tamu bisa masuk dan terhubung dengan pemilik.
        s.send(2, ClientMsg::DeskMode { closed: false });
        s.walk(3, &[(17.5, 17.0)]);
        assert_eq!(s.h.peers(3), BTreeSet::from([2]));
    }

    #[test]
    fn owner_can_always_enter_own_closed_desk_and_guest_inside_can_leave() {
        let mut s = setup(2);
        s.walk(1, TO_DESK_A1);
        s.walk(2, TO_DESK_A1_B);
        s.send(1, ClientMsg::Claim);
        s.send(1, ClientMsg::DeskMode { closed: true });
        // Tamu yang sudah di dalam boleh bergerak dan keluar.
        s.walk(2, &[(17.5, 16.5), (17.5, 18.4)]);
        // Pemilik keluar lalu masuk lagi.
        s.walk(1, &[(13.6, 18.25), (13.6, 17.0)]);
    }

    #[test]
    fn knock_on_offline_owner_desk_gives_notice() {
        let mut s = setup(2);
        s.walk(2, TO_DESK_A1);
        s.send(2, ClientMsg::Claim);
        s.send(2, ClientMsg::DeskMode { closed: true });
        s.walk(2, &[(13.6, 18.25)]);
        s.h.leave(2);
        s.walk(1, &[(48.0, 18.4), (15.0, 18.4)]);
        let out = s.send(
            1,
            ClientMsg::Knock {
                zone: desk_id(1, 1),
            },
        );
        assert!(out.iter().any(|(to, m)| *to == 1
            && matches!(m, ServerMsg::Notice { message } if message.contains("offline"))));
        // Pemilik offline: label & status tertutup tetap.
        assert!(s.h.claim_views()[0].closed);
    }

    // ---------- Admin grid ----------

    #[test]
    fn admin_grows_grid_and_new_desks_are_claimable() {
        let mut s = setup(2);
        let out = s.h.set_grid(1, 4, 6, false).unwrap();
        assert!(
            out.iter()
                .any(|(_, m)| matches!(m, ServerMsg::Layout { .. }))
        );
        assert_eq!(s.h.world().desk_ids().count(), 24);
        // Meja baru (baris D kolom 6: x 43..48, z 30..34) langsung bisa di-claim.
        s.walk(2, &[(48.5, 18.4), (48.5, 34.7), (45.0, 34.7), (45.0, 33.5)]);
        assert!(!has_error(&s.send(2, ClientMsg::Claim), 2));
        assert_eq!(s.h.claim_views()[0].desk, desk_id(4, 6));
        // Setelan grid tersimpan.
        let h2 = Hub::new(WorldDef::embedded(), s.db.clone()).unwrap();
        assert_eq!(h2.world().desk_ids().count(), 24);
    }

    #[test]
    fn shrinking_grid_needs_confirmation_when_claims_would_be_lost() {
        let mut s = setup(2);
        s.h.set_grid(1, 3, 6, false).unwrap();
        // P2 claim meja C6 (x 43..48, z 24.5..28.5).
        s.walk(2, &[(48.5, 20.0), (48.5, 29.2), (45.0, 29.2), (45.0, 28.0)]);
        s.send(2, ClientMsg::Claim);
        match s.h.set_grid(1, 2, 4, false) {
            Err(GridError::Conflicts(c)) => assert_eq!(c[0].desk, desk_id(3, 6)),
            _ => panic!("harus ada konflik"),
        }
        assert_eq!(
            s.h.world().desk_ids().count(),
            18,
            "tanpa konfirmasi tidak ada yang berubah"
        );
        assert_eq!(s.h.claim_views().len(), 1);
        // Dengan konfirmasi: claim dilepas (tercatat), meja berkurang.
        s.h.set_grid(1, 2, 4, true).unwrap();
        assert_eq!(s.h.world().desk_ids().count(), 8);
        assert!(s.db.active_claims().unwrap().is_empty());
    }

    #[test]
    fn shrinking_keeps_claims_on_remaining_desks() {
        let mut s = setup(2);
        s.walk(2, TO_DESK_A1);
        s.send(2, ClientMsg::Claim);
        s.h.set_grid(1, 1, 1, false).unwrap();
        assert_eq!(s.h.claim_views().len(), 1);
    }

    #[test]
    fn poke_notifies_target_waves_and_cools_down_per_pair() {
        let mut s = setup(3);
        let out = s.send(1, ClientMsg::Poke { to: 2 });
        assert!(
            out.iter()
                .any(|(to, m)| *to == 2 && matches!(m, ServerMsg::Poke { from: 1, to: 2, .. })),
            "tujuan dapat colek"
        );
        assert!(
            out.iter()
                .any(|(to, m)| *to == 1 && matches!(m, ServerMsg::Poke { from: 1, to: 2, .. })),
            "pengirim dapat penanda"
        );
        assert!(
            !out.iter()
                .any(|(to, m)| *to == 3 && matches!(m, ServerMsg::Poke { .. })),
            "orang lain tidak dapat toast colek"
        );
        assert!(
            out.iter()
                .any(|(_, m)| matches!(m, ServerMsg::Wave { id: 1, poke: true })),
            "wave pengirim disiarkan sebagai bagian colek"
        );
        // Cooldown pasangan yang sama, tapi pasangan lain boleh.
        assert!(has_error(&s.send(1, ClientMsg::Poke { to: 2 }), 1));
        assert!(!has_error(&s.send(1, ClientMsg::Poke { to: 3 }), 1));
        assert!(!has_error(&s.send(2, ClientMsg::Poke { to: 1 }), 2));
        // Diri sendiri & yang tidak online ditolak.
        assert!(has_error(&s.send(1, ClientMsg::Poke { to: 1 }), 1));
        assert!(has_error(&s.send(1, ClientMsg::Poke { to: 99 }), 1));
        // Setelah cooldown lewat boleh lagi.
        s.t += POKE_COOLDOWN;
        assert!(!has_error(&s.send(1, ClientMsg::Poke { to: 2 }), 1));
    }

    #[test]
    fn wave_only_reaches_same_space() {
        let mut s = setup(3);
        // P3 pergi ke meja jauh: tidak lagi satu space dengan P1/P2 di spawn.
        s.walk(3, TO_DESK_A1);
        assert!(!s.h.peers(1).contains(&3), "P3 beda space");
        let out = s.send(1, ClientMsg::Wave);
        let wave_to: BTreeSet<PlayerId> = out
            .iter()
            .filter(|(_, m)| matches!(m, ServerMsg::Wave { poke: false, .. }))
            .map(|(to, _)| *to)
            .collect();
        assert!(wave_to.contains(&1), "pengirim melihat lambaiannya");
        assert!(wave_to.contains(&2), "teman satu space dapat wave");
        assert!(!wave_to.contains(&3), "beda space tidak dapat wave");
    }
}
