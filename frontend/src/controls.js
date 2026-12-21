// Input: WASD + panah (via e.code), Shift lari, joystick (desktop & mobile),
// drag untuk memutar kamera, scroll/pinch untuk zoom, klik/tap lantai untuk jalan.
import { isTyping, clamp } from './util.js';

const MOVE_CODES = {
  KeyW: 'up', ArrowUp: 'up',
  KeyS: 'down', ArrowDown: 'down',
  KeyA: 'left', ArrowLeft: 'left',
  KeyD: 'right', ArrowRight: 'right',
};

export class Controls {
  constructor({ canvas, joystick, keysEl, onClick, onShortcut, onShortcutUp, onManualMove }) {
    this.canvas = canvas;
    this.onClick = onClick;
    this.onShortcut = onShortcut;
    this.onShortcutUp = onShortcutUp || (() => {});
    this.onManualMove = onManualMove;
    this.dirs = { up: false, down: false, left: false, right: false };
    this.shift = false;
    this.joy = { x: 0, y: 0, active: false };
    // Kamera orbit
    this.azimuth = 0;
    this.pitch = 0.95;
    this.distance = 17;
    this.keysEl = keysEl;
    this.bindKeyboard();
    this.bindPointer();
    this.bindJoystick(joystick);
  }

  bindKeyboard() {
    window.addEventListener('keydown', (e) => {
      // Ctrl+D = kembali ke meja sendiri; cegah bookmark browser. Saat
      // mengetik/modal terbuka pintasan tidak dijalankan, tapi bookmark
      // tetap dicegah supaya tidak mengganggu.
      if (e.ctrlKey && !e.metaKey && !e.altKey && e.code === 'KeyD') {
        e.preventDefault();
        if (!e.repeat && !isTyping(e) && !document.querySelector('.modal-wrap')) this.onShortcut('Ctrl+KeyD', e);
        return;
      }
      if (isTyping(e)) {
        if (e.code === 'Escape') { e.target.blur(); this.canvas.focus(); }
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (document.querySelector('.modal-wrap')) return; // modal terbuka: jangan gerakkan avatar
      const d = MOVE_CODES[e.code];
      if (d) {
        e.preventDefault();
        this.dirs[d] = true;
        this.onManualMove();
      } else if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') {
        this.shift = true;
      } else if (!e.repeat) {
        if (this.onShortcut(e.code, e)) e.preventDefault();
      }
      this.renderKeys();
    });
    window.addEventListener('keyup', (e) => {
      const d = MOVE_CODES[e.code];
      if (d) this.dirs[d] = false;
      if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') this.shift = false;
      // Tombol tahan (mis. K = tangkis di arena) dilepas.
      if (!d) this.onShortcutUp(e.code);
      this.renderKeys();
    });
    // Jendela kehilangan fokus: lepas semua tombol supaya tidak "macet" berjalan.
    window.addEventListener('blur', () => this.releaseAll());
    document.addEventListener('visibilitychange', () => { if (document.hidden) this.releaseAll(); });
  }

  releaseAll() {
    this.onShortcutUp('*');
    for (const k of Object.keys(this.dirs)) this.dirs[k] = false;
    this.shift = false;
    this.renderKeys();
  }

  renderKeys() {
    if (!this.keysEl) return;
    for (const el of this.keysEl.querySelectorAll('[data-dir]')) el.classList.toggle('on', !!this.dirs[el.dataset.dir]);
    const sh = this.keysEl.querySelector('[data-shift]');
    if (sh) sh.classList.toggle('on', this.shift);
  }

