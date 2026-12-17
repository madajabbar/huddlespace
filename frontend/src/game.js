// Inti aplikasi setelah masuk: scene 3D, gerak lokal, avatar orang lain,
// jaringan, dan sinkron UI (space, chat, orang, claim meja, minimap), plus
// Tahap 2: suara/video/berbagi layar/rekam per space, kunci ruangan + ketuk,
// kendaraan, duduk, gerakan, dan foto wajah.
import * as THREE from 'three';
import { KIND_LABEL } from './util.js';
import { api } from './api.js';
import { Net } from './net.js';
import { Controls } from './controls.js';
import { moveWithCollision, NavGrid, inRect } from './collision.js';
import { Office } from './scene/office.js';
import { Avatar } from './scene/avatar.js';
import { Vehicles } from './scene/vehicles.js';
import { MediaMesh } from './media.js';
import { SpaceRecorder, canRecord, downloadBlob } from './recorder.js';
import { Hud } from './ui/hud.js';
import { Panel } from './ui/panel.js';
import { Minimap } from './ui/minimap.js';
import { Toolbar } from './ui/toolbar.js';
import { MediaUi } from './ui/mediaUi.js';
import { openAvatarEditor } from './ui/avatarEditor.js';
import { openAdmin } from './ui/admin.js';
import { h } from './util.js';

const INTERP_DELAY = 0.12; // detik: posisi orang lain dirender sedikit di belakang untuk interpolasi halus
const KNOCK_UI_RANGE = 1.4;
const ROOM_KNOCK_RANGE = 1.8; // server: 2,0 m
const MOUNT_RANGE = 1.5; // server: 1,6 m
const SIT_RANGE = 1.2; // server: 1,3 m

const photoUrl = (name) => (name ? `/api/photos/${encodeURIComponent(name)}` : null);
const rectDist = (r, x, z) => Math.hypot(Math.max(r.x - x, 0, x - (r.x + r.w)), Math.max(r.z - z, 0, z - (r.z + r.d)));

function mediaError(e) {
  if (!e) return 'Gagal mengakses perangkat.';
  if (e.name === 'NotAllowedError') return 'Izin ditolak browser. Izinkan mic/kamera untuk situs ini lalu coba lagi.';
  if (e.name === 'NotFoundError') return 'Perangkat tidak ditemukan (mic/kamera tidak terpasang?).';
  if (e.name === 'NotReadableError') return 'Perangkat sedang dipakai aplikasi lain.';
  return e.message || String(e);
}

