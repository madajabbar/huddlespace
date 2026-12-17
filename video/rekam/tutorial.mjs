// Video tutorial HuddleSpace (± 4:40), langkah mengikuti video/NASKAH.md bagian 2.
// Dimas mendaftar lewat layar sungguhan (peringatan sertifikat → daftar → OTP);
// Rani adalah akun uji pendukung (mengetuk, main game, boxing).
import * as L from './lib.mjs';
import { join, resolve } from 'node:path';

const OUT = process.env.OUT || 'out/tutorial';
const FINAL = process.env.FINAL || 'out/tutorial-huddlespace.mp4';
const only = process.env.ONLY ? process.env.ONLY.split(',') : null;
const run = (id) => !only || only.includes(id);
const tag = (Date.now() % 100000).toString(36);
const ORDER = [];
const DUR = {};

const b = await L.launch();
const R = await L.newUser(b, { username: `rani_${tag}`, name: 'Rani' });
await L.enterOffice(R, { skin: '#f1c27d', hair_style: 'long', hair_color: '#5a3a22', shirt: '#e07a5f', pants: '#3b3b58', glasses: true, hat: false, headphones: false });
// Dimas: konteks TANPA pengecualian sertifikat, supaya peringatan browser terlihat.
const D = await L.newUser(b, { username: `dimas_${tag}`, name: 'Dimas', register: false, trustCert: false });
const dp = D.page;
let devCode = null;
dp.on('response', async (res) => {
  if (/\/api\/register$/.test(res.url())) { try { devCode = (await res.json()).dev_code || devCode; } catch {} }
});
dp.on('download', (d) => console.log('  unduhan:', d.suggestedFilename()));

const sc = async (id, secs, fn) => {
  ORDER.push(id); DUR[id] = secs;
  if (!run(id)) { console.log(`  (lewati ${id})`); return; }
  await L.scene(dp, id, OUT, secs, fn);
};
const key = (u, k) => u.page.keyboard.press(k);
const st = (t, s) => L.step(dp, t, s);
const hint = (html, css) => dp.evaluate(({ html, css }) => { const el = document.getElementById('hs-ov'); const d = document.createElement('div'); d.className = 'hint'; d.style.cssText = css; d.innerHTML = html; el.appendChild(d); }, { html, css });

// ---- T0: judul ----
await dp.goto('about:blank');
await dp.setContent('<html><body style="margin:0;background:#1b1426"></body></html>');
await sc('T0', 8, async () => {
  await L.card(dp, { title: 'Cara pakai <span>HuddleSpace</span>', tag: '10 langkah dari daftar sampai main game', mark: '🏙️' });
});

// ---- T1: buka alamat + peringatan sertifikat ----
await sc('T1', 22, async () => {
  await dp.goto(L.BASE + '/').catch(() => {});
  await L.sleep(4500);
  await dp.locator('#details-button').click().catch((e) => console.log('  ! advanced', e.message.split('\n')[0]));
  await L.sleep(4500);
  await dp.locator('#proceed-link').click().catch((e) => console.log('  ! proceed', e.message.split('\n')[0]));
  await dp.waitForSelector('div.auth-card', { timeout: 15000 }).catch(() => {});
  await L.sleep(800);
  await st('1. Buka alamat kantor', 'Peringatan sertifikat? Klik Advanced → Proceed');
});

// ---- T2: daftar + OTP ----
await sc('T2', 28, async () => {
  await st('2. Daftar + kode OTP', 'Kode undangan dari admin (disamarkan di video ini)');
  await L.click(dp, 'Daftar');
  await L.sleep(700);
  const typ = async (name, v) => { await dp.locator(`input[name=${name}]`).click(); await dp.locator(`input[name=${name}]`).pressSequentially(v, { delay: 45 }); await L.sleep(250); };
  await typ('invite_code', L.INVITE);
  await typ('username', D.username);
  await typ('display_name', 'Dimas');
  await typ('email', 'dimas@kantor.contoh');
  await typ('password', 'password-demo-1');
  await dp.locator('form button[type=submit]').click();
  await dp.waitForSelector('input[name=code]', { timeout: 10000 });
  await L.sleep(3000);
  await dp.locator('input[name=code]').pressSequentially(devCode || '000000', { delay: 140 });
  await L.sleep(600);
  await dp.locator('form button[type=submit]').click();
  await dp.waitForFunction(() => window.__hs && window.__hs.pos, null, { timeout: 20000 });
  await L.sleep(1500);
});

// Avatar Dimas (agar beda dari Rani) — lewat API dengan sesi yang sama, sebelum langkah berikutnya.
await D.ctx.request.put(`${L.BASE}/api/me/avatar`, { data: { skin: '#e0ac69', hair_style: 'short', hair_color: '#2b1a12', shirt: '#3f8f8b', pants: '#2a2a3a', glasses: false, hat: false, headphones: true }, ignoreHTTPSErrors: true }).catch(() => {});
await dp.reload();
await dp.waitForFunction(() => window.__hs && window.__hs.pos, null, { timeout: 20000 });
await L.sleep(1500);
await L.walkTo(dp, 30, 31.5, { timeout: 30000 });
await L.closeToasts(dp);

