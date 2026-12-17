# Gather Rust

Kantor virtual 3D untuk teman-teman kantor: avatar chibi berjalan di kantor city-pop hangat, dengan meja personal space yang bisa di-claim, ruang meeting, pantry, sudut game, dan chat yang tercakup space.

- **Backend:** Rust (Axum + Tokio), SQLite lokal, WebSocket untuk presence, gerak, chat, dan claim meja.
- **Frontend:** Vite + JavaScript + Three.js. Hasil build disajikan backend: satu proses, satu port.

> Status: **Tahap 1 (fondasi ruang)** dan **Tahap 2 (suara, video, share, record, kunci ruangan, kendaraan, duduk, gerakan, foto wajah)** selesai. Game menyusul di Tahap 3, deploy laptop kantor (HTTPS, `start.bat`, exe rilis) di Tahap 4. Lihat `LAPORAN.md`.

## Struktur

```
backend/   Server Rust (src/: app, auth, db, hub, space, world, ...; tests/)
frontend/  Vite + Three.js (src/: game, controls, collision, scene/, ui/)
shared/    world.json — definisi denah (satu sumber kebenaran untuk server & klien)
scripts/   smoke.mjs, smoke-t2.mjs — uji asap end-to-end lewat WebSocket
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

# 3. Jalankan server DARI FOLDER AKAR REPO (path di .env relatif ke folder kerja)
cargo run --release --manifest-path backend/Cargo.toml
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
| `GR_STUN_URLS` | *(kosong)* | Daftar STUN dipisah koma, mis. `stun:stun.l.google.com:19302`. Di satu LAN biasanya tidak perlu |
| `GR_TURN_URL`, `GR_TURN_USERNAME`, `GR_TURN_CREDENTIAL` | *(kosong)* | TURN opsional (bila jaringan memblokir koneksi langsung). Diberikan ke klien yang sudah login lewat `/api/ice` |
| `GR_TLS_CERT`, `GR_TLS_KEY` | *(kosong)* | HTTPS (Tahap 4) |

**Mengganti kode undangan:** ubah `GR_INVITE_CODE` di `.env`, lalu restart server. Akun yang sudah ada tidak terpengaruh.

## Kontrol

| Aksi | Tombol |
|---|---|
| Jalan | WASD atau panah (relatif layar, juga setelah kamera diputar), joystick, atau klik lantai/minimap |
| Lari | Tahan Shift (joystick: tarik penuh) |
| Putar kamera / zoom | Drag / scroll (pinch di HP) |
| Duduk di kursi/sofa · naik/turun sepeda & mobil kecil | E (dekat kursi/kendaraan); gerak apa pun = berdiri |
| Menu Emote (gerakan + emoji) | Q |
| Jempol / Tepuk tangan / Hormat / Selebrasi / Salto | 1 / 2 / 3 / X / F |
| Lambai / Joget | G / Z |
| Mic / Kamera | M / V (Share & Record lewat toolbar) |
| Kunci / buka ruangan (dari dalam) | L |
| Claim meja / Ketuk meja tertutup atau ruangan terkunci | C / K |
| Loncat / double jump (melewati meja) | Spasi / Spasi lagi di udara |
| Boxing (hanya di dalam ring) | J atau klik kiri = pukul · tahan K atau klik kanan = tangkis |
| Toa pengumuman ke seluruh kantor | T (atau tombol 📢 Toa) |
| Game di Sudut Game | Tombol 🎮 Game · Enter = TEKAN (Duel Refleks) / lempar dadu (Ular Tangga) selama main |
| Chat | Enter untuk mengetik, Enter kirim, Esc kembali ke scene |

## Model space

Koneksi chat, suara, video, dan share screen **ditentukan server** dari posisi dan zona (pengendara kendaraan memakai posisinya sendiri):

1. **Personal space (meja):** hanya orang di meja yang sama yang terhubung.
2. **Ruangan bersama:** Ruang Meeting Besar & Kecil, Bilik Fokus 1 & 2, Pantry, Ruang Santai, Sudut Game (berpintu, bisa dikunci), serta Lounge dan Area Presentasi (tanpa pintu, tidak bisa dikunci). Hanya penghuninya yang terhubung.
3. **Area terbuka:** hanya yang berdekatan (3,5 m untuk tersambung, putus di 4,5 m).

## Claim meja & jumlah meja

- Berdiri di meja kosong lalu tekan **C**. Satu akun satu meja; claim meja lain otomatis melepas meja lama. Claim tersimpan di database.
- Pemilik bisa membuat mejanya **tertutup**: orang lain terhalang di garis meja dan hanya bisa mengetuk (**K**). Pemilik menerima notifikasi dan bisa membuka meja.
- **Admin** (toolbar → Admin): ubah jumlah meja (baris × kolom, maks. 4 × 6 = 24, default 3 × 4 = 12) dan lepas claim siapa pun. Mengurangi meja yang sedang di-claim butuh konfirmasi. Semua tindakan admin tercatat di `audit_log`.

## Suara, video, share screen, record

- **Mesh WebRTC per space:** tiap orang tersambung langsung ke orang lain di space yang sama. Server hanya meneruskan sinyal antar dua orang yang memang terhubung, jadi tidak ada cara menyambung ke space lain. Cocok untuk grup kecil (±2–6 orang per space). Untuk grup besar, kelas `frontend/src/media.js` bisa diganti SFU tanpa mengubah aturan space di server.
- **Mic/kamera/share butuh HTTPS atau `localhost`.** Lewat HTTP dari komputer lain, orang tetap bisa mendengar & menonton tapi tidak bisa menyalakan perangkat. HTTPS lokal dibuat di Tahap 4.
- **Share screen:** satu presenter per space (ruangan/meja); tampil di panggung besar yang bisa diperkecil. Berhenti otomatis bila presenter pindah space.
- **Record:** tombol Record merekam apa yang diterima browser perekam di space itu (layar yang dibagikan/kamera peserta + campuran semua suara) ke file **WebM yang diunduh di komputer perekam**. Tidak ada yang diunggah ke server. Semua orang di space melihat tanda **REC**, dan nameplate perekam menampilkan 🔴REC. Batasan: rekaman ditahan di memori browser sampai dihentikan (rekaman sangat panjang memakan RAM), tab yang disembunyikan memperlambat gambar, hanya merekam space perekam sendiri, dan berhenti otomatis bila perekam pindah space. Mulai/berhenti merekam tercatat di log audit.

## Kunci ruangan

Ruangan berpintu bisa dikunci dari dalam (**L** atau tombol Kunci). Pintu ruangan terkunci padat bagi orang luar (ditolak juga oleh server). Badge 🔒 tampil di pintu dan minimap. Orang luar mengetuk (**K**), semua penghuni menerima notifikasi dan siapa pun di dalam bisa membuka. Ruangan yang kosong terbuka otomatis. Admin bisa membuka paksa dari panel Admin. Semua kunci/buka/buka paksa tercatat di log audit (bisa dilihat di panel Admin).

## Kendaraan, duduk, gerakan, foto wajah

- **Kendaraan:** 4 sepeda dan 2 mobil kecil terparkir dekat Lounge dan area terbuka. Satu pengemudi per kendaraan, lebih cepat dari lari, tetap kena tabrakan, tidak bisa masuk ruangan berpintu atau personal space meja orang lain. Kendaraan tetap di tempat terakhir ditinggal (posisi disimpan di memori server, kembali ke parkiran saat server di-restart).
- **Duduk:** kursi, bangku, sofa, beanbag, dan kursi bar. Satu kursi satu orang, pose menghadap arah kursi.
- **Foto wajah:** panel Avatar → Foto wajah → Unggah. Foto dipotong persegi (geser/zoom) dan dikompres di browser jadi JPEG 256×256 lalu dipakai sebagai wajah avatar. Server menerima maks 2 MB, hanya JPG/PNG (dicek dari isi file), dan menyimpannya di `data/photos/`. Foto hanya bisa diambil oleh pengguna yang login. Saat diganti/dihapus, file lama **dipindah** ke `data/photos/removed/` (tidak disajikan lagi, tidak dihapus program); operator boleh mengosongkan folder itu.

## Game, boxing, loncat, toa

- **Sudut Game:** masuk ruangan, klik 🎮 Game, buat atau gabung sesi. **Duel Refleks** (2–8 orang, 5 ronde): tekan secepatnya setelah aba-aba "SEKARANG!"; curi start = gugur di ronde itu. **Ular Tangga** (2–4 orang): dadu dari server, lewat 100 memantul mundur, giliran yang didiamkan 30 detik dilempar otomatis. Keluar dari Sudut Game = keluar dari sesi.
- **Arena Boxing:** ring di sebelah kiri Sudut Game. Hanya di dalam ring ada pukulan; ada HP, tangkis, KO 3 detik, dan skor per sesi ring. Keluar ring = HP pulih.
- **Loncat:** Spasi. Double jump bisa melewati meja (termasuk meja orang lain), tapi dinding, kaca, pintu terkunci, dan tali ring tetap padat. Mendarat di atas meja atau di dalam meja tertutup milik orang lain akan didorong keluar oleh server.
- **Toa:** pengumuman teks ke semua layar. Suara pengumum (bila mic menyala) terdengar semua orang selama toa aktif. Maks 30 detik, satu toa sekaligus, jeda 60 detik per orang. Admin bisa mematikan toa orang lain. Semua pengumuman tercatat di log audit.

## Tes

```powershell
cd backend; cargo test                                        # logika space, claim, tabrakan, auth, migrasi, API HTTP
cd frontend; npm run build                                    # build frontend
node scripts/smoke.mjs http://localhost:8788 <kode> --tour    # uji asap WebSocket (server harus jalan)
node scripts/smoke-t2.mjs http://localhost:8788 <kode>        # Tahap 2: sinyal rtc, share/REC, kunci, kendaraan, duduk, gerakan, foto
node scripts/smoke-t3.mjs http://localhost:8788 <kode>        # Tahap 3: loncat, boxing, toa, Duel Refleks, Ular Tangga
node frontend/scripts/scene-check.mjs http://localhost:8788 <kode>  # cek runtime pembangun scene 3D (+ pose, kendaraan, foto)
node frontend/scripts/media-check.mjs                         # logika WebRTC mesh dengan RTCPeerConnection tiruan
node frontend/scripts/ui-check.mjs http://localhost:8788 <kode>     # modul UI di DOM tiruan (HUD, toolbar, media, perekam, admin, crop foto)
node frontend/scripts/game-check.mjs http://localhost:8788 <kode>   # klien asli (game.js) + bot vs server, input keyboard/klik tiruan
node frontend/scripts/t3-check.mjs http://localhost:8788 <kode>     # klien asli untuk fitur Tahap 3
```

Semua cek di atas berjalan di terminal tanpa browser. Gambar 3D, suara/video nyata, dan WebRTC antar browser sungguhan tetap perlu checklist manual (lihat `LAPORAN.md`).

Catatan: uji asap dan cek yang memakai server **membuat akun uji** (`smk_…`) di database server yang dituju. Jalankan terhadap server dengan `GR_DATA_DIR` terpisah (mis. folder sementara), bukan database kantor.

## Data & keamanan

- Password di-hash dengan argon2id. Token sesi acak, dan yang disimpan hanya hash SHA-256-nya. Cookie `HttpOnly`, `SameSite=Lax`, `Secure` saat HTTPS.
- Migrasi hanya aditif (Tahap 2 menambah kolom `users.photo`). File database di-backup ke `data/backups/` sebelum migrasi baru diterapkan pada database yang sudah ada.
- Tidak ada penghapusan data: logout dan lepas claim hanya **menandai** baris (`revoked_at` / `released_at`).
