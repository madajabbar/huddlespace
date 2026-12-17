// Avatar chibi: kepala besar, badan kecil, rambut & aksesori bisa diganti.
// Animasi: jalan, lari, melambai (wave), joget, emote melayang, not musik.
import * as THREE from 'three';
import { textTexture, emojiTexture, noteTexture } from './textures.js';
import { STATUS_COLOR } from '../util.js';

export const HAIR_STYLES = [
  ['short', 'Pendek'],
  ['long', 'Panjang'],
  ['bun', 'Cepol'],
  ['spiky', 'Jabrik'],
  ['bob', 'Bob'],
  ['bald', 'Plontos'],
];
export const SKIN_TONES = ['#ffdbac', '#f1c27d', '#e0ac69', '#c68642', '#8d5524', '#5c3a21'];
export const HAIR_COLORS = ['#1f1a17', '#3b2a20', '#6b4423', '#a0522d', '#d9a441', '#e8d3a2', '#b56576', '#3f8f8b', '#6d597a', '#e5e5e5'];
export const CLOTH_COLORS = ['#e07a5f', '#3d405b', '#81b29a', '#f2cc8f', '#118ab2', '#ef476f', '#6d597a', '#2a9d8f', '#f4a261', '#264653', '#f7ecd9', '#1d1d1d'];

export function randomAvatar() {
  const pick = (a) => a[Math.floor(Math.random() * a.length)];
  return {
    skin: pick(SKIN_TONES),
    hair_style: pick(HAIR_STYLES)[0],
    hair_color: pick(HAIR_COLORS),
    shirt: pick(CLOTH_COLORS),
    pants: pick(CLOTH_COLORS),
    glasses: Math.random() < 0.3,
    hat: Math.random() < 0.2,
    headphones: Math.random() < 0.2,
  };
}

const geo = {
  head: new THREE.SphereGeometry(0.36, 28, 20),
  eye: new THREE.SphereGeometry(0.045, 10, 8),
  body: new THREE.CapsuleGeometry(0.23, 0.22, 6, 16),
  limb: new THREE.CapsuleGeometry(0.075, 0.26, 4, 10),
  leg: new THREE.CapsuleGeometry(0.09, 0.22, 4, 10),
  hand: new THREE.SphereGeometry(0.07, 10, 8),
  shoe: new THREE.BoxGeometry(0.16, 0.08, 0.24),
  shadow: new THREE.CircleGeometry(0.42, 24),
};
const shadowMat = new THREE.MeshBasicMaterial({ color: '#000', transparent: true, opacity: 0.28, depthWrite: false });

function std(color) {
  return new THREE.MeshStandardMaterial({ color, roughness: 0.65 });
}

export class Avatar {
  constructor(data) {
    this.root = new THREE.Group();
    this.body = new THREE.Group(); // bergoyang saat joget
    this.root.add(this.body);
    const sh = new THREE.Mesh(geo.shadow, shadowMat);
    sh.rotation.x = -Math.PI / 2;
    sh.position.y = 0.015;
    this.root.add(sh);
    this.walkPhase = 0;
    this.speed = 0;
    this.waveUntil = 0;
    this.dancing = false;
    this.effects = [];
    this.noteTimer = 0;
    this.label = null;
    this.setAppearance(data.avatar);
    this.setLabel(data.name, data.status || 'available');
  }

