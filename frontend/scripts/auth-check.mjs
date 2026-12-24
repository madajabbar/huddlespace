// Uji layar masuk/daftar ASLI (main.js + ui/emailUi.js) tanpa browser: DOM tiruan,
// server uji sungguhan. Alur: daftar → OTP (salah lalu benar) → masuk; login akun
// yang belum verifikasi → langsung ke langkah OTP; lupa password → reset → login
// dengan password baru; lengkapi/ganti email lewat dialog email.
//
// Pakai: node frontend/scripts/auth-check.mjs <url-server> <kode-undangan>
// Server uji: mode dev email (tanpa RESEND_API_KEY) + GR_DEV_EXPOSE_OTP=1.
// Membuat 2 akun uji "smk_au…". Jalankan terhadap server dengan GR_DATA_DIR terpisah.
import { register as registerHooks } from 'node:module';
import { Element, mkEvent } from './fake-dom.mjs';
registerHooks('./shim/loader.mjs', import.meta.url);
const BASE = process.argv[2] || 'http://127.0.0.1:8788';
const INVITE = process.argv[3] || 'kode-lokal-uji';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const ok = (cond, label, extra = '') => {
  console.log(`${cond ? '  ✔' : '  ✘'} ${label}${cond || !extra ? '' : `  [${extra}]`}`);
  if (!cond) failures++;
};
const waitFor = async (fn, ms = 4000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (fn()) return true; await sleep(25); } return !!fn(); };

// ---------- browser tiruan: root, FormData, sessionStorage, fetch dengan cookie ----------
let root = new Element('div');
document.body.append(root);
document.getElementById = () => root;
const ss = new Map();
globalThis.sessionStorage = { getItem: (k) => (ss.has(k) ? ss.get(k) : null), setItem: (k, v) => ss.set(k, String(v)), removeItem: (k) => ss.delete(k) };
globalThis.FormData = class {
  constructor(form) { this.pairs = form.querySelectorAll('input').filter((i) => i.getAttribute('name')).map((i) => [i.getAttribute('name'), i.value]); }
  [Symbol.iterator]() { return this.pairs[Symbol.iterator](); }
};
const realFetch = globalThis.fetch;
let cookie = '';
let lastDevCode = null;
globalThis.fetch = async (url, opts = {}) => {
  const res = await realFetch(url.startsWith('/') ? BASE + url : url, { ...opts, headers: { ...(opts.headers || {}), ...(cookie ? { Cookie: cookie } : {}) } });
  const sc = res.headers.get('set-cookie');
  if (sc) cookie = sc.split(';')[0];
  const body = await res.clone().json().catch(() => null);
  if (body && body.dev_code) lastDevCode = body.dev_code;
  return res;
};

const card = () => root.querySelector('div.auth-card');
const form = () => root.querySelector('form');
const field = (name) => form().querySelector(`input[name=${name}]`);
const fill = (vals) => { for (const [k, v] of Object.entries(vals)) field(k).value = v; };
const submit = () => form().dispatchEvent(mkEvent('submit'));
const errText = () => (form().querySelector('div.form-error') || {}).textContent || '';
const buttons = (scope = root) => scope.querySelectorAll('button');
const btn = (text, scope = root) => buttons(scope).find((b) => b.textContent.includes(text));
const entered = () => globalThis.__entered || [];
let run = 0;
async function freshAuthScreen() {
  root.remove();
  root = new Element('div');
  document.body.append(root);
  cookie = '';
  await import(`../src/main.js?run=${++run}`);
  // Boot menampilkan landing dulu: masuk ke form lewat tombolnya.
  await waitFor(() => card() || btn('Masuk ke kantor'));
  if (!card()) btn('Masuk ke kantor').click();
  await waitFor(() => card() && field('username'));
}

console.log(`Uji layar masuk/daftar (main.js) ke ${BASE}`);
const cfg = await (await realFetch(`${BASE}/api/config`)).json();
ok(cfg.email_dev_mode === true, 'server uji dalam mode dev email (tanpa RESEND_API_KEY)');
const tag = Math.random().toString(36).slice(2, 6);
const u1 = `smk_au${tag}a`, u2 = `smk_au${tag}b`;
console.log(`  akun uji: ${u1}, ${u2}`);

