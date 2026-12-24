# Arsitektur dan Audit Teknis HuddleSpace

Dokumen ini hasil audit kode apa adanya pada 24 Desember 2026, basis commit
`d04d1fe`. Pekerjaan lain yang saat itu belum ter-commit (report Excel,
toolbar, avatar) tidak ikut dinilai. Ini bahan keputusan, bukan brosur:
yang belum terverifikasi dinyatakan belum terverifikasi, dan temuan yang
perlu diperbaiki dicatat sebagai temuan, bukan ditambal diam-diam.

## 1. Gambaran sistem

Satu proses Rust (Axum + Tokio) menyajikan frontend Vite/Three.js, REST API,
dan WebSocket dari satu port (8788). Keadaan ruang (presence, posisi, space,
kunci, game, toa) hidup di memori dalam satu struktur `Hub` yang dilindungi
satu mutex. Data persisten di SQLite (WAL) lewat satu koneksi yang juga
dilindungi mutex. Suara, kamera, dan share screen tidak lewat server:
WebRTC mesh antar browser, server hanya meneruskan sinyal dan menentukan
siapa boleh bersinyal dengan siapa. Record dibuat di browser perekam
(MediaRecorder, WebM 1080p) dan tidak pernah disimpan server.

```mermaid
flowchart LR
    subgraph Klien["Browser pengguna"]
        UI["Frontend Vite + Three.js<br/>scene 3D, toolbar, panel"]
        RTC["WebRTC peer connections<br/>mic, kamera, share"]
        REC["MediaRecorder<br/>record WebM lokal"]
        UI --- RTC
        UI --- REC
    end
    subgraph Kantor["Laptop/server kantor (Docker)"]
        TUN["cloudflared<br/>Cloudflare Tunnel"]
        SRV["Proses Rust Axum :8788<br/>REST + WebSocket + file statis"]
        HUB["Hub di memori (satu mutex)<br/>presence, space, game, toa"]
        DB[("SQLite WAL<br/>akun, sesi, claim, audit,<br/>kehadiran, settings")]
        FILES["Volume gather-data<br/>foto, avatar, sertifikat"]
        TUN --> SRV
        SRV --- HUB
        SRV --- DB
        HUB --- DB
        SRV --- FILES
    end
    RESEND["Resend<br/>email OTP"]
    TURN["STUN + TURN ExpressTURN<br/>relay bila koneksi langsung gagal"]
    UI -->|"HTTPS: landing, login, OTP, admin, report"| TUN
    UI -->|"WSS: gerak, chat, sinyal, game"| TUN
    SRV -->|"kirim kode OTP"| RESEND
    RTC <-->|"media peer-to-peer terenkripsi"| RTC2["Browser rekan satu space"]
    RTC -.->|"jalur relay bila NAT ketat"| TURN
    TURN -.-> RTC2
```

Aliran data utama:

| Aliran | Jalur | Catatan |
|---|---|---|
| Gerak/presence | Klien kirim posisi 12 Hz via WS, server validasi kecepatan + tabrakan, siarkan ke semua | Lihat audit Big O, ini jalur terpanas |
| Chat | WS ke server, diteruskan hanya ke peer satu space | Server menentukan penerima, klien tidak bisa memilih |
| Mic/kamera/share | Sinyal offer/answer/ICE via WS, media langsung antar browser (mesh) atau relay TURN | Server tidak melihat isi media |
| Record | Canvas + audio yang didengar perekam, MediaRecorder di browser | Server hanya mencatat audit mulai/berhenti dan menyiarkan badge REC |
| Report kehadiran | Sesi WS dicatat ke `presence_sessions`, admin unduh CSV/JSON/Excel via REST; email akun tampil di dekat nama di panel dan semua format | Hanya admin, ditegakkan server |
| Log mic + ekspor audit | Transisi mic yang divalidasi server dicatat `mic_on`/`mic_off` ke `audit_log`; admin ekspor CSV/JSON per rentang tanggal via REST | Hanya admin termasuk unduhan; maks. 10.000 baris, pemotongan dinyatakan; ekspor tercatat `audit_export` |
| OTP | REST memicu email Resend, kode hash tersimpan, verifikasi sebelum sesi dibuat | Tanpa `RESEND_API_KEY`, mode dev: OTP hanya di log server |

