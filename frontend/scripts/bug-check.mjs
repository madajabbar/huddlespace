// Uji regresi perbaikan bug hasil testing Iofi (17 Des 2026), klien ASLI di Node
// (DOM tiruan, WebGL tiruan) tersambung ke server uji sungguhan. Jalurnya sama
// dengan pengguna: klik minimap, tombol keyboard, klik tombol toolbar.
//
// Pakai:
//   node frontend/scripts/bug-check.mjs <url-server> <kode-undangan> [file-state]
//   (restart server)
//   node frontend/scripts/bug-check.mjs <url-server> <kode-undangan> --after-restart <file-state>
// Fase pertama membuat 1 akun uji "smk_xxxxi" (jalankan terhadap server dengan
// GR_DATA_DIR terpisah) dan menyimpan cookie + id-nya ke file-state supaya fase
// kedua bisa memeriksa claim meja setelah server di-restart.
import { register as registerHooks } from 'node:module';
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Element, key, mkEvent, FakeTrack, FakeStream } from './fake-dom.mjs';
import { inRect } from '../src/collision.js';
import { registerVerified } from '../../scripts/register-otp.mjs';

registerHooks('./shim/loader.mjs', import.meta.url);

const BASE = process.argv[2] || 'http://127.0.0.1:8788';
const INVITE = process.argv[3] || 'kode-lokal-uji';
const AFTER = process.argv[4] === '--after-restart';
const STATE = AFTER ? process.argv[5] : process.argv[4];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const ok = (cond, label, extra = '') => {
  console.log(`${cond ? '  ✔' : '  ✘'} ${label}${cond || !extra ? '' : `  [${extra}]`}`);
  if (!cond) failures++;
};
const uncaught = [];
process.on('uncaughtException', (e) => { uncaught.push(e); console.log('  ⚠ error tak tertangkap:', (e && e.stack) || e); });
process.on('unhandledRejection', (e) => { uncaught.push(e); console.log('  ⚠ promise ditolak tanpa penanganan:', (e && e.stack) || e); });

// ---------- lingkungan browser tiruan ----------
const base = new URL(BASE);
globalThis.location = { protocol: base.protocol, host: base.host, reload() {} };
globalThis.ResizeObserver = class { observe() {} disconnect() {} };
window.isSecureContext = true;
// Mode perangkat: 'ok' | 'none' (tidak ada device) | 'denied' (izin ditolak) | 'cancel' (share dibatalkan)
let deviceMode = process.env.DEV_MODE || 'ok';
const mediaErr = (name, msg) => Object.assign(new Error(msg), { name });
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { mediaDevices: {
  getUserMedia: async (c) => {
    if (deviceMode === 'hang') return new Promise(() => {});
    if (deviceMode === 'none') throw mediaErr('NotFoundError', 'Requested device not found');
    if (deviceMode === 'denied') throw mediaErr('NotAllowedError', 'Permission denied');
    return new FakeStream([new FakeTrack(c.audio ? 'audio' : 'video')]);
  },
  getDisplayMedia: async () => {
    if (deviceMode === 'hang') return new Promise(() => {});
    if (deviceMode === 'cancel') throw mediaErr('NotAllowedError', 'Permission denied by user');
    if (deviceMode === 'denied') throw mediaErr('NotAllowedError', 'Permission denied by system');
    if (deviceMode === 'none') throw mediaErr('NotFoundError', 'no screen');
    return new FakeStream([new FakeTrack('video')]);
  },
} } });
class FakePC {
  constructor() { this.signalingState = 'stable'; this.connectionState = 'new'; this.senders = []; }
  addTrack(track) {
    const s = { track, replaceTrack: async (t) => { s.track = t; } };
    this.senders.push(s);
    queueMicrotask(() => this.onnegotiationneeded && this.onnegotiationneeded());
    return s;
  }
  async setLocalDescription() { this.signalingState = 'have-local-offer'; this.localDescription = { type: 'offer', sdp: 'v=0' }; }
  async setRemoteDescription() {}
  async addIceCandidate() {}
  restartIce() {}
  close() { this.signalingState = 'closed'; }
}
globalThis.RTCPeerConnection = FakePC;
const realCreateUrl = URL.createObjectURL;
URL.createObjectURL = (b) => realCreateUrl(b);

const realFetch = globalThis.fetch;
const RealWS = globalThis.WebSocket;

