// Membangun kantor 3D dari layout yang dikirim server (/ws welcome / layout).
// Semua posisi berasal dari data; tidak ada koordinat ruangan di kode ini.
import * as THREE from 'three';
import { spaceName } from '../brand.js';
import { woodFloor, floorTexture, deskRug, textTexture, skyline, screenTexture, emojiTexture } from './textures.js';

const matCache = new Map();
function mat(color, opts = {}) {
  const key = color + JSON.stringify(opts);
  if (!matCache.has(key)) matCache.set(key, new THREE.MeshStandardMaterial({ color, roughness: 0.75, metalness: 0.05, ...opts }));
  return matCache.get(key);
}
const BRASS = () => mat('#d6a54e', { metalness: 0.7, roughness: 0.35 });
const WOOD = () => mat('#8a5a3a');
const WOOD_DARK = () => mat('#5b3a26');
const boxGeo = new THREE.BoxGeometry(1, 1, 1);
const cylGeo = new THREE.CylinderGeometry(1, 1, 1, 20);
const sphGeo = new THREE.SphereGeometry(1, 18, 14);

function box(parent, w, h, d, m, x, y, z, { cast = true, receive = true } = {}) {
  const mesh = new THREE.Mesh(boxGeo, m);
  mesh.scale.set(w, h, d);
  mesh.position.set(x, y, z);
  mesh.castShadow = cast;
  mesh.receiveShadow = receive;
  parent.add(mesh);
  return mesh;
}
function cyl(parent, r, h, m, x, y, z, rTop) {
  const geo = rTop != null ? new THREE.CylinderGeometry(rTop, r, 1, 20) : cylGeo;
  const mesh = new THREE.Mesh(geo, m);
  mesh.scale.set(rTop != null ? 1 : r, h, rTop != null ? 1 : r);
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}
function sph(parent, r, m, x, y, z, sy = 1) {
  const mesh = new THREE.Mesh(sphGeo, m);
  mesh.scale.set(r, r * sy, r);
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  parent.add(mesh);
  return mesh;
}
function plane(parent, w, h, material, x, y, z, rx = -Math.PI / 2, ry = 0) {
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), material);
  mesh.position.set(x, y, z);
  mesh.rotation.set(rx, ry, 0, 'YXZ');
  mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}
function labelPlane(text, height, opts) {
  const t = textTexture(text, opts);
  const m = new THREE.MeshBasicMaterial({ map: t, transparent: true, depthWrite: false });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(height * t.userData.aspect, height), m);
  return mesh;
}

// ---------- furnitur ----------

const SOFA_COLORS = ['#d9a441', '#3f8f8b', '#c86b5a'];
let sofaIdx = 0;

