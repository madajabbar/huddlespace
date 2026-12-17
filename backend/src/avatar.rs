//! Data kustom karakter dan validasinya. Klien mengirim pilihan; server menolak
//! nilai yang aneh supaya tidak ada data sampah yang tersinkron ke semua orang.

use serde::{Deserialize, Serialize};

pub const HAIR_STYLES: &[&str] = &["short", "long", "bun", "spiky", "bob", "bald"];

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct Avatar {
    pub skin: String,
    pub hair_style: String,
    pub hair_color: String,
    pub shirt: String,
    pub pants: String,
    #[serde(default)]
    pub glasses: bool,
    #[serde(default)]
    pub hat: bool,
    #[serde(default)]
    pub headphones: bool,
}

impl Default for Avatar {
    fn default() -> Self {
        Avatar {
            skin: "#f1c27d".into(),
            hair_style: "short".into(),
            hair_color: "#3b2a20".into(),
            shirt: "#e07a5f".into(),
            pants: "#3d405b".into(),
            glasses: false,
            hat: false,
            headphones: false,
        }
    }
}

fn is_hex_color(s: &str) -> bool {
    s.len() == 7 && s.starts_with('#') && s[1..].chars().all(|c| c.is_ascii_hexdigit())
}

impl Avatar {
    pub fn validate(&self) -> Result<(), String> {
        for (name, v) in [
            ("skin", &self.skin),
            ("hair_color", &self.hair_color),
            ("shirt", &self.shirt),
            ("pants", &self.pants),
        ] {
            if !is_hex_color(v) {
                return Err(format!("warna {name} tidak valid"));
            }
        }
        if !HAIR_STYLES.contains(&self.hair_style.as_str()) {
            return Err("gaya rambut tidak dikenal".into());
        }
        Ok(())
    }

    /// Baca dari JSON di DB; data rusak jatuh ke default, bukan crash.
    pub fn from_db(s: Option<&str>) -> Avatar {
        s.and_then(|s| serde_json::from_str::<Avatar>(s).ok())
            .filter(|a| a.validate().is_ok())
            .unwrap_or_default()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn default_is_valid() {
        assert!(Avatar::default().validate().is_ok());
    }

    #[test]
    fn rejects_bad_colors_and_styles() {
        let a = Avatar {
            shirt: "red".into(),
            ..Avatar::default()
        };
        assert!(a.validate().is_err());
        let b = Avatar {
            hair_style: "mohawk<script>".into(),
            ..Avatar::default()
        };
        assert!(b.validate().is_err());
        let c = Avatar {
            skin: "#12345g".into(),
            ..Avatar::default()
        };
        assert!(c.validate().is_err());
    }

    #[test]
    fn rejects_unknown_fields() {
        let j = r##"{"skin":"#ffffff","hair_style":"short","hair_color":"#000000","shirt":"#000000","pants":"#000000","evil":1}"##;
        assert!(serde_json::from_str::<Avatar>(j).is_err());
    }

    #[test]
    fn corrupt_db_value_falls_back_to_default() {
        assert_eq!(Avatar::from_db(Some("not json")), Avatar::default());
        assert_eq!(Avatar::from_db(None), Avatar::default());
    }
}