console.log(`Uji perbaikan bug (klien asli) ke ${BASE}${AFTER ? ' — fase setelah restart server' : ''}`);
let G;
if (AFTER) {
  G = JSON.parse(readFileSync(STATE, 'utf8'));
} else {
  const tag = Math.random().toString(36).slice(2, 6);
  G = await registerVerified(realFetch, BASE, INVITE, `smk_${tag}i`);
}
console.log(`  akun uji: ${G.user.username} (id ${G.user.id})`);
globalThis.fetch = (url, opts = {}) => realFetch(typeof url === 'string' && url.startsWith('/') ? BASE + url : url, { ...opts, headers: { ...(opts.headers || {}), Cookie: G.cookie } });
globalThis.WebSocket = class extends RealWS { constructor(url, opts) { super(url, opts || { headers: { Cookie: G.cookie } }); } };

const { Game } = await import('../src/game.js');
const root = new Element('div');
document.body.append(root);
let game = new Game(root, G.user);
const GID = G.user.id;
let frames = 0;
const hookGame = (g) => {
  const origLoop = g.loop.bind(g);
  g.loop = (...a) => { frames++; return origLoop(...a); };
};
hookGame(game);

async function waitFor(cond, ms = 5000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { if (cond()) return true; await sleep(20); }
  return !!cond();
}
const toastText = () => game.hud.toasts.textContent;
const clearToasts = () => { for (const t of [...game.hud.toasts.children]) t.remove(); };
async function press(code, hold = 0) { key('keydown', code); if (hold) await sleep(hold); key('keyup', code); await sleep(40); }
const zoneId = () => (game.world.zones.find((zz) => inRect(zz.rect, game.pos.x, game.pos.z)) || {}).id || null;
function clickMinimap(x, z) {
  const W = game.world.bounds;
  // DOM tiruan: getBoundingClientRect = 800×600.
  game.minimap.canvas.dispatchEvent(mkEvent('click', { clientX: (x / W.w) * 800, clientY: (z / W.d) * 600 }));
}
async function moved(fn, ms = 600) {
  const x0 = game.pos.x, z0 = game.pos.z;
  await fn();
  await sleep(ms);
  return Math.hypot(game.pos.x - x0, game.pos.z - z0);
}

const DESK = 'desk-r2-c4'; // "Meja B4", sama dengan laporan Iofi
const plateKey = (g) => (g.office.deskVisuals.get(DESK) || {}).key || '';

if (AFTER) {
  console.log('\nBug 2) Claim meja setelah server di-restart');
  ok(await waitFor(() => game.players.has(GID), 15000), 'sesi lama tetap berlaku, welcome diterima');
  const c = game.claims.find((x) => x.desk === DESK);
  ok(!!c && c.owner === GID, `claim ${DESK} masih ada dari server`, JSON.stringify(game.claims));
  ok(plateKey(game).startsWith(`${GID}|${G.user.display_name || G.user.username}|`), 'papan nama meja menampilkan nama pemilik', plateKey(game));
  ok(uncaught.length === 0, `tidak ada error runtime (${uncaught.length})`);
  console.log(failures ? `\nGAGAL: ${failures} pemeriksaan` : '\nSEMUA PEMERIKSAAN LOLOS');
  process.exit(failures ? 1 : 0);
}

console.log('\n0) Masuk');
ok(await waitFor(() => game.players.has(GID) && game.toolbar), 'welcome diterima');

console.log('\nBug 7) Emoji yang tidak ada di font emoji Windows 10');
// Segoe UI Emoji di Windows 10 berhenti di Emoji 11/12: blok U+1FA70–U+1FAFF
// (🫡 🪜 🪑 …) tampil sebagai kotak (tofu).
const risky = [];
const walk = (dir) => {
  for (const ent of readdirSync(dir, { withFileTypes: true })) {
    const f = `${dir}/${ent.name}`;
    if (ent.isDirectory()) walk(f);
    else if (/\.(js|html|css)$/.test(ent.name)) {
      for (const ch of readFileSync(f, 'utf8')) {
        const cp = ch.codePointAt(0);
        if (cp >= 0x1fa70 && cp <= 0x1faff) risky.push(`${f.replace(/.*\/src\//, 'src/')}: ${ch}`);
      }
    }
  }
};
walk(fileURLToPath(new URL('../src', import.meta.url)).replace(/\\/g, '/'));
ok(risky.length === 0, 'tidak ada emoji blok U+1FA70–1FAFF di frontend', risky.join(', '));
const { GESTURES } = await import('../src/ui/toolbar.js');
const salute = GESTURES.find((gg) => gg[0] === 'salute');
ok(!!salute && salute[1] !== '🫡', `ekspresi Hormat memakai emoji yang tersedia (${salute && salute[1]})`);