const BUILDERS = {
  desk(g, f) {
    const { w, d } = f;
    box(g, w, 0.06, d, WOOD(), 0, 0.74, 0);
    for (const sx of [-1, 1]) box(g, 0.06, 0.72, d - 0.1, WOOD_DARK(), sx * (w / 2 - 0.08), 0.36, 0);
    box(g, w - 0.2, 0.4, 0.04, WOOD_DARK(), 0, 0.5, -d / 2 + 0.06);
    // monitor
    box(g, 0.9, 0.52, 0.04, mat('#151018'), -0.25, 1.1, -d / 2 + 0.28);
    box(g, 0.84, 0.46, 0.01, mat('#2b3a6b', { emissive: '#41558f', emissiveIntensity: 0.6 }), -0.25, 1.1, -d / 2 + 0.305, { cast: false });
    box(g, 0.08, 0.3, 0.08, mat('#151018'), -0.25, 0.9, -d / 2 + 0.26);
    box(g, 0.5, 0.02, 0.18, mat('#2a2025'), -0.25, 0.78, -d / 2 + 0.6);
    // lampu meja kuningan
    cyl(g, 0.09, 0.03, BRASS(), w / 2 - 0.35, 0.785, -d / 2 + 0.3);
    cyl(g, 0.015, 0.42, BRASS(), w / 2 - 0.35, 1.0, -d / 2 + 0.3);
    const shade = cyl(g, 0.14, 0.14, mat('#f4c97a', { emissive: '#ffcf7a', emissiveIntensity: 0.9 }), w / 2 - 0.35, 1.22, -d / 2 + 0.3, 0.07);
    shade.castShadow = false;
    // cangkir & tanaman kecil
    cyl(g, 0.05, 0.1, mat('#e07a5f'), 0.55, 0.82, 0.2);
    cyl(g, 0.08, 0.12, mat('#c46a4a'), w / 2 - 0.25, 0.83, d / 2 - 0.2);
    sph(g, 0.1, mat('#4f9a5b'), w / 2 - 0.25, 0.97, d / 2 - 0.2);
  },
  chair(g, f) {
    const c = mat('#3d405b');
    cyl(g, 0.05, 0.4, mat('#222'), 0, 0.22, 0);
    box(g, 0.5, 0.08, 0.5, c, 0, 0.46, 0);
    box(g, 0.5, 0.5, 0.07, c, 0, 0.74, 0.22);
  },
  'meeting-table'(g, f) {
    const { w, d } = f;
    box(g, w, 0.07, d, mat('#6b4129', { roughness: 0.5 }), 0, 0.76, 0);
    box(g, w - 0.1, 0.02, d - 0.1, BRASS(), 0, 0.73, 0, { cast: false });
    box(g, Math.max(0.3, w * 0.3), 0.7, Math.max(0.3, d * 0.3), WOOD_DARK(), 0, 0.37, 0);
  },
  tv(g, f) {
    const { w } = f;
    box(g, w, w * 0.5, 0.08, mat('#120d14'), 0, 1.5, 0);
    const t = screenTexture('HuddleSpace', 'Share screen hadir di Tahap 2');
    const scr = new THREE.Mesh(new THREE.PlaneGeometry(w - 0.12, w * 0.5 - 0.12), new THREE.MeshBasicMaterial({ map: t }));
    scr.position.set(0, 1.5, 0.05);
    g.add(scr);
  },
  screen(g, f) {
    const len = Math.max(f.w, f.d);
    const t = screenTexture('Area Presentasi', 'Panggung share screen (Tahap 2)');
    const scr = new THREE.Mesh(new THREE.PlaneGeometry(len, len * 0.56), new THREE.MeshBasicMaterial({ map: t }));
    scr.position.set(0, 2.1, 0);
    scr.rotation.y = f.d > f.w ? Math.PI / 2 : 0;
    g.add(scr);
  },
  plant(g, f) {
    cyl(g, 0.26, 0.45, mat('#c46a4a'), 0, 0.22, 0, 0.3);
    sph(g, 0.34, mat('#3f8a4e'), 0, 0.75, 0, 1.2);
    sph(g, 0.24, mat('#58a861'), 0.12, 1.05, 0.05);
    sph(g, 0.2, mat('#4f9a5b'), -0.14, 0.95, -0.08);
  },
  'booth-desk'(g, f) {
    BUILDERS.desk(g, f);
  },
  counter(g, f) {
    const { w, d } = f;
    box(g, w, 0.9, d, mat('#3f6f6c'), 0, 0.45, 0);
    box(g, w + 0.05, 0.06, d + 0.05, mat('#efe3cc', { roughness: 0.4 }), 0, 0.93, 0);
    for (let i = 0; i < 5; i++) cyl(g, 0.08, 0.16, mat(['#e07a5f', '#f2cc8f', '#81b29a'][i % 3]), -w / 2 + 1.5 + i * 1.6, 1.04, 0);
  },
  fridge(g, f) {
    box(g, f.w, 1.9, f.d, mat('#e8e2d6', { roughness: 0.4 }), 0, 0.95, 0);
    box(g, 0.05, 0.6, 0.05, BRASS(), f.w / 2 - 0.15, 1.2, f.d / 2 + 0.02);
  },
  coffee(g, f) {
    box(g, f.w, 0.45, f.d, mat('#2a2025'), 0, 1.18, 0);
    box(g, 0.2, 0.06, 0.04, mat('#ff6b6b', { emissive: '#ff3b3b', emissiveIntensity: 1 }), 0, 1.3, f.d / 2 + 0.01);
  },
  'round-table'(g, f) {
    cyl(g, f.w / 2, 0.05, mat('#efe3cc', { roughness: 0.4 }), 0, 0.74, 0);
    cyl(g, 0.06, 0.72, BRASS(), 0, 0.36, 0);
    cyl(g, 0.3, 0.03, BRASS(), 0, 0.02, 0);
  },
  stool(g) {
    cyl(g, 0.22, 0.06, mat('#c86b5a'), 0, 0.62, 0);
    cyl(g, 0.03, 0.6, BRASS(), 0, 0.3, 0);
  },
  sofa(g, f) {
    const { w, d } = f;
    const c = mat(SOFA_COLORS[sofaIdx++ % SOFA_COLORS.length]);
    box(g, w, 0.4, d, c, 0, 0.25, 0);
    box(g, w, 0.55, 0.25, c, 0, 0.6, -d / 2 + 0.12);
    for (const sx of [-1, 1]) box(g, 0.25, 0.55, d, c, sx * (w / 2 - 0.12), 0.4, 0);
    for (let i = 0; i < Math.floor(w / 1.2); i++) box(g, 0.9, 0.12, d - 0.4, c, -w / 2 + 0.7 + i * 1.1, 0.5, 0.08);
  },
  'coffee-table'(g, f) {
    box(g, f.w, 0.06, f.d, WOOD(), 0, 0.42, 0);
    for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) box(g, 0.05, 0.4, 0.05, BRASS(), sx * (f.w / 2 - 0.1), 0.2, sz * (f.d / 2 - 0.1));
    cyl(g, 0.06, 0.1, mat('#f2cc8f'), 0.2, 0.5, 0);
  },
  bookshelf(g, f) {
    const { w, d } = f;
    const long = Math.max(w, d);
    const along = d > w;
    box(g, w, 2.0, d, WOOD_DARK(), 0, 1.0, 0);
    const colors = ['#e07a5f', '#3d405b', '#81b29a', '#f2cc8f', '#b56576', '#6d597a'];
    for (let s = 0; s < 4; s++) {
      for (let i = 0; i < long / 0.18 - 1; i++) {
        const off = -long / 2 + 0.15 + i * 0.18;
        const bh = 0.28 + ((i * 7 + s * 3) % 5) * 0.03;
        const m = mat(colors[(i + s * 2) % colors.length]);
        if (along) box(g, 0.1, bh, 0.14, m, w / 2 - 0.02, 0.2 + s * 0.48 + bh / 2, off, { cast: false });
        else box(g, 0.14, bh, 0.1, m, off, 0.2 + s * 0.48 + bh / 2, d / 2 - 0.02, { cast: false });
      }
    }
  },
  water(g, f) {
    box(g, f.w, 0.9, f.d, mat('#e8e2d6'), 0, 0.45, 0);
    cyl(g, 0.2, 0.45, mat('#8fd3ff', { transparent: true, opacity: 0.6 }), 0, 1.12, 0);
  },
  arcade(g, f) {
    const c = mat('#3b2a6b');
    box(g, f.w, 1.7, f.d * 0.8, c, 0, 0.85, 0);
    const scr = box(g, f.w * 0.75, 0.5, 0.02, mat('#0a0a12', { emissive: '#7ef0ff', emissiveIntensity: 0.9 }), 0, 1.25, f.d * 0.41, { cast: false });
    scr.rotation.x = -0.2;
    box(g, f.w * 0.8, 0.08, 0.3, mat('#ff7eb6', { emissive: '#ff7eb6', emissiveIntensity: 0.4 }), 0, 0.95, f.d * 0.45);
    box(g, f.w, 0.15, f.d * 0.8, mat('#ff7eb6', { emissive: '#ff7eb6', emissiveIntensity: 0.8 }), 0, 1.72, 0, { cast: false });
  },
  'game-table'(g, f) {
    box(g, f.w, 0.08, f.d, mat('#2f6f4f'), 0, 0.76, 0);
    box(g, f.w + 0.1, 0.12, f.d + 0.1, WOOD_DARK(), 0, 0.7, 0);
    for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) box(g, 0.08, 0.66, 0.08, WOOD_DARK(), sx * (f.w / 2 - 0.1), 0.33, sz * (f.d / 2 - 0.1));
    box(g, 0.6, 0.02, 0.6, mat('#f2cc8f'), 0, 0.81, 0, { cast: false });
  },
  beanbag(g, f) {
    sph(g, f.w / 2, mat(['#ff7eb6', '#7ef0ff', '#f2cc8f'][Math.floor(f.x) % 3]), 0, 0.3, 0, 0.6);
  },
  stage(g, f) {
    box(g, f.w, 0.35, f.d, mat('#6b4129', { roughness: 0.5 }), 0, 0.175, 0);
    box(g, f.w + 0.04, 0.04, f.d + 0.04, BRASS(), 0, 0.35, 0, { cast: false });
    cyl(g, 0.03, 1.1, mat('#222'), f.w / 2 - 0.4, 0.9, 0);
    sph(g, 0.06, mat('#333'), f.w / 2 - 0.4, 1.48, 0);
  },
  bench(g, f) {
    box(g, f.w, 0.08, f.d, WOOD(), 0, 0.45, 0);
    for (const s of [-1, 1]) box(g, f.w - 0.1, 0.42, 0.06, WOOD_DARK(), 0, 0.22, s * (f.d / 2 - 0.15));
  },
};

