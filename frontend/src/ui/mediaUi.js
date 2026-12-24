// UI media: strip kamera/peserta (bisa diciutkan; saat tertutup tetap ada
// indikator kecil siapa yang sedang bicara), panggung berbagi layar ala
// Google Meet (presentasi besar, peserta jadi strip kecil di sisi/bawah,
// ukuran Penuh/Sedang/Kecil tersimpan per pengguna), badge REC untuk space
// yang sama, dan tombol aktifkan suara bila autoplay diblokir.
import { h } from '../util.js';

const micIcon = (on) => (on ? '🎙️' : '🔇');

function setVideo(el, track) {
  const id = track ? track.id : '';
  if (el.dataset.track === id) return;
  el.dataset.track = id;
  el.srcObject = track ? new MediaStream([track]) : null;
  if (track) el.play().catch(() => {});
}

export class MediaUi {
  constructor(stage, { onStopShare, onStopRecord, onResumeAudio, focusScene, onToast }) {
    this.cb = { onStopShare, onStopRecord, onResumeAudio, focusScene, onToast };
    this.stageParent = stage;
    this.strip = h('div', { class: 'media-strip' });
    this.rec = h('div', { class: 'rec-badges' });
    this.audioBtn = h('button', { class: 'btn small audio-unlock hidden', title: 'Aktifkan suara peserta', onclick: () => { this.cb.onResumeAudio(); this.cb.focusScene(); } }, '🔈 Suara');
    // Ciutkan/buka strip peserta: keadaan tersimpan per pengguna
    // (localStorage), indikator bicara tetap tampil saat strip tertutup.
    this.stripCollapsed = false;
    this.stripUserId = null;
    this.speakingNames = [];
    this.stripToggle = h('button', {
      class: 'btn small ghost strip-toggle',
      title: 'Sembunyikan/tampilkan panel peserta (mic & kamera)',
      'aria-expanded': 'true',
      onclick: () => { this.setStripCollapsed(!this.stripCollapsed, true); this.cb.focusScene(); },
    }, '👥 Sembunyikan peserta');
    this.speakingChip = h('div', { class: 'speaking-chip glass hidden', title: 'Sedang bicara' });
    this.mediaBar = h('div', { class: 'media-bar hidden' }, this.stripToggle, this.speakingChip);
    this.top = h('div', { class: 'hud hud-top' }, this.rec, this.audioBtn, this.mediaBar, this.strip);

    this.stageVideo = h('video', { autoplay: '', playsinline: '', muted: '' });
    this.stageVideo.muted = true;
    this.stageTitle = h('div', { class: 'title' });
    this.stageTabs = h('div', { class: 'tabs' });
    this.stageStop = h('button', { class: 'btn small danger', title: 'Berhenti berbagi layar', onclick: () => { this.cb.onStopShare(); this.cb.focusScene(); } }, '⏹ Berhenti');
    // Ukuran presentasi (feedback Ci Ame): Penuh/Sedang/Kecil, pilihan
    // tersimpan per pengguna. Penuh & Sedang terkunci di tempat tetap
    // (fixed, tidak bisa digeser — keputusan Tiffany); Kecil melayang
    // bebas diseret/diubah ukuran seperti sebelumnya.
    this.shareSize = 'penuh';
    this.savedShareSize = 'penuh';
    this.sizeBtns = {};
    const sizeDefs = [
      ['penuh', 'Penuh', 'Presentasi memenuhi layar (terkunci di tempat)'],
      ['sedang', 'Sedang', 'Presentasi ukuran sedang di tengah (terkunci di tempat)'],
      ['kecil', 'Kecil', 'Presentasi kecil melayang (bisa digeser)'],
    ];
    this.sizeSeg = h('div', { class: 'size-seg', role: 'group', 'aria-label': 'Ukuran presentasi' },
      sizeDefs.map(([size, label, title]) => {
        const b = h('button', {
          class: 'btn small ghost size-btn', title, 'aria-pressed': 'false',
          onclick: () => { this.setShareSize(size, true); this.cb.focusScene(); },
        }, label);
        b.dataset.size = size;
        this.sizeBtns[size] = b;
        return b;
      }));
    this.stagePip = h('button', { class: 'btn small ghost', title: 'PiP: layar melayang di atas aplikasi lain', onclick: () => { this.togglePip(); this.cb.focusScene(); } }, '🗔 PiP');
    this.fixedPos = null; // {x,y,w,h} koordinat jendela saat Penuh/Sedang
    this.panelInset = 0; // lebar panel kanan yang menimpa area panggung (mobile)
    this.tileCount = 0;
    this.stageEl = h('div', { class: 'screen-stage glass hidden' },
      this.stageBar = h('div', { class: 'bar', title: 'Presentasi terkunci di tempat — pilih Kecil untuk menggeser' }, this.stageTitle, this.stageTabs, h('div', { class: 'grow' }), this.sizeSeg, this.stagePip, this.stageStop),
      h('div', { class: 'video-wrap' }, this.stageVideo),
      this.stageResize = h('div', { class: 'stage-resize', title: 'Seret: ubah ukuran' }));
    stage.append(this.top, this.stageEl);
    this.tiles = new Map();
    this.minimized = false;
    this.floatPos = null; // {x,y,w,h} setelah pengguna menyeret/mengubah ukuran
    try { this.floatPos = JSON.parse(localStorage.getItem('hs_share_float') || 'null'); } catch { this.floatPos = null; }
    this.initFloating();
    // Jendela berubah ukuran: Penuh/Sedang dihitung ulang ke tempat tetapnya
    // (selalu muat area bebas, tombol ukuran tidak pernah keluar layar);
    // Kecil dijepit kembali ke dalam area bebas (tidak tertutup panel kanan).
    window.addEventListener('resize', () => {
      if (this.stageEl.classList.contains('hidden')) return;
      this.applyStage();
    });
    // Panel kanan (chat/orang) dibuka/diciutkan: presentasi menyesuaikan
    // lebar area bebas, tidak tertutup panel. Transisi panel ±250 ms,
    // jadi hitung ulang beberapa kali sampai tata letak menetap.
    const app = this.stageParent.closest ? this.stageParent.closest('.app') : null;
    if (app && typeof MutationObserver !== 'undefined') {
      this.panelObserver = new MutationObserver(() => {
        if (this.stageEl.classList.contains('hidden')) return;
        for (const ms of [0, 90, 200, 340]) setTimeout(() => {
          if (!this.stageEl.classList.contains('hidden')) this.applyStage();
        }, ms);
      });
      this.panelObserver.observe(app, { attributes: true, attributeFilter: ['class'] });
    }
    this.stageId = null;
    this.lastState = null;
  }

