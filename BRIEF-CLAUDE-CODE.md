# Brief Claude Code — Gather Rust

Kamu membangun **Gather Rust**: aplikasi ruang virtual 3D semacam Gather untuk teman-teman kantor Mada. Backend **Rust**, frontend web 3D. Aplikasi ini akan di-deploy di **laptop kantor Mada (Windows)** dan diakses teman-temannya lewat browser di jaringan lokal.

Folder proyek: `D:\Code\Vibes Coding\Gather-Rust` (folder ini). Semua pekerjaan hanya di folder ini. Jangan menyentuh proyek lain.

Desain sudah disetujui Mada lewat mockup interaktif "Mockup Gather Rust": kantor virtual 3D city-pop hangat (Open Space dengan meja-meja, Ruang Meeting kaca, Pantry, Bilik Fokus, sudut game), avatar chibi yang berjalan, panel kanan berisi chat/daftar orang yang bisa diciutkan, toolbar Mic/Kamera/Share/Record/Wave/Emote. Ikuti arah visual itu: hangat, kayu-kuningan, neon lembut, jendela kota malam. Bukan dark sci-fi HUD, bukan Apple-clean yang membosankan.

## Stack terkunci

- Backend: Rust + Axum + Tokio. WebSocket untuk presence, gerak, chat, signaling WebRTC, dan state game.
- Database: SQLite lokal (file di folder `data/`), migrasi otomatis saat start.
- Frontend: Vite + JavaScript + Three.js. Build frontend disajikan oleh backend Rust (satu proses, satu port) supaya deploy di laptop kantor sederhana: jalankan satu exe, teman-teman membuka alamatnya di browser.
- Auth: akun lokal sederhana (username + password, hash argon2), registrasi dikunci kode undangan dari konfigurasi, sesi cookie httpOnly. Pengguna pertama yang terdaftar menjadi admin.
- Konfigurasi lewat file `.env` / variabel lingkungan dengan `.env.example` yang aman: port, host bind, kode undangan, STUN/TURN opsional, path sertifikat TLS. Tidak ada secret asli di repo.

## Deploy di laptop kantor (penting)

- Server bind ke `0.0.0.0` pada port yang bisa dikonfigurasi (default 8788), supaya teman-teman di LAN yang sama bisa membuka `https://<IP-laptop-kantor>:8788`.
- **Share screen, kamera, dan mikrofon di browser hanya bekerja di secure context (HTTPS atau localhost).** Karena itu server harus mendukung TLS: sediakan mode HTTPS dengan sertifikat lokal. Buat skrip/dokumentasi untuk membuat sertifikat self-signed untuk IP/hostname laptop kantor (mis. dengan mkcert atau rcgen) dan cara teman-teman mempercayainya sekali di laptop masing-masing. Mode HTTP tetap boleh untuk pengembangan lokal, dengan peringatan jelas bahwa mic/kamera/share tidak akan jalan di HTTP dari komputer lain.
- README harus berisi langkah deploy persis untuk laptop kantor Windows: build, membuat sertifikat, membuka firewall port, menjalankan server, alamat yang dibagikan ke teman, dan cara mengganti kode undangan.
- Sediakan `start.bat` (atau sejenisnya) untuk menjalankan server sekali klik di Windows.

## Model space (inti produk, jangan disederhanakan)

Audio, video, share screen, dan chat **tidak pernah** menyambung ke semua orang sekaligus. Koneksi selalu dibatasi space:

1. **Personal space** — tiap meja di Open Space adalah zona privat (karpet bergaris putus-putus berlabel PERSONAL SPACE). Hanya orang yang berada di meja yang sama yang saling terhubung. Duduk/berdiri di mejamu sendiri tidak menghubungkanmu ke siapa pun sampai ada yang masuk ke space mejamu.
2. **Ruangan bersama** — buat yang banyak supaya enak dipakai bareng-bareng, minimal: Ruang Meeting Besar (kaca), Ruang Meeting Kecil, dua Bilik Fokus, Pantry, Lounge/sofa santai, Sudut Game, Area Presentasi (panggung kecil untuk share screen ke penghuni areanya), dan Ruang Santai. Hanya penghuni ruangan/area itu yang saling mendengar/melihat; orang di luar tidak mendengar obrolan di dalam, dan sebaliknya. Tiap ruangan bersama bisa dikunci seperti aturan kunci ruangan di bawah (kecuali area terbuka seperti Lounge/Area Presentasi bila memang dirancang tanpa pintu — tandai jelas di UI mana yang bisa dikunci).
3. **Area terbuka** — di luar zona di atas, hanya orang yang berdekatan (radius proximity) yang terhubung; tile video muncul saat berdekatan dan hilang saat menjauh.

