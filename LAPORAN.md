# LAPORAN — HuddleSpace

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

---

## Perbaikan bug testing Iofi (17 Desember 2026)

Tujuh bug dari `BRIEF-PERBAIKAN-BUG.md` saya kerjakan urut prioritas. Saya tidak menambah fitur. Aturan space, WebRTC, dan game tidak diubah. Uji regresi baru ada di `frontend/scripts/bug-check.mjs`: klien asli di Node (DOM/WebGL tiruan) tersambung ke server uji sungguhan, lewat jalur yang sama dengan pengguna (klik minimap, tombol keyboard, klik tombol toolbar). Skrip ini punya fase kedua `--after-restart` untuk claim meja setelah server di-restart.

Semua uji dijalankan terhadap server uji sementara (port 8795, `GR_DATA_DIR` di folder scratch). Akun uji `smk_*` hanya ada di database sementara itu. `data/gather.sqlite` hanya saya **baca** (mode read-only) untuk menyelidiki bug 2, tidak diubah. Server 8788 milik Mada (PID 14068, exe release) tidak saya matikan, karena build yang dipakai debug, jadi exe release tidak terkunci.

### Bug 1 — Avatar macet setelah keluar Ruang Santai (prioritas tertinggi)

**Status:** diperbaiki pada mekanisme yang bisa menyebabkannya. **Repro persis belum berhasil di Node** (lihat "yang belum terverifikasi").

**Akar masalah.** Skenario Iofi saya ulang persis di Node: masuk lewat minimap, L/L/L, mic, kamera, share, record, toa, lalu keluar pintu. Saya ulang juga dengan perangkat "tidak ada", izin yang tidak pernah dijawab, dan WebSocket yang putus-sambung di tengah. Semua kombinasi itu tetap bisa bergerak. Jadi tidak ada satu langkah yang selalu memicu macet. Yang saya temukan adalah empat jalur yang **bisa** membuat "semua input gerak mati sampai reload", dan keempatnya cocok dengan gejala serta kondisi tes (lewat Cloudflare tunnel yang sempat putus pukul 15:08 UTC, dua tab akun yang sama saling tendang):

1. **Loop render mati permanen bila satu frame melempar error.** `loop()` memanggil `requestAnimationFrame` di **akhir** badan fungsi. Satu exception di mana pun dalam frame (mis. dari state media/rekaman/toa yang setengah jadi) membuat frame berikutnya tidak pernah dijadwalkan. Akibatnya scene membeku dan semua gerak (S, panah, joystick, klik lantai, minimap) mati karena gerak dihitung di loop. Ini persis gejala "harus reload".
2. **Kunci `standRequested` bisa macet selamanya.** Klik lantai/minimap saat klien mengira masih duduk akan mengirim `stand` lalu menunggu jawaban. Server **diam** bila pemain ternyata sudah berdiri (state klien dan server berbeda, mis. setelah sambung ulang/tendang tab), dan flag itu juga tidak di-reset saat `welcome` baru. Akibatnya semua klik berikutnya ditelan tanpa pesan.
3. **Klik minimap/lantai ke titik di dalam furnitur.** Contohnya tengah Ruang Santai, yang tertutup meja kopi. A* gagal, lalu klien jatuh ke "jalan lurus", tertahan dinding, dan berhenti di luar ruangan tanpa pesan. **Ini akar masalah catatan minor "klik minimap kadang jalan kadang tidak"**: berhasil bila titiknya kebetulan lantai kosong, gagal bila kena furnitur/dinding. Saya reproduksi: klik minimap di tengah Santai berhenti di (42.6, 9.5), di luar pintu.
4. **Panggung share layar milik sendiri menutupi hampir seluruh layar** (z-index di atas HUD). Presenter tidak melihat avatarnya, minimap dan joystick tertutup, jadi terasa "tidak bisa jalan" walau sebenarnya bisa.

**Perbaikan.**
- `game.js`: `loop()` menjadwalkan frame berikutnya **lebih dulu**, lalu menjalankan `frame()` dan render masing-masing di `try/catch`. Error dicatat ke console sekali per pesan dan muncul sebagai toast paling sering tiap 15 detik. Loop tidak bisa mati lagi.
- `game.js`: `requestStand()` boleh mengirim ulang setelah 1,5 detik tanpa jawaban. `welcome` (sambungan baru) me-reset `standRequested`, `afterStand`, dan jalur klik.
- `backend/src/hub/motion.rs`: `stand` dari pemain yang sudah berdiri sekarang dijawab ke pengirim saja dengan `seat: null` + posisinya. Klien mendapat konfirmasi, dan pemain lain tidak menerima apa pun. Ada uji Rust baru `stand_when_already_standing_still_answers_sender_only`.
- `collision.js` + `game.js`: `NavGrid.findNear()`. Bila tujuan tidak terjangkau, avatar berjalan (tetap memutari penghalang) ke sel terjangkau terdekat dengan tujuan, dan penanda klik dipasang di sana. Bila memang tidak ada titik yang lebih dekat, muncul toast "Titik itu tidak bisa dicapai dari sini.", bukan diam.
- `mediaUi.js` + `style.css`: layar yang kamu bagikan sendiri tampil sebagai pratinjau kecil di pojok (tombol "Perbesar" tetap ada). Panggung share diletakkan di bawah HUD (z-index 4), sehingga minimap, joystick, dan toolbar selalu bisa diklik. Penonton tetap mendapat panggung besar seperti sebelumnya.

**Cara verifikasi.** `bug-check.mjs` bagian Bug 1 dan 1b (semua ✔):
- Klik minimap ke tengah Santai (meja kopi) tetap membawa avatar masuk ruangan.
- L/L/L, M, V, share (dicek tampil kecil), record, dan toa semuanya jalan.
- Klik lantai di luar pintu membawa avatar keluar, dan loop tetap berjalan.
- S 1,56 m, panah kiri 1,60 m, joystick 3,10 m, klik minimap 14,2 m.
- Dengan `frame()` sengaja melempar error 3×, loop tetap jalan dan W masih menggerakkan avatar.
- `cargo test` mencakup uji `stand` baru.

**Yang belum terverifikasi.** Gejala persis di browser Iofi belum bisa saya reproduksi, jadi saya **tidak bisa memastikan** mana dari empat jalur di atas yang terjadi saat itu. Error JavaScript dari browser Iofi tidak tercatat di mana pun. Perbaikan (1) kini menampilkan toast "Galat di loop render…" dan menulis ke console bila hal serupa terjadi lagi, jadi tes ulang berikutnya akan memberi petunjuk. Mohon Iofi mengulang skenario yang sama di browser.

### Bug 2 — Claim Meja B4 hilang setelah reload

**Status:** server dan klien **terbukti menyimpan dan menampilkan claim** setelah reload dan setelah restart server. **Penyebab laporan Iofi belum terkonfirmasi.**

**Penyelidikan.**
- Database produksi (dibaca read-only) masih memuat claim aktif `desk-r2-c4` (Meja B4) milik akun `mada`, dibuat 15:13:18 UTC, tanpa `released_at`.
- Log server menunjukkan reload pukul 15:18:57–59 UTC, dan server 8788 berjalan terus sejak pagi tanpa restart. Jadi claim **tidak pernah hilang di server**.
- Kode yang melepas claim hanya ada di tiga tempat: dilepas pemilik, dilepas admin, dan "pindah meja" saat claim meja lain. Tidak ada yang terpicu reload/disconnect.
- Di klien, `welcome` membawa daftar claim, dan `setWorld` maupun `welcome` memanggil `updateClaims`.

Kemungkinan yang tersisa (belum bisa dibuktikan): Iofi melihat dari tab/akun lain, atau tab yang sedang ditendang. Log mencatat dua tab `mada` saling tendang pukul 15:12:39, tepat sebelum claim. Bisa juga yang terjadi adalah gejala loop render beku dari bug 1, yang membuat scene tidak diperbarui.

**Perbaikan.** Tidak ada perubahan kode khusus bug 2, karena tidak ditemukan cacat. Perbaikan loop di bug 1 mencegah scene "beku dengan state lama".

**Cara verifikasi (end-to-end, server sungguhan).**
- `bug-check.mjs` bagian Bug 2: jalan ke Meja B4, tekan C, claim muncul, dan papan nama menampilkan pemilik. Lalu "reload" (klien baru dari nol): claim dan papan nama tetap ada.
- Server uji **dimatikan dan dinyalakan lagi** dengan data yang sama, lalu `bug-check.mjs --after-restart`: sesi tetap berlaku, claim `desk-r2-c4` masih dikirim server, dan papan nama menampilkan nama pemilik. Lolos dua kali (data uji berbeda).

**Yang belum terverifikasi.** Tampilan di browser sungguhan setelah reload. Mohon Iofi mengulang: claim, reload (satu tab saja), restart server, lalu lihat papan nama.

### Bug 3 — Mic/kamera/share tanpa umpan balik

**Akar masalah.** Error `getUserMedia`/`getDisplayMedia` hanya ditampilkan sebagai teks generik (atau tidak sama sekali). Saat browser tidak pernah menjawab izin, tombol tidak menunjukkan apa pun dan menekan lagi memicu permintaan ganda. Bila `getUserMedia` "berhasil" tanpa track, mic/kamera dianggap menyala.

**Perbaikan.**
- `game.js`: `mediaError()` memberi pesan Indonesia per kasus:
  - Perangkat tidak ditemukan: "Mikrofon/Kamera tidak ditemukan. Pastikan … terpasang …".
  - Izin ditolak browser: "Izin mikrofon ditolak browser. Klik ikon gembok … lalu coba lagi."
  - Izin share ditolak sistem operasi.
  - "Berbagi layar dibatalkan." (info biasa, bukan galat).
  - Perangkat dipakai aplikasi lain.
  - Browser tidak mendukung share.
- `requestMedia()`: selama menunggu izin, tombol diberi kelas `pending` (berkedip). Setelah 1,5 detik muncul toast petunjuk. Menekan lagi memunculkan toast "Masih menunggu izin…", bukan permintaan ganda. Setelah 20 detik tanpa jawaban, tombol kembali normal dan ada toast. Apa pun hasilnya, tombol kembali ke keadaan sebenarnya.
- `media.js`: `ensureDevice()` mengecek `enumerateDevices` sebelum meminta (tanpa mengganggu bila daftar kosong karena izin belum ada). Track kosong dianggap "tidak ditemukan".

**Cara verifikasi.** `bug-check.mjs` bagian Bug 3 (semua ✔). Untuk mic, kamera, dan share pada mode tanpa perangkat, izin ditolak, dan share dibatalkan, toast yang benar muncul dan tombol kembali normal (bukan `active`/`pending`). Mode izin menggantung: tombol `pending`, toast petunjuk, tekan lagi memunculkan toast, dan avatar tetap bisa bergerak. `media-check`, `ui-check`, `game-check` tetap lolos.

**Yang belum terverifikasi.** Nama error asli tiap browser (Chrome/Edge/Firefox) di laptop tanpa kamera/mic. Simulasi memakai nama error standar (`NotFoundError`, `NotAllowedError`). Pembedaan "ditolak sistem" vs "dibatalkan" pada share mengandalkan pesan Chrome ("by system"), jadi browser lain akan menampilkan "dibatalkan".

### Bug 4 — Toolbar overflow di 1198×489, joystick, overlay bertumpuk

**Akar masalah.** Toolbar dipusatkan dengan `left: 50%` + `translateX(-50%)`. Elemen absolut seperti itu lebarnya dibatasi sisa ruang dari titik 50%, sehingga toolbar 16 tombol × 58 px terpotong di kedua sisi dan scrollbar-nya disembunyikan. Joystick selalu tampil di desktop. Di stage pendek, panel tombol gerak + teks bantuan (kiri bawah), toolbar, minimap, dan banner toa saling menimpa.

**Perbaikan** (`style.css`, CSS saja, berdasarkan **ukuran stage** lewat container query, bukan ukuran jendela, karena panel samping memakan 340 px):
- Toolbar ada di kontainer selebar stage (flex, rata tengah). Bila tetap tidak muat, toolbar bisa digulir dengan scrollbar tipis yang terlihat.
- Stage ≤1100 px: tombol jadi ikon saja (label disembunyikan, tooltip tetap). Minimap mengecil, dan banner toa selebar stage dengan HUD atas turun di bawahnya.
- Stage ≤1420 px: panel bantuan kiri bawah naik di atas toolbar.
- Stage pendek ≤620 px: minimap 150 px, teks bantuan disembunyikan, tombol gerak lebih kecil, kartu aksi bisa digulir, dan panggung share menyesuaikan. Di ≤460 px panel tombol gerak disembunyikan.
- Joystick hanya tampil bila ada pointer sentuh (`any-pointer: coarse`).
- Banner toa di layar lebar dibatasi agar tidak menimpa badge space dan minimap.
- Kelas `.tool.pending` (bug 3) dan `.tool.cooldown` (bug 5) mendapat gaya sendiri.

**Cara verifikasi.** `npm run build` lolos, dan `ui-check`/`game-check` lolos (DOM tiruan, tanpa layout). Tata letak saya **hitung** dari CSS:
- **1198×489:** stage 858×489. Toolbar ikon-saja ±700 px, jadi muat. Minimap ±14–165 px dari atas. Panel tombol gerak berada 78–160 px dari bawah, di atas toolbar (14–59 px dari bawah).
- **1912×905:** stage 1572 px. Tidak ada aturan kecil yang aktif, jadi tampilan sama seperti sebelumnya, kecuali joystick tidak tampil di desktop.

**Yang belum terverifikasi.** **Tidak ada pengecekan visual di browser sungguhan**, karena brief melarang browser automation. Mohon dicek manual di 1198×489, 1912×905, dan HP. Container query (`container-type: size`) butuh Chrome/Edge 105+, Firefox 110+, atau Safari 16+. Di browser lebih lama, tampilan kembali ke gaya lama (toolbar tetap bisa digulir).

### Bug 5 — Tekan Toa lagi tidak menghentikan banner

**Akar masalah.** `openToa()` selalu memeriksa cooldown dulu. Saat toa-mu sendiri sedang aktif, cooldown pasti berjalan, jadi tombol hanya memunculkan toast "tunggu N detik" dan tidak menyentuh banner. Selain itu, cooldown dihitung dari saat form dikirim, bukan dari data server.

**Perbaikan** (`game.js`, `toolbar.js`):
- Tekan T atau tombol Toa saat toa-mu aktif akan memanggil `stopToa()` (pesan server yang sama dengan tombol "Berhenti"), disertai toast "Toa dihentikan. Toa bisa dipakai lagi N detik lagi."
- Selama toa-mu aktif, tombol toolbar berubah jadi ⏹️ "Stop toa". Setelahnya tombol menampilkan cooldown `Toa 47d` (abu-abu, kelas `cooldown`), diperbarui tiap 0,25 detik.
- Tekan lagi saat cooldown memunculkan toast sisa detik tanpa membuka form.
- Cooldown tetap ditegakkan server seperti sebelumnya. Klien kini menghitung waktu mulai dari sisa durasi yang dikirim server.
- Tombol "Berhenti" di banner tidak diubah.

**Cara verifikasi.** `bug-check.mjs` bagian Bug 5 (semua ✔): tombol menunjukkan "Stop toa" saat aktif, T menghentikan banner, toast berisi sisa cooldown, tombol menampilkan `Toa 47d`, dan T lagi tidak membuka form. `t3-check` (termasuk tombol Berhenti dan toast "detik lagi") serta `smoke-t3` tetap lolos.

### Bug 6 — Papan "RUANG SANTAI" terpotong / tumpang tindih

**Akar masalah.** Ada dua hal yang bertumpuk di Santai (dan Pantry):
1. **Neon "SANTAI" tepat di depan papan nama pintu "Ruang Santai".** Keduanya di x=41, menghadap selatan, pada ketinggian yang beririsan (neon 2,13–2,68 m, papan pintu ±2,45–2,75 m). Neon "PANTRY" bertumpuk dengan papan pintu Pantry dengan cara yang sama.
2. **Label lantai "RUANG SANTAI" hanya 0,7 m dari dinding depan** setinggi 2,4 m. Dari sudut kamera bawaan, dinding menutupi lantai ±1,7 m di belakangnya, jadi label terpotong dinding. Lebar maksimum label juga dihitung dari lebar ruangan, padahal label dipusatkan di pintu (yang tidak di tengah ruangan).

**Perbaikan.**
- `shared/world.json`: neon SANTAI dipindah ke x=44,6, dan neon PANTRY ke x=55,5. Keduanya di dinding depan di samping pintu, setinggi 1,7 m (field `y` baru; server meneruskan `decor` apa adanya).
- `office.js` `buildNeon` memakai `y` bila ada.
- `office.js` `roomLabel`: lebar maksimum dihitung dari jarak ke dinding terdekat di kedua sisi titik tengah. Untuk ruangan berpintu selatan yang cukup dalam (≥5 m), label digeser 2 m dari dinding bila tempat itu tidak tertutup furnitur (dicek otomatis). Sub-label "TERBUKA · TIDAK BISA DIKUNCI" ikut bergeser.
- Ruangan lain sudah diperiksa:
  - Meeting Besar/Kecil, Focus 1/2, Santai, dan Pantry ikut aturan baru.
  - Presentasi/Lounge (pintu barat) tetap.
  - Neon GAME/PRESENTASI/LOUNGE tidak dekat papan pintu.
  - Neon BOXING menghadap selatan sedangkan papan pintu Boxing menghadap utara. Keduanya bidang satu sisi, jadi tidak pernah terlihat bersamaan.

