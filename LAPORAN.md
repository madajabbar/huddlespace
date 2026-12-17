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
cargo run --release --manifest-path backend/Cargo.toml   # dari folder akar (diperbaiki di Tahap 2, lihat catatan di sana)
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

(Tahap 2 sudah dikerjakan setelah Mada bilang lanjut — lihat di bawah.)


---

## Tahap 2 — Suara, video, share, record, kunci, kendaraan & ekspresi (17 Desember 2026)

Status: **selesai. Logika server, sinyal, dan seluruh alur klien terverifikasi dari terminal.** Suara/video/layar **nyata** antar dua browser dan tampilan 3D **belum bisa saya buktikan sendiri** karena brief melarang browser automation. Bagian itu ada di checklist manual di bawah, dan itu yang paling penting dicek.

Sebelum build, server uji Tahap 1 (PID 1936, `backend\target\debug\gather-rust.exe`) saya matikan sesuai instruksi. Proses lain tidak saya sentuh.

### Yang selesai

**Suara & video WebRTC tercakup space**
- Mesh per space: satu `RTCPeerConnection` per peer, dengan negosiasi "perfect negotiation" (aman bila dua orang menawar bersamaan). Peer ditentukan **server** (pesan `space`), dan server hanya meneruskan sinyal `rtc` antara dua orang yang memang terhubung. Sinyal ke orang di space lain dibuang. Topologi terkurung di `frontend/src/media.js`, jadi bisa diganti SFU tanpa mengubah aturan space.
- STUN/TURN dari `.env` (`GR_STUN_URLS`, `GR_TURN_*`), dibagikan lewat `/api/ice` hanya ke pengguna yang login. Daftar kosong tetap jalan di satu LAN.
- Mic (M) dan kamera (V). Status mic/kamera **terlihat semua orang**: ikon 🎙️/🔇/📷 di nameplate, di daftar Orang, dan di strip peserta (atas tengah). Video kamera tampil sebagai tile, video sendiri di-mirror. Bila browser memblokir autoplay suara, muncul tombol "Klik untuk mengaktifkan suara".
- Mic/kamera ditukar dengan `replaceTrack` (tanpa negosiasi ulang). Stream "pembawa" dengan id stabil membuat penerima bisa membedakan kamera dan layar.

**Share screen per space**
- Satu presenter per space. Di ruangan/meja berlaku per zona. Di area terbuka, tidak boleh dua presenter yang saling terhubung. Kalau dua presenter kemudian berdekatan, penonton mendapat tab pilihan.
- Panggung besar dengan tombol Perkecil/Perbesar dan "⏹ Berhenti berbagi" (khusus presenter). Berhenti dari tombol bawaan browser juga tertangani. Share **berhenti otomatis** bila presenter pindah space, disertai notifikasi.

**Record + indikator REC**
- Tombol Record merekam space (layar yang dibagikan atau kamera peserta + campuran semua suara yang diterima) ke kanvas 1280×720 25 fps → MediaRecorder WebM → **diunduh di komputer perekam**. Tidak ada yang diunggah.
- Semua orang di space melihat badge merah "REC · X sedang merekam space ini", dan nameplate perekam menampilkan 🔴REC untuk semua orang. Perekam melihat timer dan tombol "Berhenti & simpan".
- Rekaman berhenti otomatis saat perekam pindah space. Mulai/berhenti merekam tercatat di log audit. Batasannya ditulis di README.

**Kunci ruangan + ketuk pintu**
- Dari dalam ruangan berpintu: L atau tombol Kunci (dan kartu aksi). Pintu ruangan terkunci **padat bagi orang luar**, di klien maupun di server. Penghuni selalu bisa keluar.
- Badge kunci: panel merah berdenyut + 🔒 di atas pintu, pintu merah dengan 🔒 di minimap, ikon di badge space dan toolbar.
- Ketuk (K atau tombol di kartu aksi) dari ≤ 2 m. **Semua penghuni** mendapat bunyi + notifikasi dengan tombol "Buka kunci". Siapa pun di dalam bisa membuka. Mengetuk ruangan yang tidak terkunci memberi info "masuk saja".
- Ruangan yang kosong (termasuk karena putus koneksi) terbuka otomatis. Admin bisa **buka paksa** dari panel Admin (juga dari kartu aksi di depan pintu); penghuni diberi tahu.
- State kunci di server dan dikirim di `welcome`. Kunci, buka, buka otomatis, dan buka paksa tercatat di `audit_log`. Panel Admin kini menampilkan **log audit terbaru**.

**Kendaraan, duduk, gerakan (tambahan Mada)**
- **Kendaraan:** 4 sepeda (3 dekat Lounge, 1 di area terbuka timur) dan 2 mobil kecil.
  - **E** atau tombol di kartu aksi untuk naik, E lagi untuk turun di samping kendaraan. Kendaraan tetap di tempat terakhir.
  - Sepeda 8 m/s dengan pose mengayuh dan roda berputar. Mobil 10 m/s dengan avatar duduk di dalam. Lari 6 m/s.
  - Tetap kena tabrakan solid, dan **tidak bisa masuk ruangan berpintu maupun personal space meja selain meja sendiri**. Divalidasi server.
  - Satu pengemudi per kendaraan. Posisinya tersinkron ke semua orang. Model space mengikuti posisi pengemudi.
- **Duduk:** 51 tempat duduk dibangkitkan dari furnitur.

  | Furnitur | Duduk |
  |---|---|
  | Kursi meja & meeting | 1 orang |
  | Kursi bar | 1 orang |
  | Bangku Area Presentasi | beberapa orang per bangku, menghadap panggung |
  | Sofa | beberapa orang per sofa |
  | Beanbag | 1 orang |

  - E untuk duduk. Pose duduk sesuai tinggi kursi dan menghadap arah kursi. Satu kursi satu orang.
  - Tombol gerak, klik lantai, atau E membuat berdiri. Server menolak gerak selama masih duduk.
- **Gerakan badan (tersinkron):** 👍 jempol (1), 👏 tepuk tangan (2), 🫡 hormat (3), 🎉 selebrasi (X: lompat tangan ke atas + confetti), 🤸 salto belakang (F: berputar sekali, mendarat di tempat). Semuanya ada di menu Emote (**Q**) bersama Lambai (G), Joget (Z), dan emoji. Selama animasi berjalan, gerakan baru ditolak di klien dan di server (anti-spam).
- **Avatar dari foto:** panel Avatar → Foto wajah → Unggah.
  - Pemotong persegi bisa digeser dan di-zoom, dengan panduan lingkaran. Hasilnya dikompres di browser jadi JPEG 256×256 lalu dipakai sebagai tekstur wajah. Mata/mulut bawaan disembunyikan selama foto dipakai.
  - Terlihat semua orang dan tersimpan per akun.
  - Server: maks 2 MB, hanya JPG/PNG (dicek dari magic bytes, bukan nama file), disimpan di `data/photos/`, dan hanya disajikan ke pengguna yang login.
  - Tombol "Hapus foto" mengembalikan wajah biasa.

