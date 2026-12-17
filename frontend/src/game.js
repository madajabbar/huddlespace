// Inti aplikasi setelah masuk: scene 3D, gerak lokal, avatar orang lain,
// jaringan, dan sinkron UI (space, chat, orang, claim meja, minimap).
import * as THREE from 'three';
import { h, KIND_LABEL } from './util.js';
import { api } from './api.js';
import { Net } from './net.js';
import { Controls } from './controls.js';
import { moveWithCollision, NavGrid, inRect } from './collision.js';
import { Office } from './scene/office.js';
import { Avatar } from './scene/avatar.js';
import { Hud } from './ui/hud.js';
import { Panel } from './ui/panel.js';
import { Minimap } from './ui/minimap.js';
import { Toolbar } from './ui/toolbar.js';
import { openAvatarEditor } from './ui/avatarEditor.js';
import { openAdmin } from './ui/admin.js';

const INTERP_DELAY = 0.12; // detik: posisi orang lain dirender sedikit di belakang untuk interpolasi halus
const KNOCK_UI_RANGE = 1.4;

export class Game {
  constructor(root, me) {
    this.me = me;
    this.players = new Map();
    this.claims = [];
    this.peers = new Set();
    this.space = { kind: 'open', id: null, name: 'Area terbuka', lockable: false };
    this.pos = { x: 0, z: 0 };
    this.ry = 0;
    this.path = null;
    this.status = 'available';
    this.dancing = false;
    this.lastSent = { x: NaN, z: NaN, ry: 0, moving: false, t: 0 };
    this.clock = new THREE.Clock();
    this.peopleDirty = true;

    this.buildDom(root);
    this.buildScene();
    this.net = new Net((m) => this.onMessage(m), (s) => this.onNetState(s));
    this.net.connect();
    requestAnimationFrame((t) => this.loop(t));
  }

  // ---------- DOM ----------

  buildDom(root) {
    root.innerHTML = '';
    this.app = h('div', { class: 'app' });
    this.stage = h('main', { class: 'stage' });
    this.canvas = h('canvas', { class: 'scene', tabindex: '0', 'aria-label': 'Kantor 3D — gunakan WASD atau panah untuk berjalan' });
    this.stage.append(this.canvas);
    this.app.append(this.stage);
    root.append(this.app);

    this.hud = new Hud(this.stage, { onAction: (a) => this.doAction(a) });
    this.panel = new Panel(this.app, {
      onSend: (text) => this.net.send({ t: 'chat', text }),
      onToggle: () => setTimeout(() => this.resize(), 260),
      focusScene: () => this.focusScene(),
    });
    this.minimap = new Minimap(this.stage, { onClick: (x, z) => this.walkTo(x, z) });

    // Joystick + indikator tombol gerak.
    this.joyEl = h('div', { class: 'joystick', title: 'Joystick: tarik untuk berjalan (tarik penuh = lari)' }, h('div', { class: 'knob' }));
    const k = (label, dir, extra = '') => h('div', { class: `k ${extra}`, 'data-dir': dir || null }, label);
    this.keysEl = h('div', { class: 'keys glass', title: 'Tombol gerak: WASD atau panah · Shift = lari' },
      k('', null, 'empty'), k('W ↑', 'up'), k('', null, 'empty'),
      k('A ←', 'left'), k('S ↓', 'down'), k('D →', 'right'),
      h('div', { class: 'k shift', 'data-shift': '' }, 'SHIFT · lari'));
    this.stage.append(h('div', { class: 'hud hud-bl' }, this.joyEl, h('div', {}, this.keysEl, h('div', { class: 'hint' }, 'Drag = putar · Scroll = zoom · Klik lantai = jalan'))));

    this.controls = new Controls({
      canvas: this.canvas,
      joystick: this.joyEl,
      keysEl: this.keysEl,
      onClick: (cx, cy) => this.onCanvasClick(cx, cy),
      onShortcut: (code) => this.onShortcut(code),
      onManualMove: () => this.cancelPath(),
    });
  }

