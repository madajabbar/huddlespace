// Uji end-to-end klien ASLI tanpa browser: kelas Game (game.js) dijalankan di
// Node dengan DOM tiruan, WebGLRenderer tiruan (shim/), dan getUserMedia /
// RTCPeerConnection tiruan, tersambung ke server uji sungguhan lewat WebSocket
// bersama satu bot. Input lewat event keyboard tiruan (keydown/keyup) dan klik
// tombol UI — jalur yang sama dengan pengguna. Loop render, HUD, minimap, panel,
// strip media, dan scene berjalan tiap frame; error runtime apa pun = gagal.
//
// Yang TIDAK dibuktikan di sini: gambar 3D sungguhan, audio/video nyata, dan
// negosiasi WebRTC sungguhan antar browser (lihat checklist manual di LAPORAN.md).
//
// Pakai: node frontend/scripts/game-check.mjs <url-server> <kode-undangan>
// Membuat 2 akun uji "smk_xxxx{g,b}" — jalankan terhadap server dengan GR_DATA_DIR terpisah.
import { register as registerHooks } from 'node:module';
import { Element, key, mkEvent, FakeTrack, FakeStream } from './fake-dom.mjs';
import { NavGrid, moveWithCollision, inRect } from '../src/collision.js';
import { registerVerified } from '../../scripts/register-otp.mjs';

registerHooks('./shim/loader.mjs', import.meta.url);

const BASE = process.argv[2] || 'http://127.0.0.1:8788';
const INVITE = process.argv[3] || 'kode-lokal-uji';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const ok = (cond, label, extra = '') => {
  console.log(`${cond ? '  ✔' : '  ✘'} ${label}${cond || !extra ? '' : `  [${extra}]`}`);
  if (!cond) failures++;
};
const uncaught = [];
process.on('uncaughtException', (e) => { uncaught.push(e); console.log('  ⚠ error tak tertangkap:', (e && e.stack) || e); });
process.on('unhandledRejection', (e) => { uncaught.push(e); console.log('  ⚠ promise ditolak tanpa penanganan:', (e && e.stack) || e); });
const rectDist = (r, x, z) => Math.hypot(Math.max(r.x - x, 0, x - (r.x + r.w)), Math.max(r.z - z, 0, z - (r.z + r.d)));

// ---------- lingkungan browser tiruan untuk game.js ----------
const base = new URL(BASE);
let reloaded = false;
globalThis.location = { protocol: base.protocol, host: base.host, reload() { reloaded = true; } };
globalThis.ResizeObserver = class { observe() {} disconnect() {} };
window.isSecureContext = true;
let displayCalls = 0;
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { mediaDevices: {
  getUserMedia: async (c) => new FakeStream([new FakeTrack(c.audio ? 'audio' : 'video')]),
  getDisplayMedia: async () => { displayCalls++; return new FakeStream([new FakeTrack('video')]); },
} } });
class FakePC {
  constructor() { this.signalingState = 'stable'; this.connectionState = 'new'; this.senders = []; }
  addTrack(track) {
    const s = { track, replaceTrack: async (t) => { s.track = t; } };
    this.senders.push(s);
    queueMicrotask(() => this.onnegotiationneeded && this.onnegotiationneeded());
    return s;
  }
  async setLocalDescription() { this.signalingState = 'have-local-offer'; this.localDescription = { type: 'offer', sdp: `v=0 tiruan ${this.senders.length} track` }; }
  async setRemoteDescription() {}
  async addIceCandidate() {}
  restartIce() {}
  close() { this.signalingState = 'closed'; }
}
globalThis.RTCPeerConnection = FakePC;
const downloads = [];
const realCreateUrl = URL.createObjectURL;
URL.createObjectURL = (b) => { if (b && b.type === 'video/webm') downloads.push(b); return realCreateUrl(b); };

const realFetch = globalThis.fetch;
const RealWS = globalThis.WebSocket;
async function registerUser(username) {
  return registerVerified(realFetch, BASE, INVITE, username);
}