// ---------- kelas Office ----------

export class Office {
  constructor(scene) {
    this.scene = scene;
    this.root = new THREE.Group();
    scene.add(this.root);
    this.deskVisuals = new Map();
    this.cutaway = [];
    this.neons = [];
    this.doorLocks = new Map();
    this.skylineTex = skyline();
  }

  clear() {
    this.root.traverse((o) => {
      if (o.geometry && o.geometry !== boxGeo && o.geometry !== cylGeo && o.geometry !== sphGeo) o.geometry.dispose();
      if (o.material && o.material.map && o.material.map !== this.skylineTex) o.material.map.dispose();
    });
    this.scene.remove(this.root);
    this.root = new THREE.Group();
    this.scene.add(this.root);
    this.deskVisuals.clear();
    this.cutaway = [];
    this.neons = [];
    this.doorLocks = new Map();
    sofaIdx = 0;
  }

  build(world) {
    this.clear();
    this.world = world;
    const { w: W, d: D } = world.bounds;
    const R = this.root;

    // Lantai kayu utama + latar luar.
    const floor = plane(R, W, D, new THREE.MeshStandardMaterial({ map: woodFloor(), roughness: 0.8 }), W / 2, 0, D / 2);
    floor.material.map.repeat.set(W / 5, D / 5);
    plane(R, W + 80, D + 80, mat('#140f1c'), W / 2, -0.02, D / 2);

    // Lantai ruangan + label.
    for (const z of world.zones) {
      const r = z.rect;
      if (z.kind === 'room' && z.floor) {
        plane(R, r.w, r.d, new THREE.MeshStandardMaterial({ map: floorTexture(z.floor, r.w, r.d), roughness: 0.95 }), r.x + r.w / 2, 0.006, r.z + r.d / 2);
        this.roomLabel(z, world);
      }
    }

    // Personal space meja.
    for (const z of world.zones.filter((zz) => zz.kind === 'desk')) this.buildDeskZone(z);

    // Dinding.
    for (const wl of world.walls) this.buildWall(wl, world);
    // Pintu.
    for (const d of world.doors) this.buildDoor(d, world);
    // Furnitur.
    for (const f of world.furniture) {
      const b = BUILDERS[f.type];
      if (!b) continue;
      const g = new THREE.Group();
      g.position.set(f.x + f.w / 2, 0, f.z + f.d / 2);
      // Rotasi dekoratif; dimensi builder memakai w/d asli (rot 90 menukar sumbu).
      const rot = ((f.rot || 0) * Math.PI) / 180;
      const swap = Math.abs(Math.round((f.rot || 0) / 90)) % 2 === 1;
      b(g, swap ? { ...f, w: f.d, d: f.w } : f);
      g.rotation.y = -rot;
      R.add(g);
    }
    // Lampu gantung hangat di atas meja-meja.
    for (const z of world.zones.filter((zz) => zz.kind === 'desk')) {
      const cx = z.rect.x + z.rect.w / 2, cz = z.rect.z + 1.3;
      cyl(R, 0.005, 0.8, mat('#222'), cx, 3.2, cz);
      const lamp = cyl(R, 0.25, 0.22, mat('#f6d38c', { emissive: '#ffcf7a', emissiveIntensity: 1.2 }), cx, 2.75, cz, 0.08);
      lamp.castShadow = false;
    }
    // Dekorasi neon.
    for (const dc of world.decor || []) if (dc.type === 'neon') this.buildNeon(dc);
    // Penanda podium pengumuman suara (panggung Area Presentasi): bidang
    // menyala + bingkai kuning di permukaan podium dan label memanjang.
    this.announceMarker = null;
    const spot = world.announceSpot;
    if (spot) {
      const g = new THREE.Group();
      const cx = spot.x + spot.w / 2, cz = spot.z + spot.d / 2;
      const topY = (spot.height || 0.37) + 0.015;
      const glow = new THREE.Mesh(
        new THREE.PlaneGeometry(spot.w - 0.12, spot.d - 0.12),
        new THREE.MeshBasicMaterial({ color: '#ffd36e', transparent: true, opacity: 0.18, depthWrite: false }),
      );
      glow.rotation.x = -Math.PI / 2;
      glow.position.set(cx, topY, cz);
      glow.renderOrder = 2;
      g.add(glow);
      const frameMat = new THREE.MeshBasicMaterial({ color: '#ffd36e', transparent: true, opacity: 0.95, depthWrite: false });
      const t = 0.09;
      for (const [w, d, x, z] of [
        [spot.w, t, cx, spot.z + t / 2],
        [spot.w, t, cx, spot.z + spot.d - t / 2],
        [t, spot.d, spot.x + t / 2, cz],
        [t, spot.d, spot.x + spot.w - t / 2, cz],
      ]) {
        const bar = new THREE.Mesh(new THREE.PlaneGeometry(w, d), frameMat);
        bar.rotation.x = -Math.PI / 2;
        bar.position.set(x, topY + 0.005, z);
        bar.renderOrder = 3;
        g.add(bar);
      }
      this.announceMarker = frameMat;
      const lbl = labelPlane(`📢 ${(spot.label || 'Podium Area Presentasi').toUpperCase()}`, 0.34,
        { font: '800 48px Segoe UI, system-ui, sans-serif', color: 'rgba(255,211,110,.95)' });
      lbl.rotation.set(-Math.PI / 2, 0, Math.PI / 2);
      lbl.position.set(cx, topY + 0.01, cz);
      lbl.renderOrder = 3;
      g.add(lbl);
      // Tiang + corong kecil di pojok podium sebagai penanda dari jauh.
      cyl(g, 0.035, 1.5, mat('#8a6a3b'), spot.x + spot.w - 0.25, topY + 0.75, spot.z + 0.35);
      const horn = cyl(g, 0.09, 0.34, mat('#ffd36e', { emissive: '#ffcf7a', emissiveIntensity: 0.7 }), spot.x + spot.w - 0.25, topY + 1.62, spot.z + 0.35, 0.2);
      horn.rotation.z = Math.PI / 2.4;
      R.add(g);
    }
  }