Server yang menentukan siapa terhubung dengan siapa (berdasarkan posisi + zona), bukan hanya klien. Saat seseorang berpindah space, koneksi WebRTC dan cakupan chat menyesuaikan otomatis. UI menunjukkan dengan jelas: kamu sedang di space apa, dan siapa saja yang sedang terhubung denganmu (daftar Orang memberi label terhubung/tidak terhubung).

### Kunci ruangan

- Penghuni ruangan bisa **mengunci pintu dari dalam** (tombol Kunci dan shortcut **L**). Saat terkunci: orang di luar tidak bisa masuk (avatar terhalang di pintu), ada badge kunci di pintu dan di minimap, dan orang di luar bisa **mengetuk** — penghuni di dalam menerima notifikasi ketukan dan bisa membuka kunci.
- Yang mengunci atau penghuni mana pun di dalam bisa membuka kunci. Admin bisa membuka paksa bila perlu (catat di log).
- Status kunci adalah state server, tersinkron ke semua klien.

### Claim meja (personal space milik pengguna)

- Tiap meja personal space bisa **di-claim** oleh satu pengguna sebagai mejanya sendiri: berjalan ke meja yang belum ada pemiliknya lalu menekan tombol Claim (atau shortcut **C**) menjadikannya milikmu. Satu pengguna hanya boleh memegang satu meja; claim meja lain otomatis melepas meja lama.
- Meja yang sudah di-claim menampilkan **papan nama pemiliknya** dan indikator visual berbeda dari meja kosong; di minimap/daftar Orang terlihat meja siapa saja yang sudah terisi pemilik. Claim tersimpan di database dan bertahan setelah server restart.
- Pemilik bisa **melepas claim** (release) kapan pun; admin bisa melepas claim siapa pun (mis. teman yang sudah tidak memakai mejanya), tercatat di log.
- Pemilik mengatur mejanya sendiri: status **terbuka** (siapa pun boleh masuk space mejanya dan terhubung) atau **tertutup/jangan ganggu** (orang lain terhalang masuk space-nya dan hanya bisa mengetuk, seperti pintu terkunci; pemilik menerima notifikasi ketukan).
- Tamu yang masuk ke space meja orang lain hanya terhubung dengan penghuni meja itu, sesuai model personal space di atas. Pemilik yang sedang offline: mejanya tetap berlabel namanya, dan status terbukanya mengikuti pengaturan terakhirnya.
- Jumlah meja **bisa dikustomisasi untuk diperbanyak** tanpa mengubah kode: layout (posisi meja, ruangan, zona) adalah data konfigurasi, dan admin bisa menambah/mengurangi meja lewat pengaturan admin sederhana (mis. menentukan jumlah baris/kolom meja di Open Space, atau menambah meja pada slot kosong yang tersedia). Meja baru langsung bisa di-claim; mengurangi meja tidak boleh menghapus claim yang sedang aktif tanpa konfirmasi admin. Default awal mis. 12 meja, dan denah harus tetap nyaman dilewati saat meja diperbanyak.

## Kontrol gerak (sudah divalidasi Mada, ikuti persis)