// ---------- bot lawan (WebSocket langsung) ----------
class Bot {
  constructor(cookie) { this.cookie = cookie; this.inbox = []; this.claims = []; this.locks = []; this.corrections = 0; }
  connect() {
    return new Promise((resolve, reject) => {
      this.ws = new RealWS(BASE.replace(/^http/, 'ws') + '/ws', { headers: { Cookie: this.cookie } });
      this.ws.onmessage = (ev) => {
        const m = JSON.parse(ev.data);
        this.inbox.push(m);
        if (m.t === 'welcome') {
          this.id = m.you; this.world = m.world; this.claims = m.claims; this.locks = m.locks;
          const me = m.players.find((p) => p.id === m.you);
          this.x = me.x; this.z = me.z;
          resolve();
        }
        if (m.t === 'claims') this.claims = m.claims;
        if (m.t === 'locks') this.locks = m.locks;
        if (m.t === 'correct') { this.corrections++; this.x = m.x; this.z = m.z; }
      };
      this.ws.onerror = (e) => reject(new Error(`ws bot: ${e.message || 'error'}`));
    });
  }
  send(o) { this.ws.send(JSON.stringify(o)); }
  has(t, pred = () => true) { return this.inbox.some((m) => m.t === t && pred(m)); }
  count(t, pred = () => true) { return this.inbox.filter((m) => m.t === t && pred(m)).length; }
  solids() {
    const w = this.world;
    const out = [...w.walls, ...w.furniture.filter((f) => f.collide)].map((r) => ({ x: r.x, z: r.z, w: r.w, d: r.d }));
    for (const l of this.locks) {
      const z = w.zones.find((zz) => zz.id === l.room);
      if (z && inRect(z.rect, this.x, this.z)) continue;
      for (const d of w.doors) if (d.room === l.room && rectDist(d.rect, this.x, this.z) > 0) out.push(d.rect);
    }
    return out;
  }
  async walkTo(tx, tz) {
    const r = this.world.movement.radius;
    const path = new NavGrid(this.world.bounds, this.solids(), r).find(this.x, this.z, tx, tz) || [[tx, tz]];
    const dt = 1 / 12;
    let stuck = 0;
    outer: for (const [px, pz] of path) {
      for (let guard = 0; guard < 3000; guard++) {
        const dx = px - this.x, dz = pz - this.z;
        const d = Math.hypot(dx, dz);
        if (d < 0.05) break;
        const step = Math.min(d, 5.0 * dt);
        const [nx, nz] = moveWithCollision(this.x, this.z, (dx / d) * step, (dz / d) * step, r, this.solids(), this.world.bounds);
        const moved = Math.hypot(nx - this.x, nz - this.z);
        this.x = nx; this.z = nz;
        this.send({ t: 'move', x: nx, z: nz, ry: 0, moving: true, running: true });
        await sleep(dt * 1000);
        if (moved < step * 0.2) { if (++stuck > 4) break outer; } else stuck = 0;
      }
    }
    this.send({ t: 'move', x: this.x, z: this.z, ry: 0, moving: false, running: false });
    await sleep(200);
    return { reached: Math.hypot(this.x - tx, this.z - tz) < 0.3 };
  }
}

// ---------- jalankan ----------
console.log(`Uji klien asli (game.js) ke ${BASE}`);
const tag = Math.random().toString(36).slice(2, 6);
const G = await registerUser(`smk_${tag}g`);
const B0 = await registerUser(`smk_${tag}b`);
console.log(`  akun uji: ${G.user.username} (id ${G.user.id}), ${B0.user.username} (id ${B0.user.id})`);
globalThis.fetch = (url, opts = {}) => realFetch(typeof url === 'string' && url.startsWith('/') ? BASE + url : url, { ...opts, headers: { ...(opts.headers || {}), Cookie: G.cookie } });
globalThis.WebSocket = class extends RealWS { constructor(url, opts) { super(url, opts || { headers: { Cookie: G.cookie } }); } };

