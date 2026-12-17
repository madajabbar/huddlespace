// Cek runtime modul scene tanpa browser: canvas 2D di-stub (semua gambar no-op),
// lalu kantor dibangun dari layout asli server dan avatar dianimasikan. Menangkap
// ReferenceError/TypeError di kode pembangun scene.  Pakai: node frontend/scripts/scene-check.mjs <url> <kode>
const ctx = new Proxy({}, {
  get: (_, k) => (k === 'measureText' ? () => ({ width: 120 }) : (k === 'createLinearGradient' || k === 'createRadialGradient') ? () => ({ addColorStop() {} }) : () => {}),
  set: () => true,
});
// Image: langsung "termuat" supaya jalur wajah-foto ikut dijalankan.
globalThis.Image = class { set src(v) { this._src = v; queueMicrotask(() => this.onload && this.onload()); } get src() { return this._src; } width = 256; height = 256; };
globalThis.document = {
  createElement: () => ({ width: 0, height: 0, getContext: () => ctx, style: {} }),
  createElementNS: () => ({ width: 0, height: 0, getContext: () => ctx, style: {} }),
};
const THREE = await import('three');
const { Office } = await import('../src/scene/office.js');
const { Avatar, randomAvatar, HAIR_STYLES, GESTURE_DUR } = await import('../src/scene/avatar.js');
const { Vehicles } = await import('../src/scene/vehicles.js');

const BASE = process.argv[2] || 'http://localhost:8788';
const INVITE = process.argv[3] || 'kode-lokal-uji';
const res = await fetch(`${BASE}/api/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ username: 'smk_scn' + Math.random().toString(36).slice(2, 5), display_name: 'Scene', password: 'password-uji-123', invite_code: INVITE }) });
const cookie = res.headers.get('set-cookie').split(';')[0];
const world = await (await fetch(`${BASE}/api/world`, { headers: { Cookie: cookie } })).json();

const scene = new THREE.Scene();
const office = new Office(scene);
office.build(world);
let meshes = 0;
scene.traverse((o) => { if (o.isMesh) meshes++; });
office.updateClaims([{ desk: world.zones.find((z) => z.kind === 'desk').id, owner: 1, owner_name: 'Mada', closed: true }], 1);
const cam = new THREE.PerspectiveCamera();
cam.position.set(30, 15, 40);
office.updateCutaway(cam, new THREE.Vector3(24, 1, 2));
office.animate(1.5);
office.setLocks([{ room: 'meeting-besar', by: 1, by_name: 'Mada' }]);
office.animate(2.0);
office.build(world); // rebuild (mis. admin ubah grid)
office.setLocks([]);
console.log(`kantor dibangun: ${meshes} mesh, ${world.zones.length} zona, ${world.walls.length} dinding, ${world.furniture.length} furnitur`);

for (const [style] of HAIR_STYLES) {
  const a = new Avatar({ avatar: { ...randomAvatar(), hair_style: style, glasses: true, hat: true, headphones: true }, name: 'Uji', status: 'dnd' });
  a.wave(0); a.emote('🎉'); a.dancing = true;
  for (let i = 0; i < 120; i++) a.update(1 / 60, i / 60, i < 60 ? 0 : 3);
  a.setLabel('Uji 2', 'busy');
  a.setAppearance(randomAvatar());
  a.dispose();
}
console.log(`avatar: ${HAIR_STYLES.length} gaya rambut + aksesori + animasi jalan/wave/joget/emote OK`);

// Tahap 2: pose, gerakan, confetti, foto wajah, ikon media.
for (const pose of ['sit', 'bike', 'car', 'stand']) {
  const a = new Avatar({ avatar: randomAvatar(), name: 'Pose', status: 'available', flags: { mic: true, cam: true, screen: true, rec: true } });
  a.setPose(pose, { seatH: 0.46 });
  let t = 0;
  for (const g of Object.keys(GESTURE_DUR)) {
    if (pose !== 'stand' && (g === 'backflip' || g === 'celebrate')) continue;
    a.gesture(g, t);
    for (let i = 0; i < 130; i++) { t += 1 / 60; a.pedal = t * 6; a.update(1 / 60, t, pose === 'stand' ? 0 : 4); }
    if (a.busy) throw new Error(`gerakan ${g} tidak selesai`);
  }
  a.setFlags({ mic: false, rec: false });
  a.dispose();
}
const pa = new Avatar({ avatar: randomAvatar(), name: 'Foto', status: 'available', photo: '/api/photos/1-0123456789abcdef.jpg' });
await new Promise((r) => setTimeout(r, 10));
if (!pa.facePatch) throw new Error('tekstur wajah foto tidak terpasang');
if (pa.faceParts.some((m) => m.visible)) throw new Error('mata/mulut bawaan harus disembunyikan saat memakai foto');
pa.setAppearance(randomAvatar()); // ganti rambut: foto tetap terpasang
await new Promise((r) => setTimeout(r, 10));
if (!pa.facePatch) throw new Error('foto hilang setelah ganti penampilan');
pa.setPhoto(null);
if (pa.facePatch || pa.faceParts.some((m) => !m.visible)) throw new Error('hapus foto harus kembali ke wajah biasa');
pa.dispose();
console.log(`avatar Tahap 2: pose duduk/sepeda/mobil + ${Object.keys(GESTURE_DUR).length} gerakan + confetti + foto wajah + ikon media OK`);

const vehiclesList = world.vehicles.map((v) => ({ ...v, driver: null }));
const vs = new Vehicles(scene);
vs.setAll(vehiclesList);
const driver = new Avatar({ avatar: randomAvatar(), name: 'Sopir', status: 'available' });
scene.add(driver.root);
vs.setAll(vehiclesList.map((v, i) => (i === 0 ? { ...v, driver: 7 } : v)));
for (let i = 0; i < 60; i++) { driver.root.position.x += 0.1; vs.update((id) => (id === 7 ? driver.root : null), 1 / 60); }
const ridden = vs.get(vehiclesList[0].id);
if (Math.abs(ridden.group.position.x - driver.root.position.x) > 1e-9) throw new Error('kendaraan tidak mengikuti pengemudi');
if (!vs.nearestFree(vehiclesList[1].x, vehiclesList[1].z, 1.6)) throw new Error('kendaraan bebas tidak ditemukan');
vs.setAll(vehiclesList);
let vmesh = 0;
for (const it of vs.items.values()) it.group.traverse((o) => { if (o.isMesh) vmesh++; });
console.log(`kendaraan: ${world.vehicles.length} (${world.vehicles.filter((v) => v.kind === 'bike').length} sepeda, ${world.vehicles.filter((v) => v.kind === 'car').length} mobil), ${vmesh} mesh, ikut pengemudi + roda berputar OK`);