  /** Kunci localStorage keadaan strip untuk satu pengguna. */
  stripKey() {
    return this.stripUserId ? `hs_media_strip_collapsed_${this.stripUserId}` : null;
  }

  /** Kunci localStorage ukuran presentasi untuk satu pengguna. */
  shareSizeKey() {
    return this.stripUserId ? `hs_share_size_${this.stripUserId}` : null;
  }

  /** Pilih ukuran presentasi. save=true menyimpan pilihan pengguna. */
  setShareSize(size, save = false) {
    if (!['penuh', 'sedang', 'kecil'].includes(size)) return;
    this.shareSize = size;
    this.minimized = size === 'kecil';
    if (save) {
      this.savedShareSize = size;
      if (this.shareSizeKey()) {
        try { localStorage.setItem(this.shareSizeKey(), size); } catch { /* abaikan */ }
      }
    }
    if (!this.stageEl.classList.contains('hidden')) this.applyStage(true);
  }

  /**
   * Area bebas untuk presentasi (koordinat jendela): area panggung 3D
   * dikurangi panel kanan bila panel menimpanya (mobile: panel melayang
   * di atas panggung; desktop: panggung sudah menyempit sendiri).
   */
  freeRect() {
    const vw = window.innerWidth || this.stageParent.clientWidth || 1280;
    const vh = window.innerHeight || this.stageParent.clientHeight || 800;
    let left = 0; let top = 0; let right = vw; let bottom = vh;
    const sr = this.stageParent.getBoundingClientRect ? this.stageParent.getBoundingClientRect() : null;
    if (sr && sr.width > 0 && sr.height > 0) {
      left = Math.max(0, sr.left); top = Math.max(0, sr.top);
      right = Math.min(vw, sr.right); bottom = Math.min(vh, sr.bottom);
    }
    let panelInset = 0;
    const app = this.stageParent.closest ? this.stageParent.closest('.app') : null;
    const panel = app && app.querySelector ? app.querySelector('.panel') : null;
    if (panel && app && !app.classList.contains('panel-min')) {
      const pr = panel.getBoundingClientRect ? panel.getBoundingClientRect() : null;
      if (pr && pr.width > 0 && pr.left < right && pr.right > left
        && pr.top < bottom && pr.bottom > top && pr.left > left + 40) {
        panelInset = Math.max(0, right - pr.left);
        right = pr.left;
      }
    }
    return {
      left, top, right, bottom,
      width: Math.max(0, right - left), height: Math.max(0, bottom - top),
      panelInset,
      stageLeft: sr ? sr.left : 0, stageTop: sr ? sr.top : 0,
      stageWidth: sr && sr.width > 0 ? sr.width : vw,
      stageHeight: sr && sr.height > 0 ? sr.height : vh,
    };
  }