Denah satu sumber: `shared/world.json` tertanam di binary backend dan
dikirim ke klien saat join. Grid meja bisa diubah admin; dunia dibangun
ulang dari definisi yang sama.

## 2. Model space dan aturan cakupan

Space ditentukan server dari posisi, bukan dari klaim klien
(`space.rs: space_at`, `compute_links`):

- **Zona** (ruangan bersama dan meja personal): semua penghuni zona yang
  sama terhubung penuh, berapa pun jaraknya di dalam zona.
- **Area terbuka**: terhubung hanya bila jarak ≤ 3,5 m, dan tetap terhubung
  sampai jarak > 4,5 m (histeresis, mencegah putus-sambung di batas).
- Zona berbeda, atau zona vs area terbuka: tidak pernah terhubung.

Chat, sinyal WebRTC, wave, dan mediashare hanya mengalir ke peer yang
terhubung menurut aturan ini. Dua pengecualian sekantor yang disengaja:
toa teks dan pengumuman suara dari podium (maks 30 detik, cooldown 60
detik, tercatat audit), serta colek yang boleh menyeberang space karena
fungsinya memanggil orang. Gerak, status, emote, joget, dan badge
mic/kamera/record disiarkan ke semua orang online: itu presence visual,
bukan isi percakapan.

Ruangan bisa dikunci dari dalam; pintu terkunci menjadi penghalang padat
di validasi gerak server, jadi orang luar tidak bisa masuk secara fisik
maupun mendengar. Admin bisa membuka paksa, tercatat audit. Kunci lepas
otomatis saat ruangan kosong.

## 3. FSM: state yang benar-benar ada di kode

Hanya game yang punya enum fase eksplisit. Sisanya FSM implisit: kombinasi
boolean dan `Option<Instant>` di struct `Player` dan `Hub`. Itu bekerja,
tetapi state tidak valid tidak dicegah oleh tipe, hanya oleh disiplin
handler. Tabel berikut memetakan yang ada.

### 3.1 Sesi login dan OTP

| State | Pemicu masuk | Penjaga server |
|---|---|---|
| Belum daftar | Buka landing | Kode undangan wajib untuk daftar; registrasi tertutup bila kode tidak diset |
| Pending verifikasi | Daftar dengan kode undangan + email | OTP 6 digit, hash tersimpan, TTL 10 menit, maks 5 percobaan, kirim ulang jeda 60 detik |
| Aktif, belum login | OTP daftar benar | Whitelist domain email ditegakkan saat daftar dan login |
| Menunggu OTP login | Username + password benar (argon2) | Password benar saja tidak membuat sesi; OTP wajib; akun lama tanpa email diarahkan menautkan email dulu |
| Login | OTP login benar | Token sesi acak, yang disimpan hash SHA-256-nya, cookie HttpOnly SameSite=Lax, Secure saat TLS, TTL 30 hari |
| Terkunci sementara | 5 gagal password dalam 10 menit | Pembatas per username; pembatas kirim/periksa OTP per IP dan per email |

Catatan: tidak ada state "login tanpa OTP". Itu keputusan produk yang
ditegakkan di semua jalur masuk, termasuk akun lama.

### 3.2 Presence

| State | Transisi |
|---|---|
| Offline → Online | WebSocket terautentikasi diterima, sesi kehadiran dibuka, `Welcome` berisi seluruh pemain, claim, kunci, kendaraan, toa aktif |
| Online → Digantikan | Akun yang sama membuka tab/perangkat lain: koneksi lama menerima `Kicked`, sesi kehadiran lama ditutup alasan `replaced` |
| Online → Offline | WS putus, logout, atau server restart (sesi ditutup di tanda `last_seen_at` terakhir, meleset maks ±60 detik) |

