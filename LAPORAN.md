# LAPORAN — Gather Rust

## Tahap 1 — Fondasi ruang (17 Desember 2026)

Status: **selesai dan terverifikasi lewat tes otomatis dan uji terminal.** Tampilan dan rasa 3D di browser **belum** saya lihat sendiri (brief melarang browser automation), jadi bagian itu perlu dicek Mada lewat checklist di bawah.

### Tambahan brief yang sudah dimasukkan

Brief diperbarui saat Tahap 1 sedang dikerjakan. Semua tambahan berikut sudah masuk Tahap 1:

1. **Claim meja terikat akun:** papan nama pemilik di meja, satu akun satu meja (claim baru melepas yang lama), lepas claim oleh pemilik, lepas claim oleh admin (tercatat di `audit_log`), dan mode meja terbuka/tertutup. Saat tertutup, orang lain terhalang di garis meja dan bisa mengetuk; pemilik menerima notifikasi dengan tombol "Buka meja". Claim dan mode meja tersimpan di DB dan bertahan setelah restart. Meja pemilik yang offline tetap berlabel namanya.
2. **Sembilan space bersama:** Ruang Meeting Besar (kaca), Ruang Meeting Kecil (kaca), Bilik Fokus 1 & 2, Pantry, Ruang Santai, Sudut Game (berpintu, ditandai bisa dikunci), serta Lounge dan Area Presentasi (tanpa pintu, ditandai "terbuka · tidak bisa dikunci" di lantai dan di badge space).
3. **Jumlah meja diatur admin tanpa ubah kode:** grid baris × kolom (default 3 × 4 = 12, maks. 4 × 6 = 24) lewat menu Admin. Meja baru langsung bisa di-claim. Mengurangi meja yang sedang di-claim ditolak dulu dengan daftar claim yang terdampak, lalu baru dijalankan setelah admin mengonfirmasi.
4. **Tabrakan solid:** avatar tidak menembus meja, dinding kaca, dinding kayu, atau furnitur besar (sofa, counter pantry, panggung, meja meeting). Gerakan memakai sliding AABB. Klik-untuk-jalan memakai pencarian jalur A* yang memutari penghalang dan lewat pintu; kalau tujuan ada di dalam penghalang, avatar berhenti di sisi terdekatnya. Server memvalidasi setiap lintasan gerak (dicek per 5 cm) terhadap penghalang yang sama, termasuk meja tertutup.

Rencana yang sudah berjalan tidak diulang dari nol. Logika space, auth, dan DB tetap dipakai. Denah diubah menjadi data yang lebih kaya: ruangan dengan pintu di `shared/world.json`, dan dinding/pintu/meja dibangkitkan server dari data itu.

### Yang selesai

- **Auth:** registrasi dengan kode undangan dari `.env`, login/logout, argon2id, cookie sesi httpOnly (token disimpan sebagai hash), pengguna pertama otomatis admin, pembatas percobaan login (5 gagal → kunci 10 menit per username).
- **Scene 3D kantor:** lantai kayu, karpet per ruangan, dinding kaca berbingkai kuningan, dinding kayu (otomatis transparan saat menghalangi pandangan ke avatar), jendela kota malam, neon lembut (GATHER RUST, PANTRY, SANTAI, GAME, PRESENTASI, LOUNGE), lampu gantung hangat, dan furnitur sesuai fungsi ruangan.
- **Gerak:** WASD + panah via `e.code`, relatif layar termasuk setelah kamera diputar; klik/tap lantai (dan klik minimap) dengan penanda tujuan; joystick di desktop & mobile; drag untuk putar kamera, scroll/pinch untuk zoom; Shift untuk lari; indikator tombol gerak yang menyala; fokus keyboard kembali ke scene setelah chat/toolbar; shortcut tidak aktif saat mengetik; posisi dikirim maksimal 12×/detik; posisi orang lain diinterpolasi dengan jeda 120 ms.
- **Presence:** avatar semua orang, nama + titik status di atas kepala, join/leave, satu akun dibuka di tab lain → tab lama mendapat pilihan "Pakai di sini".
- **Model space ditentukan server** (desk / room / open dengan histeresis 3,5 m → 4,5 m). Badge kiri atas menunjukkan space sekarang dan siapa yang terhubung. Daftar Orang memberi label *terhubung* / *tidak terhubung*, lokasi, dan meja milik tiap orang.
- **Chat tercakup space** dengan header cakupan. Setiap pesan mencatat space-nya dan berapa orang yang menerimanya.
- **Custom karakter:** warna kulit, 6 gaya rambut, warna rambut/baju/celana, kacamata/topi/headphone, tombol Acak, pratinjau 3D langsung. Tersimpan per akun dan tersinkron ke semua orang.
- **Wave (G), Joget (Z** — badan bergoyang, tangan bergerak, not musik melayang; berhenti saat berjalan atau Z lagi**), Emote (E**, 10 emoji melayang**), status** tersedia/sibuk/jangan ganggu.
- **Panel kanan** bisa diciutkan menjadi strip di tepi kanan (desktop) atau tab di tepi layar (mobile), dengan badge pesan belum dibaca.
- **Minimap:** ruangan, meja (warna beda untuk milikmu / milik orang / tertutup, inisial pemilik), pintu, dan semua orang (hijau = terhubung denganmu). Klik untuk berjalan.
- **Toolbar** sudah punya tombol Mic/Kamera/Share/Record berlabel "T2" (memunculkan info Tahap 2). Shortcut L juga memberi info Tahap 2.