  /** Kelas tata letak presentasi di panggung + inset panel untuk CSS. */
  updatePresentLayout(free) {
    this.panelInset = free.panelInset;
    const st = this.stageParent.style;
    if (st && st.setProperty) st.setProperty('--present-panel-inset', `${free.panelInset}px`);
    const presenting = !this.stageEl.classList.contains('hidden');
    const rail = presenting && this.shareSize !== 'kecil'
      && free.width >= 920 && free.height >= 420;
    const bottomStrip = presenting && this.shareSize !== 'kecil' && !rail;
    this.stageParent.classList.toggle('presenting', presenting);
    this.stageParent.classList.toggle('present-rail', rail);
    this.stageParent.classList.toggle('present-bottom', bottomStrip);
    return rail;
  }

  /** Ciutkan/buka strip peserta. save=true menyimpan pilihan pengguna. */
  setStripCollapsed(collapsed, save = false) {
    this.stripCollapsed = !!collapsed;
    this.strip.classList.toggle('collapsed', this.stripCollapsed);
    this.stripToggle.textContent = this.stripCollapsed ? '👥 Tampilkan peserta' : '👥 Sembunyikan peserta';
    this.stripToggle.setAttribute('aria-expanded', String(!this.stripCollapsed));
    this.applySpeakingChip();
    if (save && this.stripKey()) {
      try { localStorage.setItem(this.stripKey(), this.stripCollapsed ? '1' : '0'); } catch { /* abaikan */ }
    }
  }

  /** Indikator kecil siapa yang bicara, hanya saat strip tertutup. */
  applySpeakingChip() {
    const show = this.stripCollapsed && this.speakingNames.length > 0;
    this.speakingChip.classList.toggle('hidden', !show);
    if (show) this.speakingChip.textContent = `🎙️ ${this.speakingNames.join(', ')}`;
  }

  /** Tandai tile orang yang lagi ngomong (ring menyala). ids: Set id pemain. */
  setSpeaking(ids, myId) {
    const names = [];
    for (const [k, t] of this.tiles) {
      const on = k === 'me' ? ids.has(myId) : ids.has(Number(k.slice(1)));
      t.el.classList.toggle('speaking', !!on);
      if (on && t.name) names.push(t.name.replace(/ \(kamu\)$/, ' (kamu)'));
    }
    this.speakingNames = names;
    this.applySpeakingChip();
  }

