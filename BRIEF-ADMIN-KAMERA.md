# HuddleSpace — Brief Admin Grant + Kamera Berkedip (untuk Claude Code)

Tiga hal dari uji langsung Mada 18 Des 2026 pagi. Kerjakan persis ini, tanpa fitur lain.

## 1. Admin bisa memberi/mencabut admin

- Panel admin: daftar pengguna terdaftar dengan status adminnya, tombol "Jadikan admin" untuk pengguna biasa dan "Cabut admin" untuk admin lain.
- Server: hanya admin yang bisa mengubah status admin orang lain; non-admin ditolak. Admin tidak bisa mencabut admin dirinya sendiri bila dia satu-satunya admin tersisa (selalu harus ada minimal satu admin). Perubahan persisten di database, tercatat log audit (siapa memberi/mencabut siapa, kapan).
- Pengguna yang baru diberi admin langsung mendapat akses panel admin tanpa daftar ulang (minimal saat reload; broadcast bila mudah).
- Tes: admin memberi admin ke pengguna kedua → pengguna kedua bisa membuka panel admin dan mengganti nama ruang; pencabutan bekerja; non-admin ditolak server; admin terakhir tidak bisa mencabut dirinya.

## 2. Hapus tulisan "login pertama jadi admin" di depan

- Halaman login/daftar tidak lagi menampilkan teks yang menyebut pengguna pertama/login pertama menjadi admin, atau teks sejenis yang membocorkan mekanisme itu. Perilakunya tetap: akun pertama otomatis admin, hanya tidak diumumkan di UI.
- Cek juga teks bantuan/tooltip lain yang menyebut hal yang sama; hapus semuanya dari UI. README boleh tetap menyebutnya untuk operator.

## 3. Kamera berkedip terang-redup

- Gejala Mada: pratinjau kamera sendiri terlihat kedat-kedut, terang-redup bergantian.
- Cari akar masalahnya di kode media/tile video: periksa apakah elemen video dibuat ulang, `srcObject` dipasang berulang, track di-replace berkala, constraint frameRate/exposure berubah, atau render loop menimpa tile. Perbaiki penyebabnya, jangan menambal gejala.
- Bila ternyata bukan kode aplikasi (mis. auto-exposure kamera/lampu ruangan), buktikan dengan pengujian dan tulis di laporan apa buktinya, plus setelan constraint yang paling stabil (mis. frameRate tetap) bila itu membantu tanpa mengorbankan kualitas.
- Tes regresi media yang ada tetap lolos; catat jujur yang tidak bisa diverifikasi tanpa kamera sungguhan.

## Verifikasi dan penutup

- `cargo test`, clippy, fmt, build frontend, smoke yang ada: semua lolos.
- Update LAPORAN.md: tiga hal di atas, akar masalah kamera, hasil tes, yang belum terverifikasi.
- Commit lokal, push `git push origin HEAD:main` ke repo privat madajabbar/huddlespace.
- LARANGAN HAPUS DATA PRODUKSI berlaku penuh: no bulk DELETE/TRUNCATE/cleanup; baris tes hanya ID persis sesi yang sama, dilaporkan dulu, dengan persetujuan Mada.
- Berhenti setelah laporan selesai.