### Cara menjalankan

```powershell
copy .env.example .env            # edit GR_INVITE_CODE (dan GR_HOST=0.0.0.0 untuk LAN)
cd frontend; npm install; npm run build; cd ..
cd backend; cargo run --release   # atau: cargo build --release lalu backend\target\release\gather-rust.exe dari folder akar
```

Buka `http://localhost:8788`. Jalankan server **dari folder akar repo** (atau set `GR_STATIC_DIR` / `GR_DATA_DIR`). Catatan: `.env` lokal yang saya buat untuk uji memakai `GR_HOST=127.0.0.1` dan kode `kode-lokal-uji`. Ganti keduanya sebelum dipakai (`.env` tidak di-commit).

### Hasil tes

| Perintah | Hasil |
|---|---|
| `cd backend && cargo test` | **64 lolos, 0 gagal** (58 unit + 6 integrasi HTTP) |
| `cargo clippy --all-targets` | 0 peringatan |
| `cd frontend && npm run build` | lolos (bundle JS 621 kB, gzip 161 kB) |
| Server lokal: `curl /api/health`, `/`, `/api/world` | 200, `index.html` tersaji, 401 tanpa sesi |
| WebSocket dengan `Origin` asing | ditolak 403 |
| `node scripts/smoke.mjs http://localhost:8788 kode-lokal-uji --tour` | **28/28 pemeriksaan lolos** |
| `node frontend/scripts/scene-check.mjs …` | kantor dibangun (959 mesh, 21 zona, 25 dinding, 84 furnitur); 6 gaya rambut + aksesori + animasi berjalan tanpa error |

Cakupan `cargo test`:
- **Logika space:** sendirian di meja tidak terhubung; satu meja terhubung; meja bersebelahan tidak terhubung; penghuni ruangan saling terhubung; dalam ↔ luar pintu tidak terhubung; ruang bersebelahan tidak terhubung; Lounge tanpa pintu tetap tercakup; proximity tidak transitif; histeresis tidak bocor melewati batas zona; tamu yang masuk meja terhubung dengan pemiliknya.
- **Hub (server):** chat hanya sampai ke peers di tiap model space; pesan `space` saat berpindah; tolak teleport, NaN, keluar batas, lompat menembus kaca, menembus meja, dan lompatan setelah lama diam; joget berhenti saat berjalan; validasi emote/status/chat + rate limit.
- **Claim meja:** claim hanya di dalam meja kosong; tidak bisa merebut; satu akun satu meja; claim bertahan setelah "restart"; lepas oleh pemilik dan admin saja; meja tertutup menghalangi tamu; ketukan sampai ke pemilik; ketuk dari jauh ditolak; pemilik selalu bisa masuk; tamu yang sudah di dalam bisa keluar; ketuk ke pemilik offline memberi info.
- **Grid admin:** memperbesar grid → meja baru bisa di-claim dan setelan tersimpan; mengurangi grid dengan claim aktif butuh konfirmasi; claim di meja yang tersisa dipertahankan.
- **Layout:** semua ukuran grid 1×1 sampai 4×6 sah (zona tidak tumpang tindih, pintu tidak tertutup furnitur, akses meja dan spawn bebas); ID meja stabil saat grid membesar; 9 ruangan wajib ada; kaca, meja, sofa, counter, dan panggung padat.
- **DB:** migrasi idempoten; backup dibuat sebelum migrasi baru dan data lama utuh; admin hanya pengguna pertama; username unik tanpa peduli huruf besar; sesi dicabut/kedaluwarsa ditolak tanpa menghapus baris; claim satu-per-akun lewat indeks unik.
- **HTTP:** kode undangan wajib, registrasi ditutup tanpa kode, cookie HttpOnly + SameSite, login/logout mencabut sesi, rute terlindungi, validasi avatar, `/api/world`, grid admin (403 untuk non-admin).