const { Game } = await import('../src/game.js');
const { WebGLRenderer } = await import('./shim/three-shim.mjs');
const root = new Element('div');
document.body.append(root);
const game = new Game(root, G.user);
const GID = G.user.id;
let frames = 0;
const origLoop = game.loop.bind(game);
game.loop = (...a) => { frames++; return origLoop(...a); };
let corrections = 0;
const serverErrors = [];
const origOnMessage = game.onMessage.bind(game);
game.onMessage = (m) => {
  if (m.t === 'correct') corrections++;
  if (m.t === 'error') serverErrors.push(m.message);
  origOnMessage(m);
};

async function waitFor(cond, ms = 5000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { if (cond()) return true; await sleep(20); }
  return !!cond();
}
const toastText = () => game.hud.toasts.textContent;
const findButton = (rootEl, text) => [...rootEl.querySelectorAll('button')].find((b) => b.textContent.includes(text)) || null;
async function press(code, hold = 0) { key('keydown', code); if (hold) await sleep(hold); key('keyup', code); await sleep(40); }
async function walkG(x, z, { run = true, timeout = 40000 } = {}) {
  const before = corrections;
  game.controls.shift = run;
  game.walkTo(x, z);
  await waitFor(() => !game.path, timeout);
  game.controls.shift = false;
  await sleep(200);
  return { reached: Math.hypot(game.pos.x - x, game.pos.z - z) < 0.35, corrections: corrections - before };
}
const me = () => game.players.get(GID);

console.log('\n0) Masuk');
ok(await waitFor(() => game.players.has(GID) && game.toolbar), 'welcome diterima: pemain, toolbar, layout terpasang');
// Panel WASD bisa disembunyikan/dimunculkan lagi, pilihan tersimpan.
ok(game.keysToggle && !game.keysWrap.classList.contains('hidden'), 'panel WASD tampil dengan tombol sembunyikan');
game.keysToggle.click();
ok(game.keysWrap.classList.contains('hidden') && game.keysToggle.textContent.includes('Tombol gerak')
  && localStorage.getItem(`hs_keys_hidden_${GID}`) === '1', 'panel WASD disembunyikan, tombol kecil untuk memunculkan lagi, tersimpan');
game.keysToggle.click();
ok(!game.keysWrap.classList.contains('hidden') && localStorage.getItem(`hs_keys_hidden_${GID}`) === '0', 'panel WASD dimunculkan lagi lewat tombol yang sama');
await sleep(300);
ok(frames > 5 && WebGLRenderer.instances[0].renders > 5, `loop render berjalan (${frames} frame)`);
ok(game.vehicleList.length >= 4 && game.world.seats.length > 20, `kendaraan (${game.vehicleList.length}) & kursi (${game.world.seats.length}) dari server`);
const B = new Bot(B0.cookie);
await B.connect();
const bName = B0.user.display_name;
ok(await waitFor(() => game.players.has(B.id)), 'bot terlihat di klien (join)');

console.log('\n1) Suara & sinyal WebRTC tercakup space');
let res = await walkG(2, 8.5);
ok(res.reached && res.corrections === 0, 'klien berjalan (A* + tabrakan) ke Ruang Meeting Besar tanpa koreksi server', `pos ${game.pos.x.toFixed(2)},${game.pos.z.toFixed(2)} koreksi ${res.corrections}`);
ok(game.space.id === 'meeting-besar' && game.stage.textContent.includes('Ruang Meeting Besar'), 'badge space menampilkan Ruang Meeting Besar');
await B.walkTo(4, 8.5);
ok(await waitFor(() => game.peers.has(B.id) && game.media.peers.has(B.id)), 'bot masuk → terhubung; koneksi WebRTC (mesh) dibuat ke bot');
await press('KeyM');
ok(await waitFor(() => B.has('media', (m) => m.id === GID && m.mic)), 'tombol M: mic aktif → status mic terlihat bot');
ok(await waitFor(() => B.has('rtc', (m) => m.from === GID && m.data.description && m.data.description.type === 'offer')), 'offer WebRTC dari klien sampai ke bot lewat server');
await sleep(150);
ok(game.toolbar.micBtn.querySelector('.ico').textContent === '🎙️' && game.toolbar.micBtn.classList.contains('active'), 'tombol Mic di toolbar menyala');