export class Game {
  constructor(root, me) {
    this.me = me;
    this.players = new Map();
    this.claims = [];
    this.locks = [];
    this.vehicleList = [];
    this.peers = new Set();
    this.space = { kind: 'open', id: null, name: 'Area terbuka', lockable: false };
    this.pos = { x: 0, z: 0 };
    this.ry = 0;
    this.path = null;
    this.status = 'available';
    this.dancing = false;
    this.seat = null;
    this.vehicle = null;
    this.standRequested = false;
    this.afterStand = null; // aksi yang dijalankan setelah server mengonfirmasi berdiri
    this.pendingShare = false;
    this.recorder = null;
    this.lastSent = { x: NaN, z: NaN, ry: 0, moving: false, t: 0 };
    this.clock = new THREE.Clock();
    this.peopleDirty = true;
    this.mediaDirty = true;

    this.buildDom(root);
    this.buildScene();
    this.net = new Net((m) => this.onMessage(m), (s) => this.onNetState(s));
    this.media = new MediaMesh({
      myId: me.id,
      send: (to, data) => this.net.send({ t: 'rtc', to, data }),
      onChange: () => { this.mediaDirty = true; },
      screenIdOf: (id) => this.players.get(id)?.flags.screen_stream || null,
    });
    // Ambil daftar STUN/TURN dulu supaya koneksi pertama sudah memakainya.
    this.media.loadIce().finally(() => this.net.connect());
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
    this.mediaUi = new MediaUi(this.stage, {
      onStopShare: () => this.toggleShare(),
      onStopRecord: () => this.stopRecording(true),
      onResumeAudio: () => this.media.resumeAudio(),
      focusScene: () => this.focusScene(),
    });

    // Joystick + indikator tombol gerak.
    this.joyEl = h('div', { class: 'joystick', title: 'Joystick: tarik untuk berjalan (tarik penuh = lari)' }, h('div', { class: 'knob' }));
    const k = (label, dir, extra = '') => h('div', { class: `k ${extra}`, 'data-dir': dir || null }, label);
    this.keysEl = h('div', { class: 'keys glass', title: 'Tombol gerak: WASD atau panah · Shift = lari' },
      k('', null, 'empty'), k('W ↑', 'up'), k('', null, 'empty'),
      k('A ←', 'left'), k('S ↓', 'down'), k('D →', 'right'),
      h('div', { class: 'k shift', 'data-shift': '' }, 'SHIFT · lari'));
    this.stage.append(h('div', { class: 'hud hud-bl' }, this.joyEl, h('div', {}, this.keysEl, h('div', { class: 'hint' }, 'Drag = putar · Scroll = zoom · Klik lantai = jalan · E = duduk/naik'))));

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
        mic: () => this.toggleMic(),
        cam: () => this.toggleCam(),
        share: () => this.toggleShare(),
        record: () => this.toggleRecord(),
        lock: () => this.toggleLock(),
        gesture: (k) => this.gesture(k),
        wave: () => this.net.send({ t: 'wave' }),
        emote: (e) => this.net.send({ t: 'emote', emoji: e }),
        dance: () => this.toggleDance(),
        status: (s) => this.net.send({ t: 'status', status: s }),
        avatar: () => this.openAvatar(),
        admin: () => openAdmin({
          world: this.world,
          claims: this.claims,
          locks: this.locks,
          onRelease: (desk) => this.net.send({ t: 'admin_release', desk }),
          onUnlock: (room) => this.net.send({ t: 'admin_unlock', room }),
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
    this.vehicles = new Vehicles(this.scene);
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
    this.seatById = new Map((world.seats || []).map((s) => [s.id, s]));
    this.office.build(world);
    this.office.updateClaims(this.claims, this.me.id);
    this.office.setLocks(this.locks);
    this.minimap.setWorld(world);
    this.baseSolids = [...world.walls.map((w) => ({ x: w.x, z: w.z, w: w.w, d: w.d })), ...world.furniture.filter((f) => f.collide).map((f) => ({ x: f.x, z: f.z, w: f.w, d: f.d }))];
    const { w: W, d: D } = world.bounds;
    const s = this.sun.shadow.camera;
    s.left = -W * 0.62; s.right = W * 0.62; s.top = D * 0.75; s.bottom = -D * 0.75; s.near = 1; s.far = 120;
    s.updateProjectionMatrix();
    this.sun.position.set(W / 2 - 14, 40, D / 2 + 18);
    this.sun.target.position.set(W / 2, 0, D / 2);
    this.initToolbar(world);
    // Pose duduk mengikuti tinggi kursi di layout baru.
    for (const p of this.players.values()) this.applyPose(p);
    if (first) this.hud.toast('Selamat datang! Jalan dengan WASD/panah, klik lantai, atau joystick. E untuk duduk/naik kendaraan.', { timeout: 5000 });
  }

  zoneAt(x, z) {
    return this.world ? this.world.zones.find((zn) => inRect(zn.rect, x, z)) : null;
  }

  zoneById(id) {
    return this.world ? this.world.zones.find((zz) => zz.id === id) : null;
  }

  claimOf(deskId) {
    return this.claims.find((c) => c.desk === deskId);
  }

  vehicleKind(id) {
    const v = this.vehicleList.find((vv) => vv.id === id);
    return v ? v.kind : null;
  }

  /** Penghalang aktif untuk gerak lokal (sama dengan aturan server). */
  solids() {
    const extra = [];
    const { x, z } = this.pos;
    for (const c of this.claims) {
      if (!c.closed || c.owner === this.me.id) continue;
      const zn = this.zoneById(c.desk);
      if (zn && !inRect(zn.rect, x, z)) extra.push(zn.rect);
    }
    // Pintu ruangan terkunci: padat bagi yang di luar.
    for (const l of this.locks) {
      const zn = this.zoneById(l.room);
      if (zn && inRect(zn.rect, x, z)) continue;
      for (const d of this.world.doors) if (d.room === l.room && rectDist(d.rect, x, z) > 0) extra.push(d.rect);
    }
    // Berkendara: tidak masuk ruangan berpintu dan meja selain meja sendiri.
    if (this.vehicle) {
      const own = (this.claims.find((c) => c.owner === this.me.id) || {}).desk;
      for (const d of this.world.doors) if (rectDist(d.rect, x, z) > 0) extra.push(d.rect);
      for (const zn of this.world.zones) if (zn.kind === 'desk' && zn.id !== own && rectDist(zn.rect, x, z) > 0) extra.push(zn.rect);
    }
    return extra.length ? this.baseSolids.concat(extra) : this.baseSolids;
  }

  moveParams() {
    const mv = this.world.movement;
    if (this.vehicle) {
      const car = this.vehicleKind(this.vehicle) === 'car';
      return { radius: car ? mv.carRadius : mv.bikeRadius, walk: car ? mv.carSpeed : mv.bikeSpeed, run: car ? mv.carSpeed : mv.bikeSpeed };
    }
    return { radius: mv.radius, walk: mv.walkSpeed, run: mv.runSpeed };
  }

  // ---------- Pemain ----------

  addPlayer(p) {
    const existing = this.players.get(p.id);
    if (existing) this.removePlayer(p.id);
    const flags = { mic: p.mic, cam: p.cam, screen: p.screen, recording: p.recording, screen_stream: p.screen_stream };
    const av = new Avatar({ avatar: p.avatar, name: p.name, status: p.status, photo: photoUrl(p.photo), flags: { mic: p.mic, cam: p.cam, screen: p.screen, rec: p.recording } });
    av.root.position.set(p.x, 0, p.z);
    av.root.rotation.y = p.ry;
    av.dancing = p.dancing;
    this.scene.add(av.root);
    const rec = {
      id: p.id, name: p.name, status: p.status, avatar: p.avatar, isAdmin: p.is_admin, photo: p.photo,
      flags, seat: p.seat, vehicle: p.vehicle,
      x: p.x, z: p.z, ry: p.ry, av, buf: [{ t: this.now(), x: p.x, z: p.z, ry: p.ry }], speed: 0,
    };
    this.players.set(p.id, rec);
    this.applyPose(rec);
    this.peopleDirty = true;
  }

  applyPose(p) {
    if (p.vehicle) p.av.setPose(this.vehicleKind(p.vehicle) === 'car' ? 'car' : 'bike');
    else if (p.seat) p.av.setPose('sit', { seatH: (this.seatById && this.seatById.get(p.seat)?.h) || 0.46 });
    else p.av.setPose('stand');
  }

  /** Taruh pemain langsung di posisi (tanpa interpolasi), mis. saat duduk/naik. */
  snapPlayer(p, x, z, ry) {
    p.x = x; p.z = z; p.ry = ry;
    p.buf = [{ t: this.now(), x, z, ry }];
    p.av.root.position.set(x, 0, z);
    p.av.root.rotation.y = ry;
    if (p.id === this.me.id) {
      this.pos = { x, z };
      this.ry = ry;
      this.cancelPath();
      Object.assign(this.lastSent, { x, z, ry, moving: false });
    }
  }

  removePlayer(id) {
    const p = this.players.get(id);
    if (!p) return;
    this.scene.remove(p.av.root);
    p.av.dispose();
    this.players.delete(id);
    this.peers.delete(id);
    this.peopleDirty = true;
    this.mediaDirty = true;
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
      this.media.closeAll();
    }
  }

  onMessage(m) {
    switch (m.t) {
      case 'welcome': {
        for (const id of [...this.players.keys()]) this.removePlayer(id);
        this.claims = m.claims;
        this.locks = m.locks || [];
        this.vehicleList = m.vehicles || [];
        this.vehicles.setAll(this.vehicleList);
        if (!this.world || JSON.stringify(this.world) !== JSON.stringify(m.world)) this.setWorld(m.world);
        this.office.setLocks(this.locks);
        for (const p of m.players) this.addPlayer(p);
        const mine = this.players.get(m.you);
        this.pos = { x: mine.x, z: mine.z };
        this.status = mine.status;
        this.seat = mine.seat || null;
        this.vehicle = mine.vehicle || null;
        this.camTarget.set(mine.x, 0, mine.z);
        this.office.updateClaims(this.claims, this.me.id);
        this.toolbar.setStatus(this.status);
        // Tersambung ulang: server mulai dari nol. Umumkan lagi mic/kamera;
        // berbagi layar & rekaman dihentikan supaya status konsisten.
        if (this.media.screen) this.media.stopShare();
        if (this.recorder) this.stopRecording(false);
        if (this.media.mic || this.media.cam) this.net.send({ t: 'media', mic: !!this.media.mic, cam: !!this.media.cam });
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
        this.media.setPeers(this.peers);
        this.updateSpaceUi();
        break;
      }
      case 'rtc':
        this.media.onSignal(m.from, m.data);
        break;
      case 'media': {
        const p = this.players.get(m.id);
        if (p) {
          Object.assign(p.flags, { mic: m.mic, cam: m.cam, screen: m.screen, recording: m.recording, screen_stream: m.screen_stream });
          p.av.setFlags({ mic: m.mic, cam: m.cam, screen: m.screen, rec: m.recording });
        }
        if (m.id === this.me.id) {
          if (m.screen) this.pendingShare = false;
          // Server menghentikan berbagi layar/rekaman (mis. kamu pindah space).
          if (!m.screen && this.media.screen && !this.pendingShare) this.media.stopShare();
          if (!m.recording && this.recorder && !this.recorderStarting) this.stopRecording(false);
        }
        this.mediaDirty = true;
        this.peopleDirty = true;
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
      case 'gesture': {
        const p = this.players.get(m.id);
        if (p) p.av.gesture(m.kind, this.now());
        if (m.id === this.me.id && this.dancing) { this.dancing = false; this.toolbar.setDancing(false); }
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
      case 'photo': {
        const p = this.players.get(m.id);
        if (p) { p.photo = m.photo; p.av.setPhoto(photoUrl(m.photo)); }
        if (m.id === this.me.id) this.me.photo = m.photo;
        break;
      }
      case 'claims':
        this.claims = m.claims;
        this.office.updateClaims(this.claims, this.me.id);
        this.peopleDirty = true;
        break;
      case 'locks':
        this.locks = m.locks;
        this.office.setLocks(this.locks);
        break;
      case 'vehicles':
        this.vehicleList = m.vehicles;
        this.vehicles.setAll(m.vehicles);
        break;
      case 'ride': {
        const p = this.players.get(m.id);
        if (p) {
          p.vehicle = m.vehicle;
          p.seat = null;
          this.snapPlayer(p, m.x, m.z, m.ry);
          this.applyPose(p);
        }
        if (m.id === this.me.id) this.vehicle = m.vehicle;
        break;
      }
      case 'seat': {
        const p = this.players.get(m.id);
        if (p) {
          p.seat = m.seat;
          this.snapPlayer(p, m.x, m.z, m.ry);
          this.applyPose(p);
        }
        if (m.id === this.me.id) {
          this.seat = m.seat;
          this.standRequested = false;
          const next = this.afterStand;
          this.afterStand = null;
          if (!m.seat && next) next();
        }
        break;
      }
      case 'knock': {
        this.playKnock();
        const zone = this.zoneById(m.zone);
        const isRoom = zone && zone.kind === 'room';
        this.hud.toast(`🚪 ${m.name} mengetuk ${m.zone_name}`, {
          type: 'knock', timeout: 15000,
          actions: [isRoom
            ? ['Buka kunci', () => this.net.send({ t: 'lock', on: false })]
            : ['Buka meja', () => this.net.send({ t: 'desk_mode', closed: false })]],
        });
        break;
      }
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
        if (this.pendingShare) {
          // Ditolak (mis. sudah ada presenter lain): hentikan tangkapan layar.
          this.pendingShare = false;
          this.media.stopShare();
        }
        this.standRequested = false;
        this.afterStand = null;
        this.hud.toast(m.message, { type: 'error' });
        break;
      case 'kicked':
        this.media.stopAllLocal();
        if (this.recorder) this.stopRecording(false);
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
      const z = this.zoneById(c.desk);
      if (z) deskName.set(c.owner, z.name);
    }
    const list = [...this.players.values()].map((p) => {
      const z = this.zoneAt(p.x, p.z);
      const f = p.flags;
      return {
        id: p.id, name: p.name, status: p.status, avatar: p.avatar, isAdmin: p.isAdmin,
        where: z ? z.name : KIND_LABEL.open,
        connected: this.peers.has(p.id), isMe: p.id === this.me.id, desk: deskName.get(p.id),
        media: [f.mic ? '🎙️' : '🔇', f.cam ? '📷' : '', f.screen ? '🖥️' : '', f.recording ? '🔴' : ''].join(''),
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
      case 'KeyE': this.interact(); return true;
      case 'KeyQ': this.toolbar && this.toolbar.toggleEmotes(); return true;
      case 'KeyF': this.gesture('backflip'); return true;
      case 'KeyX': this.gesture('celebrate'); return true;
      case 'Digit1': this.gesture('thumbs'); return true;
      case 'Digit2': this.gesture('clap'); return true;
      case 'Digit3': this.gesture('salute'); return true;
      case 'KeyL': this.toggleLock(); return true;
      case 'KeyM': this.toggleMic(); return true;
      case 'KeyV': this.toggleCam(); return true;
      case 'Enter': this.panel.focusChat(); return true;
      case 'Escape': this.toolbar && this.toolbar.closeMenus(); this.cancelPath(); return true;
      default: return false;
    }
  }

  toggleDance() {
    if (!this.dancing && this.seat) { this.standThen(() => this.toggleDance()); return; }
    if (!this.dancing && this.vehicle) { this.hud.toast('Turun dari kendaraan dulu (E).'); return; }
    const on = !this.dancing;
    this.dancing = on;
    const mine = this.players.get(this.me.id);
    if (mine) mine.av.dancing = on;
    this.toolbar.setDancing(on);
    this.net.send({ t: 'dance', on });
  }

  gesture(kind) {
    const mine = this.players.get(this.me.id);
    if (!mine || mine.av.busy) return; // animasi sebelumnya belum selesai
    if (this.vehicle) { this.hud.toast('Turun dari kendaraan dulu (E).'); return; }
    // Salto & selebrasi butuh berdiri: tombolnya sekaligus membuat berdiri.
    // Jempol/tepuk tangan/hormat boleh sambil duduk (penonton presentasi).
    if (this.seat && (kind === 'backflip' || kind === 'celebrate')) { this.standThen(() => this.gesture(kind)); return; }
    this.net.send({ t: 'gesture', kind });
  }

  /** E: berdiri / turun / duduk di kursi terdekat / naik kendaraan terdekat. */
  interact() {
    if (this.seat) { this.requestStand(); return; }
    if (this.vehicle) { this.net.send({ t: 'dismount' }); return; }
    const t = this.nearestInteractable();
    if (!t) { this.hud.toast('Tidak ada kursi atau kendaraan di dekatmu (E).'); return; }
    if (t.type === 'vehicle') {
      if (t.busyBy) { this.hud.toast(`Sedang dipakai ${t.busyBy}.`); return; }
      this.net.send({ t: 'mount', vehicle: t.id });
    } else {
      this.net.send({ t: 'sit', seat: t.id });
    }
  }

  /** Berdiri, lalu jalankan `fn` setelah server mengonfirmasi. */
  standThen(fn) {
    this.afterStand = fn;
    this.requestStand();
  }

  requestStand() {
    if (this.standRequested) return;
    this.standRequested = true;
    this.net.send({ t: 'stand' });
  }

  /** Kendaraan (≤ 1,5 m) atau kursi kosong (≤ 1,2 m, space sama) terdekat. */
  nearestInteractable() {
    if (!this.world) return null;
    const { x, z } = this.pos;
    let best = null, bd = Infinity;
    const myZone = this.zoneAt(x, z);
    for (const v of this.vehicleList) {
      const it = this.vehicles.get(v.id);
      const vx = it ? it.group.position.x : v.x, vz = it ? it.group.position.z : v.z;
      const d = Math.hypot(vx - x, vz - z);
      const vZone = this.zoneAt(vx, vz);
      if (d <= MOUNT_RANGE && (vZone?.id || null) === (myZone?.id || null) && d < bd) {
        bd = d;
        best = { type: 'vehicle', id: v.id, kind: v.kind, busyBy: v.driver != null ? this.players.get(v.driver)?.name || 'orang lain' : null };
      }
    }
    const taken = new Set([...this.players.values()].map((p) => p.seat).filter(Boolean));
    for (const s of this.world.seats || []) {
      if (taken.has(s.id)) continue;
      if ((s.zone || null) !== (myZone?.id || null)) continue;
      const d = Math.hypot(s.x - x, s.z - z);
      if (d <= SIT_RANGE && d < bd) {
        bd = d;
        best = { type: 'seat', id: s.id, label: s.h < 0.4 ? 'beanbag' : s.h > 0.55 ? 'kursi bar' : null };
      }
    }
    return best;
  }

  toggleLock() {
    const z = this.zoneAt(this.pos.x, this.pos.z);
    if (!z || z.kind !== 'room' || !z.lockable) {
      this.hud.toast('Kunci hanya bisa dipakai dari dalam ruangan berpintu (L).');
      return;
    }
    const locked = this.locks.some((l) => l.room === z.id);
    this.net.send({ t: 'lock', on: !locked });
  }

  /** Ruangan terkunci di dekatmu (kamu di luar) untuk diketuk. */
  lockedRoomNear() {
    const { x, z } = this.pos;
    for (const l of this.locks) {
      const zn = this.zoneById(l.room);
      if (!zn || inRect(zn.rect, x, z)) continue;
      if (rectDist(zn.rect, x, z) <= ROOM_KNOCK_RANGE) return { zone: zn, lock: l };
    }
    return null;
  }

  actionContext() {
    if (!this.world) return [];
    const out = [];
    const { x, z: pz } = this.pos;
    if (this.vehicle) return [{ kind: 'driving', vehicle: this.vehicleKind(this.vehicle) }];
    if (this.seat) out.push({ kind: 'seated' });
    const z = this.zoneAt(x, pz);
    if (z && z.kind === 'desk') {
      const c = this.claimOf(z.id);
      if (!c) out.push({ kind: 'free', zoneName: z.name, desk: z.id });
      else if (c.owner === this.me.id) out.push({ kind: 'mine', zoneName: z.name, closed: c.closed, desk: z.id });
      else out.push({ kind: 'other', zoneName: z.name, ownerName: c.owner_name, closed: c.closed, desk: z.id, isAdmin: this.me.is_admin });
    } else if (z && z.kind === 'room' && z.lockable) {
      const l = this.locks.find((ll) => ll.room === z.id);
      out.push({ kind: 'room', zoneName: z.name, locked: !!l, byName: l ? l.by_name : '' });
    }
    if (!z) {
      for (const c of this.claims) {
        if (!c.closed || c.owner === this.me.id) continue;
        const dz = this.zoneById(c.desk);
        if (dz && rectDist(dz.rect, x, pz) < KNOCK_UI_RANGE) { out.push({ kind: 'closed-out', zoneName: dz.name, ownerName: c.owner_name, desk: dz.id }); break; }
      }
    }
    const lr = this.lockedRoomNear();
    if (lr) out.push({ kind: 'locked-out', zoneName: lr.zone.name, byName: lr.lock.by_name, isAdmin: this.me.is_admin, room: lr.zone.id });
    if (!this.seat) {
      const t = this.nearestInteractable();
      if (t && t.type === 'vehicle') out.push(t.busyBy ? { kind: 'vehicle-busy', vehicle: t.kind, byName: t.busyBy } : { kind: 'vehicle', vehicle: t.kind });
      else if (t) out.push({ kind: 'seat', label: t.label });
    }
    return out;
  }

  doAction(a) {
    const ctxs = this.actionContext();
    const find = (k) => ctxs.find((c) => c.kind === k);
    const desk = ctxs.find((c) => c.desk);
    switch (a) {
      case 'claim':
        if (find('free')) this.net.send({ t: 'claim' });
        else if (find('mine')) this.hud.toast('Ini sudah mejamu.');
        else if (find('other')) this.hud.toast(`Meja ini milik ${find('other').ownerName}.`);
        else this.hud.toast('Berdirilah di dalam personal space meja yang kosong untuk meng-claim (C).');
        break;
      case 'release': this.net.send({ t: 'release' }); break;
      case 'open': this.net.send({ t: 'desk_mode', closed: false }); break;
      case 'close': this.net.send({ t: 'desk_mode', closed: true }); break;
      case 'admin-release': if (desk) this.net.send({ t: 'admin_release', desk: desk.desk }); break;
      case 'knock':
      case 'knock-room': {
        const room = find('locked-out');
        const closed = find('closed-out');
        if (a === 'knock-room' && room) this.net.send({ t: 'knock', zone: room.room });
        else if (closed) this.net.send({ t: 'knock', zone: closed.desk });
        else if (room) this.net.send({ t: 'knock', zone: room.room });
        else this.hud.toast('Tidak ada meja tertutup atau ruangan terkunci di dekatmu untuk diketuk.');
        break;
      }
      case 'lock': this.toggleLock(); break;
      case 'admin-unlock': {
        const room = find('locked-out');
        if (room) this.net.send({ t: 'admin_unlock', room: room.room });
        break;
      }
      case 'interact': this.interact(); break;
      default: break;
    }
    this.focusScene();
  }

  // ---------- Media ----------

  async toggleMic() {
    try {
      await this.media.setMic(!this.media.mic);
      this.net.send({ t: 'media', mic: !!this.media.mic, cam: !!this.media.cam });
      if (this.media.mic && !this.peers.size) this.hud.toast('Mic aktif. Suaramu hanya terdengar oleh orang di space yang sama.');
    } catch (e) {
      this.hud.toast(mediaError(e), { type: 'error', timeout: 7000 });
    }
    this.mediaDirty = true;
  }

  async toggleCam() {
    try {
      await this.media.setCam(!this.media.cam);
      this.net.send({ t: 'media', mic: !!this.media.mic, cam: !!this.media.cam });
    } catch (e) {
      this.hud.toast(mediaError(e), { type: 'error', timeout: 7000 });
    }
    this.mediaDirty = true;
  }

  async toggleShare() {
    if (this.media.screen) {
      this.media.stopShare();
      this.pendingShare = false;
      this.net.send({ t: 'share', on: false });
      return;
    }
    const other = [...this.peers].map((id) => this.players.get(id)).find((p) => p && p.flags.screen);
    if (other) {
      this.hud.toast(`${other.name} sedang berbagi layar di space ini — satu presenter per space.`, { type: 'error' });
      return;
    }
    try {
      const sid = await this.media.startShare(() => { this.pendingShare = false; this.net.send({ t: 'share', on: false }); });
      this.pendingShare = true;
      this.net.send({ t: 'share', on: true, stream: sid });
    } catch (e) {
      if (e && e.name === 'NotAllowedError') return; // pengguna membatalkan pemilihan layar
      this.hud.toast(mediaError(e), { type: 'error', timeout: 7000 });
    }
  }

  toggleRecord() {
    if (this.recorder) { this.stopRecording(true); return; }
    if (!canRecord()) { this.hud.toast('Browser ini tidak mendukung perekaman (MediaRecorder).', { type: 'error' }); return; }
    const rec = new SpaceRecorder({
      scene: () => this.mediaUi.recordingScene(this.space.name),
      audioTracks: () => this.media.audioTracks(),
    });
    try {
      rec.start();
    } catch (e) {
      this.hud.toast(`Gagal mulai merekam: ${e.message}`, { type: 'error' });
      return;
    }
    this.recorder = rec;
    this.recSpace = this.space.name;
    this.recorderStarting = true;
    setTimeout(() => { this.recorderStarting = false; }, 1500);
    this.net.send({ t: 'record', on: true });
    this.hud.toast('Merekam space ini. Semua orang di space ini melihat tanda REC. File WebM tersimpan di komputermu saat berhenti.', { timeout: 6000 });
    this.mediaDirty = true;
  }

  async stopRecording(notify) {
    const rec = this.recorder;
    if (!rec) return;
    this.recorder = null;
    if (notify) this.net.send({ t: 'record', on: false });
    this.mediaDirty = true;
    const blob = await rec.stop();
    const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
    const slug = (this.recSpace || 'space').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    const name = `rekaman-${slug}-${stamp}.webm`;
    if (blob.size) {
      downloadBlob(blob, name);
      this.hud.toast(`Rekaman disimpan: ${name}`, { timeout: 6000 });
    } else {
      this.hud.toast('Rekaman kosong (terlalu singkat).', { type: 'error' });
    }
  }

  renderMedia() {
    const peers = [...this.peers].map((id) => this.players.get(id)).filter(Boolean).map((p) => {
      const st = this.media.streamsOf(p.id);
      return { id: p.id, name: p.name, mic: p.flags.mic, cam: p.flags.cam, screen: p.flags.screen, recording: p.flags.recording, main: st.main, screenStream: st.screen, conn: this.media.connectionState(p.id) };
    });
    this.mediaUi.render({
      me: { id: this.me.id, name: this.me.display_name || this.players.get(this.me.id)?.name || 'Kamu', mic: !!this.media.mic, camTrack: this.media.cam, screen: this.media.screen, recordingSecs: this.recorder ? this.recorder.seconds : null },
      peers,
      audioBlocked: this.media.audioBlocked,
    });
    if (this.toolbar) {
      this.toolbar.setMedia({ mic: !!this.media.mic, cam: !!this.media.cam, screen: !!this.media.screen, rec: !!this.recorder, recSecs: this.recorder ? this.recorder.seconds : null });
      const z = this.zoneAt(this.pos.x, this.pos.z);
      const lockable = !!(z && z.kind === 'room' && z.lockable);
      this.toolbar.setLock({ available: lockable, locked: lockable && this.locks.some((l) => l.room === z.id) });
    }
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
      photo: {
        url: photoUrl(this.me.photo),
        upload: async (blob) => {
          const res = await fetch('/api/me/photo', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'image/jpeg' }, body: blob });
          const data = await res.json().catch(() => null);
          if (!res.ok) throw new Error((data && data.error) || `Gagal mengunggah (${res.status})`);
          this.me.photo = data.photo;
          this.hud.toast('Foto wajah tersimpan.');
          return photoUrl(data.photo);
        },
        remove: async () => {
          await api('DELETE', '/api/me/photo');
          this.me.photo = null;
          this.hud.toast('Foto wajah dihapus — kembali ke wajah biasa.');
        },
      },
    });
  }

  async logout() {
    this.media.stopAllLocal();
    if (this.recorder) await this.stopRecording(true);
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
    if (this.seat) {
      // Berdiri dulu, lalu jalan ke tujuan setelah server mengonfirmasi.
      this.standThen(() => this.walkTo(x, z));
      return;
    }
    const { w, d } = this.world.bounds;
    const mp = this.moveParams();
    x = Math.min(Math.max(x, mp.radius), w - mp.radius);
    z = Math.min(Math.max(z, mp.radius), d - mp.radius);
    const grid = new NavGrid(this.world.bounds, this.solids(), mp.radius);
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
    const inp = this.controls.input();
    if (this.seat) {
      // Gerak apa pun saat duduk = berdiri dulu.
      if (inp.active) this.requestStand();
      return 0;
    }
    const mp = this.moveParams();
    let dx = 0, dz = 0, speed = 0;
    if (inp.active) {
      const [wx, wz] = this.controls.toWorld(inp.x, inp.y);
      speed = (inp.run ? mp.run : mp.walk) * Math.min(1, Math.hypot(inp.x, inp.y));
      const len = Math.hypot(wx, wz) || 1;
      dx = (wx / len) * speed * dt;
      dz = (wz / len) * speed * dt;
    } else if (this.path && this.path.length) {
      const [tx, tz] = this.path[0];
      const ddx = tx - this.pos.x, ddz = tz - this.pos.z;
      const dist = Math.hypot(ddx, ddz);
      speed = this.controls.shift ? mp.run : mp.walk;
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
      const [nx, nz] = moveWithCollision(this.pos.x, this.pos.z, dx, dz, mp.radius, this.solids(), this.world.bounds);
      moved = Math.hypot(nx - this.pos.x, nz - this.pos.z);
      if (moved > 1e-4) this.ry = lerpAngle(this.ry, Math.atan2(-(nx - this.pos.x), -(nz - this.pos.z)), Math.min(1, dt * (this.vehicle ? 8 : 14)));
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
    if (p.vehicle) p.av.pedal = this.vehicles.pedalPhase(p.vehicle);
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
      if (this.vehicle) mine.av.pedal = this.vehicles.pedalPhase(this.vehicle);
      mine.av.update(dt, now, speed);
      this.sendMove(now, speed > 0.05);
      for (const p of this.players.values()) if (p.id !== this.me.id) this.updateRemote(p, now, dt);
      this.vehicles.update((id) => this.players.get(id)?.av.root, dt);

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
        this.minimap.draw({ players: this.players, myId: this.me.id, claims: this.claims, peers: this.peers, locks: this.locks, vehicles: this.vehicleList });
        this.hud.setAction(this.actionContext());
      }
      if (this.mediaDirty || !this.lastMediaUi || now - this.lastMediaUi > 0.5) {
        this.mediaDirty = false;
        this.lastMediaUi = now;
        this.renderMedia();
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