Satu akun hanya boleh satu koneksi aktif. Itu menyederhanakan presence,
tetapi berarti tidak ada multi-device bersamaan.

### 3.3 Media: mic, kamera, share, record

State per pemain: `mic`, `cam`, `screen` + `screen_stream`, `recording`,
dan `media_space` (space saat share/record dimulai).

| Transisi | Penjaga |
|---|---|
| Share mulai | Id stream valid; tidak ada presenter lain di space yang sama (zona sama, atau peer terhubung di area terbuka) |
| Share/record berhenti paksa | Pemain pindah space dari `media_space` |
| Record mulai/berhenti | Tercatat audit; badge REC disiarkan ke semua |
| Mic menyala/mati | Klien lapor keadaan lewat pesan `media`; server hanya mencatat transisi sungguhan (`mic_on`/`mic_off` + space), laporan keadaan sama diabaikan, maks. 20 transisi diterima per pengguna per 10 detik (berlebih diabaikan, kamera tetap diproses); keluar saat mic menyala mencatat `mic_off` detail `keluar` |
| Sinyal RTC diteruskan | Hanya ke peer terhubung; pengecualian toa: salah satu pihak pemegang toa dan pesan ditandai `toa: true` |

**Temuan:** komentar protokol menyebut record "hanya presenter", tetapi
`handle_record` tidak memeriksa status presenter. Siapa pun yang terhubung
bisa menyalakan status record dan badge-nya. Rekamannya sendiri tetap
lokal di browser perekam, jadi dampaknya kebingungan badge dan audit,
bukan kebocoran media. Tetap perlu diselaraskan: batasi ke presenter,
atau ubah komentar dan UI agar jujur bahwa siapa pun boleh merekam
space-nya.

**Risiko implisit:** `mic`, `cam`, `screen`, `recording` adalah boolean
bebas. Kombinasi seperti `screen=true` tanpa `screen_stream` dicegah
handler, bukan tipe. Klien jahat tidak bisa merusak server lewat ini,
tetapi setiap fitur media baru harus mengingat semua kombinasi.

### 3.4 Ruangan terkunci, meja, kendaraan, duduk, loncat, boxing

| Fitur | State | Penjaga utama |
|---|---|---|
| Kunci ruangan | `locks: room -> pengunci` | Hanya penghuni ruangan lockable; satu kunci per ruangan; admin buka paksa diaudit; kosong = lepas otomatis |
| Claim meja | Persisten DB, unik per meja aktif dan per pengguna aktif (partial unique index) | Harus berdiri di zona meja itu; mode terbuka/tertutup; meja tertutup orang lain jadi penghalang padat |
| Kendaraan | 4 sepeda + 2 mobil, satu pengemudi | Jarak naik ≤ 1,6 m; kecepatan kendaraan dibatasi server; turun memarkir di posisi terakhir |
| Duduk | `seat` per pemain, satu orang per kursi | Jarak ≤ 1,3 m, tidak menembus dinding; bergerak wajib berdiri dulu |
| Loncat | `JumpState` dengan waktu mulai dan double jump | Jendela double jump 0,04–0,58 detik; saat tinggi, meja boleh dilewati, dinding/kaca/pintu terkunci tetap padat; pendaratan divalidasi |
| Boxing | HP 100, `blocking`, cooldown pukul 400 ms, KO 3 detik | Hanya di arena; jarak ≤ 1,5 m dan kerucut arah hadap; damage 12, ditangkis 3; keluar arena memulihkan |

### 3.5 Game (FSM eksplisit)

`Phase` adalah enum sungguhan: `Lobby → Ready → Go → Result → Done` untuk
Duel Refleks (maks 8 pemain, 5 ronde), `Lobby → Playing → Done` untuk
Ular Tangga (maks 4 pemain, giliran 30 detik, papan 100 kotak). Maks 6
sesi per zona Sudut Game. Hanya host memulai, minimal 2 pemain, join hanya
di lobby, lempar dadu hanya gilirannya, semua divalidasi server. Pemain
keluar di tengah permainan ditangani eksplisit, termasuk host pergi.
Ini contoh pola yang sebaiknya ditiru fitur stateful berikutnya.