### Cara menjalankan

Sama dengan Tahap 1. Ada perbaikan kecil: jalankan dari **folder akar** dengan `cargo run --release --manifest-path backend/Cargo.toml` (lihat temuan di bawah). Mic/kamera/share hanya bisa dinyalakan di `http://localhost:8788` atau HTTPS (Tahap 4). Dari laptop lain lewat HTTP, orang tetap bisa mendengar dan menonton.

### Hasil tes

Semua uji yang memakai server dijalankan terhadap server dengan `GR_DATA_DIR` di folder sementara. `data/` proyek tidak disentuh.

| Perintah | Hasil |
|---|---|
| `cd backend && cargo test` | **95 lolos, 0 gagal** (87 unit + 8 integrasi HTTP) |
| `cargo clippy --all-targets` / `cargo fmt --check` | 0 peringatan / rapi |
| `cd frontend && npm run build` | lolos (bundle JS 667 kB, gzip ±175 kB) |
| `node scripts/smoke.mjs … --tour` (Tahap 1, regresi) | **28/28 lolos** |
| `node scripts/smoke-t2.mjs …` (3 bot) | **41/41 lolos** |
| `node frontend/scripts/media-check.mjs` | **14/14 lolos** |
| `node frontend/scripts/ui-check.mjs …` | **44/44 lolos** |
| `node frontend/scripts/game-check.mjs …` (2× berturut-turut) | **64/64 lolos, 0 error runtime** |
| `node frontend/scripts/scene-check.mjs …` | kantor, 6 gaya rambut, pose duduk/sepeda/mobil, 5 gerakan + confetti, foto wajah, 6 kendaraan (136 mesh): tanpa error |

**Cakupan `cargo test` (baru di Tahap 2)**

| Area | Tes |
|---|---|
| Kunci ruangan (7 tes) | Kunci hanya dari dalam ruangan berpintu<br>Pintu terkunci menghalangi orang luar; ketukan sampai ke semua penghuni<br>Penghuni selalu bisa keluar<br>Ketuk ruangan terbuka → "masuk saja", harus dekat<br>Buka paksa admin tercatat dan penghuni diberi tahu<br>Ruangan kosong terbuka sendiri, juga saat putus koneksi<br>`welcome` membawa kunci aktif |
| Media (8 tes) | Sinyal hanya antar peer terhubung, juga di area terbuka mengikuti jarak<br>Status mic/kamera terlihat semua<br>Satu presenter per ruangan tanpa mengganggu ruangan lain<br>Satu presenter di antara peer area terbuka<br>Share & REC berhenti saat presenter pindah space, tapi tidak saat berjalan di area terbuka yang sama<br>Id stream tidak valid ditolak |
| Kendaraan/duduk/gerakan (11 tes) | Naik harus dekat, satu pengemudi<br>Turun memarkir di tempat; putus koneksi saat menyetir → kendaraan terparkir<br>Lebih cepat dari lari tapi tetap dibatasi<br>Kendaraan kena dinding, pintu, dan meja<br>Satu orang per kursi; gerak butuh berdiri; tidak bisa duduk menembus dinding<br>Grid meja dikecilkan → yang duduk di kursi meja yang hilang dibangunkan<br>Gerakan tersiar dan tidak bisa di-spam; tidak ada gerakan/joget saat menyetir |
| Layout | Kursi dibangkitkan dengan arah hadap yang benar<br>Kendaraan terparkir di area bebas |
| DB | **Upgrade dari DB Tahap 1:** backup dibuat sebelum migrasi kolom `photo`, akun lama utuh |
| HTTP | Unggah/sajikan/ganti/hapus foto: batas ukuran, tipe dari magic bytes, 401 tanpa sesi, nama file aman<br>`/api/ice` butuh sesi<br>Log audit hanya untuk admin |

**Cek terminal tanpa browser (baru)**

- **`smoke-t2.mjs`:** tiga bot lewat server sungguhan.
  - Offer A ke B diteruskan dengan pengirim dicap server; offer A ke C di space lain dibuang.
  - Status mic/kamera tersiar. Presenter kedua ditolak. REC terlihat. Keluar ruangan menghentikan share + REC.
  - Ruangan dikunci: C tertahan di pintu dan lompatan menembus pintu ditolak server. Ketukan sampai ke A dan B. A membuka, C masuk.
  - Sepeda dinaiki, melaju tanpa koreksi, tertahan di batas meja (ditolak server juga), dan diparkir.
  - Duduk di sofa; gerak saat duduk ditolak; berdiri.
  - Lima gerakan tersinkron dan salto tidak bisa di-spam.
  - Foto diunggah, dimuat B, 401 tanpa sesi, SVG ditolak, lalu dihapus.
- **`media-check.mjs`:** logika `MediaMesh` dengan `RTCPeerConnection` tiruan.
  - Negosiasi konvergen saat kedua sisi menawar bersamaan.
  - Mic, kamera, dan layar sampai ke peer, dan kamera tidak tertukar dengan layar.
  - Mic mati/nyala tanpa negosiasi ulang. Koneksi ditutup saat keluar space.
  - Offer yang datang sebelum pesan `space` tetap tersambung.
- **`ui-check.mjs`:** modul UI di DOM tiruan.
  - Semua kartu aksi memicu aksi yang benar, dan toast ketukan punya "Buka kunci".
  - Tombol toolbar dan menu gerakan bekerja.
  - Strip peserta, panggung layar + tab, badge REC dan timer, tombol aktifkan suara.
  - Perekam menggambar dan mencampur audio (menyesuaikan saat peserta berganti) → Blob WebM.
  - Panel admin "Buka paksa", serta pemotong foto (tolak tipe/ukuran, hasil JPEG).
- **`game-check.mjs` (paling dekat dengan uji browser):** kelas `Game` asli (seluruh `game.js` + HUD, toolbar, panel, minimap, scene, MediaMesh, perekam) berjalan di Node dengan DOM tiruan dan renderer WebGL tiruan. Klien tersambung ke server sungguhan bersama satu bot, dan dikendalikan lewat **event keyboard tiruan dan klik tombol**, jalur yang sama dengan pengguna. Skenarionya:
  - Berjalan ke ruang meeting tanpa koreksi server.
  - M → mic, offer WebRTC sampai ke bot.
  - Panggung layar bot muncul; ikut berbagi ditolak. REC bot tampil.
  - Record → keluar ruangan → rekaman berhenti dan file diunduh.
  - L mengunci; bot tertahan dan mengetuk; klik "Buka kunci" di toast.
  - E duduk menghadap sofa, W berdiri, F saat duduk → berdiri lalu salto.
  - Gerakan 1/2/3/X/Z, menu Q/Escape.
  - E naik sepeda, ≥ 7,8 m/s tanpa koreksi, E turun dan sepeda terparkir.
  - Panel Avatar: unggah → crop → wajah foto (bot ikut menerima) → hapus → Simpan.
  - Keluar.

  Loop render tetap berjalan dan tidak ada satu pun error runtime.

