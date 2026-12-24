// Inti aplikasi setelah masuk: scene 3D, gerak lokal, avatar orang lain,
// jaringan, dan sinkron UI (space, chat, orang, claim meja, minimap), plus
// Tahap 2: suara/video/berbagi layar/rekam per space, kunci ruangan + ketuk,
// kendaraan, duduk, gerakan, dan foto wajah.
// Tahap 3: loncat & double jump, boxing di arena, toa pengumuman, dan game di
// Sudut Game (Duel Refleks + Ular Tangga).
import * as THREE from 'three';
import { KIND_LABEL } from './util.js';
import { api } from './api.js';
import { Net } from './net.js';
import { setVersionBusyCheck, checkVersionNow } from './version.js';
import { Controls } from './controls.js';
import { moveWithCollision, blockedAt, NavGrid, inRect } from './collision.js';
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
import { ToaUi } from './ui/toaUi.js';
import { GamesUi } from './ui/gamesUi.js';
import { ProfilePopup } from './ui/profile.js';
import { MediashareUi } from './ui/mediashare.js';
import { openDeviceSettings } from './ui/deviceSettings.js';
import { openAvatarEditor } from './ui/avatarEditor.js';
import { openEmailDialog } from './ui/emailUi.js';
import { openAdmin } from './ui/admin.js';
import { h } from './util.js';
import { spaceName, setSpaceName, spaceSlug, onSpaceName } from './brand.js';

const INTERP_DELAY = 0.12; // detik: posisi orang lain dirender sedikit di belakang untuk interpolasi halus
const KNOCK_UI_RANGE = 1.4;
const ROOM_KNOCK_RANGE = 1.8; // server: 2,0 m
const MOUNT_RANGE = 1.5; // server: 1,6 m
const SIT_RANGE = 1.2; // server: 1,3 m
const PUNCH_MSG_GAP = 0.32; // detik; server punya cooldown 400 ms
const TOA_COOLDOWN_UI = 60; // detik (sama dengan server)
const TOA_MAX_SECS_UI = 30; // detik (sama dengan server)

const photoUrl = (name) => (name ? `/api/photos/${encodeURIComponent(name)}` : null);
const bodyAvatarUrl = (name) => (name ? `/api/body-avatars/${encodeURIComponent(name)}` : null);
const modelAvatarUrl = (name) => (name ? `/api/model-avatars/${encodeURIComponent(name)}` : null);
const fmtMB = (bytes) => `${(bytes / (1024 * 1024)).toFixed(1).replace('.', ',')} MB`;
/** Di dalam persegi podium pengumuman? */
const inAnnounceRect = (spot, x, z) => !!(spot && x >= spot.x && x <= spot.x + spot.w && z >= spot.z && z <= spot.z + spot.d);
const rectDist = (r, x, z) => Math.hypot(Math.max(r.x - x, 0, x - (r.x + r.w)), Math.max(r.z - z, 0, z - (r.z + r.d)));

const MEDIA_NAME = { mic: 'mikrofon', cam: 'kamera', share: 'berbagi layar' };
// Bila izin belum dijawab setelah sekian lama, tombol kembali normal dan pengguna diberi tahu.
const MEDIA_HINT_MS = 1500;
const MEDIA_GIVE_UP_MS = 20000;

