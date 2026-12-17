@echo off
setlocal
rem Buat sertifikat HTTPS lokal di data\certs (tanpa Docker).
rem Isi GR_TLS_HOSTS di .env dengan IP LAN laptop ini dulu (lihat README).
rem Tambahkan --force untuk membuat ulang sertifikat server.
cd /d "%~dp0\.."
cargo run --release --manifest-path backend\Cargo.toml -- gen-cert %*
echo.
echo Lalu di .env isi:  GR_TLS_AUTO=1   (atau GR_TLS_CERT=data/certs/server.crt dan GR_TLS_KEY=data/certs/server.key)
pause
