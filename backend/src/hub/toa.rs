//! Toa pengumuman ke seluruh kantor (Tahap 3) — satu-satunya pengecualian
//! model space, memang untuk pengumuman.
//!
//! - Teks pengumuman tampil sebagai banner di layar semua orang.
//! - Selama toa aktif (maks 30 detik), server mengizinkan sinyal WebRTC antara
//!   pengumum dan siapa pun, supaya suara mic pengumum (bila menyala)
//!   terdengar semua orang. Klien membuat koneksi khusus toa yang hanya
//!   membawa audio pengumum (satu arah).
//! - Satu toa aktif pada satu waktu; cooldown 60 detik per pengguna.
//! - Pengumum bisa berhenti kapan saja; admin bisa mematikan toa orang lain.
//! - Semua pengumuman tercatat di log audit.

use super::*;

pub const TOA_MAX_SECS: u64 = 30;
pub const TOA_COOLDOWN: Duration = Duration::from_secs(60);
pub const TOA_MAX_CHARS: usize = 200;

#[derive(Debug, Clone)]
pub(super) struct Toa {
    pub by: PlayerId,
    pub name: String,
    pub text: String,
    /// "text" | "voice"
    pub kind: String,
    pub until: Instant,
}

impl Hub {
    /// Pemain yang sedang memegang toa (untuk izin sinyal WebRTC).
    pub fn toa_holder(&self) -> Option<PlayerId> {
        self.toa.as_ref().map(|t| t.by)
    }

    pub fn toa_view(&self, now: Instant) -> Option<ToaView> {
        self.toa.as_ref().map(|t| ToaView {
            id: t.by,
            name: t.name.clone(),
            text: t.text.clone(),
            kind: t.kind.clone(),
            secs_left: t.until.saturating_duration_since(now).as_secs_f64(),
            mic: self.players.get(&t.by).is_some_and(|p| p.mic),
        })
    }

    pub(super) fn toa_msg(&self, now: Instant) -> Outbox {
        self.broadcast(
            ServerMsg::Toa {
                toa: self.toa_view(now),
            },
            None,
        )
    }

    pub(super) fn handle_toa(&mut self, id: PlayerId, text: String, now: Instant) -> Outbox {
        let text = text.trim().to_string();
        if text.is_empty() {
            return err(id, "Tulis isi pengumumannya dulu.");
        }
        if text.chars().count() > TOA_MAX_CHARS {
            return err(
                id,
                &format!("Pengumuman maksimal {TOA_MAX_CHARS} karakter."),
            );
        }
        if text.chars().any(|c| c.is_control()) {
            return err(id, "Pengumuman tidak boleh berisi karakter kontrol.");
        }
        if let Some(t) = &self.toa {
            return err(
                id,
                &if t.by == id {
                    "Toa-mu masih menyala.".to_string()
                } else {
                    format!("{} sedang memakai toa. Tunggu sampai selesai.", t.name)
                },
            );
        }
        self.start_toa(id, "text", text.clone(), now, ("toa", text))
    }

    /// Pengumuman suara dari podium Area Presentasi. Aturan sama
    /// dengan toa teks (satu sekaligus, maks 30 detik, cooldown 60 detik,
    /// audit, admin bisa mematikan), plus: harus berdiri di podium dan
    /// mic menyala. Suara disiarkan ke semua orang online lewat jalur toa
    /// yang sama (peer space tetap terhubung, volume percakapan diturunkan
    /// di klien selama pengumuman).
    pub(super) fn handle_announce(&mut self, id: PlayerId, now: Instant) -> Outbox {
        let Some(spot) = self.world.announce_spot.clone() else {
            return err(id, "Podium pengumuman belum diatur di denah ini.");
        };
        let p = &self.players[&id];
        if !spot.contains(p.x, p.z) {
            return err(
                id,
                &format!(
                    "Naik dulu ke {} untuk mengumumkan dengan suara.",
                    spot.label
                ),
            );
        }
        if !p.mic {
            return err(id, "Nyalakan mic dulu untuk pengumuman suara.");
        }
        if let Some(t) = &self.toa {
            return err(
                id,
                &if t.by == id {
                    "Pengumumanmu masih menyala.".to_string()
                } else {
                    format!("{} sedang mengumumkan. Tunggu sampai selesai.", t.name)
                },
            );
        }
        let detail = format!("pengumuman suara dari {}", spot.label);
        self.start_toa(id, "voice", String::new(), now, ("announce_voice", detail))
    }