  /** Panel share melayang: seret bilah judul untuk pindah, seret pojok kanan
   *  bawah untuk mengubah ukuran. Posisi/ukuran tersimpan di localStorage.
   *  Klik dua kali bilah judul = kembali ke posisi bawaan. */
  initFloating() {
    const el = this.stageEl;
    const clampPos = () => {
      if (!this.floatPos) return;
      // Area bebas relatif panggung: panel kecil tidak boleh tertutup
      // panel kanan yang terbuka.
      const free = this.freeRect();
      const pw = Math.max(160, free.right - free.stageLeft);
      const ph = Math.max(160, free.stageHeight);
      const f = this.floatPos;
      f.w = Math.max(240, Math.min(f.w, Math.max(240, pw - 16)));
      f.h = Math.max(160, Math.min(f.h, ph - 16));
      f.x = Math.max(0, Math.min(f.x, Math.max(0, pw - f.w)));
      f.y = Math.max(0, Math.min(f.y, ph - 48));
    };
    const apply = () => {
      if (this.fixedPos) return; // posisi fixed tidak ditimpa posisi melayang
      if (!this.floatPos) { el.style.left = el.style.top = el.style.width = el.style.height = el.style.right = el.style.bottom = ''; return; }
      clampPos();
      const f = this.floatPos;
      el.style.left = `${f.x}px`; el.style.top = `${f.y}px`;
      el.style.width = `${f.w}px`; el.style.height = `${f.h}px`;
      el.style.right = 'auto'; el.style.bottom = 'auto';
    };
    this.applyFloat = apply;
    const save = () => { try { localStorage.setItem('hs_share_float', JSON.stringify(this.floatPos)); } catch { /* abaikan */ } };
    const startFromCurrent = () => {
      if (this.floatPos) return;
      const r = el.getBoundingClientRect();
      const pr = this.stageParent.getBoundingClientRect();
      this.floatPos = { x: r.left - pr.left, y: r.top - pr.top, w: r.width, h: r.height };
    };
    const drag = (handle, mode) => {
      handle.addEventListener('pointerdown', (e) => {
        if (this.fixedPos) return; // panel besar terkunci: tidak bisa diseret/diubah ukuran
        if (e.button !== 0 || e.target.closest('button')) return;
        e.preventDefault();
        startFromCurrent();
        const sx = e.clientX, sy = e.clientY;
        const orig = { ...this.floatPos };
        handle.setPointerCapture(e.pointerId);
        const move = (ev) => {
          if (mode === 'move') {
            this.floatPos.x = orig.x + ev.clientX - sx;
            this.floatPos.y = orig.y + ev.clientY - sy;
          } else {
            this.floatPos.w = orig.w + ev.clientX - sx;
            this.floatPos.h = orig.h + ev.clientY - sy;
          }
          apply();
        };
        const up = () => {
          handle.removeEventListener('pointermove', move);
          handle.removeEventListener('pointerup', up);
          handle.removeEventListener('pointercancel', up);
          save();
        };
        handle.addEventListener('pointermove', move);
        handle.addEventListener('pointerup', up);
        handle.addEventListener('pointercancel', up);
      });
    };
    drag(this.stageBar, 'move');
    drag(this.stageResize, 'resize');
    this.stageBar.addEventListener('dblclick', (e) => {
      if (this.fixedPos || e.target.closest('button')) return;
      this.floatPos = null;
      try { localStorage.removeItem('hs_share_float'); } catch { /* abaikan */ }
      apply();
      this.applyStage();
    });
  }

  /** Picture-in-picture pada video share (bila browser mendukung). */
  async togglePip() {
    const v = this.stageVideo;
    try {
      if (document.pictureInPictureElement) { await document.exitPictureInPicture(); return; }
      if (!document.pictureInPictureEnabled || !v.requestPictureInPicture) {
        if (this.cb.onToast) this.cb.onToast('Browser ini tidak mendukung PiP.', { type: 'error', timeout: 6000 });
        return;
      }
      if (!v.srcObject) {
        if (this.cb.onToast) this.cb.onToast('Belum ada layar untuk PiP.');
        return;
      }
      v.disablePictureInPicture = false;
      await v.requestPictureInPicture();
    } catch (e) {
      if (this.cb.onToast) this.cb.onToast(`PiP gagal dibuka: ${e.message || e}`, { type: 'error', timeout: 6000 });
    }
  }