// ---- T3: bergerak ----
await sc('T3', 30, async () => {
  await st('3. Bergerak', 'WASD/panah · klik lantai · Shift lari · seret = putar · scroll = zoom · Spasi loncat');
  await L.hold(dp, 'KeyW', 1400);
  await L.hold(dp, 'KeyA', 1100);
  await L.hold(dp, 'KeyS', 900);
  await L.sleep(400);
  await hint('Klik lantai', 'left:1100px;top:640px');
  await dp.mouse.click(1150, 700);
  await L.sleep(2500);
  await dp.keyboard.down('ShiftLeft'); await L.hold(dp, 'KeyW', 1800); await dp.keyboard.up('ShiftLeft');
  await L.orbit(dp, 260, 2600, 30);
  await L.zoom(dp, -4); await L.sleep(700); await L.zoom(dp, 4);
  await L.sleep(500);
  await key(D, 'Space'); await L.sleep(1200);
  await key(D, 'Space'); await L.sleep(180); await key(D, 'Space');
});

// ---- T4: claim meja ----
const desk = { x: 25, z: 19, w: 5, d: 4 }; // Meja B3
await L.walkTo(dp, desk.x + 2.5, desk.z + 5, { timeout: 30000 });
await L.closeToasts(dp);
await sc('T4', 24, async () => {
  await st('4. Claim meja (C)', 'terbuka / tertutup · tamu mengetuk (K)');
  await L.walkTo(dp, desk.x + 1.3, desk.z + 3.1);
  await L.sleep(1500);
  await key(D, 'KeyC');
  await L.sleep(3000);
  await L.click(dp, 'Tutup / jangan ganggu').catch((e) => console.log('  ! tutup', e.message.split('\n')[0]));
  await L.sleep(2000);
  await L.walkTo(R.page, desk.x + 2.5, desk.z + 4.6, { timeout: 30000 });
  await L.sleep(800);
  await key(R, 'KeyK');
  await L.sleep(3500);
});

// ---- T5: siapa mendengar siapa ----
await L.click(dp, 'Buka untuk tamu').catch(() => {});
await L.closeToasts(dp);
await sc('T5', 22, async () => {
  await st('5. Siapa mendengar siapa', 'meja pribadi · ruangan · area terbuka');
  await hint('⬅ Lihat kotak ini', 'left:270px;top:40px');
  await L.sleep(3500);
  await L.walkTo(dp, desk.x + 2.5, desk.z + 5.6, { timeout: 15000 });
  await L.sleep(3000);
  await L.walkTo(dp, 18, 8.5, { timeout: 20000 });
  await L.walkTo(dp, 18, 4.5, { timeout: 15000 });
  await L.sleep(2500);
});

// ---- T6: mic, kamera, share, record ----
await L.walkTo(R.page, 20, 4.5, { timeout: 30000 });
await L.closeToasts(dp);
await sc('T6', 30, async () => {
  await st('6. Mic (M) · Kamera (V) · Share · Record', 'hasil rekaman diunduh sebagai file WebM');
  await key(D, 'KeyM'); await L.sleep(1800);
  await key(D, 'KeyV'); await L.sleep(1800);
  await key(R, 'KeyV');
  await L.click(dp, 'Share', 'button.tool'); await L.sleep(3500);
  await L.click(dp, 'Record', 'button.tool'); await L.sleep(7000);
  await L.click(dp, 'Berhenti & simpan').catch((e) => console.log('  ! stop rec', e.message.split('\n')[0]));
  await L.sleep(3500);
  await L.click(dp, 'Berhenti berbagi').catch(() => {});
});

// ---- T7: kunci + ketuk ----
await L.mediaOff(dp); await L.mediaOff(R.page);
await L.walkTo(R.page, 18, 9, { timeout: 30000 });
await L.closeToasts(dp);
await sc('T7', 18, async () => {
  await st('7. Kunci ruangan (L) · Ketuk (K)');
  await L.sleep(1200);
  await key(D, 'KeyL');
  await L.sleep(3000);
  await key(R, 'KeyK');
  await L.sleep(4500);
  await key(D, 'KeyL');
  await L.sleep(2500);
});

// ---- T8: ekspresi + duduk/naik ----
await L.walkTo(dp, 18, 9.5, { timeout: 20000 });
await L.walkTo(dp, 16.2, 3.9, { timeout: 20000 });
await L.closeToasts(dp);
await sc('T8', 28, async () => {
  await st('8. Ekspresi', 'G lambai · Z joget · F backflip · X selebrasi · Q menu · E duduk/naik');
  await key(D, 'KeyG'); await L.sleep(2200);
  await key(D, 'KeyZ'); await L.sleep(3000); await key(D, 'KeyZ');
  await key(D, 'KeyF'); await L.sleep(2400);
  await key(D, 'KeyX'); await L.sleep(2400);
  await key(D, 'KeyQ'); await L.sleep(3000); await key(D, 'KeyQ');
  await L.sleep(600);
  await key(D, 'KeyE'); await L.sleep(3500); await key(D, 'KeyE');
});