### Temuan & perbaikan selama verifikasi

1. **Bug kamera tertukar layar (diperbaiki, ada tesnya).** Setelah seseorang berhenti berbagi layar, stream layar lamanya masih ada di koneksi dan bisa dikira stream kamera, sehingga tile kamera orang itu bisa menampilkan frame layar yang beku. Sekarang id stream yang pernah diumumkan sebagai layar diingat per peer.
2. **Tombol di badge REC/tab layar** dibangun ulang hanya bila isinya berubah, supaya tidak "hilang" saat diklik ketika timer berdetak.
3. **Cara menjalankan di README Tahap 1 salah.** Tertulis "dari folder akar", tapi perintahnya `cd backend` lalu `cargo run`, padahal `GR_DATA_DIR`/`GR_STATIC_DIR` relatif ke folder kerja. Dari `backend/`, database dibuat di `backend/data/` dan frontend tidak ditemukan. README sudah diperbaiki (`cargo run --release --manifest-path backend/Cargo.toml` dari folder akar). Server kini mencetak folder data yang dipakai dan memberi peringatan bila dijalankan dari `backend/`.
4. **Ada database di `backend/data/gather.sqlite`** (terakhir diubah 17 Des 12:38), kemungkinan dari server uji Tahap 1 yang dijalankan dari folder `backend/`, jadi mungkin berisi akun uji Mada/Moona. **Tidak saya buka, ubah, pindah, atau hapus.** Saya hanya menambahkan `/backend/data/` ke `.gitignore` supaya tidak ter-commit. Ada dua pilihan, keputusannya di Mada:
   - Memakai lagi data itu: jalankan dari folder akar dengan `GR_DATA_DIR=backend/data`. Server Tahap 2 akan mem-backup file itu dulu ke `backend/data/backups/` sebelum menambah kolom `photo`.
   - Mulai baru di `data/`.

### Keputusan yang saya ambil sendiri

1. **Mesh, bukan SFU:** paling sederhana untuk grup kecil tanpa server media tambahan. Batas wajarnya ±6 orang per space dengan kamera menyala.
2. **Rekaman diunduh lokal di komputer perekam**, tidak disimpan di server: lebih privat, dan tidak ada data yang menumpuk di laptop kantor. Siapa pun boleh merekam, tapi REC selalu terlihat oleh space itu dan tercatat di audit.
3. **Share dan record berhenti otomatis saat pindah space**, supaya tidak ada yang "terbawa" ke space lain.
4. **Ruangan terkunci yang kosong terbuka sendiri**, supaya tidak ada ruangan yang terkunci selamanya.
5. **Shortcut berubah:**
   - Menu Emote pindah dari E ke **Q**, karena E dipakai untuk duduk/naik sesuai brief.
   - M/V untuk mic/kamera.
   - 1/2/3/X/F untuk gerakan.
6. **"Tombol apa pun untuk berdiri":**
   - Tombol gerak, klik lantai/minimap, E, F (salto), X (selebrasi), dan Z (joget) membuat avatar berdiri. Untuk F/X/Z, gerakannya langsung dijalankan setelah berdiri.
   - **Jempol, tepuk tangan, hormat, lambai, dan emoji boleh sambil duduk**, supaya penonton di bangku Area Presentasi bisa tepuk tangan tanpa berdiri.
   - Shortcut UI (mic, kamera, chat, kunci) tidak membuat berdiri.
7. **Kendaraan tidak padat bagi pejalan kaki** (bisa dilewati), supaya kendaraan yang diparkir sembarangan tidak pernah menutup pintu atau lorong.
8. **Posisi kendaraan disimpan di memori server.** Setelah restart, kendaraan kembali ke parkiran awal.
9. **Kendaraan tidak bisa masuk ruangan berpintu mana pun**, juga yang tidak terkunci (brief: "ruangan berpintu sempit"). Lounge dan Area Presentasi (tanpa pintu) bisa dimasuki. Meja sendiri bisa dimasuki, meja orang lain tidak.
10. **Turun dari kendaraan** menaruh avatar di sisi kendaraan yang bebas. **Berdiri dari kursi** menaruh avatar di titik bebas terdekat di depan/samping kursi.
11. **Duduk hanya di kursi dalam space yang sama** (tidak bisa duduk menembus dinding/kaca), jarak ≤ 1,3 m.
12. **Foto lama tidak dihapus program:** saat diganti/dihapus, filenya dipindah ke `data/photos/removed/` dan tidak disajikan lagi, sesuai larangan hapus data. Operator boleh mengosongkan folder itu sendiri.
13. **Foto masuk diterima sampai 15 MB di browser** (foto HP biasanya besar), lalu dikompres jadi ±20–40 kB. Batas 2 MB dan cek tipe ditegakkan di server.
14. **Status mic/kamera terlihat semua orang** (bukan hanya satu space), seperti status ketersediaan. Suara/videonya sendiri tetap tercakup space.
15. **Admin bisa buka paksa** dari panel Admin atau dari depan pintu. Log audit terbaru (40 entri) tampil di panel Admin.

### Yang belum terverifikasi / batasan jujur

- **Suara, video, dan layar sungguhan antar dua browser belum saya dengar/lihat.** Yang terbukti: aturan siapa-terhubung-ke-siapa dan relay sinyal di server (tes + bot); logika negosiasi dan pemetaan stream dengan `RTCPeerConnection` tiruan; seluruh alur UI klien di Node. Interop WebRTC sungguhan (codec, ICE, echo cancellation, autoplay) hanya bisa dibuktikan lewat checklist di bawah.
- **Rekaman:** isi video/suara file WebM yang sesungguhnya belum diputar. Di Node yang teruji hanya alurnya (kanvas digambar, audio dicampur, file dibuat). Suara orang lain di rekaman bergantung pada Chrome mengalirkan audio WebRTC ke WebAudio (biasanya aman karena audionya juga diputar elemen `<audio>`), jadi mohon dicek.
- **Tampilan 3D:** pose duduk/kayuh/menyetir, salto, confetti, wajah foto di kepala, panel kunci di pintu, dan model kendaraan dibangun dan dianimasikan tanpa error, tapi bentuk dan proporsinya belum saya lihat. Kemungkinan perlu penyetelan visual kecil.
- **HTTP dari laptop lain:** mic/kamera/share tidak bisa dinyalakan (aturan browser), dan klien memberi pesan yang jelas. Uji dengan dua orang di laptop berbeda menunggu HTTPS di Tahap 4. Di Tahap 2, uji dua browser di **satu laptop** (`localhost`).
- Performa mesh dengan banyak kamera sekaligus dan beban perekam belum diukur.

