//! Game di Sudut Game (Tahap 3). State game ada di server; klien hanya
//! menampilkan dan mengirim aksi.
//!
//! Lobby: masuk zona game (`games: true`) → buat/gabung sesi → host mulai →
//! main → keluar. Hanya pemain yang berada di zona game yang sama yang bisa
//! ikut; keluar dari zona = keluar dari sesi. Pesan game hanya dikirim ke
//! penghuni zona game, jadi tidak mengganggu orang lain.
//!
//! - **Duel Refleks** (game party, 2–8 orang): tiap ronde server menunggu jeda
//!   acak lalu memberi aba-aba "SEKARANG!". Yang pertama menekan menang ronde;
//!   menekan sebelum aba-aba = curi start (gugur di ronde itu). 5 ronde.
//! - **Ular Tangga** (game papan, 2–4 orang): giliran bergantian sesuai urutan
//!   bergabung; server yang melempar dadu. Lewat 100 memantul mundur. Pemain
//!   yang diam 30 detik dilempar otomatis supaya game tidak macet.

use super::*;

pub const PARTY_ROUNDS: u32 = 5;
pub const PARTY_MAX: usize = 8;
pub const BOARD_MAX: usize = 4;
pub const MAX_SESSIONS_PER_ZONE: usize = 6;
/// Jeda acak sebelum aba-aba (ms).
const READY_MIN_MS: u32 = 1500;
const READY_MAX_MS: u32 = 4000;
/// Waktu menekan setelah aba-aba sebelum ronde dianggap tanpa pemenang.
const GO_WINDOW: Duration = Duration::from_secs(3);
/// Lama hasil ronde ditampilkan.
const RESULT_SHOW: Duration = Duration::from_millis(2200);
pub const TURN_TIMEOUT: Duration = Duration::from_secs(30);
pub const BOARD_END: u32 = 100;

/// Ular & tangga: (dari, ke). Naik = tangga, turun = ular.
pub const BOARD_JUMPS: &[(u32, u32)] = &[
    (4, 14),
    (9, 31),
    (20, 38),
    (28, 84),
    (40, 59),
    (51, 67),
    (63, 81),
    (71, 91),
    (17, 7),
    (54, 34),
    (62, 19),
    (64, 60),
    (87, 24),
    (93, 73),
    (95, 75),
    (99, 78),
];

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Kind {
    Party,
    Board,
}

impl Kind {
    fn name(self) -> &'static str {
        match self {
            Kind::Party => "party",
            Kind::Board => "board",
        }
    }
    fn max(self) -> usize {
        match self {
            Kind::Party => PARTY_MAX,
            Kind::Board => BOARD_MAX,
        }
    }
    fn title(self) -> &'static str {
        match self {
            Kind::Party => "Duel Refleks",
            Kind::Board => "Ular Tangga",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Phase {
    Lobby,
    /// Duel Refleks: menunggu aba-aba (jeda acak, rahasia).
    Ready,
    /// Duel Refleks: aba-aba sudah keluar.
    Go,
    /// Duel Refleks: hasil ronde.
    Result,
    /// Ular Tangga: sedang main.
    Playing,
    Done,
}

impl Phase {
    fn name(self) -> &'static str {
        match self {
            Phase::Lobby => "lobby",
            Phase::Ready => "ready",
            Phase::Go => "go",
            Phase::Result => "result",
            Phase::Playing => "playing",
            Phase::Done => "done",
        }
    }
}

#[derive(Debug, Clone)]
pub(super) struct Session {
    pub id: u32,
    pub kind: Kind,
    pub zone: String,
    pub host: PlayerId,
    pub players: Vec<PlayerId>,
    pub phase: Phase,
    /// Batas waktu fase saat ini (aba-aba, jendela tekan, hasil, giliran).
    pub until: Option<Instant>,
    // Duel Refleks
    pub round: u32,
    pub scores: BTreeMap<PlayerId, u32>,
    pub go_at: Option<Instant>,
    pub false_starts: BTreeSet<PlayerId>,
    pub round_winner: Option<PlayerId>,
    pub reaction_ms: Option<u32>,
    // Ular Tangga
    pub pos: BTreeMap<PlayerId, u32>,
    pub turn: usize,
    pub last_roll: Option<RollView>,
    pub winner: Option<PlayerId>,
}

