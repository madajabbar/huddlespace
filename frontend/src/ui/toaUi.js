// Toa pengumuman (Tahap 3): banner ke seluruh kantor + form menulis pengumuman.
// Banner tampil di layar semua orang (nama + isi + sisa waktu). Tombol berhenti
// hanya untuk pengumum; admin bisa mematikan toa orang lain.
import { h } from '../util.js';
import { spaceName } from '../brand.js';

export class ToaUi {
  constructor(stage, { onStop, onAdminStop, onActivateAudio }) {
    this.onStop = onStop;
    this.onAdminStop = onAdminStop;
    this.onActivateAudio = onActivateAudio;
    this.el = h('div', { class: 'toa hidden', role: 'status', 'aria-live': 'polite' });
    this.who = h('span', { class: 'toa-who' });
    this.text = h('span', { class: 'toa-text' });
    this.left = h('span', { class: 'toa-left' });
    this.stopBtn = h('button', { class: 'btn small', type: 'button', onclick: () => this.onStop && this.onStop() }, '⏹ Berhenti');
    this.adminBtn = h('button', { class: 'btn small ghost', type: 'button', onclick: () => this.onAdminStop && this.onAdminStop() }, 'Admin: matikan');
    this.audioBtn = h('button', { class: 'btn small ghost hidden', type: 'button', onclick: () => this.onActivateAudio && this.onActivateAudio() }, '🔊 Aktifkan suara toa');
    this.icon = h('span', { class: 'toa-ico' }, '📢');
    this.el.append(this.icon, this.who, this.text, this.left, this.audioBtn, this.stopBtn, this.adminBtn);
    stage.append(this.el);
    this.compose = null;
    this.toa = null;
    this.el.classList.add('hidden');
  }

  /** Tampilkan/sembunyikan banner. opts: { mine, isAdmin, endAt, blocked } */
  set(toa, opts = {}) {
    this.toa = toa;
    if (!toa) {
      this.el.classList.add('hidden');
      return;
    }
    this.el.classList.remove('hidden');
    this.endAt = opts.endAt;
    const voice = toa.kind === 'voice';
    this.icon.textContent = voice ? '🎙️' : '📢';
    this.who.textContent = voice
      ? `${toa.name} · PENGUMUMAN SUARA ${spaceName().toUpperCase()}`
      : `${toa.name} · TOA ${spaceName().toUpperCase()}`;
    this.text.textContent = voice ? 'sedang mengumumkan dengan suara — dengarkan' : toa.text;
    const mine = !!opts.mine;
    this.stopBtn.classList.toggle('hidden', !mine);
    this.adminBtn.classList.toggle('hidden', mine || !opts.isAdmin);
    this.audioBtn.classList.toggle('hidden', !opts.blocked);
    this.tick();
  }

  /** Perbarui sisa waktu (dipanggil tiap 0,25 dtk). */
  tick(now = performance.now() / 1000) {
    if (!this.toa) return;
    const left = this.endAt !== undefined ? Math.max(0, this.endAt - now) : Math.max(0, this.toa.secs_left || 0);
    this.left.textContent = `${Math.ceil(left)} dtk`;
  }

  /** Form menulis pengumuman. `onSend(text)` dipanggil saat kirim. */
  openCompose(onSend) {
    if (this.compose) { const t = [...document.body.querySelectorAll('textarea')].pop(); t && t.focus(); return; }
    const ta = h('textarea', { maxlength: '200', rows: '3', placeholder: 'Tulis pengumuman untuk seluruh kantor… (maks 200 karakter)' });
    const err = h('div', { class: 'form-error' });
    const send = h('button', { class: 'btn', type: 'submit' }, '📢 Umumkan');
    const cancel = h('button', { class: 'btn ghost', type: 'button', onclick: () => this.closeCompose() }, 'Batal');
    const form = h('form', { class: 'modal toa-modal' },
      h('h2', {}, `📢 Toa ${spaceName()}`),
      h('p', { class: 'sub' }, 'Teks tampil sebagai banner di semua layar. Bila mic menyala, suaramu terdengar semua orang selama toa aktif (maks 30 detik).'),
      h('label', { class: 'field' }, h('span', {}, 'Isi pengumuman'), ta),
      err,
      h('div', { class: 'modal-foot' }, cancel, send));
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const text = ta.value.trim();
      if (!text) { err.textContent = 'Tulis isi pengumumannya dulu.'; return; }
      this.closeCompose();
      onSend(text);
    });
    this.compose = h('div', { class: 'modal-wrap', onclick: (e) => { if (e.target === this.compose) this.closeCompose(); } }, form);
    document.body.append(this.compose);
    setTimeout(() => ta.focus(), 0);
    document.addEventListener('keydown', this._esc = (e) => { if (e.key === 'Escape') this.closeCompose(); });
  }

  closeCompose() {
    if (!this.compose) return;
    // Lepas fokus dulu supaya shortcut (T, Spasi, …) langsung jalan lagi.
    const a = document.activeElement;
    for (let n = a; n; n = n.parentNode) if (n === this.compose) { a.blur(); break; }
    this.compose.remove();
    this.compose = null;
    document.removeEventListener('keydown', this._esc);
  }
}