**Cara verifikasi.** `bug-check.mjs` bagian Bug 6 (semua ✔):
- 13 label lantai di 10 ruangan berada utuh di dalam dinding ruangannya.
- Label RUANG SANTAI berjarak 2,00 m dari dinding depan.
- Tidak ada neon yang menumpuk papan pintu dengan arah hadap sama.

`fake-dom.mjs` kini memberi `measureText` kira-kira (bukan lebar tetap 60 px) supaya ukuran label mendekati browser. `scene-check` lolos.

**Yang belum terverifikasi.** Tampilan visual 3D sesungguhnya (tanpa browser automation). Saat menguji pemeriksaan neon pada data lama, server sudah memuat `world.json` baru, jadi pemeriksaan neon belum pernah benar-benar dijalankan terhadap posisi neon lama. Logikanya cocok dengan posisi lama (x 41, y 2,4, menghadap selatan, di depan pintu Santai).

### Bug 7 — Emoji Hormat tampil kotak

**Akar masalah.** 🫡 (U+1FAE1, Emoji 14) tidak ada di font Segoe UI Emoji Windows 10. Di blok yang sama ada 🪜 (Emoji 13, dipakai di Tangga & Ular) dan 🪑 (Emoji 12, dipakai di label duduk/kursi), yang juga berisiko jadi kotak di Windows 10.

**Perbaikan.** Hormat 🫡 → 🎖️ (`toolbar.js`). 🪜 → ⬆️ (`gamesUi.js`). 🪑 → 💺 (`admin.js`, `hud.js`, `panel.js`). Gerakan dan emote lain sudah dicek dan memakai emoji lama (Unicode ≤ 10), jadi tidak diubah.

**Cara verifikasi.** `bug-check.mjs` bagian Bug 7 memindai semua file `frontend/src` dan memastikan tidak ada karakter di blok U+1FA70–U+1FAFF. Ekspresi Hormat kini 🎖️. **Belum dilihat langsung di Windows 10.**

### Catatan minor

- **OTP:** tetap tanpa tombol lewati. Layar aktivasi (`main.js`) kini menjelaskan: "Langkah ini wajib dan tidak bisa dilewati: email yang terverifikasi adalah satu-satunya cara memulihkan akun bila lupa password, dan memastikan email itu benar milikmu. Kode belum masuk? Cek folder spam, atau tunggu lalu tekan 'Kirim ulang kode'." `auth-check` lolos.
- **Klik minimap kadang jalan kadang tidak:** akar masalahnya sama dengan bug 1 butir 3 (tujuan di dalam furnitur/dinding), dan sudah diperbaiki bersama bug 1.

### Verifikasi

| Pemeriksaan | Hasil |
|---|---|
| `cargo test` | lolos: 121 + 13 uji, termasuk uji `stand` baru |
| `cargo clippy --all-targets -- -D warnings` | lolos, tanpa warning |
| `cargo fmt --check` | lolos |
| `npm run build` | lolos |
| `scripts/smoke.mjs` dan `--tour` | lolos |
| `scripts/smoke-t2.mjs`, `scripts/smoke-t3.mjs` | lolos |
| `frontend/scripts/media-check`, `ui-check`, `game-check`, `t3-check`, `scene-check`, `auth-check` | lolos |
| `frontend/scripts/bug-check.mjs` (baru) | 55 pemeriksaan lolos, plus fase `--after-restart` 4 pemeriksaan lolos |

Uji Node dijalankan terhadap build debug di port 8795 dengan data sementara. Server uji dimatikan setelah selesai. Server 8788 Mada tidak disentuh dan masih menjalankan exe **lama**, jadi perlu restart dengan build baru (`cargo build --release` setelah server dimatikan, lalu `npm run build` sudah dijalankan) sebelum Iofi mengetes ulang.

### Belum dikerjakan (sesuai brief)

Tes interaksi dua akun, suara WebRTC dua arah, avatar foto, dan deploy Docker tidak disentuh di putaran ini.

### Commit

Satu commit lokal: "Perbaikan bug testing Iofi". Tidak ada push.

---

## Ganti nama produk: HuddleSpace + nama ruang custom (18 Desember 2026)

Sesuai `BRIEF-GANTI-NAMA-HUDDLESPACE.md`, produk ini sekarang bernama **HuddleSpace**. Perilaku aplikasi tidak berubah selain nama, plus satu fitur yang diminta brief: nama ruang yang bisa diganti admin.

### Yang diganti (branding yang terlihat pengguna)

- **Frontend:**
  - Judul tab (`index.html` + `document.title` dari server).
  - Kartu layar masuk/daftar: "Huddle**Space**" untuk nama bawaan, nama custom tampil apa adanya.
  - Header di kantor: label badge space jadi "‹nama ruang› · kamu sedang di".
  - Toast sambutan: "Selamat datang di ‹nama ruang›!".
  - Judul form toa ("📢 Toa ‹nama ruang›") dan label banner toa ("‹nama› · TOA ‹NAMA RUANG›").
  - Nama file unduhan rekaman: `‹nama-ruang›-rekaman-‹space›-‹waktu›.webm`, bawaan `huddlespace-rekaman-….webm`.
  - Teks di pojok video rekaman.
  - Neon besar di dinding utara kantor (dulu "GATHER RUST", sekarang nama ruang, berubah langsung). Lebarnya dibatasi 12 m untuk nama panjang.
  - Layar TV placeholder.
  - Komentar `style.css` / `fake-dom.mjs`.
- **Backend:**
  - Subjek dan isi email OTP/reset, plus tanda tangan email.
  - Alamat pengirim bawaan Resend.
  - Log "HuddleSpace berjalan di …".
  - Nama sertifikat HTTPS lokal ("HuddleSpace CA lokal", hanya untuk sertifikat yang **baru dibuat**; sertifikat lama tetap bernama "Gather Rust CA lokal" sampai dibuat ulang dengan `gen-cert --force`).
  - Doc comment crate.
- **`shared/world.json`:** `name` jadi "Kantor HuddleSpace". Neon utara jadi `"text": "HUDDLESPACE", "brand": true`.
- **README.md:**
  - Judul dan isi.
  - Bagian baru tentang nama ruang custom.
  - Catatan untuk sertifikat lama ("Gather Rust CA lokal") dan aturan firewall lama.
- **LAPORAN.md:** judul dan isi (nama produk), termasuk riwayat tahap sebelumnya. Riwayat commit tidak diubah.
- **`docker-compose.yml`:** `image: huddlespace:latest`, `container_name: huddlespace`, plus komentar bahwa volume `gather-data` dan binary `gather-rust` adalah nama warisan.
- **`.env.example`:** `RESEND_FROM=HuddleSpace <…>`.
- **Komentar `Dockerfile` / `start.bat`:** `start.bat` tidak punya perintah `title`, jadi hanya komentarnya yang diganti.
- **`scripts/buka-firewall.bat`:** nama aturan jadi "HuddleSpace 8788". README menyebut cara menghapus aturan lama "Gather Rust 8788".

### Nama ruang custom oleh admin

- **Penyimpanan:** tabel `settings` yang sudah ada (kunci `space_name`). **Tidak ada migrasi skema**, karena tabelnya sudah ada, jadi tidak perlu backup otomatis. Bila belum pernah diubah, nilainya `HuddleSpace`.
- **Validasi** (`backend/src/brand.rs`, diulang di panel admin): dipangkas, tidak boleh kosong, maks 40 karakter (dihitung per karakter, bukan byte), satu baris tanpa karakter kontrol. Tanda seperti `<b>` boleh dan **disimpan apa adanya**. Klien selalu memasangnya sebagai teks (`textContent`), tidak pernah sebagai HTML. Uji memastikan `Tim <b>Hore</b>` tampil sebagai teks, tanpa elemen `<b>`.
- **API:**
  - `PUT /api/admin/space-name {name}`: 401 bila belum masuk, 403 bila bukan admin, 400 bila tidak valid.
  - `GET /api/config` (publik, dipakai layar masuk) memuat `space_name`.
- **Panel admin** (tombol 🛠️ Admin): bagian baru "Nama ruang" dengan kolom (maxlength 40) dan tombol **Simpan nama**. Enter juga menyimpan. Galat ditampilkan di bawah kolom.
- **Berlaku langsung tanpa restart (pilihan saya):** server menyiarkan pesan WebSocket baru `space_name` ke semua yang online, dan `welcome` membawa `space_name` untuk yang baru masuk. Judul tab, header, neon dinding, dan label toa langsung berganti, dan pengguna lain mendapat toast "Nama ruang sekarang: …". Layar masuk membaca `/api/config` saat dibuka.
- **Log audit:** aksi `set_space_name`, berisi siapa dan `dari "‹lama›" ke "‹baru›"`, dengan waktu. Ditulis dalam satu transaksi bersama penyimpanan. Tampil di panel admin sebagai "🏷️ Ganti nama ruang".
- **Catatan:** `<title>` di HTML statis selalu "HuddleSpace". Nama custom dipasang oleh JavaScript begitu `/api/config` atau `welcome` diterima, jadi `curl` ke `/` selalu menampilkan HuddleSpace, sedangkan nama custom terlihat lewat `/api/config`. Saya tidak menyuntik nama ke HTML di server supaya penyajian file statis tetap sederhana.

### Yang sengaja tidak diganti (internal)

| Sisa | Di mana | Alasan |
|---|---|---|
| `gather-rust` / `gather_rust` | `backend/Cargo.toml`, `main.rs` (bantuan CLI), `tests/http_api.rs`, `Dockerfile`, `docker-compose.yml` healthcheck, README perintah `gather-rust backup` | nama crate/binary, dilarang diganti brief |
| `gather.sqlite`, `gather-v‹n›-‹waktu›.sqlite` | `backend/src/db.rs`, tes | nama database/backup (data yang ada harus tetap terbaca) |
| volume `gather-data` | `docker-compose.yml`, README | data Docker yang sudah ada; diberi komentar "warisan" |
| service compose `gather` (`docker compose cp gather:…`, `exec gather`) | `docker-compose.yml`, README | tidak diminta brief; mengganti nama service membuat container baru dan mengubah semua perintah di README |
| user Linux `gather` di image | `Dockerfile` | internal container, tidak terlihat pengguna |
| `gather-rust-frontend` | `frontend/package.json` | nama paket internal npm |
| `cd Gather-Rust` | README | nama folder proyek lokal (dilarang diganti; juga menentukan awalan nama volume Docker) |
| `GR_*` | `.env`, config | variabel internal, dilarang diganti |
| riwayat di LAPORAN (path `backend\target\debug\gather-rust.exe`, `data/gather.sqlite`) | LAPORAN.md | path sungguhan, bukan nama produk |
| sertifikat lama "Gather Rust CA lokal" | disebut di README | sertifikat yang sudah dipercaya teman tetap berlaku; nama baru hanya untuk sertifikat baru |

Tidak ada sebutan "Gather" (produk pihak ketiga) sebagai nama atau perbandingan merek di UI atau README. Hasil pencarian `grep -i "Gather[^-_.]"` di README, LAPORAN, dan `frontend/src` kosong. Penyebutan "semacam Gather" hanya ada di `BRIEF-CLAUDE-CODE.md` (brief lama, tidak saya ubah).

### Verifikasi

| Pemeriksaan | Hasil |
|---|---|
| `cargo test` | lolos: 123 uji unit (baru: `space_name_validation`, `space_name_defaults_broadcasts_persists_and_is_audited`) + 14 uji HTTP (baru: `admin_can_rename_space_validated_persisted_and_audited`, termasuk "restart" state baru dari folder data yang sama) |
| `cargo clippy --all-targets -- -D warnings` | lolos |
| `cargo fmt --check` | lolos (setelah `cargo fmt` merapikan uji baru) |
| `npm run build` | lolos; bundle yang disajikan memuat "HuddleSpace" dan tidak memuat "Gather Rust" |
| `frontend/scripts/brand-check.mjs` (baru) | 33 pemeriksaan lolos, lihat di bawah |
| `bug-check`, `media-check`, `ui-check`, `game-check`, `t3-check`, `scene-check`, `auth-check` | lolos |
| `scripts/smoke.mjs` (+ `--tour`), `smoke-t2.mjs`, `smoke-t3.mjs` | lolos |

Isi `brand-check.mjs` (klien asli di Node, server uji sungguhan, dua akun online sekaligus):
- Nama bawaan HuddleSpace terlihat di `/api/config`, kartu masuk, judul tab, header, sambutan, dan neon.
- Penolakan: non-admin 403, belum masuk 401, kosong 400, 41 karakter 400. Penolakan tidak mengubah nama.
- Lewat panel admin: kolom kosong ditolak sebelum dikirim. Nama `Tim <b>Hore</b>` disimpan, lalu di klien lain yang sedang online header, judul tab, toast, dan lebar neon berganti tanpa reload. Tanda HTML tampil sebagai teks. Awalan file rekaman jadi `tim-b-hore-b-rekaman-…`.
- Form dan banner toa memakai nama ruang.
- Layar masuk menampilkan nama baru.
- Log audit berisi `dari "HuddleSpace" ke "Tim <b>Hore</b>"`.
- Nama dikembalikan ke HuddleSpace di akhir.

**Bukti curl** (server uji debug di port 8795, data sementara):
```
$ curl -s http://127.0.0.1:8795/ | grep -o "<title>[^<]*</title>"
<title>HuddleSpace</title>
$ curl -s -b ck.txt -X PUT -d '{"name":"Kantor Uji Curl"}' …/api/admin/space-name   → {"space_name":"Kantor Uji Curl"}
(server uji dimatikan lalu dinyalakan lagi)
$ curl -s …/api/config   → {"email_dev_mode":true,"registration_open":true,"space_name":"Kantor Uji Curl"}
$ curl -s -b ck.txt -X PUT -d '{"name":"HuddleSpace"}' …/api/admin/space-name   → {"space_name":"HuddleSpace"}
$ curl -s …/api/config   → {…,"space_name":"HuddleSpace"}
log server: "HuddleSpace berjalan di http://localhost:8795"
audit: set_space_name dari "HuddleSpace" ke "Kantor Uji Curl" … dari "Kantor Uji Curl" ke "HuddleSpace"
```

### Catatan proses

- Sebuah server debug lain sedang berjalan dari `backend\target\debug\gather-rust.exe` (PID 20900, dinyalakan 17 Des 23:45, bukan oleh saya). Proses itu tidak saya matikan. Build dan uji memakai `CARGO_TARGET_DIR` terpisah di folder scratch, sehingga exe yang sedang dipakai tidak tersentuh. Server tersebut masih menjalankan versi lama dan perlu di-restart dengan build baru untuk melihat HuddleSpace.
- Semua akun uji (`smk_*`) hanya ada di database sementara folder scratch. `data/gather.sqlite` tidak dibuka sama sekali di putaran ini, dan tidak ada data yang dihapus.

### Yang belum terverifikasi

- **Tampilan visual di browser sungguhan** (kartu masuk, header, neon, panel admin). Browser automation tidak dipakai sesuai brief. Verifikasi memakai DOM tiruan dan curl.
- **Docker** (`image`/`container_name` baru) belum dijalankan, karena Docker tidak terpasang di laptop ini. Catatan untuk deploy yang sudah ada: `docker compose up -d` akan membuat container baru bernama `huddlespace` dan menghapus container lama `gather-rust`. Volume `gather-data` tetap dipakai, jadi data aman.
- **Email Resend sungguhan** dengan subjek baru (tanpa API key).

### Commit

Satu commit "Branding HuddleSpace + nama ruang custom oleh admin", lalu `git push origin HEAD:main` sesuai brief.

---

## Video promosi + tutorial (18 Desember 2026)

Status: **gambar kedua video selesai, narasi menunggu Moona.** Naskah sudah ditulis di `video/NASKAH.md`. Kedua MP4 sudah dirakit dengan **trek narasi placeholder hening** yang durasinya sama dengan video. Setelah Moona mengirim `video/vo-promo.wav` dan `video/vo-tutorial.wav`, sesi berikutnya tinggal mencampurnya. Suara tidak dibuat dengan TTS dan tidak meniru suara siapa pun.

### Hasil

| File | Durasi | Format |
|---|---|---|
| `video/promo-huddlespace.mp4` | 1:20 (11 adegan P1–P11) | 1920×1080, 30 fps, H.264 High yuv420p, AAC 48 kHz stereo (hening) |
| `video/tutorial-huddlespace.mp4` | 4:40 (T0–T11, langkah bernomor 1–10) | 1920×1080, 30 fps, H.264 High yuv420p, AAC 48 kHz stereo (hening) |
| `video/promo-huddlespace.png` | thumbnail | 1920×1080 PNG |
| `video/tutorial-huddlespace.png` | thumbnail | 1920×1080 PNG |
| `video/NASKAH.md` | naskah dan timing per adegan | |
| `video/rekam/` | skrip perekaman, agar bisa diulang | |

Durasi dan format di atas dicek dengan `ffmpeg -i` pada file final. Waktu tiap adegan di video sama persis dengan tabel di `NASKAH.md`, jadi Moona bisa merekam narasi per adegan mengikuti kolom Waktu. Teks layar mengikuti brief: judul pembuka, label fitur per adegan, dan ajakan penutup untuk promo; langkah bernomor untuk tutorial.

