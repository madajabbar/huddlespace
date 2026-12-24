// Toolbar bawah: Mic, Kamera, Share, Record, Kunci, Ke Meja, Wave, Emote (gerakan +
// emoji), Joget, Toa, Status, Media, Game, Avatar, Perangkat, Admin, Keluar.
// Setelah diklik, fokus keyboard kembali ke scene.
//
// Toolbar bisa diciutkan jadi pegangan tipis di bawah (indikator mic /
// kamera / share / record yang sedang aktif tetap terlihat) dan tombolnya
// bisa ditampil-sembunyikan lewat panel "Atur toolbar" (tombol ⋯). Kedua
// pilihan tersimpan per pengguna di localStorage. Mic, Kamera, dan Keluar
// selalu tampil — tidak bisa disembunyikan.
import { h, STATUS_LABEL } from '../util.js';

export const GESTURES = [
  ['thumbs', '👍', 'Jempol', '1'],
  ['clap', '👏', 'Tepuk tangan', '2'],
  ['salute', '🎖️', 'Hormat', '3'],
  ['celebrate', '🎉', 'Selebrasi', 'X'],
  ['backflip', '🤸', 'Backflip', 'F'],
];

// Urutan tetap toolbar. `always` = tidak boleh disembunyikan (mic/kamera
// supaya tidak ada yang merasa mati padahal hidup, Keluar supaya selalu
// bisa pergi). `adminOnly` hanya dibuat untuk admin.
export const TOOLBAR_ITEMS = [
  { id: 'mic', label: 'Mic', ico: '🎙️', always: true },
  { id: 'cam', label: 'Kamera', ico: '📷', always: true },
  { id: 'share', label: 'Share', ico: '🖥️' },
  { id: 'rec', label: 'Record', ico: '⏺️' },
  { id: 'lock', label: 'Kunci', ico: '🔓' },
  { id: 'desk', label: 'Ke Meja', ico: '🪑' },
  { id: 'wave', label: 'Wave', ico: '👋' },
  { id: 'emote', label: 'Emote', ico: '😊' },
  { id: 'dance', label: 'Joget', ico: '🕺' },
  { id: 'toa', label: 'Toa', ico: '📢' },
  { id: 'status', label: 'Status', ico: '🟢' },
  { id: 'media', label: 'Media', ico: '📺' },
  { id: 'game', label: 'Game', ico: '🎮' },
  { id: 'avatar', label: 'Avatar', ico: '🎨' },
  { id: 'devices', label: 'Perangkat', ico: '⚙️' },
  { id: 'admin', label: 'Admin', ico: '🛠️', adminOnly: true },
  { id: 'logout', label: 'Keluar', ico: '🚪', always: true },
];

/**
 * Normalisasi preferensi toolbar dari localStorage (atau objek apa pun):
 * hanya id tombol yang dikenal + boleh disembunyikan yang diterima, jadi
 * Mic/Kamera/Keluar tidak akan pernah ikut tersembunyi walau isi
 * localStorage diubah manual. Admin hanya untuk admin.
 */
export function normalizeToolbarPrefs(raw, isAdmin = false) {
  const hideable = new Set(TOOLBAR_ITEMS
    .filter((it) => !it.always && (!it.adminOnly || isAdmin))
    .map((it) => it.id));
  const hidden = Array.isArray(raw && raw.hidden)
    ? [...new Set(raw.hidden.filter((id) => hideable.has(id)))]
    : [];
  return { minimized: !!(raw && raw.minimized), hidden };
}

