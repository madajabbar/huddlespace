//! Sinyal WebRTC, status mic/kamera, berbagi layar, dan rekam (Tahap 2).
//!
//! Server tidak menyentuh audio/video. Ia hanya:
//! - meneruskan sinyal (offer/answer/ICE) antara dua pemain yang **sedang
//!   terhubung** menurut model space — jadi server yang menentukan siapa boleh
//!   saling dengar/lihat, klien tidak bisa menyambung ke orang di space lain;
//! - menyimpan status mic/kamera/berbagi layar/rekam dan menyiarkannya;
//! - menjaga satu presenter per space, dan menghentikan berbagi layar/rekaman
//!   bila presenter pindah space.
//!
//! Topologi media saat ini mesh per kelompok space. Karena sinyal lewat pesan
//! `rtc` yang generik, lapisan ini bisa diganti SFU tanpa mengubah aturan space.

use super::*;

const MAX_STREAM_ID: usize = 80;

fn valid_stream_id(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= MAX_STREAM_ID
        && s.chars()
            .all(|c| c.is_ascii_alphanumeric() || "-_{}".contains(c))
}

impl Hub {
    pub(super) fn handle_rtc(
        &mut self,
        id: PlayerId,
        to: PlayerId,
        data: serde_json::Value,
    ) -> Outbox {
        // Hanya ke peer yang sedang terhubung. Sinyal terlambat setelah koneksi
        // putus dibuang diam-diam (klien sudah menutup koneksinya).
        if to == id || !self.players.contains_key(&to) {
            return vec![];
        }
        // Toa: selama toa aktif, pengumum ↔ siapa pun boleh bersinyal, khusus
        // koneksi toa (ditandai `toa: true`, hanya membawa audio pengumum).
        let is_toa = data.get("toa").and_then(|v| v.as_bool()) == Some(true);
        let allowed = if is_toa {
            self.toa_holder().is_some_and(|h| h == id || h == to)
        } else {
            self.peers(id).contains(&to)
        };
        if !allowed {
            return vec![];
        }
        vec![(to, ServerMsg::Rtc { from: id, data })]
    }

    fn media_msg(&self, id: PlayerId) -> Outbox {
        let p = &self.players[&id];
        self.broadcast(
            ServerMsg::Media {
                id,
                mic: p.mic,
                cam: p.cam,
                screen: p.screen,
                recording: p.recording,
                screen_stream: p.screen_stream.clone(),
            },
            None,
        )
    }

    /// Laporan keadaan mic/kamera dari klien. Server yang memvalidasi:
    /// hanya transisi mic sungguhan (keadaan berubah dari yang server
    /// tahu) yang dicatat ke log audit sebagai mic_on/mic_off; laporan
    /// keadaan yang sama diabaikan. Transisi mic dibatasi per pengguna
    /// (anti-spam, lihat MIC_CHANGE_*): transisi berlebih diabaikan
    /// seluruhnya — keadaan tidak berubah dan tidak dicatat — sedangkan
    /// perubahan kamera pada pesan yang sama tetap diproses.
    pub(super) fn handle_media(
        &mut self,
        id: PlayerId,
        mic: bool,
        cam: bool,
        now: Instant,
    ) -> Outbox {
        let mic_transition = {
            let p = self.players.get_mut(&id).unwrap();
            if p.mic == mic && p.cam == cam {
                return vec![];
            }
            let mut transition = None;
            if p.mic != mic {
                while p
                    .mic_change_times
                    .front()
                    .is_some_and(|t| now.duration_since(*t) >= super::MIC_CHANGE_WINDOW)
                {
                    p.mic_change_times.pop_front();
                }
                if p.mic_change_times.len() < super::MIC_CHANGE_MAX_IN_WINDOW {
                    p.mic_change_times.push_back(now);
                    p.mic = mic;
                    transition = Some((mic, space_label(&p.space)));
                }
                // Berlebih: mic diabaikan, kamera di bawah tetap diproses.
            }
            if p.cam == cam && transition.is_none() {
                return vec![];
            }
            p.cam = cam;
            transition
        };
        if let Some((on, label)) = mic_transition {
            let _ = self
                .db
                .audit(Some(id), if on { "mic_on" } else { "mic_off" }, &label);
        }
        let mut out = self.media_msg(id);
        // Pengumum menyalakan/mematikan mic saat toa aktif: status toa.mic ikut berubah.
        if self.toa_holder() == Some(id) {
            out.extend(self.toa_msg(now));
        }
        out
    }