### Checklist manual untuk Mada (dua browser / dua orang)

Siapkan dari folder akar: `cargo run --release --manifest-path backend/Cargo.toml`. Buka **`http://localhost:8788`** di **Chrome biasa** (akun A) dan **jendela Incognito** (akun B) di laptop yang sama. Pakai headset bila bisa, supaya tidak berdengung.

**Suara & video**
- [ ] A dan B masuk Ruang Meeting Besar. A tekan **M** → izinkan mic. B mendengar A (bila muncul "Klik untuk mengaktifkan suara" di atas, klik dulu). Ikon 🎙️ muncul di nameplate A, daftar Orang, dan strip atas di layar B.
- [ ] A tekan M lagi → B tidak mendengar, ikon 🔇 terlihat di layar B. Nyalakan lagi → suara kembali tanpa reload.
- [ ] A tekan **V** → B melihat video A di strip atas. Video sendiri tampil ter-mirror di layar A. Matikan → tile kembali jadi nama saja.
- [ ] B keluar pintu (masih dekat) → suara/video A **hilang** di B. Masuk lagi → kembali dalam beberapa detik.
- [ ] Area terbuka: berdekatan → terdengar. Menjauh (> 4,5 m) → putus.
- [ ] Meja: A di mejanya, B di luar garis meja → tidak terdengar. B masuk garis → terdengar.

**Share screen**
- [ ] A di ruang meeting, klik **Share** → pilih layar/jendela. B (di ruangan) melihat panggung besar "A berbagi layar". Perkecil/Perbesar bekerja.
- [ ] Saat A berbagi, B klik Share → ditolak "satu presenter per space".
- [ ] Orang di luar ruangan tidak melihat layar A.
- [ ] A klik "⏹ Berhenti berbagi" (atau tombol "Stop sharing" bawaan Chrome) → panggung hilang di B. Kamera A (bila menyala) tetap tampil sebagai kamera, bukan layar beku.
- [ ] A berbagi lalu berjalan keluar ruangan → share berhenti otomatis + notifikasi.

**Record**
- [ ] A (atau B) klik **Record** di ruangan saat ada share/kamera dan orang bicara. Semua orang di ruangan melihat badge merah REC + nama perekam, dan nameplate perekam menunjukkan 🔴REC. Orang di luar ruangan tidak melihat badge REC.
- [ ] Setelah ±20 detik klik "Berhenti & simpan" → file `rekaman-ruang-meeting-besar-….webm` terunduh. Putar di Chrome/VLC: ada gambar layar atau kamera peserta, **suara kedua orang**, dan tanda REC + judul di atas.
- [ ] Mulai rekam lalu keluar ruangan → rekaman berhenti otomatis dan file tetap terunduh.

**Kunci ruangan + ketuk**
- [ ] A di dalam Ruang Meeting Kecil tekan **L** → panel merah 🔒 di atas pintu dan pintu merah di minimap, terlihat juga di layar B.
- [ ] B di luar tidak bisa masuk (berhenti di pintu). Kartu kiri atas menawarkan "Ketuk pintu (K)". B tekan K → A mendengar ketukan + notifikasi "Buka kunci". A klik → B bisa masuk.
- [ ] A keluar dari ruangan yang terkunci (bisa). Ruangan kosong → kunci hilang sendiri.
- [ ] Admin (akun pertama) di luar ruangan terkunci: kartu "Admin: buka paksa" atau menu Admin → Ruangan terkunci → Buka paksa. Penghuni diberi tahu, dan log audit di panel Admin mencatatnya.
- [ ] Lounge/Area Presentasi: tombol Kunci nonaktif.

**Kendaraan**
- [ ] Dekat sepeda di sebelah Lounge: kartu "E Naik sepeda" → E → avatar mengayuh dan roda berputar, lebih cepat dari lari, terlihat di layar B.
- [ ] Bersepeda menabrak meja/dinding/kaca → meluncur, tidak tembus. Tidak bisa masuk ruangan berpintu atau meja orang lain.
- [ ] E → turun di samping. Sepeda tetap di tempat itu (juga di layar B dan minimap). B tidak bisa memakai sepeda yang sedang dipakai A ("Sedang dipakai A").
- [ ] Mobil kecil: avatar duduk di dalam, lebih cepat dari sepeda.

**Duduk**
- [ ] Dekat kursi meja / kursi meeting / sofa Lounge / bangku Area Presentasi / beanbag / kursi bar: E → duduk menghadap arah kursi, tinggi pas. B melihat A duduk.
- [ ] W atau klik lantai → berdiri lalu jalan. B tidak bisa duduk di kursi yang sedang A duduki.
- [ ] Duduk di bangku presentasi lalu tekan 2 (tepuk tangan) → bertepuk sambil duduk.

**Gerakan**
- [ ] F = salto belakang sekali, mendarat di tempat, terlihat B. Menekan F berulang saat animasi berjalan tidak memulai salto baru.
- [ ] X = selebrasi (lompat tangan ke atas + confetti). 1 = jempol, 2 = tepuk tangan, 3 = hormat. Menu **Q** berisi semua gerakan + Lambai + Joget + emoji. Semua terlihat di layar B.

**Foto wajah**
- [ ] Toolbar Avatar → Foto wajah → Unggah foto (JPG/PNG dari HP). Geser + zoom sampai wajah pas di lingkaran → "Pakai foto ini". Wajah avatar di pratinjau, di layar sendiri, dan di layar B berganti jadi foto.
- [ ] Refresh / login ulang → foto tetap. File GIF atau file selain gambar ditolak.
- [ ] "Hapus foto" → kembali ke wajah biasa di semua layar.

**Regresi Tahap 1 (singkat)**
- [ ] WASD/klik-jalan/joystick, chat tercakup, claim meja + tutup/ketuk meja, admin grid masih berfungsi. Emote emoji kini di **Q** (bukan E).

### Commit

Commit lokal kedua: "Tahap 2: suara, video, share, record, kunci ruangan, kendaraan & ekspresi". Tidak ada push.

### Berikutnya

Tahap 3 dikerjakan setelah Mada bilang lanjut (lihat di bawah).


---

## Tahap 3 — Game, boxing, loncat & toa (17 Desember 2026)

Mada memutuskan Tahap 3 dan 4 dikerjakan dalam satu sesi (lihat bagian terakhir brief). Sebagian Tahap 3 sempat dikerjakan agen lain lalu dihentikan sebelum commit. Pekerjaannya saya periksa, pertahankan, dan selesaikan. Ini bukan mulai dari nol.

### Yang selesai

