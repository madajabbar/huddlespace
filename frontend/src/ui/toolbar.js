// Toolbar bawah: Mic, Kamera, Share, Record, Kunci, Wave, Emote (gerakan +
// emoji), Joget, Status, Avatar, Admin, Keluar. Setelah diklik, fokus
// keyboard kembali ke scene.
import { h, STATUS_LABEL } from '../util.js';

export const GESTURES = [
  ['thumbs', '👍', 'Jempol', '1'],
  ['clap', '👏', 'Tepuk tangan', '2'],
  ['salute', '🎖️', 'Hormat', '3'],
  ['celebrate', '🎉', 'Selebrasi', 'X'],
  ['backflip', '🤸', 'Backflip', 'F'],
];

export class Toolbar {
  constructor(stage, { emotes, isAdmin, on, focusScene }) {
    this.on = on;
    this.focusScene = focusScene;
    const tool = (ico, label, act, { key, cls = '', title } = {}) => {
      const b = h('button', { class: `tool ${cls}`, title: title || label + (key ? ` (${key})` : '') },
        key ? h('kbd', {}, key) : null,
        h('span', { class: 'ico' }, ico), h('span', { class: 'lbl' }, label));
      b.addEventListener('click', (e) => { e.stopPropagation(); act(b); this.focusScene(); });
      return b;
    };
    this.micBtn = tool('🎙️', 'Mic', () => on.mic(), { key: 'M', cls: 'off', title: 'Mic (M) — hanya terdengar oleh orang di space yang sama' });
    this.camBtn = tool('📷', 'Kamera', () => on.cam(), { key: 'V', cls: 'off', title: 'Kamera (V) — hanya terlihat oleh orang di space yang sama' });
    this.shareBtn = tool('🖥️', 'Share', () => on.share(), { cls: 'off', title: 'Bagikan layar ke space ini (satu presenter per space)' });
    this.recBtn = tool('⏺️', 'Record', () => on.record(), { cls: 'off', title: 'Rekam space ini (WebM, tersimpan di komputermu; semua di space melihat tanda REC)' });
    this.lockBtn = tool('🔓', 'Kunci', () => on.lock(), { key: 'L', cls: 'off', title: 'Kunci/buka ruangan tempatmu berada (L)' });
    this.danceBtn = tool('🕺', 'Joget', () => on.dance(), { key: 'Z' });
    this.toaBtn = tool('📢', 'Toa', () => on.toa(), { key: 'T', title: 'Toa pengumuman ke seluruh kantor (T)' });
    this.gameBtn = tool('🎮', 'Game', () => on.games(), { title: 'Game di Sudut Game' });
    this.mediaShareBtn = tool('📺', 'Media', () => on.mediashare(), { title: 'Mediashare: tonton YouTube/gambar bareng penghuni space ini' });
    this.statusBtn = tool('🟢', 'Status', (b) => this.toggleMenu(this.statusMenu, b));
    this.emoteBtn = tool('😊', 'Emote', (b) => this.toggleMenu(this.emoteMenu, b), { key: 'Q' });

    const close = (fn) => (ev) => { ev.stopPropagation(); fn(); this.closeMenus(); this.focusScene(); };
    this.emoteMenu = h('div', { class: 'menu emotes glass hidden' },
      h('div', { class: 'menu-title' }, 'Gerakan'),
      h('div', { class: 'gestures' },
        ...GESTURES.map(([k, ico, label, key]) => h('button', { class: 'gesture', title: `${label} (${key})`, onclick: close(() => on.gesture(k)) },
          h('span', { class: 'ico' }, ico), h('span', {}, label), h('kbd', {}, key))),
        h('button', { class: 'gesture', title: 'Lambai (G)', onclick: close(() => on.wave()) }, h('span', { class: 'ico' }, '👋'), h('span', {}, 'Lambai'), h('kbd', {}, 'G')),
        h('button', { class: 'gesture', title: 'Joget (Z)', onclick: close(() => on.dance()) }, h('span', { class: 'ico' }, '🕺'), h('span', {}, 'Joget'), h('kbd', {}, 'Z'))),
      h('div', { class: 'menu-title' }, 'Emoji'),
      h('div', { class: 'emoji-row' }, ...emotes.map((e) => h('button', { title: e, onclick: close(() => on.emote(e)) }, e))));
    this.statusMenu = h('div', { class: 'menu status glass hidden' },
      ...['available', 'busy', 'dnd'].map((s) => h('button', { 'data-s': s, onclick: close(() => on.status(s)) },
        h('span', { class: `dot ${s}` }), STATUS_LABEL[s])));

    const bar = h('div', { class: 'toolbar glass' },
      this.micBtn, this.camBtn, this.shareBtn, this.recBtn,
      h('div', { class: 'tool-sep' }),
      this.lockBtn,
      tool('👋', 'Wave', () => on.wave(), { key: 'G' }),
      this.emoteBtn,
      this.danceBtn,
      this.toaBtn,
      this.statusBtn,
      h('div', { class: 'tool-sep' }),
      this.mediaShareBtn,
      this.gameBtn,
      tool('🎨', 'Avatar', () => on.avatar()),
      tool('⚙️', 'Perangkat', () => on.devices(), { title: 'Setting mikrofon, speaker, dan kamera' }),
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
      menu.style.left = Math.max(0, Math.min(wr.width - menu.offsetWidth, ar.left - wr.left + ar.width / 2 - menu.offsetWidth / 2)) + 'px';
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

  /** Mode boxing aktif (di arena) — tombol Toa tidak terpengaruh. */
  setBoxing(on) {
    this.boxing = on;
  }

  /**
   * Status tombol Toa. state: { active (ada toa menyala), mine (toa-mu),
   * wait (sisa cooldown-mu, detik) }. Boolean lama tetap diterima.
   */
  setToa(state) {
    if (!this.toaBtn) return;
    const st = typeof state === 'object' && state ? state : { active: !!state };
    const key = `${!!st.active}|${!!st.mine}|${st.wait || 0}`;
    if (key === this.toaKey) return;
    this.toaKey = key;
    const cooling = !st.active && st.wait > 0;
    this.toaBtn.classList.toggle('active', !!st.active);
    this.toaBtn.classList.toggle('cooldown', cooling);
    this.toaBtn.querySelector('.ico').textContent = st.mine ? '⏹️' : '📢';
    this.toaBtn.querySelector('.lbl').textContent = st.mine ? 'Stop toa' : cooling ? `Toa ${st.wait}d` : 'Toa';
    this.toaBtn.title = st.mine
      ? 'Hentikan toa-mu sekarang (T)'
      : cooling
        ? `Toa bisa dipakai lagi ${st.wait} detik lagi (jeda 60 detik per orang)`
        : 'Toa pengumuman ke seluruh kantor (T)';
  }

  setStatus(s) {
    this.statusBtn.querySelector('.ico').textContent = { available: '🟢', busy: '🟡', dnd: '⛔' }[s] || '🟢';
    for (const b of this.statusMenu.querySelectorAll('button')) b.classList.toggle('active', b.dataset.s === s);
  }

  /** Status tombol media. */
  setMedia({ mic, cam, screen, rec, recSecs, pending = {} }) {
    const set = (b, on, ico, offIco, wait) => {
      b.classList.toggle('active', on);
      b.classList.toggle('off', !on);
      // Menunggu izin browser: tombol berdenyut sampai ada jawaban.
      b.classList.toggle('pending', !!wait && !on);
      if (ico) b.querySelector('.ico').textContent = on ? ico : offIco;
    };
    set(this.micBtn, mic, '🎙️', '🔇', pending.mic);
    set(this.camBtn, cam, '📷', '📷', pending.cam);
    set(this.shareBtn, screen, null, null, pending.share);
    set(this.recBtn, rec);
    this.recBtn.classList.toggle('rec', rec);
    this.recBtn.querySelector('.lbl').textContent = rec && recSecs != null ? `${String(Math.floor(recSecs / 60)).padStart(2, '0')}:${String(recSecs % 60).padStart(2, '0')}` : 'Record';
  }

  /** lock: { available: bisa dikunci dari sini, locked } */
  setLock({ available, locked }) {
    this.lockBtn.disabled = !available;
    this.lockBtn.classList.toggle('active', !!locked);
    this.lockBtn.classList.toggle('off', !locked);
    this.lockBtn.querySelector('.ico').textContent = locked ? '🔒' : '🔓';
    this.lockBtn.querySelector('.lbl').textContent = locked ? 'Buka' : 'Kunci';
    this.lockBtn.title = available
      ? (locked ? 'Buka kunci ruangan ini (L)' : 'Kunci ruangan ini — orang luar harus mengetuk (L)')
      : 'Masuk ke ruangan berpintu untuk mengunci (L)';
  }
}