console.log('\n1) Daftar → OTP → masuk');
await freshAuthScreen();
ok(!!btn('Lupa password?'), 'tab Masuk punya tautan "Lupa password?"');
ok(!!btn('Masuk dengan Google') === !!cfg.google_sso, 'tombol Masuk dengan Google tampil hanya bila SSO dikonfigurasi server');
btn('Daftar').click();
ok(!!field('email'), 'form Daftar meminta email');
ok(!!root.querySelector('div.dev-note'), 'UI memberi tahu mode dev (OTP di log server)');
fill({ invite_code: INVITE, username: u1, display_name: 'Auth A', email: `${u1}@uji.invalid`, password: 'password-uji-123' });
submit();
ok(await waitFor(() => field('code')), 'setelah daftar: langkah kode OTP tampil');
ok(form().textContent.includes(u1) && form().textContent.includes('•••@uji.invalid'), 'langkah OTP menyebut username + email tersamar');
const resend = btn('Kirim ulang kode');
ok(resend && resend.disabled && /\(\d+ dtk\)/.test(resend.textContent), 'tombol kirim ulang menunggu jeda (hitung mundur)', resend && resend.textContent);
const code1 = lastDevCode;
fill({ code: code1 === '000000' ? '111111' : '000000' });
submit();
ok(await waitFor(() => errText().includes('sisa')), 'kode salah → pesan sisa percobaan', errText());
ok(entered().length === 0, 'belum masuk kantor dengan kode salah');
fill({ code: code1 });
submit();
ok(await waitFor(() => entered().length === 1), 'kode benar → masuk kantor (Game dibuat)');
ok(entered()[0] && entered()[0].email === `${u1}@uji.invalid` && entered()[0].need_email === false, 'akun aktif dengan email terverifikasi');

console.log('\n2) Login akun yang belum verifikasi → langkah OTP');
const r2 = await realFetch(`${BASE}/api/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ username: u2, display_name: 'Auth B', password: 'password-uji-123', invite_code: INVITE, email: `${u2}@uji.invalid` }) });
const code2 = (await r2.json()).dev_code;
await freshAuthScreen();
fill({ username: u2, password: 'password-uji-123' });
submit();
ok(await waitFor(() => field('code')), 'login akun pending → langsung ke langkah OTP');
ok(errText().includes('belum aktif'), 'pesan "akun belum aktif"', errText());
fill({ code: code2 });
submit();
ok(await waitFor(() => entered().length === 2), 'OTP benar → masuk kantor');

console.log('\n3) Lupa password → reset → masuk dengan password baru');
await freshAuthScreen();
btn('Lupa password?').click();
ok(!!field('email') && !field('password'), 'layar lupa password hanya meminta email');
lastDevCode = null;
fill({ email: `${u1}@uji.invalid` });
submit();
ok(await waitFor(() => field('code') && field('password')), 'langkah reset: kode + password baru');
ok(form().textContent.includes('Bila'), 'teks tidak memastikan email terdaftar');
ok(!!lastDevCode, 'kode reset dibuat (mode uji)');
fill({ code: lastDevCode, password: 'password-baru-456' });
submit();
ok(await waitFor(() => field('username') && form().textContent.includes('Password baru tersimpan')), 'reset sukses → kembali ke Masuk dengan pesan');
ok(field('username').value === u1, 'username terisi otomatis');
fill({ password: 'password-uji-123' });
submit();
ok(await waitFor(() => errText().includes('salah')), 'password lama tidak berlaku lagi', errText());
lastDevCode = null;
fill({ password: 'password-baru-456' });
submit();
ok(await waitFor(() => field('code')), 'password benar -> langkah OTP masuk');
fill({ code: lastDevCode });
submit();
ok(await waitFor(() => entered().length === 3), 'password baru → masuk kantor');

console.log('\n4) Dialog email akun (lengkapi / ganti)');
const { openEmailDialog } = await import('../src/ui/emailUi.js');
let doneUser = null;
openEmailDialog({ current: `${u1}@uji.invalid`, devMode: true, onDone: (u) => { doneUser = u; } });
const dlg = () => document.body.querySelector('form.email-modal');
ok(!!dlg() && !!dlg().querySelector('div.dev-note'), 'dialog email tampil + catatan mode dev');
lastDevCode = null;
dlg().querySelector('input[name=email]').value = `${u1}.baru@uji.invalid`;
dlg().dispatchEvent(mkEvent('submit'));
ok(await waitFor(() => dlg() && dlg().querySelector('input[name=code]')), 'kode dikirim → langkah kode');
dlg().querySelector('input[name=code]').value = lastDevCode;
dlg().dispatchEvent(mkEvent('submit'));
ok(await waitFor(() => doneUser), 'kode benar → email diganti');
ok(doneUser && doneUser.email === `${u1}.baru@uji.invalid` && !dlg(), 'email baru tersimpan, dialog tertutup');

console.log(failures ? `\nGAGAL: ${failures} pemeriksaan` : '\nSEMUA PEMERIKSAAN LAYAR AUTH LOLOS');
console.log(`Catatan: akun uji ${u1} & ${u2} dibuat di database server ini.`);
process.exit(failures ? 1 : 0);