    /// Siapa (selain dia) yang sedang berbagi layar di space pemain ini.
    /// Ruangan/meja: siapa pun di zona yang sama. Area terbuka: peer yang terhubung.
    pub fn presenter_near(&self, id: PlayerId) -> Option<PlayerId> {
        let me = self.players.get(&id)?;
        match &me.space {
            Space::Zone(_) => self
                .players
                .values()
                .find(|p| p.info.id != id && p.screen && p.space == me.space)
                .map(|p| p.info.id),
            Space::Open => self
                .peers(id)
                .into_iter()
                .find(|pid| self.players.get(pid).is_some_and(|p| p.screen)),
        }
    }

    pub(super) fn handle_share(
        &mut self,
        id: PlayerId,
        on: bool,
        stream: Option<String>,
    ) -> Outbox {
        if on {
            let Some(stream) = stream.filter(|s| valid_stream_id(s)) else {
                return err(id, "id stream layar tidak valid");
            };
            if let Some(other) = self.presenter_near(id) {
                let name = self.players[&other].info.name.clone();
                return err(
                    id,
                    &format!(
                        "{name} sedang berbagi layar di space ini — satu presenter per space."
                    ),
                );
            }
            let p = self.players.get_mut(&id).unwrap();
            p.screen = true;
            p.screen_stream = Some(stream);
            if p.media_space.is_none() {
                p.media_space = Some(p.space.clone());
            }
        } else {
            let p = self.players.get_mut(&id).unwrap();
            if !p.screen {
                return vec![];
            }
            p.screen = false;
            p.screen_stream = None;
            // Record hanya untuk presenter: berhenti berbagi = berhenti merekam.
            if p.recording {
                p.recording = false;
                let label = space_label(&p.space);
                let _ = self.db.audit(
                    Some(id),
                    "record_stop",
                    &format!("{label} (berbagi layar berhenti)"),
                );
            }
            p.media_space = None;
        }
        self.media_msg(id)
    }

    pub(super) fn handle_record(&mut self, id: PlayerId, on: bool) -> Outbox {
        // Sesuai protokol: hanya presenter yang sedang berbagi layar di
        // space ini yang boleh menyalakan record (badge REC + audit).
        // Berhenti selalu boleh bila sedang merekam, supaya tidak terjebak.
        if on && !self.players[&id].screen {
            return err(
                id,
                "Hanya presenter yang sedang berbagi layar yang bisa merekam.",
            );
        }
        let p = self.players.get_mut(&id).unwrap();
        if p.recording == on {
            return vec![];
        }
        p.recording = on;
        if on {
            if p.media_space.is_none() {
                p.media_space = Some(p.space.clone());
            }
        } else if !p.screen {
            p.media_space = None;
        }
        let label = space_label(&p.space);
        let _ = self.db.audit(
            Some(id),
            if on { "record_start" } else { "record_stop" },
            &label,
        );
        self.media_msg(id)
    }

    /// Dipanggil setelah space dihitung ulang: presenter/perekam yang pindah
    /// space berhenti otomatis.
    pub(super) fn stop_media_on_space_change(&mut self) -> Outbox {
        let moved: Vec<PlayerId> = self
            .players
            .values()
            .filter(|p| p.media_space.as_ref().is_some_and(|s| *s != p.space))
            .map(|p| p.info.id)
            .collect();
        let mut out = Vec::new();
        for id in moved {
            let p = self.players.get_mut(&id).unwrap();
            let what = match (p.screen, p.recording) {
                (true, true) => "Berbagi layar dan rekaman",
                (true, false) => "Berbagi layar",
                _ => "Rekaman",
            };
            let was_recording = p.recording;
            let label = p.media_space.as_ref().map(space_label).unwrap_or_default();
            p.screen = false;
            p.screen_stream = None;
            p.recording = false;
            p.media_space = None;
            if was_recording {
                let _ = self
                    .db
                    .audit(Some(id), "record_stop", &format!("{label} (pindah space)"));
            }
            out.extend(self.media_msg(id));
            out.push((
                id,
                ServerMsg::Notice {
                    message: format!("{what} berhenti karena kamu pindah space."),
                },
            ));
        }
        out
    }
}