- **WASD dan tombol panah sama-sama aktif** untuk berjalan (baca `e.code`, supaya CapsLock/Shift tidak mengacaukan). Arah selalu relatif layar: W/panah-atas = ke atas layar, D/panah-kanan = ke kanan layar, **termasuk setelah kamera diputar**.
- Klik/tap lantai untuk berjalan ke titik tujuan (penanda tujuan terlihat).
- Joystick tampil di desktop dan mobile.
- Drag untuk memutar kamera, scroll untuk zoom, **Shift untuk lari**.
- Gerakan halus dengan interpolasi; posisi avatar lain diinterpolasi di klien, update posisi di-throttle wajar (mis. 10–15 kali/detik) lewat WebSocket.
- Fokus keyboard otomatis kembali ke scene setelah memakai chat/tombol toolbar, supaya tombol gerak langsung bekerja. Shortcut tidak terpicu saat mengetik di chat.
- Indikator tombol gerak menyala saat ditekan (membantu pengguna baru).
- **Tabrakan wajib solid:** avatar tidak bisa menembus meja, dinding kaca (termasuk kaca Ruang Meeting — hanya bisa lewat pintunya), dinding biasa, dan furnitur besar (sofa, counter pantry, panggung). AABB cukup, dengan gerakan meluncur menyusuri dinding (sliding) supaya tidak terasa nyangkut. Klik-untuk-jalan juga harus menghormati tabrakan (berhenti di sisi penghalang terdekat, bukan menembus). Server ikut memvalidasi posisi terhadap penghalang yang sama supaya klien yang dimodifikasi tidak bisa menembus kaca/meja.

## Fitur wajib versi pertama

Semua ini masuk versi pertama, bukan menyusul:

1. **Presence & gerak real-time** — avatar semua orang terlihat berjalan, nama + status di atas kepala, minimap dengan posisi dan badge kunci ruangan.
2. **Custom karakter** — panel Avatar: warna kulit, gaya & warna rambut, warna baju/celana, aksesori (kacamata, topi, headphone), tombol Acak, pratinjau langsung. Pilihan tersimpan per akun di database dan tersinkron ke semua orang.
3. **Chat teks** tercakup space (personal space / ruangan / proximity), dengan header yang menunjukkan cakupan saat ini.
4. **Suara & video WebRTC** tercakup space seperti di atas. Signaling lewat WebSocket server; topologi mesh per grup space (cukup untuk grup kantor kecil), dengan konfigurasi STUN dan TURN opsional. Rancang kode signaling supaya kelak bisa diganti SFU tanpa mengubah model space. Tombol Mic/Kamera dengan status mute yang terlihat orang lain.
5. **Share screen** — satu presenter per space; layar yang dibagikan tampil sebagai panggung (stage) besar untuk penghuni space itu, dengan tombol berhenti berbagi. Berbagi hanya terlihat oleh space presenter.
6. **Record** — host/presenter bisa merekam (layar yang dibagikan + suara) dari browsernya (MediaRecorder), hasil unduhan video (WebM). Indikator **REC** terlihat oleh semua penghuni space selama perekaman, dan perekaman hanya bisa dimulai di dalam space yang sama. Catat di README batasan perekaman sisi klien ini.
7. **Wave** — tombol Wave dan shortcut **G**, animasi tangan melambai yang terlihat orang lain.
8. **Joget** — tekan **Z**, avatar berjoget (badan bergoyang, tangan bergerak, not musik melayang); berhenti saat berjalan atau Z ditekan lagi.
9. **Emote & status** — menu Emote: reaksi emoji melayang di atas avatar, status tersedia/sibuk/jangan ganggu.
10. **Panel kanan bisa di-minimize** — diciutkan menjadi strip/tab kecil di tepi kanan, area 3D melebar; berlaku desktop dan mobile.
11. **Game** (dua jenis, hidup di sudut game; yang bisa ikut main hanya yang berada di space yang sama):
    - **Game party cepat** untuk rame-rame, ronde pendek — mis. tebak kata/gambar atau duel reaksi. Pilih satu yang paling kokoh dibangun, state game di server lewat WebSocket.
    - **Game papan santai** untuk 2–4 orang — mis. ular tangga atau ludo, giliran jelas, state di server.
    - Lobby sederhana: masuk sudut game → buat/gabung sesi → main → keluar kembali ke ruang. Game tidak boleh mengganggu gerak/voice orang lain di luar sesinya.

### Kendaraan, duduk, dan emote gerakan (tambahan Mada, 17 Des 2026 — masuk Tahap 2)