**Nama file:** pesan tugas menyebut `promo-gather-rust.mp4` / `tutorial-gather-rust.mp4`, sedangkan isi brief (sesudah ganti nama, commit c5d2edd) menyebut `promo-huddlespace.mp4` / `tutorial-huddlespace.mp4`. Saya mengikuti brief karena brandingnya sekarang HuddleSpace. File bisa di-rename kalau nama lama yang dimaksud.

### Cara produksi

- **Aplikasi asli yang berjalan lokal**: build HuddleSpace terbaru (`ae183fe`) di `https://localhost:8796` dengan TLS otomatis, data di folder sementara (scratch), mode dev OTP aktif. `data/gather.sqlite` tidak dibuka, dan server Mada (PID 20900) tidak disentuh.
- **Perekaman**: Microsoft Edge headless dikendalikan `playwright-core`, memakai GPU laptop (ANGLE D3D11), layar 1920×1080. Frame diambil lewat CDP `Page.startScreencast` (sekitar 11–18 fps, sesuai seberapa sering layar berubah), lalu diubah ffmpeg menjadi 30 fps dengan timing asli per frame. Browser automation di sini **hanya untuk produksi video, bukan verifikasi**. Larangan di BRIEF-CLAUDE-CODE.md berlaku untuk verifikasi, dan rekaman ini tidak dipakai sebagai bukti tes.
- **Perakitan**: ffmpeg (biner dari paket pip `imageio-ffmpeg`, di venv scratch) dipakai untuk memotong tiap adegan ke durasi naskah (libx264 crf 18), menggabungkan adegan, dan menambah trek AAC hening (`anullsrc`) dengan `+faststart`.
- **Tokoh**: semua akun uji fiktif di server sementara: Dimas (yang direkam), Rani, Bayu. Email yang diketik di tutorial adalah `dimas@kantor.contoh` (domain fiktif).
- **Kamera**: kamera palsu Chromium memutar wajah kartun buatan sendiri (`rekam/camgen.mjs` → y4m), bukan wajah orang. Foto avatar di T10 memakai gambar kartun yang sama.
- **Share layar**: `getDisplayMedia` diganti (hanya di halaman rekaman) dengan kanvas berisi slide contoh "Rencana Kuartal 4".
- **Teks layar**: label, kartu judul, dan langkah bernomor disisipkan sebagai elemen DOM di halaman rekaman saja. CSS yang sama menyembunyikan catatan dev OTP (`.dev-note`) dan menyamarkan isi kolom kode undangan menjadi ●●●. Sudah saya cek di frame T2: kode undangan tidak terbaca. Kode OTP yang terlihat adalah kode sekali pakai dari server sementara.
- **Musik**: tanpa musik.
- **Thumbnail**: frame asli dari rekaman (P4 ruang meeting, T3 area meja) ditimpa judul, dirender di Edge (`rekam/thumbs.mjs`).
- Setiap adegan saya periksa lewat contact sheet (frame yang diambil dengan ffmpeg). Adegan yang salah direkam ulang: P8 (panel game belum terbuka, label menutupi panel), T1 (label langkah tidak muncul di halaman peringatan Edge karena Trusted Types, diganti label DOM murni), T9b (avatar belum sampai ke arena boxing). Tutorial direkam dalam tiga jalan (`tutorial.mjs`, `tutorial-akhir.mjs` untuk T10–T11, `tutorial-perbaikan.mjs` untuk T1/T9b), karena tab perekam crash satu kali setelah T9c dan batas registrasi server uji perlu direset dengan restart.

### Catatan untuk naskah

- Halaman peringatan sertifikat di **Edge** bertuliskan *Advanced* → *Continue to localhost (unsafe)*. Di **Chrome** tulisannya *Proceed*. Teks layar dan narasi T1 di NASKAH.md sudah disesuaikan menjadi "Continue atau Proceed".

### Bug aplikasi yang ditemukan saat merekam

- Tidak ada bug yang menghalangi perekaman, dan kode aplikasi tidak diubah. Satu crash tab ("Target crashed") terjadi di Edge headless setelah sekitar 9 menit merekam terus-menerus dengan GPU, kamera palsu, dan share kanvas di beberapa konteks sekaligus. Penyebabnya belum jelas (bisa batas memori Edge headless, bisa juga kebocoran di aplikasi). Belum terbukti sebagai bug HuddleSpace, tapi layak dicek: buka kantor lama (lebih dari 10 menit) dengan kamera dan share menyala, lalu pantau memori tab.

### Yang belum terverifikasi / keterbatasan

- **Narasi belum ada**: trek audio masih hening, menunggu `vo-promo.wav` / `vo-tutorial.wav` dari Moona.
- **Suara aplikasi tidak terekam** (screencast hanya gambar). Bunyi ketukan, toa, dan suara mic tidak ada di video.
- **Chrome browser (tab, address bar) tidak terlihat**, karena headless hanya merekam isi halaman. Di T1, alamat yang diketik tidak tampil, hanya halaman peringatan dan layar masuk.
- **Kehalusan gerak**: sumber frame sekitar 11–18 fps yang dinaikkan ke 30 fps (frame diulang, bukan interpolasi), jadi gerakan cepat sedikit patah dibanding rekaman layar 60 fps.
- Video belum ditonton dari awal sampai akhir secara real time oleh manusia. Yang saya periksa adalah frame contoh per adegan.

### Commit

Commit lokal "Video promosi + tutorial HuddleSpace (narasi menunggu Moona)", **tidak di-push** sesuai brief. File frame mentah dan klip antara tidak di-commit (tetap di folder scratch).

## Admin grant, teks layar masuk, kamera berkedip (18 Des 2026, Moona langsung)

Brief: `BRIEF-ADMIN-KAMERA.md`. Tiga hal dari uji langsung Mada.

### 1. Admin memberi/mencabut admin

- Panel admin bagian baru "Pengguna & admin": daftar semua pengguna terdaftar
  (nama, username, status admin/pengguna/menunggu verifikasi) dengan tombol
  "Jadikan admin" / "Cabut admin". Tombol cabut admin terakhir nonaktif.
- Endpoint baru: `GET /api/admin/users` dan `PUT /api/admin/users/{id}/admin`
  `{is_admin}`. Hanya admin (non-admin 403, belum masuk 401). Mencabut admin
  terakhir ditolak 409. Perubahan persisten di `users.is_admin`, tercatat log
  audit `grant_admin`/`revoke_admin` (siapa ke siapa) dalam transaksi yang sama.
  Pengguna yang baru diberi admin langsung bisa memakai endpoint admin tanpa
  daftar ulang (sesi membaca `is_admin` dari DB tiap permintaan); tombol Admin
  di toolbar tampil setelah reload.
- Label audit baru di panel: "Menjadikan admin" / "Mencabut admin".

### 2. Teks "pengguna pertama menjadi admin" dihapus dari UI

- Baris kaki kartu masuk di `frontend/src/main.js` dihapus. Perilaku tetap:
  akun aktif pertama otomatis admin, hanya tidak diumumkan. Tidak ditemukan
  teks sejenis lain di UI.

### 3. Kamera pratinjau berkedip terang-redup

- Pemeriksaan kode: tile video tidak dibuat ulang (Map per peserta), `srcObject`
  hanya dipasang saat track berganti (`setVideo` menjaga `dataset.track`),
  `replaceTrack` hanya saat mic/kamera/share berubah, tidak ada animasi opacity
  pada tile. Jadi kedip terang-redup bukan dari render aplikasi.
- Penyebab paling mungkin: auto-exposure kamera berburu di bawah lampu ruangan
  50 Hz dengan frameRate lama `ideal 20, max 30` yang tidak selaras listrik.
  Constraint kamera distabilkan ke `frameRate: { ideal: 25, max: 25 }`
  (640x360 tetap) supaya exposure selaras 50 Hz.
- Belum terverifikasi dengan kamera sungguhan di ruangan Mada: perlu Mada
  mencoba lagi; bila masih kedip, penyebabnya lampu/kamera dan langkah
  berikutnya adalah cahaya ruangan atau setelan kamera di OS.

### Tes

- `cargo fmt` bersih; `cargo test` lolos (termasuk tes DB baru
  `grant_and_revoke_admin_with_last_admin_guard`; 14 tes integrasi HTTP lolos);
  `cargo clippy --all-targets -- -D warnings` lolos; `npm run build` lolos.
- `node frontend/scripts/media-check.mjs`: semua pemeriksaan media lolos.
- Uji endpoint di server terisolasi (data kosong, port 8799, dua akun uji):
  non-admin daftar/grant 403; admin terakhir cabut diri 409; grant 200 dan
  pengguna kedua langsung bisa daftar pengguna + ganti nama ruang 200; revoke
  200 lalu aksesnya kembali 403; audit memuat grant_admin dan revoke_admin.
  Data asli tidak disentuh, tidak ada data dihapus.
- Server utama di-restart build baru: https://localhost:8788 200, judul
  HuddleSpace, `/api/admin/users` tanpa sesi 401.

### Belum terverifikasi

- Kedip kamera di kamera/lampu sungguhan Mada (lihat di atas).
- Tampilan visual panel admin bagian pengguna di browser sungguhan.

## Kamera berdenyut opak-transparan (18 Des 2026, koreksi diagnosis)

- Bukti rekaman layar Mada: tile kamera sendiri bergantian opak penuh lalu
  transparan +-setengah detik sekali (lantai kayu 3D tembus terlihat, baju
  hitam jadi cokelat pudar); kecerahan tile berosilasi dua tingkat
  119 <-> 126 tiap +-0,45 detik. Jadi yang berdenyut opacity tile, bukan
  auto-exposure kamera; 25 fps tetap (commit 9ef6fb7) tidak menyentuh akar ini.
- Akar masalah: `mediaUi.js` memanggil
  `classList.toggle('pending', w.conn && w.conn !== 'connected')`. Tile
  sendiri tidak punya `conn`, jadi argumen kedua `undefined`, dan
  `toggle(nama, undefined)` MEMBALIK kelas tiap panggilan. Render berkala
  membuat kelas `pending` (`.tile.pending { opacity: .6 }`) nyala-mati
  bergantian pada tile sendiri.
- Perbaikan: argumen dipaksa boolean (`!!w.conn && ...`) sehingga pending
  hanya untuk peer yang belum connected; CSS mengunci `.tile.cam` dan
  `.tile.cam.pending` ke `opacity: 1` supaya video siapa pun tidak tembus
  pandang. Audit toggle lain dengan `&&`/`||`: tidak ada pola undefined lain.
- Tambahan aman di `media.js`: setelah track kamera didapat,
  `stabilizeExposure()` mencoba `powerLineFrequency: 50` bila didukung
  capabilities, dan `exposureMode: 'manual'` hanya bila didukung DAN
  `exposureTime` saat ini terbaca serta dalam rentang capabilities (dikunci
  pada nilai saat itu, bukan tebakan). Semua dibungkus try/catch dan dicatat
  `console.info`; kegagalan tidak menggagalkan kamera.
- Belum terverifikasi: rekaman baru dari kamera/lampu sungguhan Mada setelah
  perbaikan ini (refresh halaman, nyalakan kamera, amati tile sendiri dan
  console.info constraint exposure). Verifikasi akhir menunggu itu.


## Kamera gelap setelah kunci exposure manual — dicabut (18 Des 2026)

- Setelah commit 59c8d12 denyut opacity tile sembuh (Mada mengonfirmasi
  tile tidak lagi berdenyut), tetapi Mada melaporkan kameranya sekarang
  GELAP BANGET.
- Penyebab: tambahan `stabilizeExposure()` di commit yang sama mengunci
  exposure manual pada nilai exposureTime saat track baru didapat, sebelum
  auto-exposure sempat menyesuaikan cahaya ruangan, sehingga gambar
  terkunci gelap.
- Perbaikan: penguncian exposure manual dicabut sepenuhnya — aplikasi
  tidak pernah lagi memasang exposure manual. Yang dipertahankan hanya
  `powerLineFrequency: 50` bila didukung capabilities (tidak menggelapkan)
  dan frameRate 25 tetap; exposure dibiarkan otomatis sepenuhnya.
- Belum terverifikasi: kecerahan kamera sungguhan Mada setelah perbaikan
  ini (refresh halaman, nyalakan kamera). Verifikasi akhir menunggu itu.


## Kamera masih gelap - constraint dikembalikan ke awal (18 Des 2026)

- Screenshot Mada 11:21 WIB: tile kameranya MASIH gelap banget setelah
  kunci exposure manual dicabut di fa87365 (yang tersisa saat itu
  frameRate 25 tetap + powerLineFrequency 50 via applyConstraints).
- Perbaikan: constraint kamera dikembalikan persis ke keadaan sebelum
  rangkaian fix kamera - getUserMedia video width ideal 640, height
  ideal 360, frameRate ideal 20 max 30 - dan seluruh
  stabilizeExposure()/applyConstraints dihapus, termasuk
  powerLineFrequency. Aplikasi tidak lagi menyentuh constraint kamera
  setelah track didapat.
- Perbaikan denyut opacity (pending boolean di mediaUi.js + kunci
  opacity tile di style.css) tidak disentuh; itu sudah sembuh.
- Belum terverifikasi: kecerahan kamera sungguhan Mada setelah
  perbaikan ini (hard refresh Ctrl+Shift+R, matikan-nyalakan kamera).
  Verifikasi akhir menunggu itu.

## Landing page, OTP wajib masuk, whitelist domain email (18 Des 2026, Moona langsung)

Atas perintah Mada: kerjakan semuanya langsung, OTP wajib untuk masuk
(tanpa OTP tidak boleh masuk), admin mengatur domain email yang boleh masuk.

### 1. Landing page sebelum login
- Pengunjung belum login melihat landing dulu (bukan langsung form login):
  hero sambutan nama ruang custom admin (bawaan HuddleSpace), pratinjau
  kantor (lantai kayu, karpet teal, zona meeting/pantry/game, meja claim,
  avatar, badge REC, bar toa), tombol Masuk/Daftar, fitur, cara masuk
  3 langkah kode undangan + OTP, FAQ, CTA penutup. Tema city-pop krem
  hangat sama dengan aplikasi (`frontend/src/ui/landing.js` + CSS).
- Tombol Masuk/Daftar membuka form auth yang sudah ada pada tab yang sesuai.
  Sudah login langsung masuk kantor seperti sebelumnya. Bila whitelist
  domain terisi, landing dan form daftar menampilkan domain yang diizinkan.

### 2. OTP wajib untuk masuk
- `POST /api/login` dengan password benar TIDAK lagi membuat sesi: kode OTP
  (purpose `login`, TTL 10 menit, maks 5 percobaan salah, jeda kirim ulang
  60 detik, batas laju IP/email sama seperti OTP lain) dikirim ke email akun;
  sesi hanya dibuat `POST /api/login/verify` dengan kode benar.
- Akun lama tanpa email (4 dari 5 akun lokal saat ini) tidak terkunci dan
  tidak ada bypass: login mengembalikan `need_email`, lalu
  `POST /api/login/email` (password diverifikasi ulang) mengirim OTP ke
  email yang ditautkan dan `POST /api/login/email/verify` menyimpan email +
  membuat sesi. Masuk berikutnya memakai OTP login biasa.
- Daftar tetap OTP aktivasi, reset password tetap. Mode dev tanpa
  `RESEND_API_KEY`: OTP hanya di log server. Key Resend dipasang Mada sendiri
  terakhir; tidak ada key yang diminta/ditulis di perubahan ini.

### 3. Whitelist domain email oleh admin
- Panel admin: bagian "Domain email yang boleh masuk" (satu domain per
  baris, tanpa `@`), tersimpan di tabel `settings`
  (`allowed_email_domains`) + log audit `set_email_domains`.
  Endpoint `GET/PUT /api/admin/email-domains`, khusus admin (non-admin 403).
- Kosong = semua domain boleh (keadaan awal). Terisi = hanya domain dalam
  daftar yang boleh daftar DAN login (termasuk tautan email akun lama);
  server menegakkan dengan pesan Indonesia yang menyebut domain yang
  diizinkan. Validasi format domain + normalisasi huruf kecil.
- Perubahan tidak memutus sesi berjalan. UI memberi peringatan bila domain
  email admin sendiri tidak termasuk daftar (atau admin belum punya email).

### Verifikasi
- `cargo test`: 124 unit + 15 integrasi HTTP lolos, termasuk tes baru
  `email_domain_whitelist_gates_register_and_login` (non-admin 403, format
  invalid ditolak, daftar domain luar 403, domain kantor lolos, login domain
  luar 403 tanpa sesi, sesi berjalan tidak putus, kosong = semua boleh) dan
  alur OTP login (password benar tanpa sesi, OTP salah ditolak, OTP benar
  membuat sesi) serta akun lama tanpa email wajib OTP tautan email.
- `cargo clippy --all-targets` bersih, `cargo fmt --check` bersih,
  `npm run build` lolos.
- Uji HTTP langsung ke server lokal + restart: lihat catatan sesi ini.

### Belum terverifikasi
- Email OTP sungguhan via Resend: menunggu `RESEND_API_KEY`/`RESEND_FROM`
  dipasang Mada sendiri di `.env`, lalu restart dan uji daftar + masuk.
- Visual landing di browser sungguhan (tanpa browser automation): Mada
  membuka https://localhost:8788 dalam keadaan keluar untuk menilainya.
- Whitelist di data kantor sungguhan: Mada memasang domain kantornya dari
  panel admin setelah email akunnya sendiri berdomain itu / sudah ditautkan.


