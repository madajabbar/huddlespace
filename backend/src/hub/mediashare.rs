//! Mediashare: satu media bersama per space (zona ruangan/meja), ditonton
//! bareng penghuni space itu saja. YouTube lewat embed resmi (URL divalidasi
//! ketat di server) atau gambar unggahan (file disimpan REST layer).
//! Area terbuka tidak punya mediashare: tidak ada batas space yang jelas di
//! sana, jadi berbagi hanya di dalam ruangan/meja.

use super::*;

#[derive(Debug, Clone)]
pub(super) struct Share {
    pub kind: String,
    pub youtube_id: Option<String>,
    pub image: Option<String>,
    pub by: PlayerId,
    pub by_name: String,
    pub playing: bool,
    /// Posisi pada `updated`.
    pub position_secs: f64,
    pub updated: Instant,
}

impl Share {
    pub(super) fn view(&self, zone: &str, now: Instant) -> ShareView {
        let pos = if self.playing {
            self.position_secs + now.saturating_duration_since(self.updated).as_secs_f64()
        } else {
            self.position_secs
        };
        ShareView {
            zone: zone.to_string(),
            kind: self.kind.clone(),
            youtube_id: self.youtube_id.clone(),
            image: self.image.clone(),
            by: self.by,
            by_name: self.by_name.clone(),
            playing: self.playing,
            position_secs: pos,
        }
    }
}

/// Ambil id video dari URL YouTube. Hanya host youtube.com (www/m/music) dan
/// youtu.be; bentuk /watch?v=, /shorts/, /live/, /embed/, youtu.be/<id>.
/// Id harus tepat 11 karakter [A-Za-z0-9_-]. URL lain ditolak.
pub(super) fn youtube_id(raw: &str) -> Option<String> {
    let raw = raw.trim();
    let rest = raw
        .strip_prefix("https://")
        .or_else(|| raw.strip_prefix("http://"))?;
    let (host, path) = rest.split_once('/')?;
    let host = host.to_ascii_lowercase();
    let valid_id = |s: &str| {
        s.len() == 11
            && s.bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
    };
    let clean = |s: &str| -> String {
        s.split(['?', '&', '#', '/'])
            .next()
            .unwrap_or("")
            .to_string()
    };
    match host.as_str() {
        "youtu.be" => {
            let id = clean(path);
            valid_id(&id).then_some(id)
        }
        "youtube.com" | "www.youtube.com" | "m.youtube.com" | "music.youtube.com" => {
            if let Some(q) = path.strip_prefix("watch?") {
                for pair in q.split('&') {
                    if let Some(v) = pair.strip_prefix("v=") {
                        let id = clean(v);
                        return valid_id(&id).then_some(id);
                    }
                }
                None
            } else {
                for prefix in ["shorts/", "live/", "embed/", "v/"] {
                    if let Some(tail) = path.strip_prefix(prefix) {
                        let id = clean(tail);
                        return valid_id(&id).then_some(id);
                    }
                }
                None
            }
        }
        _ => None,
    }
}

/// Nama file gambar mediashare yang sah: `<uid>-<16 hex>.jpg|png|webp`.
fn valid_share_image(name: &str) -> bool {
    let Some((stem, ext)) = name.rsplit_once('.') else {
        return false;
    };
    let Some((uid, rand)) = stem.split_once('-') else {
        return false;
    };
    matches!(ext, "jpg" | "png" | "webp")
        && !uid.is_empty()
        && uid.len() <= 12
        && uid.bytes().all(|b| b.is_ascii_digit())
        && rand.len() == 16
        && rand
            .bytes()
            .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
}

impl Hub {
    fn zone_of(&self, id: PlayerId) -> Option<String> {
        match &self.players.get(&id)?.space {
            Space::Zone(z) => Some(z.clone()),
            Space::Open => None,
        }
    }

    fn share_occupants(&self, zone: &str) -> Vec<PlayerId> {
        self.players
            .values()
            .filter(|p| matches!(&p.space, Space::Zone(z) if z == zone))
            .map(|p| p.info.id)
            .collect()
    }

    pub(super) fn mediashare_view_for(&self, id: PlayerId, now: Instant) -> Option<ShareView> {
        let zone = self.zone_of(id)?;
        self.mediashares.get(&zone).map(|s| s.view(&zone, now))
    }