- **Sepeda dan mobil kecil yang bisa dinaiki:** ada beberapa sepeda dan mobil kecil terparkir di area kantor (mis. dekat lounge/area terbuka). Dekat kendaraan tekan **E** (atau tombol Naik) untuk naik, E lagi untuk turun; kendaraan yang ditinggal tetap di tempat terakhirnya. Saat naik sepeda avatar mengayuh; saat naik mobil avatar duduk di dalamnya. Kendaraan bergerak lebih cepat dari lari, tetap menghormati tabrakan solid (tidak menembus meja/kaca/dinding/furnitur), tidak bisa masuk ruangan berpintu sempit/personal space meja orang lain, dan posisinya tersinkron ke semua klien lewat server (satu kendaraan satu pengemudi; kendaraan yang sedang dipakai tidak bisa diambil orang lain). Model space tetap berlaku berdasarkan posisi pengemudi.
- **Duduk:** kursi dan sofa bisa diduduki — dekat kursi/sofa tekan **E** (atau tombol Duduk), avatar duduk dengan pose yang benar menghadap arah kursi; bergerak/tombol apa pun untuk berdiri lagi. Satu kursi satu orang.
- **Backflip:** tekan **F**, avatar melakukan salto belakang sekali (animasi lompat berputar, mendarat di tempat yang sama), terlihat orang lain, tidak bisa di-spam saat animasi berjalan.
- **Selebrasi:** emote selebrasi — avatar melompat kegirangan dengan tangan ke atas plus efek confetti/partikel kecil; masuk menu Emote dan shortcut bila memungkinkan.
- **Emote gerakan (bukan cuma emoji):** menu Emote berisi gerakan badan sungguhan, minimal: jempol (tangan terangkat memberi jempol), tepuk tangan, hormat, dan selebrasi di atas — di samping wave (G) dan joget (Z) yang sudah ada. Semua animasi emote tersinkron dan terlihat orang lain.
- **Avatar dari foto:** di panel Avatar, pengguna bisa mengunggah foto wajahnya; foto dipotong (crop persegi, bisa digeser/diperbesar di UI) lalu dipakai sebagai tekstur wajah avatarnya, terlihat oleh semua orang, tersimpan per akun di server (file di folder data, bukan di repo; batasi ukuran/tipe file, mis. maks 2 MB JPG/PNG, dan kompres di klien sebelum unggah). Pengguna bisa menghapus foto dan kembali ke wajah custom biasa. Foto hanya dipakai untuk avatar di aplikasi ini.

## Arsitektur & kualitas

- Struktur repo rapi: `backend/` (Rust), `frontend/` (Vite+Three.js), `data/` (runtime, gitignored), README, `.env.example`, `start.bat`.
- Definisi zona/ruangan/meja adalah data (satu sumber kebenaran yang dipakai server untuk logika space dan klien untuk render), bukan angka ajaib tersebar.
- Server memvalidasi pesan WebSocket (posisi masuk akal, transisi space, kunci pintu, giliran game); jangan percaya klien sepenuhnya.
- Tes otomatis: `cargo test` mencakup logika space (siapa terhubung dengan siapa di tiap model), kunci ruangan, dan aturan game. Frontend build harus lolos (`npm run build`).
- Inisialisasi git lokal dan commit per tahap yang masuk akal. Jangan push ke mana pun tanpa perintah Mada.
- Bahasa UI: Bahasa Indonesia.

## Larangan & batasan

- **LARANGAN HAPUS DATA PRODUKSI:** never dispatch or perform deletion of production/user data — no bulk DELETE, no TRUNCATE, no "cleanup" of tables. Test rows may be removed ONLY by the exact IDs created in that same session, reported first, and only with Mada's approval. Migrasi database harus aditif dan aman untuk data lama; ambil backup file SQLite sebelum migrasi yang mengubah skema.
- Hanya bekerja di folder proyek ini. Jangan mengubah proyek lain (termasuk Markas Baru), jangan mengubah konfigurasi sistem di luar yang diminta README.
- Jangan menaruh secret, token, atau password asli di kode/repo. Kode undangan dan sertifikat adalah konfigurasi lokal.
- Jangan memakai browser automation untuk verifikasi. Verifikasi lewat `cargo test`, build frontend, cek HTTP/WebSocket dari terminal, dan checklist manual di laporan untuk Mada/Moona.