impl Session {
    fn new(id: u32, kind: Kind, zone: String, host: PlayerId) -> Session {
        Session {
            id,
            kind,
            zone,
            host,
            players: vec![host],
            phase: Phase::Lobby,
            until: None,
            round: 0,
            scores: BTreeMap::new(),
            go_at: None,
            false_starts: BTreeSet::new(),
            round_winner: None,
            reaction_ms: None,
            pos: BTreeMap::new(),
            turn: 0,
            last_roll: None,
            winner: None,
        }
    }

    fn in_progress(&self) -> bool {
        !matches!(self.phase, Phase::Lobby | Phase::Done)
    }

    fn current(&self) -> Option<PlayerId> {
        (self.phase == Phase::Playing)
            .then(|| self.players.get(self.turn).copied())
            .flatten()
    }
}

/// Kotak tujuan Ular Tangga: (kotak setelah dadu, kotak akhir, lewat apa).
pub fn board_move(from: u32, dice: u32) -> (u32, u32, Option<&'static str>) {
    let mut landed = from + dice;
    let mut via = None;
    if landed > BOARD_END {
        landed = BOARD_END - (landed - BOARD_END);
        via = Some("bounce");
    }
    match BOARD_JUMPS.iter().find(|(a, _)| *a == landed) {
        Some(&(_, to)) => (
            landed,
            to,
            Some(if to > landed { "ladder" } else { "snake" }),
        ),
        None => (landed, landed, via),
    }
}

impl Hub {
    /// Zona game tempat pemain berada (bila ada).
    fn games_zone_of(&self, id: PlayerId) -> Option<String> {
        match &self.players.get(&id)?.space {
            Space::Zone(z) if self.world.zone(z).is_some_and(|zn| zn.games) => Some(z.clone()),
            _ => None,
        }
    }

    fn session_of(&self, id: PlayerId) -> Option<u32> {
        self.sessions
            .values()
            .find(|s| s.players.contains(&id))
            .map(|s| s.id)
    }

    fn session_view(&self, s: &Session, now: Instant) -> SessionView {
        let name = |id: &PlayerId| {
            self.players
                .get(id)
                .map(|p| p.info.name.clone())
                .unwrap_or_else(|| "?".into())
        };
        SessionView {
            id: s.id,
            kind: s.kind.name().into(),
            host: s.host,
            players: s
                .players
                .iter()
                .map(|id| GamePlayerView {
                    id: *id,
                    name: name(id),
                    score: s.scores.get(id).copied().unwrap_or(0),
                    pos: s.pos.get(id).copied().unwrap_or(0),
                })
                .collect(),
            max_players: s.kind.max(),
            phase: s.phase.name().into(),
            round: s.round,
            rounds: PARTY_ROUNDS,
            round_winner: s.round_winner,
            reaction_ms: s.reaction_ms,
            false_starts: s.false_starts.iter().copied().collect(),
            turn: s.current(),
            last_roll: s.last_roll.clone(),
            winner: s.winner,
            // Jeda aba-aba dirahasiakan supaya tidak bisa ditebak.
            secs_left: s
                .until
                .filter(|_| s.phase != Phase::Ready)
                .map(|u| u.saturating_duration_since(now).as_secs_f64()),
            jumps: if s.kind == Kind::Board {
                BOARD_JUMPS.to_vec()
            } else {
                vec![]
            },
        }
    }

    /// Kirim daftar sesi zona ini ke semua penghuninya.
    fn games_msg(&self, zone: &str, now: Instant) -> Outbox {
        let sessions: Vec<SessionView> = self
            .sessions
            .values()
            .filter(|s| s.zone == zone)
            .map(|s| self.session_view(s, now))
            .collect();
        self.occupants(zone)
            .into_iter()
            .map(|pid| {
                (
                    pid,
                    ServerMsg::Games {
                        zone: Some(zone.to_string()),
                        sessions: sessions.clone(),
                    },
                )
            })
            .collect()
    }