  roomLabel(z, world) {
    const r = z.rect;
    const door = world.doors.find((d) => d.room === z.id);
    const lbl = labelPlane(z.name.toUpperCase(), 0.55, { font: '800 56px Segoe UI, system-ui, sans-serif', color: 'rgba(247,236,217,.55)' });
    lbl.rotation.x = -Math.PI / 2;
    let x = r.x + r.w / 2, zz = r.z + r.d - 0.7;
    if (door && door.side === 'W') { x = r.x + 0.8; zz = r.z + r.d / 2; lbl.rotation.z = Math.PI / 2; }
    if (door && door.side === 'S') x = door.rect.x + door.rect.w / 2;
    // Label dipusatkan di pintu (tidak selalu di tengah ruangan): lebar maksimum
    // dihitung dari ruang di kedua sisinya supaya tidak menembus dinding samping.
    const maxW = door && door.side === 'W'
      ? r.d - 0.4
      : 2 * Math.min(x - r.x, r.x + r.w - x) - 0.4;
    const s = Math.min(1, maxW / lbl.geometry.parameters.width);
    lbl.scale.setScalar(s);
    if (door && door.side === 'S' && r.d >= 5) {
      // Dinding 2,4 m menutupi lantai ±1,7 m di belakangnya dari sudut kamera
      // bawaan, jadi label 0,7 m dari dinding terpotong dinding (mis. "RUANG
      // SANTAI"). Geser lebih ke dalam bila tempatnya tidak tertutup furnitur.
      const deep = r.z + r.d - 2.0;
      const hw = (lbl.geometry.parameters.width * s) / 2 + 0.1, hd = (lbl.geometry.parameters.height * s) / 2 + 0.1;
      const covered = world.furniture.some((f) => f.x < x + hw && f.x + f.w > x - hw && f.z < deep + hd && f.z + f.d > deep - hd);
      if (!covered) zz = deep;
    }
    lbl.position.set(x, 0.012, zz);
    this.root.add(lbl);
    if (!z.lockable) {
      const sub = labelPlane('TERBUKA · TIDAK BISA DIKUNCI', 0.26, { font: '700 40px Segoe UI, system-ui, sans-serif', color: 'rgba(247,236,217,.4)' });
      sub.rotation.x = -Math.PI / 2;
      sub.position.set(x, 0.012, zz + 0.45);
      this.root.add(sub);
    }
  }