// ---- T9: game, boxing, toa (tiga potongan dengan langkah yang sama) ----
await L.walkTo(R.page, 53.5, 37.6, { timeout: 40000 });
await L.walkTo(dp, 52.3, 36.6, { timeout: 40000 });
await L.closeToasts(dp);
await sc('T9a', 15, async () => {
  await st('9. Game · Boxing · Toa (T)', 'Sudut Game: tombol Game → buat atau gabung permainan');
  await L.click(dp, 'Game', 'button.tool'); await L.sleep(1500);
  await L.click(dp, '＋ Ular Tangga').catch((e) => console.log('  ! ular', e.message.split('\n')[0]));
  await L.click(R.page, 'Game', 'button.tool'); await L.sleep(1200);
  await L.click(R.page, 'Gabung').catch((e) => console.log('  ! gabung', e.message.split('\n')[0]));
  await L.sleep(2000);
  await L.click(dp, '▶ Mulai').catch((e) => console.log('  ! mulai', e.message.split('\n')[0]));
  await L.sleep(1500);
  for (let i = 0; i < 2; i++) {
    await dp.keyboard.press('Enter').catch(() => {}); await L.sleep(1800);
    await R.page.keyboard.press('Enter').catch(() => {}); await L.sleep(1800);
  }
});
await L.click(dp, 'Keluar sesi').catch(() => {});
await L.click(R.page, 'Keluar sesi').catch(() => {});
await L.walkTo(R.page, 43.5, 41.2, { timeout: 40000 });
await L.walkTo(dp, 42.5, 36.3, { timeout: 40000 });
await L.closeToasts(dp);
await sc('T9b', 10, async () => {
  await st('9. Game · Boxing · Toa (T)', 'Arena boxing: J pukul · K tangkis');
  await L.walkTo(dp, 42.2, 40.6, { timeout: 8000 });
  for (let i = 0; i < 5; i++) {
    await key(D, 'KeyJ'); await L.sleep(350);
    await R.page.keyboard.down('KeyK'); await L.sleep(300); await R.page.keyboard.up('KeyK');
    await L.sleep(300);
  }
});
await L.walkTo(dp, 42.5, 33.5, { timeout: 30000 });
await L.closeToasts(dp);
await sc('T9c', 10, async () => {
  await st('9. Game · Boxing · Toa (T)', 'Toa: pesan tampil di semua layar');
  await key(D, 'KeyT'); await L.sleep(800);
  await dp.locator('textarea').last().pressSequentially('Makan siang bareng di Pantry jam 12!', { delay: 35 });
  await L.sleep(400);
  await dp.locator('form.toa-modal button[type=submit]').click().catch(() => {});
  await L.sleep(2500);
});

// ---- T10: custom karakter + foto ----
await L.closeToasts(dp);
await sc('T10', 25, async () => {
  await st('10. Custom karakter + foto', 'tombol Avatar → ubah rambut, baju, warna · unggah foto wajah');
  await L.click(dp, 'Avatar', 'button.tool'); await L.sleep(1800);
  const chips = dp.locator('.modal .chips button');
  const n = await chips.count();
  for (const i of [1, 3, 5]) if (i < n) { await chips.nth(i).click(); await L.sleep(900); }
  const sw = dp.locator('.modal .swatches button');
  const m = await sw.count();
  for (const i of [2, 7, 12]) if (i < m) { await sw.nth(i).click(); await L.sleep(700); }
  await dp.locator('.modal input[type=file]').setInputFiles(resolve('assets/cam.png'));
  await L.sleep(2000);
  await L.click(dp, 'Pakai foto ini').catch((e) => console.log('  ! foto', e.message.split('\n')[0]));
  await L.sleep(2500);
  await L.click(dp, 'Simpan', '.modal button').catch((e) => console.log('  ! simpan', e.message.split('\n')[0]));
  await L.sleep(2500);
});

// ---- T11: penutup ----
await L.zoom(dp, 6);
await sc('T11', 10, async () => {
  await L.card(dp, { title: 'Selamat bekerja di <span>HuddleSpace</span>!', tag: 'Pertanyaan? Hubungi admin kantormu', mark: '🎉' });
  await L.orbit(dp, -100, 6000);
});

L.assemble(ORDER.map((i) => join(process.cwd(), OUT, 'clips', `${i}.mp4`)), FINAL, OUT);
console.log('SELESAI', FINAL, ORDER.reduce((a, i) => a + DUR[i], 0), 'dtk');
await b.close();