console.log('\n2) Berbagi layar & REC');
B.send({ t: 'share', on: true, stream: 'layar-bot' });
ok(await waitFor(() => game.players.get(B.id)?.flags.screen && !game.mediaUi.stageEl.classList.contains('hidden')), 'bot berbagi layar → panggung besar muncul di klien');
ok(game.mediaUi.stageTitle.textContent.includes(bName), 'judul panggung menyebut presenter');
ok(game.mediaUi.fixedPos && game.mediaUi.stageEl.classList.contains('fixed-locked')
  && game.mediaUi.shareSize === 'penuh' && game.stage.classList.contains('presenting'),
  'presentasi penonton Penuh terkunci di tempat tetap, tata letak presentasi aktif');
game.mediaUi.sizeBtns.kecil.click();
ok(game.mediaUi.stageEl.classList.contains('mini') && !game.mediaUi.fixedPos,
  'Kecil → panel kecil bebas digeser');
game.mediaUi.sizeBtns.sedang.click();
ok(!game.mediaUi.stageEl.classList.contains('mini') && game.mediaUi.fixedPos
  && game.mediaUi.shareSize === 'sedang',
  'Sedang → terkunci lagi di tempat tetap');
game.mediaUi.sizeBtns.penuh.click();
ok(game.mediaUi.shareSize === 'penuh' && game.mediaUi.fixedPos,
  'Penuh → presentasi besar terkunci');
await game.toggleShare();
ok(displayCalls === 0 && toastText().includes('satu presenter per space'), 'klien tidak bisa ikut berbagi (satu presenter per space)');
B.send({ t: 'record', on: true });
ok(await waitFor(() => game.mediaUi.rec.textContent.includes('REC')), 'bot merekam → badge REC tampil di klien');
ok(await waitFor(() => game.players.get(B.id).av.flags.rec === true && game.app.textContent.includes('🔴')), 'REC terlihat di nameplate & daftar orang');
  game.toolbar.recBtn.click();
  ok(game.recorder === null && toastText().includes('Hanya presenter'), 'klik Record bukan presenter ditolak');
  B.send({ t: 'record', on: false });
  B.send({ t: 'share', on: false });
  await sleep(300);
  await game.toggleShare();
  game.toolbar.recBtn.click();
  ok(await waitFor(() => B.has('media', (m) => m.id === GID && m.recording)), 'presenter klik Record, bot melihat klien merekam');
await sleep(1300);
ok(/REC 00:0[1-2]/.test(game.mediaUi.rec.textContent) && /00:0[1-2]/.test(game.toolbar.recBtn.textContent), 'badge "REC mm:ss" + durasi di tombol Record');
res = await walkG(7, 12.2);
ok(await waitFor(() => game.recorder === null && downloads.length === 1), 'keluar ruangan → rekaman berhenti otomatis & file WebM diunduh');
ok(downloads[0] && downloads[0].size > 0 && toastText().includes('Rekaman disimpan'), `rekaman ${downloads[0] ? downloads[0].size : 0} byte + notifikasi tersimpan`);
ok(await waitFor(() => B.has('media', (m) => m.id === GID && !m.recording)), 'bot melihat REC klien berhenti');
ok(await waitFor(() => !game.media.peers.has(B.id)), 'keluar ruangan → koneksi WebRTC ke bot ditutup');
B.send({ t: 'share', on: false });
B.send({ t: 'record', on: false });