### 3.6 Toa, pengumuman podium, colek, wave

| Fitur | State | Penjaga |
|---|---|---|
| Toa teks | Satu toa aktif global, `until` + cooldown per pengguna | Maks 200 karakter, tanpa karakter kontrol, 30 detik, cooldown 60 detik, audit, admin bisa mematikan |
| Pengumuman suara | Sama, jenis `voice` | Wajib berdiri di podium Area Presentasi dan mic menyala, divalidasi server dari posisi |
| Colek | Cooldown 5 detik per pasangan pengirim–tujuan | Tujuan online, bukan diri sendiri; boleh lintas space |
| Wave/joget/emote | Cooldown gestur 250 ms | Wave hanya ke space yang sama; joget berhenti saat berjalan |

**Risiko implisit:** cooldown disimpan sebagai `Option<Instant>` yang
tersebar di banyak field. Tidak ada satu tempat yang menjawab "aksi apa
saja yang sedang cooldown untuk pengguna ini", dan entri `poke_last`
tidak pernah dibersihkan: peta tumbuh sebanding jumlah pasangan yang
pernah colek selama proses hidup. Untuk skala kantor ini kecil, tetapi
proses yang hidup berbulan-bulan akan menumpuknya.

## 4. Audit kompleksitas Big O

Notasi: N = pengguna online, P = peer satu space, Z = jumlah zona
(10 ruangan + meja grid, maks 24), S = benda padat (60 furnitur + dinding
+ meja), L = jumlah link terhubung, R = baris sesi kehadiran dalam rentang
report, G = sel grid navigasi klien.

| Jalur | Kompleksitas | Keterangan |
|---|---|---|
| Penentuan space satu pemain | O(Z) | Pindai linear zona, zona tidak tumpang tindih |
| `compute_links` penuh | O(N²) | Hanya saat layout berubah; gerak memakai jalur inkremental di bawah |
| `recompute_for` per pesan gerak | O(N + Z) | Hanya link pemain yang bergerak dihitung ulang (24 Des 2026); adjacency peer dipelihara inkremental |
| Siaran gerak | O(N) cek relevansi per gerak; pesan penuh hanya ke peer/radius 24 m, jauh berkala 1 dtk + posisi berhenti; serialisasi sekali per pesan siaran identik | Antrean keluar per koneksi berbatas 256, gerak basi digabung/digeser, pesan penting tidak dibuang diam-diam (overflow = reconnect/resync) |
| Validasi tabrakan gerak | O(steps · S), steps = jarak/0,05 m | Gerak normal 12 Hz kecil; lompatan jauh yang ditolak tetap membayar sampling |
| Chat | O(P) | Penerima dari link yang sudah dihitung |
| Sinyal RTC | O(P) untuk cek peer | Isi sinyal diteruskan apa adanya, maks pesan WS 64 KB |
| Mesh media satu ruangan | O(P²) koneksi, O(P) kiriman per pengirim | Batas kapasitas sebenarnya, lihat bagian 5 |
| A* klik-jalan klien | O(G log G), G = 240×176 ≈ 42 ribu sel | Di browser, heap biner, batas 80 ribu iterasi; `findNear` BFS O(G) |
| Report kehadiran | Query indeks `started_at`, lalu O(R · hari disentuh) di memori | Sesi lintas hari dipecah per hari; total gabungan interval anti dobel |
| Query DB umum | Indeks: sesi per pengguna, email unik, claim aktif unik, kode email per pengguna+purpose, kehadiran per pengguna+waktu dan per waktu | Audit log tanpa indeks waktu: panel dibaca `ORDER BY id DESC LIMIT`; ekspor rentang memindai + mengurutkan baris rentang itu, dibatasi 10.001 baris terbaca (batas ekspor 10.000 + 1 penanda terpotong) |
| Tick server 50 ms | O(N + sesi game + petinju) | Loncat, KO, toa, timer game; di bawah mutex yang sama |

