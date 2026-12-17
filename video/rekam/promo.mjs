// Video promosi HuddleSpace (± 80 detik), adegan mengikuti video/NASKAH.md bagian 1.
// Tiga akun uji di server lokal: Dimas (direkam), Rani & Bayu (pemeran pendukung).
import * as L from './lib.mjs';
import { join } from 'node:path';

const OUT = process.env.OUT || 'out/promo';
const FINAL = process.env.FINAL || 'out/promo-huddlespace.mp4';
const only = process.env.ONLY ? process.env.ONLY.split(',') : null;
const run = (id) => !only || only.includes(id);
const tag = (Date.now() % 100000).toString(36);

const AV = {
  dimas: { skin: '#e0ac69', hair_style: 'short', hair_color: '#2b1a12', shirt: '#3f8f8b', pants: '#2a2a3a', glasses: false, hat: false, headphones: true },
  rani: { skin: '#f1c27d', hair_style: 'long', hair_color: '#5a3a22', shirt: '#e07a5f', pants: '#3b3b58', glasses: true, hat: false, headphones: false },
  bayu: { skin: '#8d5524', hair_style: 'spiky', hair_color: '#111111', shirt: '#d6a54e', pants: '#2a2a2a', glasses: false, hat: true, headphones: false },
};

const b = await L.launch();
const D = await L.newUser(b, { username: `dimas_${tag}`, name: 'Dimas' });
const R = await L.newUser(b, { username: `rani_${tag}`, name: 'Rani' });
const B = await L.newUser(b, { username: `bayu_${tag}`, name: 'Bayu' });
await L.enterOffice(R, AV.rani);
await L.enterOffice(B, AV.bayu);
await L.enterOffice(D, AV.dimas);
const dp = D.page;
await dp.bringToFront();
const clips = [];
const sc = async (id, secs, fn) => { if (run(id)) clips.push(await L.scene(dp, id, OUT, secs, fn)); else console.log(`  (lewati ${id})`); };
const clear = () => L.overlay(dp, '');
const key = (u, k) => u.page.keyboard.press(k);

// ---- P1: judul ----
await L.walkTo(dp, 24, 31);
await L.zoom(dp, 8);
await L.closeToasts(dp);
await sc('P1', 5, async () => {
  await L.card(dp, { tag: 'Kantor virtual kita', mark: '' });
  await L.orbit(dp, 160, 4500);
});

// ---- P2: jalan-jalan di open space ----
await L.walkTo(R.page, 30, 31, { wait: false });
await L.walkTo(B.page, 18, 30.5, { wait: false });
await L.zoom(dp, -4);
await clear();
await L.closeToasts(dp);
await sc('P2', 8, async () => {
  await L.label(dp, 'Jalan-jalan di kantor');
  await L.walkTo(dp, 29, 31.5, { wait: false });
  await L.orbit(dp, -120, 3000, -20);
  await L.walkTo(B.page, 26, 31, { wait: false });
  await L.sleep(1500);
  await key(D, 'KeyG');
  await key(R, 'KeyG');
});

// ---- P3: meja sendiri ----
const desk = { x: 19, z: 19, w: 5, d: 4 }; // Meja B2
await L.walkTo(dp, desk.x + 2.5, desk.z + 4.8);
await clear();
await L.closeToasts(dp);
await sc('P3', 8, async () => {
  await L.label(dp, 'Meja sendiri, papan nama sendiri');
  await L.walkTo(dp, desk.x + 1.2, desk.z + 3.2);
  await key(D, 'KeyC');
  await L.sleep(1800);
  await L.click(dp, 'Tutup / jangan ganggu').catch(() => {});
  await L.sleep(800);
  await L.walkTo(dp, desk.x + 2.5, desk.z + 2.6);
  await key(D, 'KeyE');
});

// ---- P4: ruang meeting kaca, kunci ----
await key(D, 'KeyE');
await L.sleep(800);
await L.walkTo(R.page, 9.5, 7.5);
await L.walkTo(dp, 7, 12.5);
await L.closeToasts(dp);
await sc('P4', 8, async () => {
  await L.label(dp, 'Ruang meeting', 'bisa dikunci');
  await L.walkTo(dp, 7, 7.6);
  await L.sleep(400);
  await key(D, 'KeyL');
  await L.sleep(800);
  await L.orbit(dp, 140, 2500, 10);
});

// ---- P5: mic, kamera, share, record ----
await clear();
await L.closeToasts(dp);
await sc('P5', 8, async () => {
  await L.label(dp, 'Mic · kamera · share screen · record');
  await key(D, 'KeyM');
  await key(D, 'KeyV');
  await key(R, 'KeyV');
  await L.sleep(900);
  await L.click(R.page, 'Share');
  await L.sleep(2200);
  await L.click(dp, 'Record');
});