fn space_label(s: &Space) -> String {
    match s {
        Space::Zone(z) => z.clone(),
        Space::Open => "area terbuka".into(),
    }
}

#[cfg(test)]
mod tests {
    use super::super::testkit::*;
    use super::*;
    use serde_json::json;

    fn rtc_to(out: &Outbox) -> Vec<(PlayerId, PlayerId)> {
        out.iter()
            .filter_map(|(to, m)| match m {
                ServerMsg::Rtc { from, .. } => Some((*from, *to)),
                _ => None,
            })
            .collect()
    }

    fn media_of(out: &Outbox, who: PlayerId) -> Option<(bool, bool, bool, bool)> {
        out.iter().rev().find_map(|(_, m)| match m {
            ServerMsg::Media {
                id,
                mic,
                cam,
                screen,
                recording,
                ..
            } if *id == who => Some((*mic, *cam, *screen, *recording)),
            _ => None,
        })
    }

    fn share(id: &str) -> ClientMsg {
        ClientMsg::Share {
            on: true,
            stream: Some(id.into()),
        }
    }

    #[test]
    fn signaling_only_flows_between_connected_peers() {
        let mut t = setup(3);
        t.walk(1, TO_MEETING);
        t.walk(2, TO_MEETING);
        t.walk(3, TO_AISLE);
        let offer = json!({"sdp": {"type": "offer", "sdp": "v=0"}});
        // Sesama penghuni ruangan: diteruskan, dengan pengirim dari server.
        let out = t.send(
            1,
            ClientMsg::Rtc {
                to: 2,
                data: offer.clone(),
            },
        );
        assert_eq!(rtc_to(&out), vec![(1, 2)]);
        // Ke orang di luar ruangan: dibuang.
        let out = t.send(
            1,
            ClientMsg::Rtc {
                to: 3,
                data: offer.clone(),
            },
        );
        assert!(rtc_to(&out).is_empty());
        let out = t.send(
            3,
            ClientMsg::Rtc {
                to: 1,
                data: offer.clone(),
            },
        );
        assert!(rtc_to(&out).is_empty());
        // Ke diri sendiri / id tak dikenal: dibuang.
        assert!(
            rtc_to(&t.send(
                1,
                ClientMsg::Rtc {
                    to: 1,
                    data: offer.clone()
                }
            ))
            .is_empty()
        );
        assert!(
            rtc_to(&t.send(
                1,
                ClientMsg::Rtc {
                    to: 99,
                    data: offer.clone()
                }
            ))
            .is_empty()
        );
        // Setelah keluar ruangan, sinyal ke bekas peer tidak lagi diteruskan.
        t.walk(2, &[(7.0, 11.8), (20.0, 11.8)]);
        assert!(rtc_to(&t.send(1, ClientMsg::Rtc { to: 2, data: offer })).is_empty());
    }

    #[test]
    fn signaling_follows_open_area_proximity() {
        let mut t = setup(2);
        // Keduanya di area spawn (berdekatan) → terhubung.
        let out = t.send(
            1,
            ClientMsg::Rtc {
                to: 2,
                data: json!({}),
            },
        );
        assert_eq!(rtc_to(&out), vec![(1, 2)]);
        // Menjauh > 4,5 m → putus.
        t.walk(2, &[(45.0, 24.0)]);
        let out = t.send(
            1,
            ClientMsg::Rtc {
                to: 2,
                data: json!({}),
            },
        );
        assert!(rtc_to(&out).is_empty());
    }

    #[test]
    fn mic_cam_state_visible_to_everyone() {
        let mut t = setup(3);
        let out = t.send(
            2,
            ClientMsg::Media {
                mic: true,
                cam: false,
            },
        );
        for id in 1..=3 {
            assert!(out.iter().any(|(to, m)| *to == id
                && matches!(
                    m,
                    ServerMsg::Media {
                        id: 2,
                        mic: true,
                        ..
                    }
                )));
        }
        // Tanpa perubahan → tanpa siaran.
        assert!(
            t.send(
                2,
                ClientMsg::Media {
                    mic: true,
                    cam: false
                }
            )
            .is_empty()
        );
    }