    pub(super) fn game_create(&mut self, id: PlayerId, kind: &str, now: Instant) -> Outbox {
        let Some(zone) = self.games_zone_of(id) else {
            return err(id, "Game hanya bisa dimainkan di Sudut Game.");
        };
        let kind = match kind {
            "party" => Kind::Party,
            "board" => Kind::Board,
            _ => return err(id, "jenis game tidak dikenal"),
        };
        if self.session_of(id).is_some() {
            return err(
                id,
                "Kamu sudah ikut satu sesi. Keluar dulu untuk membuat yang baru.",
            );
        }
        if self.sessions.values().filter(|s| s.zone == zone).count() >= MAX_SESSIONS_PER_ZONE {
            return err(
                id,
                "Sudah terlalu banyak sesi di sini. Gabung sesi yang ada.",
            );
        }
        self.next_session += 1;
        let sid = self.next_session;
        self.sessions
            .insert(sid, Session::new(sid, kind, zone.clone(), id));
        self.games_msg(&zone, now)
    }

    pub(super) fn game_join(&mut self, id: PlayerId, sid: u32, now: Instant) -> Outbox {
        let Some(zone) = self.games_zone_of(id) else {
            return err(id, "Masuk ke Sudut Game dulu untuk ikut main.");
        };
        if let Some(cur) = self.session_of(id) {
            return if cur == sid {
                vec![]
            } else {
                err(id, "Kamu sudah ikut sesi lain. Keluar dulu.")
            };
        }
        let Some(s) = self.sessions.get_mut(&sid) else {
            return err(id, "Sesi itu sudah tidak ada.");
        };
        if s.zone != zone {
            return err(id, "Sesi itu ada di ruangan lain.");
        }
        if s.in_progress() {
            return err(id, "Permainan sedang berjalan. Tunggu ronde berikutnya.");
        }
        if s.players.len() >= s.kind.max() {
            return err(
                id,
                &format!("{} penuh (maks {} orang).", s.kind.title(), s.kind.max()),
            );
        }
        s.players.push(id);
        self.games_msg(&zone, now)
    }

    pub(super) fn game_leave(&mut self, id: PlayerId, now: Instant) -> Outbox {
        match self.session_of(id) {
            Some(sid) => self.remove_from_session(sid, id, now),
            None => vec![],
        }
    }

    /// Keluarkan pemain dari sesi; sesi kosong dihapus, host berpindah, dan
    /// permainan yang tinggal satu pemain selesai.
    fn remove_from_session(&mut self, sid: u32, id: PlayerId, now: Instant) -> Outbox {
        let Some(s) = self.sessions.get_mut(&sid) else {
            return vec![];
        };
        let zone = s.zone.clone();
        let idx = s.players.iter().position(|p| *p == id);
        if let Some(i) = idx {
            s.players.remove(i);
            // Jaga giliran Ular Tangga tetap pada pemain yang benar.
            if s.kind == Kind::Board && s.phase == Phase::Playing {
                if i < s.turn {
                    s.turn -= 1;
                }
                if s.turn >= s.players.len() {
                    s.turn = 0;
                }
                s.until = Some(now + TURN_TIMEOUT);
            }
        }
        s.false_starts.remove(&id);
        if s.players.is_empty() {
            self.sessions.remove(&sid);
        } else {
            if s.host == id {
                s.host = s.players[0];
            }
            if s.in_progress() && s.players.len() < 2 {
                s.phase = Phase::Done;
                s.until = None;
                if s.kind == Kind::Board {
                    s.winner = s.players.first().copied();
                }
            }
        }
        self.games_msg(&zone, now)
    }

    pub(super) fn game_start(&mut self, id: PlayerId, now: Instant) -> Outbox {
        let Some(sid) = self.session_of(id) else {
            return err(id, "Kamu belum ikut sesi game.");
        };
        let ready_ms = self.rand_range(READY_MIN_MS, READY_MAX_MS);
        let s = self.sessions.get_mut(&sid).unwrap();
        if s.host != id {
            return err(id, "Hanya host yang bisa memulai.");
        }
        if s.in_progress() {
            return err(id, "Permainan sudah berjalan.");
        }
        if s.players.len() < 2 {
            return err(id, "Butuh minimal 2 pemain.");
        }
        s.winner = None;
        s.last_roll = None;
        s.round_winner = None;
        s.reaction_ms = None;
        s.false_starts.clear();
        s.scores = s.players.iter().map(|p| (*p, 0)).collect();
        s.pos = s.players.iter().map(|p| (*p, 0)).collect();
        match s.kind {
            Kind::Party => {
                s.round = 1;
                s.phase = Phase::Ready;
                s.go_at = None;
                s.until = Some(now + Duration::from_millis(ready_ms as u64));
            }
            Kind::Board => {
                s.round = 0;
                s.turn = 0;
                s.phase = Phase::Playing;
                s.until = Some(now + TURN_TIMEOUT);
            }
        }
        let zone = s.zone.clone();
        self.games_msg(&zone, now)
    }