// ---- P6: sepeda ----
await L.sleep(1200);
await L.click(dp, 'Berhenti & simpan').catch(() => {});
await L.click(R.page, 'Berhenti berbagi').catch(() => {});
await L.mediaOff(dp); await L.mediaOff(R.page);
await key(D, 'KeyL');
await L.sleep(600);
await L.walkTo(dp, 17.3, 39.6, { timeout: 30000 });
await clear();
await L.closeToasts(dp);
await sc('P6', 7, async () => {
  await L.label(dp, 'Naik sepeda & mobil kecil');
  await key(D, 'KeyE');
  await L.sleep(700);
  await L.hold(dp, 'KeyW', 1200);
  await L.hold(dp, 'KeyD', 900);
  await L.hold(dp, 'KeyW', 1800);
});

// ---- P7: ekspresi ----
await key(D, 'KeyE');
await L.sleep(600);
const p7 = await L.pos(dp);
await L.walkTo(R.page, p7.x + 2, p7.z, { timeout: 30000 });
await L.walkTo(B.page, p7.x - 2, p7.z + 0.5, { timeout: 30000 });
await clear();
await L.closeToasts(dp);
await sc('P7', 7, async () => {
  await L.label(dp, 'Ekspresi & gerakan');
  await key(D, 'KeyG');
  await key(B, 'KeyZ');
  await L.sleep(1300);
  await key(D, 'KeyZ');
  await key(R, 'KeyX');
  await L.sleep(1600);
  await key(D, 'KeyZ');
  await key(D, 'KeyF');
  await L.sleep(1500);
  await key(D, 'KeyX');
  await key(R, 'KeyF');
});

// ---- P8: Sudut Game ----
await key(B, 'KeyZ');
await L.walkTo(R.page, 53, 37.5, { timeout: 30000 });
await L.walkTo(dp, 52, 36.2, { timeout: 30000 });
await L.sleep(800);
await L.click(dp, 'Game', 'button.tool');
await L.click(R.page, 'Game', 'button.tool');
await L.sleep(1000);
await L.click(dp, '＋ Duel Refleks').catch((e) => console.log('  ! duel', e.message.split('\n')[0]));
await L.sleep(800);
await L.click(R.page, 'Gabung').catch((e) => console.log('  ! gabung', e.message.split('\n')[0]));
await L.sleep(800);
await clear();
await L.closeToasts(dp);
await sc('P8', 8, async () => {
  await L.label(dp, 'Sudut Game', 'Duel Refleks · Ular Tangga', 'bottom');
  await L.click(dp, '▶ Mulai').catch((e) => console.log('  ! mulai', e.message.split('\n')[0]));
  // Tekan saat aba-aba "SEKARANG!" muncul (pemain kedua sedikit lebih lambat).
  const t0 = Date.now();
  while (Date.now() - t0 < 7000) {
    const go = await dp.evaluate(() => !!document.querySelector('.game-signal.go'));
    if (go) { await L.sleep(180); await dp.keyboard.press('Enter'); await L.sleep(120); await R.page.keyboard.press('Enter'); await L.sleep(900); }
    await L.sleep(60);
  }
});

// ---- P9: arena boxing ----
await L.click(dp, 'Keluar sesi').catch(() => {});
await L.click(R.page, 'Keluar sesi').catch(() => {});
await L.walkTo(R.page, 43.5, 41, { timeout: 30000 });
await L.walkTo(dp, 42.5, 36.2, { timeout: 30000 });
await clear();
await L.closeToasts(dp);
await sc('P9', 7, async () => {
  await L.label(dp, 'Arena boxing');
  await L.walkTo(dp, 42, 40.6);
  for (let i = 0; i < 6; i++) {
    await key(D, 'KeyJ');
    await L.sleep(300);
    if (i % 2) { await R.page.keyboard.down('KeyK'); await L.sleep(250); await R.page.keyboard.up('KeyK'); } else await key(R, 'KeyJ');
    await L.sleep(250);
  }
});

// ---- P10: toa ----
await L.walkTo(dp, 42.5, 34, { timeout: 30000 });
await L.walkTo(R.page, 30, 34, { wait: false });
await clear();
await L.closeToasts(dp);
await sc('P10', 7, async () => {
  await L.label(dp, 'Toa pengumuman');
  await key(D, 'KeyT');
  await L.sleep(500);
  await dp.locator('textarea').last().pressSequentially('Rapat bulanan jam 3 di Ruang Meeting Besar ya!', { delay: 18 });
  await dp.locator('form.toa-modal button[type=submit]').click().catch(async () => { await dp.keyboard.press('Control+Enter'); });
  await L.sleep(500);
  await clear();
  await L.orbit(dp, 100, 2500);
});

// ---- P11: penutup ----
await L.zoom(dp, 8);
await L.sleep(800);
await sc('P11', 7, async () => {
  await L.card(dp, { tag: 'Sampai ketemu di kantor!', sub: 'Buka alamat kantor dari admin · Masuk dengan kode undangan', mark: '' });
  await L.orbit(dp, -120, 6000);
});

{
  const ids = ['P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7', 'P8', 'P9', 'P10', 'P11'];
  L.assemble(ids.map((i) => join(process.cwd(), OUT, 'clips', `${i}.mp4`)), FINAL, OUT);
  console.log('SELESAI', FINAL);
}
await b.close();