Uji asap memakai **kode tabrakan dan pencarian jalur frontend yang sama** untuk menggerakkan dua bot lewat server sungguhan. Server tidak mengoreksi satu pun langkah sah. Langkah curang (menembus meja tertutup, menembus kaca) ditolak. Tur mencapai kesembilan ruangan lewat pintunya.

Semua uji terhadap server saya jalankan dengan database terpisah di folder sementara, sehingga `data/` proyek tetap kosong. Akun uji (`smk_…`) hanya ada di database sementara itu.

### Keputusan yang saya ambil sendiri

1. **Denah dibangkitkan server:** `shared/world.json` berisi ruangan, pintu, furnitur, dan definisi grid meja. Server membangkitkan dinding (dengan celah pintu), rect pintu, dan meja, lalu mengirim layout lengkap ke klien di pesan `welcome` dan di `/api/world`. Jadi klien tidak punya koordinat sendiri.
2. **ID meja stabil `desk-r{baris}-c{kolom}`, nama "Meja A1…D6"** (baris = huruf), supaya claim dan nama tidak bergeser saat grid diubah.
3. **Grid meja maks. 4 × 6 = 24** supaya lorong tetap ≥ 1 m antar kolom dan 1,5 m antar baris. Lebih dari itu butuh denah yang lebih besar (cukup ubah `deskGrid` di `world.json`).
4. **Radius proximity 3,5 m, putus di 4,5 m** (histeresis supaya tidak berkedip).
5. **Spawn** selalu di area terbuka timur (dekat Pantry/Sudut Game). Posisi terakhir tidak disimpan.
6. **Chat tidak disimpan** di database (ephemeral, sesuai sifat obrolan tercakup space). Riwayat hanya di layar selama sesi.
7. **Satu akun satu koneksi:** membuka di tab lain menutup tab lama (dengan tombol "Pakai di sini").
8. **Logout dan lepas claim tidak menghapus baris** (hanya `revoked_at` / `released_at`), sesuai larangan hapus data.
9. **Wave/emote/joget/status terlihat semua orang** (sifatnya visual di dunia). Yang tercakup space hanya chat (dan nanti suara/video/share).
10. **Klik-untuk-jalan memakai A*** memutari penghalang dan lewat pintu. Kalau tujuan di dalam penghalang, avatar berjalan lurus dan berhenti di sisinya, sesuai brief.
11. **Tamu yang sudah di dalam meja** saat pemilik menutupnya boleh tetap di dalam dan keluar. Yang terhalang hanya masuk dari luar.
12. **Ketuk hanya dari jarak ≤ 2 m** dari garis meja, dibatasi 1 ketukan per 3 detik.
13. **Joystick ditarik penuh = lari** (agar ada lari di HP tanpa Shift). E dipakai sebagai shortcut menu emote.
14. **Status "jangan ganggu"** di Tahap 1 hanya tampil (label merah ⛔). Belum memblokir apa pun.
15. **Dinding kayu otomatis transparan** saat berada di antara kamera dan avatar (supaya Bilik Fokus/Pantry tetap terlihat dari dalam).
16. **TLS:** variabel `GR_TLS_*` sudah dibaca, tetapi server hanya memberi peringatan dan tetap HTTP. HTTPS dibuat di Tahap 4 sesuai urutan brief.

### Yang belum terverifikasi / batasan jujur

- **Tampilan dan interaksi di browser sungguhan belum saya lihat** (render 3D, rasa gerak, sliding, posisi HUD, mobile). Yang sudah dibuktikan: build lolos, modul scene berjalan di Node dengan stub canvas, logika gerak/jalur klien diuji lewat bot terhadap server. Bug visual (warna, ukuran label, tumpang tindih UI) mungkin ada.
- Performa di laptop lemah belum diukur (± 960 mesh + bayangan).
- Bot uji memakai Node, bukan browser. Perilaku keyboard/fokus hanya ditinjau dari kode.

### Checklist manual untuk Mada (dua browser / dua orang)

