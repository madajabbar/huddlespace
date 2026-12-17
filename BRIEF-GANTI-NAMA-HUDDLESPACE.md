# HuddleSpace — Brief Ganti Nama Produk (untuk Claude Code)

Keputusan Mada 18 Des 2026: produk ini namanya **HuddleSpace**, bukan Gather Rust. Repo GitHub privat sudah `madajabbar/huddlespace`. Tugasmu: ganti semua branding yang terlihat pengguna dari Gather Rust menjadi HuddleSpace, tanpa mengubah perilaku aplikasi.

## Yang diganti

- Judul tab browser, judul/header di UI, halaman login/daftar, teks sambutan, toast, label toa, nama file unduhan record (mis. `huddlespace-rekaman-....webm`), dan teks lain yang menyebut Gather Rust.
- README.md dan LAPORAN.md: nama produk di judul dan isi menjadi HuddleSpace. Riwayat commit lama tidak diubah.
- `docker-compose.yml`: `container_name: huddlespace`, `image: huddlespace:latest`. Nama volume `gather-data` JANGAN diganti (data yang sudah ada harus tetap terbaca); cukup beri komentar bahwa namanya warisan.
- `.env.example` dan komentar konfigurasi yang menyebut nama lama.
- `start.bat` judul jendela bila ada.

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
