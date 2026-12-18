//! Validasi + optimasi avatar 3D GLB/VRM (VRM adalah GLB dengan ekstensi).
//!
//! Optimasi yang benar-benar dilakukan server sebelum file disajikan:
//! - tekstur tertanam (PNG/JPEG/WebP, termasuk data-URI base64 di JSON)
//!   diperkecil ke maks 1024 px dan dikode ulang (JPEG bila opak, PNG bila
//!   ada transparansi / data non-warna seperti normal & metallic-roughness);
//! - gambar data-URI dipindah ke chunk BIN (menghilangkan bengkak base64);
//! - indeks segitiga uint32 diturunkan ke uint16 bila jumlah vertex muat.
//!
//! Mesh TIDAK didisamasi/dikompresi Draco/meshopt: model Pixal3D ±40 MB
//! sebagian besar adalah geometri (±970 ribu segitiga), jadi hasil optimasi
//! model seperti itu tetap puluhan MB. Itu jujur dilaporkan ke klien lewat
//! ukuran sebelum/sesudah; batas segitiga menjaga scene tetap masuk akal.

use std::collections::{HashMap, HashSet};
use std::io::Cursor;

use serde_json::{Value, json};

pub const MAX_TRIANGLES: u64 = 1_500_000;
pub const MAX_VERTICES: u64 = 2_000_000;
pub const MAX_IMAGES: usize = 32;
pub const MAX_TEXTURE_PX: u32 = 1024;

#[derive(Debug, Clone)]
pub struct ProcessedModel {
    pub bytes: Vec<u8>,
    pub triangles: u64,
    pub textures_resized: usize,
}

fn err(msg: &str) -> String {
    msg.to_string()
}

fn u32le(b: &[u8], at: usize) -> Option<u32> {
    b.get(at..at + 4)
        .map(|s| u32::from_le_bytes([s[0], s[1], s[2], s[3]]))
}

/// Dekode base64 standar (dengan padding) tanpa dependency tambahan.
fn base64_decode(s: &str) -> Option<Vec<u8>> {
    fn val(c: u8) -> Option<u32> {
        match c {
            b'A'..=b'Z' => Some((c - b'A') as u32),
            b'a'..=b'z' => Some((c - b'a' + 26) as u32),
            b'0'..=b'9' => Some((c - b'0' + 52) as u32),
            b'+' => Some(62),
            b'/' => Some(63),
            _ => None,
        }
    }
    let clean: Vec<u8> = s.bytes().filter(|c| !c.is_ascii_whitespace()).collect();
    if !clean.len().is_multiple_of(4) {
        return None;
    }
    let mut out = Vec::with_capacity(clean.len() / 4 * 3);
    for chunk in clean.chunks(4) {
        let pad = chunk.iter().filter(|&&c| c == b'=').count();
        if pad > 2 {
            return None;
        }
        let mut n: u32 = 0;
        for (i, &c) in chunk.iter().enumerate() {
            let v = if c == b'=' {
                if i < 2 {
                    return None;
                }
                0
            } else {
                val(c)?
            };
            n = (n << 6) | v;
        }
        out.push((n >> 16) as u8);
        if pad < 2 {
            out.push((n >> 8) as u8);
        }
        if pad < 1 {
            out.push(n as u8);
        }
    }
    Some(out)
}

fn data_uri_bytes(uri: &str) -> Option<(String, Vec<u8>)> {
    let rest = uri.strip_prefix("data:")?;
    let (meta, data) = rest.split_once(',')?;
    let mime = meta.split(';').next().unwrap_or("").to_string();
    if meta.contains(";base64") {
        Some((mime, base64_decode(data)?))
    } else {
        None
    }
}

fn sniff_mime(b: &[u8]) -> Option<&'static str> {
    if b.len() > 3 && b[..3] == [0xFF, 0xD8, 0xFF] {
        Some("image/jpeg")
    } else if b.len() > 8 && b[..8] == [0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A] {
        Some("image/png")
    } else if b.len() > 12 && &b[..4] == b"RIFF" && &b[8..12] == b"WEBP" {
        Some("image/webp")
    } else {
        None
    }
}