    fn mediashare_msg(&self, zone: &str, now: Instant) -> Outbox {
        let share = self.mediashares.get(zone).map(|s| s.view(zone, now));
        self.share_occupants(zone)
            .into_iter()
            .map(|id| {
                (
                    id,
                    ServerMsg::Mediashare {
                        share: share.clone(),
                    },
                )
            })
            .collect()
    }

    pub(super) fn handle_mediashare_set(
        &mut self,
        id: PlayerId,
        url: Option<String>,
        image: Option<String>,
        now: Instant,
    ) -> Outbox {
        let Some(zone) = self.zone_of(id) else {
            return err(
                id,
                "Mediashare hanya bisa di dalam ruangan atau meja. Masuk ke space dulu, lalu bagikan.",
            );
        };
        let (kind, youtube_id, image) = match (url, image) {
            (Some(u), None) => match youtube_id(&u) {
                Some(vid) => ("youtube".to_string(), Some(vid), None),
                None => {
                    return err(
                        id,
                        "Tautan itu bukan tautan YouTube yang sah. Tempel tautan youtube.com atau youtu.be.",
                    );
                }
            },
            (None, Some(img)) => {
                if !valid_share_image(&img) {
                    return err(id, "Gambar mediashare tidak sah. Unggah ulang gambarnya.");
                }
                ("image".to_string(), None, Some(img))
            }
            _ => return err(id, "Pilih satu: tautan YouTube atau gambar."),
        };
        let by_name = self.players[&id].info.name.clone();
        let replaced = self.mediashares.contains_key(&zone);
        let detail = format!(
            "{} {} di {}{}",
            kind,
            youtube_id.as_deref().or(image.as_deref()).unwrap_or(""),
            zone,
            if replaced {
                " (mengganti media sebelumnya)"
            } else {
                ""
            }
        );
        let _ = self.db.audit(Some(id), "mediashare_set", &detail);
        self.mediashares.insert(
            zone.clone(),
            Share {
                kind,
                youtube_id,
                image,
                by: id,
                by_name,
                playing: true,
                position_secs: 0.0,
                updated: now,
            },
        );
        self.mediashare_msg(&zone, now)
    }

    pub(super) fn handle_mediashare_close(&mut self, id: PlayerId, now: Instant) -> Outbox {
        let Some(zone) = self.zone_of(id) else {
            return err(id, "Kamu tidak sedang di dalam space.");
        };
        let Some(share) = self.mediashares.get(&zone) else {
            return vec![];
        };
        if share.by != id && !self.players[&id].info.is_admin {
            return err(
                id,
                "Hanya yang membagikan atau admin yang bisa menutup mediashare ini.",
            );
        }
        let by_name = share.by_name.clone();
        self.mediashares.remove(&zone);
        let _ = self.db.audit(
            Some(id),
            "mediashare_close",
            &format!("media {by_name} di {zone} ditutup"),
        );
        self.mediashare_msg(&zone, now)
    }

    pub(super) fn handle_mediashare_control(
        &mut self,
        id: PlayerId,
        playing: bool,
        position_secs: f64,
        now: Instant,
    ) -> Outbox {
        let Some(zone) = self.zone_of(id) else {
            return vec![];
        };
        let Some(share) = self.mediashares.get_mut(&zone) else {
            return vec![];
        };
        if share.kind != "youtube" {
            return vec![];
        }
        if share.by != id && !self.players[&id].info.is_admin {
            return err(
                id,
                "Hanya yang membagikan atau admin yang bisa mengatur putar/jeda.",
            );
        }
        share.playing = playing;
        share.position_secs = position_secs.clamp(0.0, 86_400.0);
        share.updated = now;
        self.mediashare_msg(&zone, now)
    }

    /// Zona yang sudah kosong: mediashare-nya selesai (tidak ada penonton).
    pub(super) fn mediashare_prune_empty(&mut self) {
        let occupied: BTreeSet<String> = self
            .players
            .values()
            .filter_map(|p| match &p.space {
                Space::Zone(z) => Some(z.clone()),
                Space::Open => None,
            })
            .collect();
        self.mediashares.retain(|zone, _| occupied.contains(zone));
    }
}

#[cfg(test)]
mod tests {
    use super::super::testkit::*;
    use super::*;

