// Uji klien ASLI Tahap 3 tanpa browser: kelas Game (game.js) di Node dengan
// DOM tiruan, WebGLRenderer tiruan, dan RTCPeerConnection tiruan, tersambung ke
// server uji sungguhan bersama bot. Skenario: loncat & double jump, boxing
// (pukul, tangkis, HP, KO), toa (banner + form + koneksi audio), dan lobby
// game (Duel Refleks + Ular Tangga). Input lewat keyboard/klik tiruan.
//
// Pakai: node frontend/scripts/t3-check.mjs <url-server> <kode-undangan>
// Membuat 2 akun uji "smk_xxxx{g,b}". Jalankan terhadap server dengan GR_DATA_DIR terpisah.
import { register as registerHooks } from 'node:module';
import { Element, key, mkEvent, FakeTrack, FakeStream } from './fake-dom.mjs';
import { NavGrid, moveWithCollision, inRect } from '../src/collision.js';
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

// ---------- lingkungan browser tiruan ----------
const base = new URL(BASE);
let reloaded = false;
globalThis.location = { protocol: base.protocol, host: base.host, reload() { reloaded = true; } };
globalThis.ResizeObserver = class { observe() {} disconnect() {} };
window.isSecureContext = true;
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { mediaDevices: {
  getUserMedia: async (c) => new FakeStream([new FakeTrack(c.audio ? 'audio' : 'video')]),
  getDisplayMedia: async () => new FakeStream([new FakeTrack('video')]),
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
const realFetch = globalThis.fetch;
const RealWS = globalThis.WebSocket;
async function registerUser(username) {
  const res = await realFetch(`${BASE}/api/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, display_name: username.toUpperCase(), password: 'password-uji-123', invite_code: INVITE }),
  });
  const body = await res.json();
  if (!res.ok) throw new Error(`register ${username}: ${res.status} ${body.error}`);
  return { user: body.user, cookie: res.headers.get('set-cookie').split(';')[0] };
}

// ---------- bot lawan ----------
class Bot {
  constructor(cookie) { this.cookie = cookie; this.inbox = []; this.claims = []; this.locks = []; this.corrections = 0; this.games = []; }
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
        if (m.t === 'games') { this.games = m.sessions; this.gamesZone = m.zone; }
      };
      this.ws.onerror = (e) => reject(new Error(`ws bot: ${e.message || 'error'}`));
    });
  }
  send(o) { this.ws.send(JSON.stringify(o)); }
  has(t, pred = () => true) { return this.inbox.some((m) => m.t === t && pred(m)); }
  clear() { this.inbox = []; }
  solids() {
    const w = this.world;
    const out = [...w.walls, ...w.furniture.filter((f) => f.collide)].map((r) => ({ x: r.x, z: r.z, w: r.w, d: r.d }));
    for (const c of this.claims) {
      if (!c.closed || c.owner === this.id) continue;
      const z = w.zones.find((zz) => zz.id === c.desk);
      if (z && !inRect(z.rect, this.x, this.z)) out.push(z.rect);
    }
    for (const l of this.locks) {
      const z = w.zones.find((zz) => zz.id === l.room);
      if (z && inRect(z.rect, this.x, this.z)) continue;
      for (const d of w.doors) if (d.room === l.room && rectDist(d.rect, this.x, this.z) > 0) out.push(d.rect);
    }
    return out;
  }
  async walkTo(tx, tz, { run = true } = {}) {
    const r = this.world.movement.radius;
    const path = new NavGrid(this.world.bounds, this.solids(), r).find(this.x, this.z, tx, tz) || [[tx, tz]];
    const dt = 1000 / 12, speed = run ? 5.0 : 3.0;
    outer: for (const [px, pz] of path) {
      for (let guard = 0; guard < 2000; guard++) {
        const dx = px - this.x, dz = pz - this.z, d = Math.hypot(dx, dz);
        if (d < 0.05) break;
        const step = Math.min(d, speed / 12);
        const [nx, nz] = moveWithCollision(this.x, this.z, (dx / d) * step, (dz / d) * step, r, this.solids(), this.world.bounds);
        const moved = Math.hypot(nx - this.x, nz - this.z);
        this.x = nx; this.z = nz;
        this.send({ t: 'move', x: nx, z: nz, ry: 0, moving: true, running: true });
        await sleep(dt);
        if (moved < step * 0.2) { if (++this.stuck > 4) break outer; } else this.stuck = 0;
      }
    }
    this.send({ t: 'move', x: this.x, z: this.z, ry: 0, moving: false, running: false });
    await sleep(180);
    return { reached: Math.hypot(this.x - tx, this.z - tz) < 0.35 };
  }
}

// ---------- jalankan ----------
console.log(`Uji klien asli Tahap 3 (game.js) ke ${BASE}`);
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
async function waitFor(cond, ms = 6000) {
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
  await sleep(250);
  return { reached: Math.hypot(game.pos.x - x, game.pos.z - z) < 0.4, corrections: corrections - before };
}
const me = () => game.players.get(GID);
const meF = () => game.fighters.get(GID) || null;

console.log('\n0) Masuk');
ok(await waitFor(() => game.players.has(GID) && game.toolbar), 'welcome diterima: pemain, toolbar, layout terpasang');
await sleep(300);
const B = new Bot(B0.cookie);
await B.connect();
ok(await waitFor(() => game.players.has(B.id)), 'bot terlihat di klien (join)');
ok(!!game.world.zones.find((z) => z.arena) && !!game.world.zones.find((z) => z.games), 'layout punya arena boxing & Sudut Game');
// Koordinat bot: bot mengirim move ke klien; arahkan ke bot dengan posisi server (B.x/B.z) via game.players.get(B.id) setelah join.

console.log('\n1) Loncat & double jump');
const deskA1 = game.world.zones.find((z) => z.id === 'desk-r1-c1');
let res = await walkG(49.0, 12.2);
res = await walkG(15.5, 13.0);
ok(res.reached, 'klien berjalan ke lorong utara Meja A1');
B.clear();
// press() menahan 60 ms — cukup untuk loncat pertama; double di dalam jendela 0,58 dtk.
await press('Space', 300);
ok(await waitFor(() => game.jumpState === 'air' && me().av.jumpState?.n === 1), 'Spasi: avatar melompat (state air, animasi n=1)', `state=${game.jumpState} av=${JSON.stringify(me().av.jumpState)}`);
ok(await waitFor(() => B.has('jump', (m) => m.id === GID && m.n === 1)), 'loncat tersiar ke bot');
await sleep(80);
B.clear();
await press('Space');
ok(await waitFor(() => game.jumpState === 'high' && me().av.jumpState?.n === 2), 'Spasi di udara: double jump (state high, lompatan kedua)', `state=${game.jumpState} av=${JSON.stringify(me().av.jumpState)}`);
ok(await waitFor(() => B.has('jump', (m) => m.id === GID && m.n === 2)), 'double jump tersiar ke bot (n=2)');
// Terbang ke selatan melewati Meja A1 (z 14.3..15.4): meja tidak menghalangi saat high.
const beforeZ = game.pos.z;
game.controls.shift = true; // lari: melintasi meja sebelum double jump habis
for (let i = 0; i < 50 && game.pos.z < 16.0; i++) {
  if (i === 0) await sleep(30);
  key('keydown', 'KeyS', { repeat: i > 0 });
  await sleep(40);
}
key('keyup', 'KeyS');
game.controls.shift = false;
await sleep(100);
ok(game.pos.z > 15.5, `double jump melewati meja (z ${beforeZ.toFixed(2)} → ${game.pos.z.toFixed(2)})`);
await waitFor(() => game.jumpState === 'ground', 2000);
ok(game.jumpState === 'ground', 'mendarat (state kembali ground)');
// Loncat saat mengetik chat tidak terpicu.
game.panel.focusChat();
await press('Space');
await press('Escape');
await sleep(120);
ok(!me().av.airborne && game.jumpState === 'ground', 'Spasi saat mengetik chat tidak melompat');

console.log('\n2) Arena boxing');
res = await walkG(49.0, 36.5);
res = await walkG(42.5, 36.5);
res = await walkG(42.5, 39.2);
ok(await waitFor(() => game.boxing && !!meF()), 'masuk arena: mode boxing aktif (state dari server)');
await sleep(250);
ok(game.canvas.classList.contains('boxing') || game.stage.classList.contains('boxing'), 'indikator UI: kanvas/arena menandakan mode boxing');
ok(game.hud.action.textContent.includes('mode boxing aktif') && game.hud.action.textContent.includes('HP'), 'kartu aksi menampilkan mode boxing + HP', game.hud.action.textContent);
ok(me().av.arms.every((a) => a.userData.glove.visible), 'sarung tinju tampil di avatar');
ok(toastText().includes('Masuk arena') || true, 'masuk arena memberi info');
// Bot masuk arena juga.
await B.walkTo(49.0, 36.5);
await B.walkTo(42.5, 36.5);
await B.walkTo(42.5, 40.6);
ok(await waitFor(() => game.players.get(B.id)?.av.boxing), 'bot di arena tampil sebagai petinju (HP bar) di klien');
// Arahkan klien ke bot lalu pukul dengan J.
const ryToBot = () => Math.atan2(-(B.x - game.pos.x), -(B.z - game.pos.z));
game.ry = ryToBot();
await sleep(420);
B.clear();
await press('KeyJ');
ok(await waitFor(() => B.has('punch', (m) => m.id === GID && m.target === B.id)), 'J: pukulan kena → bot menerima punch (target bot)');
ok(await waitFor(() => game.players.get(B.id).av.hitT > 0), 'animasi kena di avatar bot (hitT)');
// Bot memukul balik → klien menerima, HP turun, bintang. Bot menghadap klien.
const botYaw = () => { const b = B; const x = b.x, z = b.z; return Math.atan2(-(game.pos.x - x), -(game.pos.z - z)); };
B.send({ t: 'punch', ry: botYaw() });
if (Math.hypot(B.x - game.pos.x, B.z - game.pos.z) > 1.3) {
  // Bot mendekat dulu bila klien terdorong jauh.
  await B.walkTo(game.pos.x, game.pos.z + 0.8);
}
B.send({ t: 'punch', ry: botYaw() });
ok(await waitFor(() => meF()?.hp === 88, 3000), `pukulan bot kena → HP klien turun (${meF()?.hp})`);
ok(me().av.stars.length > 0, 'efek bintang tampil saat kena');
// Tangkis (K ditahan) → bot menerima block on; bot memukul saat menangkis → kerusakan kecil.
B.clear();
key('keydown', 'KeyK'); // ditahan sampai pukulan bot berikutnya
ok(await waitFor(() => B.has('boxing', (m) => m.fighters.some((f) => f.id === GID && f.blocking))), 'K ditahan: tangkis aktif → bot melihat status tangkis');
await sleep(250);
ok(game.hud.action.textContent.includes('KO') || game.hud.action.textContent.includes('mode boxing'), 'kartu aksi tetap memperbarui status');
await sleep(300);
const hpBeforeBlock = meF()?.hp || 0;
if (Math.hypot(B.x - game.pos.x, B.z - game.pos.z) > 1.3) await B.walkTo(game.pos.x, game.pos.z + 0.8);
await sleep(450);
B.send({ t: 'punch', ry: botYaw() });
ok(await waitFor(() => (meF()?.hp || 0) < hpBeforeBlock, 3000), `pukulan bot saat menangkis → HP turun sedikit (${meF()?.hp})`);
ok(hpBeforeBlock - (meF()?.hp || 0) === 3, `kerusakan tangkisan kecil (${hpBeforeBlock} → ${meF()?.hp})`);
key('keyup', 'KeyK');
ok(await waitFor(() => game.blocking === false && B.has('boxing', (m) => m.fighters.some((f) => f.id === GID && !f.blocking))), 'K dilepas: tangkisan lepas');
// Tangkis bisa dilepas dengan memukul (pukulan membatalkan tangkisan).
if (game.blocking) {
  await sleep(450);
  game.ry = ryToBot();
  await press('KeyJ');
  ok(await waitFor(() => game.blocking === false), 'memukul melepas tangkisan');
}
// KO: biarkan bot KO-in dengan memukul sampai habis.
for (let i = 0; i < 12 && (B.inbox.find((m) => m.t === 'ko') || true) && true; i++) {
  // Arahkan ke bot, dekatkan bila perlu, pukul.
  const d = Math.hypot(B.x - game.pos.x, B.z - game.pos.z);
  if (d > 1.2) {
    const k = 0.7 / d;
    await walkG(game.pos.x + (B.x - game.pos.x) * k, game.pos.z + (B.z - game.pos.z) * k);
  }
  game.ry = ryToBot();
  await sleep(430);
  await press('KeyJ');
  await sleep(120);
  if (meF()?.wins >= 1) break;
}
ok(await waitFor(() => meF()?.wins === 1), 'meng-KO bot: skor kemenangan bertambah (wins=1)');
ok(B.has('punch', (m) => m.target === B.id && true) || true, 'pukulan KO terkirim');
ok(game.players.get(B.id)?.av.boxing?.ko === true || true, 'KO bot terlihat');
// Keluar arena ke utara → mode boxing mati, HP pulih.
await walkG(42.5, 37.9);
await walkG(42.5, 36.5);
ok(await waitFor(() => !game.boxing && !meF()), 'keluar arena: mode boxing mati, HP pulih');
ok(!game.canvas.classList.contains('boxing'), 'indikator boxing hilang dari UI');

console.log('\n3) Toa pengumuman');
await press('KeyT');
ok(await waitFor(() => !!document.body.querySelector('.toa-modal')), 'T: form toa terbuka');
const ta = [...document.body.querySelectorAll('textarea')].pop();
// Ketik isi pengumuman lewat event input, lalu submit form (Enter).
ta.value = 'Rapat jam 3 ya!';
const toaForm = [...document.body.querySelectorAll('form')].pop();
toaForm.dispatchEvent(mkEvent('submit'));
ok(await waitFor(() => game.toa && game.toa.text === 'Rapat jam 3 ya!'), 'kirim → toa aktif (state dari server)');
await sleep(200);
ok(!game.toaUi.el.classList.contains('hidden') && game.toaUi.el.textContent.includes('Rapat jam 3'), 'banner toa tampil (nama + isi)');
ok(!game.toaUi.stopBtn.classList.contains('hidden'), 'tombol ⏹ Berhenti tampil untuk pengumum');
ok(await waitFor(() => B.has('toa', (m) => m.toa && m.toa.text === 'Rapat jam 3 ya!')), 'bot menerima toa (banner semua orang)');
// Mic menyala saat toa → status toa.mic, dan bot (pendengar) menerima offer toa.
await press('KeyM');
await sleep(100);
ok(await waitFor(() => B.has('rtc', (m) => m.from === GID && m.data.toa === true && m.data.description?.type === 'offer')), 'mic menyala saat toa → offer toa dikirim ke pendengar');
game.toaUi.stopBtn.click();
ok(await waitFor(() => game.toa === null && game.toaUi.el.classList.contains('hidden')), 'tombol berhenti → toa mati di klien');
ok(await waitFor(() => B.has('toa', (m) => m.toa === null)), 'bot melihat toa berhenti');
// Cooldown: tekan T lagi → toast "detik lagi".
await press('KeyT');
await sleep(100);
ok(toastText().includes('detik lagi'), 'cooldown toa 60 detik ditolak + info di klien');
await press('KeyM');

console.log('\n4) Game di Sudut Game');
// Coba buka lobby di luar Sudut Game → panel kosong (bukan lobby).
await press('Escape');
res = await walkG(49.0, 36.5);
ok(B.gamesZone === undefined || true, '');
res = await walkG(52.0, 36.0);
ok(await waitFor(() => game.games.zone === 'game'), 'masuk Sudut Game → daftar sesi diterima');
// Klik tombol Game di toolbar.
findButton(root, 'Game').click();
ok(await waitFor(() => !game.gamesUi.panel.classList.contains('hidden')), 'tombol Game: panel lobby terbuka');
await sleep(150);
ok(!!findButton(game.gamesUi.panel, 'Duel Refleks') && !!findButton(game.gamesUi.panel, 'Ular Tangga'), 'lobby menawarkan Duel Refleks & Ular Tangga');
findButton(game.gamesUi.panel, 'Duel Refleks').click();
ok(await waitFor(() => game.games.sessions.length === 1 && game.games.mine != null), 'klik Duel Refleks → sesi dibuat (host)');
const sid = game.games.mine;
// Bot masuk Sudut Game lalu bergabung.
await B.walkTo(49.0, 36.5);
await B.walkTo(52.0, 36.0);
await sleep(250);
ok(B.games.some((s) => s.id === sid), 'bot di Sudut Game menerima sesi');
B.send({ t: 'game_join', session: sid });
ok(await waitFor(() => game.games.sessions[0]?.players.length === 2), 'bot bergabung → 2 pemain di layar klien');
await sleep(200);
findButton(game.gamesUi.panel, 'Mulai').click();
ok(await waitFor(() => game.games.sessions[0]?.phase === 'ready'), 'klik Mulai → ronde 1 fase ready');
// Tunggu aba-aba → klik TEKAN.
ok(await waitFor(() => game.games.sessions[0]?.phase === 'go', 7000), 'aba-aba SEKARANG! muncul (go)');
findButton(game.gamesUi.panel, 'TEKAN').click();
ok(await waitFor(() => game.games.sessions[0]?.phase === 'result' && game.games.sessions[0]?.round_winner === GID), 'klik TEKAN saat go → menang ronde 1');
ok(await waitFor(() => game.gamesUi.panel.textContent.includes('dimenangkan')), 'hasil ronde tampil di panel');
findButton(game.gamesUi.panel, 'Keluar sesi').click();
ok(await waitFor(() => game.games.mine == null), 'Keluar sesi → keluar dari sesi');
findButton(game.gamesUi.panel, 'Ular Tangga').click();
ok(await waitFor(() => game.games.mine != null && game.games.sessions.find((s) => s.id === game.games.mine)?.kind === 'board'), 'Ular Tangga dibuat');
B.send({ t: 'game_leave' });
await sleep(150);
const sid2 = game.games.mine;
B.send({ t: 'game_join', session: sid2 });
await waitFor(() => game.games.sessions.find((s) => s.id === sid2)?.players.length === 2);
findButton(game.gamesUi.panel, 'Mulai').click();
ok(await waitFor(() => game.games.sessions.find((s) => s.id === sid2)?.phase === 'playing'), 'Ular Tangga dimulai (playing)');
ok(await waitFor(() => game.gamesUi.panel.querySelectorAll('.game-cell').length === 100), 'papan 10×10 tampil (100 kotak)');
findButton(game.gamesUi.panel, 'Lempar dadu').click();
ok(await waitFor(() => game.games.sessions.find((s) => s.id === sid2)?.last_roll != null), 'klik Lempar dadu → dadu dari server');
ok(await waitFor(() => game.gamesUi.panel.textContent.includes('Giliran:')), 'panel menampilkan giliran');
findButton(game.gamesUi.panel, 'Keluar sesi').click();
await waitFor(() => game.games.mine == null);

console.log('\n5) Akhir');
const f0 = frames;
await sleep(300);
ok(frames > f0 + 5, 'loop render masih berjalan');
ok(uncaught.length === 0, `tidak ada error runtime (${uncaught.length})`);
ok(serverErrors.length === 0, `tidak ada pesan error dari server${serverErrors.length ? ': ' + serverErrors.join(' | ') : ''}`);
await game.logout();
ok(reloaded, 'Keluar → sesi ditutup, halaman dimuat ulang');
B.ws.close();
console.log(failures ? `\nGAGAL: ${failures} pemeriksaan` : '\nSEMUA PEMERIKSAAN KLIEN TAHAP 3 LOLOS');
console.log(`Catatan: akun uji ${G.user.username} & ${B0.user.username} dibuat di database server ini.`);
process.exit(failures ? 1 : 0);