/// Indeks gambar yang dipakai sebagai data non-warna (normal, metallic-
/// roughness, occlusion): dikode ulang sebagai PNG, bukan JPEG.
fn non_color_images(root: &Value) -> HashSet<usize> {
    let mut out = HashSet::new();
    let textures = root.get("textures").and_then(Value::as_array);
    let tex_source = |ti: usize| -> Option<usize> {
        let t = textures?.get(ti)?;
        if let Some(s) = t.get("source").and_then(Value::as_u64) {
            return Some(s as usize);
        }
        for ext in ["EXT_texture_webp", "KHR_texture_basisu"] {
            if let Some(s) = t
                .pointer(&format!("/extensions/{ext}/source"))
                .and_then(Value::as_u64)
            {
                return Some(s as usize);
            }
        }
        None
    };
    if let Some(materials) = root.get("materials").and_then(Value::as_array) {
        for m in materials {
            for ptr in [
                "/normalTexture/index",
                "/occlusionTexture/index",
                "/pbrMetallicRoughness/metallicRoughnessTexture/index",
            ] {
                if let Some(ti) = m.pointer(ptr).and_then(Value::as_u64)
                    && let Some(si) = tex_source(ti as usize)
                {
                    out.insert(si);
                }
            }
        }
    }
    out
}

/// Perkecil/kode ulang satu gambar. Mengembalikan (byte, mime, diperkecil?)
/// atau None bila gambar tidak bisa didekode (biarkan apa adanya).
fn optimize_image(bytes: &[u8], non_color: bool) -> Option<(Vec<u8>, &'static str, bool)> {
    let img = image::load_from_memory(bytes).ok()?;
    let (w, h) = (img.width(), img.height());
    if w == 0 || h == 0 || w > 16384 || h > 16384 {
        return None;
    }
    let resized = w.max(h) > MAX_TEXTURE_PX;
    // Gambar kecil yang sudah ramping tidak disentuh.
    if !resized && bytes.len() <= 512 * 1024 {
        return None;
    }
    let img = if resized {
        img.resize(
            MAX_TEXTURE_PX,
            MAX_TEXTURE_PX,
            image::imageops::FilterType::Triangle,
        )
    } else {
        img
    };
    let has_alpha = img.color().has_alpha() && img.to_rgba8().pixels().any(|p| p[3] < 250);
    let mut out = Cursor::new(Vec::new());
    if non_color || has_alpha {
        img.write_to(&mut out, image::ImageFormat::Png).ok()?;
        Some((out.into_inner(), "image/png", resized))
    } else {
        let rgb = img.to_rgb8();
        let mut enc = image::codecs::jpeg::JpegEncoder::new_with_quality(&mut out, 82);
        enc.encode_image(&rgb).ok()?;
        Some((out.into_inner(), "image/jpeg", resized))
    }
}

