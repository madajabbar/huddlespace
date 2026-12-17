//! Nama produk dan nama ruang yang bisa diubah admin.
//!
//! Produk bernama HuddleSpace. Admin bisa mengganti nama ruang (mis. nama tim
//! atau kantornya); nama itu yang tampil ke semua pengguna (judul tab, header,
//! layar masuk, sambutan, toa, nama file rekaman). Disimpan di tabel `settings`.

/// Nama produk; juga nama ruang bawaan.
pub const PRODUCT_NAME: &str = "HuddleSpace";
/// Kunci di tabel `settings`.
pub const SPACE_NAME_SETTING: &str = "space_name";
/// Panjang maksimum nama ruang (karakter, bukan byte).
pub const SPACE_NAME_MAX: usize = 40;

/// Validasi nama ruang dari admin: dipangkas, tidak kosong, maks 40 karakter,
/// teks satu baris tanpa karakter kontrol. Tanda seperti `<` tetap boleh
/// (ditampilkan sebagai teks; klien tidak pernah memasukkannya sebagai HTML).
pub fn validate_space_name(raw: &str) -> Result<String, String> {
    let name = raw.trim();
    if name.is_empty() {
        return Err("nama ruang tidak boleh kosong".into());
    }
    if name.chars().count() > SPACE_NAME_MAX {
        return Err(format!("nama ruang maksimal {SPACE_NAME_MAX} karakter"));
    }
    if name.chars().any(char::is_control) {
        return Err("nama ruang harus teks biasa satu baris".into());
    }
    Ok(name.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn space_name_validation() {
        assert_eq!(validate_space_name("  Tim Hore ").unwrap(), "Tim Hore");
        assert!(validate_space_name("").is_err());
        assert!(validate_space_name("   \t ").is_err());
        assert!(validate_space_name(&"a".repeat(41)).is_err());
        // 40 karakter multibyte tetap lolos (dihitung per karakter).
        assert!(validate_space_name(&"é".repeat(40)).is_ok());
        assert!(validate_space_name("baris\nbaru").is_err());
        assert_eq!(
            validate_space_name("<b>Kantor</b>").unwrap(),
            "<b>Kantor</b>",
            "disimpan apa adanya, di-escape saat ditampilkan"
        );
    }
}
