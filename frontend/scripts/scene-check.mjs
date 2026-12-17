// Cek runtime modul scene tanpa browser: canvas 2D di-stub (semua gambar no-op),
// lalu kantor dibangun dari layout asli server dan avatar dianimasikan. Menangkap
// ReferenceError/TypeError di kode pembangun scene.  Pakai: node frontend/scripts/scene-check.mjs <url> <kode>
const ctx = new Proxy({}, {
  get: (_, k) => (k === 'measureText' ? () => ({ width: 120 }) : k === 'createLinearGradient' ? () => ({ addColorStop() {} }) : () => {}),
  set: () => true,
});
globalThis.document = {
  createElement: () => ({ width: 0, height: 0, getContext: () => ctx, style: {} }),
  createElementNS: () => ({ width: 0, height: 0, getContext: () => ctx, style: {} }),
};
const THREE = await import('three');
const { Office } = await import('../src/scene/office.js');
const { Avatar, randomAvatar, HAIR_STYLES } = await import('../src/scene/avatar.js');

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
office.build(world); // rebuild (mis. admin ubah grid)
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