## Panel admin tidak terbuka (18 Des 2026)

- Akar: blok whitelist domain email tersisip di dalam callback tombol Jadikan/Cabut admin di ui/admin.js, sehingga domainInput tidak dikenal saat modal dibangun dan openAdmin melempar ReferenceError sebelum modal tampil. Klik Admin terlihat tidak melakukan apa-apa.
- Perbaikan: blok whitelist dipindah ke lingkup openAdmin setelah loadUsers(); handler Admin di game.js dibungkus try/catch, error kini tampil sebagai toast.
- Verifikasi: node --check admin.js+game.js, npm run build lolos, dist memuat pengaman toast. Visual browser sungguhan menunggu Mada setelah git pull + rebuild Docker di server.


## Enam fitur + share screen Johan (18 Des 2026, perintah Mada 16:44 + 17:01 WIB)

Commit per tahap, semua sudah push `origin HEAD:main`:
`5757fc1` profil+colek, `18050b2` indikator ngomong, `933d717` share screen
Johan, `36d6e83` avatar custom, `52d883c` mediashare, `6f890d6` pengumuman
suara, `4ec28d2` setting perangkat.

### 1. Klik profil + colek
- Klik avatar orang lain di map 3D (raycast, tidak memicu klik-jalan) atau
  nama di panel Orang membuka popup: foto, nama, status, space/ruang dia
  berada, meja claim-nya, terhubung/tidak, admin/anggota, tombol
  Colek + Wave.
- Colek (`poke`): server memvalidasi pengirim/tujuan online, bukan diri
  sendiri, cooldown 5 detik per pasangan pengirim→tujuan. Tujuan dapat
  toast + catatan sistem + cincin penanda berdenyut di avatarnya; pengirim
  animasi wave (disiarkan seperti wave biasa) + penanda yang sama di tujuan
  + toast konfirmasi. Wave tombol G tetap jalan seperti sebelumnya.

### 2. Indikator lagi ngomong
- Analyser WebAudio lokal: diri sendiri dari mic lokal, orang lain dari
  stream remote. Level audio TIDAK dikirim lewat server.
- Ring hijau menyala di tile kamera dan cincin lantai + halo di atas kepala
  avatar. Hysteresis (nyala RMS > 0,045; mati setelah < 0,02 selama 300 ms)
  supaya tidak berkedip kasar. Ambang mungkin perlu disetel setelah dicoba
  dengan mic sungguhan.

### 3. Avatar custom
- Foto wajah: PNG/JPG/WebP diterima (sniff byte di server, maks 2 MB),
  crop lingkaran tetap, pesan error Bahasa Indonesia yang jelas.
- Avatar badan dari gambar (PNG transparan/JPG/WebP, maks 4 MB) di panel
  Avatar: tampil sebagai sprite billboard menggantikan badan chibi
  (wave = sprite bergoyang), persisten per akun (migrasi DB 4 aditif
  `body_avatar`, file di `data/body-avatars/`), tombol kembali ke avatar
  bawaan. File lama dipindah ke `removed/`, tidak pernah dihapus program
  (pola yang sama untuk foto wajah).

### 4. Mediashare
- Tombol Media di toolbar, hanya di dalam ruangan/meja (area terbuka
  ditolak dengan pesan jelas — di sana tidak ada batas space). Satu media
  aktif per space, hanya penghuni space itu yang menerima; masuk space
  langsung dikirimi media aktifnya; zona kosong = media selesai.
- YouTube: URL divalidasi ketat di server (hanya youtube.com/www/m/music
  dan youtu.be; /watch, /shorts, /live, /embed; id tepat 11 karakter),
  embed resmi youtube-nocookie dengan enablejsapi. URL sembarang ditolak.
- Gambar PNG/JPG/WebP maks 5 MB, tersimpan di `data/mediashare/`.
- Yang membagikan atau admin bisa menutup dan mengatur putar/jeda;
  ganti media + tutup tercatat di log audit (`mediashare_set/close`).
- Sinkron putar/jeda: pembagi/admin menekan Putar/Jeda untuk semua;
  server menyiarkan posisi, klien seek+play/pause lewat postMessage API
  embed. Ini sinkron kasar (bukan frame-perfect): jeda jaringan dan
  buffering tiap orang bisa membuat selisih beberapa detik, dan kontrol
  bawaan di dalam iframe YouTube tidak ikut tersinkron. Belum terverifikasi
  dua orang sungguhan.

### 5. Pengumuman suara (titik pengumuman)
- Lingkaran kuning berdenyut "Titik Pengumuman" di denah dekat spawn
  (52.5, 24.5, r 1,3 di `shared/world.json` `announceSpot`, bisa digeser
  dari JSON). Berdiri di dalamnya memunculkan kartu aksi + toast;
  tombol mulai menyalakan mic dulu bila mati.
- Server memvalidasi posisi di lingkaran + mic menyala. Aturan sama
  dengan toa teks: satu sekaligus, maks 30 detik, cooldown 60 detik,
  tombol berhenti, admin bisa mematikan, audit `announce_voice`.
  Banner menunjukkan siapa yang mengumumkan (kind voice).
- Suara memakai jalur toa WebRTC yang sudah ada: pengumum membuat
  koneksi audio satu arah ke tiap pendengar yang belum terhubung lewat
  space; yang satu space mendengar lewat mesh biasa. Percakapan space
  TIDAK diputus — volume peer diturunkan ke 30% selama pengumuman
  (ducking), pengumuman volume penuh. Batas mesh jujur: pengumum membuka
  satu RTCPeerConnection per pendengar di luar space-nya, jadi kantor
  besar (puluhan orang online) membebani CPU/bandwidth pengumum; untuk
  skala itu perlu SFU. Belum terverifikasi suara dua orang sungguhan.

### 6. Setting perangkat
- Tombol Perangkat di toolbar: pilih mikrofon, speaker, kamera dari
  enumerateDevices, label Bahasa Indonesia, tersimpan localStorage
  (`hs_devices`), berlaku tanpa reload. Ganti saat mic/kamera menyala
  mengganti track di semua peer + jalur toa. Perangkat pilihan yang
  hilang jatuh kembali ke bawaan sistem.
- Speaker memakai setSinkId bila browser mendukung (berlaku juga untuk
  suara pengumuman); bila tidak, panel menampilkan pesan jelas dan
  pilihan dinonaktifkan.
- Constraint kamera TIDAK diubah: tetap width ideal 640, height ideal
  360, frameRate ideal 20 maks 30, tanpa applyConstraints/exposure.
  Hanya deviceId pilihan pengguna yang ditambahkan.

### 7. Share screen (permintaan Johan)
- Video share `object-fit: contain` + letterbox hitam, proporsi benar,
  tidak terpotong.
- Panel share melayang: seret bilah judul untuk pindah, seret pojok
  kanan bawah untuk mengubah ukuran, posisi/ukuran tersimpan
  localStorage, klik dua kali bilah judul = posisi bawaan.
  Perkecil/Perbesar tetap ada.
- Tombol PiP memakai requestPictureInPicture pada video share; browser
  tanpa dukungan menampilkan pesan jelas (panel floating tetap bisa).

### Verifikasi
- `cargo test`: 129 unit + 15 integrasi HTTP lolos (termasuk tes baru
  colek+cooldown, validasi URL YouTube ketat, mediashare hanya penghuni
  zona + hak tutup/kontrol, pengumuman suara wajib di lingkaran + mic +
  audit). `cargo clippy --all-targets` bersih, `cargo fmt` diterapkan,
  `npm run build` lolos tiap tahap.
- Smoke HTTP server lokal (data sementara di %TEMP%, bukan data
  produksi): health/config/index 200, daftar+OTP dev, unggah avatar
  badan PNG 200 + ambil file 200, format salah 400 pesan Indonesia,
  foto WebP 200, gambar mediashare 200, GIF ditolak 400, hapus avatar
  badan memindah file ke `removed/`, migrasi 4 diterapkan.
- Tes dijalankan dengan CARGO_TARGET_DIR terpisah supaya server Mada
  yang sedang jalan tidak diganggu. Tidak ada data produksi dihapus;
  satu-satunya baris tes adalah akun smoke1 di DB sementara %TEMP%.

### Belum terverifikasi (butuh dua orang / browser sungguhan)
- Suara dua orang sungguhan: indikator ngomong dari stream remote,
  pengumuman suara terdengar sekantor + ducking, ganti mic/speaker/
  kamera di tengah panggilan.
- Mediashare sinkron putar/jeda dua penonton dan autoplay embed
  (browser bisa memblokir autoplay bersuara; penonton mungkin perlu
  klik play sekali).
- PiP dan seret/resize panel share di browser Johan; sprite avatar
  badan dan popup profil secara visual.
- Cara mencoba: git pull di server kantor, rebuild Docker seperti biasa,
  masuk berdua; colek dari panel Orang, masuk Ruang Meeting lalu tombol
  Media tempel tautan YouTube, berdiri di lingkaran kuning dekat spawn
  untuk pengumuman suara, tombol Perangkat untuk ganti mic/speaker.

## 18 Des 2026 malam — pengumuman suara pindah ke podium Area Presentasi

- Lingkaran kuning titik pengumuman dekat spawn dihapus. Zona pengumuman
  suara sekarang persegi podium/panggung cokelat panjang Area Presentasi
  di sisi kiri denah (x 0,3–2,9, z 17,5–25,5), label UI
  "Podium Area Presentasi".
- Podium tidak lagi padat: avatar bisa jalan naik ke atasnya dan tampil
  terangkat setinggi permukaan podium (0,37) di layar sendiri maupun
  orang lain (halus, bukan lompat). Penanda visual: bidang + bingkai
  kuning berdenyut di permukaan podium, label memanjang di atasnya, dan
  tiang corong kecil di pojok podium.
- Validasi server mengikuti zona podium: pengumuman suara ditolak di
  luar podium (termasuk di lingkaran lama) dan bila mic mati; aturan
  lain tetap (satu sekaligus, maks 30 detik, cooldown 60 detik, audit).
- Verifikasi: `cargo test` 130 unit + 15 integrasi lolos (tes baru:
  podium bisa dinaiki, zona = persegi podium, lingkaran lama ditolak;
  tes pengumuman suara jalan sungguhan ke podium), `cargo clippy
  --all-targets` bersih, `cargo fmt --check` bersih, `npm run build`
  lolos. Belum terverifikasi visual di browser sungguhan (naik podium,
  penanda, label) dan suara dua orang.
- Cara mencoba: deploy seperti biasa, jalan ke Area Presentasi di kiri
  denah, naik ke panggung cokelat, kartu aksi "Podium Area Presentasi"
  muncul, nyalakan mic lalu "Mulai pengumuman suara".

## 18 Des 2026 malam — avatar 3D unggahan GLB/VRM

- Panel Avatar punya bagian "Avatar 3D (GLB/VRM)": unggah `.glb`/`.vrm`
  maks 50 MB, pesan Bahasa Indonesia, pratinjau langsung di panel, dan
  tombol kembali ke avatar bawaan/gambar. Prioritas tampilan: model 3D >
  gambar badan > chibi bawaan; melepas model mengembalikan gambar badan
  bila ada. Persisten per akun (migrasi DB 5, kolom `model_avatar`),
  disiarkan ke semua klien lewat protokol `model_avatar`, orang lain
  memuat dari server (`/api/model-avatars/<file>`, wajib login,
  `Cache-Control: private, immutable` + ETag/304, nama file unik per
  versi). Model lama dipindah ke `data/model-avatars/removed/`, tidak
  dihapus.
- Validasi server: tanda magic `glTF`, versi 2, struktur chunk, mesh
  ada, maks 1,5 juta segitiga / 2 juta vertex / 32 tekstur. Kompresi
  Draco/KTX2/meshopt dan buffer/tekstur eksternal ditolak dengan pesan
  jelas. Di klien, gagal muat/rusak/terlalu berat kembali ke chibi +
  pesan, scene tidak macet.
- Optimasi server sungguhan sebelum disajikan (crate `image` PNG/JPEG/
  WebP): tekstur tertanam diperkecil ke maks 1024 px dan dikode ulang
  (JPEG bila opak, PNG bila transparan/data non-warna), gambar data-URI
  base64 dipindah ke chunk BIN, indeks uint32 diturunkan ke uint16 bila
  muat. Mesh TIDAK didisamasi dan tidak dikompresi Draco/meshopt —
  jujur: model Pixal3D tetap puluhan MB karena geometrinya.
  Terukur pada file contoh Mada (file asli tidak diubah):
  `moona_tpose.glb` 4.865.352 → 1.879.216 byte (40.000 segitiga, 2
  tekstur diperkecil), `zeta_final_v2.glb` 2.510.444 → 1.599.192 byte
  (41.281 segitiga, 1 tekstur), `moona_pixal.glb` 47.025.144 →
  43.320.336 byte (974.357 segitiga, 2 tekstur WebP 4096 diperkecil;
  sisanya geometri ±40 MB, target <10 MB tidak tercapai untuk model
  seberat itu tanpa decimasi mesh).
- Tampilan: GLTFLoader three/examples, tinggi dinormalisasi 1,72
  setara avatar lain, kaki di lantai, arah hadap mengikuti gerak,
  label nama/status dan indikator ngomong tetap di atasnya. Klip
  idle/walk/run dicari dari nama klip dengan crossfade; tanpa klip
  model tetap tampil dengan goyangan prosedural saat bergerak.
  Pose duduk/sepeda/mobil/joget/loncat/KO menggerakkan model secara
  keseluruhan (lengan model tidak ikut gerakan chibi).
- Verifikasi: `cargo test` 134 unit + 16 integrasi HTTP lolos (tes
  baru: validasi magic/segitiga, resize tekstur 2048→≤1024, unggah/
  sajikan/ETag 304/ganti-ke-removed/hapus avatar 3D), `cargo clippy
  --all-targets` bersih, `cargo fmt --check` bersih, `npm run build`
  lolos. Smoke server lokal data sementara: health/index 200, daftar+
  OTP dev, unggah `moona_tpose.glb` asli 200 (4.865.352 → 1.879.216),
  ambil model 200 `model/gltf-binary` + ETag, If-None-Match 304,
  magic salah 400 pesan Indonesia, hapus memindah ke `removed/`,
  migrasi 5 diterapkan. Constraint kamera tidak disentuh; tidak ada
  data produksi dihapus.
- Belum terverifikasi visual di browser sungguhan: arah hadap model
  (konvensi glTF/VRM +Z diputar ke -Z lokal; bila model Mada tampil
  membelakangi arah jalan, itu yang perlu dibalik), proporsi/tekstur
  Pixal3D & Hunyuan di scene, animasi idle/walk/run dari model
  berklip, dan beban unduh model ±43 MB di jaringan kantor.
- Cara mencoba: deploy seperti biasa, panel Avatar → Avatar 3D
  (GLB/VRM) → Unggah model 3D, pilih mis.
  `D:\Code\Vibes Coding\modal\hunyuan3d\moona_tpose.glb` (ringan)
  atau `moona_pixal.glb` (berat, ±43 MB setelah optimasi). Jalan/lari
  untuk melihat arah hadap; orang kedua melihat model yang sama.
- Koreksi lanjutan podium: layout dunia kini benar-benar mengirim
  `announceSpot` (camelCase) ke klien — sebelumnya terkirim
  `announce_spot` sehingga penanda/kartu aksi podium tidak akan muncul
  di browser walau validasi server benar. Ada tes serialisasinya.

## 21 Des 2026 — Ctrl+D ke meja sendiri, popup + bunyi wave/colek, samperin colek

- **Ctrl+D** (bookmark browser dicegah): avatar jalan otomatis memakai
  pathfinding klik-jalan yang ada ke meja claim sendiri lalu **langsung
  duduk di kursinya** begitu sampai (mekanisme duduk E yang sama, server
  tetap memvalidasi jarak/space/kursi kosong). Belum claim meja → toast
  Bahasa Indonesia yang menjelaskan cara claim (C). Kursi meja sedang
  dipakai orang lain → berhenti di dekat meja di dalam personal space +
  toast menyebut siapa yang memakai, tidak memaksa duduk; bila kursi
  keburu kosong saat sampai, tetap jadi duduk. Sedang berkendara → toast
  turun dulu. Pintasan didokumentasikan di hint bantuan kiri bawah dan
  tabel Kontrol README.
- **Popup pojok kiri bawah** untuk penerima wave dan colek: menampilkan
  siapa yang melambai/mencolek, hilang sendiri ±4,5 detik, maksimal 3
  tampil sekaligus dan sisanya antre (antrean dibatasi 6).
- **Wave (G) kini hanya ke space yang sama** di server (pengirim + peer
  terhubung), tidak lagi disiarkan ke seluruh kantor — model space tidak
  dilanggar. Penerima dapat popup + bunyi "ting" lembut satu nada.
- **Colek**: penerima dapat popup + bunyi dua nada yang lebih menonjol,
  lalu avatarnya **jalan otomatis menyamperin pengirim** (pathfinding
  yang ada, berhenti ±0,9 m dari pengirim, jalur dihitung ulang bila
  pengirim berpindah jauh). Gerakan manual WASD/panah/joystick/klik
  lantai membatalkan samperin. Tidak menembus dinding/ruangan terkunci/
  meja tertutup: bila tidak terjangkau, berhenti di titik terdekat yang
  aman + toast. Anti-ganggu: cooldown colek per pasangan yang ada tetap
  berlaku; samperin dilewati + toast bila penerima di ruangan terkunci
  bersama orang lain atau sedang presentasi di podium (juga bila sedang
  berkendara). Wave animasi pengirim colek ditandai `poke=true` di
  protokol supaya popup/bunyi tidak dobel.
