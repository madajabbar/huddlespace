// Rekam ulang T1 (teks Advanced → Continue/Proceed) dan T9b (boxing) lalu rakit ulang tutorial.
import * as L from './lib.mjs';
import { join } from 'node:path';
const OUT = 'out/tutorial';
const tag = (Date.now() % 100000).toString(36);
const b = await L.launch();
const step1 = ['1. Buka alamat kantor', 'Peringatan sertifikat? Klik Advanced → Continue / Proceed (unsafe)'];

// T1: konteks tanpa pengecualian sertifikat.
const V = await L.newUser(b, { username: `tamu_${tag}`, name: 'Tamu', register: false, trustCert: false });
await V.page.goto('about:blank');
await L.scene(V.page, 'T1', OUT, 22, async () => {
  await V.page.goto(L.BASE + '/').catch(() => {});
  await L.sleep(800);
  await L.stepDom(V.page, ...step1).catch((e) => console.log('  ! stepDom', e.message.split('\n')[0]));
  await L.sleep(3700);
  await V.page.locator('#details-button').click();
  await L.sleep(800);
  await L.stepDom(V.page, ...step1).catch((e) => console.log('  ! stepDom2', e.message.split('\n')[0]));
  await L.sleep(3700);
  await V.page.locator('#proceed-link').click();
  await V.page.waitForSelector('div.auth-card', { timeout: 15000 });
  await L.step(V.page, ...step1);
});

// T9b: boxing.
const AV = { skin: '#e0ac69', hair_style: 'short', hair_color: '#2b1a12', shirt: '#3f8f8b', pants: '#2a2a3a', glasses: false, hat: false, headphones: true };
const D = await L.newUser(b, { username: `dimas_${tag}`, name: 'Dimas' });
const R = await L.newUser(b, { username: `rani_${tag}`, name: 'Rani' });
await L.enterOffice(R, { skin: '#f1c27d', hair_style: 'long', hair_color: '#5a3a22', shirt: '#e07a5f', pants: '#3b3b58', glasses: true, hat: false, headphones: false });
await L.enterOffice(D, AV);
await L.walkTo(R.page, 43.5, 41.2, { timeout: 40000 });
await L.walkTo(D.page, 42.5, 36.3, { timeout: 40000 });
await L.closeToasts(D.page);
await L.scene(D.page, 'T9b', OUT, 10, async () => {
  await L.step(D.page, '9. Game · Boxing · Toa (T)', 'Arena boxing: J pukul · K tangkis');
  await L.walkTo(D.page, 42.2, 40.6, { timeout: 8000 });
  for (let i = 0; i < 5; i++) {
    await D.page.keyboard.press('KeyJ'); await L.sleep(350);
    await R.page.keyboard.down('KeyK'); await L.sleep(300); await R.page.keyboard.up('KeyK');
    await L.sleep(300);
  }
});
const ALL = ['T0', 'T1', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'T8', 'T9a', 'T9b', 'T9c', 'T10', 'T11'];
L.assemble(ALL.map((i) => join(process.cwd(), OUT, 'clips', `${i}.mp4`)), 'out/tutorial-huddlespace.mp4', OUT);
console.log('SELESAI');
await b.close();
