# HuddleSpace — Brief Video Promosi + Tutorial (untuk Claude Code)

Tujuan: dua video dari aplikasi HuddleSpace yang sudah jadi (commit 964bf57), untuk dibagikan ke teman kantor Mada.

1. **Video promosi** 60-90 detik: jualan rasa — kantor virtual 3D, jalan-jalan, ngobrol di meja sendiri, meeting kaca, share screen, record, main game, boxing, toa. Tanpa penjelasan teknis.
2. **Video tutorial** 3-5 menit: cara masuk dan pakai — buka alamat, lewati peringatan sertifikat, daftar + OTP, gerak WASD/klik, claim meja, masuk ruangan + kunci, mic/kamera/share/record, emote, game. Bahasa Indonesia, langkah demi langkah.

## Cara produksi yang diminta

- Rekam dari aplikasi sungguhan yang berjalan lokal (server di https://localhost:8788 atau jalankan sendiri dari folder proyek), bukan mockup. Dua akun sekaligus bila perlu menunjukkan interaksi (jendela biasa + incognito/profil kedua).
- Rekaman layar + potong/susun dengan ffmpeg (atau alat yang tersedia di laptop). Hasil akhir MP4 1080p, 30fps, H.264, audio AAC.
- Teks di layar: judul pembuka, label fitur singkat per adegan, alamat/ajakan di penutup promosi; langkah bernomor di tutorial.
- Suara: voiceover Bahasa Indonesia suara Moona (Rumi + setting kedua), diproduksi Moona dari naskah, BUKAN TTS lokal Claude. Alurnya dua langkah: (1) Claude menulis naskah final per adegan di `video/NASKAH.md` dengan baris narasi persis yang akan dibacakan, merekam dan menyusun video dengan trek narasi kosong/placeholder bertiming sesuai naskah, lalu berhenti dan lapor naskah siap; (2) Moona membuat file voiceover per video dari naskah itu dan menaruhnya di `video/vo-promo.wav` + `video/vo-tutorial.wav`; (3) Claude sesi berikutnya mencampur voiceover + musik ke video final. Jangan memakai suara orang asli tanpa izin, jangan meniru suara siapa pun.
- Musik latar: hanya yang bebas lisensi/royalty-free dan dicatat sumbernya, atau tanpa musik. Jangan memakai lagu berhak cipta.
- Naskah dulu, baru rekam: tulis naskah kedua video (adegan, durasi, teks layar, narasi) di `video/NASKAH.md`, lalu produksi mengikuti naskah itu.

## Isi adegan promosi (urutan usulan, boleh disesuaikan asal semua fitur utama kena)

Pembuka logo/judul → avatar jalan di open space (WASD + kamera) → duduk di meja claim sendiri, papan nama → masuk ruang meeting kaca, kunci ruangan → mic/kamera nyala, share screen, badge REC → sepeda/mobil kecil → wave/joget/backflip/selebrasi → Sudut Game (Duel Refleks/Ular Tangga) → arena boxing → toa pengumuman → penutup ajakan + alamat.

## Isi tutorial (wajib semua)

1. Buka alamat kantor, lewati peringatan sertifikat (Advanced → Proceed).
2. Daftar: email + username/password + kode undangan, masukkan OTP.
3. Gerak: WASD/panah, klik lantai, Shift lari, putar/zoom kamera, loncat Spasi.
4. Claim meja (C), mode terbuka/tertutup, ketuk.
5. Space: meja pribadi vs ruangan vs area terbuka — siapa mendengar siapa.
6. Mic (M), kamera (V), share screen, record + unduh WebM.
7. Kunci ruangan (L), ketuk (K).
8. Emote: wave G, joget Z, backflip F, selebrasi X, menu Q. Duduk/naik kendaraan E.
9. Game, boxing, toa.
10. Custom karakter + avatar foto.

## Keluaran

- Folder `video/` di proyek: `NASKAH.md`, `promo-huddlespace.mp4`, `tutorial-huddlespace.mp4`, thumbnail PNG tiap video.
- Update LAPORAN.md bagian video: cara produksi, alat, sumber musik, durasi/resolusi akhir, yang belum terverifikasi jujur (mis. suara dua arah tidak terekam).
- Commit lokal, jangan push. Jangan mengubah kode aplikasi kecuali menemukan bug yang menghalangi perekaman — catat bug-nya, jangan perbaiki diam-diam di luar brief perbaikan.
- Akun yang dipakai merekam: akun uji sendiri, jangan menampilkan email/password/kode undangan asli di video. Kode undangan di tutorial disamarkan.
- LARANGAN HAPUS DATA PRODUKSI berlaku penuh: no bulk DELETE/TRUNCATE/cleanup; baris tes hanya ID persis sesi yang sama, dilaporkan dulu, dengan persetujuan Mada.
- Berhenti setelah laporan selesai.