- **Game party: Duel Refleks** (2–8 orang, 5 ronde).
  - Server menunggu jeda acak 1,5–4 detik yang dirahasiakan, lalu memberi aba-aba "SEKARANG!".
  - Yang pertama menekan menang ronde itu, dan waktu reaksinya diukur server.
  - Menekan sebelum aba-aba (curi start) membuat pemain gugur di ronde itu. Bila tidak ada yang menekan dalam 3 detik, ronde berakhir tanpa pemenang.
  - Skor seri berarti tidak ada pemenang tunggal. Host bisa mengulang permainan.
- **Game papan: Ular Tangga** (2–4 orang).
  - Giliran mengikuti urutan bergabung, dan dadu dilempar server.
  - Lewat 100 memantul mundur. Ada 8 tangga dan 8 ular.
  - Pemain yang diam 30 detik dilempar otomatis supaya game tidak macet.
  - Papan 10×10 tampil dengan token pemain.
- **Lobby di Sudut Game** (zona bertanda `games` di `shared/world.json`).
  - Alurnya: masuk zona → tombol 🎮 Game → buat atau gabung sesi → host mulai → main → keluar.
  - Hanya penghuni Sudut Game yang menerima daftar sesi.
  - Keluar dari zona berarti keluar dari sesi: host pindah ke pemain lain, dan pemain terakhir yang tersisa di Ular Tangga menang.
  - Maksimal 6 sesi per zona, dan satu sesi per orang.
- **Arena Boxing** (ring baru di x 38–47, z 37,5–44, masuk lewat celah tali di sisi utara).
  - Hanya di dalam ring pemain bisa saling pukul. Masuk ring menampilkan indikator "mode boxing aktif" dan sarung tinju muncul di avatar.
  - Kontrol: **J / klik kiri** = pukul, **tahan K / tahan klik kanan** = tangkis. Di luar ring, K tetap untuk mengetuk.
  - Server memvalidasi: jarak ≤ 1,5 m, lawan di depan (≤ 70°), dan jeda antar pukulan 400 ms.
  - Pukulan kena: −12 HP, lawan terdorong 0,45 m (tetap di dalam ring), dan muncul bintang. Bila ditangkis: −3 HP tanpa dorongan.
  - HP habis = KO, terbaring 3 detik lalu bangun dengan HP penuh. Yang meng-KO mendapat +1 skor.
  - Bar HP dan skor tampil di atas kepala petinju. Penonton di luar tali tidak bisa kena.
  - Keluar ring = HP pulih. Skor direset saat ring kosong.
- **Loncat (Spasi) dan double jump** (Spasi lagi di udara).
  - Loncat terlihat semua orang dan tidak terpicu saat mengetik.
  - Saat double jump, meja-meja bisa dilewati, termasuk meja orang lain. Daftar furnitur yang bisa dilompati ada di `movement.jumpOver`.
  - Dinding, kaca, pintu terkunci, dan tali ring tetap padat.
  - Mendarat di atas meja atau di dalam personal space meja tertutup milik orang lain ditolak: server mendorong pemain ke titik bebas terdekat, tanpa menembus dinding, dan mengirim koreksi posisi.
  - Server mencatat waktu loncat. Double jump hanya sah sekali dan sesaat setelah loncat pertama, jadi klien yang dimodifikasi tidak bisa "terbang".
- **Toa pengumuman** (tombol 📢 Toa / T).
  - Isi pengumuman tampil sebagai banner di layar **semua orang**, berisi nama pengumum, isi, dan hitung mundur.
  - Bila mic pengumum menyala, suaranya terdengar semua orang selama toa aktif. Ini satu-satunya pengecualian model space.
  - Maksimal 30 detik, satu toa aktif pada satu waktu, jeda 60 detik per orang.
  - Pengumum bisa berhenti kapan saja, dan admin bisa mematikan toa orang lain.
  - Semua pengumuman dan pematian oleh admin tercatat di log audit.
- **Detak server (setiap 50 ms):** menangani pendaratan, pulih dari KO, toa yang habis waktunya, dan pengatur waktu game.

### Cara menjalankan

Sama seperti Tahap 2: `cargo run --release --manifest-path backend/Cargo.toml` dari folder akar repo setelah `npm run build` di `frontend/`. Cara deploy lengkap ada di Tahap 4.

### Hasil tes

Semua tes server memakai `GR_DATA_DIR` sementara di folder scratch, bukan `data/`.

| Perintah | Hasil |
|---|---|
| `cargo test` | 111 unit + 8 integrasi lolos. Tes baru: loncat (5), boxing (6), toa (4), game (8), layout arena/meja bisa dilompati (1) |
| `cargo clippy --all-targets` / `cargo fmt --check` | bersih |
| `npm run build` | lolos |
| `node scripts/smoke.mjs <url> <kode> --tour` | lolos (regresi Tahap 1) |
| `node scripts/smoke-t2.mjs <url> <kode>` | lolos (regresi Tahap 2) |
| `node scripts/smoke-t3.mjs <url> <kode>` | 47/47: loncat, double jump lewat meja, pendaratan di meja didorong, kaca tetap padat, boxing (kena/tangkis/KO/skor/keluar), toa (banner, sinyal antar space, satu toa, cooldown), Duel Refleks, Ular Tangga |
| `node frontend/scripts/t3-check.mjs <url> <kode>` | 61/61. Klien asli (`game.js`) di Node dengan DOM tiruan, dikendalikan lewat tombol Spasi/J/K/T/M dan klik panel game |
| `scene-check`, `media-check`, `ui-check` | lolos |

### Temuan & perbaikan selama verifikasi

- **Suara toa tidak pernah tersambung.** Pendengar menunggu offer dan pengumum juga menunggu offer. Sekarang pengumum yang selalu membuat offer ke tiap pendengar yang belum terhubung dengannya lewat space, dan pendengar hanya menjawab (tidak ada tabrakan negosiasi). Koneksi disinkronkan ulang saat ada yang masuk, keluar, atau pindah space.
- **Tangkis tidak pernah lepas.** Tombol K hanya dibaca saat ditekan. Sekarang `Controls` juga memberi tahu saat tombol dilepas, dan tangkisan ikut lepas saat jendela kehilangan fokus.
- **Shortcut mati setelah form toa ditutup.** Fokus tertinggal di kotak teks, jadi T dan Spasi tidak berfungsi. Fokus sekarang dilepas saat form ditutup.
- **Skrip uji `t3-check.mjs` rusak encoding-nya** (tulisan dobel-UTF-8 dari agen sebelumnya). Sudah dipulihkan. Skrip debug sementara `dbg-box.mjs` dihapus.
- **Tali ring dirender sebagai dinding merah pejal.** Diganti dengan tiang dan tiga tali supaya penonton bisa melihat ke dalam.

