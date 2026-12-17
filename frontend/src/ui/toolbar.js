// Toolbar bawah: Mic/Kamera/Share/Record (Tahap 2), Wave, Emote, Joget, Status,
// Avatar, Admin, Keluar. Setelah diklik, fokus keyboard kembali ke scene.
import { h, STATUS_LABEL } from '../util.js';

export class Toolbar {
  constructor(stage, { emotes, isAdmin, on, focusScene }) {
    this.on = on;
    this.focusScene = focusScene;
    const tool = (ico, label, act, { key, soon, cls = '' } = {}) => {
      const b = h('button', { class: `tool ${cls}`, title: soon ? `${label} — hadir di Tahap 2` : label + (key ? ` (${key})` : '') },
        key ? h('kbd', {}, key) : null,
        soon ? h('span', { class: 'soon' }, 'T2') : null,
        h('span', { class: 'ico' }, ico), h('span', {}, label));
      b.addEventListener('click', (e) => { e.stopPropagation(); act(b); this.focusScene(); });
      return b;
    };
    const soon = () => on.soon();
    this.danceBtn = tool('🕺', 'Joget', () => on.dance(), { key: 'Z' });
    this.statusBtn = tool('🟢', 'Status', (b) => this.toggleMenu(this.statusMenu, b));
    this.emoteBtn = tool('😊', 'Emote', (b) => this.toggleMenu(this.emoteMenu, b), { key: 'E' });

    this.emoteMenu = h('div', { class: 'menu emotes glass hidden' },
      ...emotes.map((e) => h('button', { title: e, onclick: (ev) => { ev.stopPropagation(); on.emote(e); this.closeMenus(); this.focusScene(); } }, e)));
    this.statusMenu = h('div', { class: 'menu status glass hidden' },
      ...['available', 'busy', 'dnd'].map((s) => h('button', { 'data-s': s, onclick: (ev) => { ev.stopPropagation(); on.status(s); this.closeMenus(); this.focusScene(); } },
        h('span', { class: `dot ${s}` }), STATUS_LABEL[s])));

    const bar = h('div', { class: 'toolbar glass' },
      tool('🎙️', 'Mic', soon, { soon: true, cls: 'off' }),
      tool('📷', 'Kamera', soon, { soon: true, cls: 'off' }),
      tool('🖥️', 'Share', soon, { soon: true, cls: 'off' }),
      tool('⏺️', 'Record', soon, { soon: true, cls: 'off' }),
      h('div', { class: 'tool-sep' }),
      tool('👋', 'Wave', () => on.wave(), { key: 'G' }),
      this.emoteBtn,
      this.danceBtn,
      this.statusBtn,
      h('div', { class: 'tool-sep' }),
      tool('🎨', 'Avatar', () => on.avatar()),
      isAdmin ? tool('🛠️', 'Admin', () => on.admin()) : null,
      tool('🚪', 'Keluar', () => on.logout()));
    this.wrap = h('div', { class: 'hud hud-bottom' }, this.emoteMenu, this.statusMenu, bar);
    stage.append(this.wrap);
    document.addEventListener('click', () => this.closeMenus());
  }

  toggleMenu(menu, anchor) {
    const open = menu.classList.contains('hidden');
    this.closeMenus();
    if (open) {
      menu.classList.remove('hidden');
      const ar = anchor.getBoundingClientRect();
      const wr = this.wrap.getBoundingClientRect();
      menu.style.left = Math.max(0, ar.left - wr.left + ar.width / 2 - menu.offsetWidth / 2) + 'px';
    }
  }

  toggleEmotes() {
    this.toggleMenu(this.emoteMenu, this.emoteBtn);
  }

  closeMenus() {
    this.emoteMenu.classList.add('hidden');
    this.statusMenu.classList.add('hidden');
  }

  setDancing(on) {
    this.danceBtn.classList.toggle('active', on);
  }

  setStatus(s) {
    this.statusBtn.querySelector('.ico').textContent = { available: '🟢', busy: '🟡', dnd: '⛔' }[s] || '🟢';
    for (const b of this.statusMenu.querySelectorAll('button')) b.classList.toggle('active', b.dataset.s === s);
  }
}
