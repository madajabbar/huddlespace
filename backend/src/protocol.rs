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
    Wave {
        id: PlayerId,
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
    Pong,
}