### Keputusan yang saya ambil sendiri

1. **Game party = Duel Refleks.** Ini yang paling kokoh dibangun: state kecil, adil di LAN, tidak perlu kanvas gambar. **Game papan = Ular Tangga:** aturannya dikenal semua orang dan semua keputusannya ada di server.
2. **Tekan di Duel Refleks / lempar dadu Ular Tangga:** tombol di panel game, atau **Enter** selama permainan berjalan (Enter baru membuka chat lagi setelah permainan selesai). Bukan Spasi, karena Spasi dipakai untuk loncat.
3. **Ular Tangga:** lewat 100 memantul mundur, tidak ada giliran tambahan saat dadu 6, dan giliran yang didiamkan 30 detik dilempar otomatis.
4. **Ring** diletakkan di dekat Sudut Game. Ring tidak bisa dikunci (arena terbuka) dan tidak bisa dimasuki kendaraan. Skor KO berlaku per sesi ring (direset saat ring kosong), tanpa leaderboard permanen.
5. **Klik kiri di dalam ring = pukul**, jadi klik-untuk-jalan tidak dipakai di dalam ring. WASD dan joystick tetap jalan.
6. **Double jump melewati semua jenis meja** (meja kerja, meja meeting, meja kopi, meja bundar, meja game), tidak hanya meja kerja. Sofa, counter, rak buku, dan panggung tetap padat. Daftarnya bisa diubah di `shared/world.json`.
7. **Toa hanya membawa suara pengumum** (bukan kamera), satu arah. Orang yang sudah terhubung dengan pengumum lewat space tidak dibuatkan koneksi kedua (supaya tidak ada gema).

### Yang belum terverifikasi / batasan jujur

- Suara toa sungguhan antar browser, tampilan ring 3D, animasi boxing dan loncat di layar sungguhan, dan rasa permainan Duel Refleks hanya diuji dengan logika dan klien tiruan di Node. Semua ini perlu dicek dengan checklist di bawah.
- Duel Refleks mengukur waktu saat pesan **tiba di server**. Di LAN perbedaannya kecil, tetapi Wi-Fi yang lambat bisa merugikan pemain tertentu.

### Checklist manual untuk Mada (dua browser / dua orang)

- [ ] Spasi = loncat. Spasi lagi di udara = loncat lebih tinggi. Teman di browser lain melihat keduanya.
- [ ] Double jump dari lorong ke arah meja orang lain: avatar melewati meja. Mendarat di atas meja → terdorong ke samping.
- [ ] Teman menutup mejanya (jangan ganggu), lalu kamu double jump ke dalam personal space-nya → terdorong keluar.
- [ ] Double jump ke kaca Ruang Meeting atau pintu yang terkunci → tetap tertahan.
- [ ] Mengetik spasi di chat tidak membuat avatar meloncat.
- [ ] Masuk ring boxing → muncul info "mode boxing aktif" dan sarung tinju. J/klik kiri memukul teman di depan: HP-nya turun, ia terdorong, dan muncul bintang. Tahan K/klik kanan → kerusakan kecil.
- [ ] Pukul sampai KO → teman terbaring sekitar 3 detik lalu bangun dengan HP penuh, dan skor 🥊 bertambah.
- [ ] Penonton yang berdiri tepat di luar tali tidak bisa kena. Keluar ring → HP penuh, sarung hilang.
- [ ] T → tulis pengumuman → banner muncul di **semua** layar, termasuk teman di ruangan lain atau di mejanya. Nyalakan mic saat toa → teman di ruangan lain mendengar suaramu. Tombol Berhenti mematikannya untuk semua orang.
- [ ] Coba toa lagi segera → ditolak ("… detik lagi"). Admin bisa mematikan toa orang lain, dan muncul entri di log audit (panel Admin).
- [ ] Masuk Sudut Game → 🎮 Game → buat Duel Refleks. Teman bergabung, host klik Mulai. Tekan "TEKAN" setelah aba-aba; curi start ditandai.
- [ ] Buat Ular Tangga untuk 2 orang: giliran bergantian, dadu, naik tangga, turun ular, ada pemenang di kotak 100.
- [ ] Keluar dari Sudut Game saat bermain → keluar dari sesi, dan orang di luar Sudut Game tidak melihat panel game.

### Commit

Commit lokal ketiga: "Tahap 3: game party + papan, arena boxing, loncat/double jump, toa pengumuman". Tidak ada push.

---

## Tahap 4 — Auth email OTP, HTTPS lokal, Docker, start.bat (17 Desember 2026)

### Yang selesai

- **Daftar dengan email + OTP.**
  - Form daftar sekarang meminta email.
  - Akun dibuat `pending` (belum bisa masuk, belum admin). Server mengirim kode 6 digit lewat Resend, dan akun aktif plus langsung masuk setelah kode benar.
  - Aturan kode: berlaku 10 menit, maks 5 kali salah (lalu hangus), kirim ulang dengan jeda 60 detik (tombol hitung mundur di UI), sekali pakai.
  - Login ke akun yang belum verifikasi langsung membawa ke langkah OTP.
  - Admin pertama ditentukan saat **aktivasi** (akun aktif pertama), bukan saat daftar.
- **Lupa password.**
  - Alurnya: tautan di layar Masuk → email → kode → password baru.
  - Jawaban server identik untuk email terdaftar maupun tidak. Email dikirim di latar supaya lama respons juga tidak membedakan.
  - Kode reset sekali pakai dan berlaku 10 menit. Setelah reset, semua sesi lama akun itu dicabut (UPDATE `revoked_at`, bukan DELETE), lalu username terisi otomatis di layar Masuk.
- **Akun lama tanpa email** tetap bisa login. Setelah masuk muncul dialog "Lengkapi email akun" (bisa "Nanti saja" per sesi browser). Ganti/lengkapi email juga bisa lewat **Avatar → 📧 Email akun**, dengan verifikasi OTP ke alamat baru.
- **Resend.**
  - `RESEND_API_KEY` dan `RESEND_FROM` diambil dari `.env`. Pengiriman memakai HTTPS ke API Resend (ureq + rustls).
  - **Mode dev** (tanpa key): email tidak dikirim, dan log server mencatat `[MODE DEV] Email ke … — …: kode OTP 123456`.
  - UI menampilkan catatan mode dev di layar daftar, verifikasi, lupa password, dan dialog email.
  - `.env.example` hanya berisi placeholder.
- **Migrasi 3 (aditif) dengan backup otomatis sebelum migrasi:**
  - kolom `users.email`, `email_verified_at`, `pending` (default 0, jadi akun lama tetap aktif);
  - index unik email (tanpa beda huruf besar/kecil);
  - tabel `email_codes`. Kode disimpan sebagai hash SHA-256 yang terikat ke akun + tujuan. Kode lama ditandai `superseded_at`/`used_at`, tidak dihapus.
