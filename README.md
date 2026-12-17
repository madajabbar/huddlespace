# Gather Rust

Kantor virtual 3D untuk teman-teman kantor: avatar chibi berjalan di kantor city-pop hangat, dengan meja personal space yang bisa di-claim, ruang meeting, pantry, sudut game, dan chat yang tercakup space.

- **Backend:** Rust (Axum + Tokio), SQLite lokal, WebSocket untuk presence, gerak, chat, dan claim meja.
- **Frontend:** Vite + JavaScript + Three.js. Hasil build disajikan backend: satu proses, satu port.

> Status: **Tahap 1 (fondasi ruang)** selesai. Suara/video/share/record/kunci ruangan menyusul di Tahap 2, game di Tahap 3, dan deploy laptop kantor (HTTPS, `start.bat`, exe rilis) di Tahap 4. Lihat `LAPORAN.md`.

## Struktur

```
backend/   Server Rust (src/: app, auth, db, hub, space, world, ...; tests/)
frontend/  Vite + Three.js (src/: game, controls, collision, scene/, ui/)
shared/    world.json — definisi denah (satu sumber kebenaran untuk server & klien)
scripts/   smoke.mjs — uji asap end-to-end lewat WebSocket
data/      Database SQLite + backup (dibuat otomatis, tidak di-commit)
```

## Menjalankan (pengembangan, Windows)

Prasyarat: Rust (stable, MSVC), Node.js 22+.

```powershell
# 1. Konfigurasi
copy .env.example .env        # lalu edit GR_INVITE_CODE

# 2. Build frontend
cd frontend
npm install
npm run build
cd ..

# 3. Jalankan server (dari folder akar repo)
cd backend
cargo run --release
```

Buka `http://localhost:8788`. Daftar memakai kode undangan dari `.env`. **Akun pertama yang terdaftar menjadi admin.**

Saat mengembangkan frontend: jalankan backend seperti di atas, lalu `cd frontend && npm run dev`, dan buka `http://localhost:5173` (API & WebSocket diteruskan ke 8788).

> Mode HTTP: mic/kamera/share screen di browser hanya bekerja di `localhost` atau HTTPS. Mode HTTPS lokal untuk teman di LAN dibuat di Tahap 4.

## Konfigurasi (`.env`)

| Variabel | Default | Arti |
|---|---|---|
| `GR_HOST` | `0.0.0.0` | Alamat bind. `0.0.0.0` = bisa diakses dari LAN |
| `GR_PORT` | `8788` | Port |
| `GR_INVITE_CODE` | *(kosong)* | Kode undangan registrasi. Kosong = registrasi ditutup |
| `GR_DATA_DIR` | `data` | Folder database + backup |
| `GR_STATIC_DIR` | `frontend/dist` | Folder build frontend |
| `GR_STUN_URLS`, `GR_TURN_*` | *(kosong)* | WebRTC (Tahap 2) |
| `GR_TLS_CERT`, `GR_TLS_KEY` | *(kosong)* | HTTPS (Tahap 4) |

**Mengganti kode undangan:** ubah `GR_INVITE_CODE` di `.env`, lalu restart server. Akun yang sudah ada tidak terpengaruh.

## Kontrol

| Aksi | Tombol |
|---|---|
| Jalan | WASD atau panah (relatif layar, juga setelah kamera diputar), joystick, atau klik lantai/minimap |
| Lari | Tahan Shift (joystick: tarik penuh) |
| Putar kamera / zoom | Drag / scroll (pinch di HP) |
| Wave / Joget / Emote | G / Z / E |
| Claim meja / Ketuk meja tertutup | C / K |
| Chat | Enter untuk mengetik, Enter kirim, Esc kembali ke scene |

## Model space

Koneksi (chat sekarang; suara/video di Tahap 2) **ditentukan server** dari posisi dan zona:

1. **Personal space (meja):** hanya orang di meja yang sama yang terhubung.
2. **Ruangan bersama:** Ruang Meeting Besar & Kecil, Bilik Fokus 1 & 2, Pantry, Ruang Santai, Sudut Game (berpintu, bisa dikunci di Tahap 2), serta Lounge dan Area Presentasi (tanpa pintu, tidak bisa dikunci). Hanya penghuninya yang terhubung.
3. **Area terbuka:** hanya yang berdekatan (3,5 m untuk tersambung, putus di 4,5 m).

## Claim meja & jumlah meja

- Berdiri di meja kosong lalu tekan **C**. Satu akun satu meja; claim meja lain otomatis melepas meja lama. Claim tersimpan di database.
- Pemilik bisa membuat mejanya **tertutup**: orang lain terhalang di garis meja dan hanya bisa mengetuk (**K**). Pemilik menerima notifikasi dan bisa membuka meja.
- **Admin** (toolbar → Admin): ubah jumlah meja (baris × kolom, maks. 4 × 6 = 24, default 3 × 4 = 12) dan lepas claim siapa pun. Mengurangi meja yang sedang di-claim butuh konfirmasi. Semua tindakan admin tercatat di `audit_log`.

## Tes

```powershell
cd backend; cargo test                                        # logika space, claim, tabrakan, auth, migrasi, API HTTP
cd frontend; npm run build                                    # build frontend
node scripts/smoke.mjs http://localhost:8788 <kode> --tour    # uji asap WebSocket (server harus jalan)
node frontend/scripts/scene-check.mjs http://localhost:8788 <kode>  # cek runtime pembangun scene 3D
```

Catatan: uji asap dan scene-check **membuat akun uji** (`smk_…`) di database server yang dituju. Jalankan terhadap server dengan `GR_DATA_DIR` terpisah (mis. folder sementara), bukan database kantor.

## Data & keamanan

- Password di-hash dengan argon2id. Token sesi acak, dan yang disimpan hanya hash SHA-256-nya. Cookie `HttpOnly`, `SameSite=Lax`, `Secure` saat HTTPS.
- Migrasi hanya aditif. File database di-backup ke `data/backups/` sebelum migrasi baru diterapkan pada database yang sudah ada.
- Tidak ada penghapusan data: logout dan lepas claim hanya **menandai** baris (`revoked_at` / `released_at`).