  buildDeskZone(z) {
    const r = z.rect;
    const rugMat = new THREE.MeshBasicMaterial({ map: deskRug({}), transparent: true, depthWrite: false });
    const rug = plane(this.root, r.w, r.d, rugMat, r.x + r.w / 2, 0.01, r.z + r.d / 2);
    rug.renderOrder = 1;
    const nameLbl = labelPlane(z.name, 0.32, { font: '700 44px Segoe UI, system-ui, sans-serif', color: 'rgba(247,236,217,.75)' });
    nameLbl.rotation.x = -Math.PI / 2;
    nameLbl.position.set(r.x + 0.75, 0.013, r.z + 0.35);
    this.root.add(nameLbl);
    // Papan nama di tepi depan meja.
    const desk = this.world.furniture.find((f) => f.type === 'desk' && f.zone === z.id);
    const plate = new THREE.Group();
    if (desk) plate.position.set(desk.x + desk.w / 2, 0.86, desk.z + desk.d + 0.02);
    box(plate, 0.95, 0.24, 0.06, BRASS(), 0, 0, -0.03, { cast: false });
    const face = new THREE.Mesh(new THREE.PlaneGeometry(0.9, 0.2), new THREE.MeshBasicMaterial({ transparent: true }));
    face.position.z = 0.002;
    plate.add(face);
    this.root.add(plate);
    this.deskVisuals.set(z.id, { rug, rugMat, face, key: '' });
    this.setDeskVisual(z.id, null, null);
  }

