// Minimap 2D: ruangan, meja (pemilik/tertutup), posisi semua orang.
import { h } from '../util.js';

const ROOM_FILL = {
  'carpet-teal': '#2f6f73', 'carpet-amber': '#a8763a', 'carpet-plum': '#6b4a6e', 'carpet-sage': '#6f8a5e',
  'tile-cream': '#bfae8f', 'wood-stage': '#8a5a3a', 'rug-warm': '#b8553e', 'carpet-neon': '#3a2f63',
  'ring-canvas': '#7a3f3f',
};

export class Minimap {
  constructor(stage, { onClick }) {
    this.canvas = h('canvas', { title: 'Klik untuk berjalan ke titik ini' });
    this.collapsed = localStorage.getItem('gr_mm_min') === '1';
    const toggle = h('button', { title: 'Ciutkan/tampilkan minimap', onclick: () => this.toggle() }, this.collapsed ? '▸' : '▾');
    this.toggleBtn = toggle;
    this.el = h('div', { class: `minimap glass ${this.collapsed ? 'collapsed' : ''}` }, h('div', { class: 'mm-head' }, h('span', {}, 'Denah'), toggle), this.canvas);
    stage.append(h('div', { class: 'hud hud-tr' }, this.el));
    this.canvas.addEventListener('click', (e) => {
      if (!this.world) return;
      const r = this.canvas.getBoundingClientRect();
      const x = ((e.clientX - r.left) / r.width) * this.world.bounds.w;
      const z = ((e.clientY - r.top) / r.height) * this.world.bounds.d;
      onClick(x, z);
    });
  }

  toggle() {
    this.collapsed = !this.collapsed;
    this.el.classList.toggle('collapsed', this.collapsed);
    this.toggleBtn.textContent = this.collapsed ? '▸' : '▾';
    localStorage.setItem('gr_mm_min', this.collapsed ? '1' : '0');
  }

  setWorld(world) {
    this.world = world;
    const cssW = 210;
    const cssH = Math.round((cssW * world.bounds.d) / world.bounds.w);
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    this.canvas.width = cssW * dpr;
    this.canvas.height = cssH * dpr;
    this.canvas.style.width = cssW + 'px';
    this.canvas.style.height = cssH + 'px';
    this.scale = (cssW * dpr) / world.bounds.w;
  }

  draw({ players, myId, claims, peers, locks = [], vehicles = [], fighters = new Map() }) {
    if (!this.world || this.collapsed) return;
    const g = this.canvas.getContext('2d');
    const s = this.scale;
    const W = this.world;
    g.fillStyle = '#5b4030';
    g.fillRect(0, 0, this.canvas.width, this.canvas.height);
    const claimBy = new Map(claims.map((c) => [c.desk, c]));
    for (const z of W.zones) {
      const r = z.rect;
      if (z.kind === 'room') {
        g.fillStyle = ROOM_FILL[z.floor] || '#7a5b45';
        g.fillRect(r.x * s, r.z * s, r.w * s, r.d * s);
      } else {
        const c = claimBy.get(z.id);
        g.fillStyle = c ? (c.owner === myId ? 'rgba(126,240,255,.28)' : 'rgba(214,165,78,.32)') : 'rgba(247,236,217,.1)';
        g.fillRect(r.x * s, r.z * s, r.w * s, r.d * s);
        g.setLineDash([3 * s / 4, 2 * s / 4]);
        g.strokeStyle = c && c.closed ? '#ef6461' : c ? '#e8c27a' : 'rgba(247,236,217,.5)';
        g.lineWidth = Math.max(1, s * 0.12);
        g.strokeRect(r.x * s, r.z * s, r.w * s, r.d * s);
        g.setLineDash([]);
        if (c) {
          g.fillStyle = '#f7ecd9';
          g.font = `700 ${Math.round(s * 1.1)}px Segoe UI, sans-serif`;
          g.textAlign = 'center';
          g.textBaseline = 'middle';
          const initials = (c.closed ? '🔒' : '') + c.owner_name.slice(0, 2).toUpperCase();
          g.fillText(initials, (r.x + r.w / 2) * s, (r.z + r.d / 2) * s);
        }
      }
    }
    g.fillStyle = '#2a1d17';
    for (const w of W.walls) g.fillRect(w.x * s, w.z * s, Math.max(w.w * s, 1.5), Math.max(w.d * s, 1.5));
    g.fillStyle = 'rgba(42,29,23,.55)';
    for (const f of W.furniture) if (f.collide) g.fillRect(f.x * s, f.z * s, f.w * s, f.d * s);
    const locked = new Set(locks.map((l) => l.room));
    for (const d of W.doors) {
      g.fillStyle = locked.has(d.room) ? '#ef6461' : '#d6a54e';
      g.fillRect(d.rect.x * s, d.rect.z * s, Math.max(d.rect.w * s, 2), Math.max(d.rect.d * s, 2));
    }
    // kendaraan terparkir
    for (const v of vehicles) {
      if (v.driver != null) continue;
      g.fillStyle = v.kind === 'car' ? '#ff7eb6' : '#7ec4cf';
      const r = v.kind === 'car' ? s * 0.6 : s * 0.4;
      g.fillRect(v.x * s - r, v.z * s - r, r * 2, r * 2);
    }
    // label ruangan
    g.font = `600 ${Math.round(s * 0.85)}px Segoe UI, sans-serif`;
    g.textAlign = 'center';
    g.fillStyle = 'rgba(247,236,217,.75)';
    for (const z of W.zones) if (z.kind === 'room') g.fillText(z.name.replace('Ruang ', ''), (z.rect.x + z.rect.w / 2) * s, (z.rect.z + z.rect.d / 2) * s);
    // Arena boxing & Sudut Game: tandai kotak kecil di tengah.
    for (const z of W.zones) {
      if (!z.arena && !z.games) continue;
      const cx = (z.rect.x + z.rect.w / 2) * s, cz = (z.rect.z + z.rect.d / 2) * s;
      g.setLineDash([2 * s / 4, 1.5 * s / 4]);
      g.strokeStyle = z.arena ? '#ff8a8a' : '#7ef0ff';
      g.lineWidth = Math.max(1, s * 0.14);
      g.strokeRect(z.rect.x * s, z.rect.z * s, z.rect.w * s, z.rect.d * s);
      g.setLineDash([]);
      g.font = `${Math.round(s * 1.2)}px "Segoe UI Emoji", sans-serif`;
      g.fillText(z.arena ? '🥊' : '🎮', cx, cz - s * 0.6);
    }
    // badge kunci di pintu ruangan terkunci
    g.font = `${Math.round(s * 1.5)}px "Segoe UI Emoji", sans-serif`;
    for (const d of W.doors) {
      if (!locked.has(d.room)) continue;
      g.fillText('🔒', (d.rect.x + d.rect.w / 2) * s, (d.rect.z + d.rect.d / 2) * s - s * 0.9);
    }
    // orang
    for (const [id, p] of players) {
      const me = id === myId;
      const r = me ? s * 0.75 : s * 0.55;
      g.beginPath();
      g.arc(p.x * s, p.z * s, r, 0, Math.PI * 2);
      const f = fighters.get(id);
      g.fillStyle = f && f.ko ? '#6b6b6b' : me ? '#7ef0ff' : peers.has(id) ? '#7bd389' : '#f7ecd9';
      g.fill();
      g.lineWidth = Math.max(1, s * 0.15);
      g.strokeStyle = '#1d1411';
      g.stroke();
    }
  }
}