export class Toolbar {
  constructor(stage, { emotes, isAdmin, on, focusScene, userId }) {
    this.on = on;
    this.focusScene = focusScene;
    this.isAdmin = !!isAdmin;
    this.storageKey = `hs_toolbar_${userId ?? 'anon'}`;
    this.prefs = this.loadPrefs();
    this.mediaState = { mic: false, cam: false, screen: false, rec: false, recSecs: null };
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
    this.recBtn = tool('⏺️', 'Record', () => on.record(), { cls: 'off', title: 'Rekam saat kamu berbagi layar (WebM, tersimpan di komputermu; semua di space melihat tanda REC)' });
    this.lockBtn = tool('🔓', 'Kunci', () => on.lock(), { key: 'L', cls: 'off', title: 'Kunci/buka ruangan tempatmu berada (L)' });
    this.deskBtn = tool('🪑', 'Ke Meja', () => on.desk(), { title: 'Ke meja claim-mu lalu langsung duduk (Ctrl+D)' });
    this.waveBtn = tool('👋', 'Wave', () => on.wave(), { key: 'G' });
    this.emoteBtn = tool('😊', 'Emote', (b) => this.toggleMenu(this.emoteMenu, b), { key: 'Q' });
    this.danceBtn = tool('🕺', 'Joget', () => on.dance(), { key: 'Z' });
    this.toaBtn = tool('📢', 'Toa', () => on.toa(), { key: 'T', title: 'Toa pengumuman ke seluruh kantor (T)' });
    this.statusBtn = tool('🟢', 'Status', (b) => this.toggleMenu(this.statusMenu, b));
    this.mediaShareBtn = tool('📺', 'Media', () => on.mediashare(), { title: 'Mediashare: tonton YouTube/gambar bareng penghuni space ini' });
    this.gameBtn = tool('🎮', 'Game', () => on.games(), { title: 'Game di Sudut Game' });
    this.avatarBtn = tool('🎨', 'Avatar', () => on.avatar());
    this.devicesBtn = tool('⚙️', 'Perangkat', () => on.devices(), { title: 'Setting mikrofon, speaker, dan kamera' });
    this.adminBtn = isAdmin ? tool('🛠️', 'Admin', () => on.admin()) : null;
    this.logoutBtn = tool('🚪', 'Keluar', () => on.logout());
    this.buttons = {
      mic: this.micBtn, cam: this.camBtn, share: this.shareBtn, rec: this.recBtn,
      lock: this.lockBtn, desk: this.deskBtn, wave: this.waveBtn, emote: this.emoteBtn, dance: this.danceBtn,
      toa: this.toaBtn, status: this.statusBtn, media: this.mediaShareBtn, game: this.gameBtn,
      avatar: this.avatarBtn, devices: this.devicesBtn, admin: this.adminBtn, logout: this.logoutBtn,
    };
    for (const [id, b] of Object.entries(this.buttons)) if (b) b.setAttribute('data-tool', id);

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

    // Panel "Atur toolbar": saklar tampil/sembunyi per tombol.
    this.settingsMenu = this.buildSettingsMenu();

    // Tombol kecil di ujung kanan: ciutkan toolbar (⌄) + atur toolbar (⋯).
    // Keduanya selalu tampil, tidak ikut daftar kustomisasi.
    const util = (ico, label, act) => {
      const b = h('button', { class: 'tool-util', title: label, 'aria-label': label }, ico);
      b.addEventListener('click', (e) => { e.stopPropagation(); act(b); this.focusScene(); });
      return b;
    };
    this.minBtn = util('⌄', 'Sembunyikan toolbar', () => this.setMinimized(true));
    this.settingsBtn = util('⋯', 'Atur toolbar', (b) => this.toggleMenu(this.settingsMenu, b));

    this.sep1 = h('div', { class: 'tool-sep' });
    this.sep2 = h('div', { class: 'tool-sep' });
    this.bar = h('div', { class: 'toolbar glass' },
      this.micBtn, this.camBtn, this.shareBtn, this.recBtn,
      this.sep1,
      this.lockBtn, this.deskBtn, this.waveBtn, this.emoteBtn, this.danceBtn, this.toaBtn, this.statusBtn,
      this.sep2,
      this.mediaShareBtn, this.gameBtn, this.avatarBtn, this.devicesBtn,
      this.adminBtn,
      this.logoutBtn,
      h('div', { class: 'tool-sep' }),
      h('div', { class: 'tool-utils' }, this.minBtn, this.settingsBtn));

    // Pegangan saat toolbar diciutkan: klik untuk memunculkan lagi.
    // Indikator media yang sedang aktif tetap terlihat di sini.
    this.handleChips = {
      mic: h('span', { class: 'handle-chip mic hidden' }, '🎙️ Mic menyala'),
      cam: h('span', { class: 'handle-chip cam hidden' }, '📷 Kamera menyala'),
      share: h('span', { class: 'handle-chip share hidden' }, '🖥️ Share aktif'),
      rec: h('span', { class: 'handle-chip rec hidden' }, '🔴 REC'),
    };
    this.handle = h('button', {
      class: 'toolbar-handle glass hidden',
      title: 'Tampilkan toolbar',
      'aria-label': 'Tampilkan toolbar',
    },
    h('span', { class: 'handle-grip' }, '⌃'),
    this.handleChips.mic, this.handleChips.cam, this.handleChips.share, this.handleChips.rec,
    h('span', { class: 'handle-label' }, 'Toolbar'));
    this.handle.addEventListener('click', (e) => {
      e.stopPropagation();
      this.setMinimized(false);
      this.focusScene();
    });

    this.wrap = h('div', { class: 'hud hud-bottom' }, this.emoteMenu, this.statusMenu, this.settingsMenu, this.bar, this.handle);
    stage.append(this.wrap);
    document.addEventListener('click', () => this.closeMenus());
    this.applyPrefs();
    this.updateHandle();
  }