- **Rate limit** di memori:
  - maks 5 kode per email per jam;
  - `GR_OTP_IP_LIMIT` (default 20) permintaan kode per IP per jam;
  - 30 percobaan kode per IP per 10 menit.
  - IP diambil dari koneksi. `X-Forwarded-For` hanya dipercaya bila `GR_TRUST_PROXY=1`.
- **HTTPS lokal langsung di server** (rustls, tanpa reverse proxy).
  - `GR_TLS_AUTO=1` membuat **CA lokal** dan sertifikat server di `data/certs/`. Sertifikat server berlaku 2 tahun (di bawah batas 825 hari macOS) untuk localhost, 127.0.0.1, `GR_TLS_HOSTS`, IP LAN, dan nama komputer.
  - Teman cukup mempercayai `ca.crt` sekali. Bila IP berubah, sertifikat server dibuat ulang dengan CA yang sama.
  - Alternatifnya `GR_TLS_CERT`/`GR_TLS_KEY` manual.
  - Cookie otomatis `Secure` saat HTTPS.
- **Subperintah server:**
  - `gather-rust gen-cert [--force]`;
  - `gather-rust backup` (salinan konsisten `VACUUM INTO` ke `data/backups/manual-<waktu>.sqlite`, aman saat server jalan);
  - `gather-rust healthcheck` (untuk Docker).
- **Docker.**
  - `Dockerfile` multi-stage: Node build frontend → Rust build release (dengan cache dependensi) → runtime `debian:bookworm-slim` dengan user non-root.
  - `docker-compose.yml`: volume `gather-data` untuk data, `env_file: .env`, `restart: unless-stopped`, healthcheck, HTTPS otomatis.
  - Ada juga `.dockerignore` (tidak menyalin `.env`, data, sertifikat).
- **start.bat** (tanpa Docker): membuat `.env` dari contoh bila belum ada, cek cargo/npm, build frontend sekali, lalu `cargo run --release`.
  - Tambahan `scripts\gen-cert.bat` dan `scripts\buka-firewall.bat` (netsh, Run as administrator).
  - Skrip itu **tidak saya jalankan**, karena mengubah konfigurasi firewall sistem.
- **README deploy lengkap:** prasyarat Docker, build/jalan/stop/update/log, backup, ganti kode undangan, cara mengisi `RESEND_API_KEY`, langkah mempercayai `ca.crt` di Windows/macOS/Firefox/HP, firewall, alamat yang dibagikan, dan troubleshooting (mic tidak nyala = hampir pasti bukan HTTPS).

### Hasil tes

Semua server uji memakai `GR_DATA_DIR` sementara di folder scratch. `data/gather.sqlite` milik Mada **tidak disentuh**.

| Perintah | Hasil |
|---|---|
| `cargo test` | **120 unit + 13 integrasi lolos**. Tes baru: migrasi 3 dari DB Tahap 2 (akun lama tetap aktif tanpa email + backup), aktivasi pending & admin pertama, email unik, kode digantikan/sekali pakai tanpa DELETE, cabut semua sesi, backup online, OTP/hash/rate limit, validasi email, mode dev mailer, sertifikat (tanggal, dibuat/dipakai ulang, CA tetap saat host berubah, rantai + kunci cocok untuk rustls). Integrasi: daftar wajib email + OTP sebelum login, kode salah/hangus setelah 5x, jeda kirim ulang, email ganda ditolak, lupa password tidak membocorkan + reset mencabut sesi + sekali pakai, akun lama melengkapi email, batas per email |
| `cargo clippy --all-targets` / `cargo fmt --check` | bersih |
| `npm run build` | lolos |
| `smoke.mjs --tour`, `smoke-t2.mjs`, `smoke-t3.mjs` | lolos (29 / 41 / 47), akun uji kini lewat alur OTP |
| `scene-check`, `media-check`, `ui-check`, `game-check`, `t3-check` | lolos (ui 44, game 64, t3 61) |
| `node frontend/scripts/auth-check.mjs` (baru) | **25/25.** `main.js` + `emailUi.js` asli di DOM tiruan ke server sungguhan: daftar → OTP salah → benar → masuk; login akun pending → langkah OTP; lupa password → reset → password lama ditolak → password baru masuk; dialog ganti email |
| HTTPS (server uji `GR_TLS_AUTO=1`, port 8792) | `curl --cacert ca.crt` → `/api/health` 200, index 200. Node/OpenSSL dengan CA lokal: TLS 1.3 OK untuk `localhost` dan nama di SAN. Nama di luar SAN ditolak (`ERR_TLS_CERT_ALTNAME_INVALID`), dan tanpa CA ditolak (`SELF_SIGNED_CERT_IN_CHAIN`). Cookie sesi `Secure; HttpOnly; SameSite=Lax`. `smoke.mjs` lewat **https + wss** lolos. `healthcheck` exit 0 (port mati → 1). `backup` membuat file |
| Log mode dev | baris `[MODE DEV] Email ke … kode OTP …` dan peringatan `RESEND_API_KEY kosong` muncul |
| `start.bat` (lewat `cmd.exe`, dengan `GR_DATA_DIR`/`GR_PORT=8793` sementara supaya `data/` Mada tidak tersentuh) | build release 2m48s → server jalan → migrasi 1–3 di DB baru → `/api/health` 200, `/api/config` `email_dev_mode: true`. Proses lalu saya hentikan |

### Temuan & perbaikan selama verifikasi

- **Jeda kirim ulang bisa dilewati** dengan permintaan "lupa password" yang dikirim bersamaan: kode disimpan di tugas latar, jadi beberapa permintaan lolos sebelum kode pertama tercatat (tes batas per email menangkapnya: 4 email, bukan 1). Sekarang kode disimpan **sinkron** sebelum respons, dan hanya pengiriman email yang di latar.
- **Server uji milik agen sebelumnya** masih berjalan di port 8788 (PID 13236, dimulai 16:44 dari `target/debug`) dan mengunci exe saat build. Proses itu saya hentikan, sesuai instruksi Mada untuk mematikan server uji 8788 sebelum build. Server Mada yang asli sudah dihentikan sebelumnya atas permintaan Mada.
- **`curl` Windows (Schannel)** menolak CA lokal karena "revocation status unknown": CA lokal memang tidak punya daftar pencabutan. Verifikasi memakai `--ssl-no-revoke` (rantai + nama tetap diperiksa) dan Node/OpenSSL. Browser tidak memeriksa pencabutan untuk CA yang dipercayai secara lokal, tetapi ini termasuk checklist manual.

### Keputusan yang saya ambil sendiri

