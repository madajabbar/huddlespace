//! Pesan WebSocket (JSON, field `t` sebagai jenis).

use std::sync::Arc;

use serde::{Deserialize, Serialize};

use crate::{
    avatar::Avatar,
    space::{PlayerId, SpaceInfo},
};

#[derive(Debug, Clone, Deserialize)]
#[serde(tag = "t", rename_all = "snake_case")]
pub enum ClientMsg {
    Move {
        x: f64,
        z: f64,
        #[serde(default)]
        ry: f64,
        #[serde(default)]
        moving: bool,
        #[serde(default)]
        running: bool,
    },
    Chat {
        text: String,
    },
    Wave,
    /// Colek satu orang (dari popup profil): notifikasi + wave ke tujuan.
    Poke {
        to: PlayerId,
    },
    Dance {
        on: bool,
    },
    Emote {
        emoji: String,
    },
    Status {
        status: String,
    },
    /// Claim meja tempat kamu berdiri.
    Claim,
    /// Lepas claim mejamu.
    Release,
    /// Atur mejamu terbuka / tertutup.
    DeskMode {
        closed: bool,
    },
    /// Ketuk meja tertutup (Tahap 2: juga pintu ruangan terkunci).
    Knock {
        zone: String,
    },
    /// Admin: lepas claim meja siapa pun.
    AdminRelease {
        desk: String,
    },
    // ---- Tahap 2 ----
    /// Sinyal WebRTC (offer/answer/ICE) ke satu peer; diteruskan hanya bila terhubung.
    Rtc {
        to: PlayerId,
        data: serde_json::Value,
    },
    /// Status mic/kamera (terlihat orang lain).
    Media {
        mic: bool,
        cam: bool,
    },
    /// Mulai/berhenti berbagi layar. `stream` = id MediaStream layar.
    Share {
        on: bool,
        #[serde(default)]
        stream: Option<String>,
    },
    /// Mulai/berhenti merekam (hanya presenter).
    Record {
        on: bool,
    },
    /// Kunci / buka kunci ruangan tempat kamu berada.
    Lock {
        on: bool,
    },
    /// Admin: buka paksa kunci ruangan.
    AdminUnlock {
        room: String,
    },
    Mount {
        vehicle: String,
    },
    Dismount,
    Sit {
        seat: String,
    },
    Stand,
    /// Emote gerakan: thumbs / clap / salute / celebrate / backflip.
    Gesture {
        kind: String,
    },
    // ---- Tahap 3 ----
    /// Loncat (n = 1) atau double jump di udara (n = 2).
    Jump {
        n: u8,
    },
    /// Pukul (hanya di arena boxing). `ry` = arah hadap saat memukul.
    Punch {
        #[serde(default)]
        ry: Option<f64>,
    },
    /// Tahan / lepas tangkisan (arena boxing).
    Block {
        on: bool,
    },
    /// Mulai pengumuman toa ke seluruh kantor.
    Toa {
        text: String,
    },
    /// Mulai pengumuman SUARA sekantor. Server memvalidasi pengirim berdiri
    /// di podium Area Presentasi dan mic-nya menyala.
    Announce,
    /// Hentikan toa. `id` diisi admin untuk mematikan toa orang lain.
    ToaStop {
        #[serde(default)]
        id: Option<PlayerId>,
    },
    /// Buat sesi game di Sudut Game: "party" (Duel Refleks) atau "board" (Ular Tangga).
    GameCreate {
        kind: String,
    },
    GameJoin {
        session: u32,
    },
    GameLeave,
    /// Host memulai (atau mengulang) permainan.
    GameStart,
    /// Ular Tangga: lempar dadu (hanya pemain yang gilirannya).
    GameRoll,
    /// Duel Refleks: tekan secepatnya setelah aba-aba "SEKARANG!".
    GameReact,
    /// Mediashare di space (zona) tempatmu berada: tautan YouTube ATAU nama
    /// file gambar yang sudah diunggah lewat REST. Tepat satu yang diisi.
    MediashareSet {
        #[serde(default)]
        url: Option<String>,
        #[serde(default)]
        image: Option<String>,
    },
    /// Tutup mediashare di space-mu (pembagi atau admin).
    MediashareClose,
    /// Sinkron putar/jeda YouTube (pembagi atau admin).
    MediashareControl {
        playing: bool,
        position_secs: f64,
    },
    Ping,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct PlayerView {
    pub id: PlayerId,
    pub name: String,
    pub avatar: Avatar,
    pub status: String,
    pub x: f64,
    pub z: f64,
    pub ry: f64,
    pub moving: bool,
    pub dancing: bool,
    pub is_admin: bool,
    pub mic: bool,
    pub cam: bool,
    pub screen: bool,
    pub recording: bool,
    pub screen_stream: Option<String>,
    pub photo: Option<String>,
    pub body_avatar: Option<String>,
    pub model_avatar: Option<String>,
    pub seat: Option<String>,
    pub vehicle: Option<String>,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct LockView {
    pub room: String,
    pub by: PlayerId,
    pub by_name: String,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct VehicleView {
    pub id: String,
    pub kind: String,
    pub x: f64,
    pub z: f64,
    pub ry: f64,
    pub driver: Option<PlayerId>,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct FighterView {
    pub id: PlayerId,
    pub hp: i32,
    pub blocking: bool,
    pub ko: bool,
    pub wins: u32,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct ToaView {
    pub id: PlayerId,
    pub name: String,
    pub text: String,
    /// "text" (toa tulisan) | "voice" (pengumuman suara dari podium Area Presentasi)
    pub kind: String,
    /// Sisa waktu toa (detik).
    pub secs_left: f64,
    /// Mic pengumum menyala (suaranya terdengar semua orang).
    pub mic: bool,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct GamePlayerView {
    pub id: PlayerId,
    pub name: String,
    /// Duel Refleks: ronde yang dimenangkan.
    pub score: u32,
    /// Ular Tangga: kotak saat ini (0 = belum masuk papan).
    pub pos: u32,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct RollView {
    pub id: PlayerId,
    pub dice: u32,
    pub from: u32,
    /// Kotak setelah dadu (sebelum ular/tangga).
    pub landed: u32,
    pub to: u32,
    /// "ladder" | "snake" | "bounce" | null
    pub via: Option<String>,
    pub auto: bool,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct SessionView {
    pub id: u32,
    /// "party" | "board"
    pub kind: String,
    pub host: PlayerId,
    pub players: Vec<GamePlayerView>,
    pub max_players: usize,
    /// lobby | ready | go | result | playing | done
    pub phase: String,
    pub round: u32,
    pub rounds: u32,
    pub round_winner: Option<PlayerId>,
    pub reaction_ms: Option<u32>,
    pub false_starts: Vec<PlayerId>,
    pub turn: Option<PlayerId>,
    pub last_roll: Option<RollView>,
    pub winner: Option<PlayerId>,
    /// Sisa waktu giliran / fase (detik), bila ada batas waktu.
    pub secs_left: Option<f64>,
    /// Ular Tangga: pasangan (dari, ke) ular & tangga.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub jumps: Vec<(u32, u32)>,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct ShareView {
    pub zone: String,
    /// "youtube" | "image"
    pub kind: String,
    pub youtube_id: Option<String>,
    pub image: Option<String>,
    pub by: PlayerId,
    pub by_name: String,
    pub playing: bool,
    /// Posisi putar (detik) pada saat pesan ini dibuat server.
    pub position_secs: f64,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct ClaimView {
    pub desk: String,
    pub owner: PlayerId,
    pub owner_name: String,
    pub closed: bool,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(tag = "t", rename_all = "snake_case")]
pub enum ServerMsg {
    Welcome {
        you: PlayerId,
        players: Vec<PlayerView>,
        claims: Vec<ClaimView>,
        world: Arc<serde_json::Value>,
        locks: Vec<LockView>,
        vehicles: Vec<VehicleView>,
        boxing: Vec<FighterView>,
        toa: Option<ToaView>,
        /// Nama ruang (bawaan HuddleSpace, bisa diubah admin).
        space_name: String,
    },
    Join {
        player: PlayerView,
    },
    Leave {
        id: PlayerId,
    },
    Move {
        id: PlayerId,
        x: f64,
        z: f64,
        ry: f64,
        moving: bool,
        running: bool,
    },
    /// Space-mu dan siapa saja yang terhubung denganmu (ditentukan server).
    Space {
        space: SpaceInfo,
        peers: Vec<PlayerId>,
    },
    Chat {
        from: PlayerId,
        name: String,
        text: String,
        scope: SpaceInfo,
        ts: i64,
        delivered_to: usize,
    },
    /// Lambaian: hanya dikirim ke pengirim + orang di space yang sama
    /// (untuk colek, tujuan colek juga menerima animasinya). `poke=true`
    /// berarti lambaian ini bagian dari colek, jadi klien tidak perlu
    /// menampilkan popup/bunyi wave terpisah.
    Wave {
        id: PlayerId,
        poke: bool,
    },
    /// Colekan: dikirim ke pengirim & tujuan saja (toast + penanda di tujuan).
    Poke {
        from: PlayerId,
        to: PlayerId,
        name: String,
    },
    Dance {
        id: PlayerId,
        on: bool,
    },
    Emote {
        id: PlayerId,
        emoji: String,
    },
    Status {
        id: PlayerId,
        status: String,
    },
    Avatar {
        id: PlayerId,
        avatar: Avatar,
    },
    /// Daftar lengkap claim meja (dikirim ulang tiap ada perubahan).
    Claims {
        claims: Vec<ClaimView>,
    },
    /// Ada yang mengetuk space-mu.
    Knock {
        from: PlayerId,
        name: String,
        zone: String,
        zone_name: String,
    },
    /// Admin mengganti nama ruang: berlaku langsung untuk yang sedang online.
    SpaceName {
        name: String,
    },
    /// Layout berubah (mis. admin mengubah jumlah meja).
    Layout {
        world: Arc<serde_json::Value>,
    },
    /// Informasi singkat untuk pengguna (toast).
    Notice {
        message: String,
    },
    /// Posisi yang dikirim ditolak; kembali ke posisi sah ini.
    Correct {
        x: f64,
        z: f64,
    },
    /// Akun yang sama dibuka di tab/perangkat lain.
    Kicked {
        reason: String,
    },
    Error {
        message: String,
    },
    // ---- Tahap 2 ----
    Rtc {
        from: PlayerId,
        data: serde_json::Value,
    },
    Media {
        id: PlayerId,
        mic: bool,
        cam: bool,
        screen: bool,
        recording: bool,
        screen_stream: Option<String>,
    },
    Locks {
        locks: Vec<LockView>,
    },
    Vehicles {
        vehicles: Vec<VehicleView>,
    },
    /// Pemain naik/turun kendaraan; (x, z, ry) = posisinya sesudahnya.
    Ride {
        id: PlayerId,
        vehicle: Option<String>,
        x: f64,
        z: f64,
        ry: f64,
    },
    /// Pemain duduk/berdiri; (x, z, ry) = posisinya sesudahnya.
    Seat {
        id: PlayerId,
        seat: Option<String>,
        x: f64,
        z: f64,
        ry: f64,
    },
    Gesture {
        id: PlayerId,
        kind: String,
    },
    Photo {
        id: PlayerId,
        photo: Option<String>,
    },
    BodyAvatar {
        id: PlayerId,
        body_avatar: Option<String>,
    },
    ModelAvatar {
        id: PlayerId,
        model_avatar: Option<String>,
    },
    // ---- Tahap 3 ----
    Jump {
        id: PlayerId,
        n: u8,
    },
    /// Status petinju yang sedang di arena (HP, tangkis, KO, skor).
    Boxing {
        fighters: Vec<FighterView>,
    },
    /// Animasi pukulan; `target` = yang kena (bila ada).
    Punch {
        id: PlayerId,
        target: Option<PlayerId>,
        blocked: bool,
    },
    /// Toa aktif (atau `None` = toa berhenti).
    Toa {
        toa: Option<ToaView>,
    },
    /// Daftar sesi game di zona game tempatmu berada (kosong bila di luar).
    Games {
        zone: Option<String>,
        sessions: Vec<SessionView>,
    },
    /// Mediashare aktif di space-mu (None = tidak ada / kamu di area terbuka).
    /// Hanya penghuni zona itu yang menerima isinya.
    Mediashare {
        share: Option<ShareView>,
    },
    Pong,
}