    #[test]
    fn mic_transitions_audited_once_same_state_ignored() {
        let mut t = setup(2);
        let media = |mic, cam| ClientMsg::Media { mic, cam };
        // Mic menyala: satu mic_on untuk pengguna 2.
        t.send(2, media(true, false));
        // Laporan keadaan sama berulang: diabaikan, tanpa catatan baru.
        t.send(2, media(true, false));
        t.send(2, media(true, false));
        // Kamera berubah, mic tetap: disiarkan, tetapi bukan transisi mic.
        let out = t.send(2, media(true, true));
        assert_eq!(media_of(&out, 2), Some((true, true, false, false)));
        // Mic mati: satu mic_off.
        t.send(2, media(false, true));
        t.send(2, media(false, true));
        let log = t.db.recent_audit(20).unwrap();
        let mic_log: Vec<_> = log
            .iter()
            .filter(|a| a.action == "mic_on" || a.action == "mic_off")
            .collect();
        assert_eq!(
            mic_log.len(),
            2,
            "tepat satu mic_on + satu mic_off: {log:?}"
        );
        // Paling baru dulu: mic_off, lalu mic_on; keduanya milik pengguna 2.
        assert_eq!(mic_log[0].action, "mic_off");
        assert_eq!(mic_log[1].action, "mic_on");
        assert!(mic_log.iter().all(|a| a.user_id == Some(2)));
    }

    #[test]
    fn mic_toggle_spam_rate_limited_per_user() {
        let mut t = setup(2);
        // 25 toggling cepat (tes menggeser waktu 400 ms per pesan):
        // 20 transisi pertama diterima + tercatat, sisanya diabaikan
        // server (keadaan mic tidak berubah) sampai jendela bergeser.
        for i in 0..25 {
            t.send(
                2,
                ClientMsg::Media {
                    mic: i % 2 == 0,
                    cam: false,
                },
            );
        }
        let log = t.db.recent_audit(50).unwrap();
        let n = log
            .iter()
            .filter(|a| a.action == "mic_on" || a.action == "mic_off")
            .count();
        assert_eq!(n, super::super::MIC_CHANGE_MAX_IN_WINDOW);
        // Transisi ke-20 berakhir di mic mati; percobaan berlebih tidak
        // mengubah keadaan yang server tahu.
        assert!(!t.h.players[&2].mic);
        // Pengguna lain tidak ikut kena batas.
        t.send(
            1,
            ClientMsg::Media {
                mic: true,
                cam: false,
            },
        );
        assert!(t.h.players[&1].mic);
        // Setelah jendela 10 detik lewat, toggling diterima lagi.
        t.t += Duration::from_secs(11);
        t.send(
            2,
            ClientMsg::Media {
                mic: true,
                cam: false,
            },
        );
        assert!(t.h.players[&2].mic);
        let log = t.db.recent_audit(50).unwrap();
        assert_eq!(
            log.iter()
                .filter(|a| a.user_id == Some(2) && (a.action == "mic_on" || a.action == "mic_off"))
                .count(),
            super::super::MIC_CHANGE_MAX_IN_WINDOW + 1
        );
    }

    #[test]
    fn leaving_with_mic_on_logs_mic_off() {
        let mut t = setup(1);
        t.send(
            1,
            ClientMsg::Media {
                mic: true,
                cam: false,
            },
        );
        t.h.leave(1);
        let log = t.db.recent_audit(10).unwrap();
        assert!(
            log.iter()
                .any(|a| a.action == "mic_off" && a.detail == "keluar"),
            "{log:?}"
        );
    }