console.log('\n3) Kunci ruangan + ketuk');
await B.walkTo(7.5, 13);
res = await walkG(2, 8.5);
ok(res.reached && res.corrections === 0, 'klien kembali ke dalam ruangan');
await press('KeyL');
ok(await waitFor(() => game.locks.some((l) => l.room === 'meeting-besar')), 'tombol L: ruangan terkunci (state dari server)');
await sleep(700);
ok(game.toolbar.lockBtn.querySelector('.lbl').textContent === 'Buka' && game.office.doorLocks.get('meeting-besar').group.visible, 'toolbar "Buka" + panel kunci merah di pintu');
ok(game.hud.action.textContent.includes('dikunci oleh'), 'kartu aksi: "dikunci oleh …" + tombol buka');
res = await B.walkTo(7, 8.5);
ok(!res.reached, 'bot tertahan di pintu terkunci');
B.send({ t: 'knock', zone: 'meeting-besar' });
ok(await waitFor(() => toastText().includes('mengetuk')), 'klien menerima ketukan (toast + bunyi)');
const kt = [...game.hud.toasts.children].find((t) => t.textContent.includes('mengetuk'));
findButton(kt, 'Buka kunci').click();
ok(await waitFor(() => !game.locks.length && !B.locks.length), 'tombol "Buka kunci" di toast → ruangan terbuka untuk semua');
res = await B.walkTo(7, 8.5);
ok(res.reached, 'bot bisa masuk setelah dibuka');

console.log('\n4) Duduk');
const seat = game.world.seats.find((s) => s.zone === 'lounge');
const front = [seat.x - Math.sin(seat.ry) * 0.95, seat.z - Math.cos(seat.ry) * 0.95];
res = await walkG(front[0], front[1]);
ok(res.reached && res.corrections === 0, 'klien berjalan ke depan sofa Lounge');
await sleep(150);
ok(game.hud.action.textContent.includes('Duduk'), 'kartu aksi menawarkan "E Duduk"');
await press('KeyE');
ok(await waitFor(() => game.seat === seat.id && me().av.pose === 'sit'), 'tombol E: duduk, pose duduk menghadap arah sofa');
ok(Math.abs(game.ry - seat.ry) < 1e-6 && B.has('seat', (m) => m.id === GID && m.seat === seat.id), 'arah hadap = arah sofa; bot melihat klien duduk');
const c0 = corrections;
key('keydown', 'KeyW');
ok(await waitFor(() => game.seat === null && me().av.pose === 'stand'), 'tombol gerak saat duduk → berdiri');
await sleep(400);
key('keyup', 'KeyW');
await sleep(200);
ok(corrections === c0, 'berjalan lagi setelah berdiri tanpa koreksi server');
res = await walkG(front[0], front[1]);
await press('KeyE');
ok(await waitFor(() => game.seat === seat.id), 'duduk lagi');
B.inbox = [];
await press('KeyF');
ok(await waitFor(() => game.seat === null && B.has('gesture', (m) => m.id === GID && m.kind === 'backflip')), 'F saat duduk → berdiri lalu salto (terlihat bot)');

console.log('\n5) Gerakan');
await sleep(1300);
B.inbox = [];
await press('KeyF');
await press('KeyF');
await sleep(400);
ok(B.count('gesture', (m) => m.id === GID && m.kind === 'backflip') === 1, 'F dua kali cepat → hanya satu salto (tidak bisa di-spam)');
await sleep(900);
for (const [code, kind] of [['Digit1', 'thumbs'], ['Digit2', 'clap'], ['Digit3', 'salute'], ['KeyX', 'celebrate']]) {
  B.inbox = [];
  await press(code);
  ok(await waitFor(() => B.has('gesture', (m) => m.id === GID && m.kind === kind)), `tombol ${code.replace('Digit', '').replace('Key', '')} → ${kind} tersinkron`);
  await sleep(1900);
}
await press('KeyZ');
ok(await waitFor(() => B.has('dance', (m) => m.id === GID && m.on)), 'Z → joget tersinkron');
await press('KeyZ');
await press('KeyQ');
ok(!game.toolbar.emoteMenu.classList.contains('hidden'), 'Q membuka menu Emote');
await press('Escape');
ok(game.toolbar.emoteMenu.classList.contains('hidden'), 'Escape menutup menu');