    fn start_toa(
        &mut self,
        id: PlayerId,
        kind: &str,
        text: String,
        now: Instant,
        audit: (&str, String),
    ) -> Outbox {
        let p = self.players.get_mut(&id).unwrap();
        if let Some(last) = p.toa_last {
            let since = now.saturating_duration_since(last);
            if since < TOA_COOLDOWN {
                let wait = (TOA_COOLDOWN - since).as_secs().max(1);
                return err(
                    id,
                    &format!("Pengumuman bisa dipakai lagi {wait} detik lagi."),
                );
            }
        }
        p.toa_last = Some(now);
        let name = p.info.name.clone();
        let _ = self.db.audit(Some(id), audit.0, &audit.1);
        self.toa = Some(Toa {
            by: id,
            name,
            text,
            kind: kind.to_string(),
            until: now + Duration::from_secs(TOA_MAX_SECS),
        });
        self.toa_msg(now)
    }

    pub(super) fn handle_toa_stop(&mut self, id: PlayerId, target: Option<PlayerId>) -> Outbox {
        let Some(t) = self.toa.clone() else {
            return vec![];
        };
        let target = target.unwrap_or(id);
        if target != t.by {
            return vec![];
        }
        let mut out = Vec::new();
        if t.by != id {
            if !self.players[&id].info.is_admin {
                return err(id, "Hanya admin yang bisa mematikan toa orang lain.");
            }
            let admin = self.players[&id].info.name.clone();
            let _ = self.db.audit(
                Some(id),
                "toa_stop_admin",
                &format!("toa {} dimatikan", t.name),
            );
            out.push((
                t.by,
                ServerMsg::Notice {
                    message: format!("Toa-mu dimatikan oleh admin {admin}."),
                },
            ));
        }
        self.toa = None;
        out.extend(self.toa_msg(Instant::now()));
        out
    }

    pub(super) fn toa_tick(&mut self, now: Instant) -> Outbox {
        if self.toa.as_ref().is_some_and(|t| now >= t.until) {
            let by = self.toa.take().unwrap().by;
            let mut out = self.toa_msg(now);
            out.push((
                by,
                ServerMsg::Notice {
                    message: format!("Toa selesai (maks {TOA_MAX_SECS} detik)."),
                },
            ));
            return out;
        }
        vec![]
    }

    pub(super) fn toa_on_leave(&mut self, id: PlayerId) -> Outbox {
        if self.toa.as_ref().is_some_and(|t| t.by == id) {
            self.toa = None;
            return self.toa_msg(Instant::now());
        }
        vec![]
    }
}

#[cfg(test)]
mod tests {
    use super::super::testkit::*;
    use super::*;
    use serde_json::json;

    fn toa(s: &mut T, id: PlayerId, text: &str) -> Outbox {
        s.send(id, ClientMsg::Toa { text: text.into() })
    }

    #[test]
    fn announcement_reaches_everyone_in_every_space_and_is_audited() {
        let mut s = setup(3);
        s.walk(2, TO_MEETING);
        s.walk(3, TO_DESK_A1);
        let out = toa(&mut s, 1, "Makan siang sudah datang di pantry!");
        for id in [1, 2, 3] {
            assert!(
                out.iter().any(|(to, m)| *to == id
                    && matches!(m, ServerMsg::Toa { toa: Some(t) } if t.id == 1 && t.text.contains("pantry"))),
                "P{id} menerima banner"
            );
        }
        let audit = s.db.recent_audit(5).unwrap();
        assert!(
            audit
                .iter()
                .any(|a| a.action == "toa" && a.detail.contains("pantry"))
        );
        // Selama toa aktif, sinyal WebRTC pengumum ↔ siapa pun diteruskan
        // (P1 tidak terhubung dengan P2 di ruang meeting).
        assert!(!s.h.peers(1).contains(&2));
        let out = s.send(
            1,
            ClientMsg::Rtc {
                to: 2,
                data: json!({ "toa": true, "x": 1 }),
            },
        );
        assert!(matches!(
            out.as_slice(),
            [(2, ServerMsg::Rtc { from: 1, .. })]
        ));
        let out = s.send(
            2,
            ClientMsg::Rtc {
                to: 1,
                data: json!({ "toa": true }),
            },
        );
        assert!(matches!(
            out.as_slice(),
            [(1, ServerMsg::Rtc { from: 2, .. })]
        ));
        // Tapi bukan antar pendengar (P2 ↔ P3) dan bukan tanpa penanda toa.
        assert!(
            s.send(
                2,
                ClientMsg::Rtc {
                    to: 3,
                    data: json!({ "toa": true })
                }
            )
            .is_empty()
        );
        assert!(
            s.send(
                1,
                ClientMsg::Rtc {
                    to: 2,
                    data: json!({ "x": 1 })
                }
            )
            .is_empty()
        );
    }

