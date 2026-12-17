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
const D = await L.newUser(b, { username: `dimas_${tag}`, name: 'Dimas' });
await L.enterOffice(D, { skin: '#e0ac69', hair_style: 'short', hair_color: '#2b1a12', shirt: '#3f8f8b', pants: '#2a2a3a', glasses: false, hat: false, headphones: true });
const dp = D.page;
await L.walkTo(dp, 30, 31.5, { timeout: 30000 });
const sc = async (id, secs, fn) => { ORDER.push(id); DUR[id] = secs; await L.scene(dp, id, OUT, secs, fn); };
const st = (t, s) => L.step(dp, t, s);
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

const ALL = ['T0', 'T1', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'T8', 'T9a', 'T9b', 'T9c', 'T10', 'T11'];
L.assemble(ALL.map((i) => join(process.cwd(), OUT, 'clips', `${i}.mp4`)), FINAL, OUT);
console.log('SELESAI', FINAL);
await b.close();