  focusScene() {
    const a = document.activeElement;
    if (a && a !== this.canvas && a.tagName !== 'INPUT') a.blur();
    if (!this.panel || document.activeElement !== this.panel.input) this.canvas.focus({ preventScroll: true });
  }

  initToolbar(world) {
    if (this.toolbar) return;
    this.toolbar = new Toolbar(this.stage, {
      emotes: world.emotes,
      isAdmin: this.me.is_admin,
      focusScene: () => this.focusScene(),
      on: {
        soon: () => this.hud.toast('Mic, kamera, share screen, dan record hadir di Tahap 2.'),
        wave: () => this.net.send({ t: 'wave' }),
        emote: (e) => this.net.send({ t: 'emote', emoji: e }),
        dance: () => this.toggleDance(),
        status: (s) => this.net.send({ t: 'status', status: s }),
        avatar: () => this.openAvatar(),
        admin: () => openAdmin({
          world: this.world,
          claims: this.claims,
          onRelease: (desk) => this.net.send({ t: 'admin_release', desk }),
          toast: (m) => this.hud.toast(m),
        }),
        logout: () => this.logout(),
      },
    });
  }

  // ---------- Scene ----------

  buildScene() {
    const r = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true });
    r.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 1.05;
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer = r;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#1b1426');
    this.scene.fog = new THREE.Fog('#1b1426', 45, 90);
    this.camera = new THREE.PerspectiveCamera(42, 1, 0.1, 200);
    this.scene.add(new THREE.HemisphereLight('#ffe6c7', '#3a2a40', 1.15));
    this.scene.add(new THREE.AmbientLight('#ffcf9e', 0.25));
    const sun = new THREE.DirectionalLight('#ffd6a0', 1.5);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.bias = -0.0005;
    sun.shadow.normalBias = 0.02;
    this.sun = sun;
    this.scene.add(sun, sun.target);
    this.office = new Office(this.scene);
    // Penanda tujuan klik-untuk-jalan.
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.28, 0.4, 32), new THREE.MeshBasicMaterial({ color: '#7ef0ff', transparent: true, opacity: 0.9, depthWrite: false }));
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.03;
    ring.visible = false;
    this.marker = ring;
    this.scene.add(ring);
    this.camTarget = new THREE.Vector3();
    new ResizeObserver(() => this.resize()).observe(this.stage);
    this.resize();
  }

  resize() {
    const w = this.stage.clientWidth, hgt = this.stage.clientHeight;
    if (!w || !hgt) return;
    this.renderer.setSize(w, hgt, false);
    this.camera.aspect = w / hgt;
    this.camera.updateProjectionMatrix();
  }

  setWorld(world) {
    const first = !this.world;
    this.world = world;
    this.office.build(world);
    this.office.updateClaims(this.claims, this.me.id);
    this.minimap.setWorld(world);
    this.baseSolids = [...world.walls.map((w) => ({ x: w.x, z: w.z, w: w.w, d: w.d })), ...world.furniture.filter((f) => f.collide).map((f) => ({ x: f.x, z: f.z, w: f.w, d: f.d }))];
    const { w: W, d: D } = world.bounds;
    const s = this.sun.shadow.camera;
    s.left = -W * 0.62; s.right = W * 0.62; s.top = D * 0.75; s.bottom = -D * 0.75; s.near = 1; s.far = 120;
    s.updateProjectionMatrix();
    this.sun.position.set(W / 2 - 14, 40, D / 2 + 18);
    this.sun.target.position.set(W / 2, 0, D / 2);
    this.initToolbar(world);
    if (first) this.hud.toast('Selamat datang! Jalan dengan WASD/panah, klik lantai, atau joystick.', { timeout: 5000 });
  }

  zoneAt(x, z) {
    return this.world ? this.world.zones.find((zn) => inRect(zn.rect, x, z)) : null;
  }

  claimOf(deskId) {
    return this.claims.find((c) => c.desk === deskId);
  }

  /** Penghalang aktif untuk gerak lokal (sama dengan aturan server). */
  solids() {
    const extra = [];
    for (const c of this.claims) {
      if (!c.closed || c.owner === this.me.id) continue;
      const z = this.world.zones.find((zz) => zz.id === c.desk);
      if (z && !inRect(z.rect, this.pos.x, this.pos.z)) extra.push(z.rect);
    }
    return extra.length ? this.baseSolids.concat(extra) : this.baseSolids;
  }

  // ---------- Pemain ----------

  addPlayer(p) {
    const existing = this.players.get(p.id);
    if (existing) this.removePlayer(p.id);
    const av = new Avatar({ avatar: p.avatar, name: p.name, status: p.status });
    av.root.position.set(p.x, 0, p.z);
    av.root.rotation.y = p.ry;
    av.dancing = p.dancing;
    this.scene.add(av.root);
    this.players.set(p.id, {
      id: p.id, name: p.name, status: p.status, avatar: p.avatar, isAdmin: p.is_admin,
      x: p.x, z: p.z, ry: p.ry, av, buf: [{ t: this.now(), x: p.x, z: p.z, ry: p.ry }], speed: 0,
    });
    this.peopleDirty = true;
  }

  removePlayer(id) {
    const p = this.players.get(id);
    if (!p) return;
    this.scene.remove(p.av.root);
    p.av.dispose();
    this.players.delete(id);
    this.peers.delete(id);
    this.peopleDirty = true;
  }

  now() {
    return performance.now() / 1000;
  }

  // ---------- Jaringan ----------

  onNetState(s) {
    if (s === 'open') {
      this.hud.clearOverlay();
      if (this.wasDisconnected) this.hud.toast('Tersambung kembali.');
      this.wasDisconnected = false;
    } else if (s === 'closed') {
      if (!this.wasDisconnected) this.hud.toast('Koneksi terputus, mencoba menyambung lagi…', { type: 'error' });
      this.wasDisconnected = true;
    }
  }

  onMessage(m) {
    switch (m.t) {
      case 'welcome': {
        for (const id of [...this.players.keys()]) this.removePlayer(id);
        this.claims = m.claims;
        if (!this.world || JSON.stringify(this.world) !== JSON.stringify(m.world)) this.setWorld(m.world);
        for (const p of m.players) this.addPlayer(p);
        const mine = this.players.get(m.you);
        this.pos = { x: mine.x, z: mine.z };
        this.status = mine.status;
        this.camTarget.set(mine.x, 0, mine.z);
        this.office.updateClaims(this.claims, this.me.id);
        this.toolbar.setStatus(this.status);
        break;
      }
      case 'join':
        this.addPlayer(m.player);
        this.panel.addSystem(`${m.player.name} bergabung`);
        break;
      case 'leave': {
        const p = this.players.get(m.id);
        if (p) this.panel.addSystem(`${p.name} keluar`);
        this.removePlayer(m.id);
        break;
      }
      case 'move': {
        const p = this.players.get(m.id);
        if (!p) break;
        const t = this.now();
        const last = p.buf[p.buf.length - 1];
        // Setelah diam lama, sisipkan titik awal supaya gerak tidak "meluncur" dari masa lalu.
        if (last && t - last.t > 0.25) p.buf.push({ t: t - 1 / 12, x: last.x, z: last.z, ry: last.ry });
        p.buf.push({ t, x: m.x, z: m.z, ry: m.ry });
        if (p.buf.length > 30) p.buf.shift();
        p.x = m.x; p.z = m.z;
        break;
      }
      case 'space': {
        this.space = m.space;
        this.peers = new Set(m.peers);
        this.peopleDirty = true;
        this.updateSpaceUi();
        break;
      }
      case 'chat':
        this.panel.addMessage(m, this.me.id);
        break;
      case 'wave': {
        const p = this.players.get(m.id);
        if (p) p.av.wave(this.now());
        break;
      }
      case 'dance': {
        const p = this.players.get(m.id);
        if (p) p.av.dancing = m.on;
        if (m.id === this.me.id) { this.dancing = m.on; this.toolbar.setDancing(m.on); }
        break;
      }
      case 'emote': {
        const p = this.players.get(m.id);
        if (p) p.av.emote(m.emoji);
        break;
      }
      case 'status': {
        const p = this.players.get(m.id);
        if (p) { p.status = m.status; p.av.setLabel(p.name, m.status); }
        if (m.id === this.me.id) { this.status = m.status; this.toolbar.setStatus(m.status); }
        this.peopleDirty = true;
        break;
      }
      case 'avatar': {
        const p = this.players.get(m.id);
        if (p) { p.avatar = m.avatar; p.av.setAppearance(m.avatar); }
        if (m.id === this.me.id) this.me.avatar = m.avatar;
        this.peopleDirty = true;
        break;
      }
      case 'claims':
        this.claims = m.claims;
        this.office.updateClaims(this.claims, this.me.id);
        this.peopleDirty = true;
        break;
      case 'knock':
        this.playKnock();
        this.hud.toast(`🚪 ${m.name} mengetuk ${m.zone_name}`, {
          type: 'knock', timeout: 15000,
          actions: [['Buka meja', () => this.net.send({ t: 'desk_mode', closed: false })]],
        });
        break;
      case 'layout':
        this.setWorld(m.world);
        this.hud.toast('Denah kantor diperbarui oleh admin.');
        break;
      case 'notice':
        this.hud.toast(m.message);
        break;
      case 'correct':
        // Server menolak posisi (mis. menembus penghalang): kembali ke posisi sah.
        this.pos = { x: m.x, z: m.z };
        this.cancelPath();
        break;
      case 'error':
        this.hud.toast(m.message, { type: 'error' });
        break;
      case 'kicked':
        this.hud.overlay('Dibuka di tempat lain', m.reason, [
          ['Pakai di sini', () => { this.hud.clearOverlay(); this.net.connect(); }],
          ['Keluar', () => this.logout(), 'btn ghost'],
        ]);
        break;
      default:
        break;
    }
  }

  updateSpaceUi() {
    const names = [...this.peers].map((id) => this.players.get(id)?.name).filter(Boolean);
    this.hud.setSpace(this.space, names);
    this.panel.setScope(this.space, this.peers.size);
  }

  refreshPeople() {
    const deskName = new Map();
    for (const c of this.claims) {
      const z = this.world.zones.find((zz) => zz.id === c.desk);
      if (z) deskName.set(c.owner, z.name);
    }
    const list = [...this.players.values()].map((p) => {
      const z = this.zoneAt(p.x, p.z);
      return {
        id: p.id, name: p.name, status: p.status, avatar: p.avatar, isAdmin: p.isAdmin,
        where: z ? z.name : KIND_LABEL.open,
        connected: this.peers.has(p.id), isMe: p.id === this.me.id, desk: deskName.get(p.id),
      };
    }).sort((a, b) => a.name.localeCompare(b.name));
    this.panel.setPeople(list);
    this.updateSpaceUi();
  }

  // ---------- Aksi ----------

  onShortcut(code) {
    switch (code) {
      case 'KeyG': this.net.send({ t: 'wave' }); return true;
      case 'KeyZ': this.toggleDance(); return true;
      case 'KeyC': this.doAction('claim'); return true;
      case 'KeyK': this.doAction('knock'); return true;
      case 'KeyE': this.toolbar && this.toolbar.toggleEmotes(); return true;
      case 'KeyL': this.hud.toast('Kunci ruangan (L) hadir di Tahap 2.'); return true;
      case 'Enter': this.panel.focusChat(); return true;
      case 'Escape': this.toolbar && this.toolbar.closeMenus(); this.cancelPath(); return true;
      default: return false;
    }
  }

  toggleDance() {
    const on = !this.dancing;
    this.dancing = on;
    const mine = this.players.get(this.me.id);
    if (mine) mine.av.dancing = on;
    this.toolbar.setDancing(on);
    this.net.send({ t: 'dance', on });
  }

  actionContext() {
    if (!this.world) return { kind: 'none' };
    const z = this.zoneAt(this.pos.x, this.pos.z);
    if (z && z.kind === 'desk') {
      const c = this.claimOf(z.id);
      if (!c) return { kind: 'free', zoneName: z.name, desk: z.id };
      if (c.owner === this.me.id) return { kind: 'mine', zoneName: z.name, closed: c.closed, desk: z.id };
      return { kind: 'other', zoneName: z.name, ownerName: c.owner_name, closed: c.closed, desk: z.id, isAdmin: this.me.is_admin };
    }
    if (!z) {
      for (const c of this.claims) {
        if (!c.closed || c.owner === this.me.id) continue;
        const dz = this.world.zones.find((zz) => zz.id === c.desk);
        if (!dz) continue;
        const r = dz.rect;
        const dx = Math.max(r.x - this.pos.x, 0, this.pos.x - (r.x + r.w));
        const dd = Math.max(r.z - this.pos.z, 0, this.pos.z - (r.z + r.d));
        if (Math.hypot(dx, dd) < KNOCK_UI_RANGE) return { kind: 'closed-out', zoneName: dz.name, ownerName: c.owner_name, desk: dz.id };
      }
    }
    return { kind: 'none' };
  }

  doAction(a) {
    const ctx = this.actionContext();
    switch (a) {
      case 'claim':
        if (ctx.kind === 'free') this.net.send({ t: 'claim' });
        else if (ctx.kind === 'mine') this.hud.toast('Ini sudah mejamu.');
        else if (ctx.kind === 'other') this.hud.toast(`Meja ini milik ${ctx.ownerName}.`);
        else this.hud.toast('Berdirilah di dalam personal space meja yang kosong untuk meng-claim (C).');
        break;
      case 'release': this.net.send({ t: 'release' }); break;
      case 'open': this.net.send({ t: 'desk_mode', closed: false }); break;
      case 'close': this.net.send({ t: 'desk_mode', closed: true }); break;
      case 'admin-release': if (ctx.desk) this.net.send({ t: 'admin_release', desk: ctx.desk }); break;
      case 'knock':
        if (ctx.kind === 'closed-out') this.net.send({ t: 'knock', zone: ctx.desk });
        else this.hud.toast('Tidak ada meja tertutup di dekatmu untuk diketuk.');
        break;
      default: break;
    }
    this.focusScene();
  }

  playKnock() {
    try {
      const ac = this.audio || (this.audio = new AudioContext());
      for (const t of [0, 0.18]) {
        const o = ac.createOscillator();
        const g = ac.createGain();
        o.type = 'triangle';
        o.frequency.value = 180;
        g.gain.setValueAtTime(0.0001, ac.currentTime + t);
        g.gain.exponentialRampToValueAtTime(0.5, ac.currentTime + t + 0.01);
        g.gain.exponentialRampToValueAtTime(0.0001, ac.currentTime + t + 0.12);
        o.connect(g).connect(ac.destination);
        o.start(ac.currentTime + t);
        o.stop(ac.currentTime + t + 0.15);
      }
    } catch { /* audio tidak tersedia */ }
  }

  async openAvatar() {
    openAvatarEditor(this.me.avatar, {
      onSave: async (avatar) => {
        const r = await api('PUT', '/api/me/avatar', { avatar });
        this.me.avatar = r.avatar;
        this.hud.toast('Avatar tersimpan.');
      },
      onClose: () => this.focusScene(),
    });
  }

  async logout() {
    try { await api('POST', '/api/logout'); } catch { /* tetap keluar */ }
    this.net.close();
    location.reload();
  }

  // ---------- Klik-untuk-jalan ----------

  onCanvasClick(cx, cy) {
    const rect = this.canvas.getBoundingClientRect();
    const ndc = new THREE.Vector2(((cx - rect.left) / rect.width) * 2 - 1, -((cy - rect.top) / rect.height) * 2 + 1);
    const ray = new THREE.Raycaster();
    ray.setFromCamera(ndc, this.camera);
    const hit = new THREE.Vector3();
    if (!ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), hit)) return;
    this.walkTo(hit.x, hit.z);
  }

  walkTo(x, z) {
    if (!this.world) return;
    const { w, d } = this.world.bounds;
    x = Math.min(Math.max(x, 0.3), w - 0.3);
    z = Math.min(Math.max(z, 0.3), d - 0.3);
    const grid = new NavGrid(this.world.bounds, this.solids(), this.world.movement.radius);
    // Jalur memutari penghalang bila tujuan bisa dicapai; kalau tujuan ada di dalam
    // penghalang / tak terjangkau, jalan lurus dan berhenti di sisi penghalang terdekat.
    const path = grid.find(this.pos.x, this.pos.z, x, z) || [[x, z]];
    this.path = path;
    this.stuckTime = 0;
    this.marker.position.set(x, 0.03, z);
    this.marker.visible = true;
  }

  cancelPath() {
    this.path = null;
    this.marker.visible = false;
  }

  // ---------- Loop ----------

  stepLocal(dt) {
    const mv = this.world.movement;
    const inp = this.controls.input();
    let dx = 0, dz = 0, speed = 0;
    if (inp.active) {
      const [wx, wz] = this.controls.toWorld(inp.x, inp.y);
      speed = (inp.run ? mv.runSpeed : mv.walkSpeed) * Math.min(1, Math.hypot(inp.x, inp.y));
      const len = Math.hypot(wx, wz) || 1;
      dx = (wx / len) * speed * dt;
      dz = (wz / len) * speed * dt;
    } else if (this.path && this.path.length) {
      const [tx, tz] = this.path[0];
      const ddx = tx - this.pos.x, ddz = tz - this.pos.z;
      const dist = Math.hypot(ddx, ddz);
      speed = this.controls.shift ? mv.runSpeed : mv.walkSpeed;
      const step = Math.min(dist, speed * dt);
      if (dist < 0.05) {
        this.path.shift();
        if (!this.path.length) this.cancelPath();
      } else {
        dx = (ddx / dist) * step;
        dz = (ddz / dist) * step;
      }
    }
    let moved = 0;
    if (dx || dz) {
      const [nx, nz] = moveWithCollision(this.pos.x, this.pos.z, dx, dz, mv.radius, this.solids(), this.world.bounds);
      moved = Math.hypot(nx - this.pos.x, nz - this.pos.z);
      if (moved > 1e-4) this.ry = lerpAngle(this.ry, Math.atan2(-(nx - this.pos.x), -(nz - this.pos.z)), Math.min(1, dt * 14));
      this.pos.x = nx;
      this.pos.z = nz;
      // Terhalang saat klik-untuk-jalan: berhenti di sisi penghalang.
      if (this.path) {
        if (moved < Math.hypot(dx, dz) * 0.2) this.stuckTime += dt; else this.stuckTime = 0;
        if (this.stuckTime > 0.25) this.cancelPath();
      }
    }
    const curSpeed = dt > 0 ? moved / dt : 0;
    if (curSpeed > 0.15 && this.dancing) { this.dancing = false; this.toolbar.setDancing(false); }
    return curSpeed;
  }

  sendMove(t, moving) {
    const hz = this.world.movement.sendHz;
    const ls = this.lastSent;
    if (t - ls.t < 1 / hz) return;
    const changed = Math.abs(ls.x - this.pos.x) > 0.005 || Math.abs(ls.z - this.pos.z) > 0.005 || Math.abs(ls.ry - this.ry) > 0.05 || ls.moving !== moving;
    if (!changed) return;
    this.net.send({ t: 'move', x: round(this.pos.x), z: round(this.pos.z), ry: round(this.ry), moving, running: this.controls.shift });
    Object.assign(ls, { x: this.pos.x, z: this.pos.z, ry: this.ry, moving, t });
  }

  updateRemote(p, now, dt) {
    const rt = now - INTERP_DELAY;
    const b = p.buf;
    let x = b[b.length - 1].x, z = b[b.length - 1].z, ry = b[b.length - 1].ry;
    for (let i = b.length - 1; i > 0; i--) {
      if (b[i - 1].t <= rt && b[i].t >= rt) {
        const a = b[i - 1], c = b[i];
        const k = (rt - a.t) / Math.max(1e-3, c.t - a.t);
        x = a.x + (c.x - a.x) * k;
        z = a.z + (c.z - a.z) * k;
        ry = lerpAngle(a.ry, c.ry, k);
        break;
      }
    }
    const root = p.av.root;
    const moved = Math.hypot(x - root.position.x, z - root.position.z);
    root.position.x = x;
    root.position.z = z;
    root.rotation.y = lerpAngle(root.rotation.y, ry, Math.min(1, dt * 12));
    p.av.update(dt, now, dt > 0 ? moved / dt : 0);
  }

  loop() {
    const dt = Math.min(0.05, this.clock.getDelta());
    const now = this.now();
    if (this.world && this.players.has(this.me.id)) {
      const speed = this.stepLocal(dt);
      const mine = this.players.get(this.me.id);
      mine.x = this.pos.x; mine.z = this.pos.z;
      mine.av.root.position.set(this.pos.x, 0, this.pos.z);
      mine.av.root.rotation.y = this.ry;
      mine.av.update(dt, now, speed);
      this.sendMove(now, speed > 0.05);
      for (const p of this.players.values()) if (p.id !== this.me.id) this.updateRemote(p, now, dt);

      // Kamera orbit mengikuti avatar.
      this.camTarget.lerp(new THREE.Vector3(this.pos.x, 0, this.pos.z), Math.min(1, dt * 6));
      const c = this.controls;
      const tgt = this.camTarget.clone().add(new THREE.Vector3(0, 0.9, 0));
      this.camera.position.set(
        tgt.x + Math.sin(c.azimuth) * Math.cos(c.pitch) * c.distance,
        tgt.y + Math.sin(c.pitch) * c.distance,
        tgt.z + Math.cos(c.azimuth) * Math.cos(c.pitch) * c.distance,
      );
      this.camera.lookAt(tgt);
      this.office.updateCutaway(this.camera, tgt);
      this.office.animate(now);
      if (this.marker.visible) {
        const s = 1 + Math.sin(now * 6) * 0.12;
        this.marker.scale.set(s, s, s);
      }
      if (!this.lastUi || now - this.lastUi > 0.1) {
        this.lastUi = now;
        this.minimap.draw({ players: this.players, myId: this.me.id, claims: this.claims, peers: this.peers });
        this.hud.setAction(this.actionContext());
      }
      if (this.peopleDirty || !this.lastPeople || now - this.lastPeople > 1.5) {
        this.peopleDirty = false;
        this.lastPeople = now;
        this.refreshPeople();
      }
    }
    this.renderer.render(this.scene, this.camera);
    requestAnimationFrame(() => this.loop());
  }
}

function round(v) {
  return Math.round(v * 1000) / 1000;
}

function lerpAngle(a, b, t) {
  let d = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}
