# Gather Rust — Brief Perbaikan Bug Hasil Testing Iofi (17 Des 2026)

Konteks: Tahap 1-4 selesai (commit terakhir 31cd161). Full testing browser sungguhan oleh Iofi 17 Des 2026 21:03-22:21 WIB, vonis LULUS DENGAN CATATAN. Tugasmu: perbaiki bug di bawah, jangan tambah fitur baru, jangan ubah perilaku yang sudah lulus.

Baca dulu: BRIEF-CLAUDE-CODE.md (keputusan terkunci), LAPORAN.md (hasil Tahap 1-4).

## Bug wajib diperbaiki (urut prioritas)

1. **Avatar macet di Ruang Santai sampai reload.**
   Reproduksi Iofi: klik minimap masuk Ruang Santai, kunci/buka kunci (L), pakai mic/kamera/share/record/toa, lalu klik keluar pintu — avatar tidak bergerak lagi; klik lantai/minimap, S, tombol panah, joystick semua tidak responsif; hanya reload yang memulihkan.
   Cari akar masalahnya (dugaan: state gerak/input terkunci setelah salah satu aksi itu, atau pathfinding klik-ke-lantai gagal diam-diam). Perbaiki akarnya, bukan gejala. Tambahkan tes regresi bila memungkinkan.

2. **Claim meja tidak persisten setelah reload.**
   Iofi claim Meja B4 (papan nama tampil, toggle Terbuka/Tertutup jalan), tapi setelah reload meja kembali "Kosong - tekan C". Brief mewajibkan claim tersimpan di database dan bertahan setelah restart. Perbaiki sampai claim bertahan setelah reload DAN setelah server restart. Tes: claim, reload, restart server, papan nama pemilik tetap ada.

3. **Mic/kamera/share tanpa umpan balik saat perangkat tidak ada / izin ditolak.**
   Klik Mic (M), Kamera (V), Share di browser tanpa device: tidak ada perubahan state, tidak ada prompt, tidak ada error. Wajib: toast/pesan jelas berbahasa Indonesia untuk tiap kegagalan (device tidak ditemukan, izin ditolak, share dibatalkan), dan state tombol kembali seperti semula. Jangan diam.

4. **Toolbar meluber di viewport sempit.**
   Di ±1198x489 toolbar kepotong dua sisi; minimap + help + joystick menutupi scene; joystick selalu tampil di desktop dan menimpa help/toolbar. Perbaiki: toolbar responsif (bungkus/scroll/ciutkan di lebar sempit), joystick hanya tampil di perangkat sentuh atau saat dibutuhkan, overlay tidak saling menimpa di 1198x489 maupun layar kecil. Verifikasi di 1912x905 tetap bagus.

5. **Tombol Toa ditekan ulang tidak menghentikan banner.**
   Toast bilang berhenti, banner tetap jalan. Samakan perilaku dengan toast: tekan ulang = berhenti, atau ubah toast-nya. Pilihan pertama lebih benar. Tombol Berhenti yang sudah jalan jangan dirusak. Cooldown toa pastikan tetap berlaku dan terlihat jelas.

6. **Papan nama "RUANG SANTAI" kepotong/tumpang tindih di 3D.**
   Perbaiki ukuran/posisi papan supaya teks utuh terbaca. Cek papan ruangan lain sekalian.

7. **Emoji Hormat tampil kotak tofu.**
   Ganti emoji/ikon emote Hormat dengan yang ter-render di font umum, cek emote lain sekalian.

## Catatan kecil (perbaiki bila murah, jangan besar-besarkan)

- Aktivasi akun baru (OTP) tidak ada tombol lewati, sedangkan lengkapi email akun lama ada "Nanti saja". Ini memang disengaja per brief (akun aktif setelah OTP benar) — JANGAN diubah. Cukup pastikan pesan UI-nya jelas kenapa tidak bisa dilewati.
- Klik minimap kadang jalan kadang tidak untuk berpindah. Kalau akar masalahnya sama dengan bug 1, bereskan sekalian; kalau tidak, catat di laporan.

## Yang TIDAK dikerjakan di putaran ini

Interaksi dua akun sungguhan (ketuk, isolasi chat/suara, satu presenter, REC terlihat akun lain, game 2 pemain, damage boxing), suara dua arah WebRTC, avatar foto, deploy Docker — itu verifikasi terpisah di laptop kantor, bukan perbaikan kode sekarang. Jangan mengubah aturan space/WebRTC/game kecuali untuk memperbaiki bug di atas.

## Aturan kerja

- Hanya bekerja di folder proyek ini. Jangan sentuh Markas Baru/proyek lain.
- Jangan push tanpa perintah Mada. Commit lokal per perbaikan atau satu commit perbaikan, pesan jelas.
- Verifikasi: cargo test, clippy, cargo fmt --check, npm run build, smoke yang ada. Semua harus lolos seperti sebelumnya.
- Update LAPORAN.md: bagian "Perbaikan bug testing Iofi" — tiap bug: akar masalah, perbaikan, cara verifikasi, yang belum terverifikasi jujur.
- Server uji yang mungkin berjalan di port 8788: matikan dulu sebelum build supaya exe tidak terkunci, nyalakan lagi sesudahnya bila perlu untuk verifikasi.
- Secret asli tidak pernah masuk repo. .env jangan di-commit.
- LARANGAN HAPUS DATA PRODUKSI: no bulk DELETE/TRUNCATE/cleanup tabel/data pengguna. Baris tes hanya boleh dihapus berdasarkan ID persis yang dibuat pada sesi yang sama, dilaporkan dulu, dan dengan persetujuan Mada. Migrasi aditif saja, backup SQLite sebelum migrasi skema.
- Berhenti setelah laporan selesai. Jangan lanjut fitur baru sebelum Mada bilang lanjut.