  setAppearance(a) {
    this.appearance = { ...a };
    // bersihkan model lama
    while (this.body.children.length) this.body.remove(this.body.children[0]);
    const skin = std(a.skin), shirt = std(a.shirt), pants = std(a.pants), hair = std(a.hair_color);
    const shoe = std('#2a1d17');
    const B = this.body;

    // kaki (pivot di pinggul)
    this.legs = [-1, 1].map((s) => {
      const pivot = new THREE.Group();
      pivot.position.set(s * 0.11, 0.42, 0);
      const leg = new THREE.Mesh(geo.leg, pants);
      leg.position.y = -0.2;
      leg.castShadow = true;
      pivot.add(leg);
      const sh = new THREE.Mesh(geo.shoe, shoe);
      sh.position.set(0, -0.39, -0.04);
      sh.castShadow = true;
      pivot.add(sh);
      B.add(pivot);
      return pivot;
    });
    const torso = new THREE.Mesh(geo.body, shirt);
    torso.position.y = 0.7;
    torso.castShadow = true;
    B.add(torso);
    // lengan (pivot di bahu)
    this.arms = [-1, 1].map((s) => {
      const pivot = new THREE.Group();
      pivot.position.set(s * 0.3, 0.88, 0);
      const arm = new THREE.Mesh(geo.limb, shirt);
      arm.position.y = -0.17;
      arm.castShadow = true;
      pivot.add(arm);
      const hand = new THREE.Mesh(geo.hand, skin);
      hand.position.y = -0.36;
      pivot.add(hand);
      pivot.rotation.z = s * 0.12;
      B.add(pivot);
      return pivot;
    });
    // kepala
    const head = new THREE.Group();
    head.position.y = 1.3;
    this.head = head;
    const hm = new THREE.Mesh(geo.head, skin);
    hm.castShadow = true;
    head.add(hm);
    // wajah menghadap -z (arah "depan" avatar)
    for (const s of [-1, 1]) {
      const e = new THREE.Mesh(geo.eye, std('#1d1411'));
      e.position.set(s * 0.12, 0.02, -0.33);
      e.scale.set(1, 1.3, 0.6);
      head.add(e);
      const blush = new THREE.Mesh(geo.eye, new THREE.MeshBasicMaterial({ color: '#ff8fa3', transparent: true, opacity: 0.5 }));
      blush.position.set(s * 0.2, -0.08, -0.3);
      blush.scale.set(1.3, 0.7, 0.4);
      head.add(blush);
    }
    const mouth = new THREE.Mesh(new THREE.TorusGeometry(0.04, 0.012, 6, 12, Math.PI), std('#7a2e2e'));
    mouth.position.set(0, -0.1, -0.345);
    mouth.rotation.z = Math.PI;
    head.add(mouth);
    this.buildHair(head, a.hair_style, hair);
    if (a.glasses) this.buildGlasses(head);
    if (a.hat) this.buildHat(head, a);
    if (a.headphones) this.buildHeadphones(head);
    B.add(head);
  }

  buildHair(head, style, m) {
    const add = (g, x, y, z, sx = 1, sy = 1, sz = 1, rx = 0) => {
      const mesh = new THREE.Mesh(g, m);
      mesh.position.set(x, y, z);
      mesh.scale.set(sx, sy, sz);
      mesh.rotation.x = rx;
      mesh.castShadow = true;
      head.add(mesh);
      return mesh;
    };
    const cap = new THREE.SphereGeometry(0.38, 28, 16, 0, Math.PI * 2, 0, Math.PI * 0.52);
    if (style === 'bald') return;
    if (style === 'short') {
      add(cap, 0, 0.02, 0.02, 1, 1, 1, 0.3);
    } else if (style === 'long') {
      add(cap, 0, 0.02, 0.02, 1.02, 1, 1.02, 0.25);
      add(new THREE.BoxGeometry(0.66, 0.6, 0.2), 0, -0.2, 0.22);
    } else if (style === 'bun') {
      add(cap, 0, 0.02, 0.02, 1, 1, 1, 0.3);
      add(new THREE.SphereGeometry(0.15, 16, 12), 0, 0.38, 0.15);
    } else if (style === 'spiky') {
      add(cap, 0, 0.0, 0.02, 1, 0.9, 1, 0.3);
      const cone = new THREE.ConeGeometry(0.09, 0.26, 8);
      for (let i = 0; i < 7; i++) {
        const a = (i / 7) * Math.PI * 2;
        const c = add(cone, Math.cos(a) * 0.17, 0.33, Math.sin(a) * 0.17 + 0.04);
        c.rotation.set(Math.sin(a) * 0.6, 0, -Math.cos(a) * 0.6);
      }
      add(cone, 0, 0.42, 0.02);
    } else if (style === 'bob') {
      add(cap, 0, 0.02, 0.02, 1.08, 1.05, 1.08, 0.2);
      add(new THREE.CylinderGeometry(0.4, 0.42, 0.34, 24, 1, true, Math.PI * 0.2, Math.PI * 1.6), 0, -0.08, 0.02).rotation.y = Math.PI;
    }
  }

