// Kendaraan: sepeda dan mobil kecil terbuka (gaya city-pop: pastel + kuningan).
// Kendaraan terparkir digambar di posisinya; yang sedang dikendarai mengikuti
// avatar pengemudinya (posisi & arah hadap), roda/engkol berputar sesuai jarak.
import * as THREE from 'three';

const M = (color, o = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.5, metalness: 0.1, ...o });
const BRASS = () => M('#d6a54e', { metalness: 0.6, roughness: 0.35 });
const TIRE = () => M('#221a17', { roughness: 0.9 });
const BIKE_COLORS = ['#3f8f8b', '#e07a5f', '#6d597a', '#f2cc8f'];
const CAR_COLORS = ['#ff7eb6', '#7ec4cf', '#f4a261', '#81b29a'];

function add(parent, geo, mat, x, y, z, rx = 0, ry = 0, rz = 0) {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  m.rotation.set(rx, ry, rz);
  m.castShadow = true;
  parent.add(m);
  return m;
}

/** Sepeda menghadap -z (sama dengan avatar). Sadel di (0, 0.78, 0.05). */
function buildBike(color) {
  const g = new THREE.Group();
  const frame = M(color, { metalness: 0.3 });
  const wheels = [];
  for (const z of [-0.52, 0.5]) {
    const w = new THREE.Group();
    w.position.set(0, 0.32, z);
    add(w, new THREE.TorusGeometry(0.3, 0.04, 8, 28), TIRE(), 0, 0, 0, 0, Math.PI / 2, 0);
    add(w, new THREE.TorusGeometry(0.24, 0.012, 6, 24), BRASS(), 0, 0, 0, 0, Math.PI / 2, 0);
    for (let i = 0; i < 3; i++) add(w, new THREE.BoxGeometry(0.012, 0.5, 0.012), BRASS(), 0, 0, 0, (i * Math.PI) / 3, 0, 0);
    g.add(w);
    wheels.push(w);
  }
  const tube = (len, x, y, z, rx) => add(g, new THREE.CylinderGeometry(0.025, 0.025, len, 8), frame, x, y, z, rx);
  tube(0.62, 0, 0.52, 0.05, 0.25); // seat tube
  tube(0.7, 0, 0.62, -0.22, -1.25); // top/down tube
  tube(0.55, 0, 0.5, 0.3, 0.9); // seat stay
  tube(0.55, 0, 0.62, -0.47, -0.25); // fork
  add(g, new THREE.BoxGeometry(0.16, 0.05, 0.28), M('#3b2a20'), 0, 0.8, 0.07); // sadel
  add(g, new THREE.CylinderGeometry(0.018, 0.018, 0.5, 8), BRASS(), 0, 0.96, -0.42, 0, 0, Math.PI / 2); // setang
  add(g, new THREE.CylinderGeometry(0.02, 0.02, 0.22, 8), frame, 0, 0.86, -0.46, -0.25);
  add(g, new THREE.BoxGeometry(0.22, 0.12, 0.14), M('#f7ecd9'), 0, 0.9, -0.62); // keranjang depan
  const crank = new THREE.Group();
  crank.position.set(0, 0.34, 0.02);
  add(crank, new THREE.BoxGeometry(0.03, 0.3, 0.04), BRASS(), 0.09, 0, 0);
  add(crank, new THREE.BoxGeometry(0.1, 0.03, 0.06), M('#222'), 0.13, 0.15, 0);
  add(crank, new THREE.BoxGeometry(0.03, 0.3, 0.04), BRASS(), -0.09, 0, 0);
  add(crank, new THREE.BoxGeometry(0.1, 0.03, 0.06), M('#222'), -0.13, -0.15, 0);
  g.add(crank);
  return { group: g, wheels, crank, wheelR: 0.32 };
}