  loadPrefs() {
    try {
      return normalizeToolbarPrefs(JSON.parse(localStorage.getItem(this.storageKey) || 'null'), this.isAdmin);
    } catch {
      return normalizeToolbarPrefs(null, this.isAdmin);
    }
  }

  savePrefs() {
    try { localStorage.setItem(this.storageKey, JSON.stringify(this.prefs)); } catch { /* abaikan */ }
  }

  /** Terapkan preferensi: tombol tersembunyi, pemisah, dan keadaan ciut. */
  applyPrefs() {
    const hidden = new Set(this.prefs.hidden);
    for (const [id, b] of Object.entries(this.buttons)) {
      if (b) b.classList.toggle('tool-hidden', hidden.has(id));
    }
    // Pemisah hanya tampil bila ada tombol terlihat di kedua sisinya.
    const visible = (ids) => ids.some((id) => this.buttons[id] && !hidden.has(id));
    this.sep1.classList.toggle('tool-hidden',
      !(visible(['mic', 'cam', 'share', 'rec']) && visible(['lock', 'desk', 'wave', 'emote', 'dance', 'toa', 'status', 'media', 'game', 'avatar', 'devices', 'admin', 'logout'])));
    this.sep2.classList.toggle('tool-hidden',
      !(visible(['lock', 'desk', 'wave', 'emote', 'dance', 'toa', 'status']) && visible(['media', 'game', 'avatar', 'devices', 'admin', 'logout'])));
    // Menu popup milik tombol yang baru disembunyikan tidak boleh nyangkut.
    if (hidden.has('emote')) this.emoteMenu.classList.add('hidden');
    if (hidden.has('status')) this.statusMenu.classList.add('hidden');
    this.bar.classList.toggle('hidden', this.prefs.minimized);
    this.handle.classList.toggle('hidden', !this.prefs.minimized);
    if (this.prefs.minimized) this.closeMenus();
    // Samakan saklar di panel pengaturan (mis. setelah "Kembalikan bawaan").
    if (this.settingInputs) {
      for (const [id, input] of Object.entries(this.settingInputs)) {
        input.checked = !hidden.has(id);
      }
    }
  }

  setMinimized(minimized) {
    this.prefs = { ...this.prefs, minimized: !!minimized };
    this.savePrefs();
    this.applyPrefs();
    this.updateHandle();
  }

  /** Tampil/sembunyikan satu tombol. Tombol wajib selalu ditolak. */
  setToolVisible(id, visible) {
    const item = TOOLBAR_ITEMS.find((it) => it.id === id);
    if (!item || item.always || (item.adminOnly && !this.isAdmin)) return false;
    const hidden = new Set(this.prefs.hidden);
    if (visible) hidden.delete(id); else hidden.add(id);
    this.prefs = normalizeToolbarPrefs({ ...this.prefs, hidden: [...hidden] }, this.isAdmin);
    this.savePrefs();
    this.applyPrefs();
    return true;
  }

  resetPrefs() {
    this.prefs = normalizeToolbarPrefs({ minimized: this.prefs.minimized, hidden: [] }, this.isAdmin);
    this.savePrefs();
    this.applyPrefs();
  }

