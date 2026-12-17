# HuddleSpace — Brief Ganti Nama Produk (untuk Claude Code)

Keputusan Mada 18 Des 2026: produk ini namanya **HuddleSpace**, bukan Gather Rust. Repo GitHub privat sudah `madajabbar/huddlespace`. Tugasmu: ganti semua branding yang terlihat pengguna dari Gather Rust menjadi HuddleSpace, tanpa mengubah perilaku aplikasi.

Tambahan keputusan Mada 18 Des 2026: **nama ruang bisa diubah admin** (custom). HuddleSpace adalah nama bawaan; admin dapat menggantinya dari panel admin, misalnya menjadi nama tim/kantornya, dan nama itu yang tampil ke semua pengguna.

## Yang diganti

- Judul tab browser, judul/header di UI, halaman login/daftar, teks sambutan, toast, label toa, nama file unduhan record (mis. `huddlespace-rekaman-....webm`), dan teks lain yang menyebut Gather Rust.
- README.md dan LAPORAN.md: nama produk di judul dan isi menjadi HuddleSpace. Riwayat commit lama tidak diubah.
- `docker-compose.yml`: `container_name: huddlespace`, `image: huddlespace:latest`. Nama volume `gather-data` JANGAN diganti (data yang sudah ada harus tetap terbaca); cukup beri komentar bahwa namanya warisan.
- `.env.example` dan komentar konfigurasi yang menyebut nama lama.
- `start.bat` judul jendela bila ada.

## Nama ruang custom oleh admin

- Pengaturan nama ruang disimpan persisten di database (tabel settings yang sudah ada bila ada; migrasi aditif + backup otomatis seperti pola sebelumnya). Nilai bawaan: `HuddleSpace`.
- Panel admin: kolom nama ruang + tombol simpan. Hanya admin yang bisa mengubah; server menolak non-admin. Validasi: tidak kosong setelah trim, maks 40 karakter, teks biasa (escape saat ditampilkan, tidak ada HTML mentah).
- Nama custom tampil menggantikan HuddleSpace di: judul tab, header UI, halaman login/daftar, teks sambutan, label toa, dan awalan nama file unduhan record. Perubahan berlaku untuk pengguna yang sedang online tanpa restart server (broadcast lewat WebSocket yang sudah ada, atau minimal saat reload berikutnya — catat pilihanmu di laporan).
- Perubahan nama tercatat di log audit yang sudah ada (siapa, dari nama apa ke nama apa, kapan).
- Tes: admin ganti nama → tampil di login dan header; non-admin ditolak; nama kosong/terlalu panjang ditolak; restart server nama tetap; kembalikan ke HuddleSpace untuk data uji lokal.

## Yang TIDAK diganti

- Nama folder proyek lokal, nama binary/crate `gather-rust`, nama file brief, variabel `GR_*`, nama database dan volume. Itu internal, menggantinya berisiko tanpa manfaat.
- Perilaku, fitur, dan teks yang sudah lulus testing selain nama produk.
- Jangan menyebut Gather (produk pihak ketiga) di UI/README sebagai nama atau perbandingan merek.

## Verifikasi

- Cari sisa teks "Gather Rust" dan "gather-rust" di frontend, backend, README: yang tersisa hanya boleh yang internal di daftar tidak-diganti di atas; laporkan daftar sisanya.
- `cargo test`, clippy, fmt, build frontend, smoke yang ada: semua lolos.
- Jalankan server, buktikan halaman login menampilkan HuddleSpace (curl HTML/judul cukup, catat buktinya).
- Update LAPORAN.md bagian ganti nama: yang diganti, yang sengaja tidak, hasil tes.
- Commit lokal, lalu push ke origin main (`git push origin HEAD:main`). Repo privat madajabbar/huddlespace.
- LARANGAN HAPUS DATA PRODUKSI berlaku penuh: no bulk DELETE/TRUNCATE/cleanup; baris tes hanya ID persis sesi yang sama, dilaporkan dulu, dengan persetujuan Mada.
- Berhenti setelah laporan selesai. Setelah ini, brief video (BRIEF-VIDEO-PROMO-TUTORIAL.md) memakai branding HuddleSpace.