- **Bunyi** murni WebAudio oscillator tanpa file eksternal, volume
  sopan; AudioContext dibuat/dilanjutkan setelah interaksi pertama
  (klik/tombol), dan bunyi ketuk pintu memakai jalur yang sama.
- Verifikasi: `cargo test` 135 unit + 16 integrasi HTTP lolos (tes baru
  `wave_only_reaches_same_space`; tes wave lama disesuaikan karena wave
  tidak lagi ke semua orang), `cargo clippy --all-targets -- -D warnings`
  bersih, `cargo fmt --check` bersih, `npm run build` lolos, smoke
  server lokal data sementara (port 8799, bukan data produksi): HTTP 200
  dan `ui-check` lolos penuh termasuk tes antre popup baru (jalan pertama
  di DB segar gagal 1 cek admin karena akun uji pertama menjadi admin;
  jalan kedua dengan akun non-admin lolos semua). Constraint kamera
  getUserMedia tidak disentuh; tidak ada data produksi dihapus.
- **Belum terverifikasi di browser sungguhan dengan dua orang**: bunyi
  wave/colek terdengar atau tidak (kebijakan autoplay + volume),
  samperin colek ujung-ke-ujung (termasuk pengirim berpindah, ruangan
  terkunci, podium), dan Ctrl+D duduk di kursi meja sendiri dari posisi
  jauh/terhalang. Itu perlu dicoba Mada + satu orang lain setelah deploy.
- Cara mencoba: claim meja (C di personal space kosong), jalan menjauh,
  tekan Ctrl+D → avatar pulang dan duduk; minta orang lain duduk di
  kursimu lalu Ctrl+D lagi → berhenti di dekat meja + toast. Orang di
  space yang sama menekan G → popup kiri bawah + ting; orang di space
  lain menekan G → tidak ada popup. Klik avatar orang → Colek → penerima
  dapat popup + dua nada dan avatarnya menyamperin pengirim; gerakkan
  WASD/klik lantai di tengah jalan untuk membatalkan.

## 21 Des 2026 — panel share fixed + wording pendek, kualitas record naik

- **Mode fixed panel share besar**: tombol **📌 Kunci** di bilah panel
  layar yang diperbesar mengunci posisi panel sebagai `position: fixed`
  di koordinat jendela — tidak bergeser saat panel kanan dibuka/ditutup
  atau jendela/panel lain berubah, dan selama terkunci panel tidak bisa
  diseret/diubah ukurannya. Cara melepas jelas: tombol yang sama berubah
  menjadi **🔓 Lepas** (juga lepas otomatis bila panel diperkecil atau
  share berakhir). Ukuran saat dikunci proporsional mengikuti aspek
  sumber layar dan dijepit muat di jendela, jadi tidak kepotong; video
  tetap `object-fit: contain`.
- **Wording panel share dipangkas** jadi label pendek Bahasa Indonesia:
  judul "🖥 Nama berbagi layar" / "🖥 Kamu berbagi layar", tombol
  "⏹ Berhenti", "📌 Kunci"/"🔓 Lepas", "🗔 PiP", "Perkecil/Perbesar",
  badge "REC · Nama", timer "REC 00:00", tombol "⏹ Simpan", tombol
  "🔈 Suara", status "Menyambungkan…". Keterangan panjang pindah ke
  tooltip (`title`) tombol/elemen terkait.
- **Kualitas record naik**: kanvas MediaRecorder 16:9 mengikuti tinggi
  sumber tertinggi yang sedang tampil (layar yang dibagikan diutamakan)
  sampai target **1080p** — sumber 900p direkam 1600×900, sumber
  1080p/1440p direkam 1920×1080, tidak lagi turun ke 720p bila sumber
  lebih tinggi; sumber kecil (≤720p) tetap 1280×720, dan bila belum ada
  sumber saat mulai, kanvas 1080p supaya share yang mulai di tengah
  rekaman tidak turun kualitas. Frame rate **30 fps** (dari 25), bitrate
  video **±8 Mbps** (dari 2,5 Mbps) + audio 128 kbps, codec **VP9 bila
  didukung, fallback VP8** lalu WebM bawaan. **Jujur: file membesar**
  kira-kira 3× dari sebelumnya, perkiraan ±60 MB per menit pada 8 Mbps
  (tergantung isi layar dan codec), dan rekaman tetap ditahan di memori
  browser sampai dihentikan. Constraint kamera getUserMedia tidak
  disentuh (tetap ideal 640×360, frameRate ideal 20 maks 30).
- Verifikasi: `npm run build` lolos; smoke server lokal data sementara
  (port 8799) HTTP 200 dan `ui-check` lolos penuh, termasuk tes baru
  kunci/lepas fixed, wording REC pendek, ukuran kanvas record
  (900p→900, 1080p/1440p→1080, sumber kecil→720, tanpa sumber→1080) dan
  sumber 1080p menghasilkan kanvas 1920×1080 (fake-dom disesuaikan:
  hitung drawImage untuk kanvas selebar ≥1280). `cargo test` 135 unit +
  16 integrasi, `cargo clippy --all-targets -- -D warnings`, dan
  `cargo fmt --check` tetap lolos. Tidak ada data produksi dihapus.
- **Belum terverifikasi di browser sungguhan**: panel fixed saat panel
  kanan dibuka/ditutup dan jendela di-resize, proporsi panel untuk
  sumber layar ultrawide/portrait, serta hasil record sungguhan
  (resolusi/fps/bitrate/codec VP9 di file WebM dan ukuran file nyata).
- Cara mencoba: minta orang di space yang sama berbagi layar (atau
  berbagi sendiri lalu Perbesar), klik **📌 Kunci**, lalu buka/tutup
  panel kanan dan ubah ukuran jendela — panel tidak bergeser; klik
  **🔓 Lepas** untuk bisa menyeret lagi. Untuk record: bagikan layar
  1080p, tekan Record ±1 menit, berhenti & simpan, lalu cek properti
  file WebM (1920×1080, ±30 fps, ukuran ±60 MB).

## 23 Des 2026 — report kehadiran harian, panel bisa diciutkan, jawaban kapasitas

Permintaan Mada 23 Des 2026 12:00 WIB (empat hal). Commit:
`09925fa` (report kehadiran) dan `a396479` (panel diciutkan), ditambah
commit dokumentasi ini. Constraint kamera getUserMedia tidak disentuh
(tetap ideal 640×360, frameRate ideal 20 maks 30, tanpa
applyConstraints/exposure); tidak ada data produksi dihapus; tanpa browser
automation.

### 1. Report kehadiran harian (khusus admin)

- **Sumber data baru**: tabel `presence_sessions` (migrasi aditif 6, backup
  DB otomatis sebelum migrasi seperti biasa). Satu baris per sesi
  terhubung di ruang: dicatat saat WebSocket berhasil masuk (setelah
  login), berakhir saat koneksi terputus (`disconnect`), pengguna logout
  (`logout`), atau akun dibuka di tab/perangkat lain (`replaced`). Baris
  tidak pernah dihapus; selesai hanya mengisi `ended_at` + `end_reason`,
  dan alasan pertama tidak ditimpa panggilan berikutnya.
- **Jujur soal definisi**: durasi yang dihitung adalah durasi *terhubung
  di ruang*, bukan sejak tombol login ditekan. Login lalu menutup tab
  sebelum masuk ruang tidak terhitung; sebaliknya sesi cookie yang masih
  berlaku dan langsung masuk ruang tetap terhitung. Ini pilihan sadar
  supaya angka kehadiran tidak menggelembung oleh cookie yang masih hidup.
- **Server mati mendadak**: sesi yang tertinggal terbuka ditutup saat
  server start berikutnya di tanda terakhirnya (`last_seen_at`,
  diperbarui tiap 60 detik selama koneksi hidup, alasan
  `server_restart`), bukan di waktu restart — meleset maksimal ±60 detik,
  tidak menggelembung selama server mati.
- **Report**: `GET /api/admin/attendance?from=YYYY-MM-DD&to=YYYY-MM-DD`
  (+`&format=csv` untuk unduhan, `&format=json&unduh=1` untuk JSON
  unduhan). Khusus admin ditegakkan server (belum masuk 401, bukan admin
  403, termasuk untuk CSV). Per akun per hari Asia/Jakarta: total durasi
  (gabungan interval, sesi tumpang tindih tidak dobel), jam masuk
  pertama, jam keluar terakhir, jumlah sesi, tanda *sedang berjalan*, dan
  detail tiap sesi (mulai–selesai, durasi, alasan berakhir). Sesi
  melewati tengah malam dipecah per hari (potongan ditandai
  *[lanjutan hari sebelumnya]* / *[lanjut hari berikutnya]*, ujung hari
  ditulis 24:00:00). Rentang maksimal 366 hari; tanggal tidak valid
  ditolak 400 dengan pesan jelas. CSV diawali BOM UTF-8 (Excel membaca
  nama dengan benar) dan sel yang diawali `= + - @` dinetralkan dari
  formula injection.
- **Cara memakai**: masuk sebagai admin → toolbar **🛠️ Admin** → bagian
  paling atas **📋 Report kehadiran harian** → pilih *Dari tanggal* dan
  *Sampai tanggal* (bawaan 7 hari terakhir) → **Tampilkan** untuk tabel
  ringkas, atau **⬇ Unduh CSV** / **⬇ Unduh JSON**. Catatan penting
  untuk pembaca report: pencatatan baru dimulai sejak fitur ini
  terpasang di server kantor; hari-hari sebelum itu akan kosong dan itu
  **bukan** berarti tidak hadir.

### 2. Panel mic/kamera bisa diciutkan

Strip peserta di atas layar sekarang punya tombol **👥 Sembunyikan
peserta** / **👥 Tampilkan peserta**. Keadaan tersimpan per pengguna di
localStorage (`hs_media_strip_collapsed_<id>`), jadi pilihan tiap akun di
browser yang sama tidak saling menimpa. Saat strip tertutup, indikator
kecil **🎙️ Nama** tetap muncul selama ada yang bicara (termasuk diri
sendiri) dan hilang saat semua diam. Audio/video tidak terpengaruh —
yang diciutkan hanya tampilannya.

### 3. Panel WASD kiri bawah bisa disembunyikan

Tombol kecil **⌨️ Sembunyikan** di atas panel WASD + petunjuk gerak;
saat tersembunyi tombol yang sama berbunyi **⌨️ Tombol gerak** untuk
memunculkan lagi. Keadaan tersimpan per pengguna
(`hs_keys_hidden_<id>`). Joystick tetap tampil (dibutuhkan di layar
sentuh). **Sembunyi otomatis**: sekali saja, setelah pengguna terbukti
mahir — total ±90 detik bergerak dengan WASD/panah, terakumulasi antar
sesi — panel disembunyikan sendiri disertai toast yang menjelaskan cara
memunculkannya lagi. Otomatisasi ini hanya berlaku bila pengguna belum
pernah memilih manual; pilihan manual selalu menang dan mematikan
otomatisasinya.

### 4. Kapasitas — jawaban jujur untuk Mas Ganes (tanpa ubah kode)

Berdasarkan arsitektur saat ini:

- **Tidak ada batas keras jumlah akun online di kode.** Tidak ada angka
  maksimum koneksi/pemain yang dipasang; yang membatasi adalah sumber
  daya mesin dan, jauh lebih dulu, topologi media di bawah.
- **Servernya ringan.** Server hanya mengurus presence, posisi, chat,
  dan sinyal WebRTC — suara/video mengalir langsung antar browser
  (mesh), tidak lewat server. Terukur di laptop Mada (build debug,
  server smoke data sementara, 23 Des 2026): RAM proses ±12 MB saat
  idle, ±20 MB dengan 25 akun terhubung WebSocket bersamaan sambil
  bergerak (25/25 berhasil masuk, ±13 ribu pesan diterima bot, health
  tetap 200), puncak ±39 MB selama registrasi massal berurutan (hash
  password argon2 memang sengaja berat). Build release/Docker di server
  kantor diperkirakan sekelas ini atau lebih ringan; CPU belum diukur
  khusus.
- **Batas sebenarnya adalah mesh per space.** Dalam satu space, tiap
  peserta mengirim stream-nya langsung ke tiap peserta lain, jadi beban
  naik kuadratik terhadap isi ruangan: **video nyaman sekitar 8–12
  kamera dalam satu ruangan**, **suara saja belasan sampai 20-an orang**
  per space. **Total online tersebar di banyak space bisa puluhan
  orang** (meja-meja personal, ruangan-ruangan kecil, area terbuka)
  tanpa server keberatan — yang berat adalah satu ruangan besar yang
  semua kameranya menyala, bukan jumlah penghuni kantornya. Bila nanti
  butuh rapat besar satu ruangan (mis. 30–50 kamera), jalannya adalah
  mengganti mesh dengan SFU; aturan space di server tidak perlu berubah.
- **TURN**: relay ExpressTURN gratis **1.000 GB/bulan**. Relay hanya
  dipakai bila koneksi langsung antar dua browser gagal (NAT/firewall
  ketat); di jaringan kantor yang sama umumnya langsung. Kuota ini
  perlu dipantau bila banyak peserta dari luar jaringan — di situlah
  batas biayanya, bukan di server HuddleSpace.
- **Belum ada load test sungguhan.** Angka 25 koneksi di atas adalah uji
  ringan satu mesin tanpa media WebRTC sungguhan, bukan bukti untuk
  ratusan pengguna. Belum diuji: puluhan browser sungguhan bersamaan,
  jaringan kantor + tunnel di bawah beban, dan relay TURN massal.
  Sebelum rollout besar, lakukan uji bertahap (mis. 20 → 40 → 80 akun
  sungguhan tersebar) sambil memantau CPU/RAM server dan kuota TURN.
- **Satu batas operasional yang perlu dicek sebelum onboarding massal**
  (ditemukan saat uji di atas): verifikasi kode OTP dibatasi 30 kali
  per 10 menit per IP. Di belakang tunnel/proxy tanpa
  `GR_TRUST_PROXY=1`, semua pengguna tampak berasal dari satu IP yang
  sama, sehingga login/daftar bersamaan dalam jumlah besar bisa antre
  kena 429. Ini bukan batas kapasitas ruang, tetapi harus dipastikan
  konfigurasinya sebelum mengundang banyak orang sekaligus.

### Verifikasi

- `cargo test`: **142 unit + 17 integrasi HTTP lolos** (baru: 6 tes
  report di `attendance.rs` — tanggal mustahil ditolak, batas hari
  Jakarta, sesi lintas tengah malam terpecah, tumpang tindih tidak
  dobel, sesi berjalan, CSV aman; 1 tes DB siklus sesi + tutup sesi
  basi; 1 tes integrasi endpoint report JSON/CSV + 401/403/400).
- `cargo clippy --all-targets -- -D warnings` bersih, `cargo fmt`
  dijalankan, `npm run build` lolos.
- Smoke server lokal data sementara (port 8799, bukan data produksi):
  `ui-check` lolos penuh pada jalan kedua (jalan pertama di DB segar
  gagal 2 cek non-admin karena akun uji pertama menjadi admin — pola
  lama yang sama seperti catatan sebelumnya; cek baru strip
  diciutkan/indikator bicara/report admin lolos), `game-check` lolos
  penuh termasuk cek baru panel WASD. Satu assert game-check yang basi
  diperbaiki sekalian (badge record sekarang "REC mm:ss" sejak wording
  21 Des, tes masih mengharapkan teks lama "kamu merekam" — bukan
  regresi dari perubahan ini).
- Uji ringan 25 koneksi WebSocket bersamaan seperti di bagian kapasitas.
- **Belum terverifikasi di browser sungguhan**: tampilan tabel report
  dan unduhan CSV/JSON dari panel admin (termasuk dibuka di Excel),
  rasa ciutkan strip peserta saat kamera sungguhan menyala, indikator
  bicara dengan mic asli, sembunyi otomatis panel WASD setelah ±90
  detik bergerak, dan report untuk sesi sungguhan lintas tengah malam
  di server kantor. Itu perlu dicoba Mada setelah deploy (`git pull` +
  rebuild Docker di server kantor; migrasi 6 berjalan otomatis dengan
  backup DB lebih dulu).
- Cara mencoba: login admin → **🛠️ Admin** → report kehadiran tampil
  untuk 7 hari terakhir → ubah tanggal → **Tampilkan** → **⬇ Unduh
  CSV**; minta satu akun non-admin membuka
  `/api/admin/attendance` langsung (harus 403). Di ruang bersama orang
  lain: klik **👥 Sembunyikan peserta**, minta dia bicara (indikator
  🎙️ namanya muncul), klik lagi untuk membuka; klik **⌨️ Sembunyikan**
  di kiri bawah, lalu **⌨️ Tombol gerak** untuk memunculkan panel WASD
  lagi; muat ulang halaman — kedua pilihan harus bertahan.

## 23 Des 2026 — auto-refresh versi baru setelah deploy

Permintaan Mada 13:33 WIB: setelah `docker compose` rebuild di server,
web yang sedang terbuka harus otomatis hard refresh, tanpa Ctrl+Shift+R
manual.

### Cara kerja

