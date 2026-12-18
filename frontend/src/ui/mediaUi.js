// UI media: strip kamera/peserta di atas, panggung besar untuk berbagi layar,
// badge REC untuk space yang sama, dan tombol aktifkan suara bila autoplay diblokir.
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
  constructor(stage, { onStopShare, onStopRecord, onResumeAudio, focusScene }) {
    this.cb = { onStopShare, onStopRecord, onResumeAudio, focusScene };
    this.strip = h('div', { class: 'media-strip' });
    this.rec = h('div', { class: 'rec-badges' });
    this.audioBtn = h('button', { class: 'btn small audio-unlock hidden', onclick: () => { this.cb.onResumeAudio(); this.cb.focusScene(); } }, '🔈 Klik untuk mengaktifkan suara');
    this.top = h('div', { class: 'hud hud-top' }, this.rec, this.audioBtn, this.strip);

    this.stageVideo = h('video', { autoplay: '', playsinline: '', muted: '' });
    this.stageVideo.muted = true;
    this.stageTitle = h('div', { class: 'title' });
    this.stageTabs = h('div', { class: 'tabs' });
    this.stageStop = h('button', { class: 'btn small danger', onclick: () => { this.cb.onStopShare(); this.cb.focusScene(); } }, '⏹ Berhenti berbagi');
    this.stageMin = h('button', { class: 'btn small ghost', onclick: () => { this.minimized = !this.minimized; this.applyStage(); this.cb.focusScene(); } }, 'Perkecil');
    this.stageEl = h('div', { class: 'screen-stage glass hidden' },
      h('div', { class: 'bar' }, this.stageTitle, this.stageTabs, h('div', { class: 'grow' }), this.stageStop, this.stageMin),
      h('div', { class: 'video-wrap' }, this.stageVideo));
    stage.append(this.top, this.stageEl);
    this.tiles = new Map();
    this.minimized = false;
    this.stageId = null;
    this.lastState = null;
  }

  /** Tandai tile orang yang lagi ngomong (ring menyala). ids: Set id pemain. */
  setSpeaking(ids, myId) {
    for (const [k, t] of this.tiles) {
      const on = k === 'me' ? ids.has(myId) : ids.has(Number(k.slice(1)));
      t.el.classList.toggle('speaking', !!on);
    }
  }

  applyStage() {
    this.stageEl.classList.toggle('mini', this.minimized);
    this.stageMin.textContent = this.minimized ? 'Perbesar' : 'Perkecil';
  }

  /**
   * state: { me:{id,name,mic,camTrack,screen,recordingSecs}, peers:[{id,name,mic,cam,screen,recording,main,screenStream,conn}], audioBlocked }
   */
  render(state) {
    this.lastState = state;
    const { me, peers } = state;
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
          h('button', { class: 'btn small', onclick: () => { this.cb.onStopRecord(); this.cb.focusScene(); } }, 'Berhenti & simpan')));
      }
      for (const p of peers.filter((pp) => pp.recording)) {
        this.rec.append(h('div', { class: 'rec-badge' }, h('span', { class: 'dot' }), `REC · ${p.name} sedang merekam space ini`));
      }
    }
    if (this.recTimer) {
      const s = me.recordingSecs;
      this.recTimer.textContent = `REC ${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')} · kamu merekam space ini`;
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

    // --- panggung berbagi layar ---
    const sharers = [];
    if (me.screen) sharers.push({ id: me.id, name: 'Kamu', track: me.screen.getVideoTracks()[0] || null, mine: true });
    for (const p of peers) if (p.screen) sharers.push({ id: p.id, name: p.name, track: p.screenStream ? p.screenStream.getVideoTracks()[0] || null : null });
    if (!sharers.length) {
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
    }
    const cur = sharers.find((s) => s.id === this.stageId);
    this.stageEl.classList.remove('hidden');
    this.applyStage();
    this.stageTitle.textContent = cur.mine ? '🖥 Kamu sedang berbagi layar ke space ini' : `🖥 ${cur.name} berbagi layar`;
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