  bindPointer() {
    const c = this.canvas;
    const pointers = new Map();
    let down = null;
    let pinchDist = 0;
    c.addEventListener('pointerdown', (e) => {
      c.focus();
      c.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pointers.size === 1) down = { x: e.clientX, y: e.clientY, lastX: e.clientX, lastY: e.clientY, dragging: false, t: performance.now() };
      else if (pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        pinchDist = Math.hypot(a.x - b.x, a.y - b.y);
        if (down) down.dragging = true; // jangan dianggap klik
      }
    });
    c.addEventListener('pointermove', (e) => {
      if (!pointers.has(e.pointerId)) return;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        const dist = Math.hypot(a.x - b.x, a.y - b.y);
        if (pinchDist) this.distance = clamp(this.distance * (pinchDist / dist), 7, 34);
        pinchDist = dist;
        return;
      }
      if (!down) return;
      const dx = e.clientX - down.lastX, dy = e.clientY - down.lastY;
      if (!down.dragging && Math.hypot(e.clientX - down.x, e.clientY - down.y) > 6) down.dragging = true;
      if (down.dragging) {
        this.azimuth -= dx * 0.006;
        this.pitch = clamp(this.pitch + dy * 0.004, 0.45, 1.35);
      }
      down.lastX = e.clientX;
      down.lastY = e.clientY;
    });
    const up = (e) => {
      if (!pointers.has(e.pointerId)) return;
      pointers.delete(e.pointerId);
      if (pointers.size < 2) pinchDist = 0;
      if (pointers.size === 0 && down) {
        if (!down.dragging && e.type === 'pointerup') this.onClick(e.clientX, e.clientY);
        down = null;
      }
    };
    c.addEventListener('pointerup', up);
    c.addEventListener('pointercancel', up);
    c.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.distance = clamp(this.distance * (1 + Math.sign(e.deltaY) * 0.1), 7, 34);
    }, { passive: false });
    c.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  bindJoystick(el) {
    if (!el) return;
    const knob = el.querySelector('.knob');
    const R = 38;
    let id = null;
    const set = (e) => {
      const r = el.getBoundingClientRect();
      let dx = e.clientX - (r.left + r.width / 2);
      let dy = e.clientY - (r.top + r.height / 2);
      const len = Math.hypot(dx, dy);
      if (len > R) { dx = (dx / len) * R; dy = (dy / len) * R; }
      knob.style.transform = `translate(${dx}px, ${dy}px)`;
      this.joy.x = dx / R;
      this.joy.y = -dy / R;
    };
    el.addEventListener('pointerdown', (e) => {
      id = e.pointerId;
      el.setPointerCapture(id);
      this.joy.active = true;
      set(e);
      this.onManualMove();
      e.preventDefault();
    });
    el.addEventListener('pointermove', (e) => { if (e.pointerId === id) set(e); });
    const end = (e) => {
      if (e.pointerId !== id) return;
      id = null;
      this.joy = { x: 0, y: 0, active: false };
      knob.style.transform = '';
      this.canvas.focus();
    };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
  }

  /** Vektor input relatif layar: x = kanan, y = atas layar. */
  input() {
    let x = (this.dirs.right ? 1 : 0) - (this.dirs.left ? 1 : 0);
    let y = (this.dirs.up ? 1 : 0) - (this.dirs.down ? 1 : 0);
    if (this.joy.active && Math.hypot(this.joy.x, this.joy.y) > 0.15) { x = this.joy.x; y = this.joy.y; }
    const len = Math.hypot(x, y);
    if (len > 1) { x /= len; y /= len; }
    // Joystick ditarik penuh = lari juga (berguna di mobile tanpa Shift).
    const run = this.shift || (this.joy.active && Math.hypot(this.joy.x, this.joy.y) > 0.95);
    return { x, y, run, active: len > 0.01 };
  }

  /** Ubah input layar menjadi arah dunia (x,z) sesuai rotasi kamera. */
  toWorld(ix, iy) {
    const a = this.azimuth;
    // depan layar = (-sin a, -cos a); kanan layar = (cos a, -sin a)
    return [ix * Math.cos(a) - iy * Math.sin(a), -ix * Math.sin(a) - iy * Math.cos(a)];
  }
}