console.log('\n6) Kendaraan');
const zoneAt = (x, z) => (game.world.zones.find((zz) => inRect(zz.rect, x, z)) || {}).id || null;
const bike = game.vehicleList.find((v) => v.kind === 'bike' && v.driver == null);
const near = [[0, -1.2], [0, 1.2], [-1.2, 0], [1.2, 0]].map(([ox, oz]) => [bike.x + ox, bike.z + oz])
  .find(([x, z]) => zoneAt(x, z) === zoneAt(bike.x, bike.z) && !game.solids().some((r) => rectDist(r, x, z) < 0.35));
res = await walkG(near[0], near[1]);
ok(res.reached, `klien berjalan ke ${bike.id}`);
await sleep(150);
ok(game.hud.action.textContent.includes('Naik sepeda'), 'kartu aksi menawarkan "E Naik sepeda"');
await press('KeyE');
ok(await waitFor(() => game.vehicle === bike.id && me().av.pose === 'bike'), 'E: naik sepeda (pose mengayuh)');
const sx = game.pos.x, sz = game.pos.z;
// Tujuan di area terbuka yang jauh dari posisi sepeda sekarang (server mengingat
// posisi parkir dari uji sebelumnya).
const [dx, dz] = [[36, 38], [20, 38.5], [30, 30]].find(([x, z]) => Math.hypot(x - sx, z - sz) > 8);
const t0 = Date.now();
res = await walkG(dx, dz, { run: false });
const secs = (Date.now() - t0) / 1000 - 0.2;
const est = Math.hypot(dx - sx, dz - sz) / secs;
ok(res.reached && res.corrections === 0, 'bersepeda lewat area terbuka tanpa koreksi server');
ok(est > game.world.movement.runSpeed, `lebih cepat dari lari (≥ ${est.toFixed(1)} m/s vs lari ${game.world.movement.runSpeed} m/s)`);
const vb = game.vehicles.get(bike.id).group.position;
ok(Math.hypot(vb.x - game.pos.x, vb.z - game.pos.z) < 0.01, 'model sepeda mengikuti pengendara');
await press('KeyE');
ok(await waitFor(() => game.vehicle === null && me().av.pose === 'stand'), 'E lagi: turun');
const parked = game.vehicleList.find((v) => v.id === bike.id);
ok(parked.driver == null && Math.hypot(parked.x - dx, parked.z - dz) < 0.4, 'sepeda tetap terparkir di tempat terakhir');

console.log('\n7) Foto wajah');
game.openAvatar();
await sleep(100);
const fileInput = document.body.querySelectorAll('input').find((i) => i.type === 'file');
ok(fileInput && findButton(document.body, 'Unggah foto'), 'panel Avatar punya bagian "Foto wajah" dengan tombol Unggah');
fileInput.files = [new File([new Uint8Array(3000)], 'wajah.jpg', { type: 'image/jpeg' })];
fileInput.dispatchEvent(mkEvent('change'));
await sleep(50);
findButton(document.body, 'Pakai foto ini').click();
ok(await waitFor(() => game.me.photo && me().av.facePatch), 'crop → unggah → foto jadi tekstur wajah avatar sendiri');
ok(await waitFor(() => B.has('photo', (m) => m.id === GID && m.photo === game.me.photo)), 'bot menerima foto baru (terlihat semua orang)');
ok(findButton(document.body, 'Hapus foto'), 'tombol "Hapus foto" muncul');
findButton(document.body, 'Hapus foto').click();
ok(await waitFor(() => game.me.photo === null && !me().av.facePatch), 'hapus foto → kembali ke wajah biasa');
ok(await waitFor(() => B.has('photo', (m) => m.id === GID && m.photo === null)), 'bot melihat foto dihapus');
findButton(document.body, 'Simpan').click();
ok(await waitFor(() => toastText().includes('Avatar tersimpan') && !document.body.querySelector('.modal-wrap')), 'Simpan → avatar tersimpan, panel tertutup');


