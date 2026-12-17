// Uji branding HuddleSpace + nama ruang custom oleh admin, klien ASLI di Node
// (DOM/WebGL tiruan) ke server uji sungguhan:
// - nama bawaan HuddleSpace di /api/config, judul tab, kartu masuk, header, neon;
// - non-admin ditolak, nama kosong / >40 karakter ditolak (server + panel admin);
// - admin mengganti nama lewat panel admin → langsung tampil di klien lain yang
//   sedang online (header, judul tab, neon, banner toa), di layar masuk, dan di
//   log audit; nama berisi tanda HTML tampil sebagai teks;
// - nama dikembalikan ke HuddleSpace di akhir (data uji lokal).
//
// Pakai: node frontend/scripts/brand-check.mjs <url-server> <kode-undangan>
// Butuh server dengan GR_DATA_DIR KOSONG (akun pertama = admin) dan GR_DEV_EXPOSE_OTP=1.
// Membuat 2 akun uji "smk_…a" (admin) dan "smk_…b".
import { register as registerHooks } from 'node:module';
import { Element, mkEvent, FakeTrack, FakeStream } from './fake-dom.mjs';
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
const waitFor = async (fn, ms = 5000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (fn()) return true; await sleep(25); } return !!fn(); };
const uncaught = [];
process.on('uncaughtException', (e) => { uncaught.push(e); console.log('  ⚠ error tak tertangkap:', (e && e.stack) || e); });
process.on('unhandledRejection', (e) => { uncaught.push(e); console.log('  ⚠ promise ditolak tanpa penanganan:', (e && e.stack) || e); });

// ---------- browser tiruan ----------
const base = new URL(BASE);
globalThis.location = { protocol: base.protocol, host: base.host, reload() {} };
globalThis.ResizeObserver = class { observe() {} disconnect() {} };
window.isSecureContext = true;
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { mediaDevices: {
  getUserMedia: async (c) => new FakeStream([new FakeTrack(c.audio ? 'audio' : 'video')]),
  getDisplayMedia: async () => new FakeStream([new FakeTrack('video')]),
} } });
globalThis.RTCPeerConnection = class {
  constructor() { this.signalingState = 'stable'; this.connectionState = 'new'; }
  addTrack() { return { replaceTrack: async () => {} }; }
  async setLocalDescription() { this.localDescription = { type: 'offer', sdp: 'v=0' }; }
  async setRemoteDescription() {} async addIceCandidate() {} restartIce() {} close() {}
};
const ss = new Map();
globalThis.sessionStorage = { getItem: (k) => (ss.has(k) ? ss.get(k) : null), setItem: (k, v) => ss.set(k, String(v)), removeItem: (k) => ss.delete(k) };
globalThis.FormData = class {
  constructor(form) { this.pairs = form.querySelectorAll('input').filter((i) => i.getAttribute('name')).map((i) => [i.getAttribute('name'), i.value]); }
  [Symbol.iterator]() { return this.pairs[Symbol.iterator](); }
};

const realFetch = globalThis.fetch;
const RealWS = globalThis.WebSocket;
let cookie = ''; // cookie yang dipakai fetch/WebSocket berikutnya
globalThis.fetch = (url, opts = {}) => realFetch(typeof url === 'string' && url.startsWith('/') ? BASE + url : url, { ...opts, headers: { ...(opts.headers || {}), ...(cookie ? { Cookie: cookie } : {}) } });
globalThis.WebSocket = class extends RealWS { constructor(url, opts) { super(url, opts || { headers: { Cookie: cookie } }); } };
const putName = (ck, name) => realFetch(`${BASE}/api/admin/space-name`, {
  method: 'PUT', headers: { 'Content-Type': 'application/json', ...(ck ? { Cookie: ck } : {}) }, body: JSON.stringify({ name }),
});
const config = async () => (await realFetch(`${BASE}/api/config`)).json();

