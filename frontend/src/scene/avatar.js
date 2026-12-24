// Avatar chibi: kepala besar, badan kecil, rambut & aksesori bisa diganti.
// Animasi: jalan, lari, melambai (wave), joget, emote melayang, not musik,
// pose duduk / naik sepeda / menyetir mobil, gerakan (jempol, tepuk tangan,
// hormat, selebrasi + confetti, backflip), wajah dari foto, plus Tahap 3:
// loncat & double jump, boxing (sarung tinju, pukul, tangkis, kena, KO, bar HP).
import * as THREE from 'three';
import { textTexture, emojiTexture, noteTexture } from './textures.js';
import { STATUS_COLOR } from '../util.js';
import { loadModelAvatar } from './modelAvatar.js';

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
  thumb: new THREE.CapsuleGeometry(0.028, 0.07, 4, 8),
  confetti: new THREE.PlaneGeometry(0.06, 0.1),
  glove: new THREE.SphereGeometry(0.11, 12, 10),
};
const GLOVE_MAT = new THREE.MeshStandardMaterial({ color: '#d7263d', roughness: 0.45 });
/** Lama loncat (detik); sama dengan server (hub/jump.rs). */
export const JUMP1_SECS = 0.6;
export const JUMP2_SECS = 0.8;
const JUMP1_H = 0.65;
const JUMP2_H = 1.35;
const CONFETTI_MATS = ['#ff7eb6', '#7ef0ff', '#ffd36e', '#81b29a', '#e07a5f', '#b8a1ff'].map(
  (c) => new THREE.MeshBasicMaterial({ color: c, side: THREE.DoubleSide }),
);
/** Durasi (detik) gerakan; harus sama dengan server (hub/motion.rs). */
export const GESTURE_DUR = { thumbs: 1.6, clap: 1.8, salute: 1.6, celebrate: 1.8, backflip: 1.1 };
const ease = (k) => k * k * (3 - 2 * k);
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
    this.pose = 'stand';
    this.seatH = 0.46;
    this.pedal = 0;
    this.gest = null;
    this.emoteState = null; // { emoji, t0 } untuk pose model 3D
    this.confetti = [];
    this.flags = {};
    this.photoUrl = null;
    this.facePatch = null;
    this.jumpState = null;
    this.punchT = -9;
    this.hitT = -9;
    this.boxing = null; // { hp, blocking, ko, wins, ... } saat di arena
    this.hpBar = null;
    this.stars = [];
    this.setAppearance(data.avatar);
    this.setLabel(data.name, data.status || 'available', data.flags || {});
    if (data.photo) this.setPhoto(data.photo);
    if (data.bodyImage) this.setBodyImage(data.bodyImage);
    this.onModelError = data.onModelError || null;
    if (data.model) this.setModel(data.model);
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
      // Sarung tinju (tampil hanya di arena boxing).
      const glove = new THREE.Mesh(geo.glove, GLOVE_MAT);
      glove.position.y = -0.38;
      glove.castShadow = true;
      glove.visible = !!this.boxing;
      pivot.add(glove);
      pivot.userData.glove = glove;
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
    this.faceParts = [];
    for (const s of [-1, 1]) {
      const e = new THREE.Mesh(geo.eye, std('#1d1411'));
      e.position.set(s * 0.12, 0.02, -0.33);
      e.scale.set(1, 1.3, 0.6);
      head.add(e);
      const blush = new THREE.Mesh(geo.eye, new THREE.MeshBasicMaterial({ color: '#ff8fa3', transparent: true, opacity: 0.5 }));
      blush.position.set(s * 0.2, -0.08, -0.3);
      blush.scale.set(1.3, 0.7, 0.4);
      head.add(blush);
      this.faceParts.push(e, blush);
    }
    const mouth = new THREE.Mesh(new THREE.TorusGeometry(0.04, 0.012, 6, 12, Math.PI), std('#7a2e2e'));
    mouth.position.set(0, -0.1, -0.345);
    mouth.rotation.z = Math.PI;
    head.add(mouth);
    this.faceParts.push(mouth);
    // Jempol (tampil saat gerakan "jempol"), menempel di tangan kanan.
    this.thumb = new THREE.Mesh(geo.thumb, skin);
    this.thumb.visible = false;
    this.arms[1].add(this.thumb);
    this.buildHair(head, a.hair_style, hair);
    if (a.glasses) this.buildGlasses(head);
    if (a.hat) this.buildHat(head, a);
    if (a.headphones) this.buildHeadphones(head);
    B.add(head);
    this.facePatch = null;
    if (this.photoUrl) this.applyPhoto();
  }

  // ---------- wajah dari foto ----------

  setPhoto(url) {
    if ((url || null) === this.photoUrl && (this.facePatch || !url)) return;
    this.photoUrl = url || null;
    this.applyPhoto();
  }

  applyPhoto() {
    if (this.facePatch) {
      this.head.remove(this.facePatch);
      this.facePatch.material.map.dispose();
      this.facePatch.material.dispose();
      this.facePatch.geometry.dispose();
      this.facePatch = null;
    }
    for (const m of this.faceParts) m.visible = !this.photoUrl;
    if (!this.photoUrl) return;
    const token = (this.photoToken = (this.photoToken || 0) + 1);
    const head = this.head;
    const img = new Image();
    img.onload = () => {
      if (token !== this.photoToken || head !== this.head) return;
      const c = document.createElement('canvas');
      c.width = c.height = 256;
      const g = c.getContext('2d');
      // Potong bundar dengan tepi lembut supaya menyatu dengan kulit kepala.
      g.save();
      g.beginPath();
      g.arc(128, 128, 124, 0, Math.PI * 2);
      g.clip();
      g.drawImage(img, 0, 0, 256, 256);
      g.restore();
      g.globalCompositeOperation = 'destination-in';
      const rg = g.createRadialGradient(128, 128, 96, 128, 128, 126);
      rg.addColorStop(0, 'rgba(0,0,0,1)');
      rg.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = rg;
      g.fillRect(0, 0, 256, 256);
      const tex = new THREE.CanvasTexture(c);
      tex.colorSpace = THREE.SRGBColorSpace;
      const mat = new THREE.MeshStandardMaterial({ map: tex, transparent: true, roughness: 0.8, alphaTest: 0.02 });
      // Potongan bola di depan kepala (menghadap -z), sedikit di bawah ekuator.
      const span = 1.56;
      const patch = new THREE.Mesh(
        new THREE.SphereGeometry(0.363, 32, 24, Math.PI * 1.5 - span / 2, span, Math.PI / 2 + 0.08 - span / 2, span),
        mat,
      );
      head.add(patch);
      this.facePatch = patch;
    };
    img.onerror = () => { if (token === this.photoToken) for (const m of this.faceParts) m.visible = true; };
    img.src = this.photoUrl;
  }

  /** Avatar badan dari gambar unggahan: sprite billboard menggantikan badan
   *  chibi. PNG transparan tampil apa adanya. url null = kembali bawaan. */
  setBodyImage(url) {
    if ((url || null) === (this.bodyImageUrl || null) && (this.bodySprite || !url)) return;
    this.bodyImageUrl = url || null;
    if (this.bodySprite) {
      this.root.remove(this.bodySprite);
      this.bodySprite.material.map.dispose();
      this.bodySprite.material.dispose();
      this.bodySprite = null;
    }
    this.refreshBodyVisibility();
    if (!url) return;
    const token = (this.bodyToken = (this.bodyToken || 0) + 1);
    const img = new Image();
    img.onload = () => {
      if (token !== this.bodyToken) return;
      const tex = new THREE.Texture(img);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.needsUpdate = true;
      const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, alphaTest: 0.02, depthWrite: false });
      const sp = new THREE.Sprite(mat);
      const hgt = 1.78;
      const aspect = img.naturalWidth / Math.max(1, img.naturalHeight);
      sp.scale.set(hgt * Math.min(aspect, 1.6), hgt, 1);
      sp.position.y = hgt / 2;
      sp.renderOrder = 3;
      this.bodySprite = sp;
      this.root.add(sp);
      this.refreshBodyVisibility();
    };
    img.onerror = () => { if (token === this.bodyToken) this.refreshBodyVisibility(); };
    img.src = url;
  }

  /** Prioritas tampilan badan: model 3D > gambar badan > chibi bawaan. */
  refreshBodyVisibility() {
    const modelOn = !!(this.modelCtl && this.modelUrl);
    if (this.modelHolder) this.modelHolder.visible = modelOn;
    if (this.bodySprite) this.bodySprite.visible = !modelOn;
    this.body.visible = !modelOn && !this.bodySprite;
  }

  /** Avatar 3D GLB/VRM menggantikan badan. url null = kembali ke
   *  gambar badan/bawaan. Gagal muat: kembali chibi + onModelError. */
  setModel(url) {
    if ((url || null) === (this.modelUrl || null) && (this.modelCtl || !url)) return;
    this.modelUrl = url || null;
    const token = (this.modelToken = (this.modelToken || 0) + 1);
    if (this.modelCtl) { this.modelCtl.dispose(); this.modelCtl = null; }
    if (this.modelHolder) { this.root.remove(this.modelHolder); this.modelHolder = null; }
    this.refreshBodyVisibility();
    if (!url) return;
    loadModelAvatar(url).then((ctl) => {
      if (token !== this.modelToken) { ctl.dispose(); return; }
      this.modelCtl = ctl;
      this.modelHolder = new THREE.Group();
      this.modelHolder.add(ctl.group);
      this.root.add(this.modelHolder);
      this.refreshBodyVisibility();
    }).catch((e) => {
      if (token !== this.modelToken) return;
      this.modelUrl = null;
      this.refreshBodyVisibility();
      if (this.onModelError) this.onModelError(e.message || 'Model 3D gagal dimuat. Avatar kembali ke bawaan.');
    });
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

  /** flags: { mic, cam, screen, rec, vehicle } → ikon di papan nama. */
  setLabel(name, status, flags = this.flags) {
    this.name = name;
    this.status = status;
    this.flags = { ...flags };
    if (this.label) {
      this.root.remove(this.label);
      this.label.material.map.dispose();
      this.label.material.dispose();
    }
    const dot = { available: '●', busy: '●', dnd: '⛔' }[status] || '●';
    const f = this.flags;
    const icons = [f.mic ? '🎙️' : '🔇', f.cam ? '📷' : '', f.screen ? '🖥️' : '', f.rec ? '🔴REC' : ''].filter(Boolean).join(' ');
    const t = textTexture(`${dot} ${name}  ${icons}`, { font: '700 44px Segoe UI, system-ui, sans-serif', bg: 'rgba(29,20,17,.82)', color: '#f7ecd9', pad: 18, radius: 30 });
    // warnai titik status dengan menggambar ulang
    const img = t.image;
    const g = img.getContext('2d');
    g.font = '700 44px Segoe UI, system-ui, sans-serif';
    const fullW = g.measureText(`${dot} ${name}  ${icons}`).width;
    const x0 = img.width / 2 - fullW / 2;
    g.fillStyle = STATUS_COLOR[status] || '#7bd389';
    g.textBaseline = 'middle';
    g.textAlign = 'left';
    g.fillText(dot, x0, img.height / 2 + 2);
    t.needsUpdate = true;
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, depthTest: false, transparent: true }));
    const hgt = 0.3;
    sp.scale.set(hgt * t.userData.aspect, hgt, 1);
    sp.position.y = 2.05 + (this.labelLift || 0);
    sp.renderOrder = 10;
    this.label = sp;
    this.root.add(sp);
  }

  setFlags(flags) {
    const nf = { ...this.flags, ...flags };
    if (JSON.stringify(nf) === JSON.stringify(this.flags)) return;
    this.setLabel(this.name, this.status, nf);
  }

  /** pose: 'stand' | 'sit' | 'bike' | 'car'. */
  setPose(pose, { seatH = 0.46 } = {}) {
    this.pose = pose;
    this.seatH = seatH;
    if (pose !== 'stand') this.dancing = false;
  }

  wave(now) {
    this.waveUntil = now + 2.2;
  }

  /** Indikator lagi ngomong: ring menyala di atas kepala. */
  setSpeaking(on) {
    if (!!on === !!this.speaking) return;
    this.speaking = !!on;
    if (on && !this.speakRing) {
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(0.3, 0.4, 40),
        new THREE.MeshBasicMaterial({ color: '#7bd389', transparent: true, opacity: 0.95, side: THREE.DoubleSide, depthWrite: false }),
      );
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = 0.025;
      ring.renderOrder = 4;
      this.speakRing = ring;
      this.root.add(ring);
      const halo = new THREE.Mesh(
        new THREE.TorusGeometry(0.34, 0.035, 10, 40),
        new THREE.MeshBasicMaterial({ color: '#7bd389', transparent: true, opacity: 0.9, depthWrite: false }),
      );
      halo.rotation.x = Math.PI / 2;
      halo.position.y = 1.78;
      halo.renderOrder = 11;
      this.speakHalo = halo;
      this.root.add(halo);
    }
    if (this.speakRing) this.speakRing.visible = !!on;
    if (this.speakHalo) this.speakHalo.visible = !!on;
  }

  /** Penanda colek: cincin + tanda seru melompat di atas kepala sebentar. */
  pokeMark(now) {
    this.pokeUntil = now + 2.6;
    if (!this.pokeRing) {
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(0.42, 0.55, 40),
        new THREE.MeshBasicMaterial({ color: '#ffd36e', transparent: true, opacity: 0.95, side: THREE.DoubleSide, depthWrite: false }),
      );
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = 0.03;
      ring.renderOrder = 5;
      this.pokeRing = ring;
      this.root.add(ring);
    }
    this.pokeRing.visible = true;
  }

  gesture(kind, now) {
    const dur = GESTURE_DUR[kind];
    if (!dur) return;
    this.gest = { kind, t0: now, dur };
    this.dancing = false;
    if (kind === 'celebrate') this.spawnConfetti();
  }

  get busy() {
    return !!this.gest;
  }

  // ---------- loncat ----------

  /** n = 1: loncat; n = 2: double jump dari ketinggian saat ini. */
  jump(n, now) {
    if (n === 2) {
      const y0 = this.jumpHeightAt(now);
      this.jumpState = { n: 2, t0: now, dur: JUMP2_SECS, y0, peak: JUMP2_H };
    } else {
      this.jumpState = { n: 1, t0: now, dur: JUMP1_SECS, y0: 0, peak: JUMP1_H };
    }
    this.dancing = false;
  }

  /** Server menolak loncat / mendarat: paksa state loncat kembali ke darat. */
  syncJump(state) {
    if (state === 'ground') this.jumpState = null;
  }

  /** Tahan/lepas tangkisan (pose lengan menutup wajah). */
  block(on) {
    if (this.boxing) this.boxing.blocking = !!on;
  }

  jumpHeightAt(now) {
    const j = this.jumpState;
    if (!j) return 0;
    const k = (now - j.t0) / j.dur;
    if (k >= 1 || k < 0) return 0;
    return j.y0 * (1 - k) + j.peak * Math.sin(Math.PI * k);
  }

  get airborne() {
    return !!this.jumpState;
  }

  // ---------- boxing ----------

  /** state: { hp, blocking, ko, wins } saat di arena, atau null di luar arena. */
  setBoxing(state) {
    const was = this.boxing;
    this.boxing = state ? { ...state } : null;
    for (const a of this.arms) if (a.userData.glove) a.userData.glove.visible = !!state;
    const key = state ? `${state.hp}|${state.wins}|${state.ko}` : '';
    if (key === this.hpKey) return;
    this.hpKey = key;
    if (this.hpBar) {
      this.root.remove(this.hpBar);
      this.hpBar.material.map.dispose();
      this.hpBar.material.dispose();
      this.hpBar = null;
    }
    if (!state) return;
    if (was && state.hp < was.hp) this.hitT = performance.now() / 1000;
    this.hpBar = hpSprite(state);
    this.root.add(this.hpBar);
  }

  punch(now) {
    this.punchT = now;
    this.punchArm = this.punchArm === 1 ? 0 : 1; // kiri-kanan bergantian
  }

  /** Kena pukul: kepala tersentak + bintang. */
  hit(now, blocked) {
    this.hitT = now;
    if (!blocked) this.spawnStars(3);
  }

  spawnStars(n) {
    for (let i = 0; i < n; i++) {
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: emojiTexture('⭐'), transparent: true, depthTest: false }));
      sp.scale.set(0.26, 0.26, 1);
      sp.renderOrder = 11;
      this.root.add(sp);
      this.stars.push({ sp, a: (i / n) * Math.PI * 2, life: 0, dur: 1.1 });
    }
  }

  spawnConfetti() {
    for (let i = 0; i < 46; i++) {
      const m = new THREE.Mesh(geo.confetti, CONFETTI_MATS[i % CONFETTI_MATS.length]);
      const a = Math.random() * Math.PI * 2;
      const sp = 0.6 + Math.random() * 1.4;
      m.position.set(0, 2.0 + Math.random() * 0.3, 0);
      m.rotation.set(Math.random() * 6, Math.random() * 6, Math.random() * 6);
      this.root.add(m);
      this.confetti.push({ m, vx: Math.cos(a) * sp, vz: Math.sin(a) * sp, vy: 2.2 + Math.random() * 1.8, spin: (Math.random() - 0.5) * 14, life: 0, dur: 1.7 + Math.random() * 0.6 });
    }
  }

  emote(emoji) {
    this.emoteState = { emoji, t0: performance.now() / 1000 };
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
    const moving = s > 0.15 && this.pose === 'stand';
    const B = this.body;
    const [L, R] = this.arms;
    if (moving && this.dancing) this.dancing = false;

    // reset pose dasar
    B.position.set(0, 0, 0);
    B.rotation.set(0, 0, 0);
    this.head.rotation.set(0, 0, 0);
    this.thumb.visible = false;
    let lift = 0;
    if (this.bodySprite) {
      const waving = now < this.waveUntil;
      this.bodySprite.material.rotation = waving ? Math.sin(now * 14) * 0.14 : 0;
      this.bodySprite.position.y = 0.89 + (waving ? Math.abs(Math.sin(now * 7)) * 0.12 : Math.sin(now * 2) * 0.015);
    }
    if (this.speaking && this.speakRing) {
      const pulse = 1 + Math.sin(now * 8) * 0.1;
      this.speakRing.scale.set(pulse, pulse, 1);
      if (this.speakHalo) this.speakHalo.scale.set(pulse, pulse, 1);
    }
    if (this.pokeRing) {
      const left = (this.pokeUntil || 0) - now;
      this.pokeRing.visible = left > 0;
      if (left > 0) {
        const pulse = 1 + Math.sin(now * 10) * 0.18;
        this.pokeRing.scale.set(pulse, pulse, 1);
        this.pokeRing.material.opacity = Math.min(0.95, left);
      }
    }

    if (this.pose === 'sit') {
      // Pinggul di atas dudukan, paha ke depan, tangan di pangkuan.
      B.position.y = this.seatH - 0.4;
      lift = B.position.y;
      for (const l of this.legs) l.rotation.x = 1.35;
      L.rotation.set(0.55, 0, -0.05);
      R.rotation.set(0.55, 0, 0.05);
      B.position.y += Math.sin(now * 2) * 0.008;
    } else if (this.pose === 'bike') {
      B.position.y = 0.38;
      B.position.z = 0.04;
      lift = 0.38;
      B.rotation.x = -0.2;
      const ph = this.pedal;
      this.legs[0].rotation.x = 0.95 + Math.sin(ph) * 0.45;
      this.legs[1].rotation.x = 0.95 - Math.sin(ph) * 0.45;
      L.rotation.set(1.2, 0, 0.08);
      R.rotation.set(1.2, 0, -0.08);
    } else if (this.pose === 'car') {
      B.position.y = 0.08;
      B.position.z = 0.15;
      lift = 0.08;
      for (const l of this.legs) l.rotation.x = Math.PI / 2;
      const steer = Math.sin(now * 1.7) * 0.06;
      L.rotation.set(1.25, 0, 0.32 + steer);
      R.rotation.set(1.25, 0, -0.32 + steer);
    } else if (moving) {
      this.walkPhase += dt * (4 + s * 2.2);
      const amp = Math.min(0.9, 0.35 + s * 0.12);
      const sw = Math.sin(this.walkPhase) * amp;
      this.legs[0].rotation.x = sw;
      this.legs[1].rotation.x = -sw;
      L.rotation.x = -sw * 0.8;
      R.rotation.x = sw * 0.8;
      L.rotation.z = -0.12;
      R.rotation.z = 0.12;
      B.position.y = Math.abs(Math.sin(this.walkPhase)) * 0.05;
      B.rotation.x = -Math.min(0.15, s * 0.025);
    } else if (this.dancing) {
      const t = now * 6;
      B.rotation.z = Math.sin(t) * 0.18;
      B.rotation.y = Math.sin(t * 0.5) * 0.4;
      B.position.y = Math.abs(Math.sin(t)) * 0.09;
      this.head.rotation.z = Math.sin(t + 1) * 0.15;
      L.rotation.set(0, 0, -2.4 + Math.sin(t) * 0.5);
      R.rotation.set(0, 0, 2.4 + Math.sin(t + Math.PI) * 0.5);
      this.legs[0].rotation.x = Math.max(0, Math.sin(t)) * 0.4;
      this.legs[1].rotation.x = Math.max(0, -Math.sin(t)) * 0.4;
      this.noteTimer -= dt;
      if (this.noteTimer <= 0) { this.spawnNote(); this.noteTimer = 0.45; }
    } else {
      // diam: napas pelan
      const br = Math.sin(now * 2) * 0.012;
      B.position.y = br;
      for (const l of this.legs) l.rotation.x *= 0.8;
      L.rotation.set(L.rotation.x * 0.8, 0, -0.12);
      R.rotation.set(R.rotation.x * 0.8, 0, 0.12);
    }

    // wave menimpa lengan kanan
    if (now < this.waveUntil && this.pose !== 'bike' && this.pose !== 'car') {
      const t = now * 12;
      R.rotation.set(0, 0, 2.7 + Math.sin(t) * 0.35);
      this.head.rotation.z = Math.sin(t * 0.5) * 0.06;
    }

    if (this.modelCtl && this.modelHolder) {
      const gest = this.gest && now - this.gest.t0 < this.gest.dur
        ? { kind: this.gest.kind, t: now - this.gest.t0, dur: this.gest.dur }
        : null;
      const jump = this.jumpState && now - this.jumpState.t0 < this.jumpState.dur
        ? {
          n: this.jumpState.n, t: now - this.jumpState.t0,
          dur: this.jumpState.dur, y: this.jumpHeightAt(now),
        }
        : null;
      const emote = this.emoteState && now - this.emoteState.t0 < 2.2
        ? { emoji: this.emoteState.emoji, t: now - this.emoteState.t0, dur: 2.2 }
        : null;
      this.modelCtl.update(dt, moving ? s : 0, {
        now,
        pose: this.pose,
        seatH: this.seatH,
        pedal: this.pedal,
        dancing: this.dancing,
        wave: now < this.waveUntil && this.pose !== 'bike' && this.pose !== 'car'
          ? { t: 2.2 - (this.waveUntil - now), dur: 2.2 }
          : null,
        gesture: gest,
        jump,
        emote,
        boxing: this.boxing
          ? {
            blocking: !!this.boxing.blocking,
            ko: !!this.boxing.ko,
            punchT: now - this.punchT,
            punchArm: this.punchArm ?? 1,
            hitT: now - this.hitT,
          }
          : null,
      });
    }
    if (this.gest) this.applyGesture(now, lift);
    if (this.boxing) this.applyBoxing(now);

    // Loncat: badan naik, kaki ditekuk.
    if (this.jumpState) {
      const y = this.jumpHeightAt(now);
      if (now - this.jumpState.t0 >= this.jumpState.dur) this.jumpState = null;
      else {
        B.position.y += y;
        lift += y;
        const tuck = Math.min(1, y / 0.5);
        for (const l of this.legs) l.rotation.x = 0.9 * tuck;
        if (this.jumpState.n === 2 && !this.boxing) {
          L.rotation.set(0, 0, -2.3 * tuck);
          R.rotation.set(0, 0, 2.3 * tuck);
        }
      }
    }

    // KO: terbaring telentang, bintang berputar di atas kepala.
    if (this.boxing && this.boxing.ko) {
      B.rotation.set(1.42, 0, 0);
      B.position.set(0, 0.16, 0);
      lift = -0.9;
      for (const l of this.legs) l.rotation.x = 0.1;
      L.rotation.set(0.2, 0, -1.2);
      R.rotation.set(0.2, 0, 1.2);
      if (this.stars.length < 3) this.spawnStars(3 - this.stars.length);
    }
    this.updateStars(dt, now);

    if (this.label) this.label.position.y = 2.05 + Math.max(0, lift);
    if (this.hpBar) this.hpBar.position.y = 2.36 + Math.max(0, lift);
    this.labelLift = Math.max(0, lift);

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
    // confetti
    for (let i = this.confetti.length - 1; i >= 0; i--) {
      const c = this.confetti[i];
      c.life += dt;
      c.vy -= 4.5 * dt;
      c.vx *= 1 - dt * 0.8;
      c.vz *= 1 - dt * 0.8;
      c.m.position.x += c.vx * dt;
      c.m.position.y = Math.max(0.02, c.m.position.y + c.vy * dt);
      c.m.position.z += c.vz * dt;
      c.m.rotation.x += c.spin * dt;
      c.m.rotation.y += c.spin * 0.7 * dt;
      const k = c.life / c.dur;
      c.m.scale.setScalar(k > 0.75 ? Math.max(0.01, (1 - k) * 4) : 1);
      if (c.life >= c.dur) {
        this.root.remove(c.m);
        this.confetti.splice(i, 1);
      }
    }
  }

  /** Pose boxing: kuda-kuda, pukulan, tangkisan, tersentak saat kena. */
  applyBoxing(now) {
    const st = this.boxing;
    if (st.ko) return;
    const [L, R] = this.arms;
    const B = this.body;
    if (st.blocking) {
      // Kedua sarung menutup wajah.
      L.rotation.set(2.05, 0, 0.42);
      R.rotation.set(2.05, 0, -0.42);
      B.rotation.x += 0.08;
    } else if (!this.gest) {
      // Kuda-kuda: kedua tangan di depan dada.
      L.rotation.set(1.25, 0, 0.32);
      R.rotation.set(1.25, 0, -0.32);
      const pk = (now - this.punchT) / 0.28;
      if (pk >= 0 && pk < 1) {
        const ext = Math.sin(Math.PI * pk);
        const arm = this.punchArm === 0 ? L : R;
        arm.rotation.set(1.25 + 0.38 * ext, 0, (this.punchArm === 0 ? 0.32 : -0.32) * (1 - ext));
        B.rotation.y += (this.punchArm === 0 ? 0.25 : -0.25) * ext;
      }
    }
    const hk = (now - this.hitT) / 0.35;
    if (hk >= 0 && hk < 1) {
      const j = Math.sin(Math.PI * hk);
      this.head.rotation.x -= 0.35 * j;
      B.rotation.x -= 0.15 * j;
    }
  }

  updateStars(dt, now) {
    for (let i = this.stars.length - 1; i >= 0; i--) {
      const s = this.stars[i];
      s.life += dt;
      const a = s.a + now * 5;
      const y = (this.boxing && this.boxing.ko ? 0.75 : 2.0);
      s.sp.position.set(Math.cos(a) * 0.38, y + Math.sin(now * 7 + s.a) * 0.05, Math.sin(a) * 0.38);
      const keep = this.boxing && this.boxing.ko;
      if (!keep && s.life >= s.dur) {
        this.root.remove(s.sp);
        s.sp.material.map.dispose();
        s.sp.material.dispose();
        this.stars.splice(i, 1);
      }
    }
  }

  /** Timpa pose dasar dengan gerakan yang sedang berjalan. */
  applyGesture(now, lift) {
    const g = this.gest;
    const t = now - g.t0;
    const k = t / g.dur;
    if (k >= 1) { this.gest = null; return; }
    const B = this.body;
    const [L, R] = this.arms;
    const env = Math.min(1, k / 0.15, (1 - k) / 0.15); // masuk/keluar halus
    const mix = (obj, x, y, z) => {
      obj.rotation.x += (x - obj.rotation.x) * env;
      obj.rotation.y += (y - obj.rotation.y) * env;
      obj.rotation.z += (z - obj.rotation.z) * env;
    };
    switch (g.kind) {
      case 'thumbs': {
        mix(R, 1.85 + Math.sin(t * 9) * 0.06 * env, 0, 0.18);
        this.thumb.visible = env > 0.5;
        this.thumb.position.set(0, -0.36 - 0.03, -0.07);
        this.thumb.rotation.set(-1.85, 0, 0);
        this.head.rotation.x = Math.sin(t * 6) * 0.08 * env;
        break;
      }
      case 'clap': {
        const c = 0.55 + 0.28 * (0.5 + 0.5 * Math.sin(t * 17));
        mix(L, 1.3, 0, c);
        mix(R, 1.3, 0, -c);
        break;
      }
      case 'salute': {
        const snap = k < 0.25 ? 0 : Math.sin(Math.min(1, (k - 0.25) / 0.1) * Math.PI) * 0.08;
        mix(R, 2.75, 0, 0.32 + snap);
        this.head.rotation.x = -0.06 * env;
        B.rotation.x += -0.03 * env;
        break;
      }
      case 'celebrate': {
        const hop = Math.abs(Math.sin(k * Math.PI * 2)) * 0.36;
        if (this.pose === 'stand') {
          B.position.y = Math.max(B.position.y, hop);
          for (const l of this.legs) l.rotation.x = hop * 1.1;
        }
        mix(L, 0, 0, -2.65 + Math.sin(t * 14) * 0.18);
        mix(R, 0, 0, 2.65 - Math.sin(t * 14) * 0.18);
        this.head.rotation.x = -0.15 * env;
        break;
      }
      case 'backflip': {
        if (k < 0.14) {
          B.position.y = -0.08 * ease(k / 0.14);
          L.rotation.set(-0.6, 0, -0.2);
          R.rotation.set(-0.6, 0, 0.2);
        } else if (k < 0.86) {
          const u = (k - 0.14) / 0.72;
          const th = Math.PI * 2 * ease(u);
          const jump = 0.95 * Math.sin(Math.PI * u);
          const c = 0.8; // putar di sekitar tengah badan, bukan di kaki
          B.rotation.x = th;
          B.position.y = jump + c - c * Math.cos(th);
          B.position.z = -c * Math.sin(th);
          const tuck = Math.sin(Math.PI * u);
          for (const l of this.legs) l.rotation.x = 1.3 * tuck;
          L.rotation.set(1.1 * tuck, 0, -0.2);
          R.rotation.set(1.1 * tuck, 0, 0.2);
        } else {
          B.position.y = -0.06 * Math.sin(Math.PI * ((k - 0.86) / 0.14));
        }
        break;
      }
      default:
        break;
    }
    void lift;
  }

  dispose() {
    for (const s of this.stars) this.root.remove(s.sp);
    this.stars = [];
    for (const c of this.confetti) this.root.remove(c.m);
    this.confetti = [];
    this.photoToken = (this.photoToken || 0) + 1;
    this.modelToken = (this.modelToken || 0) + 1;
    if (this.modelCtl) { this.modelCtl.dispose(); this.modelCtl = null; }
    if (this.modelHolder) { this.root.remove(this.modelHolder); this.modelHolder = null; }
    this.root.traverse((o) => {
      if (o.material) {
        if (o.material.map) o.material.map.dispose();
        if (o.material !== shadowMat && o.material !== GLOVE_MAT && !CONFETTI_MATS.includes(o.material)) o.material.dispose();
      }
    });
  }
}

/** Bar HP + skor kecil di atas papan nama petinju. */
function hpSprite({ hp, wins, ko }) {
  const W = 256, H = 64;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d');
  g.fillStyle = 'rgba(29,20,17,.85)';
  g.fillRect(0, 8, W, 40);
  const frac = Math.max(0, Math.min(1, hp / 100));
  g.fillStyle = ko ? '#6b6b6b' : frac > 0.5 ? '#7bd389' : frac > 0.25 ? '#f4b740' : '#ef6461';
  g.fillRect(6, 14, (W - 70) * frac, 28);
  g.strokeStyle = '#f3dca8';
  g.lineWidth = 2;
  g.strokeRect(6, 14, W - 70, 28);
  g.fillStyle = '#f7ecd9';
  g.font = '700 26px Segoe UI, system-ui, sans-serif';
  g.textBaseline = 'middle';
  g.fillText(ko ? 'KO' : `🥊${wins || 0}`, W - 60, 29);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, depthTest: false, transparent: true }));
  sp.scale.set(0.9, 0.225, 1);
  sp.position.y = 2.36;
  sp.renderOrder = 10;
  return sp;
}