console.log('\n8) Ke Meja + colek dibalik');
// Tombol Ke Meja terlihat; sebelum claim memberi toast cara claim.
ok(game.toolbar.deskBtn.querySelector('.lbl').textContent === 'Ke Meja', 'tombol Ke Meja terlihat di toolbar');
game.toolbar.deskBtn.click();
await sleep(150);
ok(toastText().includes('belum claim meja'), 'Ke Meja sebelum claim → toast cara claim (C)');
const deskSeat = game.world.seats.find((s) => s.zone.startsWith('desk-') && !game.claims.some((c) => c.desk === s.zone));
res = await walkG(deskSeat.x, deskSeat.z);
await press('KeyC');
ok(await waitFor(() => game.claims.some((c) => c.owner === GID && c.desk === deskSeat.zone)), 'claim meja untuk uji Ke Meja');
const awayFromDesk = [[0, 4], [0, -4], [4, 0], [-4, 0], [3, 3], [-3, 3], [3, -3], [-3, -3]]
  .map(([ox, oz]) => [deskSeat.x + ox, deskSeat.z + oz])
  .find(([x, z]) => zoneAt(x, z) !== deskSeat.zone && !game.solids().some((r) => rectDist(r, x, z) < 0.35));
res = await walkG(awayFromDesk[0], awayFromDesk[1]);
game.controls.shift = true;
game.toolbar.deskBtn.click();
ok(await waitFor(() => game.seat === deskSeat.id, 20000), 'tombol Ke Meja → jalan pulang lalu langsung duduk di kursi sendiri');
game.controls.shift = false;
// Kursi dipakai orang lain: berhenti di dekat meja + toast pemakainya.
key('keydown', 'KeyW');
ok(await waitFor(() => game.seat === null), 'berdiri dari kursi meja');
await sleep(300);
key('keyup', 'KeyW');
res = await walkG(awayFromDesk[0], awayFromDesk[1]);
await B.walkTo(deskSeat.x, deskSeat.z);
B.send({ t: 'sit', seat: deskSeat.id });
ok(await waitFor(() => game.players.get(B.id)?.seat === deskSeat.id), 'bot duduk di kursi meja saya');
game.controls.shift = true;
game.toolbar.deskBtn.click();
await waitFor(() => !game.path, 20000);
game.controls.shift = false;
await sleep(300);
ok(game.seat === null && toastText().includes('sedang dipakai') && toastText().includes(bName),
  'Ke Meja saat kursi dipakai → tidak duduk, toast menyebut pemakainya');
ok(Math.hypot(game.pos.x - deskSeat.x, game.pos.z - deskSeat.z) < 2.5, 'berhenti di dekat meja saat kursi dipakai');
B.send({ t: 'stand' });
ok(await waitFor(() => !game.players.get(B.id)?.seat), 'bot berdiri dari kursi meja saya');
// Colek dibalik: pengirim (klien) jalan ke penerima (bot yang diam).
const spotNearMe = (dist) => [[dist, 0], [-dist, 0], [0, dist], [0, -dist], [dist, dist], [-dist, dist]]
  .map(([ox, oz]) => [game.pos.x + ox, game.pos.z + oz])
  .find(([x, z]) => x > 1 && z > 1 && x < game.world.bounds.w - 1 && z < game.world.bounds.d - 1
    && !game.solids().some((r) => rectDist(r, x, z) < 0.35));
let botSpot = spotNearMe(4);
await B.walkTo(botSpot[0], botSpot[1]);
const botPos0 = [B.x, B.z];
game.openProfile(B.id);
findButton(game.profilePop.el, 'Colek').click();
game.controls.shift = true;
ok(await waitFor(() => game.pathGoal && game.pathGoal.followId === B.id, 5000),
  'colek: pengirim mulai menyamperin penerima');