## Tahapan kerja & laporan

Kerjakan berurutan, tiap tahap selesai dan terverifikasi sebelum lanjut:

1. **Tahap 1 — Fondasi ruang:** auth + kode undangan, scene 3D kantor, gerak (semua kontrol di atas), presence, model space + claim meja + chat tercakup, custom karakter, wave/joget/emote/status, panel minimize, minimap.
2. **Tahap 2 — Suara, video, share, record, kunci, kendaraan & ekspresi:** WebRTC tercakup space, share screen per space, record dengan indikator REC, kunci ruangan + ketuk pintu, plus tambahan Mada 17 Des 2026: sepeda & mobil kecil yang bisa dinaiki, duduk di kursi/sofa, backflip (F), selebrasi, emote gerakan (jempol, tepuk tangan, hormat), dan avatar dari foto (unggah + crop wajah). Tahap 1 sudah selesai dan disetujui Mada untuk lanjut (17 Des 2026); berhenti di akhir Tahap 2 dan tulis laporan seperti biasa, jangan lanjut Tahap 3 sebelum Mada bilang lanjut.
3. **Tahap 3 — Game:** game party + game papan di sudut game.
4. **Tahap 4 — Deploy laptop kantor:** TLS lokal + dokumentasi sertifikat, `start.bat`, README deploy lengkap, build rilis satu exe.

Di akhir tiap tahap, tulis/update `LAPORAN.md` di folder proyek: apa yang selesai, cara menjalankannya, hasil tes (perintah + ringkasan hasil), keputusan yang kamu ambil sendiri, dan checklist manual untuk Mada (termasuk hal yang hanya bisa diverifikasi dengan dua browser/orang, mis. suara, share screen, dan record). Jujur soal yang belum terverifikasi — jangan mengklaim beres untuk yang belum kamu buktikan.

Kalau ada keputusan kecil yang tidak ditentukan brief ini, ambil pilihan paling masuk akal untuk grup kantor kecil dan catat di laporan; jangan berhenti menunggu. Keputusan besar yang mengubah model space, stack, atau cakupan fitur: berhenti dan tanyakan ke Mada.

## Tambahan Mada 17 Des 2026 siang — Tahap 3+4 digabung, boxing, Docker, auth email

Mada memutuskan Tahap 3 dan Tahap 4 dikerjakan sekalian dalam satu sesi. Uji lokal dulu di laptop Mada; setelah beres baru dipindah ke laptop kantor dan di sana dijalankan pakai Docker.

### Boxing (masuk Tahap 3)

- Area khusus boxing (ring/arena kecil, mis. di dekat Sudut Game atau Ruang Santai): hanya di dalam arena ini avatar bisa pukul-pukulan; di luar arena tidak ada serangan sama sekali.
- Masuk arena = mode boxing aktif (indikator jelas di UI). Tombol pukul (mis. klik kiri / J) dan blok/tangkis (mis. K atau tahan klik kanan); animasi pukulan terlihat orang lain, kena = avatar lawan terdorong/terpental ringan + efek bintang, ada bar HP sederhana; HP habis = KO jatuh sebentar lalu bangun dengan HP penuh (atau ronde selesai + skor).
- Server memvalidasi: hanya peserta di arena yang bisa memukul/kena, jarak dan cooldown pukulan masuk akal, HP/skor state server. Penonton di luar ring bisa menonton tapi tidak kena.
- Skor kemenangan sederhana per sesi (tidak perlu leaderboard permanen). Keluar arena = HP pulih, mode boxing mati.

### Auth email: OTP daftar + reset password via Resend (masuk Tahap 4)