- Server menghitung penanda versi build: hash isi `index.html` (berubah
  bila aset frontend ber-hash berubah) + sidik binary server (ukuran +
  waktu ubah berkas exe, berubah tiap rebuild Docker walau frontend sama).
  Restart tanpa rebuild menghasilkan versi yang sama, jadi tidak ada
  reload sia-sia.
- Penanda disajikan di `GET /api/version` (`Cache-Control: no-store`) dan
  disuntik ke HTML sebagai `<meta name="gr-build">`, jadi klien tahu persis
  versi yang dia muat.
- Klien (`frontend/src/version.js`, jalan sejak halaman dibuka termasuk
  landing/login) membandingkan versi tiap 15 detik, saat tab kembali
  terlihat, saat browser online lagi, dan saat WebSocket tersambung
  kembali. Bila beda: pemberitahuan "Versi baru tersedia, memuat ulang…"
  lalu reload sekali. Anti-loop: versi yang sudah di-reload dicatat di
  `sessionStorage` (`gr-reloaded-version`) dan tidak di-reload lagi.
- Sedang merekam / berbagi layar: reload **ditunda** sampai selesai,
  dengan toast pilihan "Muat ulang sekarang (rekaman/berbagi berhenti)".
- Cache: HTML `no-cache` (selalu revalidasi), `/assets/*` ber-hash
  `public, max-age=31536000, immutable`.

Catatan: tab yang menjalankan kode lama (sebelum fitur ini) belum punya
pemeriksa versi, jadi deploy fitur ini sendiri masih perlu satu kali
refresh manual; deploy berikutnya dan seterusnya otomatis.

### Verifikasi

- `cargo test`: **142 unit + 18 integrasi HTTP lolos** (baru: 1 tes
  endpoint versi = meta tersuntik + header cache index/aset/versi).
- `cargo clippy --all-targets -- -D warnings` bersih, `cargo fmt`
  dijalankan, `npm run build` lolos.
- `node frontend/scripts/version-check.mjs` lolos: versi sama tidak
  reload; versi baru saat sibuk hanya prompt sekali dan ditunda; setelah
  sibuk selesai reload sekali; versi yang sudah pernah di-reload tidak
  di-reload lagi (anti-loop).
- Smoke server lokal data sementara (port 8799): `/` membawa meta
  `gr-build` yang sama dengan `/api/version`, header cache sesuai di atas,
  dan versi berubah setelah simulasi deploy (index diubah + server
  restart).
- **Belum terverifikasi di browser sungguhan**: tab lama memuat ulang
  sendiri setelah rebuild Docker di server kantor, dan toast tunda saat
  record/share sungguhan.

### Cara membuktikan setelah deploy

1. Buka HuddleSpace di browser, biarkan tab terbuka (login atau landing).
2. Di server: `git pull` lalu rebuild + restart container seperti biasa
   (`docker compose up -d --build`).
3. Tunggu maksimal ±15 detik setelah server hidup lagi: tab lama
   menampilkan "Versi baru tersedia, memuat ulang…" lalu memuat ulang
   sendiri ke versi baru, tanpa Ctrl+Shift+R.