console.log('\nBug 6) Papan nama ruangan di lantai & neon tidak terpotong / menembus dinding');
{
  // Label lantai: plane rebah di y 0.012. Seluruh persegi (setelah skala) harus
  // berada di dalam ruangannya dan tidak di "bayangan" dinding depan ±1,7 m yang
  // menutupinya dari kamera (ruang yang cukup dalam).
  const rooms = game.world.zones.filter((z) => z.kind === 'room');
  const bad = [];
  let n = 0;
  for (const m of game.office.root.children) {
    if (!m.geometry || !m.geometry.parameters || Math.abs(m.position.y - 0.012) > 1e-6) continue;
    const w = m.geometry.parameters.width * m.scale.x, hgt = m.geometry.parameters.height * m.scale.y;
    const turned = Math.abs(m.rotation.z) > 0.1;
    const hw = (turned ? hgt : w) / 2, hd = (turned ? w : hgt) / 2;
    const room = rooms.find((z) => inRect(z.rect, m.position.x, m.position.z));
    if (!room) continue;
    n++;
    const r = room.rect;
    if (m.position.x - hw < r.x || m.position.x + hw > r.x + r.w || m.position.z - hd < r.z || m.position.z + hd > r.z + r.d) {
      bad.push(`${room.id} (${(m.position.x - hw).toFixed(2)}..${(m.position.x + hw).toFixed(2)} vs ${r.x}..${r.x + r.w})`);
    }
  }
  ok(n >= rooms.length && bad.length === 0, `${n} label lantai di ${rooms.length} ruangan, semuanya di dalam dinding`, bad.join('; '));
  const santaiLbl = game.office.root.children.find((m) => m.geometry && m.geometry.parameters && Math.abs(m.position.y - 0.012) < 1e-6 && inRect(game.world.zones.find((z) => z.id === 'santai').rect, m.position.x, m.position.z));
  const sr = game.world.zones.find((z) => z.id === 'santai').rect;
  ok(santaiLbl && sr.z + sr.d - santaiLbl.position.z >= 1.9, `label RUANG SANTAI tidak tertutup dinding depan (${santaiLbl && (sr.z + sr.d - santaiLbl.position.z).toFixed(2)} m dari dinding)`);
  // Neon tidak bertumpuk dengan papan nama pintu (y ±2.45–2.75 di atas pintu) yang
  // menghadap arah sama (keduanya bidang satu sisi: arah berbeda tak terlihat bersamaan).
  // Dulu: neon SANTAI (y 2.13–2.68) tepat di depan papan "Ruang Santai".
  const signs = game.world.doors.map((dd) => ({ x0: dd.rect.x, x1: dd.rect.x + dd.rect.w, z0: dd.rect.z, z1: dd.rect.z + dd.rect.d, side: dd.side }));
  const clash = (game.world.decor || []).filter((dc) => dc.type === 'neon').filter((dc) => {
    const y = typeof dc.y === 'number' ? dc.y : 2.4;
    return y > 1.9 && signs.some((sg) => sg.side === dc.face && (dc.face === 'S' || dc.face === 'N'
      ? Math.abs((sg.z0 + sg.z1) / 2 - dc.z) < 0.6 && dc.x > sg.x0 - 1.5 && dc.x < sg.x1 + 1.5
      : Math.abs((sg.x0 + sg.x1) / 2 - dc.x) < 0.6 && dc.z > sg.z0 - 1.5 && dc.z < sg.z1 + 1.5));
  });
  ok(clash.length === 0, 'neon dinding tidak menumpuk papan nama pintu', clash.map((c) => c.text).join(', '));
}