    pub(super) fn game_react(&mut self, id: PlayerId, now: Instant) -> Outbox {
        let Some(sid) = self.session_of(id) else {
            return vec![];
        };
        let s = self.sessions.get_mut(&sid).unwrap();
        if s.kind != Kind::Party {
            return vec![];
        }
        match s.phase {
            Phase::Ready => {
                // Curi start: gugur di ronde ini.
                if !s.false_starts.insert(id) {
                    return vec![];
                }
                if s.players.iter().all(|p| s.false_starts.contains(p)) {
                    s.phase = Phase::Result;
                    s.round_winner = None;
                    s.reaction_ms = None;
                    s.until = Some(now + RESULT_SHOW);
                }
            }
            Phase::Go => {
                if s.false_starts.contains(&id) || s.round_winner.is_some() {
                    return vec![];
                }
                let ms = s
                    .go_at
                    .map(|g| now.saturating_duration_since(g).as_millis() as u32);
                s.round_winner = Some(id);
                s.reaction_ms = ms;
                *s.scores.entry(id).or_insert(0) += 1;
                s.phase = Phase::Result;
                s.until = Some(now + RESULT_SHOW);
            }
            _ => return vec![],
        }
        let zone = s.zone.clone();
        self.games_msg(&zone, now)
    }

    pub(super) fn game_roll(&mut self, id: PlayerId, now: Instant) -> Outbox {
        let Some(sid) = self.session_of(id) else {
            return err(id, "Kamu belum ikut sesi game.");
        };
        let s = &self.sessions[&sid];
        if s.kind != Kind::Board || s.phase != Phase::Playing {
            return vec![];
        }
        if s.current() != Some(id) {
            return err(id, "Belum giliranmu.");
        }
        self.board_roll(sid, false, now)
    }

    fn board_roll(&mut self, sid: u32, auto: bool, now: Instant) -> Outbox {
        let dice = self.rand_range(1, 6);
        let s = self.sessions.get_mut(&sid).unwrap();
        let Some(who) = s.current() else {
            return vec![];
        };
        let from = s.pos.get(&who).copied().unwrap_or(0);
        let (landed, to, via) = board_move(from, dice);
        s.pos.insert(who, to);
        s.last_roll = Some(RollView {
            id: who,
            dice,
            from,
            landed,
            to,
            via: via.map(String::from),
            auto,
        });
        s.round += 1;
        if to == BOARD_END {
            s.winner = Some(who);
            s.phase = Phase::Done;
            s.until = None;
        } else {
            s.turn = (s.turn + 1) % s.players.len();
            s.until = Some(now + TURN_TIMEOUT);
        }
        let zone = s.zone.clone();
        self.games_msg(&zone, now)
    }

    /// Pengatur waktu: aba-aba Duel Refleks, ronde berikutnya, giliran macet.
    pub(super) fn games_tick(&mut self, now: Instant) -> Outbox {
        let due: Vec<u32> = self
            .sessions
            .values()
            .filter(|s| s.until.is_some_and(|u| now >= u))
            .map(|s| s.id)
            .collect();
        let mut out = Vec::new();
        for sid in due {
            let ready_ms = self.rand_range(READY_MIN_MS, READY_MAX_MS);
            let s = self.sessions.get_mut(&sid).unwrap();
            match s.phase {
                Phase::Ready => {
                    s.phase = Phase::Go;
                    s.go_at = Some(now);
                    s.until = Some(now + GO_WINDOW);
                }
                Phase::Go => {
                    // Tidak ada yang menekan.
                    s.phase = Phase::Result;
                    s.round_winner = None;
                    s.reaction_ms = None;
                    s.until = Some(now + RESULT_SHOW);
                }
                Phase::Result => {
                    if s.round >= PARTY_ROUNDS {
                        s.phase = Phase::Done;
                        s.until = None;
                        let best = s.scores.values().copied().max().unwrap_or(0);
                        let top: Vec<_> = s
                            .scores
                            .iter()
                            .filter(|(_, v)| **v == best && best > 0)
                            .map(|(k, _)| *k)
                            .collect();
                        // Seri = tanpa pemenang tunggal.
                        s.winner = (top.len() == 1).then(|| top[0]);
                    } else {
                        s.round += 1;
                        s.phase = Phase::Ready;
                        s.false_starts.clear();
                        s.round_winner = None;
                        s.reaction_ms = None;
                        s.go_at = None;
                        s.until = Some(now + Duration::from_millis(ready_ms as u64));
                    }
                }
                Phase::Playing => {
                    out.extend(self.board_roll(sid, true, now));
                    continue;
                }
                Phase::Lobby | Phase::Done => {
                    s.until = None;
                }
            }
            let zone = self.sessions[&sid].zone.clone();
            out.extend(self.games_msg(&zone, now));
        }
        out
    }