/// Validasi GLB/VRM dan hasilkan versi teroptimasi untuk disajikan.
pub fn process_glb(input: &[u8]) -> Result<ProcessedModel, String> {
    if input.len() < 20 || &input[0..4] != b"glTF" {
        return Err(err(
            "File ini bukan GLB/VRM yang sah (tanda glTF tidak ditemukan). Ekspor model sebagai .glb atau .vrm, lalu unggah lagi.",
        ));
    }
    let version = u32le(input, 4).unwrap_or(0);
    let total = u32le(input, 8).unwrap_or(0) as usize;
    if version != 2 || total < 20 || total > input.len() {
        return Err(err(
            "Versi GLB tidak didukung. Pakai GLB/VRM versi 2 (ekspor ulang dari Blender/UniVRM).",
        ));
    }
    let input = &input[..total];
    let json_len = u32le(input, 12).unwrap_or(0) as usize;
    if &input[16..20] != b"JSON" || 20 + json_len > input.len() {
        return Err(err("Struktur GLB rusak (chunk JSON tidak ditemukan)."));
    }
    let mut root: Value = serde_json::from_slice(&input[20..20 + json_len])
        .map_err(|_| err("Isi GLB tidak bisa dibaca (JSON rusak)."))?;
    if !root
        .pointer("/asset/version")
        .and_then(Value::as_str)
        .is_some_and(|v| v.starts_with('2'))
    {
        return Err(err("Versi glTF tidak didukung. Pakai glTF 2.0."));
    }
    // Kompresi yang butuh decoder eksternal di browser: tolak dengan jelas,
    // jangan sampai avatar orang lain gagal tampil diam-diam.
    if let Some(req) = root.get("extensionsRequired").and_then(Value::as_array) {
        for e in req.iter().filter_map(Value::as_str) {
            if matches!(
                e,
                "KHR_draco_mesh_compression" | "KHR_texture_basisu" | "EXT_meshopt_compression"
            ) {
                return Err(format!(
                    "Model memakai kompresi {e} yang belum didukung di sini. Ekspor ulang tanpa kompresi Draco/KTX2/meshopt, lalu unggah lagi."
                ));
            }
        }
    }
    // Chunk BIN (bila ada).
    let mut bin: &[u8] = &[];
    let mut off = 20 + json_len;
    while off + 8 <= input.len() {
        let len = u32le(input, off).unwrap_or(0) as usize;
        let kind = &input[off + 4..off + 8];
        if off + 8 + len > input.len() {
            return Err(err("Struktur GLB rusak (chunk terpotong)."));
        }
        if kind == b"BIN\0" {
            bin = &input[off + 8..off + 8 + len];
        }
        off += 8 + len;
    }
    // Buffer: hanya buffer tertanam (BIN / data-URI) yang didukung.
    let owned_bin: Vec<u8>;
    if let Some(buffers) = root.get("buffers").and_then(Value::as_array) {
        if buffers.len() > 1 {
            return Err(err(
                "Model memakai buffer eksternal. Ekspor sebagai GLB/VRM mandiri (semua tertanam dalam satu file).",
            ));
        }
        if let Some(uri) = buffers
            .first()
            .and_then(|b| b.get("uri"))
            .and_then(Value::as_str)
        {
            match data_uri_bytes(uri) {
                Some((_, bytes)) => {
                    owned_bin = bytes;
                    bin = &owned_bin;
                }
                None => {
                    return Err(err(
                        "Model memakai buffer eksternal. Ekspor sebagai GLB/VRM mandiri (semua tertanam dalam satu file).",
                    ));
                }
            }
        }
    }
    let accessors = root
        .get("accessors")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let acc_count = |i: u64| -> u64 {
        accessors
            .get(i as usize)
            .and_then(|a| a.get("count"))
            .and_then(Value::as_u64)
            .unwrap_or(0)
    };
    // Hitung segitiga/vertex dari primitif mesh.
    let meshes = root
        .get("meshes")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    if meshes.is_empty() {
        return Err(err(
            "Model tidak punya mesh. Pilih file GLB/VRM berisi model 3D.",
        ));
    }
    let (mut triangles, mut vertices) = (0u64, 0u64);
    for m in &meshes {
        let prims = m
            .get("primitives")
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default();
        for p in &prims {
            let pos = p
                .pointer("/attributes/POSITION")
                .and_then(Value::as_u64)
                .unwrap_or(0);
            let vc = acc_count(pos);
            vertices += vc;
            triangles += match p.get("indices").and_then(Value::as_u64) {
                Some(idx) => acc_count(idx) / 3,
                None => vc / 3,
            };
        }
    }
    if triangles == 0 {
        return Err(err("Model tidak punya segitiga yang bisa ditampilkan."));
    }
    if triangles > MAX_TRIANGLES {
        return Err(format!(
            "Model terlalu berat: {} segitiga (maks {}). Sederhanakan mesh-nya dulu (decimate), lalu unggah lagi.",
            triangles, MAX_TRIANGLES
        ));
    }
    if vertices > MAX_VERTICES {
        return Err(format!(
            "Model terlalu berat: {} vertex (maks {}). Sederhanakan mesh-nya dulu, lalu unggah lagi.",
            vertices, MAX_VERTICES
        ));
    }
    let images = root
        .get("images")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    if images.len() > MAX_IMAGES {
        return Err(format!(
            "Model punya terlalu banyak tekstur ({}; maks {}).",
            images.len(),
            MAX_IMAGES
        ));
    }
    let buffer_views = root
        .get("bufferViews")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let view_slice = |vi: usize| -> Option<&[u8]> {
        let v = buffer_views.get(vi)?;
        if v.get("buffer").and_then(Value::as_u64).unwrap_or(0) != 0 {
            return None;
        }
        let start = v.get("byteOffset").and_then(Value::as_u64).unwrap_or(0) as usize;
        let len = v.get("byteLength").and_then(Value::as_u64)? as usize;
        bin.get(start..start + len)
    };

    // Optimasi gambar: hasil per indeks gambar.
    let non_color = non_color_images(&root);
    let mut new_images: HashMap<usize, (Vec<u8>, &'static str)> = HashMap::new();
    let mut textures_resized = 0usize;
    let mut any_data_uri = false;
    for (i, im) in images.iter().enumerate() {
        let bytes: Option<Vec<u8>> = if let Some(uri) = im.get("uri").and_then(Value::as_str) {
            any_data_uri = true;
            match data_uri_bytes(uri) {
                Some((_, b)) => Some(b),
                None => {
                    return Err(err(
                        "Tekstur model menunjuk file eksternal. Ekspor sebagai GLB/VRM mandiri (tekstur tertanam).",
                    ));
                }
            }
        } else if let Some(vi) = im.get("bufferView").and_then(Value::as_u64) {
            view_slice(vi as usize).map(|s| s.to_vec())
        } else {
            None
        };
        let Some(bytes) = bytes else { continue };
        if let Some((out, mime, resized)) = optimize_image(&bytes, non_color.contains(&i))
            && (resized || out.len() < bytes.len())
        {
            if resized {
                textures_resized += 1;
            }
            new_images.insert(i, (out, mime));
        } else if im.get("uri").is_some() {
            // Tetap pindah ke BIN supaya base64 tidak membengkakkan JSON.
            let mime = sniff_mime(&bytes).unwrap_or("image/png");
            new_images.insert(i, (bytes, mime));
        }
    }

    // Indeks uint32 -> uint16 bila bufferView hanya dipakai accessor itu.
    let mut view_users: HashMap<usize, usize> = HashMap::new();
    for a in &accessors {
        if let Some(vi) = a.get("bufferView").and_then(Value::as_u64) {
            *view_users.entry(vi as usize).or_default() += 1;
        }
    }
    let mut index_shrink: HashMap<usize, Vec<u8>> = HashMap::new(); // bufferView -> byte baru
    let mut accessor_type: HashMap<usize, u64> = HashMap::new();
    for m in &meshes {
        for p in m
            .get("primitives")
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default()
        {
            let Some(ai) = p.get("indices").and_then(Value::as_u64).map(|v| v as usize) else {
                continue;
            };
            let Some(acc) = accessors.get(ai) else {
                continue;
            };
            if acc.get("componentType").and_then(Value::as_u64) != Some(5125)
                || acc.get("byteOffset").and_then(Value::as_u64).unwrap_or(0) != 0
            {
                continue;
            }
            let Some(vi) = acc
                .get("bufferView")
                .and_then(Value::as_u64)
                .map(|v| v as usize)
            else {
                continue;
            };
            if view_users.get(&vi).copied().unwrap_or(0) != 1 || index_shrink.contains_key(&vi) {
                continue;
            }
            let Some(raw) = view_slice(vi) else { continue };
            let count = acc.get("count").and_then(Value::as_u64).unwrap_or(0) as usize;
            if raw.len() < count * 4 {
                continue;
            }
            let mut out = Vec::with_capacity(count * 2);
            let mut fits = true;
            for i in 0..count {
                let v = u32le(raw, i * 4).unwrap_or(u32::MAX);
                if v > u16::MAX as u32 {
                    fits = false;
                    break;
                }
                out.extend_from_slice(&(v as u16).to_le_bytes());
            }
            if fits {
                index_shrink.insert(vi, out);
                accessor_type.insert(ai, 5123);
            }
        }
    }

    if new_images.is_empty() && index_shrink.is_empty() && !any_data_uri {
        // Tidak ada yang bisa dioptimasi: sajikan apa adanya.
        return Ok(ProcessedModel {
            bytes: input.to_vec(),
            triangles,
            textures_resized: 0,
        });
    }

    // Bangun ulang BIN: salin tiap bufferView (gambar/indeks diganti bila
    // dioptimasi), sejajarkan 4 byte, perbarui offset/panjang.
    let image_view: HashMap<usize, usize> = images
        .iter()
        .enumerate()
        .filter_map(|(i, im)| {
            im.get("bufferView")
                .and_then(Value::as_u64)
                .map(|vi| (vi as usize, i))
        })
        .collect();
    let mut new_bin: Vec<u8> = Vec::new();
    let mut new_views: Vec<Value> = Vec::with_capacity(buffer_views.len());
    for (vi, v) in buffer_views.iter().enumerate() {
        while !new_bin.len().is_multiple_of(4) {
            new_bin.push(0);
        }
        let offset = new_bin.len();
        if let Some(shrunk) = index_shrink.get(&vi) {
            new_bin.extend_from_slice(shrunk);
        } else if let Some(&img_i) = image_view.get(&vi)
            && let Some((bytes, _)) = new_images.get(&img_i)
        {
            new_bin.extend_from_slice(bytes);
        } else {
            let Some(raw) = view_slice(vi) else {
                return Err(err("Struktur GLB rusak (bufferView di luar buffer)."));
            };
            new_bin.extend_from_slice(raw);
        }
        let mut nv = v.clone();
        nv["byteOffset"] = json!(offset);
        nv["byteLength"] = json!(new_bin.len() - offset);
        new_views.push(nv);
    }
    // Gambar data-URI yang dioptimasi/dipindah: beri bufferView baru.
    let mut new_image_objs: Vec<Value> = images.clone();
    for (i, (bytes, mime)) in &new_images {
        let obj = &mut new_image_objs[*i];
        obj.as_object_mut().map(|o| o.remove("uri"));
        obj["mimeType"] = json!(mime);
        if obj.get("bufferView").is_none() {
            while !new_bin.len().is_multiple_of(4) {
                new_bin.push(0);
            }
            let offset = new_bin.len();
            new_bin.extend_from_slice(bytes);
            obj["bufferView"] = json!(new_views.len());
            new_views.push(json!({
                "buffer": 0,
                "byteOffset": offset,
                "byteLength": bytes.len(),
            }));
        }
    }
    // Tekstur WebP yang gambarnya sudah bukan WebP: pindahkan source.
    if let Some(textures) = root.get_mut("textures").and_then(Value::as_array_mut) {
        for t in textures.iter_mut() {
            let src = t
                .pointer("/extensions/EXT_texture_webp/source")
                .and_then(Value::as_u64)
                .map(|v| v as usize);
            if let Some(si) = src
                && let Some((_, mime)) = new_images.get(&si)
                && *mime != "image/webp"
            {
                t["source"] = json!(si);
                if let Some(ext) = t.get_mut("extensions").and_then(Value::as_object_mut) {
                    ext.remove("EXT_texture_webp");
                }
            }
        }
    }
    let still_webp = root
        .get("textures")
        .and_then(Value::as_array)
        .is_some_and(|ts| {
            ts.iter()
                .any(|t| t.pointer("/extensions/EXT_texture_webp").is_some())
        });
    if !still_webp {
        for key in ["extensionsUsed", "extensionsRequired"] {
            if let Some(list) = root.get_mut(key).and_then(Value::as_array_mut) {
                list.retain(|e| e.as_str() != Some("EXT_texture_webp"));
            }
        }
    }
    if let Some(accs) = root.get_mut("accessors").and_then(Value::as_array_mut) {
        for (ai, ct) in &accessor_type {
            if let Some(a) = accs.get_mut(*ai) {
                a["componentType"] = json!(ct);
            }
        }
    }
    root["bufferViews"] = json!(new_views);
    if !images.is_empty() {
        root["images"] = json!(new_image_objs);
    }
    root["buffers"] = json!([{ "byteLength": new_bin.len() }]);

    let mut json_bytes = serde_json::to_vec(&root).map_err(|_| err("Gagal menulis ulang GLB."))?;
    while !json_bytes.len().is_multiple_of(4) {
        json_bytes.push(b' ');
    }
    while !new_bin.len().is_multiple_of(4) {
        new_bin.push(0);
    }
    let total_len = 12 + 8 + json_bytes.len() + 8 + new_bin.len();
    let mut out = Vec::with_capacity(total_len);
    out.extend_from_slice(b"glTF");
    out.extend_from_slice(&2u32.to_le_bytes());
    out.extend_from_slice(&(total_len as u32).to_le_bytes());
    out.extend_from_slice(&(json_bytes.len() as u32).to_le_bytes());
    out.extend_from_slice(b"JSON");
    out.extend_from_slice(&json_bytes);
    out.extend_from_slice(&(new_bin.len() as u32).to_le_bytes());
    out.extend_from_slice(b"BIN\0");
    out.extend_from_slice(&new_bin);

    // Hasil lebih besar tanpa alasan (tidak ada tekstur diperkecil dan tidak
    // ada data-URI): sajikan aslinya saja.
    if out.len() >= input.len() && textures_resized == 0 && !any_data_uri {
        return Ok(ProcessedModel {
            bytes: input.to_vec(),
            triangles,
            textures_resized: 0,
        });
    }
    Ok(ProcessedModel {
        bytes: out,
        triangles,
        textures_resized,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn make_glb(root: Value, bin: &[u8]) -> Vec<u8> {
        let mut j = serde_json::to_vec(&root).unwrap();
        while !j.len().is_multiple_of(4) {
            j.push(b' ');
        }
        let mut b = bin.to_vec();
        while !b.len().is_multiple_of(4) {
            b.push(0);
        }
        let total = 12 + 8 + j.len() + 8 + b.len();
        let mut out = Vec::new();
        out.extend_from_slice(b"glTF");
        out.extend_from_slice(&2u32.to_le_bytes());
        out.extend_from_slice(&(total as u32).to_le_bytes());
        out.extend_from_slice(&(j.len() as u32).to_le_bytes());
        out.extend_from_slice(b"JSON");
        out.extend_from_slice(&j);
        out.extend_from_slice(&(b.len() as u32).to_le_bytes());
        out.extend_from_slice(b"BIN\0");
        out.extend_from_slice(&b);
        out
    }

    fn triangle_glb(extra: Value, bin: &[u8], views: Value, accessors: Value) -> Vec<u8> {
        let mut root = json!({
            "asset": {"version": "2.0"},
            "scene": 0,
            "scenes": [{"nodes": [0]}],
            "nodes": [{"mesh": 0}],
            "meshes": [{"primitives": [{"attributes": {"POSITION": 0}, "indices": 1}]}],
            "accessors": accessors,
            "bufferViews": views,
            "buffers": [{"byteLength": bin.len()}],
        });
        if let (Some(r), Some(e)) = (root.as_object_mut(), extra.as_object()) {
            for (k, v) in e {
                r.insert(k.clone(), v.clone());
            }
        }
        make_glb(root, bin)
    }

    fn base_bin() -> (Vec<u8>, Value, Value) {
        // 3 posisi float + 3 indeks uint32.
        let mut bin = Vec::new();
        for v in [0.0f32, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0, 0.0] {
            bin.extend_from_slice(&v.to_le_bytes());
        }
        for i in [0u32, 1, 2] {
            bin.extend_from_slice(&i.to_le_bytes());
        }
        let views = json!([
            {"buffer": 0, "byteOffset": 0, "byteLength": 36},
            {"buffer": 0, "byteOffset": 36, "byteLength": 12},
        ]);
        let accessors = json!([
            {"bufferView": 0, "componentType": 5126, "count": 3, "type": "VEC3",
             "min": [0,0,0], "max": [1,1,0]},
            {"bufferView": 1, "componentType": 5125, "count": 3, "type": "SCALAR"},
        ]);
        (bin, views, accessors)
    }

    #[test]
    fn rejects_non_glb_and_counts_triangles() {
        assert!(process_glb(b"bukan glb sama sekali.....").is_err());
        assert!(process_glb(b"").is_err());
        let (bin, views, acc) = base_bin();
        let glb = triangle_glb(json!({}), &bin, views, acc);
        let out = process_glb(&glb).unwrap();
        assert_eq!(out.triangles, 1);
        // Indeks uint32 -> uint16: hasil lebih kecil dan tetap GLB sah.
        assert!(out.bytes.len() < glb.len());
        assert_eq!(&out.bytes[0..4], b"glTF");
        let again = process_glb(&out.bytes).unwrap();
        assert_eq!(again.triangles, 1);
    }

    #[test]
    fn rejects_too_many_triangles() {
        let (bin, views, mut acc) = base_bin();
        acc[1]["count"] = json!(MAX_TRIANGLES * 3 + 3);
        let glb = triangle_glb(json!({}), &bin, views, acc);
        let e = process_glb(&glb).unwrap_err();
        assert!(e.contains("segitiga"), "{e}");
    }

    #[test]
    fn resizes_big_texture_to_1024() {
        // PNG 2048x64 sebagai tekstur tertanam.
        let img = image::RgbImage::from_pixel(2048, 64, image::Rgb([200, 80, 40]));
        let mut png = Cursor::new(Vec::new());
        image::DynamicImage::ImageRgb8(img)
            .write_to(&mut png, image::ImageFormat::Png)
            .unwrap();
        let png = png.into_inner();
        let (mut bin, mut views, acc) = base_bin();
        let img_off = bin.len();
        bin.extend_from_slice(&png);
        views
            .as_array_mut()
            .unwrap()
            .push(json!({"buffer": 0, "byteOffset": img_off, "byteLength": png.len()}));
        let glb = triangle_glb(
            json!({
                "images": [{"bufferView": 2, "mimeType": "image/png"}],
                "textures": [{"source": 0}],
                "materials": [{"pbrMetallicRoughness": {"baseColorTexture": {"index": 0}}}],
            }),
            &bin,
            views,
            acc,
        );
        let out = process_glb(&glb).unwrap();
        assert_eq!(out.textures_resized, 1);
        // Baca kembali gambar dari hasil: lebar maks 1024.
        let jl = u32le(&out.bytes, 12).unwrap() as usize;
        let root: Value = serde_json::from_slice(&out.bytes[20..20 + jl]).unwrap();
        let bv = &root["bufferViews"][root["images"][0]["bufferView"].as_u64().unwrap() as usize];
        let bin_start = 20 + jl + 8;
        let start = bin_start + bv["byteOffset"].as_u64().unwrap() as usize;
        let len = bv["byteLength"].as_u64().unwrap() as usize;
        let decoded = image::load_from_memory(&out.bytes[start..start + len]).unwrap();
        assert!(decoded.width() <= 1024, "lebar {}", decoded.width());
        assert_eq!(root["images"][0]["mimeType"], "image/jpeg");
    }

    #[test]
    fn base64_roundtrip() {
        assert_eq!(base64_decode("aGVsbG8=").unwrap(), b"hello");
        assert_eq!(base64_decode("aGk=").unwrap(), b"hi");
        assert!(base64_decode("!!").is_none());
    }
}