### Angka realistis jalur gerak

Klien mengirim gerak 12 kali per detik saat bergerak. Bila semua online
bergerak bersamaan, pesan siaran gerak per detik = 12 · N · (N−1), dan
pemeriksaan pasangan link per detik ≈ 6 · N³ karena setiap pesan gerak
memicu `compute_links` penuh:

| N online bergerak | Siaran gerak/detik | Cek pasangan link/detik |
|---:|---:|---:|
| 25 | 7.200 | ±94 ribu |
| 50 | 29.400 | ±750 ribu |
| 100 | 118.800 | ±6 juta |
| 200 | 477.600 | ±48 juta |

Sesudah optimasi 24 Des 2026, pemeriksaan pasangan per pesan gerak turun
menjadi N-1 (hanya pasangan pemain yang bergerak), jadi pada N=100 dan
12 Hz sekitar 118 ribu cek/detik, bukan ±6 juta. Siaran gerak laju penuh
hanya ke peer space sama dan radius terlihat 24 m; penerima lebih jauh
menerima pembaruan 1 detik dan posisi berhenti. Simulasi bot
`backend/examples/move_bench.rs` (100 bot berkerumun di spawn, semua saling
relevan, 12 putaran = 1.200 gerak, 118.800 pesan Move): sebelum 5.742 ms,
sesudah 863-995 ms di laptop pengembangan, padahal benchmark masih
menserialisasi per penerima; dispatch sungguhan kini menserialisasi pesan
siaran identik sekali saja. Antrean keluar per koneksi berbatas 256 pesan:
gerak pemain yang sama digabung ke posisi terbaru, gerak tertua digeser
untuk pesan penting, dan antrean yang penuh pesan penting menutup koneksi
supaya klien tersambung ulang dan sinkron, bukan kehilangan chat/sinyal
diam-diam.

Pemeriksaan pasangan itu sendiri murah (beberapa operasi float dan
perbandingan zona), dan Rust sanggup jutaan per detik. Yang lebih dulu
terasa adalah serialisasi JSON per penerima di `dispatch` dan antrean
channel tak terbatas per koneksi: klien lambat menumpuk pesan gerak basi
di memori server tanpa batas dan tanpa membuang yang lama. Untuk puluhan
pengguna ini belum masalah. Untuk ratusan, tiga perbaikan berurutan:
hitung ulang link hanya untuk pemain yang bergerak (O(N) per gerak, bukan
O(N²)), siarkan gerak hanya ke yang perlu melihatnya atau gabungkan per
tick, dan batasi antrean per koneksi dengan membuang pesan gerak lama.

Satu mutex global untuk hub + koneksi berarti semua pesan WS dan tick
50 ms antre di satu kunci. Itu keputusan yang benar untuk konsistensi
urutan pada skala sekarang, dan sekaligus plafon konkurensi server:
tidak ada paralelisme antar ruangan. Panggilan DB dari dalam hub (audit
record/toa/kunci) terjadi selagi mutex presence dipegang, jadi SQLite yang
lambat sesaat ikut menahan semua gerak. Urutan kunci selalu
presence → DB, tidak ada jalur sebaliknya yang ditemukan, jadi risiko
deadlock rendah; risikonya latensi, bukan macet permanen.

## 5. Kapasitas dan bottleneck jujur

- **Tidak ada batas keras jumlah akun online di kode.** Terukur 23 Des
  2026 di laptop pengembangan, build debug: RAM ±12 MB idle, ±20 MB
  dengan 25 akun WebSocket bergerak bersamaan. Itu uji koneksi tanpa
  media, bukan load test.