1. **OTP (bukan tautan) untuk reset password.** Kode 6 digit tidak butuh alamat publik server di email: IP LAN kantor bisa berubah, dan tautan `https://192.168…` di email membingungkan. Alurnya sama dengan OTP daftar.
2. **TLS langsung di server** dengan CA lokal buatan program, bukan Caddy. Satu container, satu port, dan berjalan sama persis dengan/tanpa Docker. Kunci CA disimpan di `data/certs/ca.key` (rahasia, di volume) supaya sertifikat bisa dibuat ulang tanpa teman mempercayai ulang.
3. **Penyedia kripto `ring`** (bukan aws-lc), supaya build di Windows/Docker tidak butuh CMake/NASM. Fungsi `ring::default_provider` ditandai deprecated oleh rustls karena belum mendukung algoritme pasca-kuantum, dan saya tandai `allow(deprecated)` dengan komentar. Ini aman untuk HTTPS LAN.
4. **Username milik akun pending** boleh dipakai ulang (UPDATE baris pending, bukan hapus) bila emailnya sama atau kodenya sudah kedaluwarsa. Dengan begitu pendaftaran yang ditinggal tidak mengunci username selamanya.
5. **Data Docker di named volume** `gather-data` (bukan bind mount `./data`), supaya izin file user non-root di Linux tidak bermasalah. Backup lewat `gather-rust backup` + `docker compose cp`.
6. **`GR_DEV_EXPOSE_OTP=1`** (hanya berlaku di mode dev) menyertakan kode di respons API, khusus untuk skrip uji. Server mencetak peringatan keras saat opsi ini aktif, dan opsi ini tidak ada di `.env.example`.
7. **Healthcheck dengan HTTPS** hanya memeriksa port hidup (tidak memverifikasi sertifikat dari dalam container). Tanpa TLS, healthcheck memanggil `/api/health`.
8. **Tidak ada redirect HTTP→HTTPS** di port terpisah. Satu port 8788 saja, dan yang dibagikan adalah alamat `https://`.

### Yang belum terverifikasi / batasan jujur

- **Docker tidak terpasang di laptop ini** (`docker` tidak ditemukan), jadi `docker compose build/up` **belum pernah dijalankan**. `docker-compose.yml` lolos parse YAML. Langkah dalam Dockerfile meniru build yang sudah lolos di sini (`npm ci && npm run build`, `cargo build --release --locked`), dan perintah runtime (`gather-rust`, `healthcheck`, HTTPS otomatis, `backup`) sudah diuji sebagai exe Windows. Hal yang perlu dicek pertama kali di laptop kantor:
  - build image di Linux (crate `ring`/`rusqlite bundled` butuh compiler C, dan ini tersedia di image `rust:1-bookworm`);
  - healthcheck menjadi "healthy";
  - izin tulis volume untuk user non-root;
  - sertifikat memakai `GR_TLS_HOSTS`.
- **Pengiriman email sungguhan lewat Resend belum diuji** karena tidak ada API key (dan memang tidak boleh ada di repo). Format permintaan mengikuti API Resend (`POST /emails`, Bearer key, `from/to/subject/text/html`). Bila gagal, log menulis "Resend menolak / tidak terjangkau: …" dan pengguna mendapat pesan untuk kirim ulang.
- **Mempercayai `ca.crt`** di Windows/macOS/Firefox/HP dan tampilan gembok di browser sungguhan belum diuji, karena verifikasi memakai curl/Node. Ini ada di checklist.
- **`buka-firewall.bat`** tidak saya jalankan, karena mengubah konfigurasi firewall sistem. **`gen-cert.bat`** hanya memanggil subperintah `gen-cert` yang sudah diuji. `start.bat` sudah dijalankan (lihat tabel), tetapi alur "pertama kali tanpa `.env`" (membuat `.env` lalu membuka Notepad) tidak diuji, karena `.env` Mada sudah ada dan tidak boleh saya timpa.
- **Rate limit** ada di memori, jadi reset saat server restart. Cukup untuk satu kantor.

### Checklist manual untuk Mada / Moona

**Lokal tanpa Docker (laptop Mada):**

- [ ] `start.bat` → `.env` terbuka bila belum ada → isi kode undangan → `start.bat` lagi → server jalan.
- [ ] Daftar akun baru dengan email (tanpa `RESEND_API_KEY`) → layar menampilkan catatan mode dev → kode ada di jendela server → masukkan → masuk kantor.
- [ ] Masukkan kode salah → "sisa N percobaan". Klik "Kirim ulang kode" setelah hitung mundur selesai → kode baru di log.
- [ ] Keluar → "Lupa password?" → email → kode dari log + password baru → masuk dengan password baru. Password lama ditolak.
- [ ] Coba "Lupa password?" dengan email yang tidak terdaftar → pesan sama persis.
- [ ] Akun lama (dibuat sebelum Tahap 4) bisa login dan diminta melengkapi email. "Nanti saja" berfungsi. Avatar → 📧 Lengkapi email → kode → tersimpan.
- [ ] Isi `RESEND_API_KEY` + `RESEND_FROM` asli → restart → daftar akun → email benar-benar masuk (cek spam).

**HTTPS + teman di LAN:**

- [ ] `.env`: `GR_TLS_AUTO=1`, `GR_TLS_HOSTS=<IP laptop>` → start → log "Mode HTTPS aktif" → `data\certs\ca.crt` ada.
- [ ] Jalankan `scripts\buka-firewall.bat` sebagai admin (sekali).
- [ ] Di laptop Moona: percayai `ca.crt` (README) → buka `https://<IP>:8788` → gembok tanpa peringatan → mic, kamera, dan share screen bisa nyala, dan saling terdengar.
- [ ] Mac / Firefox / HP (bila ada): langkah percaya sertifikat sesuai README.

**Docker (laptop kantor):**

- [ ] Pasang Docker Desktop → salin folder repo → `copy .env.example .env` → isi kode undangan, `GR_TLS_HOSTS`, Resend.
- [ ] `docker compose up -d --build` selesai tanpa error → `docker compose ps` = healthy.
- [ ] `docker compose logs -f` menampilkan alamat https dan (tanpa key) kode OTP mode dev.
- [ ] `docker compose cp gather:/app/data/certs/ca.crt .` → bagikan → teman masuk lewat `https://<IP>:8788`.
- [ ] `docker compose exec gather gather-rust backup` membuat file backup. Matikan/hidupkan laptop → container jalan lagi sendiri, dan data masih ada.
- [ ] Ganti `GR_INVITE_CODE` → `docker compose up -d` → kode lama ditolak, kode baru diterima.

### Commit

Commit lokal keempat: "Tahap 4: auth email OTP + reset (Resend), HTTPS lokal, Docker, start.bat, README deploy". Tidak ada push.

### Berikutnya

Tahap 4 adalah tahap terakhir di brief. Saya berhenti di sini dan **tidak push** ke mana pun. Akun uji hanya dibuat di database sementara (folder scratch), tidak di `data/`.