    /// Setelah space dihitung ulang: yang keluar zona game keluar dari sesinya;
    /// yang baru masuk zona game menerima daftar sesi.
    pub(super) fn games_on_space_change(&mut self) -> Outbox {
        let now = Instant::now();
        let mut out = Vec::new();
        let left: Vec<(u32, PlayerId)> = self
            .sessions
            .values()
            .flat_map(|s| s.players.iter().map(move |p| (s.id, *p, s.zone.clone())))
            .filter(|(_, p, zone)| self.games_zone_of(*p).as_deref() != Some(zone.as_str()))
            .map(|(sid, p, _)| (sid, p))
            .collect();
        for (sid, p) in left {
            out.extend(self.remove_from_session(sid, p, now));
        }
        let ids: Vec<PlayerId> = self.players.keys().copied().collect();
        for id in ids {
            let zone = self.games_zone_of(id);
            if self.players[&id].sent_games == zone {
                continue;
            }
            self.players.get_mut(&id).unwrap().sent_games = zone.clone();
            let sessions = match &zone {
                Some(z) => self
                    .sessions
                    .values()
                    .filter(|s| &s.zone == z)
                    .map(|s| self.session_view(s, now))
                    .collect(),
                None => vec![],
            };
            out.push((id, ServerMsg::Games { zone, sessions }));
        }
        out
    }

    pub(super) fn games_on_leave(&mut self, id: PlayerId) -> Outbox {
        match self.session_of(id) {
            Some(sid) => self.remove_from_session(sid, id, Instant::now()),
            None => vec![],
        }
    }
}

#[cfg(test)]
mod tests {
    use super::super::testkit::*;
    use super::*;

    /// Masuk Sudut Game lewat pintu barat (x 50, z 34.8..37.2).
    const INTO_GAME: &[(f64, f64)] = &[(48.0, 18.25), (49.0, 36.0), (52.0, 36.0), (52.0, 38.0)];

    fn sessions(out: &Outbox, to: PlayerId) -> Option<Vec<SessionView>> {
        out.iter().rev().find_map(|(t, m)| match m {
            ServerMsg::Games { sessions, .. } if *t == to => Some(sessions.clone()),
            _ => None,
        })
    }

    fn view(s: &T, sid: u32) -> SessionView {
        s.h.session_view(&s.h.sessions[&sid], s.t)
    }

    fn in_game(n: i64) -> T {
        let mut s = setup(n);
        for id in 1..=n {
            s.walk(id, INTO_GAME);
        }
        s
    }