console.log('\nBug 1) Avatar macet di Ruang Santai setelah kunci/mic/kamera/share/record/toa');
const santai = game.world.zones.find((z) => z.id === 'santai');
// Klik minimap tepat di tengah ruangan = di atas meja kopi (penghalang). Dulu:
// A* gagal, jalan lurus, tertahan dinding, berhenti di luar ruangan.
clickMinimap(santai.rect.x + santai.rect.w / 2, santai.rect.z + 3);
ok(await waitFor(() => zoneId() === 'santai' && !game.path, 30000), 'klik minimap ke tengah Ruang Santai (meja kopi) → tetap masuk ke sisi terdekat', `pos ${game.pos.x.toFixed(1)},${game.pos.z.toFixed(1)}`);
await press('KeyL');
ok(await waitFor(() => game.locks.some((l) => l.room === 'santai')), 'L → terkunci');
await press('KeyL');
ok(await waitFor(() => !game.locks.length), 'L lagi → terbuka');
await press('KeyL');
ok(await waitFor(() => game.locks.some((l) => l.room === 'santai')), 'L → terkunci lagi (keluar saat terkunci)');
await press('KeyM');
ok(await waitFor(() => !!game.media.mic), 'M → mic menyala');
await press('KeyV');
ok(await waitFor(() => !!game.media.cam), 'V → kamera menyala');
game.toolbar.shareBtn.click();
ok(await waitFor(() => !!game.media.screen), 'Share → berbagi layar');
await sleep(200);
ok(game.mediaUi.stageEl.classList.contains('mini'), 'layar sendiri tampil sebagai pratinjau kecil (tidak menutupi avatar/minimap/joystick)');
game.toolbar.recBtn.click();
ok(await waitFor(() => !!game.recorder), 'Record → merekam');
await press('KeyT');
const ta = document.body.querySelectorAll('textarea').pop();
ok(!!ta, 'T → form toa terbuka');
ta.value = 'Tes toa';
ta.closest('form').dispatchEvent(mkEvent('submit'));
ok(await waitFor(() => game.toa && game.toa.id === GID), 'toa aktif (banner)');
await sleep(300);
ok(game.toolbar.toaBtn.textContent.includes('Stop toa'), 'tombol toa berubah jadi "Stop toa" selama toa-mu aktif');
const doorOut = game.world.doors.find((d) => d.room === 'santai');
const outX = doorOut.rect.x + doorOut.rect.w / 2, outZ = doorOut.rect.z + doorOut.rect.d + 2.5;
const f0 = frames;
game.walkTo(outX, outZ);
ok(await waitFor(() => zoneId() !== 'santai' && !game.path, 15000), 'klik lantai di luar pintu → avatar keluar ruangan', `pos ${game.pos.x.toFixed(2)},${game.pos.z.toFixed(2)} zona ${zoneId()}`);
ok(frames > f0 + 10, 'loop render tetap berjalan');
let d = await moved(() => press('KeyS', 500));
ok(d > 0.3, `S tetap menggerakkan avatar (${d.toFixed(2)} m)`);
d = await moved(() => press('ArrowLeft', 500));
ok(d > 0.3, `panah kiri tetap menggerakkan avatar (${d.toFixed(2)} m)`);
d = await moved(async () => { game.controls.joy = { x: 1, y: 0, active: true }; await sleep(500); game.controls.joy = { x: 0, y: 0, active: false }; });
ok(d > 0.3, `joystick tetap menggerakkan avatar (${d.toFixed(2)} m)`);
d = await moved(async () => { clickMinimap(30, 20); await waitFor(() => !game.path, 15000); }, 100);
ok(d > 2, `klik minimap setelahnya tetap jalan (${d.toFixed(2)} m)`);

console.log('\nBug 1b) Loop tidak mati karena satu error per frame');
const realFrame = game.frame.bind(game);
let boom = 3;
game.frame = () => { if (boom-- > 0) throw new Error('error uji di frame'); return realFrame(); };
const f1 = frames;
await sleep(400);
game.frame = realFrame;
ok(frames > f1 + 5, 'loop tetap berjalan setelah frame melempar error');
d = await moved(() => press('KeyW', 500));
ok(d > 0.3, `W tetap menggerakkan avatar setelah error frame (${d.toFixed(2)} m)`);

console.log('\nBug 5) Tekan Toa lagi menghentikan toa; cooldown terlihat');
clearToasts();
await press('KeyT');
ok(await waitFor(() => !game.toa), 'T saat toa-mu aktif → banner berhenti');
ok(toastText().includes('Toa dihentikan') && toastText().includes('detik lagi'), 'toast: toa dihentikan + sisa cooldown', toastText());
await sleep(300);
ok(game.toolbar.toaBtn.classList.contains('cooldown') && /Toa \d+d/.test(game.toolbar.toaBtn.textContent), `tombol toa menampilkan cooldown (${game.toolbar.toaBtn.textContent})`);
clearToasts();
const nForms = document.body.querySelectorAll('textarea').length;
await press('KeyT');
ok(document.body.querySelectorAll('textarea').length === nForms && toastText().includes('detik lagi'), 'T lagi saat cooldown → tidak membuka form, toast sisa detik', toastText());