  buildSettingsMenu() {
    this.settingInputs = {};
    const rows = TOOLBAR_ITEMS
      .filter((it) => !it.adminOnly || this.isAdmin)
      .map((it) => {
        const input = h('input', { type: 'checkbox', 'data-tool-setting': it.id, 'aria-label': `Tampilkan tombol ${it.label}` });
        input.checked = !this.prefs.hidden.includes(it.id);
        if (it.always) {
          input.checked = true;
          input.disabled = true;
        } else {
          input.addEventListener('change', () => this.setToolVisible(it.id, input.checked));
        }
        this.settingInputs[it.id] = input;
        return h('label', { class: `toolbar-setting${it.always ? ' always' : ''}` },
          h('span', { class: 'ico' }, it.ico),
          h('span', { class: 'toolbar-setting-label' }, it.label),
          it.always ? h('span', { class: 'toolbar-setting-note' }, 'Selalu tampil') : null,
          h('span', { class: 'switch' }, input, h('span', { class: 'switch-track' })));
      });
    const reset = h('button', { class: 'toolbar-settings-reset' }, 'Kembalikan bawaan');
    reset.addEventListener('click', () => this.resetPrefs());
    const done = h('button', { class: 'toolbar-settings-done' }, 'Selesai');
    done.addEventListener('click', () => { this.closeMenus(); this.focusScene(); });
    const closeBtn = h('button', {
      class: 'toolbar-settings-close', title: 'Tutup', 'aria-label': 'Tutup panel Atur toolbar',
    }, '×');
    closeBtn.addEventListener('click', () => { this.closeMenus(); this.focusScene(); });
    const menu = h('div', { class: 'menu toolbar-settings glass hidden' },
      h('div', { class: 'toolbar-settings-head' },
        h('div', { class: 'menu-title' }, 'Atur toolbar'), closeBtn),
      h('div', { class: 'toolbar-settings-hint' }, 'Pilih tombol yang tampil. Pilihan tersimpan untuk akunmu.'),
      h('div', { class: 'toolbar-settings-list' }, ...rows),
      h('div', { class: 'toolbar-settings-foot' }, reset, done));
    // Klik di dalam panel tidak menutup panel (document click menutup menu).
    menu.addEventListener('click', (e) => e.stopPropagation());
    return menu;
  }

  /** Indikator pada pegangan toolbar yang diciutkan. */
  updateHandle() {
    const { mic, cam, screen, rec, recSecs } = this.mediaState;
    this.handleChips.mic.classList.toggle('hidden', !mic);
    this.handleChips.cam.classList.toggle('hidden', !cam);
    this.handleChips.share.classList.toggle('hidden', !screen);
    this.handleChips.rec.classList.toggle('hidden', !rec);
    if (rec) {
      this.handleChips.rec.textContent = recSecs != null
        ? `🔴 REC ${String(Math.floor(recSecs / 60)).padStart(2, '0')}:${String(recSecs % 60).padStart(2, '0')}`
        : '🔴 REC';
    }
    const active = [mic && 'mic menyala', cam && 'kamera menyala', screen && 'share aktif', rec && 'sedang merekam']
      .filter(Boolean).join(', ');
    this.handle.setAttribute('aria-label', active ? `Tampilkan toolbar (${active})` : 'Tampilkan toolbar');
    this.handle.title = active ? `Tampilkan toolbar — ${active}` : 'Tampilkan toolbar';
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
    // Tombol Emote disembunyikan / toolbar diciutkan: menu tidak dibuka.
    if (this.prefs.minimized || this.prefs.hidden.includes('emote')) return;
    this.toggleMenu(this.emoteMenu, this.emoteBtn);
  }

  closeMenus() {
    this.emoteMenu.classList.add('hidden');
    this.statusMenu.classList.add('hidden');
    if (this.settingsMenu) this.settingsMenu.classList.add('hidden');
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
    // Pegangan toolbar ciut ikut menunjukkan media yang sedang aktif.
    this.mediaState = { mic: !!mic, cam: !!cam, screen: !!screen, rec: !!rec, recSecs: recSecs ?? null };
    this.updateHandle();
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