/** Pesan galat media yang jelas (Bahasa Indonesia) untuk mic / kamera / berbagi layar. */
export function mediaError(e, kind = 'mic') {
  const name = MEDIA_NAME[kind] || 'perangkat';
  const Name = name.charAt(0).toUpperCase() + name.slice(1);
  if (!e) return `Gagal menyalakan ${name}.`;
  const n = e.name || '';
  if (kind === 'share') {
    if (n === 'NotAllowedError' || n === 'PermissionDeniedError') {
      return /system/i.test(e.message || '')
        ? 'Izin berbagi layar ditolak sistem operasi. Izinkan browser merekam layar di pengaturan komputer, lalu coba lagi.'
        : 'Berbagi layar dibatalkan.';
    }
    if (n === 'NotFoundError') return 'Tidak ada layar atau jendela yang bisa dibagikan.';
    if (n === 'NotReadableError' || n === 'AbortError') return 'Layar tidak bisa ditangkap (mungkin sedang dipakai aplikasi lain). Coba lagi.';
  } else {
    if (n === 'NotAllowedError' || n === 'PermissionDeniedError' || n === 'SecurityError') {
      return `Izin ${name} ditolak browser. Klik ikon gembok/${kind === 'cam' ? 'kamera' : 'mikrofon'} di bilah alamat, izinkan ${name} untuk situs ini, lalu coba lagi.`;
    }
    if (n === 'NotFoundError' || n === 'DevicesNotFoundError' || n === 'OverconstrainedError') {
      return `${Name} tidak ditemukan. Pastikan ${name} terpasang dan tidak dimatikan, lalu coba lagi.`;
    }
    if (n === 'NotReadableError' || n === 'TrackStartError') return `${Name} sedang dipakai aplikasi lain atau tidak bisa dibuka.`;
    if (n === 'AbortError') return `Permintaan ${name} dibatalkan.`;
  }
  return e.message ? `Gagal menyalakan ${name}: ${e.message}` : `Gagal menyalakan ${name}.`;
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
    this.pathGoal = null; // tujuan klik-jalan khusus (Ctrl+D / samperin colek)
    this.status = 'available';
    this.dancing = false;
    this.seat = null;
    this.vehicle = null;
    this.standRequested = false;
    this.afterStand = null; // aksi yang dijalankan setelah server mengonfirmasi berdiri
    this.pendingShare = false;
    this.mediaPending = { mic: false, cam: false, share: false }; // menunggu izin browser
    this.recorder = null;
    this.lastSent = { x: NaN, z: NaN, ry: 0, moving: false, t: 0 };
    this.clock = new THREE.Clock();
    this.peopleDirty = true;
    this.mediaDirty = true;
    // ---- Tahap 3 ----
    // Loncat/double jump: "ground" (tidak loncat), "air" (loncat pertama),
    // "high" (double jump, meja bisa dilewati).
    this.jumpState = 'ground';
    this.jumpEndsAt = 0;
    this.airSolids = null;
    this.fighters = new Map(); // id → { id, hp, blocking, ko, wins }
    this.boxing = false; // kamu sedang di arena
    this.blocking = false;
    this.lastPunchAt = 0;
    this.blockSent = false;
    this.toa = null; // ToaView dari server
    this.toaConn = null; // { peer, pc, polite, makingOffer, ignoreOffer }
    this.toaConns = new Map(); // pengumum → koneksi ke tiap pendengar
    this.toaSenders = new Map();
    this.toaBlocked = false;
    this.toaEndAt = 0;
    this.toaLastAt = -Infinity;
    this.games = { zone: null, sessions: [], mine: null };
    this.pendingGames = null;
    this.lastUiKey = '';

    this.buildDom(root);
    // Auto-refresh versi baru ditunda selama merekam / berbagi layar.
    setVersionBusyCheck(
      () => !!this.recorder || !!this.media?.screen,
      (text, actions) => this.hud.toast(text, { timeout: 0, actions }),
    );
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
      onGames: () => this.openGames(),
      onPerson: (id) => this.openProfile(id),
    });
    this.minimap = new Minimap(this.stage, { onClick: (x, z) => this.walkTo(x, z) });
    this.mediaUi = new MediaUi(this.stage, {
      onStopShare: () => this.toggleShare(),
      onStopRecord: () => this.stopRecording(true),
      onResumeAudio: () => this.media.resumeAudio(),
      focusScene: () => this.focusScene(),
      onToast: (m, o) => this.hud.toast(m, o),
    });
    this.toaUi = new ToaUi(this.stage, {
      onStop: () => this.stopToa(),
      onAdminStop: () => { if (this.toa) this.net.send({ t: 'toa_stop', id: this.toa.id }); },
      onActivateAudio: () => this.resumeToaAudio(),
    });
    this.profilePop = new ProfilePopup(this.stage, {
      onPoke: (id) => this.net.send({ t: 'poke', to: id }),
      onWave: () => this.net.send({ t: 'wave' }),
      focusScene: () => this.focusScene(),
    });
    this.mediashareUi = new MediashareUi(this.stage, {
      onSetUrl: (url) => { this.net.send({ t: 'mediashare_set', url }); this.mediashareUi.hideForm(); },
      onSetImage: async (file) => {
        try {
          if (file.size > 5 * 1024 * 1024) throw new Error('Gambar mediashare terlalu besar: maksimal 5 MB.');
          const res = await fetch('/api/mediashare/image', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': file.type || 'application/octet-stream' }, body: file });
          const data = await res.json().catch(() => null);
          if (!res.ok) throw new Error((data && data.error) || `Gagal mengunggah (${res.status})`);
          this.net.send({ t: 'mediashare_set', image: data.image });
          this.mediashareUi.hideForm();
        } catch (e) { this.hud.toast(e.message, { type: 'error', timeout: 6000 }); }
      },
      onClose: () => this.net.send({ t: 'mediashare_close' }),
      onControl: (playing, position_secs) => this.net.send({ t: 'mediashare_control', playing, position_secs }),
      focusScene: () => this.focusScene(),
    });
    this.gamesUi = new GamesUi(this.stage, {
      onAction: (act, ...args) => this.gameAction(act, ...args),
      focusScene: () => this.focusScene(),
    });

    // Joystick + indikator tombol gerak. Panel WASD + petunjuk bisa
    // disembunyikan (pilihan tersimpan per pengguna); tombol kecilnya
    // selalu ada untuk memunculkan lagi. Joystick tetap tampil.
    this.joyEl = h('div', { class: 'joystick', title: 'Joystick: tarik untuk berjalan (tarik penuh = lari)' }, h('div', { class: 'knob' }));
    const k = (label, dir, extra = '') => h('div', { class: `k ${extra}`, 'data-dir': dir || null }, label);
    this.keysEl = h('div', { class: 'keys glass', title: 'Tombol gerak: WASD atau panah · Shift = lari' },
      k('', null, 'empty'), k('W ↑', 'up'), k('', null, 'empty'),
      k('A ←', 'left'), k('S ↓', 'down'), k('D →', 'right'),
      h('div', { class: 'k shift', 'data-shift': '' }, 'SHIFT · lari'));
    this.keysWrap = h('div', { class: 'keys-wrap' }, this.keysEl,
      h('div', { class: 'hint' }, 'Drag = putar · Scroll = zoom · Klik lantai = jalan · E = duduk/naik · G = lambai · Tombol Ke Meja / Ctrl+D = ke meja sendiri + duduk'));
    this.keysToggle = h('button', {
      class: 'btn small ghost keys-toggle',
      title: 'Sembunyikan/tampilkan panel tombol gerak (WASD)',
      'aria-expanded': 'true',
      onclick: () => { this.setKeysHidden(!this.keysHidden, true); this.focusScene(); },
    }, '⌨️ Sembunyikan');
    this.stage.append(h('div', { class: 'hud hud-bl' }, this.joyEl,
      h('div', { class: 'keys-col' }, this.keysToggle, this.keysWrap)));
    this.initKeysPanel();

    // Arena boxing: klik kiri = pukul, tahan klik kanan = tangkis (J/K di keyboard).
    this.stage.addEventListener('pointerdown', (e) => this.onStagePointer(e, true));
    this.stage.addEventListener('pointerup', (e) => this.onStagePointer(e, false));
    this.stage.addEventListener('pointercancel', (e) => this.onStagePointer(e, false));
    this.canvas.addEventListener('contextmenu', (e) => { if (this.boxing) e.preventDefault(); });
    // Klik pertama membuka suara toa bila browser memblokir autoplay.
    this.stage.addEventListener('pointerdown', (e) => {
      if (e.button === 0 && this.toa && this.toaBlocked) this.resumeToaAudio();
    });
    // Interaksi pertama membuka AudioContext bunyi wave/colek/ketuk
    // (browser melarang suara sebelum ada interaksi pengguna).
    const unlockAudio = () => this.unlockAudio();
    window.addEventListener('pointerdown', unlockAudio);
    window.addEventListener('keydown', unlockAudio);

    this.controls = new Controls({
      canvas: this.canvas,
      joystick: this.joyEl,
      keysEl: this.keysEl,
      onClick: (cx, cy) => this.onCanvasClick(cx, cy),
      onShortcut: (code) => this.onShortcut(code),
      onShortcutUp: (code) => { if ((code === 'KeyK' || code === '*') && this.blocking) this.setBlock(false); },
      onManualMove: () => this.cancelPath(),
    });
  }

  /** Keadaan panel WASD dari localStorage (per pengguna). */
  initKeysPanel() {
    this.keysHidden = false;
    this.keysManual = false; // pengguna pernah memilih sendiri: jangan otomatis
    this.keysMoveSecs = 0;
    try {
      const saved = localStorage.getItem(`hs_keys_hidden_${this.me.id}`);
      if (saved != null) {
        this.keysManual = true;
        this.setKeysHidden(saved === '1');
      }
      this.keysMoveSecs = Number(localStorage.getItem(`hs_keys_move_secs_${this.me.id}`)) || 0;
    } catch { /* localStorage tidak tersedia: panel tetap tampil */ }
  }

  setKeysHidden(hidden, save = false) {
    this.keysHidden = !!hidden;
    if (this.keysWrap) this.keysWrap.classList.toggle('hidden', this.keysHidden);
    if (this.keysToggle) {
      this.keysToggle.textContent = this.keysHidden ? '⌨️ Tombol gerak' : '⌨️ Sembunyikan';
      this.keysToggle.setAttribute('aria-expanded', String(!this.keysHidden));
    }
    if (save) {
      this.keysManual = true;
      try { localStorage.setItem(`hs_keys_hidden_${this.me.id}`, this.keysHidden ? '1' : '0'); } catch { /* abaikan */ }
    }
  }

  /**
   * Sembunyi otomatis sekali saja setelah pengguna terbukti mahir bergerak
   * dengan WASD/panah (total ±90 detik bergerak, terakumulasi antar sesi),
   * dan hanya bila ia belum pernah memilih sendiri. Pilihan manual lewat
   * tombol ⌨️ selalu menang dan mematikan otomatisasi ini.
   */
  trackKeysPractice(dt) {
    if (this.keysHidden || this.keysManual || !this.controls) return;
    const d = this.controls.dirs;
    if (!d.up && !d.down && !d.left && !d.right) return;
    this.keysMoveSecs += dt;
    if (this.keysMoveSecs >= 90) {
      this.setKeysHidden(true, true);
      this.hud.toast('Panel tombol gerak disembunyikan karena kamu sudah mahir. Munculkan lagi lewat tombol ⌨️ Tombol gerak di kiri bawah.', { timeout: 6000 });
      return;
    }
    // Simpan berkala (tiap ±5 detik bergerak), bukan tiap frame.
    if (Math.floor(this.keysMoveSecs) % 5 === 0) {
      try { localStorage.setItem(`hs_keys_move_secs_${this.me.id}`, String(Math.floor(this.keysMoveSecs))); } catch { /* abaikan */ }
    }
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
      userId: this.me.id,
      focusScene: () => this.focusScene(),
      on: {
        mic: () => this.toggleMic(),
        cam: () => this.toggleCam(),
        share: () => this.toggleShare(),
        record: () => this.toggleRecord(),
        lock: () => this.toggleLock(),
        desk: () => this.goHomeDesk(),
        gesture: (k) => this.gesture(k),
        wave: () => this.net.send({ t: 'wave' }),
        emote: (e) => this.net.send({ t: 'emote', emoji: e }),
        dance: () => this.toggleDance(),
        status: (s) => this.net.send({ t: 'status', status: s }),
        avatar: () => this.openAvatar(),
        devices: () => openDeviceSettings(this.media, {
          toast: (m) => this.hud.toast(m),
          onSwitched: () => { this.syncToaSenders(); this.mediaDirty = true; this.applySpeakerToa(); },
          focusScene: () => this.focusScene(),
        }),
        toa: () => this.openToa(),
        mediashare: () => {
          if (!this.space || this.space.kind === 'open') {
            this.hud.toast('Mediashare hanya bisa di dalam ruangan atau meja. Masuk ke space dulu, lalu bagikan.');
            return;
          }
          this.mediashareUi.openForm(this.space.name);
        },
        games: () => this.openGames(),
        admin: () => { try { openAdmin({
          world: this.world,
          claims: this.claims,
          locks: this.locks,
          onRelease: (desk) => this.net.send({ t: 'admin_release', desk }),
          onUnlock: (room) => this.net.send({ t: 'admin_unlock', room }),
          toast: (m) => this.hud.toast(m),
          spaceName: spaceName(),
        }); } catch (e) { this.hud.toast(`Panel admin gagal dibuka: ${e.message}`, { type: 'error', timeout: 8000 }); } },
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
    // Neon nama ruang ikut berubah saat admin mengganti nama.
    onSpaceName((n) => this.office.setBrandName(n));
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
    const jumpable = new Set(world.movement.jumpOver || []);
    this.baseSolids = [...world.walls.map((w) => ({ x: w.x, z: w.z, w: w.w, d: w.d })), ...world.furniture.filter((f) => f.collide).map((f) => ({ x: f.x, z: f.z, w: f.w, d: f.d }))];
    // Penghalang saat tinggi di udara (double jump): tanpa furnitur yang bisa dilompati.
    this.baseHard = [...world.walls.map((w) => ({ x: w.x, z: w.z, w: w.w, d: w.d })), ...world.furniture.filter((f) => f.collide && !jumpable.has(f.type)).map((f) => ({ x: f.x, z: f.z, w: f.w, d: f.d }))];
    const { w: W, d: D } = world.bounds;
    const s = this.sun.shadow.camera;
    s.left = -W * 0.62; s.right = W * 0.62; s.top = D * 0.75; s.bottom = -D * 0.75; s.near = 1; s.far = 120;
    s.updateProjectionMatrix();
    this.sun.position.set(W / 2 - 14, 40, D / 2 + 18);
    this.sun.target.position.set(W / 2, 0, D / 2);
    this.initToolbar(world);
    // Pose duduk mengikuti tinggi kursi di layout baru.
    for (const p of this.players.values()) this.applyPose(p);
    if (first) this.hud.toast(`Selamat datang di ${spaceName()}! Jalan dengan WASD/panah, klik lantai, atau joystick. E untuk duduk/naik kendaraan.`, { timeout: 5000 });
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

  /** Penghalang saat double jump: hanya dinding keras, kaca, dan pintu terkunci. */
  highSolids() {
    const out = (this.baseHard || []).slice();
    const { x, z } = this.pos;
    for (const l of this.locks) {
      const zn = this.zoneById(l.room);
      if (zn && inRect(zn.rect, x, z)) continue;
      for (const d of this.world.doors) if (d.room === l.room && rectDist(d.rect, x, z) > 0) out.push(d.rect);
    }
    return out;
  }

  /** Penghalang lokal yang dipakai gerakan: meja boleh dilewati saat "high". */
  activeSolids() {
    return this.jumpState === 'high' ? this.highSolids() : this.solids();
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
    const av = new Avatar({ avatar: p.avatar, name: p.name, status: p.status, photo: photoUrl(p.photo), bodyImage: bodyAvatarUrl(p.body_avatar), model: modelAvatarUrl(p.model_avatar), flags: { mic: p.mic, cam: p.cam, screen: p.screen, rec: p.recording },
      onModelError: (msg) => { if (this.me && p.id === this.me.id) this.hud.toast(msg, { type: 'error', timeout: 6000 }); } });
    av.root.position.set(p.x, this.groundY(p.x, p.z), p.z);
    av.root.rotation.y = p.ry;
    av.dancing = p.dancing;
    this.scene.add(av.root);
    const rec = {
      id: p.id, name: p.name, status: p.status, avatar: p.avatar, isAdmin: p.is_admin, photo: p.photo,
      flags, seat: p.seat, vehicle: p.vehicle, bodyAvatar: p.body_avatar, modelAvatar: p.model_avatar,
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
    p.av.root.position.set(x, this.groundY(x, z), z);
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
      checkVersionNow(); // server mungkin baru di-deploy saat koneksi putus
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
        this.knownSpaceName = m.space_name;
        setSpaceName(m.space_name);
        for (const id of [...this.players.keys()]) this.removePlayer(id);
        this.claims = m.claims;
        this.locks = m.locks || [];
        this.vehicleList = m.vehicles || [];
        this.vehicles.setAll(this.vehicleList);
        this.fighters = new Map((m.boxing || []).map((f) => [f.id, f]));
        this.applyBoxing();
        this.setToa(m.toa || null);
        if (!this.world || JSON.stringify(this.world) !== JSON.stringify(m.world)) this.setWorld(m.world);
        this.office.setLocks(this.locks);
        for (const p of m.players) this.addPlayer(p);
        const mine = this.players.get(m.you);
        this.pos = { x: mine.x, z: mine.z };
        this.status = mine.status;
        this.seat = mine.seat || null;
        this.vehicle = mine.vehicle || null;
        // Sambungan baru = state gerak baru: jangan bawa permintaan berdiri atau
        // jalur klik dari sambungan lama (posisi sudah dipindah server).
        this.standRequested = false;
        this.afterStand = null;
        this.cancelPath();
        this.jumpState = 'ground';
        this.airSolids = null;
        this.blockSent = false;
        this.blocking = false;
        this.boxing = false;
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
        if (this.toa) this.syncToa();
        break;
      case 'leave': {
        const p = this.players.get(m.id);
        if (p) this.panel.addSystem(`${p.name} keluar`);
        this.removePlayer(m.id);
        if (this.toa) this.syncToa();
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
        if (this.toa) this.syncToa();
        break;
      }
      case 'rtc':
        if (m.data && m.data.toa) this.onToaSignal(m.from, m.data);
        else this.media.onSignal(m.from, m.data);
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
        // Pengumum menyalakan/mematikan mic saat toa aktif: status toa ikut berubah.
        if (this.toa && m.id === this.toa.id) {
          this.toa.mic = m.mic;
          this.toaUi.set(this.toa, { mine: this.toa.id === this.me.id, isAdmin: !!this.me.is_admin, endAt: this.toaEndAt });
          this.syncToa();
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
        // Penerima wave (server: hanya space yang sama) dapat popup pojok
        // kiri bawah + bunyi "ting" lembut. Wave bagian dari colek tidak
        // dobel: popup/bunyinya lewat pesan poke di bawah.
        if (p && m.id !== this.me.id && !m.poke) {
          this.hud.notify(`👋 ${p.name} melambai padamu`, { kind: 'wave' });
          this.panel.addSystem(`${p.name} melambai`);
          this.playWaveSound();
        }
        break;
      }
      case 'poke': {
        const target = this.players.get(m.to);
        if (target) target.av.pokeMark(this.now());
        if (m.to === this.me.id) {
          // Penerima colek TIDAK jalan: popup + bunyi dua nada saja.
          // Pengirimnya yang menyamperin (kecuali terhalang, lihat
          // pokeBlockReason) — teks popup mengikuti itu supaya jujur.
          const sender = this.players.get(m.from);
          const willCome = sender && !sender.vehicle
            && !this.pokeBlockReason(this.players.get(this.me.id) || { id: this.me.id, x: this.pos.x, z: this.pos.z }, sender.x, sender.z)
            && !inAnnounceRect(this.world && this.world.announceSpot, sender.x, sender.z)
            && !(this.toa && this.toa.id === m.from);
          this.hud.notify(willCome
            ? `👉 ${m.name} mencolekmu — dia menyamperin kamu…`
            : `👉 ${m.name} mencolekmu`, { kind: 'poke', timeout: 5500 });
          this.panel.addSystem(`${m.name} mencolekmu`);
          this.playPokeSound();
        } else if (m.from === this.me.id) {
          // Gema dari server = colek diterima (bukan kena cooldown):
          // pengirim berjalan otomatis ke dekat penerima.
          this.goToPokeTarget(m.to, target ? target.name : 'dia');
        }
        break;
      }
      case 'gesture': {
        const p = this.players.get(m.id);
        if (p) p.av.gesture(m.kind, this.now());
        if (m.id === this.me.id && this.dancing) { this.dancing = false; this.toolbar.setDancing(false); }
        break;
      }
      case 'jump': {
        const p = this.players.get(m.id);
        if (!p) break;
        if (m.id === this.me.id) {
          // Server menerima: double jump = ketinggian tinggi (meja bisa dilewati).
          const n = m.n === 2 ? 2 : 1;
          this.jumpState = n === 2 ? 'high' : 'air';
          this.jumpEndsAt = this.now() + (n === 2 ? 0.8 : 0.6);
          this.airSolids = null;
        }
        p.av.jump(m.n, this.now());
        break;
      }      case 'boxing': {
        const prev = this.fighters;
        this.fighters = new Map(m.fighters.map((f) => [f.id, f]));
        this.applyBoxing();
        const was = prev.get(this.me.id);
        const me = this.fighters.get(this.me.id);
        if (me && me.ko && !(was && was.ko)) {
          this.dancing = false;
          this.toolbar && this.toolbar.setDancing(false);
          this.setBlock(false);
        }
        break;
      }
      case 'punch': {
        const p = this.players.get(m.id);
        const t = m.target != null ? this.players.get(m.target) : null;
        const now = this.now();
        if (m.id === this.me.id) this.lastPunchAt = now;
        if (p) p.av.punch(now);
        if (t) t.av.hit(now, m.blocked);
        // Tangkisan yang ditangkis server lepas (server juga melakukannya).
        if (m.target === this.me.id && this.blocking) this.setBlock(false);
        break;
      }
      case 'toa':
        this.setToa(m.toa);
        break;
      case 'games':
        this.onGames(m.zone, m.sessions);
        break;
      case 'mediashare': {
        const zone = m.share ? this.zoneById(m.share.zone) : null;
        this.mediashareUi.set(m.share, {
          meId: this.me.id, isAdmin: !!this.me.is_admin,
          zoneName: zone ? zone.name : (this.space ? this.space.name : ''),
        });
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
      case 'body_avatar': {
        const p = this.players.get(m.id);
        if (p) { p.bodyAvatar = m.body_avatar; p.av.setBodyImage(bodyAvatarUrl(m.body_avatar)); }
        if (m.id === this.me.id) this.me.body_avatar = m.body_avatar;
        break;
      }
      case 'model_avatar': {
        const p = this.players.get(m.id);
        if (p) { p.modelAvatar = m.model_avatar; p.av.setModel(modelAvatarUrl(m.model_avatar)); }
        if (m.id === this.me.id) this.me.model_avatar = m.model_avatar;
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
      case 'space_name':
        // Admin mengganti nama ruang: berlaku langsung (judul tab, header, neon, toa, rekaman).
        if (m.name !== this.knownSpaceName) this.hud.toast(`Nama ruang sekarang: ${m.name}`);
        this.knownSpaceName = m.name;
        setSpaceName(m.name);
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
        id: p.id, name: p.name, status: p.status, avatar: p.avatar, isAdmin: p.isAdmin, photo: p.photo,
        where: z ? z.name : KIND_LABEL.open,
        connected: this.peers.has(p.id), isMe: p.id === this.me.id, desk: deskName.get(p.id),
        media: [f.mic ? '🎙️' : '🔇', f.cam ? '📷' : '', f.screen ? '🖥️' : '', f.recording ? '🔴' : ''].join(''),
      };
    }).sort((a, b) => a.name.localeCompare(b.name));
    this.panel.setPeople(list);
    this.updateSpaceUi();
  }

  /** Popup profil orang lain (klik avatar di map / nama di panel Orang). */
  openProfile(id) {
    const p = this.players.get(id);
    if (!p || id === this.me.id) return;
    const z = this.zoneAt(p.x, p.z);
    const claim = this.claims.find((c) => c.owner === id);
    const deskZone = claim ? this.zoneById(claim.desk) : null;
    this.profilePop.open({
      id: p.id, name: p.name, status: p.status, isAdmin: p.isAdmin,
      where: z ? z.name : KIND_LABEL.open,
      desk: deskZone ? deskZone.name : null,
      connected: this.peers.has(id),
      photoUrl: photoUrl(p.photo),
    });
  }

  // ---------- Aksi ----------

  onShortcut(code, ev) {
    switch (code) {
      case 'Ctrl+KeyD': this.goHomeDesk(); return true;
      case 'KeyG': this.net.send({ t: 'wave' }); return true;
      case 'KeyZ': this.toggleDance(); return true;
      case 'KeyC': this.doAction('claim'); return true;
      case 'KeyK': if (this.fighting) { this.setBlock(true); return true; } this.doAction('knock'); return true;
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
      case 'Space': this.jump(); return true;
      case 'KeyT': this.openToa(); return true;
      case 'KeyJ': if (this.fighting) { this.punch(); return true; } return false;
      case 'Enter': {
        // Sedang main: Enter = TEKAN (Duel Refleks) / lempar dadu (Ular Tangga), bukan membuka chat.
        const sess = this.games && this.games.sessions.find((x) => x.id === this.games.mine);
        if (sess && sess.kind === 'party' && (sess.phase === 'ready' || sess.phase === 'go')) { this.gameAction('react'); return true; }
        if (sess && sess.kind === 'board' && sess.phase === 'playing' && sess.turn === this.me.id) { this.gameAction('roll'); return true; }
        this.panel.focusChat();
        return true;
      }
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

  // ---------- Tahap 3: loncat ----------

  jump() {
    if (!this.world || !this.players.has(this.me.id)) return;
    if (this.seat) { this.requestStand(); return; }
    if (this.jumpState === 'ground') {
      // Optimistis: animasi langsung jalan; server memvalidasi dan mengirim `jump`.
      this.jumpState = 'air';
      this.jumpEndsAt = this.now() + 0.6;
      this.players.get(this.me.id)?.av.jump(1, this.now());
      this.net.send({ t: 'jump', n: 1 });
    } else if (this.jumpState === 'air') {
      this.jumpState = 'high';
      this.jumpEndsAt = this.now() + 0.8;
      this.airSolids = null;
      this.players.get(this.me.id)?.av.jump(2, this.now());
      this.net.send({ t: 'jump', n: 2 });
    }
  }

  /** Kedalaman angkat avatar (0 di darat) untuk avatar lokal. */
  localJumpDepth(now) {
    const j = this.players.get(this.me.id)?.av.jumpState;
    return j ? j.peak : 0;
  }

  setJumpState(state) {
    this.jumpState = state;
    this.players.get(this.me.id)?.av.syncJump(state);
    if (state === 'ground') this.airSolids = null;
  }
  /** Mendarat: bila di posisi terlarang (di atas meja / meja tertutup orang lain), cari titik bebas terdekat. */
  land() {
    const prevState = this.jumpState;
    if (prevState === 'ground') return;
    this.jumpState = 'ground';
    this.players.get(this.me.id)?.av.syncJump('ground');
    this.airSolids = null;
    const { x, z } = this.pos;
    if (!this.landingBad(x, z)) return;
    const p = this.nearestLanding(x, z);
    if (p) {
      this.snapPlayer(this.players.get(this.me.id), p[0], p[1], this.ry);
      this.lastJumpLand = true;
    }
  }

  /** Titik ini tidak boleh jadi tempat mendarat: di dalam benda padat atau meja tertutup orang lain. */
  landingBad(x, z) {
    const mp = this.moveParams();
    if (blockedAt(this.baseSolids, x, z, mp.radius - 0.05, this.world.bounds)) return true;
    return this.claims.some((c) => {
      if (!c.closed || c.owner === this.me.id) return false;
      const zn = this.zoneById(c.desk);
      return !!zn && inRect(zn.rect, x, z);
    });
  }

  /** Titik bebas terdekat yang bisa dicapai lurus dengan ketinggian saat ini. */
  nearestLanding(x, z) {
    const mp = this.moveParams();
    const rad = mp.radius;
    const bounds = this.world.bounds;
    const doors = this.locks
      .filter((l) => { const zn = this.zoneById(l.room); return zn && !inRect(zn.rect, x, z); })
      .flatMap((l) => this.world.doors.filter((d) => d.room === l.room).map((d) => d.rect));
    for (let r = 0.15; r <= 6; r += 0.15) {
      const n = Math.max(12, Math.ceil(r * 12));
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2;
        const cx = x + r * Math.cos(a), cz = z + r * Math.sin(a);
        if (blockedAt(this.baseSolids, cx, cz, rad - 0.05, bounds)) continue;
        if (blockedAt(doors, cx, cz, rad - 0.05, bounds)) continue;
        if (this.landingBad(cx, cz)) continue;
        return [cx, cz];
      }
    }
    return null;
  }

  // ---------- Tahap 3: boxing ----------

  get fighting() {
    return this.boxing && this.jumpState === 'ground';
  }

  /** kamu ada di arena? */
  inArena() {
    const z = this.zoneAt(this.pos.x, this.pos.z);
    return !!(z && z.arena);
  }

  applyBoxing() {
    const myId = this.me.id;
    const prev = this.boxing;
    this.boxing = this.inArena();
    for (const p of this.players.values()) {
      const f = this.fighters.get(p.id) || null;
      p.av.setBoxing(f);
    }
    const me = this.players.get(myId);
    if (me) me.boxing = this.fighters.get(myId) || null;
    const mine = this.fighters.get(myId);
    if (!prev && this.boxing) this.hud.toast('🥊 Masuk arena! Klik kiri / J = pukul, tahan klik kanan / K = tangkis.');
    if (prev && !this.boxing) {
      if (this.hud) this.hud.toast('Keluar arena — HP pulih, mode boxing mati.');
    }
    if (mine && mine.ko && this.blocking) this.setBlock(false);
    this.setPointerStates();
    // Indikator arena di toolbar.
    if (this.toolbar) this.toolbar.setBoxing(this.boxing);
  }

  /** State pointer aktif (punch hover) + blok. */
  setPointerStates() {
    const on = this.boxing;
    if (this.canvas) this.canvas.classList.toggle('boxing', on);
    if (!on && this.blocking) this.setBlock(false);
  }

  punch() {
    if (!this.boxing) return;
    const now = this.now();
    if (now - this.lastPunchAt < PUNCH_MSG_GAP) return;
    if (this.fighters.get(this.me.id)?.ko) return;
    this.lastPunchAt = now;
    this.players.get(this.me.id)?.av.punch(now);
    this.net.send({ t: 'punch', ry: this.ry });
  }

  setBlock(on) {
    if (!this.boxing) return;
    if (on && this.fighters.get(this.me.id)?.ko) return;
    if (this.blocking === on) return;
    this.blocking = on;
    this.players.get(this.me.id)?.av.block(on);
    this.net.send({ t: 'block', on });
    this.stage.classList.toggle('blocking', on);
  }
  onStagePointer(e, down) {
    if (!this.boxing) return;
    if (e.target && e.target.closest && e.target.closest('.panel, .toolbar, .toa, .game-panel, .modal-wrap, button, input, .toast')) return;
    if (e.button === 0) {
      if (!down) return;
      if (e.target === this.canvas || (e.target.closest && e.target.closest('.stage'))) {
        this.punch();
        // Pukulan lewat klik jangan memicu klik-lantai.
        if (this._clickLock !== undefined) this._clickLock = true;
      }
    } else if (e.button === 2) {
      e.preventDefault();
      this.setBlock(down);
    }
  }

  // ---------- Tahap 3: toa ----------

  /** Sisa cooldown toa milikmu (detik, dibulatkan ke atas; 0 = siap). */
  toaWait() {
    return Math.max(0, Math.ceil(this.toaLastAt + TOA_COOLDOWN_UI - this.now()));
  }

  openToa() {
    if (this.toa) {
      // Tombol Toa / T saat toa-mu menyala = berhenti (sama dengan tombol ⏹ Berhenti di banner).
      if (this.toa.id === this.me.id) {
        this.stopToa();
        const wait = this.toaWait();
        this.hud.toast(wait > 0 ? `Toa dihentikan. Toa bisa dipakai lagi ${wait} detik lagi.` : 'Toa dihentikan.');
        return;
      }
      this.hud.toast(`${this.toa.name} sedang memakai toa. Tunggu sampai selesai.`);
      return;
    }
    const wait = this.toaWait();
    if (wait > 0) { this.hud.toast(`Toa bisa dipakai lagi ${wait} detik lagi.`); return; }
    this.gamesUi.close();
    // Cooldown dicatat saat server mengonfirmasi toa menyala (setToa), bukan saat
    // mengirim: toa yang ditolak server tidak memicu cooldown palsu di klien.
    this.toaUi.openCompose((text) => this.net.send({ t: 'toa', text }));
  }

  /** Pengumuman suara dari podium Area Presentasi: nyalakan mic dulu bila mati. */
  async startAnnounce() {
    if (this.toa) {
      this.hud.toast(this.toa.id === this.me.id ? 'Pengumumanmu masih menyala.' : `${this.toa.name} sedang mengumumkan. Tunggu sampai selesai.`);
      return;
    }
    const wait = this.toaWait();
    if (wait > 0) { this.hud.toast(`Pengumuman bisa dipakai lagi ${wait} detik lagi.`); return; }
    if (!this.media.mic) {
      await this.toggleMic();
      if (!this.media.mic) return; // izin ditolak / gagal: pesan sudah tampil
    }
    this.net.send({ t: 'announce' });
  }

  inAnnounceSpot() {
    return inAnnounceRect(this.world && this.world.announceSpot, this.pos.x, this.pos.z);
  }

  /** Tinggi permukaan di titik ini: di atas podium avatar naik setinggi podium. */
  groundY(x, z) {
    const spot = this.world && this.world.announceSpot;
    return inAnnounceRect(spot, x, z) ? (spot.height || 0.37) : 0;
  }

  stopToa() {
    if (!this.toa) return;
    this.net.send({ t: 'toa_stop' });
  }

  /** ToaView dari server (atau null). */
  setToa(toa) {
    this.toa = toa || null;
    if (toa) {
      this.toaEndAt = this.now() + (toa.secs_left || 0);
      // Toa-mu menyala: cooldown server dihitung sejak toa dimulai.
      if (toa.id === this.me.id) this.toaLastAt = this.now() - Math.max(0, TOA_MAX_SECS_UI - (toa.secs_left || 0));
      this.gamesUi.close();
    } else {
      // Toa berhenti: tutup semua koneksi audio & banner, volume normal lagi.
      this.media.setDuck(false);
      this.closeToaConn();
      this.closeToaConns();
      this.toaBlocked = false;
      this.toaUi.set(null);
      this.updateToaButton();
      return;
    }
    this.toaUi.set(this.toa, {
      mine: toa.id === this.me.id,
      isAdmin: !!this.me.is_admin,
      endAt: this.toaEndAt,
    });
    this.updateToaButton();
    // Pengumuman di atas percakapan space (tidak diputus, hanya diturunkan).
    this.media.setDuck(toa.id !== this.me.id && !!toa.mic, toa.id);
    if (this.toaEl) this.toaEl.volume = 1;
    this.syncToa();
  }

  /** Tombol Toa: menyala / "Berhenti" (toa-mu) / hitung mundur cooldown. */
  updateToaButton() {
    if (!this.toolbar) return;
    this.toolbar.setToa({ active: !!this.toa, mine: !!(this.toa && this.toa.id === this.me.id), wait: this.toa ? 0 : this.toaWait() });
  }

  /**
   * Koneksi audio toa (satu arah, pengumum → semua orang). Pengumum yang
   * selalu membuat offer ke tiap pendengar yang belum terhubung dengannya lewat
   * space; pendengar hanya menjawab. Jadi tidak ada tabrakan negosiasi.
   */
  syncToa() {
    const t = this.toa;
    if (!t || !t.mic || typeof RTCPeerConnection === 'undefined') {
      this.closeToaConn();
      this.closeToaConns();
      return;
    }
    if (t.id !== this.me.id) return; // pendengar: menunggu offer dari pengumum
    const want = new Set([...this.players.keys()].filter((id) => id !== this.me.id && !this.peers.has(id)));
    for (const id of [...this.toaConns.keys()]) {
      if (want.has(id)) continue;
      const c = this.toaConns.get(id);
      c.pc.onnegotiationneeded = c.pc.onicecandidate = null;
      try { c.pc.close(); } catch { /* abaikan */ }
      this.toaConns.delete(id);
      this.toaSenders.delete(id);
    }
    for (const id of want) if (!this.toaConns.has(id)) this.openToaOfferer(id);
    this.syncToaSenders();
  }

  /** Pengumum: mic berganti → perbarui track yang dikirim ke tiap pendengar. */
  syncToaSenders() {
    for (const [peer, conn] of this.toaConns) {
      const sender = this.toaSenders.get(peer);
      if (sender) sender.replaceTrack(this.media.mic || null).catch(() => {});
      else if (this.media.mic) {
        try { this.toaSenders.set(peer, conn.pc.addTrack(this.media.mic, this.toaCarrier())); } catch { /* abaikan */ }
      }
    }
  }

  toaCarrier() {
    if (!this._toaCarrier) this._toaCarrier = new MediaStream();
    return this._toaCarrier;
  }

  /** Speaker pilihan juga berlaku untuk suara pengumuman. */
  applySpeakerToa() {
    if (this.toaEl && this.toaEl.setSinkId) {
      this.toaEl.setSinkId(this.media.speakerId || '').catch(() => {});
    }
  }

  playToaAudio(stream) {
    let el = this.toaEl;
    if (!el) {
      el = document.createElement('audio');
      el.autoplay = true;
      el.dataset.toa = '1';
      document.body.append(el);
      this.toaEl = el;
    }
    el.srcObject = stream;
    this.applySpeakerToa();
    el.play().catch(() => {
      this.toaBlocked = true;
      this.toaUi.set(this.toa, { mine: this.toa && this.toa.id === this.me.id, isAdmin: !!this.me.is_admin, endAt: this.toaEndAt, blocked: true });
    });
    this.toaBlocked = false;
  }

  async resumeToaAudio() {
    this.toaBlocked = false;
    this.toaUi.set(this.toa, { mine: this.toa && this.toa.id === this.me.id, isAdmin: !!this.me.is_admin, endAt: this.toaEndAt });
    if (this.toaEl) {
      try { await this.toaEl.play(); } catch { this.toaBlocked = true; }
    }
  }

  closeToaConn() {
    const c = this.toaConn;
    if (!c) return;
    c.pc.onnegotiationneeded = c.pc.onicecandidate = c.pc.ontrack = c.pc.onconnectionstatechange = null;
    try { c.pc.close(); } catch { /* abaikan */ }
    this.toaConn = null;
    this.toaSenders.delete(c.peer);
    if (this.toaEl) { this.toaEl.srcObject = null; }
  }

  teardownToa() {
    this.closeToaConn();
    this.closeToaConns();
    this.toaBlocked = false;
    this.toaUi.set(null);
  }

  async onToaSignal(from, data) {
    const t = this.toa;
    if (!t || from === this.me.id || typeof RTCPeerConnection === 'undefined') return;
    if (t.id === this.me.id) {
      // Pengumum: jawaban / ICE dari pendengar.
      const conn = this.toaConns.get(from);
      if (!conn) return;
      try {
        if (data.description && data.description.type === 'answer') await conn.pc.setRemoteDescription(data.description);
        else if (data.candidate) await conn.pc.addIceCandidate(data.candidate).catch(() => {});
      } catch (e) { console.warn('toa sinyal', e); }
      return;
    }
    // Pendengar: hanya dari pengumum yang sedang aktif.
    if (from !== t.id) return;
    try {
      if (data.description && data.description.type === 'offer') {
        if (!this.toaConn || this.toaConn.peer !== from) {
          this.closeToaConn();
          const pc = new RTCPeerConnection({ iceServers: this.media.iceServers });
          pc.onicecandidate = ({ candidate }) => { if (candidate) this.net.send({ t: 'rtc', to: from, data: { toa: true, candidate } }); };
          pc.ontrack = (e) => {
            if (e.track.kind !== 'audio') return;
            this.playToaAudio(e.streams[0] || new MediaStream([e.track]));
          };
          this.toaConn = { peer: from, pc };
        }
        const pc = this.toaConn.pc;
        await pc.setRemoteDescription(data.description);
        await pc.setLocalDescription();
        this.net.send({ t: 'rtc', to: from, data: { toa: true, description: pc.localDescription } });
      } else if (data.candidate && this.toaConn) {
        await this.toaConn.pc.addIceCandidate(data.candidate).catch(() => {});
      }
    } catch (e) { console.warn('toa sinyal', e); }
  }

  /** Pengumum membuat koneksi (offer) ke satu pendengar. */
  openToaOfferer(peer) {
    const pc = new RTCPeerConnection({ iceServers: this.media.iceServers });
    const conn = { peer, pc };
    pc.onnegotiationneeded = async () => {
      try {
        await pc.setLocalDescription();
        this.net.send({ t: 'rtc', to: peer, data: { toa: true, description: pc.localDescription } });
      } catch (e) { console.warn('toa negosiasi', e); }
    };
    pc.onicecandidate = ({ candidate }) => { if (candidate) this.net.send({ t: 'rtc', to: peer, data: { toa: true, candidate } }); };
    this.toaConns.set(peer, conn);
    if (this.media.mic) {
      try { this.toaSenders.set(peer, pc.addTrack(this.media.mic, this.toaCarrier())); } catch { /* abaikan */ }
    }
    return conn;
  }

  closeToaConns() {
    for (const c of this.toaConns.values()) {
      c.pc.onnegotiationneeded = c.pc.onicecandidate = c.pc.ontrack = c.pc.onconnectionstatechange = null;
      try { c.pc.close(); } catch { /* abaikan */ }
      this.toaSenders.delete(c.peer);
    }
    this.toaConns.clear();
  }

  // ---------- Tahap 3: game ----------

  openGames() {
    this.gamesUi.toggle({ ...this.games, me: this.me.id, isAdmin: this.me.is_admin });
    this.focusScene();
  }

  gameAction(act, ...args) {
    switch (act) {
      case 'create': this.net.send({ t: 'game_create', kind: args[0] }); break;
      case 'join': this.net.send({ t: 'game_join', session: args[0] }); break;
      case 'leave': this.net.send({ t: 'game_leave' }); break;
      case 'start': this.net.send({ t: 'game_start' }); break;
      case 'roll': this.net.send({ t: 'game_roll' }); break;
      case 'react': this.net.send({ t: 'game_react' }); break;
      default: break;
    }
    this.focusScene();
  }

  onGames(zone, sessions) {
    this.games = { zone, sessions: sessions || [], mine: null };
    const myId = this.me.id;
    for (const s of this.games.sessions) {
      if (s.players.some((p) => p.id === myId)) { this.games.mine = s.id; break; }
    }
    this.gamesUi.update({ ...this.games, me: myId, isAdmin: this.me.is_admin });
    this.gamesDirty = true;
  }

  /** E: berdiri / turun / duduk di kursi terdekat / naik kendaraan terdekat. */
  interact() {    if (this.seat) { this.requestStand(); return; }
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
    // Permintaan yang belum dijawab dalam 1,5 detik (pesan hilang saat koneksi
    // tersambung ulang, dsb.) boleh dikirim ulang. Dulu bendera ini bisa macet
    // selamanya: klien merasa duduk, semua input gerak diabaikan sampai reload.
    const now = this.now();
    if (this.standRequested && now - this.standRequestedAt < 1.5) return;
    this.standRequested = true;
    this.standRequestedAt = now;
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
    // Kotak HP boxing saat di arena.
    const f = this.fighters.get(this.me.id);
    if (f) out.push({ kind: 'boxing', hp: f.hp, wins: f.wins, ko: f.ko, arenaName: (this.zoneAt(x, pz) || {}).name || 'Arena Boxing' });
    for (const s of this.games.sessions) {
      if (!s.players.some((p) => p.id === this.me.id)) continue;
      out.push({ kind: 'games', sid: s.id, phase: s.phase, turn: s.turn === this.me.id, kindGame: s.kind });
      break;
    }
    const spot = this.world.announceSpot;
    if (inAnnounceRect(spot, x, pz)) {
      out.push({
        kind: 'announce', label: spot.label,
        active: !!this.toa, mine: !!(this.toa && this.toa.id === this.me.id),
        byName: this.toa ? this.toa.name : '', wait: this.toa ? 0 : this.toaWait(),
      });
    }
    if (this.vehicle) return [{ kind: 'driving', vehicle: this.vehicleKind(this.vehicle) }, ...out];
    if (this.seat) out.push({ kind: 'seated' });
    const z = this.zoneAt(x, pz);
    if (z && z.games && this.games.zone !== z.id) {
      // Di Sudut Game tapi daftar sesi belum datang (mis. baru reconnect).
      out.push({ kind: 'games', sid: null });
    }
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
      case 'games': this.openGames(); break;
      case 'announce': this.startAnnounce(); break;
      case 'announce-stop': this.stopToa(); break;
      default: break;
    }
    this.focusScene();
  }

  // ---------- Media ----------

  /**
   * Jalankan permintaan perangkat (mic/kamera/layar) dengan umpan balik:
   * tombol berstatus "menunggu", pesan bila izin lama tidak dijawab, dan pesan
   * galat yang jelas bila gagal. Tombol kembali seperti semula setelahnya.
   */
  async requestMedia(kind, task) {
    const name = MEDIA_NAME[kind];
    if (this.mediaPending[kind]) {
      this.hud.toast(`Masih menunggu izin ${name} dari browser — jawab pertanyaan izin di bilah alamat${kind === 'share' ? ' atau pilih layar di jendela berbagi' : ''}.`);
      return;
    }
    this.mediaPending[kind] = true;
    this.mediaDirty = true;
    const hint = setTimeout(() => {
      this.hud.toast(kind === 'share'
        ? 'Pilih layar, jendela, atau tab yang mau dibagikan di jendela browser…'
        : `Menunggu izin ${name}… Jawab pertanyaan izin di bilah alamat browser.`, { timeout: 6000 });
    }, MEDIA_HINT_MS);
    const giveUp = setTimeout(() => {
      this.mediaPending[kind] = false;
      this.mediaDirty = true;
      this.hud.toast(`Browser belum menjawab permintaan ${name}. Cek ikon izin di bilah alamat, lalu coba lagi.`, { type: 'error', timeout: 8000 });
    }, MEDIA_GIVE_UP_MS);
    try {
      await task();
    } catch (e) {
      const msg = mediaError(e, kind);
      // Membatalkan pemilihan layar adalah pilihan pengguna: info biasa, bukan galat.
      this.hud.toast(msg, { type: msg === 'Berbagi layar dibatalkan.' ? '' : 'error', timeout: 7000 });
    } finally {
      clearTimeout(hint);
      clearTimeout(giveUp);
      this.mediaPending[kind] = false;
      this.mediaDirty = true;
    }
  }

  async toggleMic() {
    if (this.media.mic) {
      await this.media.setMic(false);
      this.net.send({ t: 'media', mic: false, cam: !!this.media.cam });
      this.mediaDirty = true;
      return;
    }
    await this.requestMedia('mic', async () => {
      await this.media.setMic(true);
      this.net.send({ t: 'media', mic: !!this.media.mic, cam: !!this.media.cam });
      if (this.media.mic && !this.peers.size) this.hud.toast('Mic aktif. Suaramu hanya terdengar oleh orang di space yang sama.');
    });
  }

  async toggleCam() {
    if (this.media.cam) {
      await this.media.setCam(false);
      this.net.send({ t: 'media', mic: !!this.media.mic, cam: false });
      this.mediaDirty = true;
      return;
    }
    await this.requestMedia('cam', async () => {
      await this.media.setCam(true);
      this.net.send({ t: 'media', mic: !!this.media.mic, cam: !!this.media.cam });
    });
  }

  async toggleShare() {
    if (this.media.screen) {
      this.media.stopShare();
      this.pendingShare = false;
      this.net.send({ t: 'share', on: false });
      this.mediaDirty = true;
      return;
    }
    const other = [...this.peers].map((id) => this.players.get(id)).find((p) => p && p.flags.screen);
    if (other) {
      this.hud.toast(`${other.name} sedang berbagi layar di space ini — satu presenter per space.`, { type: 'error' });
      return;
    }
    await this.requestMedia('share', async () => {
      const sid = await this.media.startShare(() => { this.pendingShare = false; this.net.send({ t: 'share', on: false }); });
      this.pendingShare = true;
      this.net.send({ t: 'share', on: true, stream: sid });
    });
  }

  toggleRecord() {
    if (this.recorder) { this.stopRecording(true); return; }
    if (!this.media?.screen) { this.hud.toast('Hanya presenter yang sedang berbagi layar yang bisa merekam.', { type: 'error' }); return; }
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
    const name = `${spaceSlug()}-rekaman-${slug}-${stamp}.webm`;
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
      this.toolbar.setMedia({ mic: !!this.media.mic, cam: !!this.media.cam, screen: !!this.media.screen, rec: !!this.recorder, recSecs: this.recorder ? this.recorder.seconds : null, pending: this.mediaPending });
      const z = this.zoneAt(this.pos.x, this.pos.z);
      const lockable = !!(z && z.kind === 'room' && z.lockable);
      this.toolbar.setLock({ available: lockable, locked: lockable && this.locks.some((l) => l.room === z.id) });
    }
  }

  /** AudioContext bunyi notifikasi; dibuat/dilanjutkan setelah interaksi. */
  unlockAudio() {
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      const ac = this.audio || (this.audio = new AC());
      if (ac.state === 'suspended') ac.resume().catch(() => {});
      return ac;
    } catch { return null; }
  }

  /** Bunyi oscillator murni (tanpa file eksternal): [freq, jeda, durasi, volume, tipe?]. */
  playNotes(notes) {
    const ac = this.unlockAudio();
    if (!ac) return;
    const start = () => {
      const t0 = ac.currentTime + 0.01;
      for (const [freq, delay, dur, vol, type] of notes) {
        const o = ac.createOscillator();
        const g = ac.createGain();
        o.type = type || 'sine';
        o.frequency.value = freq;
        g.gain.setValueAtTime(0.0001, t0 + delay);
        g.gain.exponentialRampToValueAtTime(vol, t0 + delay + 0.015);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + delay + dur);
        o.connect(g).connect(ac.destination);
        o.start(t0 + delay);
        o.stop(t0 + delay + dur + 0.05);
      }
    };
    if (ac.state === 'suspended') ac.resume().then(start).catch(() => {});
    else start();
  }

  /** Wave: "ting" lembut satu nada. */
  playWaveSound() { this.playNotes([[1046.5, 0, 0.35, 0.07]]); }

  /** Colek: dua nada, lebih menonjol tapi tetap sopan. */
  playPokeSound() { this.playNotes([[783.99, 0, 0.16, 0.13], [1046.5, 0.15, 0.3, 0.15]]); }

  playKnock() {
    this.playNotes([[180, 0, 0.13, 0.4, 'triangle'], [180, 0.18, 0.13, 0.4, 'triangle']]);
  }

  async openAvatar() {
    openAvatarEditor(this.me.avatar, {
      onSave: async (avatar) => {
        const r = await api('PUT', '/api/me/avatar', { avatar });
        this.me.avatar = r.avatar;
        this.hud.toast('Avatar tersimpan.');
      },
      onClose: () => this.focusScene(),
      onEmail: () => this.openEmail(),
      email: this.me.email,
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
      body: {
        url: bodyAvatarUrl(this.me.body_avatar),
        upload: async (file) => {
          if (file.size > 4 * 1024 * 1024) throw new Error('Gambar avatar badan terlalu besar: maksimal 4 MB.');
          const res = await fetch('/api/me/body-avatar', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': file.type || 'application/octet-stream' }, body: file });
          const data = await res.json().catch(() => null);
          if (!res.ok) throw new Error((data && data.error) || `Gagal mengunggah (${res.status})`);
          this.me.body_avatar = data.body_avatar;
          this.hud.toast('Avatar badan tersimpan — badanmu sekarang dari gambar itu.');
          return bodyAvatarUrl(data.body_avatar);
        },
        remove: async () => {
          await api('DELETE', '/api/me/body-avatar');
          this.me.body_avatar = null;
          this.hud.toast('Avatar badan dihapus — kembali ke avatar bawaan.');
        },
      },
      model: {
        url: modelAvatarUrl(this.me.model_avatar),
        upload: async (file) => {
          const res = await fetch('/api/me/model-avatar', { method: 'POST', credentials: 'same-origin',
            headers: { 'Content-Type': 'application/octet-stream', 'X-File-Name': encodeURIComponent(file.name) }, body: file });
          const data = await res.json().catch(() => null);
          if (!res.ok) throw new Error((data && data.error) || `Gagal mengunggah (${res.status})`);
          this.me.model_avatar = data.model_avatar;
          const info = `Model tersimpan: ${fmtMB(data.original_bytes)} → ${fmtMB(data.stored_bytes)} setelah optimasi server (${Number(data.triangles).toLocaleString('id-ID')} segitiga${data.textures_resized ? `, ${data.textures_resized} tekstur diperkecil` : ''}).`;
          this.hud.toast('Avatar 3D tersimpan — badanmu sekarang model itu.');
          return { url: modelAvatarUrl(data.model_avatar), info };
        },
        remove: async () => {
          await api('DELETE', '/api/me/model-avatar');
          this.me.model_avatar = null;
          this.hud.toast('Avatar 3D dihapus — kembali ke avatar bawaan/gambar.');
        },
      },
    });
  }

  /** Lengkapi / ganti email akun (OTP). */
  async openEmail({ required = false } = {}) {
    let devMode = false;
    try { devMode = !!(await api('GET', '/api/config')).email_dev_mode; } catch { /* abaikan */ }
    openEmailDialog({
      current: this.me.email,
      devMode,
      required,
      onDone: (user) => {
        this.me.email = user.email;
        this.me.need_email = false;
        this.hud.toast(`Email akun tersimpan: ${user.email}`);
      },
      onClose: () => {
        if (required && this.me.need_email) {
          try { sessionStorage.setItem('gr-email-later', '1'); } catch { /* abaikan */ }
          this.hud.toast('Email bisa dilengkapi nanti lewat Avatar → Email akun.');
        }
        this.focusScene();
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
    // Di arena boxing, klik kiri = pukul, bukan klik-untuk-jalan.
    if (this.boxing) return;
    const rect = this.canvas.getBoundingClientRect();
    const ndc = new THREE.Vector2(((cx - rect.left) / rect.width) * 2 - 1, -((cy - rect.top) / rect.height) * 2 + 1);
    const ray = new THREE.Raycaster();
    ray.setFromCamera(ndc, this.camera);
    // Klik avatar orang lain = popup profil (bukan jalan ke sana).
    const roots = [...this.players.values()].filter((p) => p.id !== this.me.id).map((p) => p.av.root);
    const hits = ray.intersectObjects(roots, true);
    if (hits.length) {
      let node = hits[0].object;
      while (node && !roots.includes(node)) node = node.parent;
      const owner = [...this.players.values()].find((p) => p.av.root === node);
      if (owner) { this.cancelPath(); this.openProfile(owner.id); return; }
    }
    const hit = new THREE.Vector3();
    if (!ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), hit)) return;
    this.walkTo(hit.x, hit.z);
  }

  /** Tombol Ke Meja / Ctrl+D: jalan otomatis ke meja claim sendiri lalu langsung duduk. */
  goHomeDesk() {
    if (!this.world) return;
    const claim = this.claims.find((c) => c.owner === this.me.id);
    if (!claim) {
      this.hud.toast('Kamu belum claim meja. Berdirilah di personal space meja kosong lalu tekan C untuk claim, baru tombol Ke Meja / Ctrl+D bisa membawamu pulang.');
      return;
    }
    const zone = this.zoneById(claim.desk);
    if (!zone) { this.hud.toast('Meja claim-mu tidak ditemukan di denah saat ini.'); return; }
    if (this.vehicle) { this.hud.toast('Turun dari kendaraan dulu (E), baru Ke Meja / Ctrl+D ke mejamu.'); return; }
    const seat = (this.world.seats || []).find((s) => s.zone === claim.desk) || null;
    if (seat && this.seat === seat.id) { this.hud.toast(`Kamu sudah duduk di kursimu di ${zone.name}.`); return; }
    const occupant = seat
      ? [...this.players.values()].find((p) => p.seat === seat.id && p.id !== this.me.id)
      : null;
    // Kursi bebas: tuju kursinya. Kursi dipakai orang: berhenti di dekat
    // meja (di dalam personal space, di samping kursi), jangan memaksa.
    const tx = seat ? (occupant ? Math.min(zone.rect.x + zone.rect.w - 0.45, seat.x + 1.0) : seat.x) : zone.rect.x + zone.rect.w / 2;
    const tz = seat ? seat.z : zone.rect.z + zone.rect.d / 2;
    this.hud.toast(`Menuju mejamu di ${zone.name}…`);
    this.walkTo(tx, tz, {
      timeoutSecs: 90,
      onArrive: () => this.arriveHomeDesk(claim.desk),
      onFail: () => this.hud.toast(`Tidak bisa mencapai ${zone.name} dari sini — jalannya terhalang. Kamu berhenti di tempat aman.`),
    });
  }

  /** Sampai di meja sendiri: duduk bila kursinya bebas (server memvalidasi). */
  arriveHomeDesk(deskId) {
    const claim = this.claims.find((c) => c.owner === this.me.id);
    const zone = this.zoneById(deskId);
    if (!claim || claim.desk !== deskId || !zone) {
      this.hud.toast('Claim mejamu berubah di tengah jalan, jadi tidak jadi duduk.');
      return;
    }
    const seat = (this.world.seats || []).find((s) => s.zone === deskId) || null;
    if (!seat) { this.hud.toast(`Sudah sampai di ${zone.name}, tapi kursinya tidak ditemukan di denah ini.`); return; }
    const occupant = [...this.players.values()].find((p) => p.seat === seat.id && p.id !== this.me.id);
    if (occupant) {
      this.hud.toast(`Kursi mejamu di ${zone.name} sedang dipakai ${occupant.name}. Kamu berhenti di dekat meja — tunggu kursinya kosong, lalu tekan E untuk duduk.`, { timeout: 6000 });
      return;
    }
    const myZone = this.zoneAt(this.pos.x, this.pos.z);
    if (!myZone || myZone.id !== deskId || Math.hypot(seat.x - this.pos.x, seat.z - this.pos.z) > SIT_RANGE) {
      this.hud.toast(`Berhenti di dekat ${zone.name}, tapi kursinya belum terjangkau dari sini. Mendekatlah lalu tekan E untuk duduk.`);
      return;
    }
    // Mekanisme duduk yang sama dengan E; server menolak bila kursi
    // keburu diambil orang / posisi tidak sah, pesannya tampil sebagai toast.
    this.net.send({ t: 'sit', seat: seat.id });
  }

  /**
   * Alasan colek tidak bisa menyamperin tujuan, atau null bila bisa.
   * Tujuan di ruangan terkunci (pengirim di luar) tidak ditembus, dan
   * tujuan yang sedang presentasi di podium tidak diganggu. Dipakai
   * pengirim sebelum jalan + selama jalan, dan penerima untuk teks popup.
   * target: {id,x,z}; senderX/senderZ: posisi pengirim colek.
   */
  pokeBlockReason(target, senderX = this.pos.x, senderZ = this.pos.z) {
    if (!target || !this.world) return null;
    const zone = this.zoneAt(target.x, target.z);
    if (zone && zone.kind === 'room' && this.locks.some((l) => l.room === zone.id)
      && !inRect(zone.rect, senderX, senderZ)) {
      return { kind: 'locked', zone };
    }
    if (inAnnounceRect(this.world.announceSpot, target.x, target.z)
      || (this.toa && this.toa.id === target.id)) {
      return { kind: 'podium' };
    }
    return null;
  }

  /**
   * Colek dibalik: PENGIRIM berjalan otomatis ke dekat penerima.
   * WASD/joystick/klik membatalkan (mekanisme path yang sama).
   */
  goToPokeTarget(toId, name) {
    const target = this.players.get(toId);
    if (!target || !this.world) {
      this.hud.toast(`${name} sudah tidak online, jadi tidak jadi menyamperin.`);
      return;
    }
    if (this.vehicle) {
      this.hud.toast(`Samperin ${name} dilewati: kamu sedang berkendara. Turun dulu (E) kalau mau menyamperin.`);
      return;
    }
    // Pengirim sendiri sedang presentasi: jangan tinggalkan podium/toa.
    if (inAnnounceRect(this.world.announceSpot, this.pos.x, this.pos.z) || (this.toa && this.toa.id === this.me.id)) {
      this.hud.toast(`Samperin ${name} dilewati: kamu sedang presentasi di podium.`, { timeout: 6000 });
      return;
    }
    const blocked = this.pokeBlockReason(target);
    if (blocked && blocked.kind === 'locked') {
      this.hud.toast(`Tidak bisa menyamperin ${name}: dia di ${blocked.zone.name} yang terkunci. Ketuk pintunya (K) bila perlu.`, { timeout: 6000 });
      return;
    }
    if (blocked && blocked.kind === 'podium') {
      this.hud.toast(`Samperin ${name} dilewati: dia sedang presentasi di podium.`, { timeout: 6000 });
      return;
    }
    if (Math.hypot(target.x - this.pos.x, target.z - this.pos.z) <= 1.1) {
      this.hud.toast(`${name} sudah di dekatmu.`);
      return;
    }
    const fail = () => this.hud.toast(
      `Tidak bisa menyamperin ${name}: jalannya terhalang, atau dia di ruangan terkunci/meja tertutup. Kamu berhenti di titik terdekat yang aman.`,
      { timeout: 6000 });
    this.walkNearPlayer(target, {
      followId: toId,
      followName: name,
      timeoutSecs: 45,
      onArrive: (goal) => { if (!goal.exact) fail(); },
      onFail: fail,
    });
  }

  /** Jalan ke titik 0,9 m dari pemain lain (sisi kita), pakai pathfinding biasa. */
  walkNearPlayer(p, opts) {
    const dx = this.pos.x - p.x, dz = this.pos.z - p.z;
    const len = Math.hypot(dx, dz) || 1;
    return this.walkTo(p.x + (dx / len) * 0.9, p.z + (dz / len) * 0.9, opts);
  }

  walkTo(x, z, opts = {}) {
    if (!this.world) return false;
    if (this.seat) {
      // Berdiri dulu, lalu jalan ke tujuan setelah server mengonfirmasi.
      this.standThen(() => this.walkTo(x, z, opts));
      return true;
    }
    const { w, d } = this.world.bounds;
    const mp = this.moveParams();
    x = Math.min(Math.max(x, mp.radius), w - mp.radius);
    z = Math.min(Math.max(z, mp.radius), d - mp.radius);
    const grid = new NavGrid(this.world.bounds, this.solids(), mp.radius);
    // Jalur memutari penghalang bila tujuan bisa dicapai. Kalau tujuan ada di dalam
    // penghalang / tak terjangkau, berjalan (tetap memutari penghalang) ke titik
    // terjangkau terdekat dengan tujuan, yaitu sisi penghalang terdekat.
    // Dulu: jalan lurus, langsung tertahan dinding, dan berhenti tanpa pesan
    // (mis. klik minimap ke tengah Ruang Santai yang tertutup meja kopi).
    const res = grid.findNear(this.pos.x, this.pos.z, x, z);
    if (!res) {
      this.cancelPath();
      if (opts.onFail) opts.onFail();
      else this.hud.toast('Titik itu tidak bisa dicapai dari sini.');
      return false;
    }
    this.path = res.path;
    this.pathGoal = {
      x: res.x, z: res.z, exact: res.exact,
      onArrive: opts.onArrive || null,
      onFail: opts.onFail || null,
      followId: opts.followId || null,
      followName: opts.followName || '',
      lastRepath: this.now(),
      deadline: opts.timeoutSecs ? this.now() + opts.timeoutSecs : 0,
    };
    this.stuckTime = 0;
    this.marker.position.set(res.x, 0.03, res.z);
    this.marker.visible = true;
    return true;
  }

  cancelPath() {
    this.path = null;
    this.pathGoal = null;
    if (this.marker) this.marker.visible = false;
  }

  /** Jalur selesai (sampai) atau gagal (macet/terhalang): panggil callback tujuan. */
  finishPath(arrived) {
    const goal = this.pathGoal;
    this.cancelPath();
    if (!goal) return;
    if (arrived) { if (goal.onArrive) goal.onArrive(goal); }
    else if (goal.onFail) goal.onFail();
  }

  // ---------- Loop ----------

  stepLocal(dt) {
    const inp = this.controls.input();
    if (this.seat) {
      // Gerak apa pun saat duduk = berdiri dulu.
      if (inp.active) this.requestStand();
      return 0;
    }
    // Gerakan manual (WASD/panah/joystick, termasuk tombol yang sudah
    // ditahan sebelum jalur dibuat) membatalkan jalan otomatis.
    if (inp.active && this.path) this.cancelPath();
    if (this.path && this.pathGoal) {
      const goal = this.pathGoal;
      if (goal.deadline && this.now() > goal.deadline) { this.finishPath(false); return 0; }
      if (goal.followId) {
        const target = this.players.get(goal.followId);
        if (!target) {
          this.cancelPath();
          this.hud.toast(`${goal.followName || 'Tujuan colek'} sudah tidak online, jadi berhenti menyamperin.`);
          return 0;
        }
        // Tujuan masuk ruangan terkunci / naik podium di tengah jalan:
        // berhenti, jangan menembus pintu terkunci.
        const blocked = this.pokeBlockReason(target);
        if (blocked) {
          this.cancelPath();
          this.hud.toast(blocked.kind === 'locked'
            ? `Berhenti menyamperin ${goal.followName || 'dia'}: dia masuk ${blocked.zone.name} yang terkunci.`
            : `Berhenti menyamperin ${goal.followName || 'dia'}: dia sedang presentasi di podium.`,
          { timeout: 6000 });
          return 0;
        }
        // Tujuan berpindah jauh dari tujuan awal: hitung ulang jalur.
        if (Math.hypot(target.x - goal.x, target.z - goal.z) > 1.8 && this.now() - goal.lastRepath > 1) {
          this.walkNearPlayer(target, {
            followId: goal.followId, followName: goal.followName,
            timeoutSecs: goal.deadline ? Math.max(1, goal.deadline - this.now()) : 0,
            onArrive: goal.onArrive, onFail: goal.onFail,
          });
        }
      }
    }
    const mp = this.moveParams();
    let dx = 0, dz = 0, speed = 0;
    // KO di arena: tidak bisa bergerak sampai bangun.
    const ko = this.fighters.get(this.me.id)?.ko;
    if (!ko && inp.active) {
      const [wx, wz] = this.controls.toWorld(inp.x, inp.y);
      speed = (inp.run ? mp.run : mp.walk) * Math.min(1, Math.hypot(inp.x, inp.y));
      const len = Math.hypot(wx, wz) || 1;
      dx = (wx / len) * speed * dt;
      dz = (wz / len) * speed * dt;
    } else if (!ko && this.path && this.path.length) {
      const [tx, tz] = this.path[0];
      const ddx = tx - this.pos.x, ddz = tz - this.pos.z;
      const dist = Math.hypot(ddx, ddz);
      speed = this.controls.shift ? mp.run : mp.walk;
      const step = Math.min(dist, speed * dt);
      if (dist < 0.05) {
        this.path.shift();
        if (!this.path.length) this.finishPath(true);
      } else {
        dx = (ddx / dist) * step;
        dz = (ddz / dist) * step;
      }
    }
    let moved = 0;
    if (dx || dz) {
      const solids = this.activeSolids();
      const [nx, nz] = moveWithCollision(this.pos.x, this.pos.z, dx, dz, mp.radius, solids, this.world.bounds);
      moved = Math.hypot(nx - this.pos.x, nz - this.pos.z);
      if (moved > 1e-4) this.ry = lerpAngle(this.ry, Math.atan2(-(nx - this.pos.x), -(nz - this.pos.z)), Math.min(1, dt * (this.vehicle ? 8 : 14)));
      this.pos.x = nx;
      this.pos.z = nz;
      // Terhalang saat klik-untuk-jalan: berhenti di sisi penghalang.
      if (this.path) {
        if (moved < Math.hypot(dx, dz) * 0.2) this.stuckTime += dt; else this.stuckTime = 0;
        if (this.stuckTime > 0.25) this.finishPath(false);
      }
    } else if (this.jumpState !== 'ground') {
      // Di udara tanpa input: tetap manusiawi (berhenti).
      moved = 0;
    }
    // Loncat selesai (durasinya) → mendarat. Dipanggil juga oleh Pong/notice
    // server lewat jumpEndsAt yang diatur saat pesan `jump` diterima.
    if (this.jumpState !== 'ground' && this.now() >= this.jumpEndsAt) {
      this.land();
    }
    // Kenaikan ketinggian saat double jump mengubah zona → perbarui arena/boxing.
    if (this.boxing !== this.inArena()) this.applyBoxing();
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
    root.position.y += (this.groundY(x, z) - root.position.y) * Math.min(1, dt * 10);
    root.rotation.y = lerpAngle(root.rotation.y, ry, Math.min(1, dt * 12));
    if (p.vehicle) p.av.pedal = this.vehicles.pedalPhase(p.vehicle);
    p.av.update(dt, now, dt > 0 ? moved / dt : 0);
  }

  loop() {
    // Jadwalkan frame berikutnya lebih dulu: galat di satu frame tidak boleh
    // menghentikan loop selamanya (dulu: scene & semua input gerak membeku
    // sampai halaman dimuat ulang).
    requestAnimationFrame(() => this.loop());
    try {
      this.frame();
    } catch (e) {
      this.frameError(e);
    }
    try {
      this.renderer.render(this.scene, this.camera);
    } catch (e) {
      this.frameError(e);
    }
  }

  /** Catat galat frame (sekali per pesan di konsol, toast paling sering tiap 15 detik). */
  frameError(e) {
    const msg = (e && e.message) || String(e);
    this.frameErrors = this.frameErrors || new Set();
    if (!this.frameErrors.has(msg)) {
      this.frameErrors.add(msg);
      console.error('Galat di loop render:', e);
    }
    const now = this.now();
    if (!this.lastFrameErrorToast || now - this.lastFrameErrorToast > 15) {
      this.lastFrameErrorToast = now;
      try { this.hud.toast(`Terjadi galat tampilan: ${msg}. Mohon laporkan ke admin; kalau gerak terasa macet, muat ulang halaman.`, { type: 'error', timeout: 8000 }); } catch { /* abaikan */ }
    }
  }

  frame() {
    const dt = Math.min(0.05, this.clock.getDelta());
    this.trackKeysPractice(dt);
    const now = this.now();
    if (this.world && this.players.has(this.me.id)) {
      const speed = this.stepLocal(dt);
      const mine = this.players.get(this.me.id);
      mine.x = this.pos.x; mine.z = this.pos.z;
      mine.av.root.position.set(this.pos.x, mine.av.root.position.y + (this.groundY(this.pos.x, this.pos.z) - mine.av.root.position.y) * Math.min(1, dt * 10), this.pos.z);
      mine.av.root.rotation.y = this.ry;
      if (this.vehicle) mine.av.pedal = this.vehicles.pedalPhase(this.vehicle);
      mine.av.update(dt, now, speed);
      this.sendMove(now, speed > 0.05);
      for (const p of this.players.values()) if (p.id !== this.me.id) this.updateRemote(p, now, dt);
      this.vehicles.update((id) => this.players.get(id)?.av.root, dt);

      // Kamera orbit mengikuti avatar.
      this.camTarget.lerp(new THREE.Vector3(this.pos.x, this.groundY(this.pos.x, this.pos.z), this.pos.z), Math.min(1, dt * 6));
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
        // Indikator lagi ngomong (lokal, dari analyser mic/stream remote).
        const inSpot = this.inAnnounceSpot();
        if (inSpot && !this.wasInSpot && !this.toa) {
          this.hud.toast('📢 Kamu di Podium Area Presentasi. Pakai kartu aksi untuk pengumuman suara sekantor.', { timeout: 4500 });
        }
        this.wasInSpot = inSpot;
        const speaking = this.media.pollSpeaking();
        for (const p of this.players.values()) p.av.setSpeaking(speaking.has(p.id));
        this.mediaUi.setSpeaking(speaking, this.me.id);
        this.minimap.draw({ players: this.players, myId: this.me.id, claims: this.claims, peers: this.peers, locks: this.locks, vehicles: this.vehicleList, fighters: this.fighters });
        this.hud.setAction(this.actionContext());
      }
      // Game UI butuh pembaruan lebih rapat (hitungan mundur, giliran).
      if (this.gamesUi.open && (!this.lastGamesUi || now - this.lastGamesUi > 0.25)) {
        this.lastGamesUi = now;
        this.gamesUi.update({ ...this.games, me: this.me.id, isAdmin: this.me.is_admin });
      }
      if (!this.lastToaUi || now - this.lastToaUi > 0.25) {
        this.lastToaUi = now;
        if (this.toa) this.toaUi.tick(now);
        this.updateToaButton(); // hitung mundur cooldown di tombol Toa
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