    #[test]
    fn lobby_only_inside_game_corner_and_lists_go_to_occupants_only() {
        let mut s = setup(3);
        assert!(has_error(
            &s.send(
                1,
                ClientMsg::GameCreate {
                    kind: "party".into()
                }
            ),
            1
        ));
        s.walk(1, INTO_GAME);
        s.walk(2, INTO_GAME);
        let out = s.send(
            1,
            ClientMsg::GameCreate {
                kind: "board".into(),
            },
        );
        let list = sessions(&out, 2).expect("P2 di Sudut Game menerima daftar");
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].kind, "board");
        assert!(
            sessions(&out, 3).is_none(),
            "P3 di luar tidak menerima apa pun"
        );
        // P3 tidak bisa bergabung dari luar.
        assert!(has_error(
            &s.send(
                3,
                ClientMsg::GameJoin {
                    session: list[0].id
                }
            ),
            3
        ));
        // Masuk zona → langsung menerima daftar sesi.
        let out = s.walk(3, INTO_GAME);
        assert_eq!(sessions(&out, 3).map(|l| l.len()), Some(1));
        assert!(!has_error(
            &s.send(
                3,
                ClientMsg::GameJoin {
                    session: list[0].id
                }
            ),
            3
        ));
        assert_eq!(view(&s, list[0].id).players.len(), 2);
    }

    #[test]
    fn board_turns_dice_and_snakes_ladders() {
        let mut s = in_game(3);
        s.h.seed(42);
        s.send(
            1,
            ClientMsg::GameCreate {
                kind: "board".into(),
            },
        );
        let sid = s.h.session_of(1).unwrap();
        s.send(2, ClientMsg::GameJoin { session: sid });
        // Bukan host tidak bisa mulai; host butuh ≥ 2 pemain (sudah 2).
        assert!(has_error(&s.send(2, ClientMsg::GameStart), 2));
        s.send(1, ClientMsg::GameStart);
        assert_eq!(view(&s, sid).phase, "playing");
        // Sedang main: tidak bisa bergabung.
        assert!(has_error(
            &s.send(3, ClientMsg::GameJoin { session: sid }),
            3
        ));
        // Bukan giliran P2.
        assert!(has_error(&s.send(2, ClientMsg::GameRoll), 2));
        assert_eq!(view(&s, sid).turn, Some(1));
        s.send(1, ClientMsg::GameRoll);
        let v = view(&s, sid);
        let r = v.last_roll.clone().unwrap();
        assert!((1..=6).contains(&r.dice));
        assert_eq!(r.from, 0);
        assert_eq!(v.players[0].pos, r.to);
        assert_eq!(v.turn, Some(2), "giliran pindah");
        // Main terus sampai ada pemenang (dadu dari server).
        let mut guard = 0;
        while view(&s, sid).phase == "playing" {
            let turn = view(&s, sid).turn.unwrap();
            s.send(turn, ClientMsg::GameRoll);
            guard += 1;
            assert!(guard < 2000);
        }
        let v = view(&s, sid);
        assert_eq!(v.phase, "done");
        let w = v.winner.unwrap();
        assert_eq!(v.players.iter().find(|p| p.id == w).unwrap().pos, BOARD_END);
    }

    #[test]
    fn board_rules() {
        assert_eq!(board_move(0, 4), (4, 14, Some("ladder")));
        assert_eq!(board_move(12, 5), (17, 7, Some("snake")));
        assert_eq!(board_move(97, 3), (100, 100, None));
        // Lewat 100 memantul: 98 + 5 = 103 → 97.
        assert_eq!(board_move(98, 5), (97, 97, Some("bounce")));
        // Memantul ke kepala ular 99? 97 + 5 = 102 → 98 (bukan ular).
        assert_eq!(board_move(97, 5), (98, 98, Some("bounce")));
        assert_eq!(board_move(96, 5), (99, 78, Some("snake")));
        for (a, b) in BOARD_JUMPS {
            assert!(*a > 0 && *a < BOARD_END && *b > 0 && *b < BOARD_END && a != b);
        }
    }

    #[test]
    fn idle_board_turn_is_auto_rolled() {
        let mut s = in_game(2);
        s.send(
            1,
            ClientMsg::GameCreate {
                kind: "board".into(),
            },
        );
        let sid = s.h.session_of(1).unwrap();
        s.send(2, ClientMsg::GameJoin { session: sid });
        s.send(1, ClientMsg::GameStart);
        s.t += TURN_TIMEOUT + Duration::from_millis(10);
        let out = s.h.tick(s.t);
        assert!(sessions(&out, 2).is_some());
        let v = view(&s, sid);
        assert!(v.last_roll.unwrap().auto);
        assert_eq!(v.turn, Some(2));
    }

    #[test]
    fn party_reaction_rounds_false_starts_and_winner() {
        let mut s = in_game(3);
        s.send(
            1,
            ClientMsg::GameCreate {
                kind: "party".into(),
            },
        );
        let sid = s.h.session_of(1).unwrap();
        s.send(2, ClientMsg::GameJoin { session: sid });
        s.send(3, ClientMsg::GameJoin { session: sid });
        s.send(1, ClientMsg::GameStart);
        assert_eq!(view(&s, sid).phase, "ready");
        assert_eq!(view(&s, sid).secs_left, None, "jeda aba-aba rahasia");
        // P3 curi start → gugur ronde ini.
        s.h.handle(3, ClientMsg::GameReact, s.t);
        assert_eq!(view(&s, sid).false_starts, vec![3]);
        for round in 1..=PARTY_ROUNDS {
            // Tunggu aba-aba.
            s.t += Duration::from_millis(READY_MAX_MS as u64 + 10);
            s.h.tick(s.t);
            assert_eq!(view(&s, sid).phase, "go", "ronde {round}");
            // P3 (curi start) menekan dulu tapi tidak dihitung di ronde 1.
            if round == 1 {
                s.h.handle(3, ClientMsg::GameReact, s.t + Duration::from_millis(100));
            }
            // P2 menang ronde ganjil, P1 ronde genap.
            let who = if round % 2 == 1 { 2 } else { 1 };
            s.h.handle(who, ClientMsg::GameReact, s.t + Duration::from_millis(250));
            let v = view(&s, sid);
            assert_eq!(v.phase, "result");
            assert_eq!(v.round_winner, Some(who));
            assert_eq!(v.reaction_ms, Some(250));
            // Tekanan kedua di ronde yang sama diabaikan.
            s.h.handle(1, ClientMsg::GameReact, s.t + Duration::from_millis(300));
            assert_eq!(view(&s, sid).round_winner, Some(who));
            s.t += Duration::from_millis(2600);
            s.h.tick(s.t);
        }
        let v = view(&s, sid);
        assert_eq!(v.phase, "done");
        assert_eq!(v.winner, Some(2), "P2 menang 3–2");
        assert_eq!(v.players.iter().find(|p| p.id == 2).unwrap().score, 3);
        assert_eq!(v.players.iter().find(|p| p.id == 3).unwrap().score, 0);
        // Host bisa mengulang.
        s.send(1, ClientMsg::GameStart);
        assert_eq!(view(&s, sid).phase, "ready");
        assert_eq!(view(&s, sid).players[1].score, 0);
    }

    #[test]
    fn nobody_presses_round_ends_without_winner() {
        let mut s = in_game(2);
        s.send(
            1,
            ClientMsg::GameCreate {
                kind: "party".into(),
            },
        );
        let sid = s.h.session_of(1).unwrap();
        s.send(2, ClientMsg::GameJoin { session: sid });
        s.send(1, ClientMsg::GameStart);
        s.t += Duration::from_millis(READY_MAX_MS as u64 + 10);
        s.h.tick(s.t);
        s.t += GO_WINDOW + Duration::from_millis(10);
        s.h.tick(s.t);
        let v = view(&s, sid);
        assert_eq!((v.phase.as_str(), v.round_winner), ("result", None));
    }

    #[test]
    fn leaving_the_zone_leaves_the_session_and_last_player_wins_board() {
        let mut s = in_game(2);
        s.send(
            1,
            ClientMsg::GameCreate {
                kind: "board".into(),
            },
        );
        let sid = s.h.session_of(1).unwrap();
        s.send(2, ClientMsg::GameJoin { session: sid });
        s.send(1, ClientMsg::GameStart);
        // Host keluar ruangan → keluar sesi, host pindah, sisa satu pemain menang.
        let out = s.walk(1, &[(52.0, 36.0), (48.0, 36.0)]);
        assert_eq!(
            sessions(&out, 1),
            Some(vec![]),
            "di luar zona: daftar kosong"
        );
        let v = view(&s, sid);
        assert_eq!(v.host, 2);
        assert_eq!((v.phase.as_str(), v.winner), ("done", Some(2)));
        // Pemain terakhir keluar → sesi hilang.
        s.send(2, ClientMsg::GameLeave);
        assert!(s.h.sessions.is_empty());
    }

    #[test]
    fn capacity_and_one_session_per_player() {
        let mut s = in_game(6);
        s.send(
            1,
            ClientMsg::GameCreate {
                kind: "board".into(),
            },
        );
        let sid = s.h.session_of(1).unwrap();
        assert!(has_error(
            &s.send(
                1,
                ClientMsg::GameCreate {
                    kind: "party".into()
                }
            ),
            1
        ));
        for id in 2..=4 {
            assert!(!has_error(
                &s.send(id, ClientMsg::GameJoin { session: sid }),
                id
            ));
        }
        assert!(
            has_error(&s.send(5, ClientMsg::GameJoin { session: sid }), 5),
            "maks 4"
        );
        assert!(has_error(
            &s.send(
                6,
                ClientMsg::GameCreate {
                    kind: "catur".into()
                }
            ),
            6
        ));
    }
}