  setDeskVisual(deskId, claim, myId) {
    const v = this.deskVisuals.get(deskId);
    if (!v) return;
    const mine = claim && claim.owner === myId;
    const key = claim ? `${claim.owner}|${claim.owner_name}|${claim.closed}|${mine}` : 'free';
    if (v.key === key) return;
    v.key = key;
    if (v.rugMat.map) v.rugMat.map.dispose();
    v.rugMat.map = deskRug({ claimed: !!claim, closed: claim && claim.closed, mine });
    v.rugMat.needsUpdate = true;
    const text = claim ? `${claim.closed ? '🔒 ' : ''}${claim.owner_name}` : 'Kosong · tekan C';
    const t = textTexture(text, {
      font: `700 ${claim ? 52 : 40}px Segoe UI, system-ui, sans-serif`,
      color: claim ? '#2a1d17' : '#f7ecd9',
      bg: claim ? '#f3dca8' : '#3a2920',
      pad: 18,
    });
    if (v.face.material.map) v.face.material.map.dispose();
    v.face.material.map = t;
    v.face.material.needsUpdate = true;
    const aspect = t.userData.aspect;
    v.face.scale.set(Math.min(1, (0.2 * aspect) / 0.9), 1, 1);
  }

  updateClaims(claims, myId) {
    const byDesk = new Map(claims.map((c) => [c.desk, c]));
    for (const id of this.deskVisuals.keys()) this.setDeskVisual(id, byDesk.get(id) || null, myId);
  }

  buildWall(wl, world) {
    const R = this.root;
    const cx = wl.x + wl.w / 2, cz = wl.z + wl.d / 2;
    const horizontal = wl.w >= wl.d;
    if (wl.style === 'window') {
      box(R, wl.w, wl.h, wl.d, mat('#2a1d17'), cx, wl.h / 2, cz, { cast: false });
      // Jendela kota malam di sisi dalam.
      const len = horizontal ? wl.w : wl.d;
      const n = Math.floor(len / 4);
      const inward = horizontal ? (wl.z < 1 ? 1 : -1) : (wl.x < 1 ? 1 : -1);
      for (let i = 0; i < n; i++) {
        const off = -len / 2 + (i + 0.5) * (len / n);
        const t = this.skylineTex.clone();
        t.needsUpdate = true;
        t.repeat.set(0.3, 1);
        t.offset.set(((i * 0.37 + (horizontal ? 0 : 0.5)) % 0.7), 0);
        const m = new THREE.MeshBasicMaterial({ map: t });
        const pw = len / n - 0.35;
        const p = new THREE.Mesh(new THREE.PlaneGeometry(pw, 1.6), m);
        if (horizontal) {
          p.position.set(cx + off, 1.75, cz + inward * (wl.d / 2 + 0.01));
          p.rotation.y = inward > 0 ? 0 : Math.PI;
        } else {
          p.position.set(cx + inward * (wl.w / 2 + 0.01), 1.75, cz + off);
          p.rotation.y = inward > 0 ? Math.PI / 2 : -Math.PI / 2;
        }
        R.add(p);
        // kusen kuningan
        const frame = (fw, fh, dx, dy) => {
          const fm = box(R, horizontal ? fw : 0.06, fh, horizontal ? 0.06 : fw, BRASS(), 0, 0, 0, { cast: false });
          if (horizontal) fm.position.set(cx + off + dx, 1.75 + dy, cz + inward * (wl.d / 2 + 0.03));
          else fm.position.set(cx + inward * (wl.w / 2 + 0.03), 1.75 + dy, cz + off + dx);
        };
        frame(pw + 0.08, 0.06, 0, 0.83);
        frame(pw + 0.08, 0.06, 0, -0.83);
        frame(0.06, 1.7, -pw / 2, 0);
        frame(0.06, 1.7, pw / 2, 0);
      }
      return;
    }
    if (wl.style === 'low') {
      box(R, wl.w, wl.h, wl.d, WOOD_DARK(), cx, wl.h / 2, cz);
      return;
    }
    if (wl.style === 'ring') {
      // Tali ring: tiang sudut kuningan-merah + 3 tali, rendah seperti half wall.
      const post = mat('#b8323a', { metalness: 0.4, roughness: 0.4 });
      // Tiang di kedua ujung segmen (bukan dinding pejal: penonton tetap bisa melihat ke dalam).
      const len = horizontal ? wl.w : wl.d;
      for (const e of [-1, 1]) {
        const px = horizontal ? cx + e * (len / 2 - 0.08) : cx;
        const pz = horizontal ? cz : cz + e * (len / 2 - 0.08);
        box(R, 0.16, wl.h + 0.1, 0.16, post, px, (wl.h + 0.1) / 2, pz);
      }
      for (const y of [0.32, 0.6, 0.86]) {
        const rope = box(R, horizontal ? wl.w : 0.05, 0.09, horizontal ? 0.05 : wl.d, mat('#e8c27a', { roughness: 0.5 }), cx, y * wl.h * 1.1, cz, { cast: false });
        rope.receiveShadow = false;
      }
      return;
    }
    if (wl.style === 'glass') {
      const g = new THREE.MeshPhysicalMaterial({ color: '#9fe3e0', transparent: true, opacity: 0.18, roughness: 0.05, metalness: 0, depthWrite: false });
      const m = box(R, wl.w, wl.h, wl.d * 0.4, g, cx, wl.h / 2, cz, { cast: false, receive: false });
      m.renderOrder = 2;
      box(R, wl.w, 0.06, wl.d, BRASS(), cx, wl.h, cz, { cast: false });
      box(R, wl.w, 0.1, wl.d, BRASS(), cx, 0.05, cz, { cast: false });
      // frosted band (penanda kaca agar terlihat)
      const band = box(R, horizontal ? wl.w : wl.d * 0.42, 0.18, horizontal ? wl.d * 0.42 : wl.d, mat('#e6f4f2', { transparent: true, opacity: 0.35 }), cx, 1.1, cz, { cast: false, receive: false });
      band.renderOrder = 2;
      const len = horizontal ? wl.w : wl.d;
      const posts = Math.max(1, Math.round(len / 2));
      for (let i = 0; i <= posts; i++) {
        const off = -len / 2 + (i * len) / posts;
        box(R, horizontal ? 0.05 : wl.w, wl.h, horizontal ? wl.d : 0.05, BRASS(), horizontal ? cx + off : cx, wl.h / 2, horizontal ? cz : cz + off, { cast: false });
      }
      return;
    }
    // Kayu / setengah tinggi: bisa transparan saat menghalangi pandangan (cutaway).
    const color = wl.style === 'half' ? '#3f6f6c' : '#a0704a';
    const m = new THREE.MeshStandardMaterial({ color, roughness: 0.8, transparent: true, opacity: 1 });
    const mesh = box(R, wl.w, wl.h, wl.d, m, cx, wl.h / 2, cz);
    const cap = box(R, wl.w + 0.02, 0.05, wl.d + 0.02, BRASS(), cx, wl.h + 0.025, cz, { cast: false });
    mesh.userData.box = new THREE.Box3().setFromObject(mesh);
    this.cutaway.push({ mesh, cap });
  }

