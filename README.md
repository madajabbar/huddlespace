# HuddleSpace

Kantor virtual 3D untuk teman-teman kantor: avatar chibi berjalan di kantor city-pop hangat, dengan meja personal space yang bisa di-claim, ruang meeting, pantry, sudut game, dan chat yang tercakup space.

**Nama ruang bisa diganti admin.** HuddleSpace adalah nama bawaan. Admin bisa menggantinya (mis. jadi nama tim atau kantornya) lewat tombol 🛠️ Admin di toolbar → *Nama ruang*. Nama itu tampil di judul tab, layar masuk, header, sambutan, toa, neon di dinding kantor, dan awalan nama file rekaman. Perubahan langsung berlaku untuk semua yang sedang online, tersimpan di database (bertahan saat server restart), dan tercatat di log audit. Batasnya: tidak kosong, maks 40 karakter, teks satu baris.

- **Backend:** Rust (Axum + Tokio), SQLite lokal, WebSocket untuk presence, gerak, chat, dan claim meja.
- **Frontend:** Vite + JavaScript + Three.js. Hasil build disajikan backend: satu proses, satu port.

> Status: Tahap 1–4 selesai. Itu mencakup fondasi ruang; suara/video/share/record; game, boxing, loncat, dan toa; serta auth email OTP, HTTPS lokal, Docker, dan `start.bat`. Lihat `LAPORAN.md` untuk hasil tes dan checklist manual.
>
> **Mau langsung deploy di laptop kantor?** Lihat [Deploy dengan Docker](#deploy-dengan-docker-laptop-kantor) atau [Tanpa Docker: start.bat](#tanpa-docker-startbat).

## Struktur

```
backend/   Server Rust (src/: app, auth, db, hub, space, world, ...; tests/)
frontend/  Vite + Three.js (src/: game, controls, collision, scene/, ui/)
shared/    world.json — definisi denah (satu sumber kebenaran untuk server & klien)
scripts/   uji asap (smoke*.mjs), gen-cert.bat, buka-firewall.bat
data/      Database SQLite, backup, foto wajah, sertifikat (dibuat otomatis, tidak di-commit)
Dockerfile, docker-compose.yml, start.bat   deploy laptop kantor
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

Buka `http://localhost:8788`. Daftar memakai kode undangan dari `.env` dan email; masukkan kode OTP 6 digit yang dikirim ke email (tanpa `RESEND_API_KEY`, kode ada di log server). **Akun pertama yang diaktifkan menjadi admin.**

Saat mengembangkan frontend: jalankan backend seperti di atas, lalu `cd frontend && npm run dev`, dan buka `http://localhost:5173` (API & WebSocket diteruskan ke 8788).

> Mode HTTP: mic/kamera/share screen di browser hanya bekerja di `localhost` atau HTTPS. Untuk teman di LAN, nyalakan HTTPS lokal (lihat [HTTPS lokal](#https-lokal-wajib-untuk-mic-kamera-share-dari-laptop-teman)).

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
| `GR_TLS_AUTO` | `0` | `1` = HTTPS dengan sertifikat lokal otomatis di `data/certs/` (selalu `1` di Docker) |
| `GR_TLS_HOSTS` | *(kosong)* | IP/nama laptop kantor untuk sertifikat, dipisah koma, mis. `192.168.1.20,laptop-kantor`. Wajib di Docker |
| `GR_TLS_CERT`, `GR_TLS_KEY` | *(kosong)* | Pakai sertifikat sendiri (PEM) sebagai ganti `GR_TLS_AUTO` |
| `RESEND_API_KEY` | *(kosong)* | Kunci API Resend untuk email OTP. Kosong = **mode dev**: email tidak dikirim, kode OTP dicatat di log server |
| `RESEND_FROM` | `HuddleSpace <onboarding@resend.dev>` | Alamat pengirim, harus dari domain yang sudah diverifikasi di Resend |
| `GR_OTP_IP_LIMIT` | `20` | Maks permintaan kode OTP per IP per jam |
| `GR_TRUST_PROXY` | `0` | `1` hanya bila di belakang reverse proxy milikmu sendiri (percayai `X-Forwarded-For`) |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI` | *(kosong)* | SSO Google. Ketiganya harus terisi; kosong salah satu = tombol "Masuk dengan Google" tidak tampil. Lihat "SSO Google" di bawah |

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
| Lambai / Joget | G / Z (lambaian hanya untuk orang di space yang sama; mereka dapat popup + bunyi "ting" lembut) |
| Kembali ke meja sendiri | Tombol 🪑 Ke Meja di toolbar atau Ctrl+D (jalan otomatis ke meja claim-mu lalu langsung duduk di kursinya; bila kursi dipakai orang lain, berhenti di dekat meja dan diberi tahu pemakainya; belum claim ada petunjuk cara claim) |
| Colek | Klik avatar/nama orang → Colek (penerima dapat popup pojok kiri bawah + bunyi dua nada dan tetap di tempat; PENGIRIM yang berjalan otomatis menyamperin penerima — WASD/klik membatalkan. Samperin dilewati dengan toast bila penerima di ruangan terkunci atau sedang presentasi di podium; pintu terkunci tidak ditembus) |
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
- **Report kehadiran harian** (toolbar → Admin → *Report kehadiran harian*, khusus admin): pilih rentang tanggal, lihat per akun per hari (Asia/Jakarta) total durasi terhubung di ruang sejak masuk setelah login sampai terputus/logout, jam masuk pertama, jam keluar terakhir, dan detail tiap sesi; unduh sebagai **CSV** atau **JSON**. Sesi melewati tengah malam dipecah per hari, sesi yang masih berjalan ditandai *berjalan*. Pencatatan dimulai sejak fitur ini terpasang — hari sebelumnya kosong bukan berarti tidak hadir.

## Suara, video, share screen, record

- **Mesh WebRTC per space:** tiap orang tersambung langsung ke orang lain di space yang sama. Server hanya meneruskan sinyal antar dua orang yang memang terhubung, jadi tidak ada cara menyambung ke space lain. Video nyaman sekitar 8–12 kamera dalam satu ruangan, suara belasan–20-an orang per space, dan total penghuni online bisa puluhan selama tersebar di banyak space (tidak ada batas keras jumlah akun online di kode). Untuk grup besar dalam satu ruangan, kelas `frontend/src/media.js` bisa diganti SFU tanpa mengubah aturan space di server. Panel peserta (mic/kamera) di atas bisa diciutkan lewat tombol **👥 Sembunyikan peserta** — indikator siapa yang bicara tetap tampil — dan panel tombol gerak WASD kiri bawah bisa disembunyikan lewat tombol **⌨️ Sembunyikan**; kedua pilihan tersimpan per pengguna.
- **Mic/kamera/share butuh HTTPS atau `localhost`.** Lewat HTTP dari komputer lain, orang tetap bisa mendengar & menonton tapi tidak bisa menyalakan perangkat. HTTPS lokal dibuat di Tahap 4.
- **Share screen:** satu presenter per space (ruangan/meja). Panel yang **diperbesar terkunci di tempat tetap** (fixed di tengah area bebas, proporsi mengikuti layar sumber, tidak bisa digeser dan tidak bergeser saat panel lain dibuka); **Perkecil** untuk panel kecil yang bebas diseret/diubah ukurannya, **Perbesar** untuk kembali terkunci. PiP tetap tersedia. Berhenti otomatis bila presenter pindah space.
- **Record:** tombol Record merekam apa yang diterima browser perekam di space itu (layar yang dibagikan/kamera peserta + campuran semua suara) ke file **WebM yang diunduh di komputer perekam**. Kualitasnya mengikuti sumber sampai **1080p** (sumber di atas 720p tidak diturunkan ke 720p), 30 fps, bitrate video ±8 Mbps, VP9 bila didukung (fallback VP8) — file hasil rekaman jadi lebih besar dari sebelumnya (perkiraan ±60 MB per menit pada 8 Mbps). Tidak ada yang diunggah ke server. Semua orang di space melihat tanda **REC**, dan nameplate perekam menampilkan 🔴REC. Batasan: rekaman ditahan di memori browser sampai dihentikan (rekaman sangat panjang memakan RAM), tab yang disembunyikan memperlambat gambar, hanya merekam space perekam sendiri, dan berhenti otomatis bila perekam pindah space. Mulai/berhenti merekam tercatat di log audit.

## Kunci ruangan

Ruangan berpintu bisa dikunci dari dalam (**L** atau tombol Kunci). Pintu ruangan terkunci padat bagi orang luar (ditolak juga oleh server). Badge 🔒 tampil di pintu dan minimap. Orang luar mengetuk (**K**), semua penghuni menerima notifikasi dan siapa pun di dalam bisa membuka. Ruangan yang kosong terbuka otomatis. Admin bisa membuka paksa dari panel Admin. Semua kunci/buka/buka paksa tercatat di log audit (bisa dilihat di panel Admin).

## Kendaraan, duduk, gerakan, foto wajah

- **Kendaraan:** 4 sepeda dan 2 mobil kecil terparkir dekat Lounge dan area terbuka. Satu pengemudi per kendaraan, lebih cepat dari lari, tetap kena tabrakan, tidak bisa masuk ruangan berpintu atau personal space meja orang lain. Kendaraan tetap di tempat terakhir ditinggal (posisi disimpan di memori server, kembali ke parkiran saat server di-restart).
- **Duduk:** kursi, bangku, sofa, beanbag, dan kursi bar. Satu kursi satu orang, pose menghadap arah kursi.
- **Foto wajah:** panel Avatar → Foto wajah → Unggah. Foto dipotong persegi (geser/zoom) dan dikompres di browser jadi JPEG 256×256 lalu dipakai sebagai wajah avatar. Server menerima maks 2 MB, hanya JPG/PNG (dicek dari isi file), dan menyimpannya di `data/photos/`. Foto hanya bisa diambil oleh pengguna yang login. Saat diganti/dihapus, file lama **dipindah** ke `data/photos/removed/` (tidak disajikan lagi, tidak dihapus program); operator boleh mengosongkan folder itu.

- **Avatar 3D GLB/VRM:** panel Avatar → Avatar 3D (GLB/VRM) → Unggah model 3D. File `.glb`/`.vrm` maks 50 MB, divalidasi dari tanda `glTF` di server (bukan hanya ekstensi). Server memperkecil tekstur tertanam ke maks 1024 px dan mengode ulang sebelum disajikan; ukuran sebelum/sesudah ditampilkan di panel. Model menggantikan badan chibi/gambar (tinggi dinormalisasi, arah hadap mengikuti gerak, nama/status/indikator ngomong tetap di atasnya) dan memakai animasi idle/walk/run bawaan model bila ada. Tersimpan per akun di `data/model-avatars/`; model lama dipindah ke `data/model-avatars/removed/`, tidak dihapus program. Batas server: maks 1,5 juta segitiga; kompresi Draco/KTX2/meshopt belum didukung (ekspor ulang tanpa kompresi itu).

## Game, boxing, loncat, toa

- **Sudut Game:** masuk ruangan, klik 🎮 Game, buat atau gabung sesi. **Duel Refleks** (2–8 orang, 5 ronde): tekan secepatnya setelah aba-aba "SEKARANG!"; curi start = gugur di ronde itu. **Ular Tangga** (2–4 orang): dadu dari server, lewat 100 memantul mundur, giliran yang didiamkan 30 detik dilempar otomatis. Keluar dari Sudut Game = keluar dari sesi.
- **Arena Boxing:** ring di sebelah kiri Sudut Game. Hanya di dalam ring ada pukulan; ada HP, tangkis, KO 3 detik, dan skor per sesi ring. Keluar ring = HP pulih.
- **Loncat:** Spasi. Double jump bisa melewati meja (termasuk meja orang lain), tapi dinding, kaca, pintu terkunci, dan tali ring tetap padat. Mendarat di atas meja atau di dalam meja tertutup milik orang lain akan didorong keluar oleh server.
- **Toa:** pengumuman teks ke semua layar. Suara pengumum (bila mic menyala) terdengar semua orang selama toa aktif. Maks 30 detik, satu toa sekaligus, jeda 60 detik per orang. Admin bisa mematikan toa orang lain. Semua pengumuman tercatat di log audit. Pengumuman suara sekantor dimulai dengan naik ke podium Area Presentasi (panggung cokelat di sisi kiri denah) lalu memakai kartu aksi yang muncul.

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
node frontend/scripts/auth-check.mjs http://localhost:8788 <kode>   # Tahap 4: layar daftar/OTP/lupa password/email (main.js asli)
```

Semua cek di atas berjalan di terminal tanpa browser. Gambar 3D, suara/video nyata, dan WebRTC antar browser sungguhan tetap perlu checklist manual (lihat `LAPORAN.md`).

Server uji untuk skrip di atas harus berjalan dalam **mode dev email** (tanpa `RESEND_API_KEY`) dengan `GR_DEV_EXPOSE_OTP=1` supaya skrip bisa membaca kode OTP, dan sebaiknya `GR_OTP_IP_LIMIT=1000` (semua akun uji dari satu IP). **Jangan pernah** menyalakan `GR_DEV_EXPOSE_OTP` di server kantor. Contoh (PowerShell):

```powershell
$env:GR_DATA_DIR="$env:TEMP\gr-uji"; $env:GR_PORT="8791"; $env:GR_DEV_EXPOSE_OTP="1"; $env:GR_OTP_IP_LIMIT="1000"; $env:RESEND_API_KEY=""
cargo run --manifest-path backend/Cargo.toml
```

Catatan: uji asap dan cek yang memakai server **membuat akun uji** (`smk_…`) di database server yang dituju. Jalankan terhadap server dengan `GR_DATA_DIR` terpisah (mis. folder sementara), bukan database kantor.

## Akun & email (OTP)

- **Daftar:** kode undangan, username, nama, email, dan password. Server mengirim kode 6 digit ke email lewat [Resend](https://resend.com), dan akun baru aktif setelah kode benar dimasukkan. Kode berlaku 10 menit, maks 5 kali salah (setelah itu minta kode baru), dan kirim ulang ada jeda 60 detik.
- **Lupa password:** tautan "Lupa password?" di layar Masuk, lalu masukkan email, kode, dan password baru. Jawaban server sama untuk email terdaftar maupun tidak. Kode reset sekali pakai, berlaku 10 menit, dan semua sesi lama akun itu dicabut setelah reset.
- **Akun lama tanpa email** (dibuat sebelum Tahap 4) tetap bisa login. Setelah masuk, akun itu diminta melengkapi email (bisa "Nanti saja"). Email juga bisa diganti lewat **Avatar → 📧 Email akun**.
- **Batas laju:** maks 5 kode per email per jam, `GR_OTP_IP_LIMIT` permintaan kode per IP per jam, dan 30 percobaan kode per IP per 10 menit.
- **Mengisi `RESEND_API_KEY`:**
  1. Buat akun di resend.com, verifikasi domain kantor (Domains → Add), lalu buat API key (API Keys → Create, izin *Sending access*).
  2. Di `.env` isi `RESEND_API_KEY=re_…` dan `RESEND_FROM=HuddleSpace <kantor@domainmu.com>`.
  3. Restart server. Log tidak lagi menampilkan "MODE DEV".
  4. Jangan pernah commit `.env`.
- **SSO Google** (opsional, untuk email kantor Google Workspace): tombol **Masuk dengan Google** tampil di landing + layar masuk hanya bila `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, dan `GOOGLE_REDIRECT_URI` terisi di `.env` server. Login Google yang sah menggantikan password + OTP untuk sesi itu; jalur password + OTP tetap tersedia. Whitelist domain email dari panel admin tetap ditegakkan server untuk akun Google (di luar daftar = ditolak). Akun lama dengan email yang sama tersambung ke akun yang sama (tidak dobel). Akun Google yang belum terdaftar wajib memasukkan kode undangan kantor dulu sebelum akun dibuat; username diambil dari bagian lokal email (tabrakan diberi suffix angka), nama tampilan dari Google. Pengguna pertama tetap admin; akun Google baru tidak otomatis admin.
  1. Di [Google Cloud Console](https://console.cloud.google.com/) buat/pilih project, lalu **APIs & Services -> OAuth consent screen**: pilih **Internal** bila email kantor satu Google Workspace (hanya akun Workspace kantor yang bisa lewat layar persetujuan), isi nama aplikasi `HuddleSpace` dan email dukungan, simpan. Scope bawaan `openid`, `email`, `profile` cukup; tidak perlu scope sensitif.
  2. **APIs & Services -> Credentials -> Create credentials -> OAuth client ID**: jenis aplikasi **Web application**, nama bebas (mis. `HuddleSpace kantor`). Authorized JavaScript origins boleh dikosongkan. **Authorized redirect URIs** isi persis satu baris: `https://huddlespace.drife.delivery/api/auth/google/callback` (harus sama persis dengan `GOOGLE_REDIRECT_URI`, tanpa garis miring di akhir). Untuk pengembangan lokal tambahkan juga `http://localhost:8788/api/auth/google/callback` sebagai baris kedua.
  3. Salin Client ID + Client secret ke `.env` server (jangan commit, jangan kirim lewat chat):
     ```
     GOOGLE_CLIENT_ID=<client-id-dari-google>
     GOOGLE_CLIENT_SECRET=<client-secret-dari-google>
     GOOGLE_REDIRECT_URI=https://huddlespace.drife.delivery/api/auth/google/callback
     ```
  4. Restart/redeploy server. Buka halaman masuk: tombol **Masuk dengan Google** harus tampil. Coba dengan email kantor, lalu dengan email di luar whitelist domain (harus ditolak bila whitelist terisi).
- **Mode dev** (tanpa API key): layar daftar menampilkan catatan mode dev, dan kode muncul di log server seperti `[MODE DEV] Email ke a@b.c — Kode verifikasi akun HuddleSpace: kode OTP 123456`. Di Docker, lihat dengan `docker compose logs -f`.

## HTTPS lokal (wajib untuk mic, kamera, share dari laptop teman)

Browser hanya mengizinkan mic, kamera, dan share screen di `https://` (atau `localhost`). Server bisa membuat **CA lokal** sendiri dan sertifikat untuk IP laptop kantor. Teman cukup **mempercayai `ca.crt` sekali**.

1. Cari IP LAN laptop kantor: `ipconfig` → "IPv4 Address" Wi-Fi/Ethernet, mis. `192.168.1.20`. Sebaiknya minta IP tetap (reservasi DHCP) di router supaya IP-nya tidak berubah.
2. Di `.env`: `GR_TLS_AUTO=1` dan `GR_TLS_HOSTS=192.168.1.20` (boleh tambah nama komputer, dipisah koma).
3. Jalankan server. Sertifikat dibuat otomatis di `data/certs/`. Tanpa Docker bisa juga lewat `scripts\gen-cert.bat` (`--force` = buat ulang).
   - `ca.crt` → **dibagikan ke teman** (aman dibagi).
   - `ca.key`, `server.key` → **rahasia**, jangan dibagikan atau di-commit.
   - Di Docker, ambil `ca.crt` dengan: `docker compose cp gather:/app/data/certs/ca.crt .`
4. Bila IP berubah, ganti `GR_TLS_HOSTS` lalu restart. Sertifikat server dibuat ulang dengan CA yang sama, jadi teman **tidak** perlu mempercayai ulang.

**Mempercayai `ca.crt` di laptop teman:**

- **Windows:**
  1. Klik dua kali `ca.crt` → *Install Certificate…* → *Current User* → *Place all certificates in the following store* → *Browse* → **Trusted Root Certification Authorities** → *Finish* → *Yes*.
  2. Tutup semua jendela Chrome/Edge lalu buka lagi.
  3. Cara cepat lewat PowerShell: `Import-Certificate -FilePath .\ca.crt -CertStoreLocation Cert:\CurrentUser\Root`
- **macOS:**
  1. Klik dua kali `ca.crt` (masuk ke Keychain Access, keychain *login*).
  2. Cari "HuddleSpace CA lokal" (sertifikat yang dibuat sebelum ganti nama: "HuddleSpace CA lokal"), klik dua kali → *Trust* → *When using this certificate*: **Always Trust**.
  3. Tutup jendela, masukkan password Mac, lalu restart browser.
  4. Lewat Terminal: `sudo security add-trusted-cert -d -r trustRoot -k /Library/Keychains/System.keychain ca.crt`
- **Firefox** memakai daftar sertifikat sendiri: Settings → Privacy & Security → Certificates → *View Certificates* → *Authorities* → *Import* → centang "Trust this CA to identify websites". Alternatifnya, di `about:config` set `security.enterprise_roots.enabled` = `true`.
- **HP Android/iPhone:** kirim `ca.crt` ke HP lalu pasang sebagai sertifikat CA. iPhone: setelah dipasang, aktifkan di Settings → General → About → *Certificate Trust Settings*.

Setelah itu teman membuka **`https://192.168.1.20:8788`** (IP laptop kantor). Gembok muncul tanpa peringatan.

**Firewall laptop kantor (Windows):**

1. Klik kanan `scripts\buka-firewall.bat` → *Run as administrator*. Ini membuka TCP 8788 untuk jaringan *Private*.
2. Pastikan jaringan Wi-Fi kantor di Windows bertipe **Private** (Settings → Network → properti Wi-Fi).
3. Docker Desktop di Windows biasanya sudah membuat aturannya sendiri saat port dipublikasikan.
4. Untuk menghapus aturan nanti: `netsh advfirewall firewall delete rule name="HuddleSpace 8788"` (aturan dari sebelum ganti nama: `name="HuddleSpace 8788"`).

## Deploy dengan Docker (laptop kantor)

**Prasyarat:**

- Windows 10/11 atau macOS: [Docker Desktop](https://www.docker.com/products/docker-desktop/). Di Windows pakai backend WSL 2 dan pastikan Docker Desktop berjalan (ikon paus di tray).
- Linux: Docker Engine + plugin compose.
- Cek dengan `docker compose version`.

**Pertama kali:**

```powershell
cd Gather-Rust              # folder proyek (nama folder lama dipertahankan, lihat catatan volume di bawah)
copy .env.example .env      # macOS/Linux: cp .env.example .env
# Edit .env:
#   GR_INVITE_CODE=kode-rahasia-kantor
#   GR_TLS_HOSTS=192.168.1.20          (IP LAN laptop kantor)
#   RESEND_API_KEY=re_...  RESEND_FROM=HuddleSpace <kantor@domainmu.com>   (boleh kosong = mode dev)
docker compose up -d --build   # build image (pertama kali ±5–15 menit) lalu jalan di latar
docker compose ps              # STATUS harus "healthy" setelah ±20 detik
docker compose logs -f         # log server (Ctrl+C untuk keluar dari log, server tetap jalan)
docker compose cp gather:/app/data/certs/ca.crt .   # ambil ca.crt untuk dibagikan
```

Bagikan ke teman: alamat **`https://<IP-laptop-kantor>:8788`**, file **`ca.crt`** + langkah "Mempercayai ca.crt" di atas, dan **kode undangan**.

| Keperluan | Perintah |
|---|---|
| Berhenti | `docker compose down` (data tetap di volume `gather-data`) |
| Jalan lagi | `docker compose up -d` |
| Update ke versi baru | `git pull` (atau salin folder baru), lalu `docker compose up -d --build` |
| Restart (mis. setelah ubah `.env`) | `docker compose up -d` (compose membuat ulang container bila `.env` berubah) atau `docker compose restart` |
| Log | `docker compose logs -f --tail 200` |
| Backup database (aman saat jalan) | `docker compose exec gather gather-rust backup` → file di `/app/data/backups/` |
| Salin semua data ke laptop | `docker compose cp gather:/app/data ./backup-data` (database, backup, foto, sertifikat) |
| Ganti kode undangan | ubah `GR_INVITE_CODE` di `.env` → `docker compose up -d` |

Container otomatis jalan lagi setelah laptop restart (`restart: unless-stopped`, selama Docker Desktop diset "Start when you sign in"). Data ada di volume Docker `gather-data` (nama warisan dari sebelum ganti nama, sengaja tidak diganti; Docker menambahkan nama folder proyek di depannya, jadi jalankan compose dari folder yang sama seperti sebelumnya), jadi `docker compose down` **tidak** menghapus data. **Jangan** memakai `docker compose down -v` atau `docker volume rm`, karena itu menghapus database.

## Tanpa Docker: start.bat

Prasyarat: [Rust](https://rustup.rs) (stable, MSVC) dan [Node.js LTS](https://nodejs.org).

1. Klik dua kali **`start.bat`**.
   - Pertama kali, `start.bat` membuat `.env` dari contoh dan membukanya di Notepad. Isi kode undangan (dan `GR_TLS_AUTO=1` + `GR_TLS_HOSTS` untuk HTTPS), simpan, lalu jalankan `start.bat` lagi.
2. `start.bat` membangun frontend (sekali), lalu menjalankan server release. Tutup jendelanya untuk berhenti.
3. Backup database: `cargo run --release --manifest-path backend\Cargo.toml -- backup`, atau cukup salin folder `data\` saat server mati.

## Troubleshooting

- **Mic/kamera/share tidak nyala di laptop teman → hampir pasti bukan HTTPS.**
  - Pastikan alamat diawali `https://` dan tidak ada peringatan sertifikat (gembok normal).
  - Bila muncul "Not secure" atau peringatan: `ca.crt` belum dipercayai, browser belum direstart, atau IP yang dibuka tidak ada di `GR_TLS_HOSTS`. Tambahkan IP itu, restart server, lalu buka ulang.
  - Cek juga izin mic di ikon gembok browser.
- **Teman tidak bisa membuka sama sekali:**
  - Cek firewall (lihat di atas), pastikan satu jaringan Wi-Fi/LAN, dan pastikan `GR_HOST=0.0.0.0`.
  - Coba `https://<ip>:8788/api/health` dari HP di Wi-Fi yang sama. Jaringan tamu/guest sering memblokir antar-perangkat.
- **Kode OTP tidak sampai:**
  - Cek folder spam.
  - Cek log server untuk "Resend menolak", lalu cek API key dan `RESEND_FROM`: domain harus terverifikasi di Resend.
  - Tanpa API key, kode ada di log (mode dev).
- **"terlalu banyak permintaan"** = batas laju OTP. Tunggu sesuai pesan (maks 1 jam).
- **`docker compose ps` tidak healthy:** lihat `docker compose logs`. Biasanya `.env` belum ada atau port 8788 dipakai program lain (ganti bagian kiri `ports`, mis. `"9443:8788"`, lalu bagikan port itu).
- **Suara antar laptop putus padahal HTTPS benar:** jaringan memblokir koneksi langsung. Isi `GR_STUN_URLS`/`GR_TURN_*`.

## Data & keamanan

- Password di-hash dengan argon2id. Token sesi acak, dan yang disimpan hanya hash SHA-256-nya. Cookie `HttpOnly`, `SameSite=Lax`, `Secure` saat HTTPS.
- Migrasi hanya aditif:
  - Tahap 2 menambah kolom `users.photo`.
  - Tahap 4 menambah `users.email`, `email_verified_at`, `pending`, dan tabel `email_codes`.
  - File database di-backup ke `data/backups/` sebelum migrasi baru diterapkan pada database yang sudah ada.
- Kode OTP disimpan sebagai hash (terikat ke akun + tujuan), bukan teks asli. Kode lama ditandai `superseded_at`/`used_at`, tidak dihapus.
- Tidak ada penghapusan data: logout dan lepas claim hanya **menandai** baris (`revoked_at` / `released_at`).

## Fitur utama

- Kantor virtual 3D city-pop: avatar berjalan (WASD/panah/klik/joystick), proximity space — suara, video, share screen, dan chat hanya menjangkau orang di space yang sama.
- WebRTC mesh per space untuk mic, kamera, dan berbagi layar; record WebM dari browser presenter dengan badge REC untuk penghuni space.
- Claim meja personal (terbuka/tertutup, ketuk pemilik), kunci ruangan dari dalam + ketuk pintu, admin bisa membuka paksa (tercatat log audit).
- Sudut game (Duel Refleks, Ular Tangga), boxing di ring arena, sepeda dan mobil kecil, duduk, emote, joget, backflip, avatar dari foto.
- Toa pengumuman sekantor dengan cooldown dan log audit.
- Landing page sebelum login; nama ruang bisa diganti admin.
- **OTP email wajib**: daftar dan masuk sama-sama wajib verifikasi kode OTP yang dikirim ke email (lewat Resend; tanpa API key, mode dev mencatat kode di log server). Tanpa OTP, tidak bisa masuk.
- **Whitelist domain email oleh admin**: admin mengatur domain email mana saja yang boleh daftar dan masuk (mis. domain kantor). Kosong = semua domain boleh. Ditegakkan server.
- Admin bisa memberi/mencabut admin ke pengguna lain (admin terakhir tidak bisa mencabut dirinya).
- **Report kehadiran harian** untuk admin: rentang tanggal pilihan, per akun per hari (total durasi, masuk pertama, keluar terakhir, detail sesi), unduh CSV/JSON.

## Lisensi

HuddleSpace adalah perangkat lunak bebas: kamu boleh menyebarluaskan dan/atau memodifikasinya di bawah ketentuan **GNU Affero General Public License versi 3.0 (AGPL-3.0)** sebagaimana diterbitkan Free Software Foundation. Teks lisensi lengkap ada di file [LICENSE](LICENSE).

Artinya, antara lain: turunan yang kamu sebarkan — termasuk yang kamu jalankan sebagai layanan jaringan untuk orang lain — wajib terbuka juga di bawah lisensi yang sama. Program ini disediakan **tanpa garansi apa pun**, sejauh diizinkan hukum yang berlaku.