Siapkan: `.env` dengan kode undangan, jalankan server, buka **Chrome biasa** dan **jendela Incognito** (atau dua laptop; untuk laptop lain set `GR_HOST=0.0.0.0` dan buka `http://<IP>:8788`).

**Auth**
- [ ] Daftar dengan kode salah → ditolak. Daftar dengan kode benar → masuk. Akun pertama punya tombol 🛠️ Admin; akun kedua tidak.
- [ ] Logout lalu login lagi berhasil. Refresh halaman tetap masuk.

**Gerak (satu browser)**
- [ ] W/↑ ke atas layar, D/→ ke kanan layar. Putar kamera dengan drag, ulangi: arah tetap relatif layar.
- [ ] CapsLock menyala tetap bisa jalan. Shift = lari. Indikator tombol kiri bawah menyala.
- [ ] Klik lantai → ada penanda dan avatar berjalan, memutari meja, masuk ruangan lewat pintu. Klik di atas meja → berhenti di sisinya.
- [ ] Tidak bisa menembus kaca Ruang Meeting Besar, meja, sofa, counter Pantry, atau panggung Area Presentasi; terasa meluncur di dinding, tidak nyangkut.
- [ ] Joystick bisa diseret (mouse); tarik penuh = lari. Scroll = zoom.
- [ ] Ketik chat lalu Enter → fokus kembali ke scene, WASD langsung jalan. Saat mengetik, huruf G/Z/C tidak memicu aksi.
- [ ] Masuk Bilik Fokus: dinding kayu yang menghalangi kamera jadi transparan.

**Space & chat (dua browser)**
- [ ] Keduanya di area terbuka berdekatan → badge "● 1 terhubung", daftar Orang "terhubung". Menjauh (> 4,5 m) → "tidak terhubung".
- [ ] A di meja, B tepat di luar garis putus-putus → tidak terhubung; chat A tidak sampai ke B. B masuk garis meja → terhubung; chat sampai, header "Cakupan: Meja …".
- [ ] A di dalam Ruang Meeting Besar, B di luar pintu → tidak terhubung, chat tidak saling sampai. B masuk → terhubung.
- [ ] Lounge / Area Presentasi: badge bertuliskan "tanpa pintu"; ruangan berpintu "bisa dikunci".

**Claim meja**
- [ ] A berdiri di meja kosong, tekan C → papan nama A muncul (di layar B juga), minimap menunjukkan inisial A.
- [ ] A claim meja lain → meja pertama kembali "Kosong".
- [ ] A "Tutup / jangan ganggu" → B terhalang di garis meja, kartu "Ketuk (K)" muncul. B tekan K → A mendapat notifikasi + bunyi ketuk, klik "Buka meja" → B bisa masuk.
- [ ] Restart server → claim dan mode meja masih ada. A offline → meja tetap berlabel nama A.
- [ ] Admin melepas claim A (kartu di meja A atau menu Admin) → papan nama hilang.

**Admin grid**
- [ ] Admin ubah grid ke 4 × 6 → semua orang melihat 24 meja tanpa reload; meja baru bisa di-claim.
- [ ] Claim meja D6, lalu kurangi ke 3 × 4 → muncul peringatan + daftar claim; konfirmasi → meja berkurang dan claim dilepas.

**Avatar & ekspresi**
- [ ] Panel Avatar: ubah kulit/rambut/baju/aksesori, pratinjau langsung, Acak, Simpan → orang lain melihat perubahan. Refresh → tetap tersimpan.
- [ ] G = melambai, Z = joget (not musik melayang), berjalan menghentikan joget, Z lagi berhenti. Emote melayang terlihat di browser lain. Status berubah warna titik di atas kepala dan di daftar Orang.

**Panel & mobile**
- [ ] Tombol ⇥ menciutkan panel menjadi strip kanan dan area 3D melebar; badge pesan belum dibaca muncul di strip.
- [ ] Buka di HP / mode responsif (lebar < 760 px): panel tersembunyi sebagai tab di tepi kanan, joystick bisa dipakai dengan jari, pinch zoom.
- [ ] Buka akun yang sama di tab lain → tab lama menampilkan "Dibuka di tempat lain".

### Commit

Commit lokal pertama: "Tahap 1: fondasi ruang". Tidak ada push.

### Berikutnya

Tahap 2 (WebRTC tercakup space, share screen, record + REC, kunci ruangan + ketuk pintu) **menunggu kata "lanjut" dari Mada.**