- **Batas sebenarnya mesh per space.** Satu ruangan P orang berarti tiap
  pengirim mengirim P−1 salinan suara/kamera/share. Video nyaman 8–12
  kamera per ruangan, suara saja belasan sampai dua puluhan, total online
  tersebar di banyak ruangan aman di kisaran puluhan. Angka ruangan ini
  estimasi arsitektur, belum diukur dengan media sungguhan.
- **TURN bukan SFU.** ExpressTURN gratis 1.000 GB/bulan hanya merelay
  koneksi yang gagal langsung; topologi tetap mesh. Kuota habis berarti
  sebagian koneksi antar jaringan gagal, bukan tagihan. Untuk ruangan
  besar, jawabannya SFU; lapisan sinyal generik dan aturan space server
  tidak perlu berubah untuk itu.
- **SQLite satu koneksi mutex.** Tulis bersamaan diserialkan. Beban tulis
  sekarang kecil: login, claim, audit, tanda kehadiran tiap 60 detik per
  koneksi. Report rentang panjang membaca R baris ke memori; untuk
  setahun data ratusan karyawan itu masih wajar, tetapi tidak ada batas
  rentang maksimum yang ditegakkan selain validasi tanggal.
- **Satu proses, satu mesin.** Restart memutus semua koneksi, keadaan
  ruang di memori hilang (posisi, kunci, game, toa), data persisten
  selamat di volume. Tidak ada failover. Untuk kantor satu lokasi ini
  dapat diterima; untuk janji layanan perusahaan, tidak.
- **OTP massal.** Pembatas per IP: di belakang tunnel tanpa
  `GR_TRUST_PROXY=1` semua orang tampak satu IP dan login bersamaan bisa
  kena 429. Di server kantor nilai itu sudah 1 sejak 18 Des 2026, wajib
  dicek ulang sebelum rollout besar.

## 6. Keamanan dan privasi

Yang sudah benar:

- Password argon2id, verifikasi dummy untuk username tidak dikenal
  (anti enumerasi waktu), hash dihitung di `spawn_blocking`.
- OTP wajib di semua jalur masuk, kode hanya disimpan hash-nya, TTL dan
  batas percobaan ditegakkan, pembatas laju per IP/email/username.
- Whitelist domain email diatur admin, ditegakkan server saat daftar dan
  login, tercatat audit. Kode undangan memagari pendaftaran.
- Token sesi hanya hash-nya yang disimpan; cookie HttpOnly, SameSite=Lax,
  Secure saat TLS. WebSocket menolak Origin beda host.
- Server menentukan cakupan chat dan sinyal; klien tidak bisa menyambung
  ke space lain. Gerak divalidasi kecepatan, batas dunia, dan tabrakan
  segmen, jadi teleport dan tembus dinding ditolak server.
- Audit log untuk aksi sensitif: kunci ruangan, buka paksa admin, toa,
  pengumuman, record, mediashare, ganti nama ruang, grid meja, whitelist
  domain, grant/revoke admin, ganti email, mic menyala/mati, dan ekspor
  log audit itu sendiri. Ekspor audit khusus admin di server (non-admin
  403 termasuk unduhan CSV/JSON).
- Unggahan dibatasi ukuran per jenis (foto 2 MB, avatar badan 4 MB,
  gambar mediashare 5 MB, model 3D 50 MB) dan model 3D divalidasi magic
  bytes serta batas segitiga/tekstur.

Yang perlu disadari:

- **Permukaan publik tunnel.** Hostname kantor dapat diakses internet.
  Yang memagari hanya kode undangan, OTP, dan whitelist domain. Whitelist
  kosong berarti semua domain boleh: itu harus terisi sebelum alamat
  dibagikan lebih luas, dan kode undangan uji harus diganti.
- **Data kehadiran adalah data karyawan.** Report menunjukkan jam masuk,
  keluar, dan durasi per orang. Perlu kebijakan tertulis: siapa boleh
  melihat, berapa lama disimpan, dan karyawan tahu pencatatan ini ada.
  Secara teknis hanya admin yang bisa mengunduh dan email akun ikut
  tampil di report, tetapi tidak ada retensi/penghapusan terjadwal dan
  belum ada audit atas unduhan report kehadiran itu sendiri (ekspor log
  audit sudah tercatat).