  buildDoor(d, world) {
    const R = this.root;
    const r = d.rect;
    const horizontal = d.side === 'N' || d.side === 'S';
    const zone = world.zones.find((z) => z.id === d.room);
    const h = zone && zone.id === 'game' ? 1.6 : 2.3;
    const posts = horizontal ? [[r.x, r.z + r.d / 2], [r.x + r.w, r.z + r.d / 2]] : [[r.x + r.w / 2, r.z], [r.x + r.w / 2, r.z + r.d]];
    for (const [px, pz] of posts) box(R, 0.1, h, 0.1, BRASS(), px, h / 2, pz);
    box(R, horizontal ? r.w + 0.1 : 0.1, 0.1, horizontal ? 0.1 : r.d + 0.1, BRASS(), r.x + r.w / 2, h, r.z + r.d / 2);
    // Ambang lantai
    box(R, horizontal ? r.w : 0.3, 0.015, horizontal ? 0.3 : r.d, mat('#5b3a26'), r.x + r.w / 2, 0.008, r.z + r.d / 2, { cast: false });
    // Papan nama pintu (menghadap keluar).
    if (zone) {
      const sign = labelPlane(`${zone.name}${d.lockable ? '  🔓' : ''}`, 0.3, { font: '700 44px Segoe UI, system-ui, sans-serif', bg: '#2a1d17', color: '#f3dca8', border: '#d6a54e', pad: 16 });
      const out = d.side === 'S' ? [0, 0, 1] : d.side === 'N' ? [0, 0, -1] : d.side === 'W' ? [-1, 0, 0] : [1, 0, 0];
      sign.position.set(r.x + r.w / 2 + out[0] * 0.08, h + 0.3, r.z + r.d / 2 + out[2] * 0.08);
      sign.rotation.y = d.side === 'S' ? 0 : d.side === 'N' ? Math.PI : d.side === 'W' ? -Math.PI / 2 : Math.PI / 2;
      R.add(sign);
    }
    // Penanda pintu terkunci: panel kaca merah-amber di celah pintu + gembok.
    if (d.lockable) {
      const g = new THREE.Group();
      const panel = new THREE.Mesh(
        new THREE.BoxGeometry(horizontal ? r.w : 0.06, h - 0.05, horizontal ? 0.06 : r.d),
        new THREE.MeshStandardMaterial({ color: '#ef6461', emissive: '#ff7a59', emissiveIntensity: 0.5, transparent: true, opacity: 0.42, depthWrite: false }),
      );
      panel.position.set(r.x + r.w / 2, (h - 0.05) / 2, r.z + r.d / 2);
      g.add(panel);
      const lock = new THREE.Sprite(new THREE.SpriteMaterial({ map: emojiTexture('🔒'), transparent: true, depthTest: false }));
      lock.scale.set(0.55, 0.55, 1);
      lock.position.set(r.x + r.w / 2, h + 0.75, r.z + r.d / 2);
      lock.renderOrder = 9;
      g.add(lock);
      g.visible = false;
      R.add(g);
      this.doorLocks.set(d.room, { group: g, panel, lock, baseY: h + 0.75 });
    }
  }

