// Mediashare: panel layar bersama di dalam space (zona) yang sama.
// YouTube lewat embed resmi youtube-nocookie + API postMessage untuk sinkron
// putar/jeda dari pembagi/admin; gambar dari unggahan server. Hanya penghuni
// space itu yang menerima dari server.
import { h } from '../util.js';

export class MediashareUi {
  constructor(stage, { onSetUrl, onSetImage, onClose, onControl, focusScene }) {
    this.cb = { onSetUrl, onSetImage, onClose, onControl, focusScene };
    this.share = null;
    this.meId = null;
    this.isAdmin = false;
    this.zoneName = '';
    this.receivedAt = 0;
    this.minimized = false;

    this.title = h('span', { class: 'ms-title' }, '📺 Mediashare');
    this.body = h('div', { class: 'ms-body' });
    this.foot = h('div', { class: 'ms-foot' });
    this.el = h('div', { class: 'mediashare glass hidden' },
      h('div', { class: 'ms-bar' }, this.title, h('div', { class: 'grow' }),
        h('button', { class: 'btn small ghost', onclick: () => { this.minimized = !this.minimized; this.render(); } }, 'Perkecil'),
        h('button', { class: 'btn small ghost', onclick: () => this.hideForm() }, '✕')),
      this.body, this.foot);
    stage.append(this.el);
    this.formOpen = false;
  }

  /** share: ShareView|null dari server. */
  set(share, { meId, isAdmin, zoneName }) {
    const prevKey = this.share ? `${this.share.kind}:${this.share.youtube_id || this.share.image}` : '';
    this.share = share;
    this.meId = meId;
    this.isAdmin = isAdmin;
    if (zoneName) this.zoneName = zoneName;
    this.receivedAt = performance.now() / 1000;
    const key = share ? `${share.kind}:${share.youtube_id || share.image}` : '';
    if (key !== prevKey) this.iframe = null;
    this.render();
    if (share && this.iframe && share.kind === 'youtube') this.syncPlayer();
  }

  openForm(zoneName) {
    this.zoneName = zoneName || this.zoneName;
    this.formOpen = true;
    this.render();
  }

  hideForm() {
    this.formOpen = false;
    this.render();
    this.cb.focusScene();
  }

  get canControl() {
    return this.share && (this.share.by === this.meId || this.isAdmin);
  }

  /** Posisi putar perkiraan sekarang (dari view server + waktu berlalu). */
  estPosition() {
    if (!this.share) return 0;
    const el = performance.now() / 1000 - this.receivedAt;
    return this.share.position_secs + (this.share.playing ? el : 0);
  }

  syncPlayer() {
    const win = this.iframe && this.iframe.contentWindow;
    if (!win || !this.share) return;
    const cmd = (func, args = []) => win.postMessage(JSON.stringify({ event: 'command', func, args }), 'https://www.youtube-nocookie.com');
    cmd('seekTo', [Math.max(0, this.estPosition()), true]);
    cmd(this.share.playing ? 'playVideo' : 'pauseVideo');
  }

  render() {
    const s = this.share;
    if (!s && !this.formOpen) { this.el.classList.add('hidden'); return; }
    this.el.classList.remove('hidden');
    this.el.classList.toggle('mini', this.minimized);
    this.title.textContent = s
      ? `📺 ${s.by_name} membagikan ${s.kind === 'youtube' ? 'YouTube' : 'gambar'}${this.zoneName ? ` · ${this.zoneName}` : ''}`
      : `📺 Mediashare${this.zoneName ? ` · ${this.zoneName}` : ''}`;
    this.body.innerHTML = '';
    this.foot.innerHTML = '';
    if (s && !this.minimized) {
      if (s.kind === 'youtube') {
        if (!this.iframe) {
          const start = Math.floor(Math.max(0, this.estPosition()));
          this.iframe = h('iframe', {
            class: 'ms-frame',
            src: `https://www.youtube-nocookie.com/embed/${encodeURIComponent(s.youtube_id)}?enablejsapi=1&rel=0&autoplay=1&start=${start}`,
            title: 'Video YouTube bersama',
            allow: 'autoplay; encrypted-media; picture-in-picture; fullscreen',
            allowfullscreen: '',
            referrerpolicy: 'strict-origin-when-cross-origin',
          });
          this.iframe.addEventListener('load', () => setTimeout(() => this.syncPlayer(), 600));
        }
        this.body.append(this.iframe);
      } else {
        this.body.append(h('img', { class: 'ms-img', src: `/api/mediashare/images/${encodeURIComponent(s.image)}`, alt: `Gambar dari ${s.by_name}` }));
      }
    }
    if (s) {
      if (s.kind === 'youtube' && this.canControl) {
        this.foot.append(
          h('button', { class: 'btn small', onclick: () => this.cb.onControl(true, this.estPosition()) }, '▶ Putar untuk semua'),
          h('button', { class: 'btn small ghost', onclick: () => this.cb.onControl(false, this.estPosition()) }, '⏸ Jeda untuk semua'));
      } else if (s.kind === 'youtube') {
        this.foot.append(h('span', { class: 'note' }, s.playing ? 'Sedang diputar bersama.' : 'Sedang dijeda oleh pembagi.'));
      }
      if (this.canControl) {
        this.foot.append(h('button', { class: 'btn small danger', onclick: () => this.cb.onClose() }, '⏹ Tutup mediashare'));
      }
      this.foot.append(h('button', { class: 'btn small ghost', onclick: () => { this.formOpen = !this.formOpen; this.render(); } }, 'Ganti media'));
    }
    if (this.formOpen) {
      const url = h('input', { placeholder: 'Tempel tautan YouTube (youtube.com / youtu.be)…', autocomplete: 'off' });
      const file = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', style: { display: 'none' } });
      file.addEventListener('change', () => {
        const f = file.files && file.files[0];
        file.value = '';
        if (f) this.cb.onSetImage(f);
      });
      this.foot.append(h('div', { class: 'ms-form' },
        h('div', { class: 'note' }, 'Hanya penghuni space ini yang melihat. Satu mediashare aktif per space; membagikan yang baru mengganti yang lama.'),
        h('div', { class: 'ms-row' }, url,
          h('button', { class: 'btn small', onclick: () => { const v = url.value.trim(); if (v) this.cb.onSetUrl(v); } }, 'Bagikan YouTube')),
        h('div', { class: 'ms-row' },
          h('button', { class: 'btn small ghost', onclick: () => file.click() }, '🖼️ Unggah gambar (PNG/JPG/WebP, maks 5 MB)'),
          file)));
      setTimeout(() => url.focus(), 0);
    }
  }
}