- **Record tidak terkendali server.** Rekaman dibuat dan disimpan di
  laptop perekam; server hanya mencatat siapa merekam di space mana.
  Kebijakan persetujuan rekaman adalah urusan organisasi, bukan kode.
- **Media lewat TURN pihak ketiga** terenkripsi WebRTC, tetapi metadata
  koneksi terlihat penyedia gratis. Untuk skala perusahaan, TURN/SFU
  sendiri atau penyedia berbayar dengan perjanjian data lebih layak.
- **AGPL-3.0 dan kepemilikan.** Repo publik atas nama pribadi Mada,
  lisensi AGPL-3.0: turunan yang disajikan sebagai layanan wajib terbuka.
  Bila perusahaan mengadopsi, kepemilikan, hak pakai internal, dan siapa
  memelihara harus dibicarakan terang-terangan sebelum rollout, bukan
  sesudahnya.
- **Mode dev OTP** menulis kode ke log server bila Resend tidak
  dikonfigurasi. Di produksi, log container menjadi rahasia; pastikan
  `RESEND_API_KEY` terisi dan log tidak dibagikan sembarangan.

## 7. Utang teknis dan rekomendasi berurutan

### Wajib sebelum rollout luas

1. **SFU untuk ruangan besar** atau batas resmi jumlah kamera per ruangan
   yang dikomunikasikan. Mesh akan mentok lebih dulu daripada server.
2. **Backup dan restore teruji** volume `gather-data` (SQLite + file
   unggahan), termasuk uji memulihkan ke mesin lain. Backup yang belum
   pernah direstore bukan backup.
3. **Pengaman akses produksi:** whitelist domain terisi, kode undangan
   diganti, admin lebih dari satu orang, `GR_TRUST_PROXY=1` terverifikasi,
   Resend produksi terisi.
4. **Kebijakan data kehadiran dan record** tertulis, plus audit unduhan
   report dan masa simpan.
5. **Load test sungguhan:** puluhan klien dengan media, ruangan video
   12 kamera, login massal pagi hari, sambil memantau CPU/RAM server dan
   kuota TURN. Angka kapasitas saat ini estimasi.
6. **Observabilitas dasar:** log terstruktur yang dipantau, alert bila
   container mati atau healthcheck gagal, metrik koneksi dan antrean.

### Berikutnya, bukan penghalang

7. ~~Optimasi jalur gerak~~ selesai 24 Des 2026: link inkremental O(N),
   siaran gerak terbatas relevansi, antrean per koneksi berbatas.
8. FSM eksplisit untuk media dan presence meniru pola game; bersihkan
   `poke_last` berkala. Aturan record diselaraskan 24 Des 2026: hanya
   presenter yang sedang berbagi layar yang bisa merekam.
9. TURN/SFU milik sendiri atau berbayar dengan perjanjian, menggantikan
   kuota gratis.
10. Migrasi DB hanya bila bukti menuntut: SQLite cukup untuk satu kantor;
    pindah ke Postgres masuk akal bila multi-instans atau tulis bersamaan
    terbukti jadi bottleneck, bukan sebelumnya.
11. Retensi audit log dan sesi lama, indeks waktu audit bila panel audit
    mulai berat.

## 8. Yang belum terverifikasi

- Suara, kamera, share, dan record dua orang ujung ke ujung dalam
  berbagai kombinasi jaringan, termasuk relay TURN untuk semua pasangan.
- Kapasitas ruangan video dan total online dengan media sungguhan.
- Restore backup ke mesin bersih.
- Perilaku saat server kantor mati di tengah jam kerja dan tunnel putus.
- Report kehadiran lintas tengah malam dan rentang panjang di produksi.
- Keamanan terhadap peninjauan eksternal; audit ini membaca kode sendiri,
  bukan pentest.