  /** Tampilkan penanda kunci di pintu ruangan yang terkunci. */
  setLocks(locks) {
    const set = new Set(locks.map((l) => l.room));
    for (const [room, v] of this.doorLocks) v.group.visible = set.has(room);
  }

  /** Neon bertanda `brand` menampilkan nama ruang (berubah langsung saat admin menggantinya). */
  setBrandName(name) {
    for (const n of this.neons) {
      if (!n.brand) continue;
      const { mesh, dc } = n;
      const t = this.neonTexture(name.toUpperCase(), dc);
      mesh.material.map.dispose();
      mesh.material.map = t;
      mesh.material.needsUpdate = true;
      mesh.geometry.dispose();
      mesh.geometry = this.neonGeometry(t, dc);
    }
  }

  neonTexture(text, dc) {
    return textTexture(text, { font: `800 72px Segoe UI, system-ui, sans-serif`, color: '#fff7fb', glow: dc.color, pad: 40 });
  }

  neonGeometry(t, dc) {
    // Nama ruang custom bisa panjang (maks 40 karakter): lebar dibatasi 12 m.
    const hgt = Math.min(dc.size || 0.6, 12 / t.userData.aspect);
    return new THREE.PlaneGeometry(hgt * t.userData.aspect, hgt);
  }

  buildNeon(dc) {
    const t = this.neonTexture(dc.brand ? spaceName().toUpperCase() : dc.text, dc);
    const m = new THREE.MeshBasicMaterial({ map: t, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
    const mesh = new THREE.Mesh(this.neonGeometry(t, dc), m);
    // `y` di world.json bila ada (neon di samping pintu, tidak menimpa papan nama pintu).
    const y = typeof dc.y === 'number' ? dc.y : dc.face === 'W' || dc.face === 'E' ? (dc.x > 1 && dc.x < 59 ? 1.9 : 2.4) : 2.4;
    mesh.position.set(dc.x, y, dc.z);
    mesh.rotation.y = { S: 0, N: Math.PI, E: Math.PI / 2, W: -Math.PI / 2 }[dc.face] || 0;
    this.root.add(mesh);
    const light = new THREE.PointLight(dc.color, 3, 6, 2);
    const off = { S: [0, 0, 0.6], N: [0, 0, -0.6], E: [0.6, 0, 0], W: [-0.6, 0, 0] }[dc.face] || [0, 0, 0];
    light.position.set(dc.x + off[0], y, dc.z + off[2]);
    this.root.add(light);
    this.neons.push({ mesh, light, phase: dc.x * 1.3, brand: !!dc.brand, dc });
  }

  /** Dinding kayu yang menghalangi pandangan kamera ke avatar dibuat transparan. */
  updateCutaway(camera, target) {
    const dir = new THREE.Vector3().subVectors(target, camera.position);
    const dist = dir.length();
    const ray = new THREE.Ray(camera.position.clone(), dir.normalize());
    const hit = new THREE.Vector3();
    for (const { mesh, cap } of this.cutaway) {
      const p = ray.intersectBox(mesh.userData.box, hit);
      const blocking = p && camera.position.distanceTo(hit) < dist - 0.2;
      const targetOp = blocking ? 0.18 : 1;
      const m = mesh.material;
      m.opacity += (targetOp - m.opacity) * 0.2;
      m.depthWrite = m.opacity > 0.95;
      cap.visible = m.opacity > 0.5;
    }
  }

  animate(t) {
    if (this.announceMarker) {
      this.announceMarker.opacity = 0.7 + Math.sin(t * 3.2) * 0.3;
    }
    for (const v of this.doorLocks.values()) {
      if (!v.group.visible) continue;
      v.panel.material.opacity = 0.34 + Math.sin(t * 3) * 0.08;
      v.lock.position.y = v.baseY + Math.sin(t * 2.4) * 0.06;
    }
    for (const n of this.neons) {
      const f = 0.92 + Math.sin(t * 2 + n.phase) * 0.05 + (Math.sin(t * 17 + n.phase) > 0.995 ? -0.3 : 0);
      n.mesh.material.opacity = f;
      n.light.intensity = 3 * f;
    }
  }
}