console.log(`Uji branding + nama ruang custom ke ${BASE}`);
const tag = Math.random().toString(36).slice(2, 6);
const A = await registerVerified(realFetch, BASE, INVITE, `smk_${tag}a`);
const B = await registerVerified(realFetch, BASE, INVITE, `smk_${tag}b`);
console.log(`  akun uji: ${A.user.username} (id ${A.user.id}, admin ${A.user.is_admin}), ${B.user.username} (id ${B.user.id})`);
if (!A.user.is_admin) {
  console.log('  ✘ akun pertama bukan admin: jalankan terhadap server dengan GR_DATA_DIR kosong');
  process.exit(1);
}

// ---------- layar masuk ----------
let authRoot = null;
let run = 0;
async function authScreen() {
  if (authRoot) authRoot.remove();
  authRoot = new Element('div');
  document.body.append(authRoot);
  document.getElementById = () => authRoot;
  cookie = '';
  await import(`../src/main.js?run=${++run}`);
  await waitFor(() => authRoot.querySelector('div.auth-card'));
  return authRoot.querySelector('div.brand').querySelector('h1');
}

console.log('\n1) Nama bawaan HuddleSpace');
ok((await config()).space_name === 'HuddleSpace', '/api/config: space_name = HuddleSpace');
let h1 = await authScreen();
ok(h1 && h1.textContent === 'HuddleSpace', `kartu masuk: "${h1 && h1.textContent}"`);
ok(document.title === 'HuddleSpace', `judul tab: "${document.title}"`);

const { Game } = await import('../src/game.js');
const { spaceSlug } = await import('../src/brand.js');
function makeGame(G) {
  cookie = G.cookie;
  const root = new Element('div');
  document.body.append(root);
  return new Game(root, G.user);
}
const gA = makeGame(A);
ok(await waitFor(() => gA.players.has(A.user.id) && gA.toolbar), 'admin masuk kantor');
const gB = makeGame(B);
ok(await waitFor(() => gB.players.has(B.user.id) && gB.toolbar), 'pengguna biasa masuk kantor');
const neonText = (g) => {
  const n = g.office.neons.find((x) => x.brand);
  return n ? n.mesh.material.map.userData : null;
};
const neonW = (g) => { const n = g.office.neons.find((x) => x.brand); return n ? n.mesh.geometry.parameters.width : 0; };
ok(gB.hud.brandEl.textContent === 'HuddleSpace', `header kantor: "${gB.hud.brandEl.textContent}"`);
ok(gB.hud.toasts.textContent.includes('Selamat datang di HuddleSpace'), 'sambutan menyebut HuddleSpace', gB.hud.toasts.textContent);
ok(gB.office.neons.some((x) => x.brand), 'neon nama ruang ada di dinding kantor');
const w0 = neonW(gB);

console.log('\n2) Penolakan');
let r = await putName(B.cookie, 'Kantor Moona');
ok(r.status === 403, `non-admin → ${r.status}`);
r = await putName('', 'Kantor Siapa');
ok(r.status === 401, `belum masuk → ${r.status}`);
r = await putName(A.cookie, '   ');
ok(r.status === 400, `nama kosong → ${r.status} (${(await r.json()).error})`);
r = await putName(A.cookie, 'x'.repeat(41));
ok(r.status === 400, `41 karakter → ${r.status} (${(await r.json()).error})`);
ok((await config()).space_name === 'HuddleSpace', 'nama tidak berubah setelah penolakan');