/** Mobil kecil terbuka menghadap -z; kursi pengemudi di tengah agak ke belakang. */
function buildCar(color) {
  const g = new THREE.Group();
  const body = M(color, { roughness: 0.35, metalness: 0.25 });
  add(g, new THREE.BoxGeometry(0.95, 0.32, 1.5), body, 0, 0.36, 0);
  add(g, new THREE.BoxGeometry(0.93, 0.18, 0.45), body, 0, 0.58, -0.5); // kap depan
  add(g, new THREE.BoxGeometry(0.93, 0.22, 0.3), body, 0, 0.6, 0.62); // bagasi
  for (const s of [-1, 1]) add(g, new THREE.BoxGeometry(0.08, 0.22, 0.6), body, s * 0.44, 0.62, 0.12); // sisi kabin
  add(g, new THREE.BoxGeometry(0.8, 0.04, 0.02), M('#bfe3ea', { transparent: true, opacity: 0.55 }), 0, 0.86, -0.26, -0.35); // kaca depan
  add(g, new THREE.BoxGeometry(0.84, 0.03, 0.04), BRASS(), 0, 0.68, -0.27);
  add(g, new THREE.BoxGeometry(0.6, 0.1, 0.4), M('#f7ecd9'), 0, 0.5, 0.18); // jok
  add(g, new THREE.BoxGeometry(0.6, 0.35, 0.08), M('#f7ecd9'), 0, 0.68, 0.38);
  const wheelSteer = add(g, new THREE.TorusGeometry(0.11, 0.018, 6, 18), M('#2b2d42'), 0, 0.78, -0.18, -0.9);
  for (const s of [-1, 1]) {
    add(g, new THREE.SphereGeometry(0.07, 12, 8), M('#fff6d8', { emissive: '#ffe9a8', emissiveIntensity: 1.3 }), s * 0.32, 0.46, -0.76);
    add(g, new THREE.BoxGeometry(0.14, 0.06, 0.02), M('#ff5a5f', { emissive: '#ff3b3b', emissiveIntensity: 0.8 }), s * 0.32, 0.46, 0.76);
  }
  add(g, new THREE.BoxGeometry(0.97, 0.05, 0.06), BRASS(), 0, 0.24, -0.76);
  add(g, new THREE.BoxGeometry(0.97, 0.05, 0.06), BRASS(), 0, 0.24, 0.76);
  const wheels = [];
  for (const [x, z] of [[-0.47, -0.48], [0.47, -0.48], [-0.47, 0.5], [0.47, 0.5]]) {
    const w = new THREE.Group();
    w.position.set(x, 0.2, z);
    add(w, new THREE.CylinderGeometry(0.2, 0.2, 0.14, 18), TIRE(), 0, 0, 0, 0, 0, Math.PI / 2);
    add(w, new THREE.CylinderGeometry(0.1, 0.1, 0.15, 12), BRASS(), 0, 0, 0, 0, 0, Math.PI / 2);
    g.add(w);
    wheels.push(w);
  }
  return { group: g, wheels, crank: null, wheelR: 0.2, steer: wheelSteer };
}

export class Vehicles {
  constructor(scene) {
    this.scene = scene;
    this.items = new Map();
  }

  /** list: [{id, kind, x, z, ry, driver}] dari server. */
  setAll(list) {
    const seen = new Set();
    let bi = 0, ci = 0;
    for (const v of list) {
      seen.add(v.id);
      let it = this.items.get(v.id);
      if (!it) {
        const built = v.kind === 'car' ? buildCar(CAR_COLORS[ci++ % CAR_COLORS.length]) : buildBike(BIKE_COLORS[bi++ % BIKE_COLORS.length]);
        it = { ...built, kind: v.kind, id: v.id, lastPos: null, spin: 0 };
        this.scene.add(it.group);
        this.items.set(v.id, it);
      } else if (v.kind === 'car') ci++; else bi++;
      it.x = v.x; it.z = v.z; it.ry = v.ry; it.driver = v.driver;
      if (v.driver == null) {
        it.group.position.set(v.x, 0, v.z);
        it.group.rotation.y = v.ry;
        it.lastPos = null;
      }
    }
    for (const [id, it] of this.items) if (!seen.has(id)) { this.scene.remove(it.group); this.items.delete(id); }
  }

  get(id) {
    return this.items.get(id);
  }

  /** Kendaraan bebas terdekat dalam `range` m dari (x, z). */
  nearestFree(x, z, range) {
    let best = null, bd = range;
    for (const it of this.items.values()) {
      if (it.driver != null) continue;
      const d = Math.hypot(it.group.position.x - x, it.group.position.z - z);
      if (d <= bd) { bd = d; best = it; }
    }
    return best;
  }

  /** Ikuti avatar pengemudi; putar roda & engkol sesuai jarak tempuh. */
  update(rootOf, dt) {
    for (const it of this.items.values()) {
      if (it.driver != null) {
        const root = rootOf(it.driver);
        if (root) {
          it.group.position.set(root.position.x, 0, root.position.z);
          it.group.rotation.y = root.rotation.y;
        }
      }
      const p = it.group.position;
      if (it.lastPos) {
        const d = Math.hypot(p.x - it.lastPos.x, p.z - it.lastPos.z);
        it.spin += d / it.wheelR;
        it.speed = dt > 0 ? d / dt : 0;
      } else {
        it.speed = 0;
      }
      it.lastPos = { x: p.x, z: p.z };
      for (const w of it.wheels) w.rotation.x = -it.spin;
      if (it.crank) it.crank.rotation.x = -it.spin * 0.45;
    }
  }

  /** Fase kayuhan untuk animasi kaki pengendara sepeda. */
  pedalPhase(id) {
    const it = this.items.get(id);
    return it ? it.spin * 0.45 : 0;
  }
}