console.log('\nBug 3) Mic/kamera/share tanpa perangkat, izin ditolak, share dibatalkan');
if (game.media.mic) await press('KeyM');
if (game.media.cam) await press('KeyV');
if (game.media.screen) { game.media.stopShare(); await sleep(100); }
await waitFor(() => !game.media.mic && !game.media.cam && !game.media.screen);
const btnNormal = (b) => !b.classList.contains('pending') && !b.classList.contains('active') && b.classList.contains('off');
async function expectFail(mode, act, kind, re, label) {
  deviceMode = mode;
  clearToasts();
  act();
  const shown = await waitFor(() => re.test(toastText()), 3000);
  await sleep(100);
  const btn = game.toolbar[`${kind}Btn`];
  ok(shown, `${label}: toast "${(toastText().match(re) || [''])[0]}"`, toastText());
  ok(!game.media[kind === 'share' ? 'screen' : kind] && btnNormal(btn) && !game.mediaPending[kind], `${label}: tombol kembali normal`, btn.className);
}
await expectFail('none', () => press('KeyM'), 'mic', /Mikrofon tidak ditemukan/, 'mic tanpa perangkat');
await expectFail('none', () => press('KeyV'), 'cam', /Kamera tidak ditemukan/, 'kamera tanpa perangkat');
await expectFail('none', () => game.toolbar.shareBtn.click(), 'share', /Tidak ada layar/, 'share tanpa layar');
await expectFail('denied', () => press('KeyM'), 'mic', /Izin mikrofon ditolak/, 'izin mic ditolak');
await expectFail('denied', () => press('KeyV'), 'cam', /Izin kamera ditolak/, 'izin kamera ditolak');
await expectFail('denied', () => game.toolbar.shareBtn.click(), 'share', /ditolak sistem operasi/, 'izin share ditolak sistem');
await expectFail('cancel', () => game.toolbar.shareBtn.click(), 'share', /Berbagi layar dibatalkan/, 'share dibatalkan');
// Browser yang tidak menjawab: tombol menandai "menunggu", toast petunjuk muncul.
deviceMode = 'hang';
clearToasts();
await press('KeyM');
await sleep(100);
ok(game.toolbar.micBtn.classList.contains('pending'), 'izin mic belum dijawab → tombol ditandai menunggu');
ok(await waitFor(() => /Menunggu izin mikrofon/.test(toastText()), 3000), 'toast petunjuk "Menunggu izin mikrofon…"', toastText());
clearToasts();
await press('KeyM');
ok(/Masih menunggu izin mikrofon/.test(toastText()), 'tekan M lagi saat menunggu → toast, bukan permintaan ganda', toastText());
d = await moved(() => press('KeyD', 500));
ok(d > 0.3, `avatar tetap bisa bergerak saat izin menggantung (${d.toFixed(2)} m)`);
deviceMode = 'ok';

console.log('\nBug 2) Claim meja bertahan setelah reload');
const desk = game.world.zones.find((z) => z.id === DESK);
game.walkTo(desk.rect.x + desk.rect.w / 2, desk.rect.z + desk.rect.d - 0.4);
ok(await waitFor(() => !game.path && zoneId() === DESK, 30000), `berjalan ke ${desk.name}`, `zona ${zoneId()}`);
await press('KeyC');
ok(await waitFor(() => game.claims.some((c) => c.desk === DESK && c.owner === GID)), `C → ${desk.name} di-claim`);
ok(plateKey(game).startsWith(`${GID}|`), 'papan nama menampilkan pemilik', plateKey(game));
// "Reload": tutup sambungan lama, buat klien baru dari nol.
game.net.close();
const root2 = new Element('div');
document.body.append(root2);
game = new Game(root2, G.user);
ok(await waitFor(() => game.players.has(GID), 15000), 'reload: welcome diterima');
ok(game.claims.some((c) => c.desk === DESK && c.owner === GID), 'reload: claim masih ada');
ok(plateKey(game).startsWith(`${GID}|`), 'reload: papan nama menampilkan pemilik', plateKey(game));
if (STATE) {
  writeFileSync(STATE, JSON.stringify(G));
  console.log(`  state akun disimpan untuk fase setelah restart: ${STATE}`);
}

ok(uncaught.length === 0, `tidak ada error runtime (${uncaught.length})`);

console.log(failures ? `\nGAGAL: ${failures} pemeriksaan` : '\nSEMUA PEMERIKSAAN LOLOS');
process.exit(failures ? 1 : 0);