console.log('\n3) Admin mengganti nama lewat panel admin');
cookie = A.cookie;
const adminBtn = gA.toolbar.wrap.querySelectorAll('button').find((b) => b.textContent.includes('Admin'));
ok(!!adminBtn, 'tombol Admin ada di toolbar admin');
ok(!gB.toolbar.wrap.querySelectorAll('button').some((b) => b.textContent.includes('Admin')), 'pengguna biasa tidak punya tombol Admin');
adminBtn.click();
const modal = document.body.querySelectorAll('div.modal').pop();
const input = modal.querySelectorAll('input').find((i) => i.getAttribute('aria-label') === 'Nama ruang');
const saveBtn = modal.querySelectorAll('button').find((b) => b.textContent === 'Simpan nama');
ok(!!input && input.value === 'HuddleSpace' && input.getAttribute('maxlength') === '40', 'panel admin: kolom nama ruang (isi sekarang, maks 40)');
input.value = '  ';
saveBtn.click();
await sleep(200);
ok(modal.textContent.includes('tidak boleh kosong'), 'panel: nama kosong ditolak sebelum dikirim');
const NAME = 'Tim <b>Hore</b>';
input.value = `  ${NAME} `;
saveBtn.click();
ok(await waitFor(() => (gA.hud.toasts.textContent || '').includes(`Nama ruang disimpan: ${NAME}`)), 'panel: toast "Nama ruang disimpan"', gA.hud.toasts.textContent);
ok(await waitFor(() => gB.hud.brandEl.textContent === NAME), `klien lain (online) langsung: header "${gB.hud.brandEl.textContent}"`);
ok(!gB.hud.brandEl.querySelector('b'), 'tanda HTML tampil sebagai teks, bukan elemen');
ok(document.title === NAME, `judul tab: "${document.title}"`);
ok(gB.hud.toasts.textContent.includes(`Nama ruang sekarang: ${NAME}`), 'klien lain mendapat toast nama baru');
ok(neonW(gB) !== w0 && neonText(gB).aspect > 0, `neon dinding ikut berganti (lebar ${w0.toFixed(2)} → ${neonW(gB).toFixed(2)} m)`);
ok(spaceSlug() === 'tim-b-hore-b', `awalan nama file rekaman: "${spaceSlug()}-rekaman-…webm"`);
ok((await config()).space_name === NAME, '/api/config memakai nama baru');

console.log('\n4) Toa memakai nama ruang');
cookie = A.cookie;
gA.openToa();
const ta = document.body.querySelectorAll('textarea').pop();
const toaModal = ta.closest('form');
ok(toaModal.textContent.includes(`Toa ${NAME}`), 'judul form toa menyebut nama ruang');
ta.value = 'Tes toa nama ruang';
toaModal.dispatchEvent(mkEvent('submit'));
ok(await waitFor(() => gB.toaUi.who.textContent.includes(`TOA ${NAME.toUpperCase()}`)), `banner toa di klien lain: "${gB.toaUi.who.textContent}"`);
gA.stopToa();

console.log('\n5) Layar masuk & log audit');
h1 = await authScreen();
ok(h1 && h1.textContent === NAME && !h1.querySelector('b'), `kartu masuk: "${h1 && h1.textContent}" (teks biasa)`);
const audit = await (await realFetch(`${BASE}/api/admin/audit`, { headers: { Cookie: A.cookie } })).json();
const entry = (audit.items || []).find((i) => i.action === 'set_space_name');
ok(!!entry && entry.detail === `dari "HuddleSpace" ke "${NAME}"` && entry.who, `log audit: ${entry && `${entry.who}: ${entry.detail}`}`);

console.log('\n6) Kembalikan ke HuddleSpace (data uji lokal)');
r = await putName(A.cookie, 'HuddleSpace');
ok(r.status === 200, `PUT HuddleSpace → ${r.status}`);
ok(await waitFor(() => gB.hud.brandEl.textContent === 'HuddleSpace' && document.title === 'HuddleSpace'), 'klien online kembali ke HuddleSpace');
ok((await config()).space_name === 'HuddleSpace', '/api/config kembali HuddleSpace');
ok(uncaught.length === 0, `tidak ada error runtime (${uncaught.length})`);

console.log(failures ? `\nGAGAL: ${failures} pemeriksaan` : '\nSEMUA PEMERIKSAAN NAMA RUANG LOLOS');
process.exit(failures ? 1 : 0);