    #[test]
    fn one_presenter_per_room_and_others_elsewhere_unaffected() {
        let mut t = setup(3);
        t.walk(1, TO_MEETING);
        t.walk(2, TO_MEETING);
        let out = t.send(1, share("{scr-1}"));
        assert_eq!(media_of(&out, 1), Some((false, false, true, false)));
        let out = t.send(2, share("scr-2"));
        assert!(
            has_error(&out, 2),
            "presenter kedua di ruangan yang sama ditolak"
        );
        // Orang di space lain bebas berbagi.
        t.walk(3, TO_DESK_A1);
        let out = t.send(3, share("scr-3"));
        assert_eq!(media_of(&out, 3), Some((false, false, true, false)));
        // Presenter berhenti → orang lain boleh.
        t.send(
            1,
            ClientMsg::Share {
                on: false,
                stream: None,
            },
        );
        let out = t.send(2, share("scr-2"));
        assert_eq!(media_of(&out, 2), Some((false, false, true, false)));
    }

    #[test]
    fn one_presenter_among_open_area_peers() {
        let mut t = setup(2);
        t.send(1, share("a"));
        let out = t.send(2, share("b"));
        assert!(has_error(&out, 2));
    }

    #[test]
    fn invalid_stream_id_rejected() {
        let mut t = setup(1);
        for bad in ["", "a b", "<script>", &"x".repeat(81)] {
            let out = t.send(1, share(bad));
            assert!(has_error(&out, 1), "{bad:?}");
        }
        let out = t.send(
            1,
            ClientMsg::Share {
                on: true,
                stream: None,
            },
        );
        assert!(has_error(&out, 1));
    }

    #[test]
    fn non_presenter_cannot_record() {
        let mut t = setup(2);
        // Tanpa berbagi layar: ditolak, tanpa badge REC dan tanpa audit.
        let out = t.send(1, ClientMsg::Record { on: true });
        assert!(has_error(&out, 1));
        assert_eq!(media_of(&out, 1), None);
        assert!(!t.h.players[&1].recording);
        // Orang lain yang jadi presenter tidak memberi hak merekam.
        t.send(2, share("s2"));
        let out = t.send(1, ClientMsg::Record { on: true });
        assert!(has_error(&out, 1));
        assert!(!t.h.players[&1].recording);
        let log = t.db.recent_audit(10).unwrap();
        assert!(!log.iter().any(|a| a.action == "record_start"));
        // Presenter sendiri boleh; berhenti berbagi ikut menghentikan record.
        let out = t.send(2, ClientMsg::Record { on: true });
        assert_eq!(media_of(&out, 2), Some((false, false, true, true)));
        let out = t.send(
            2,
            ClientMsg::Share {
                on: false,
                stream: None,
            },
        );
        assert_eq!(media_of(&out, 2), Some((false, false, false, false)));
        let log = t.db.recent_audit(10).unwrap();
        assert!(log.iter().any(|a| a.action == "record_start"));
        assert!(log.iter().any(|a| a.action == "record_stop"));
    }

    #[test]
    fn share_and_recording_stop_when_presenter_changes_space() {
        let mut t = setup(2);
        t.walk(1, TO_MEETING);
        t.walk(2, TO_MEETING);
        t.send(1, share("s1"));
        let out = t.send(1, ClientMsg::Record { on: true });
        assert_eq!(media_of(&out, 1), Some((false, false, true, true)));
        // REC terlihat oleh penghuni lain.
        assert!(out.iter().any(|(to, m)| *to == 2
            && matches!(
                m,
                ServerMsg::Media {
                    id: 1,
                    recording: true,
                    ..
                }
            )));
        let out = t.walk(1, &[(7.0, 11.8)]);
        assert_eq!(media_of(&out, 1), Some((false, false, false, false)));
        assert!(
            out.iter()
                .any(|(to, m)| *to == 1 && matches!(m, ServerMsg::Notice { .. }))
        );
        let log = t.db.recent_audit(10).unwrap();
        assert!(log.iter().any(|a| a.action == "record_start"));
        assert!(log.iter().any(|a| a.action == "record_stop"));
    }

    #[test]
    fn walking_inside_open_area_keeps_sharing() {
        let mut t = setup(1);
        t.send(1, share("s1"));
        let out = t.walk(1, &[(50.0, 22.0)]);
        assert_eq!(media_of(&out, 1), None, "tidak ada perubahan status");
        assert!(t.h.presenter_near(1).is_none());
        assert!(t.h.players[&1].screen);
    }
}