    #[test]
    fn one_toa_at_a_time_with_cooldown_and_max_duration() {
        let mut s = setup(2);
        toa(&mut s, 1, "Halo semua");
        assert!(
            has_error(&toa(&mut s, 2, "Saya juga"), 2),
            "satu toa sekaligus"
        );
        // Berhenti sendiri, lalu langsung coba lagi → cooldown.
        let out = s.send(1, ClientMsg::ToaStop { id: None });
        assert!(
            out.iter()
                .any(|(_, m)| matches!(m, ServerMsg::Toa { toa: None }))
        );
        assert!(has_error(&toa(&mut s, 1, "Lagi"), 1), "cooldown 60 detik");
        // Orang lain boleh setelah toa berhenti.
        assert!(!has_error(&toa(&mut s, 2, "Giliran saya"), 2));
        // Habis 30 detik → mati sendiri.
        s.t += Duration::from_secs(TOA_MAX_SECS + 1);
        let out = s.h.tick(s.t);
        assert!(
            out.iter()
                .any(|(_, m)| matches!(m, ServerMsg::Toa { toa: None }))
        );
        assert!(s.h.toa_holder().is_none());
        // Setelah cooldown P1 bisa lagi.
        s.t += TOA_COOLDOWN;
        assert!(!has_error(&toa(&mut s, 1, "Rapat jam 3"), 1));
    }

    #[test]
    fn admin_can_stop_someone_elses_toa_but_others_cannot() {
        let mut s = setup(3);
        toa(&mut s, 2, "Ada yang lihat charger saya?");
        let out = s.send(3, ClientMsg::ToaStop { id: Some(2) });
        assert!(has_error(&out, 3));
        assert_eq!(s.h.toa_holder(), Some(2));
        let out = s.send(1, ClientMsg::ToaStop { id: Some(2) });
        assert!(
            out.iter()
                .any(|(to, m)| *to == 2 && matches!(m, ServerMsg::Notice { .. }))
        );
        assert!(s.h.toa_holder().is_none());
        let audit = s.db.recent_audit(5).unwrap();
        assert!(audit.iter().any(|a| a.action == "toa_stop_admin"));
    }

    #[test]
    fn validates_text_and_stops_when_announcer_leaves() {
        let mut s = setup(2);
        assert!(has_error(&toa(&mut s, 1, "   "), 1));
        assert!(has_error(
            &toa(&mut s, 1, &"a".repeat(TOA_MAX_CHARS + 1)),
            1
        ));
        toa(&mut s, 1, "Sampai jumpa");
        let out = s.h.leave(1);
        assert!(
            out.iter()
                .any(|(to, m)| *to == 2 && matches!(m, ServerMsg::Toa { toa: None }))
        );
    }

    #[test]
    fn voice_announce_requires_spot_and_mic_and_is_audited() {
        let mut s = setup(2);
        // Di luar podium (termasuk lingkaran lama dekat spawn): ditolak.
        assert!(has_error(&s.send(1, ClientMsg::Announce), 1));
        s.walk(1, &[(52.5, 24.5)]);
        assert!(
            has_error(&s.send(1, ClientMsg::Announce), 1),
            "lingkaran lama mati"
        );
        // Jalan lewat lorong ke podium Area Presentasi lalu naik ke atasnya.
        s.walk(1, &[(48.0, 18.25), (1.6, 18.25), (1.6, 21.5)]);
        // Mic mati: ditolak.
        assert!(has_error(&s.send(1, ClientMsg::Announce), 1));
        s.send(
            1,
            ClientMsg::Media {
                mic: true,
                cam: false,
            },
        );
        let out = s.send(1, ClientMsg::Announce);
        for id in [1, 2] {
            assert!(out.iter().any(|(to, m)| *to == id
                && matches!(m, ServerMsg::Toa { toa: Some(t) } if t.kind == "voice" && t.id == 1)),
                "P{id} tahu siapa yang mengumumkan");
        }
        let audit = s.db.recent_audit(5).unwrap();
        assert!(audit.iter().any(|a| a.action == "announce_voice"));
        // Berhenti sendiri; cooldown berlaku sama seperti toa.
        s.send(1, ClientMsg::ToaStop { id: None });
        assert!(has_error(&s.send(1, ClientMsg::Announce), 1), "cooldown");
    }
}