await waitFor(() => !game.path, 20000);
game.controls.shift = false;
ok(Math.hypot(game.pos.x - B.x, game.pos.z - B.z) <= 1.4, 'pengirim colek sampai di dekat penerima');
ok(Math.hypot(B.x - botPos0[0], B.z - botPos0[1]) < 0.1, 'penerima colek tetap di tempat (tidak jalan)');
// Penerima colek (klien) hanya popup, tidak jalan.
const posBeforePoke = [game.pos.x, game.pos.z];
B.send({ t: 'poke', to: GID });
ok(await waitFor(() => game.hud.notifies.textContent.includes('dia menyamperin kamu')),
  'penerima colek dapat popup "dia menyamperin kamu"');
await sleep(800);
ok(!game.path && Math.hypot(game.pos.x - posBeforePoke[0], game.pos.z - posBeforePoke[1]) < 0.05,
  'penerima colek tidak berjalan otomatis');
// WASD membatalkan samperin pengirim.
await sleep(5200);
botSpot = spotNearMe(4);
await B.walkTo(botSpot[0], botSpot[1]);
game.openProfile(B.id);
findButton(game.profilePop.el, 'Colek').click();
ok(await waitFor(() => !!game.path, 5000), 'colek lagi: pengirim jalan lagi');
key('keydown', 'KeyW');
await sleep(350);
key('keyup', 'KeyW');
ok(!game.path, 'WASD membatalkan jalan menyamperin colek');
// Tujuan di ruangan terkunci: toast, tidak menembus, tidak jalan.
res = await walkG(awayFromDesk[0], awayFromDesk[1]);
await B.walkTo(2, 8.5);
B.send({ t: 'lock', on: true });
ok(await waitFor(() => game.locks.some((l) => l.room === 'meeting-besar')), 'bot mengunci Ruang Meeting Besar');
await sleep(5200);
const posBeforeLocked = [game.pos.x, game.pos.z];
game.openProfile(B.id);
findButton(game.profilePop.el, 'Colek').click();
await sleep(600);
ok(!game.path && toastText().includes('terkunci')
  && Math.hypot(game.pos.x - posBeforeLocked[0], game.pos.z - posBeforeLocked[1]) < 0.05,
  'colek ke ruangan terkunci → toast, pengirim tidak jalan/menembus');
B.send({ t: 'lock', on: false });
ok(await waitFor(() => !game.locks.length), 'bot membuka kunci ruangan');
// Tujuan presentasi di podium: toast, tidak diganggu.
const spot = game.world.announceSpot;
await B.walkTo(spot.x + spot.w / 2, spot.z + spot.d / 2);
await sleep(5200);
game.openProfile(B.id);
findButton(game.profilePop.el, 'Colek').click();
await sleep(600);
ok(!game.path && toastText().includes('presentasi di podium'),
  'colek ke yang presentasi di podium → toast, pengirim tidak jalan');

console.log('\n9) Akhir');
const f0 = frames;
await sleep(300);
ok(frames > f0 + 5, 'loop render masih berjalan setelah semua skenario');
ok(uncaught.length === 0, `tidak ada error runtime (${uncaught.length})`);
ok(serverErrors.length === 0, `tidak ada pesan error dari server${serverErrors.length ? ': ' + serverErrors.join(' | ') : ''}`);
await game.logout();
ok(reloaded, 'Keluar → sesi ditutup, halaman dimuat ulang');

B.ws.close();
console.log(failures ? `\nGAGAL: ${failures} pemeriksaan` : '\nSEMUA PEMERIKSAAN KLIEN LOLOS');
console.log(`Catatan: akun uji ${G.user.username} & ${B0.user.username} dibuat di database server ini.`);
process.exit(failures ? 1 : 0);
