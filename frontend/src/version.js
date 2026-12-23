// Auto-refresh versi baru: setelah server di-deploy ulang (docker compose
// rebuild), tab yang sedang terbuka memuat ulang sendiri tanpa
// Ctrl+Shift+R manual.
//
// Cara kerja: server menyuntik <meta name="gr-build"> berisi penanda versi
// build yang dimuat halaman ini, dan menyajikan penanda yang sama di
// /api/version. Modul ini membandingkan keduanya berkala (15 detik), saat
// tab kembali terlihat, saat browser online lagi, dan saat WebSocket
// tersambung kembali (game.js memanggil checkVersionNow). Bila beda:
// tampilkan pemberitahuan lalu reload sekali. Anti-loop: versi yang sudah
// pernah di-reload dicatat di sessionStorage dan tidak di-reload lagi.
// Bila pengguna sedang merekam / berbagi layar, reload ditunda sampai
// selesai, dengan pilihan "Muat ulang sekarang" bila memang mau.

const CHECK_MS = 15000;
const RELOADED_KEY = 'gr-reloaded-version';

let loaded = null; // versi build halaman ini (dari meta gr-build)
let busyCheck = () => false; // true bila sedang record/share
let promptFn = null; // (teks, [[label, fn], ...]) => void, dari HUD game
let promptedFor = null; // versi yang sudah diberi prompt sibuk
let reloading = false;
let started = false;

/** Game mendaftarkan pemeriksa sibuk + penampil prompt (toast HUD). */
export function setVersionBusyCheck(fn, prompt) {
  busyCheck = fn || (() => false);
  promptFn = prompt || null;
}

/** Cek sekarang juga (mis. setelah WebSocket tersambung kembali). */
export function checkVersionNow() {
  void check();
}

export function startVersionWatch() {
  if (started) return;
  started = true;
  void check();
  setInterval(() => void check(), CHECK_MS);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) void check();
  });
  window.addEventListener('online', () => void check());
}

async function check() {
  if (reloading) return;
  if (!loaded) {
    loaded = document.querySelector('meta[name="gr-build"]')?.content || null;
  }
  let version;
  try {
    const res = await fetch('/api/version', { cache: 'no-store', credentials: 'same-origin' });
    if (!res.ok) return;
    version = (await res.json())?.version;
  } catch {
    return; // server sedang restart/deploy: coba lagi di cek berikutnya
  }
  if (!version) return;
  if (!loaded) {
    // Mode dev (Vite) tanpa meta: versi pertama jadi patokan.
    loaded = version;
    return;
  }
  if (version === loaded) return;
  try {
    if (sessionStorage.getItem(RELOADED_KEY) === version) return; // anti-loop
  } catch { /* sessionStorage tidak tersedia: lanjut, flag reloading menjaga */ }
  if (busyCheck()) {
    if (promptedFor !== version && promptFn) {
      promptedFor = version;
      promptFn(
        'Versi baru tersedia. Halaman akan dimuat ulang setelah rekaman/berbagi layar selesai.',
        [['Muat ulang sekarang (rekaman/berbagi berhenti)', () => reload(version)]],
      );
    }
    return; // ditunda; cek berkala berikutnya memuat ulang begitu tidak sibuk
  }
  reload(version);
}

function reload(version) {
  if (reloading) return;
  reloading = true;
  try { sessionStorage.setItem(RELOADED_KEY, version); } catch { /* abaikan */ }
  const el = document.createElement('div');
  el.textContent = 'Versi baru tersedia, memuat ulang…';
  el.style.cssText = 'position:fixed;right:16px;bottom:16px;z-index:9999;'
    + 'background:#1b1426;color:#fff;padding:12px 16px;border-radius:12px;'
    + 'font:14px system-ui,sans-serif;box-shadow:0 8px 30px rgba(0,0,0,.35)';
  document.body.append(el);
  setTimeout(() => location.reload(), 700);
}