  /**
   * Penuh/Sedang: tempat tetap (fixed) di area bebas jendela — peserta
   * jadi strip kecil di sisi kanan (area lebar) atau di bawah presentasi
   * (area sempit), toolbar tetap terlihat di bawah, panel kanan yang
   * terbuka tidak menutupi presentasi. Ukuran mengikuti aspek sumber
   * (proporsi tidak kepotong, video tetap object-fit: contain) dan
   * selalu muat area bebas, jadi bilah judul + tombol ukuran selalu
   * terjangkau. Dihitung ulang tiap applyStage/resize/panel berubah.
   */
  lockFixed() {
    if (this.shareSize === 'kecil') return;
    const free = this.freeRect();
    const rail = this.updatePresentLayout(free);
    const barH = this.stageBar.offsetHeight || 42;
    const aspect = Math.min(3.5, Math.max(0.4,
      (this.stageVideo.videoWidth && this.stageVideo.videoHeight)
        ? this.stageVideo.videoWidth / this.stageVideo.videoHeight : 16 / 9));
    // Ruang untuk strip peserta + REC (hud-top): sisi kanan bila rail,
    // baris di bawah presentasi bila sempit. Tanpa peserta/REC tidak
    // perlu ruang cadangan.
    const hudVisible = this.tileCount > 0 || this.rec.children.length > 0
      || !this.audioBtn.classList.contains('hidden');
    const reserveRight = rail && hudVisible ? 164 : 0;
    const reserveStrip = !rail && hudVisible
      ? (this.tileCount > 0 && !this.stripCollapsed ? 76 : 44) : 0;
    const topPad = 8;
    const bottomPad = free.height > 420 ? 92 : 56; // toolbar bawah
    const minW = Math.min(160, Math.max(80, free.width - 16));
    let availW = Math.max(minW, free.width - 16 - reserveRight);
    let availH = Math.max(barH + 60, free.height - topPad - bottomPad - reserveStrip);
    if (this.shareSize === 'sedang') {
      availW = Math.min(availW, Math.max(320, free.width * 0.72));
      availH = Math.min(availH, Math.max(240, free.height * 0.74));
    }
    let w = availW;
    let hgt = w / aspect + barH;
    if (hgt > availH) { hgt = availH; w = Math.max(minW, (hgt - barH) * aspect); }
    if (w > availW) { w = availW; hgt = w / aspect + barH; }
    const areaW = Math.max(minW, free.width - 16 - reserveRight);
    const x = free.left + 8 + Math.max(0, (areaW - w) / 2);
    const y = free.top + topPad + Math.max(0, (availH - hgt) / 2);
    this.fixedPos = { x, y, w, h: hgt };
    this.applyFixed();
  }

  applyFixed() {
    if (!this.fixedPos) return;
    const f = this.fixedPos;
    const el = this.stageEl;
    el.classList.add('fixed-locked');
    el.style.position = 'fixed';
    el.style.left = `${f.x}px`; el.style.top = `${f.y}px`;
    el.style.width = `${f.w}px`; el.style.height = `${f.h}px`;
    el.style.right = 'auto'; el.style.bottom = 'auto'; el.style.zIndex = '60';
  }

  /** Lepas keadaan fixed (panel diperkecil / share selesai). */
  unlockFixed() {
    if (!this.fixedPos) return;
    this.fixedPos = null;
    const el = this.stageEl;
    el.classList.remove('fixed-locked');
    el.style.position = el.style.left = el.style.top = el.style.width = el.style.height = el.style.right = el.style.bottom = el.style.zIndex = '';
  }

  applyStage(fromToggle = false) {
    this.minimized = this.shareSize === 'kecil';
    this.stageEl.classList.toggle('mini', this.minimized);
    for (const size of ['penuh', 'sedang', 'kecil']) {
      this.stageEl.classList.toggle(`size-${size}`, this.shareSize === size);
      const b = this.sizeBtns[size];
      if (b) {
        b.classList.toggle('active', this.shareSize === size);
        b.setAttribute('aria-pressed', String(this.shareSize === size));
      }
    }
    this.stageBar.title = this.minimized
      ? 'Seret: pindah · klik dua kali: posisi bawaan'
      : 'Presentasi terkunci di tempat — pilih Kecil untuk menggeser';
    if (!this.minimized) { this.lockFixed(); return; }
    if (this.fixedPos) this.unlockFixed();
    this.updatePresentLayout(this.freeRect());
    if (this.floatPos && this.applyFloat) {
      if (fromToggle) {
        // Beralih ke Kecil saat melayang: ukuran pratinjau, posisi tetap
        // (lalu dijepit ke area bebas oleh applyFloat).
        const free = this.freeRect();
        this.floatPos.w = Math.min(320, Math.max(240, free.width - 16));
        this.floatPos.h = 220;
        try { localStorage.setItem('hs_share_float', JSON.stringify(this.floatPos)); } catch { /* abaikan */ }
      }
      this.applyFloat();
    }
  }