    #[test]
    fn youtube_url_validation_is_strict() {
        for ok in [
            "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
            "https://youtube.com/watch?v=dQw4w9WgXcQ&t=42",
            "https://m.youtube.com/watch?v=dQw4w9WgXcQ",
            "https://music.youtube.com/watch?v=dQw4w9WgXcQ",
            "https://youtu.be/dQw4w9WgXcQ?si=abc",
            "https://www.youtube.com/shorts/dQw4w9WgXcQ",
            "https://www.youtube.com/live/dQw4w9WgXcQ",
            "https://www.youtube.com/embed/dQw4w9WgXcQ",
        ] {
            assert_eq!(youtube_id(ok).as_deref(), Some("dQw4w9WgXcQ"), "{ok}");
        }
        for bad in [
            "https://evil.example/watch?v=dQw4w9WgXcQ",
            "https://youtube.com.evil.example/watch?v=dQw4w9WgXcQ",
            "https://www.youtube.com/watch?v=pendek",
            "https://www.youtube.com/watch?v=dQw4w9WgXcQxx",
            "https://youtu.be/dQw4w9WgXc!",
            "javascript:alert(1)",
            "www.youtube.com/watch?v=dQw4w9WgXcQ",
            "https://www.youtube.com/",
            "",
        ] {
            assert_eq!(youtube_id(bad), None, "{bad}");
        }
    }

    #[test]
    fn share_only_reaches_zone_occupants_and_close_rights() {
        let mut s = setup(3);
        s.walk(1, TO_MEETING);
        s.walk(2, TO_MEETING);
        // P3 tetap di area terbuka: tidak bisa membagikan.
        let out = s.send(
            3,
            ClientMsg::MediashareSet {
                url: Some("https://youtu.be/dQw4w9WgXcQ".into()),
                image: None,
            },
        );
        assert!(has_error(&out, 3));
        let out = s.send(
            1,
            ClientMsg::MediashareSet {
                url: Some("https://www.youtube.com/watch?v=dQw4w9WgXcQ".into()),
                image: None,
            },
        );
        for id in [1, 2] {
            assert!(out.iter().any(|(to, m)| *to == id
                && matches!(m, ServerMsg::Mediashare { share: Some(sh) } if sh.youtube_id.as_deref() == Some("dQw4w9WgXcQ"))));
        }
        assert!(
            !out.iter().any(|(to, _)| *to == 3),
            "luar zona tidak menerima"
        );
        // Ganti media tercatat audit.
        s.send(
            2,
            ClientMsg::MediashareSet {
                url: None,
                image: Some("2-0123456789abcdef.png".into()),
            },
        );
        let audit = s.db.recent_audit(5).unwrap();
        assert!(
            audit
                .iter()
                .any(|a| a.action == "mediashare_set" && a.detail.contains("mengganti"))
        );
        // P1 bukan pembagi sekarang (P2), bukan admin? P1 admin di testkit.
        // P3 di luar zona tidak bisa menutup.
        assert!(has_error(&s.send(3, ClientMsg::MediashareClose), 3));
        // Pembagi menutup.
        let out = s.send(2, ClientMsg::MediashareClose);
        assert!(
            out.iter()
                .any(|(to, m)| *to == 1 && matches!(m, ServerMsg::Mediashare { share: None }))
        );
    }

    #[test]
    fn control_only_sharer_or_admin_and_position_advances() {
        let mut s = setup(3);
        s.walk(2, TO_MEETING);
        s.walk(3, TO_MEETING);
        s.send(
            2,
            ClientMsg::MediashareSet {
                url: Some("https://youtu.be/dQw4w9WgXcQ".into()),
                image: None,
            },
        );
        // P3 bukan pembagi/admin.
        assert!(has_error(
            &s.send(
                3,
                ClientMsg::MediashareControl {
                    playing: false,
                    position_secs: 10.0
                }
            ),
            3
        ));
        let out = s.send(
            2,
            ClientMsg::MediashareControl {
                playing: false,
                position_secs: 42.0,
            },
        );
        assert!(out.iter().any(|(_, m)| matches!(m,
            ServerMsg::Mediashare { share: Some(sh) } if !sh.playing && (sh.position_secs - 42.0).abs() < 0.01)));
    }
}
