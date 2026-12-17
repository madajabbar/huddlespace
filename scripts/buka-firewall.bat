@echo off
rem Buka port 8788 (TCP) di Windows Firewall untuk jaringan Private, supaya
rem teman di LAN kantor bisa masuk. Klik kanan -> "Run as administrator".
rem Menghapus aturan ini nanti:  netsh advfirewall firewall delete rule name="HuddleSpace 8788"
net session >nul 2>nul || (echo [x] Jalankan sebagai Administrator (klik kanan -^> Run as administrator). & pause & exit /b 1)
netsh advfirewall firewall add rule name="HuddleSpace 8788" dir=in action=allow protocol=TCP localport=8788 profile=private
echo.
echo Selesai. Pastikan koneksi Wi-Fi/LAN kantor di Windows bertipe "Private network".
pause