  /**
   * state: { me:{id,name,mic,camTrack,screen,recordingSecs}, peers:[{id,name,mic,cam,screen,recording,main,screenStream,conn}], audioBlocked }
   */
  render(state) {
    this.lastState = state;
    const { me, peers } = state;
    if (me.id && this.stripUserId !== me.id) {
      this.stripUserId = me.id;
      let saved = null;
      try { saved = localStorage.getItem(this.stripKey()); } catch { /* abaikan */ }
      this.setStripCollapsed(saved === '1');
      let savedSize = null;
      try { savedSize = localStorage.getItem(this.shareSizeKey()); } catch { /* abaikan */ }
      this.savedShareSize = ['penuh', 'sedang', 'kecil'].includes(savedSize) ? savedSize : 'penuh';
      if (this.stageId == null) this.shareSize = this.savedShareSize;
    }
    this.audioBtn.classList.toggle('hidden', !state.audioBlocked || !peers.length);

    // --- REC: siapa pun di space ini (termasuk kamu) yang sedang merekam ---
    // Dibangun ulang hanya bila isinya berubah (supaya tombol tidak terganti saat diklik).
    const recKey = JSON.stringify([me.recordingSecs != null, peers.filter((pp) => pp.recording).map((pp) => pp.name)]);
    if (recKey !== this.recKey) {
      this.recKey = recKey;
      this.rec.innerHTML = '';
      this.recTimer = null;
      if (me.recordingSecs != null) {
        this.recTimer = h('span', {});
        this.rec.append(h('div', { class: 'rec-badge mine' },
          h('span', { class: 'dot' }), this.recTimer,
          h('button', { class: 'btn small', title: 'Berhenti merekam & simpan file', onclick: () => { this.cb.onStopRecord(); this.cb.focusScene(); } }, '⏹ Simpan')));
      }
      for (const p of peers.filter((pp) => pp.recording)) {
        this.rec.append(h('div', { class: 'rec-badge', title: `${p.name} sedang merekam space ini` }, h('span', { class: 'dot' }), `REC · ${p.name}`));
      }
    }
    if (this.recTimer) {
      const s = me.recordingSecs;
      this.recTimer.textContent = `REC ${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
    }

    // --- strip peserta ---
    const want = new Map();
    if (me.camTrack) want.set('me', { name: `${me.name} (kamu)`, mic: me.mic, track: me.camTrack, self: true });
    for (const p of peers) {
      const vt = p.cam && p.main ? p.main.getVideoTracks()[0] : null;
      want.set(`p${p.id}`, { name: p.name, mic: p.mic, track: vt || null, conn: p.conn });
    }
    for (const [k, t] of this.tiles) if (!want.has(k)) { t.video.srcObject = null; t.el.remove(); this.tiles.delete(k); }
    for (const [k, w] of want) {
      let t = this.tiles.get(k);
      if (!t) {
        const video = h('video', { autoplay: '', playsinline: '', muted: '' });
        video.muted = true;
        const label = h('div', { class: 'lbl' });
        const el = h('div', { class: 'tile' }, video, label);
        t = { el, video, label };
        this.tiles.set(k, t);
        this.strip.append(el);
      }
      t.name = w.name;
      t.el.classList.toggle('cam', !!w.track);
      t.el.classList.toggle('self', !!w.self);
      // !! penting: tile sendiri tidak punya conn; toggle(nama, undefined)
      // MEMBALIK kelas tiap render, sehingga tile sendiri berdenyut
      // opak<->transparan (.tile.pending opacity .6) tiap render berkala.
      t.el.classList.toggle('pending', !!w.conn && w.conn !== 'connected');
      t.el.title = w.conn && w.conn !== 'connected' ? `Menyambung (${w.conn})…` : w.name;
      setVideo(t.video, w.track);
      t.label.textContent = `${micIcon(w.mic)} ${w.name}`;
    }
    this.tileCount = want.size;
    this.strip.classList.toggle('hidden', want.size === 0);
    this.mediaBar.classList.toggle('hidden', want.size === 0);

    // --- panggung berbagi layar ---
    const sharers = [];
    if (me.screen) sharers.push({ id: me.id, name: 'Kamu', track: me.screen.getVideoTracks()[0] || null, mine: true });
    for (const p of peers) if (p.screen) sharers.push({ id: p.id, name: p.name, track: p.screenStream ? p.screenStream.getVideoTracks()[0] || null : null });
    if (!sharers.length) {
      // Presentasi berakhir: kembali ke kantor 3D normal, tidak ada sisa
      // tata letak presentasi (kelas presenting/strip sisi-bawah/inset).
      if (this.fixedPos) this.unlockFixed();
      this.stageEl.classList.add('hidden');
      this.stageParent.classList.remove('presenting', 'present-rail', 'present-bottom');
      this.panelInset = 0;
      const st = this.stageParent.style;
      if (st && st.setProperty) st.setProperty('--present-panel-inset', '0px');
      setVideo(this.stageVideo, null);
      this.stageId = null;
      return;
    }
    if (!sharers.some((s) => s.id === this.stageId)) {
      this.stageId = sharers[0].id;
      // Layarmu sendiri tampil sebagai pratinjau Kecil di pojok: presentasi
      // besar menutupi avatar, lantai, minimap, dan joystick, sehingga
      // pembagi layar tidak bisa (dan tidak terlihat) berjalan keluar.
      // Pilihan ukuran tersimpan tidak ditimpa; Penuh/Sedang tetap bisa
      // dipilih manual. Penonton memakai ukuran tersimpan (bawaan Penuh).
      this.shareSize = sharers[0].mine ? 'kecil' : this.savedShareSize;
      this.minimized = this.shareSize === 'kecil';
      // Panel kecil jangan mewarisi ukuran besar dari posisi melayang lama.
      if (this.minimized && this.floatPos) {
        this.floatPos.w = Math.min(this.floatPos.w, 320);
        this.floatPos.h = Math.min(this.floatPos.h, 220);
      }
    }
    const cur = sharers.find((s) => s.id === this.stageId);
    this.stageEl.classList.remove('hidden');
    this.applyStage();
    this.stageTitle.textContent = cur.mine ? '🖥 Kamu berbagi layar' : `🖥 ${cur.name} berbagi layar`;
    this.stageStop.classList.toggle('hidden', !me.screen);
    const tabKey = sharers.length > 1 ? JSON.stringify([this.stageId, sharers.map((s) => [s.id, s.name])]) : '';
    if (tabKey !== this.tabKey) {
      this.tabKey = tabKey;
      this.stageTabs.innerHTML = '';
      if (sharers.length > 1) {
        for (const s of sharers) {
          this.stageTabs.append(h('button', { class: `btn small ${s.id === this.stageId ? '' : 'ghost'}`, onclick: () => { this.stageId = s.id; this.render(this.lastState); this.cb.focusScene(); } }, s.name));
        }
      }
    }
    setVideo(this.stageVideo, cur.track);
    this.stageEl.classList.toggle('waiting', !cur.track);
  }

  /** Sumber gambar untuk perekam (video yang sedang tampil di UI ini). */
  recordingScene(title) {
    const st = this.lastState;
    const screen = !this.stageEl.classList.contains('hidden') && this.stageVideo.srcObject
      ? { el: this.stageVideo, name: (this.stageTitle.textContent.includes('Kamu') ? 'Kamu' : this.stageTitle.textContent.replace(/^🖥 /, '').replace(/ berbagi layar$/, '')) }
      : null;
    const cams = [];
    for (const [, t] of this.tiles) cams.push({ el: t.el.classList.contains('cam') ? t.video : null, name: t.label.textContent.replace(/^\S+ /, '') });
    if (st && !st.me.camTrack) cams.unshift({ el: null, name: `${st.me.name} (kamu)` });
    return { title, screen, cams };
  }
}