- Registrasi meminta email selain username/password + kode undangan. Setelah daftar, kirim OTP 6 digit ke email lewat Resend; akun aktif setelah OTP benar. OTP kedaluwarsa ±10 menit, maks percobaan terbatas, tombol kirim ulang dengan cooldown.
- Lupa password: masukkan email → kirim tautan/OTP reset via Resend → set password baru. Token reset sekali pakai, kedaluwarsa singkat, tidak membocorkan apakah email terdaftar.
- Konfigurasi lewat .env: RESEND_API_KEY, RESEND_FROM (alamat pengirim terverifikasi di Resend). Tanpa API key (mode lokal/dev), email tidak dikirim sungguhan: OTP/tautan dicatat ke log server saja supaya tetap bisa diuji lokal, dan UI memberi tahu mode dev. Jangan pernah menaruh API key asli di repo; .env.example hanya placeholder.
- Migrasi database aditif (kolom email, status verifikasi, tabel OTP/token), backup SQLite sebelum migrasi. Akun lama tanpa email tetap bisa login; diminta melengkapi email saat login berikutnya (atau lewat panel profil) supaya bisa reset password.
- Rate limit endpoint OTP/reset per email dan per IP sederhana di server.

### Deploy Docker laptop kantor (Tahap 4)

- Dockerfile multi-stage: build frontend + backend Rust, image runtime ramping, satu container menjalankan server (frontend tersaji dari backend seperti sekarang). docker-compose.yml dengan volume untuk data/ (SQLite + foto), .env untuk konfigurasi (kode undangan, Resend, STUN/TURN), restart: unless-stopped, healthcheck.
- HTTPS tetap wajib supaya mic/kamera/share bisa nyala dari laptop teman: sediakan jalur TLS lokal yang praktis di Docker (mis. reverse proxy Caddy dengan sertifikat internal, atau TLS langsung di server dengan sertifikat self-signed yang dibuatkan skrip), plus README langkah mempercayai sertifikat di laptop teman (Windows/macOS) dan membuka firewall.
- README deploy lengkap: prasyarat Docker di laptop kantor, cara build/jalan/stop/update, backup data, ganti kode undangan, isi RESEND_API_KEY, alamat yang dibagikan ke teman, troubleshooting (mic tidak nyala = hampir pasti bukan HTTPS).
- start.bat tetap disediakan untuk jalan tanpa Docker di Windows.
- Uji lokal dulu: docker compose up di laptop Mada harus jalan dan bisa dibuka; kalau Docker tidak tersedia di laptop uji, verifikasi sejauh mungkin (build image bila bisa) dan catat jujur di laporan apa yang belum terverifikasi.

Urutan kerja sesi ini: Tahap 3 (game party + papan + boxing) lalu Tahap 4 (auth email Resend/OTP + Docker + TLS + README), berhenti di akhir Tahap 4, update LAPORAN.md, jangan push tanpa perintah Mada.

### Loncat, double jump, dan toa pengumuman (tambahan Mada 17 Des 2026, masuk Tahap 3)

- **Loncat:** tombol Spasi, avatar melompat sekali dengan animasi, terlihat orang lain, tidak terpicu saat mengetik chat/form.
- **Double jump:** tekan Spasi lagi di udara untuk lompat kedua yang lebih tinggi; double jump bisa **melewati meja, termasuk meja orang lain** (tabrakan meja dilewati saat di udara cukup tinggi, mendarat di sisi lain). Batasannya: dinding, dinding kaca, dan pintu ruangan terkunci tetap tidak bisa dilewati/ditembus; mendarat di dalam personal space meja tertutup milik orang lain tetap ditolak (avatar terdorong keluar ke titik bebas terdekat), jadi privasi meja tertutup tidak bocor. Server memvalidasi ketinggian/posisi lompatan supaya tidak bisa terbang atau menembus ruangan.
- **Toa pengumuman:** tombol Toa di toolbar (shortcut mis. T) untuk pengumuman ke **seluruh kantor** — ini satu-satunya pengecualian model space, memang untuk pengumuman. Bentuknya: teks pengumuman tampil sebagai banner di layar semua orang (nama pengumum + isi), dan bila mic pengumum menyala, suaranya terdengar semua orang selama toa aktif (maks ±30 detik, ada indikator toa menyala dan tombol berhenti). Cooldown antar pengumuman per pengguna (mis. 60 detik) supaya tidak spam; admin bisa mematikan toa orang lain. Semua pengumuman tercatat di log audit.
