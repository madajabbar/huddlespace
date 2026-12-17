@echo off
setlocal
rem Gather Rust tanpa Docker (Windows). Klik dua kali atau jalankan dari CMD.
rem Prasyarat: Rust (rustup) dan Node.js. Lihat README.
cd /d "%~dp0"

if not exist ".env" (
  copy ".env.example" ".env" >nul
  echo [!] File .env belum ada, dibuat dari .env.example.
  echo     Buka .env, ganti GR_INVITE_CODE dengan kode undanganmu sendiri, lalu jalankan start.bat lagi.
  start "" notepad ".env"
  pause
  exit /b 1
)

where cargo >nul 2>nul || (echo [x] cargo tidak ditemukan. Pasang Rust dari https://rustup.rs lalu buka ulang jendela ini. & pause & exit /b 1)

if not exist "frontend\dist\index.html" (
  where npm >nul 2>nul || (echo [x] npm tidak ditemukan. Pasang Node.js LTS dari https://nodejs.org & pause & exit /b 1)
  echo [*] Build frontend pertama kali...
  pushd frontend
  if not exist "node_modules" call npm install --no-audit --no-fund || (popd & pause & exit /b 1)
  call npm run build || (popd & pause & exit /b 1)
  popd
)

echo [*] Menjalankan server (build release pertama kali bisa beberapa menit)...
echo     Tutup jendela ini atau tekan Ctrl+C untuk berhenti.
cargo run --release --manifest-path backend\Cargo.toml
pause
