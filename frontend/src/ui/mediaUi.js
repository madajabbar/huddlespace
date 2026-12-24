// UI media: strip kamera/peserta di atas (bisa diciutkan; saat tertutup
// tetap ada indikator kecil siapa yang sedang bicara), panggung besar untuk
// berbagi layar, badge REC untuk space yang sama, dan tombol aktifkan suara
// bila autoplay diblokir.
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
    this.stageMin = h('button', { class: 'btn small ghost', title: 'Perkecil panel layar', onclick: () => { this.minimized = !this.minimized; this.applyStage(true); this.cb.focusScene(); } }, 'Perkecil');
    this.stagePip = h('button', { class: 'btn small ghost', title: 'PiP: layar melayang di atas aplikasi lain', onclick: () => { this.togglePip(); this.cb.focusScene(); } }, '🗔 PiP');
    // Perilaku bawaan (feedback Tiffany): panel DIPERBESAR = terkunci di
    // tempat tetap (fixed, tidak bisa digeser/diubah ukuran); panel KECIL
    // bebas diseret/diubah ukuran. Tidak ada lagi tombol Kunci/Lepas —
    // Perkecil selalu terjangkau karena panel besar selalu muat jendela.
    this.fixedPos = null; // {x,y,w,h} koordinat jendela saat panel besar
    this.stageEl = h('div', { class: 'screen-stage glass hidden' },
      this.stageBar = h('div', { class: 'bar', title: 'Panel besar terkunci di tempat — Perkecil untuk menggeser' }, this.stageTitle, this.stageTabs, h('div', { class: 'grow' }), this.stagePip, this.stageStop, this.stageMin),
      h('div', { class: 'video-wrap' }, this.stageVideo),
      this.stageResize = h('div', { class: 'stage-resize', title: 'Seret: ubah ukuran' }));
    stage.append(this.top, this.stageEl);
    this.tiles = new Map();
    this.minimized = false;
    this.floatPos = null; // {x,y,w,h} setelah pengguna menyeret/mengubah ukuran
    try { this.floatPos = JSON.parse(localStorage.getItem('hs_share_float') || 'null'); } catch { this.floatPos = null; }
    this.initFloating();
    // Jendela berubah ukuran: panel besar dihitung ulang ke tempat tetapnya
    // (selalu muat, tombol Perkecil tidak pernah keluar layar); panel kecil
    // dijepit kembali ke dalam area panggung.
    window.addEventListener('resize', () => {
      if (this.stageEl.classList.contains('hidden')) return;
      if (!this.minimized) this.lockFixed();
      else if (this.applyFloat) this.applyFloat();
    });
    this.stageId = null;
    this.lastState = null;
  }

  /** Kunci localStorage keadaan strip untuk satu pengguna. */
  stripKey() {
    return this.stripUserId ? `hs_media_strip_collapsed_${this.stripUserId}` : null;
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
      const pw = this.stageParent.clientWidth || window.innerWidth;
      const ph = this.stageParent.clientHeight || window.innerHeight;
      const f = this.floatPos;
      f.w = Math.max(240, Math.min(f.w, pw - 16));
      f.h = Math.max(160, Math.min(f.h, ph - 16));
      f.x = Math.max(0, Math.min(f.x, pw - 80));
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
   * Panel besar: tempat tetap (fixed) di tengah area bebas jendela —
   * di bawah strip peserta, di atas toolbar. Ukuran mengikuti aspek
   * sumber (proporsi tidak kepotong, video tetap object-fit: contain)
   * dan selalu muat jendela, jadi bilah judul + tombol Perkecil selalu
   * terjangkau. Dihitung ulang tiap applyStage/resize: hasilnya sama
   * selama jendela & aspek sumber sama (tidak bergeser sendiri).
   */
  lockFixed() {
    if (this.minimized) return;
    const vw = window.innerWidth || this.stageParent.clientWidth || 1280;
    const vh = window.innerHeight || this.stageParent.clientHeight || 800;
    const barH = this.stageBar.offsetHeight || 42;
    const aspect = Math.min(3.5, Math.max(0.4,
      (this.stageVideo.videoWidth && this.stageVideo.videoHeight)
        ? this.stageVideo.videoWidth / this.stageVideo.videoHeight : 16 / 9));
    const top = vh > 400 ? 70 : 8;
    const bottom = vh > 400 ? 92 : 8;
    const availW = Math.max(160, vw - 32);
    const availH = Math.max(barH + 60, vh - top - bottom);
    let w = availW;
    let hgt = w / aspect + barH;
    if (hgt > availH) { hgt = availH; w = Math.max(160, (hgt - barH) * aspect); }
    if (w > availW) { w = availW; hgt = w / aspect + barH; }
    const x = Math.max(8, Math.min((vw - w) / 2, Math.max(8, vw - w - 8)));
    const y = Math.max(8, Math.min(top + (availH - hgt) / 2, Math.max(8, vh - hgt - 8)));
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
    this.stageEl.classList.toggle('mini', this.minimized);
    this.stageMin.textContent = this.minimized ? 'Perbesar' : 'Perkecil';
    this.stageMin.title = this.minimized
      ? 'Perbesar panel layar (terkunci di tempat tetap)'
      : 'Perkecil panel layar (lalu bisa digeser)';
    this.stageBar.title = this.minimized
      ? 'Seret: pindah · klik dua kali: posisi bawaan'
      : 'Panel besar terkunci di tempat — Perkecil untuk menggeser';
    if (!this.minimized) { this.lockFixed(); return; }
    if (this.fixedPos) this.unlockFixed();
    if (this.floatPos && this.applyFloat) {
      if (fromToggle) {
        // Perkecil/Perbesar saat melayang: ubah ukuran, posisi tetap.
        const pw = this.stageParent.clientWidth || window.innerWidth;
        const ph = this.stageParent.clientHeight || window.innerHeight;
        this.floatPos.w = this.minimized ? 320 : Math.min(960, pw - 32);
        this.floatPos.h = this.minimized ? 220 : Math.min(620, ph - 140);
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
    this.strip.classList.toggle('hidden', want.size === 0);
    this.mediaBar.classList.toggle('hidden', want.size === 0);

    // --- panggung berbagi layar ---
    const sharers = [];
    if (me.screen) sharers.push({ id: me.id, name: 'Kamu', track: me.screen.getVideoTracks()[0] || null, mine: true });
    for (const p of peers) if (p.screen) sharers.push({ id: p.id, name: p.name, track: p.screenStream ? p.screenStream.getVideoTracks()[0] || null : null });
    if (!sharers.length) {
      if (this.fixedPos) this.unlockFixed();
      this.stageEl.classList.add('hidden');
      setVideo(this.stageVideo, null);
      this.stageId = null;
      return;
    }
    if (!sharers.some((s) => s.id === this.stageId)) {
      this.stageId = sharers[0].id;
      // Layarmu sendiri tampil sebagai pratinjau kecil di pojok: panggung besar
      // menutupi avatar, lantai, minimap, dan joystick, sehingga pembagi layar
      // tidak bisa (dan tidak terlihat) berjalan keluar. Penonton tetap mendapat
      // panggung besar. "Perbesar" tetap tersedia.
      this.minimized = !!sharers[0].mine;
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