  buildGlasses(head) {
    const m = std('#1d1411');
    for (const s of [-1, 1]) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.075, 0.013, 6, 18), m);
      ring.position.set(s * 0.12, 0.02, -0.355);
      head.add(ring);
    }
    const bridge = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.015, 0.015), m);
    bridge.position.set(0, 0.03, -0.36);
    head.add(bridge);
  }

  buildHat(head, a) {
    const m = std(a.shirt === '#1d1d1d' ? '#e07a5f' : '#2a1d17');
    const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.5, 0.04, 28), m);
    brim.position.y = 0.26;
    brim.castShadow = true;
    head.add(brim);
    const top = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.33, 0.28, 24), m);
    top.position.y = 0.4;
    top.castShadow = true;
    head.add(top);
    const band = new THREE.Mesh(new THREE.CylinderGeometry(0.335, 0.335, 0.06, 24), std('#d6a54e'));
    band.position.y = 0.3;
    head.add(band);
  }

  buildHeadphones(head) {
    const m = std('#2b2d42');
    const band = new THREE.Mesh(new THREE.TorusGeometry(0.39, 0.03, 8, 24, Math.PI), m);
    band.position.y = 0.02;
    head.add(band);
    for (const s of [-1, 1]) {
      const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.08, 18), std('#ff7eb6'));
      cup.rotation.z = Math.PI / 2;
      cup.position.set(s * 0.38, 0.0, 0);
      head.add(cup);
    }
  }

  setLabel(name, status) {
    this.name = name;
    this.status = status;
    if (this.label) {
      this.root.remove(this.label);
      this.label.material.map.dispose();
      this.label.material.dispose();
    }
    const dot = { available: '●', busy: '●', dnd: '⛔' }[status] || '●';
    const t = textTexture(`${dot} ${name}`, { font: '700 44px Segoe UI, system-ui, sans-serif', bg: 'rgba(29,20,17,.82)', color: '#f7ecd9', pad: 18, radius: 30 });
    // warnai titik status dengan menggambar ulang
    const img = t.image;
    const g = img.getContext('2d');
    g.font = '700 44px Segoe UI, system-ui, sans-serif';
    const fullW = g.measureText(`${dot} ${name}`).width;
    const x0 = img.width / 2 - fullW / 2;
    g.fillStyle = STATUS_COLOR[status] || '#7bd389';
    g.textBaseline = 'middle';
    g.textAlign = 'left';
    g.fillText(dot, x0, img.height / 2 + 2);
    t.needsUpdate = true;
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, depthTest: false, transparent: true }));
    const hgt = 0.3;
    sp.scale.set(hgt * t.userData.aspect, hgt, 1);
    sp.position.y = 2.05;
    sp.renderOrder = 10;
    this.label = sp;
    this.root.add(sp);
  }

  wave(now) {
    this.waveUntil = now + 2.2;
  }

  emote(emoji) {
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: emojiTexture(emoji), transparent: true, depthTest: false }));
    sp.scale.set(0.6, 0.6, 1);
    sp.position.set((Math.random() - 0.5) * 0.3, 2.3, 0);
    sp.renderOrder = 11;
    this.root.add(sp);
    this.effects.push({ sp, life: 0, dur: 2.2, vy: 0.55, drift: (Math.random() - 0.5) * 0.25 });
  }

  spawnNote() {
    const sym = Math.random() > 0.5 ? '♪' : '♫';
    const color = ['#ff7eb6', '#7ef0ff', '#ffd36e'][Math.floor(Math.random() * 3)];
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: noteTexture(sym, color), transparent: true, depthTest: false }));
    sp.scale.set(0.32, 0.32, 1);
    sp.position.set((Math.random() - 0.5) * 0.8, 1.7, (Math.random() - 0.5) * 0.4);
    sp.renderOrder = 11;
    this.root.add(sp);
    this.effects.push({ sp, life: 0, dur: 1.8, vy: 0.6, drift: (Math.random() - 0.5) * 0.4 });
  }

  /** speed: m/s horizontal saat ini; now: detik. */
  update(dt, now, speed) {
    this.speed += (speed - this.speed) * Math.min(1, dt * 10);
    const s = this.speed;
    const moving = s > 0.15;
    const B = this.body;
    if (moving && this.dancing) this.dancing = false;

    // reset pose dasar
    B.position.y = 0;
    B.rotation.set(0, 0, 0);
    this.head.rotation.set(0, 0, 0);

    if (moving) {
      this.walkPhase += dt * (4 + s * 2.2);
      const amp = Math.min(0.9, 0.35 + s * 0.12);
      const sw = Math.sin(this.walkPhase) * amp;
      this.legs[0].rotation.x = sw;
      this.legs[1].rotation.x = -sw;
      this.arms[0].rotation.x = -sw * 0.8;
      this.arms[1].rotation.x = sw * 0.8;
      this.arms[0].rotation.z = -0.12;
      this.arms[1].rotation.z = 0.12;
      B.position.y = Math.abs(Math.sin(this.walkPhase)) * 0.05;
      B.rotation.x = -Math.min(0.15, s * 0.025);
    } else if (this.dancing) {
      const t = now * 6;
      B.rotation.z = Math.sin(t) * 0.18;
      B.rotation.y = Math.sin(t * 0.5) * 0.4;
      B.position.y = Math.abs(Math.sin(t)) * 0.09;
      this.head.rotation.z = Math.sin(t + 1) * 0.15;
      this.arms[0].rotation.set(0, 0, -2.4 + Math.sin(t) * 0.5);
      this.arms[1].rotation.set(0, 0, 2.4 + Math.sin(t + Math.PI) * 0.5);
      this.legs[0].rotation.x = Math.max(0, Math.sin(t)) * 0.4;
      this.legs[1].rotation.x = Math.max(0, -Math.sin(t)) * 0.4;
      this.noteTimer -= dt;
      if (this.noteTimer <= 0) { this.spawnNote(); this.noteTimer = 0.45; }
    } else {
      // diam: napas pelan
      const br = Math.sin(now * 2) * 0.012;
      B.position.y = br;
      for (const l of this.legs) l.rotation.x *= 0.8;
      this.arms[0].rotation.set(this.arms[0].rotation.x * 0.8, 0, -0.12);
      this.arms[1].rotation.set(this.arms[1].rotation.x * 0.8, 0, 0.12);
    }

    // wave menimpa lengan kanan
    if (now < this.waveUntil) {
      const t = now * 12;
      this.arms[1].rotation.set(0, 0, 2.7 + Math.sin(t) * 0.35);
      this.head.rotation.z = Math.sin(t * 0.5) * 0.06;
    }

    // efek melayang
    for (let i = this.effects.length - 1; i >= 0; i--) {
      const e = this.effects[i];
      e.life += dt;
      e.sp.position.y += e.vy * dt;
      e.sp.position.x += e.drift * dt;
      e.sp.material.opacity = Math.max(0, 1 - Math.pow(e.life / e.dur, 2));
      if (e.life >= e.dur) {
        this.root.remove(e.sp);
        e.sp.material.map.dispose();
        e.sp.material.dispose();
        this.effects.splice(i, 1);
      }
    }
  }

  dispose() {
    this.root.traverse((o) => {
      if (o.material) {
        if (o.material.map) o.material.map.dispose();
        if (o.material !== shadowMat) o.material.dispose();
      }
    });
  }
}