4. Ulangi sambil merekam/berbagi layar: muncul toast tunda; reload baru
   terjadi setelah rekaman/berbagi selesai (atau klik "Muat ulang
   sekarang").

## 24 Des 2026 — avatar GLB T-pose: pose prosedural untuk rig tanpa klip

Screenshot Mada 13:19 WIB: avatar Moona (GLB) tampil T-pose lengan lurus
ke samping padahal modelnya sudah ada rig. Diagnosis: rig/tulang saja
tidak memberi animasi; pemutar lama hanya memutar klip bernama
idle/walk/run, model tanpa klip dibiarkan di pose bind (T-pose) dengan
goyangan badan saja.

### Perbaikan (`frontend/src/scene/modelAvatar.js`)

- Pemetaan klip diperluas (`classifyClips`): idle juga mengenali
  stand/standing/breathing/wait/rest, walk juga stroll/locomotion/move,
  run juga sprint/jog/dash. Klip bernama t-pose/a-pose/bind tidak pernah
  dianggap animasi. Klip tunggal tanpa nama jelas tetap jadi idle.
- Model bertulang humanoid tanpa klip untuk keadaan geraknya sekarang
  diberi pose prosedural (`createProceduralPose`): lengan turun natural
  di sisi badan + tekuk siku halus + napas halus saat diam; ayunan
  lengan berlawanan kaki, lutut menekuk, dada condong sedikit saat
  jalan/lari mengikuti kecepatan. Berlaku juga campuran: hanya punya
  klip idle -> jalan prosedural; hanya punya klip walk -> idle prosedural.
- Nama tulang dikenali dari pola VRM (`leftUpperArm`), Mixamo
  (`mixamorigLeftArm`/`LeftForeArm`/`LeftUpLeg`/`LeftLeg`), VRoid
  (`J_Bip_L_UpperArm`), dan Blender (`upper_arm.L`). Arah target diukur
  dari arah segmen tulang dunia saat bind, jadi tidak tergantung
  orientasi sumbu tiap rig.
- Model tanpa tulang yang dikenali: tidak dipaksa, tampil apa adanya
  seperti sebelumnya (goyangan badan prosedural tetap).

### Verifikasi

- Baru `frontend/scripts/model-avatar-check.mjs` lolos: rig sintetis
  T-pose gaya Mixamo dan VRM tanpa klip -> idle lengan turun
  (arah segmen y < -0,85), jalan ayunan paha/lengan rentang > 0,6 dan
  berlawanan arah, berhenti kembali idle; model tanpa tulang fallback
  null; pemetaan nama klip termasuk penolakan klip T-pose.
- `npm run build` lolos. Hasil cargo/clippy/fmt dan smoke dicatat di
  laporan sesi ini.
- **Belum terverifikasi visual di browser sungguhan**: pose model Moona
  asli setelah deploy (proporsi lengan turun, ayunan saat jalan, tidak
  ada tulang terbalik pada rig aslinya). Bukti pertama: deploy, hard
  refresh sekali, lihat avatar diam lalu jalan/lari; teman melihat dari
  layarnya juga.

## 24 Des 2026 - report kehadiran Excel 4 sheet (format utama admin)

Permintaan Mada 24 Des 2026: CSV 18-24 Des susah dibaca kalau data banyak
(detail sesi digabung satu sel titik koma), jadi unduhan utama admin kini
Excel `.xlsx` yang layak dilihat manajer/C-level; CSV/JSON tetap ada
sebagai data mentah. Constraint kamera tidak disentuh; tidak ada data
produksi dihapus; tanpa browser automation.

### Yang berubah

- **Endpoint**: `GET /api/admin/attendance?from=...&to=...&format=xlsx`
  mengunduh `kehadiran-<awal>-sd-<akhir>.xlsx`. Khusus admin ditegakkan
  server sama seperti CSV (belum masuk 401, bukan admin 403). Sumber data
  dan logika sama persis dengan report lama (pecah per hari Asia/Jakarta,
  total gabungan interval sehingga tumpang tindih tidak dobel, sesi
  berjalan dihitung sampai report dibuat) - modul baru
  `backend/src/attendance_xlsx.rs` hanya memformat `Report` yang sama
  memakai `rust_xlsxwriter` 0.105 (tanpa layanan eksternal).
- **Workbook 4 sheet**, masing-masing dengan blok judul (nama ruang,
  "Laporan Kehadiran", rentang tanggal Indonesia, waktu dibuat WIB,
  catatan definisi + pencatatan dimulai sejak fitur report terpasang di
  server sehingga hari sebelum itu kosong bukan berarti tidak hadir),
  palet krem/teal/coral, header teal teks putih, baris selang-seling,
  total tebal bergaris, header beku, area cetak A4 landscape fit-to-width,
  baris header berulang saat cetak, footer nomor halaman:
  1. **Ringkasan** - kartu angka kunci (total orang, total jam,
     rata-rata jam/orang, hari tersibuk), lalu satu baris per orang urut
     total terbesar: nama, username, total jam angka dua desimal, total
     durasi terbaca, hari hadir, rata-rata jam/hari hadir, masuk paling
     awal, keluar paling akhir (jam dinding sungguhan; potongan lanjutan
     tengah malam tidak dihitung sebagai masuk 00:00/keluar 24:00),
     jumlah sesi, baris TOTAL, filter.
  2. **Matriks Harian** - baris orang, kolom tanggal dalam rentang
     (header hari/tanggal Indonesia, akhir pekan coral), sel total jam
     hari itu sebagai angka, kosong bila tidak hadir, skala warna
     krem-kuning-coral (conditional formatting), kolom total di kanan,
     baris TOTAL jam per hari + orang hadir di bawah, nama/username ikut
     beku saat geser kanan.
  3. **Detail Sesi** - satu baris per potongan sesi per hari (tidak
     digabung): tanggal, nama, username, mulai, selesai, durasi jam
     angka, durasi terbaca, alasan berakhir, sedang berjalan,
     keterangan lanjutan/lanjut hari berikutnya. Filter + header beku.
     Catatan di sheet: sesi tumpang tindih tampil apa adanya sehingga
     jumlah durasi detail bisa lebih besar dari total gabungan Ringkasan.
  4. **Harian** - satu baris per orang per hari seperti CSV tanpa kolom
     detail gabungan, plus total jam angka dan total detik. Filter,
     header beku, baris TOTAL.
- **Angka tetap angka**: jam ditulis numerik dua desimal (bisa dihitung
  ulang di Excel), tanggal/jam dinding sebagai nilai tanggal/waktu Excel
  format Indonesia (`[$-421]`), termasuk selesai 24:00:00.
- **UI panel admin**: tombol utama **Unduh Excel** di samping Tampilkan;
  Unduh CSV dan Unduh JSON tetap ada sebagai data mentah, teks penjelasan
  diperbarui.

### Verifikasi

- `cargo test`: **146 unit + 18 integrasi HTTP lolos** (baru: 4 tes modul
  xlsx - agregasi/urutan, label Indonesia, membuka kembali hasil xlsx via
  unzip XML memeriksa 4 sheet berurutan, nilai numerik sel jam/KPI/total,
  sel kosong matriks, skala warna, freeze pane, filter, area cetak,
  warna styling; report kosong tetap 4 sheet - dan tes HTTP diperluas:
  xlsx bukan admin 403, admin 200 content-type spreadsheetml + nama file
  + badan zip, format tidak dikenal tetap 400).
- `cargo clippy --all-targets -- -D warnings` bersih, `cargo fmt --check`
  bersih, `npm run build` frontend lolos.
- Smoke server lokal data sementara: tanpa login unduhan xlsx 401;
  admin pertama daftar+verifikasi OTP dev lalu unduh xlsx 200 dengan
  nama file dan content-type benar, zip berisi 4 sheet.
- QA visual: workbook contoh 8 orang 18-24 Des 2026 (data buatan, termasuk
  sesi lewat tengah malam dan sesi berjalan) dibuka di LibreOffice dan
  dirender PDF 4 halaman - blok judul, kartu KPI, skala warna matriks,
  header akhir pekan, dan footer terbaca rapi; nilai sel dicek ulang
  dengan openpyxl (angka, freeze, filter, conditional formatting).
- **Belum terverifikasi**: dibuka di Microsoft Excel sungguhan (baru
  LibreOffice + openpyxl), dan unduhan dari server kantor setelah deploy.

### Cara deploy

Di server kantor: `git pull` lalu `docker compose up -d --build` (tanpa
`-v`; data kehadiran di volume tidak disentuh). Setelah hidup, masuk
sebagai admin -> panel Admin -> Report kehadiran harian -> pilih rentang
-> **Unduh Excel**.
## 24 Des 2026 - toolbar bisa diciutkan + tombol bisa diatur

Permintaan Mada dari screenshot toolbar bawah (Mic, Kamera, Share, Record,
Kunci, Wave, Emote, Joget, Toa, Status, Media, Game, Avatar, Perangkat,
Admin, Keluar): toolbar bisa di-minimize dan tombolnya bisa
ditampil-sembunyikan.

### Yang berubah

- **Ciutkan toolbar:** tombol kecil **⌄** di ujung kanan toolbar
  (bertumpuk dengan tombol ⋯) menyembunyikan toolbar menjadi pegangan
  tipis **⌃ Toolbar** di bawah. Klik pegangan untuk memunculkan lagi.
  Selama ciut, media yang sedang aktif tetap terlihat di pegangan:
  **🎙️ Mic menyala**, **📷 Kamera menyala**, **🖥️ Share aktif**, dan
  **🔴 REC mm:ss** — mic tidak pernah hidup tanpa tanda.
- **Atur toolbar:** tombol kecil **⋯** di ujung kanan membuka panel
  **Atur toolbar** berisi daftar semua tombol dengan saklar
  tampil/sembunyi. Perubahan langsung berlaku tanpa reload, urutan
  tombol tetap. **Mic, Kamera, dan Keluar tidak bisa disembunyikan**
  (saklar nonaktif + keterangan "Selalu tampil"; normalisasi preferensi
  juga menolak ketiganya walau `localStorage` diubah manual). Baris
  **Admin** hanya muncul untuk admin. Ada tombol **Kembalikan bawaan**
  dan **Selesai**. Menyembunyikan Emote/Status sekaligus menutup menu
  popup-nya, dan shortcut Emote (Q) tidak membuka menu saat tombolnya
  disembunyikan atau toolbar sedang ciut.
- **Tersimpan per pengguna:** keadaan ciut + daftar tombol tersembunyi
  disimpan di `localStorage` kunci `hs_toolbar_<id pengguna>`
  (`game.js` kini meneruskan `userId` ke `Toolbar`), jadi bertahan
  setelah reload dan tidak tercampur antar akun di browser yang sama.
- **Viewport sempit:** tombol tersembunyi benar-benar `display:none`
  (pemisah ikut hilang bila tidak ada tombol terlihat di salah satu
  sisinya), tombol boleh menyusut (`flex: 0 1 auto`, label ellipsis),
  dan container query stage baru di ≤760px / ≤480px / ≤360px mengecilkan
  min-width, padding, dan ikon (label sudah hilang di ≤1100px seperti
  sebelumnya; kbd + pemisah hilang di ≤480px). Toolbar tetap
  `max-width: 100%` di dalam `hud-bottom` kiri/kanan 8–12px, dengan
  gulir horizontal hanya sebagai jalan terakhir.
- Constraint kamera/`getUserMedia` tidak disentuh sama sekali; tidak
  ada perubahan backend/report/admin.

### Cara memakai

1. Klik **⌄** (kanan bawah, di atas tombol ⋯) → toolbar jadi pegangan
   tipis. Nyalakan mic/kamera/share/record dulu untuk melihat
   indikatornya tetap tampil di pegangan; klik pegangan untuk membuka.
2. Klik **⋯** → matikan saklar tombol yang tidak dipakai (mis. Game,
   Joget) → tombol langsung hilang. **Kembalikan bawaan** untuk reset.
3. Muat ulang halaman → keadaan ciut dan pilihan tombol harus bertahan;
   login akun lain → pilihannya sendiri.

### Verifikasi

- `cargo test`: **142 unit + 18 integrasi HTTP lolos**;
  `cargo clippy --all-targets -- -D warnings` bersih;
  `cargo fmt --check` bersih; `npm run build` lolos
  (JS 864,87 kB / gzip 233,55 kB, CSS 39,58 kB / gzip 9,25 kB).
- Server lokal data sementara terpisah (port 8797, bukan data
  produksi): `node frontend/scripts/ui-check.mjs` **lolos penuh**
  pada jalan kedua, termasuk 17 cek baru toolbar (normalisasi menolak
  Mic/Kamera/Keluar/Admin-non-admin, 16 baris admin vs 15 non-admin,
  saklar Game langsung menyembunyikan + tersimpan, menu Emote tidak
  nyangkut, Kembalikan bawaan, ciut + indikator mic/kamera/share/REC
  01:15, klik pegangan membuka lagi, preferensi bertahan di sesi baru
  pengguna sama). Jalan pertama di DB segar gagal 2 cek lama
  non-admin (akun uji pertama menjadi admin — pola lama yang sama).
- `node scripts/smoke.mjs` terhadap server yang sama: **semua
  pemeriksaan lolos**.
- **Belum terverifikasi di browser sungguhan** (tanpa browser
  automation): tampilan pegangan + panel saklar, rasa klik ⌄/⋯,
  indikator dengan mic/kamera/share/record asli, dan perilaku toolbar
  di viewport sempit sungguhan (container query baru). Perlu dicoba
  Mada setelah deploy seperti biasa.

## 24 Des 2026 — optimasi jalur gerak + record hanya presenter

Dua temuan audit arsitektur (`docs/ARSITEKTUR.md`) diperbaiki atas
persetujuan Mada 13:31 WIB.

### Optimasi jalur gerak

- Link space dihitung inkremental: pesan gerak hanya menghitung ulang
  pasangan pemain yang bergerak, O(N) per gerak, bukan `compute_links`
  O(N²) penuh. Adjacency peer dipelihara bersamaan, jadi `peers()` tidak
  lagi memindai seluruh link. Join/leave/duduk/naik kendaraan/loncat juga
  inkremental; hitung penuh hanya saat layout meja berubah.
- Siaran gerak terbatas relevansi: peer space sama dan penerima dalam
  radius 24 m menerima tiap pesan (12 Hz); penerima lebih jauh menerima
  pembaruan berkala 1 detik dan selalu posisi berhenti, jadi minimap tetap
  hidup. Perilaku space, chat tercakup, dan media tidak berubah.
- Dispatch menserialisasi pesan siaran identik sekali, bukan per penerima.
- Antrean keluar per koneksi berbatas 256 pesan (sebelumnya tak terbatas):
  gerak pemain yang sama digabung ke posisi terbaru, gerak tertua digeser
  untuk pesan penting, dan antrean penuh pesan penting menutup koneksi
  supaya klien tersambung ulang dan sinkron, bukan kehilangan chat/sinyal
  diam-diam.

Angka simulasi bot (`backend/examples/move_bench.rs`, bot berkerumun di
spawn sehingga semua saling relevan; benchmark masih menserialisasi per
penerima, jadi angka sesudah di produksi lebih baik dari ini):

| Bot × putaran | Sebelum | Sesudah |
|---|---:|---:|
| 25 × 12 | 64,5 ms | 24,9 ms |
| 50 × 12 | 579,8 ms | 150,7 ms |
| 100 × 12 | 5.742 ms | 863-995 ms |

Pesan keluar pada skenario berkerumun tetap sama (100 bot: 118.800 pesan
Move); penghematan pesan muncul saat orang tersebar jauh.

### Record hanya presenter

Sesuai komentar protokol: hanya presenter yang sedang berbagi layar yang
bisa menyalakan record. Non-presenter ditolak pesan Bahasa Indonesia,
tanpa badge REC dan tanpa audit. Berhenti berbagi layar ikut menghentikan
record (audit `record_stop`). Tombol Record di frontend memberi pesan yang
sama sebelum mulai, jadi tidak ada rekaman lokal tanpa badge.

### Verifikasi

- Tes baru: link inkremental sama dengan hitung penuh, gerak jauh
  ditahan berkala tetapi posisi berhenti terkirim, antrean berbatas
  (gabung gerak, geser gerak tertua, overflow pesan penting), dan
  non-presenter tidak bisa record.
- Sesudah rebase ke main terbaru (Excel/avatar/toolbar): cargo test
  152 unit + 18 integrasi lolos, clippy `--all-targets -D warnings`
  bersih, `cargo fmt --check` bersih, `npm run build` lolos, dan smoke
  server data sementara + `ui-check` + `game-check` lolos penuh,
  termasuk klik Record bukan presenter ditolak dan presenter merekam.
- Belum terverifikasi di browser sungguhan: minimap orang jauh bergerak
  berkala 1 detik, dan reconnect otomatis setelah overflow antrean.

## Perbaikan panel Atur toolbar (24 Des 2026)

Screenshot Mada menunjukkan panel Atur toolbar menutupi hampir seluruh
layar, bagian bawahnya bertabrakan dengan toolbar (Admin/Keluar dobel),
label Emote/Joget berkotak abu-abu, dan "Selalu tampil" Keluar terpotong.
Akar masalah: panel memakai grid tanpa baris fleksibel, jadi daftar 16
baris meluber melewati max-height panel dan tumpah ke bawah menimpa
toolbar; kotak abu-abu adalah seleksi teks pada label.

Perbaikan: panel Atur toolbar jadi kolom fleksibel — kepala (judul +
tombol ×) dan kaki (Kembalikan bawaan/Selesai) tetap, daftar tombol
digulir di dalam panel; tinggi dibatasi `min(560px, 100dvh - 112px)`
sehingga tidak keluar viewport dan tidak menutupi toolbar; lebar
dibatasi viewport; baris Keluar tampil utuh di dalam daftar seperti
Mic/Kamera; label konsisten tanpa seleksi teks; viewport pendek
menyembunyikan petunjuk dan memadatkan baris. Panel sejenis diperiksa:
menu Emote dibatasi tinggi + bisa digulir + lebar viewport, menu Status
ikut batas tinggi menu, modal Admin/Avatar/Perangkat memakai
`100dvh` dan gulir internal yang sudah ada.

Verifikasi: `npm run build` lolos; smoke + `ui-check` terhadap server
data sementara port 8799 lolos penuh, termasuk cek baru daftar bisa
digulir, tiga keterangan "Selalu tampil", dan tombol × menutup panel.
Belum terverifikasi visual di browser sungguhan — bukti pertama Mada
setelah deploy: buka Atur toolbar, daftar harus tergulir di dalam panel
dan toolbar di bawahnya tetap terlihat utuh.

## Login SSO Google (24 Des 2026)

Permintaan Ci Ame lewat Mada: masuk dengan akun Google Workspace kantor,
whitelist domain email admin tetap berlaku.

### Yang berubah

- Tombol **Masuk dengan Google** di landing + layar masuk/daftar, hanya
  tampil bila `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, dan
  `GOOGLE_REDIRECT_URI` lengkap di `.env` server (`/api/config` hanya
  mengirim boolean `google_sso`, secret tidak pernah ke browser/log/repo).
  Env kosong/tidak lengkap = SSO mati bersih: tombol tidak tampil, rute
  start/callback mengalihkan balik ke login dengan pesan Bahasa Indonesia.
- Rute baru: `GET /api/auth/google/start` (OAuth 2.0 authorization code +
  PKCE S256, state anti-CSRF di cookie httpOnly + simpanan server sekali
  pakai 10 menit, nonce), `GET /api/auth/google/callback` (tukar code,
  verifikasi id_token: tanda tangan RS256 terhadap JWKS Google, issuer,
  audience = client id, expiry, nonce, `email_verified=true`; parameter
  `hd` hanya petunjuk pemilih akun bila whitelist tepat satu domain, bukan
  penjaga), `GET /api/auth/google/pending` dan
  `POST /api/auth/google/register` (kode undangan untuk akun Google baru).
- Whitelist domain admin ditegakkan server dari email terverifikasi Google;
  di luar daftar ditolak dengan pesan menyebut domain yang diizinkan dan
  tercatat `login_google_ditolak_domain`. Daftar kosong = semua domain boleh,
  sama seperti jalur lama.
- Akun lama dengan email sama (tanpa beda huruf besar/kecil, termasuk akun
  pending yang belum OTP) tersambung ke akun yang sama, tidak dobel; `sub`
  Google disimpan di kolom baru `users.google_sub` (migrasi 7, aditif, indeks
  unik parsial). Audit: `login_google`, `login_google_ditolak`,
  `login_google_ditolak_domain`, `akun_google_tersambung`, `daftar_google`.
- Akun Google baru wajib kode undangan kantor dulu (form Bahasa Indonesia,
  tiket server-side 10 menit, hangus setelah 5x kode salah, akun tidak
  dibuat sebelum kode benar). Username dari bagian lokal email yang
  disanitasi, tabrakan diberi suffix angka (`budi`, `budi2`, ...), nama
  tampilan dari Google, password acak tak diketahui (bisa dibuat lewat
  "Lupa password?" + OTP). Pengguna pertama tetap admin; akun Google baru
  tidak otomatis admin. Login Google sah menggantikan password + OTP untuk
  sesi itu; sesi/cookie httpOnly dan report kehadiran sama seperti jalur OTP.
- `.env.example` + README memuat langkah Google Cloud Console: consent
  screen **Internal** (Workspace), OAuth client **Web application**,
  Authorized redirect URI persis
  `https://huddlespace.drife.delivery/api/auth/google/callback`.
- `frontend/scripts/auth-check.mjs` diperbaiki: sebelumnya gagal di master
  sejak landing page ada (form tidak ditemukan) dan belum mengikuti login
  OTP; sekarang lewat tombol landing, memeriksa tombol Google tampil hanya
  bila SSO dikonfigurasi, dan menyelesaikan langkah OTP.

### Verifikasi

- `cargo test`: 186 lolos (160 unit + 8 integrasi SSO baru dengan mock
  penyedia Google + 18 API HTTP lama). Tes SSO mencakup state salah/tanpa
  cookie ditolak, domain di luar whitelist ditolak + audit, email belum
  terverifikasi ditolak, audience/issuer/nonce/expiry salah ditolak,
  tanda tangan id_token RS256 sah vs diubah, akun lama tersambung tidak
  dobel, kode undangan wajib + salah ditolak tanpa membuat akun, tabrakan
  username, SSO mati bila env kosong, login Google sah membuat sesi.
- `cargo clippy --all-targets -- -D warnings` dan `cargo fmt --check` bersih.
- `npm run build` lolos. Smoke server data sementara port 8793: config
  `google_sso` benar di kedua mode, start 302 ke Google dengan PKCE/state/
  nonce + cookie httpOnly tanpa membocorkan secret, callback state palsu
  ditolak ke pesan galat, `auth-check.mjs` lolos penuh di mode SSO nyala
  (client dummy) maupun mati. Constraint kamera tidak disentuh.

### Belum terverifikasi

- **Login Google sungguhan belum bisa diuji** sebelum Mada membuat OAuth
  client di Google Cloud Console dan mengisi tiga baris `GOOGLE_*` di `.env`
  server kantor lalu redeploy. Yang belum terbukti: layar persetujuan
  Internal Workspace, tukar code + JWKS Google asli dari server kantor, dan
  akun Workspace kantor sungguhan (termasuk penolakan email luar whitelist).
- Deploy: isi `.env` server, lalu `docker compose up -d --build` (tanpa
  `-v`; volume data tetap). Migrasi 7 aditif berjalan otomatis saat start
  dengan backup database sebelum migrasi seperti migrasi sebelumnya.

## Avatar 3D mengikuti aksi chibi (24 Des 2026)

Laporan Mada: avatar model 3D (GLB/VRM) sudah bisa jalan, tetapi loncat,
backflip, selebrasi, lambai, joget, emote, dan duduk tidak bergerak.
Akar masalah: `Avatar.update` menyalin posisi/rotasi badan chibi ke
`modelHolder` sebelum gesture/boxing/loncat diterapkan, dan
`modelCtl.update` hanya menerima kecepatan, jadi keadaan aksi tidak
pernah sampai ke model.

Perbaikan: keadaan aksi yang sama dengan chibi (pose duduk/sepeda/mobil,
joget, lambai 2,2 dtk, gerakan menu Q dengan `GESTURE_DUR` yang sama,
loncat/double jump dengan ketinggian sebenarnya, emote emoji 2,2 dtk,
boxing termasuk pukulan 0,28 dtk/tangkisan/kena/KO) diteruskan sebagai
deskriptor ke `modelAvatar.js`. Di sana:

- Klip aksi bawaan model dicari dari nama umum (jump/doubleJump,
  backflip/flip/salto, wave/hello, dance/joget, celebrate/cheer,
  thumbsUp, clap, salute, sitting, punch, block/guard, boxing/fight,
  emote) dan diprioritaskan atas pose prosedural; klip diskalakan ke
  durasi aksi chibi yang sama. Klip aksi tidak lagi dicuri pemetaan
  idle/walk/run (mis. "Joget" bukan jog, "Jump" tunggal bukan idle).
- Tanpa klip aksi, rig humanoid diberi pose prosedural per aksi: kaki
  menekuk + lengan naik saat loncat (double jump lengan V ke atas),
  meringkuk saat backflip, lengan kanan melambai, joget lengan
  bergantian, pose terbaca untuk jempol/tepuk tangan/hormat/selebrasi
  dan 10 emote emoji menu Q, duduk paha mendatar + betis turun +
  pinggul turun ke dudukan, kuda-kuda/pukulan/tangkisan boxing.
  Sesudah aksi selesai pose kembali mulus ke idle/jalan.
- Transform badan utuh berlaku untuk semua model, termasuk tanpa
  tulang: terangkat setinggi loncat sebenarnya, berputar penuh ke
  belakang sekali saat backflip (mengelilingi tengah badan, sama
  seperti chibi), lompat kecil selebrasi, goyangan joget, penurunan
  pinggul duduk, terbaring saat KO. Bila klip backflip diputar,
  putaran badan utuh dilewati supaya tidak dobel; ketinggian loncat
  tetap diterapkan karena itu ketinggian gameplay.

Verifikasi: `frontend/scripts/model-avatar-check.mjs` diperluas (tiap
aksi mengubah pose/rotasi/ketinggian dan kembali idle, 10 emote,
duduk, boxing, model tanpa tulang, klip aksi diprioritaskan) dan
lolos penuh; `npm run build` lolos; smoke + `scene-check` +
`ui-check` + `game-check` terhadap server data sementara port 8799
lolos. Backend tidak disentuh. Belum terverifikasi visual di browser
sungguhan dengan model GLB/VRM asli Mada: arah tekukan siku/lutut pada
rig tertentu, tinggi pinggul duduk terhadap kursi asli, dan klip aksi
bawaan model (root motion klip bisa berbeda dari asumsi). Bukti
pertama Mada setelah deploy: pakai avatar 3D lalu Space (loncat),
Space lagi (double jump), F (backflip), X (selebrasi), G (lambai),
Z (joget), Q (gerakan + emote), duduk di kursi; model harus mengikuti
semuanya dan kembali jalan/idle sesudahnya.


## Feedback Tiffany: share fixed, tombol Ke Meja, colek dibalik (24 Des 2026)

Tiga feedback Tiffany lewat Mada 24 Des 2026 17:06 WIB, dikerjakan
Moona di laptop. Backend tidak disentuh; constraint kamera
`getUserMedia` tidak disentuh.

### 1) Share screen diperbesar = tempat tetap (fixed)

- Panel share yang **diperbesar sekarang selalu terkunci di tempat
  tetap**: `position: fixed` di tengah area bebas jendela (di bawah
  strip peserta, di atas toolbar), tidak bisa diseret dan tidak bisa
  diubah ukurannya, dan tidak bergeser saat panel kanan dibuka.
  Tombol **📌 Kunci / 🔓 Lepas dihapus** — tidak ada lagi keadaan
  antara.
- **Perkecil** → panel kecil bebas diseret (bilah judul) dan diubah
  ukurannya (pojok kanan bawah), klik dua kali bilah judul kembali ke
  posisi bawaan seperti sebelumnya. **Perbesar** → terkunci lagi.
- Ukuran panel besar mengikuti aspek sumber (video tetap
  `object-fit: contain`, proporsi tidak kepotong — perbaikan Johan
  tidak regresi) dan selalu muat jendela, termasuk setelah jendela
  diubah ukurannya (dihitung ulang saat resize), jadi tombol
  **Perkecil selalu terjangkau** dan panel tidak bisa nyangkut.
  Panel kecil tidak mewarisi ukuran besar dari posisi melayang lama.
  PiP tetap. Tooltip bilah judul/tombol Perkecil-Perbesar menjelaskan
  perilaku ini. Layar sendiri tetap tampil kecil dulu untuk presenter.

### 2) Tombol "Ke Meja" yang terlihat

- Toolbar punya tombol **🪑 Ke Meja** (setelah Kunci) dengan perilaku
  persis Ctrl+D: jalan otomatis ke meja claim sendiri lalu langsung
  duduk; belum claim → toast cara claim (C); kursi dipakai orang lain
  → berhenti di dekat meja dan toast menyebut pemakainya. Wording
  toast diperbarui menyebut tombol Ke Meja / Ctrl+D.
- Ikut **Atur toolbar**: bisa ditampil-sembunyikan, tersimpan per
  pengguna (`hs_toolbar_<id>`), panel Atur toolbar sekarang 17 baris
  untuk admin / 16 untuk non-admin dan daftarnya tetap digulir di
  dalam panel (perbaikan 24 Des tidak regresi). Mic/Kamera/Keluar
  tetap selalu tampil; toolbar diciutkan (⌄/pegangan) tidak berubah.

### 3) Colek dibalik: pengirim yang menyamperin

- Sekarang **pengirim colek yang berjalan otomatis** ke dekat
  penerima (pathfinding + mengikuti bila penerima berpindah, sama
  seperti mekanisme lama). Penerima tetap di tempat, dapat popup
  pojok kiri bawah "👉 X mencolekmu — dia menyamperin kamu…" + bunyi
  colek dua nada. Jalan pengirim dimulai dari gema pesan `poke` dari
  server, jadi colek yang ditolak cooldown tidak membuat pengirim
  jalan. **WASD/joystick/klik membatalkan.**
- Pintu ruangan terkunci **tidak ditembus**: bila penerima di ruangan
  terkunci (pengirim di luar) pengirim tidak jalan dan dapat toast
  menyebut ruangannya + saran ketuk (K); bila penerima masuk ruangan
  terkunci / naik podium di tengah jalan, pengirim berhenti dengan
  toast. Penerima yang sedang **presentasi di podium** (podium/toa)
  tidak diganggu: toast, pengirim tidak jalan. Teks popup penerima
  jujur mengikuti itu (tanpa "dia menyamperin kamu" bila pengirim
  memang terhalang/berkendara/presentasi).
- Wave **G** + bunyi "ting" tetap hanya space yang sama; animasi
  lambaian pengirim colek tetap seperti sebelumnya. Tooltip tombol
  Colek di popup profil, petunjuk panel WASD, dan README diperbarui.

### Keputusan mandiri

- Tempat tetap panel besar = tengah area bebas (bukan posisi terakhir
  panel kecil), supaya "fixed place" benar-benar sama setiap kali
  diperbesar; posisi panel kecil yang pernah digeser tetap diingat
  untuk keadaan kecil.
- Pengirim yang sendiri sedang presentasi di podium/toa atau
  berkendara tidak meninggalkan podium/kendaraan karena colek
  (toast dilewati) — cerminan aturan anti-ganggu lama. Pengirim di
  ruangan terkunci bersama orang lain boleh keluar menyamperin,
  karena itu pilihannya sendiri.
- Notice server "Kamu mencolek X 👋" tidak diubah (backend tidak
  disentuh), jadi tidak ada janji "menyamperin" yang bertabrakan
  dengan toast terhalang.

### Verifikasi

Server uji lokal data sementara terpisah (port 8799,
`GR_DATA_DIR` di folder Temp, bukan data produksi/kantor):

- `cd frontend && npm run build` lolos (JS 883,63 kB / gzip
  239,40 kB, CSS 40,47 kB / gzip 9,42 kB).
- `node scripts/smoke.mjs http://127.0.0.1:8799 kode-lokal-uji --tour`
  **SEMUA PEMERIKSAAN LOLOS**.
- `node frontend/scripts/ui-check.mjs …` **SEMUA PEMERIKSAAN UI
  LOLOS**, termasuk cek baru: tombol Ke Meja → `on.desk()`, Atur
  toolbar 17 baris admin, Ke Meja bisa disembunyikan + tersimpan,
  panel share besar terkunci fixed tanpa tombol Kunci/Lepas, muat
  jendela 1280×800 dengan proporsi 16:9, kecil tidak terkunci,
  perbesar-perkecil berulang tidak nyangkut.
- `node frontend/scripts/game-check.mjs …` **SEMUA PEMERIKSAAN
  KLIEN LOLOS**, termasuk bagian baru "8) Ke Meja + colek dibalik":
  Ke Meja sebelum claim → toast cara claim; claim lalu tombol Ke
  Meja → pulang + duduk; kursi dipakai bot → berhenti di dekat meja
  + toast pemakai; colek → pengirim jalan sampai dekat penerima,
  penerima diam; bot mencolek klien → popup "dia menyamperin kamu",
  klien tidak jalan; WASD membatalkan; colek ke ruangan terkunci
  dan ke podium → toast, pengirim tidak jalan. Panel share besar/
  kecil juga dicek di klien asli pada bagian berbagi layar.
- Backend tidak disentuh, jadi `cargo test`/clippy/fmt tidak
  dijalankan untuk perubahan ini (server uji memakai binary debug
  yang dibangun `cargo run` dari kode yang sama).

### Cara menjalankan / deploy

Di server kantor seperti biasa (tab terbuka auto-refresh versi):

```bash
git pull
docker compose up -d --build
```

Jangan `docker compose down -v` (volume data kantor).

### Checklist manual untuk Mada + Tiffany (setelah deploy)

- [ ] Orang lain share layar → panel besar muncul terkunci di
  tengah, coba seret bilah judulnya: tidak bergerak. Perkecil →
  panel kecil bisa digeser/diubah ukuran. Perbesar → kembali
  terkunci di tempat yang sama. Buka/tutup panel kanan saat besar:
  panel tidak bergeser. PiP tetap jalan.
- [ ] Klik tombol **🪑 Ke Meja** dari jauh → avatar pulang dan duduk
  di kursi sendiri. Akun tanpa claim → toast cara claim. Minta
  orang duduk di kursimu → Ke Meja berhenti di dekat meja, toast
  menyebut pemakainya. ⋯ Atur toolbar → matikan Ke Meja → tombol
  hilang dan bertahan setelah reload; nyalakan lagi.
- [ ] Colek Tiffany dari popup profilnya → **avatar Mada** yang
  jalan menyamperin dia, dia tetap di tempat dan dapat popup +
  bunyi dua nada. Di tengah jalan tekan WASD → berhenti. Colek
  orang di ruangan terkunci → toast, tidak menembus pintu. Colek
  orang di podium presentasi → toast dilewati. G tetap melambai
  hanya ke space yang sama.

### Belum terverifikasi

- Visual/rasa di browser sungguhan belum dilihat (tanpa browser
  automation): posisi persis panel besar terhadap strip peserta,
  panel kanan, dan toolbar di ukuran jendela kantor; panel kecil
  hasil seretan; tombol Ke Meja di toolbar sempit/HP.
- Dua orang sungguhan belum dicoba: bunyi/popup colek di sisi
  penerima, rasa jalan pengirim menyamperin (termasuk penerima yang
  ikut bergerak), dan share layar asli dengan aspek bukan 16:9.


## Log mic, ekspor audit, email di report kehadiran (24 Des 2026)

Permintaan Mada 24 Des 2026: log on/off mic, audit log bisa diekspor,
dan report kehadiran ada emailnya.

### Yang selesai

1. **Log mic_on/mic_off.** Klien tetap melapor keadaan mic/kamera lewat
   pesan `media` yang sudah ada; server memvalidasi terhadap keadaan
   yang server tahu. Hanya transisi mic sungguhan yang dicatat ke
   `audit_log` sebagai `mic_on`/`mic_off` (pengguna, waktu, detail
   space) — laporan keadaan yang sama diabaikan, perubahan kamera saja
   tidak membuat catatan mic. Anti-spam per pengguna: maks. 20 transisi
   mic diterima per 10 detik; transisi berlebih diabaikan server
   (keadaan tidak berubah, tidak disiarkan, tidak dicatat) sampai
   jendela bergeser, sedangkan perubahan kamera pada pesan yang sama
   tetap diproses. Keluar saat mic menyala mencatat `mic_off` dengan
   detail `keluar` supaya pasangan on/off tidak menggantung. Panel
   audit admin memberi label Bahasa Indonesia (🎙️ Mic menyala /
   🔇 Mic mati, plus label untuk peristiwa lain yang sebelumnya tampil
   sebagai kode mentah).
2. **Ekspor log audit.** Panel admin bagian log audit kini punya pilihan
   rentang tanggal + tombol Ekspor CSV/JSON
   (`GET /api/admin/audit/export?from&to&format=csv|json`, bawaan 7 hari
   terakhir, maks. rentang 366 hari). Khusus admin ditegakkan server
   untuk semua format termasuk unduhan (belum masuk 401, bukan admin
   403). Kolom: waktu WIB (Asia/Jakarta), pengguna, username, peristiwa
   (label Bahasa Indonesia), kode peristiwa, detail; JSON membawa
   metadata rentang/zona/batas/`truncated`. Batas 10.000 baris per
   ekspor: bila rentang lebih besar, ekspor dipotong pada 10.000 baris
   pertama dan pemotongan dinyatakan di isi file (baris komentar CSV /
   `note` + `truncated` JSON), header `X-Audit-Truncated`, dan toast
   panel. Ekspor yang berhasil tercatat di log audit sebagai
   `audit_export` (format, rentang, jumlah baris) sebelum file dikirim;
   bila pencatatan gagal, file tidak dikirim. File ekspor tidak memuat
   catatan ekspornya sendiri; ekspor berikutnya memuatnya.
3. **Email di report kehadiran semua format.** Email akun dibaca dari
   `users.email` dan tampil dekat nama pengguna: panel admin (di bawah
   nama + username; akun tanpa email tertulis "belum ada email"), CSV
   (kolom `email` setelah `nama`), JSON (field `email`, `null` bila
   tidak ada), dan Excel 4 sheet (kolom Email setelah Username di
   Ringkasan, Matriks Harian, Detail Sesi, dan Harian; akun tanpa email
   tampil "—"). Kolom angka Excel tetap numerik (jam/detik/jumlah sesi
   dan jam masuk/keluar sebagai pecahan hari), hanya bergeser satu
   kolom; lebar kolom email 30, freeze pane + kolom cetak berulang
   Matriks ikut mencakup kolom email.

Tidak ada migrasi database baru dan tidak ada data yang dihapus;
constraint kamera tidak disentuh.

### Hasil tes

- `cargo test` **193 lolos, 0 gagal** (166 unit + 8 + 19 integrasi),
  termasuk tes baru: transisi mic tercatat tepat sekali dan laporan
  keadaan sama diabaikan; spam toggling mic kena rate limit per
  pengguna (20 diterima, berlebih diabaikan, pengguna lain tidak kena,
  diterima lagi setelah jendela lewat); keluar saat mic menyala
  mencatat `mic_off`; label/CSV ekspor audit (waktu WIB, escape,
  tanda terpotong); query audit per rentang (urutan, batas, baris
  sistem); ekspor audit admin 200 CSV+JSON, non-admin 403, belum masuk
  401, ekspor tercatat dan muncul di ekspor berikutnya, tanggal/format
  tidak valid 400; email di JSON + CSV report; email di Excel
  (sharedStrings + kolom email teks, angka tetap numerik di kolom
  barunya pada keempat sheet).
- `cargo clippy --all-targets -- -D warnings` bersih;
  `cargo fmt --check` bersih.
- `npm run build` lolos.
- Smoke server lokal data sementara terpisah (port 8799, bukan data
  produksi): `node scripts/smoke.mjs … --tour` **SEMUA PEMERIKSAAN
  LOLOS** dan `node frontend/scripts/ui-check.mjs …` **SEMUA
  PEMERIKSAAN UI LOLOS**, termasuk cek baru tombol ekspor audit,
  pilihan tanggal report + ekspor, label mic Bahasa Indonesia, dan
  label nama/username/email report.

### Cara menjalankan / deploy

Di server kantor seperti biasa (tab terbuka auto-refresh versi):

```bash
git pull
docker compose up -d --build
```

Jangan `docker compose down -v` (volume data kantor). Tidak ada
migrasi baru; log mic mulai tercatat sejak versi ini jalan (peristiwa
sebelumnya tidak ada, bukan berarti mic tidak pernah menyala).

### Checklist manual untuk Mada (setelah deploy)

- [ ] Nyalakan mic, matikan lagi → panel Admin → Log audit terbaru
  menampilkan "🎙️ Mic menyala" lalu "🔇 Mic mati" atas namamu.
- [ ] Di bagian log audit pilih rentang tanggal → Ekspor CSV dan
  Ekspor JSON terunduh; isinya ada baris mic tadi dengan waktu WIB,
  dan ekspornya sendiri tercatat sebagai "⬇️ Ekspor log audit".
- [ ] Report kehadiran: email tampil di bawah nama di panel, dan ada
  di unduhan Excel (keempat sheet), CSV, dan JSON.

### Belum terverifikasi

- Visual panel admin di browser sungguhan (tanpa browser automation):
  kerapian kolom email + baris ekspor audit di ukuran jendela kantor
  dan HP.
- Ekspor rentang yang benar-benar melebihi 10.000 baris di produksi
  belum dicoba (jalur terpotong dibuktikan tes unit + header/toast,
  bukan data produksi).
- Mic sungguhan dua orang: log mengikuti laporan keadaan klien yang
  divalidasi server; bila track mic mati di tengah jalan tanpa laporan
  klien (mis. perangkat dicabut), catatan `mic_off` baru muncul saat
  klien melapor mati atau pengguna keluar.

## Presentasi ala Google Meet: Penuh/Sedang/Kecil (24 Desember 2026)

Feedback Ci Ame (disampaikan Mada 24 Des 2026 18:28 WIB): share screen
lebih enak, layarnya lebih penuh seperti layout Google Meet, tapi bisa
dikecilkan juga. Pemilik tugas: Moona.

### Perilaku baru

1. **Tata letak presentasi ala Meet.** Saat ada share screen dengan ukuran
   Penuh/Sedang, presentasi mengambil porsi besar area bebas dan peserta
   menjadi strip tile kecil: di sisi kanan presentasi bila area bebas
   lebar (≥920 px), atau baris di bawah presentasi yang bisa digeser
   mendatar bila area sempit. Strip tidak menutupi presentasi karena
   ruangnya dicadangkan dalam hitungan geometri. Panel kanan chat/orang
   tetap bisa dibuka: di desktop panggung menyempit sendiri, di mobile
   (panel melayang di atas panggung) presentasi menyempit sebesar lebar
   panel yang menimpa, jadi tidak tertutup panel. Buka/ciut panel
   memicu hitung ulang sampai transisi panel menetap.
2. **Pilihan ukuran Penuh/Sedang/Kecil** sebagai segmented control di
   bilah presentasi (label pendek Bahasa Indonesia). Pilihan tersimpan
   per pengguna di localStorage (`hs_share_size_<id>`, pola yang sama
   dengan keadaan strip peserta) dan dipakai lagi pada presentasi
   berikutnya; pengguna tanpa pilihan tersimpan mulai dari Penuh.
3. **Penuh** hampir memenuhi area bebas dengan proporsi sumber utuh
   (`object-fit: contain`, tidak kepotong) dan terkunci fixed di tempat
   tetap, tidak bisa digeser (keputusan Tiffany dipertahankan).
   **Sedang** di tengah area bebas, fixed juga, tidak menutupi panel
   kanan. **Kecil** panel melayang bebas diseret/diubah ukuran seperti
   sebelumnya, dijepit agar tidak tertutup panel kanan; strip peserta
   kembali ke posisi normal di atas.
4. **Presentasi berakhir** → kelas tata letak presentasi, strip sisi/
   bawah, dan inset panel dibersihkan; kembali ke kantor 3D normal
   tanpa sisa layout.
5. **PiP dan badge REC + tombol Simpan** tetap di bilah/strip dan
   terjangkau di semua ukuran (badge REC ikut strip sisi/bawah dan
   membungkus rapi di ruang sempit).
6. **Viewport sempit:** strip peserta pindah ke bawah presentasi,
   presentasi menyesuaikan, bilah judul membungkus sehingga tombol
   Penuh/Sedang/Kecil, PiP, dan Berhenti tetap terjangkau.
7. **Presenter sendiri** tetap mulai sebagai pratinjau Kecil agar bisa
   berjalan (tidak dipaksa Penuh), pilihan ukuran tersimpan tidak
   ditimpa, dan Penuh/Sedang tetap bisa dipilih manual.

Constraint kamera (`getUserMedia` di `media.js`) tidak disentuh,
backend tidak diubah, dan tidak ada data yang dihapus.

### Hasil tes

Server uji lokal data sementara terpisah (port 8799, `GR_DATA_DIR` di
folder Temp, mode dev email; bukan data produksi/kantor):

- `cd frontend && npm run build` lolos.
- `node scripts/smoke.mjs http://127.0.0.1:8799 kode-lokal-uji --tour`
  **SEMUA PEMERIKSAAN LOLOS**.
- `node frontend/scripts/ui-check.mjs …` **SEMUA PEMERIKSAAN UI LOLOS**
  (100 ✔, 0 ✘), termasuk cek baru: bawaan penonton Penuh dengan tombol
  Penuh/Sedang/Kecil; Penuh area lebar 1100 px dengan strip di sisi
  kanan; Sedang lebih kecil di tengah + tersimpan per pengguna; panel
  kanan terbuka → presentasi menyempit (tepi kanan 768 ≤ 940) dan
  melebar lagi saat panel diciutkan; Kecil melayang bebas; viewport
  sempit 390×700 → strip di bawah tidak menutupi presentasi; pilihan
  ukuran bertahan untuk pengguna yang sama dan tidak bocor ke pengguna
  lain; PiP + REC Simpan terjangkau di semua ukuran; presentasi
  berakhir bersih tanpa sisa layout; layar sendiri mulai Kecil tanpa
  menimpa pilihan tersimpan dan bisa dipilih Penuh manual.
- `node frontend/scripts/scene-check.mjs …` lolos (kantor 1003 mesh,
  avatar, kendaraan OK).
- `node frontend/scripts/game-check.mjs …` **SEMUA PEMERIKSAAN KLIEN
  LOLOS** (92 ✔, 0 ✘), termasuk presentasi penonton Penuh terkunci,
  Kecil bebas digeser, Sedang dan Penuh terkunci lagi di klien asli.

### Cara menjalankan / deploy

Di server kantor seperti biasa (tab terbuka auto-refresh versi):

```bash
git pull
docker compose up -d --build
```

Jangan `docker compose down -v` (volume data kantor). Tidak ada
migrasi baru; ukuran presentasi tersimpan di browser masing-masing
pengguna.

### Checklist manual untuk Mada / Ci Ame (setelah deploy)

- [ ] Teman share screen → presentasi tampil Penuh, peserta jadi strip
  kecil di kanan; coba Sedang lalu Kecil (Kecil bisa diseret), muat
  ulang halaman → ukuran terakhir dipakai lagi.
- [ ] Saat presentasi Penuh, buka panel Chat/Orang → presentasi
  menyempit, tidak tertutup panel; ciutkan panel → melebar lagi.
- [ ] Share screen sendiri → mulai sebagai pratinjau Kecil dan tetap
  bisa berjalan; pilih Penuh manual bila ingin melihat layar sendiri
  besar.
- [ ] Di HP / jendela sempit: strip peserta di bawah presentasi,
  tombol Penuh/Sedang/Kecil + PiP tetap terjangkau; buka panel chat →
  presentasi menyempit, tidak tertutup panel.
- [ ] Rekam saat presentasi (badge REC + Simpan terlihat di semua
  ukuran) dan coba PiP dari ukuran Penuh/Sedang/Kecil.

### Belum terverifikasi

- Visual browser sungguhan (tanpa browser automation): kerapian strip
  sisi/bawah, bilah yang membungkus di jendela sangat sempit, dan rasa
  transisi saat panel kanan dibuka/diciutkan perlu dilihat Mada/Ci Ame
  lewat checklist di atas.
- Share screen dua orang sungguhan dengan aspek sumber ekstrem
  (ultrawide/portrait) belum dicoba; geometri dibuktikan tes DOM
  tiruan dengan aspek 16:9 dan hitungan contain yang sama seperti
  sebelumnya.
