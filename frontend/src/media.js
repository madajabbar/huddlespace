// WebRTC mesh per space (suara, kamera, berbagi layar).
//
// Server yang menentukan siapa peer kita (pesan `space`) dan hanya meneruskan
// sinyal `rtc` antara dua orang yang sedang terhubung — klien tidak bisa
// menyambung ke orang di space lain. Topologi: satu RTCPeerConnection per peer
// (mesh), negosiasi "perfect negotiation". Untuk pindah ke SFU cukup ganti
// kelas ini; aturan space di server tidak berubah.
import { api } from './api.js';

export const INSECURE_MSG = 'Mic, kamera, dan berbagi layar butuh HTTPS (atau localhost). Mode HTTP hanya bisa mendengar/menonton orang lain. HTTPS disiapkan di Tahap 4.';

function noDevice(what) {
  const e = new Error(`tidak ada ${what}`);
  e.name = 'NotFoundError';
  return e;
}

export class MediaMesh {
  /**
   * @param {object} o
   * @param {number} o.myId
   * @param {(to:number, data:object)=>void} o.send  kirim sinyal ke satu peer
   * @param {()=>void} o.onChange  status/stream berubah (gambar ulang UI)
   * @param {(id:number)=>string|null} o.screenIdOf  id stream layar yang diumumkan peer
   */
  constructor({ myId, send, onChange, screenIdOf }) {
    this.myId = myId;
    this.send = send;
    this.onChange = onChange;
    this.screenIdOf = screenIdOf;
    this.iceServers = [];
    this.peers = new Map();
    this.mic = null;
    this.cam = null;
    this.screen = null;
    // MediaStream "pembawa" dengan id stabil: penerima membedakan kamera vs
    // layar dari id stream ini, walau track-nya berganti (replaceTrack).
    this.mainCarrier = new MediaStream();
    this.screenCarrier = new MediaStream();
    this.audioBox = document.createElement('div');
    this.audioBox.style.display = 'none';
    document.body.append(this.audioBox);
    this.audioBlocked = false;
    // Indikator lagi ngomong: analyser WebAudio lokal per orang.
    this._actx = null;
    this._meters = new Map(); // id -> { streamId, source, analyser, buf, on, quietSince }
    this.speaking = new Set();
    // Pilihan perangkat tersimpan (berlaku tanpa reload).
    this.devices = { micId: '', camId: '', speakerId: '' };
    try { Object.assign(this.devices, JSON.parse(localStorage.getItem('hs_devices') || '{}')); } catch { /* abaikan */ }
    this.speakerId = this.devices.speakerId || '';
    if (navigator.mediaDevices && navigator.mediaDevices.addEventListener) {
      navigator.mediaDevices.addEventListener('devicechange', () => this.onChange());
    }
  }

  saveDevices() {
    this.speakerId = this.devices.speakerId || '';
    try { localStorage.setItem('hs_devices', JSON.stringify(this.devices)); } catch { /* abaikan */ }
  }

  /** Daftar perangkat per jenis. Label bisa kosong sebelum izin diberikan. */
  async listDevices() {
    const out = { audioinput: [], audiooutput: [], videoinput: [] };
    if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return out;
    const list = await navigator.mediaDevices.enumerateDevices();
    for (const d of list) if (out[d.kind]) out[d.kind].push(d);
    return out;
  }

  get speakerSupported() {
    return typeof HTMLMediaElement !== 'undefined' && 'setSinkId' in HTMLMediaElement.prototype;
  }

  /** Terapkan pilihan speaker ke semua elemen audio peer. */
  async applySpeaker() {
    if (!this.speakerSupported) return false;
    for (const p of this.peers.values()) {
      for (const el of p.audioEls.values()) {
        try { await el.setSinkId(this.speakerId || ''); } catch { /* perangkat hilang: abaikan */ }
      }
    }
    return true;
  }

  async setSpeaker(deviceId) {
    this.devices.speakerId = deviceId || '';
    this.saveDevices();
    return this.applySpeaker();
  }

  async _micTrack() {
    const base = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };
    const id = this.devices.micId;
    try {
      const s = await navigator.mediaDevices.getUserMedia({ audio: id ? { ...base, deviceId: { exact: id } } : base });
      return s.getAudioTracks()[0];
    } catch (e) {
      if (id && (e.name === 'OverconstrainedError' || e.name === 'NotFoundError')) {
        // Mic pilihan sudah tidak ada: pakai bawaan, lupakan pilihan lama.
        this.devices.micId = '';
        this.saveDevices();
        const s = await navigator.mediaDevices.getUserMedia({ audio: base });
        return s.getAudioTracks()[0];
      }
      throw e;
    }
  }

  async _camTrack() {
    // Constraint kamera TIDAK diubah (pelajaran kamera gelap 18 Des):
    // 640x360 ideal, frameRate ideal 20 maks 30, tanpa applyConstraints.
    // Hanya deviceId pilihan pengguna yang ditambahkan.
    const base = { width: { ideal: 640 }, height: { ideal: 360 }, frameRate: { ideal: 20, max: 30 } };
    const id = this.devices.camId;
    try {
      const s = await navigator.mediaDevices.getUserMedia({ video: id ? { ...base, deviceId: { exact: id } } : base });
      return s.getVideoTracks()[0];
    } catch (e) {
      if (id && (e.name === 'OverconstrainedError' || e.name === 'NotFoundError')) {
        this.devices.camId = '';
        this.saveDevices();
        const s = await navigator.mediaDevices.getUserMedia({ video: base });
        return s.getVideoTracks()[0];
      }
      throw e;
    }
  }

  /** Ganti mic (berlaku langsung; track diganti di semua peer + toa). */
  async switchMic(deviceId) {
    this.devices.micId = deviceId || '';
    this.saveDevices();
    if (!this.mic) return;
    const track = await this._micTrack();
    if (!track) throw noDevice('mikrofon');
    const old = this.mic;
    this.mic = track;
    this.updateSenders();
    if (old) old.stop();
  }

  /** Ganti kamera (berlaku langsung; track diganti di semua peer). */
  async switchCam(deviceId) {
    this.devices.camId = deviceId || '';
    this.saveDevices();
    if (!this.cam) return;
    const track = await this._camTrack();
    if (!track) throw noDevice('kamera');
    const old = this.cam;
    this.cam = track;
    this.updateSenders();
    if (old) old.stop();
  }

  _audioCtx() {
    if (!this._actx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      this._actx = new AC();
    }
    if (this._actx.state === 'suspended') this._actx.resume().catch(() => {});
    return this._actx;
  }

  _meterFor(id, stream) {
    const track = stream && stream.getAudioTracks().find((t) => t.readyState === 'live' && t.enabled !== false);
    const cur = this._meters.get(id);
    if (!track) {
      if (cur) { try { cur.source.disconnect(); } catch { /* abaikan */ } this._meters.delete(id); }
      return null;
    }
    if (cur && cur.trackId === track.id) return cur;
    if (cur) { try { cur.source.disconnect(); } catch { /* abaikan */ } }
    const ctx = this._audioCtx();
    if (!ctx) return null;
    try {
      const source = ctx.createMediaStreamSource(new MediaStream([track]));
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      analyser.smoothingTimeConstant = 0.55;
      source.connect(analyser);
      // Gain 0 ke destination: sebagian browser tidak memberi data analyser
      // untuk stream remote yang tidak terhubung ke output. Tidak terdengar.
      const mute = ctx.createGain();
      mute.gain.value = 0;
      analyser.connect(mute).connect(ctx.destination);
      const meter = { trackId: track.id, source, analyser, buf: new Float32Array(analyser.fftSize), on: false, quietSince: 0 };
      this._meters.set(id, meter);
      return meter;
    } catch { return null; }
  }

  /**
   * Perbarui status lagi-ngomong semua orang yang terdengar (diri sendiri dari
   * mic lokal, orang lain dari stream remote). Murni lokal, tidak lewat server.
   * Hysteresis: menyala di atas ambang atas, mati setelah di bawah ambang
   * bawah selama 300 ms — tidak berkedip kasar. Mengembalikan Set id aktif.
   */
  pollSpeaking(nowMs = performance.now()) {
    const want = new Map();
    if (this.mic && this.mic.readyState === 'live') want.set(this.myId, new MediaStream([this.mic]));
    for (const id of this.peers.keys()) {
      const st = this.streamsOf(id);
      if (st.main) want.set(id, st.main);
    }
    for (const id of [...this._meters.keys()]) if (!want.has(id)) this._meterFor(id, null);
    const next = new Set();
    for (const [id, stream] of want) {
      const m = this._meterFor(id, stream);
      if (!m) continue;
      m.analyser.getFloatTimeDomainData(m.buf);
      let sum = 0;
      for (let i = 0; i < m.buf.length; i++) sum += m.buf[i] * m.buf[i];
      const rms = Math.sqrt(sum / m.buf.length);
      if (!m.on && rms > 0.045) { m.on = true; m.quietSince = 0; }
      else if (m.on) {
        if (rms < 0.02) {
          if (!m.quietSince) m.quietSince = nowMs;
          else if (nowMs - m.quietSince > 300) { m.on = false; m.quietSince = 0; }
        } else m.quietSince = 0;
      }
      if (m.on) next.add(id);
    }
    this.speaking = next;
    return next;
  }

  get secure() {
    return !!(window.isSecureContext && navigator.mediaDevices && navigator.mediaDevices.getUserMedia);
  }

  get canShare() {
    return !!(window.isSecureContext && navigator.mediaDevices && navigator.mediaDevices.getDisplayMedia);
  }

  get screenStreamId() {
    return this.screenCarrier.id;
  }

  async loadIce() {
    try {
      const r = await api('GET', '/api/ice');
      this.iceServers = r.iceServers || [];
    } catch { /* tanpa STUN/TURN: kandidat LAN saja */ }
  }

  /** Sinkronkan koneksi dengan daftar peer dari server. */
  setPeers(ids) {
    if (typeof RTCPeerConnection === 'undefined') return; // browser tanpa WebRTC: hanya chat
    for (const id of [...this.peers.keys()]) if (!ids.has(id)) this.closePeer(id);
    for (const id of ids) if (!this.peers.has(id)) this.openPeer(id);
    this.onChange();
  }

  openPeer(id) {
    const pc = new RTCPeerConnection({ iceServers: this.iceServers });
    // screenIds: id stream yang pernah diumumkan sebagai layar oleh peer ini.
    // Setelah dia berhenti berbagi, stream layarnya tetap ada di koneksi (track
    // dibisukan) dan tidak boleh dikira stream kamera.
    const peer = { id, pc, polite: this.myId > id, makingOffer: false, ignoreOffer: false, streams: new Map(), audioEls: new Map(), senders: {}, screenIds: new Set() };
    pc.onnegotiationneeded = async () => {
      try {
        peer.makingOffer = true;
        await pc.setLocalDescription();
        this.send(id, { description: pc.localDescription });
      } catch (e) {
        console.warn('rtc negosiasi', e);
      } finally {
        peer.makingOffer = false;
      }
    };
    pc.onicecandidate = ({ candidate }) => { if (candidate) this.send(id, { candidate }); };
    pc.ontrack = (e) => {
      const stream = e.streams[0] || new MediaStream([e.track]);
      peer.streams.set(stream.id, stream);
      if (e.track.kind === 'audio') this.playAudio(peer, stream);
      e.track.onunmute = () => this.onChange();
      e.track.onmute = () => this.onChange();
      stream.onremovetrack = () => this.onChange();
      this.onChange();
    };
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed') pc.restartIce();
      this.onChange();
    };
    this.peers.set(id, peer);
    this.attachLocal(peer);
  }

  closePeer(id) {
    const p = this.peers.get(id);
    if (!p) return;
    p.pc.onnegotiationneeded = p.pc.onicecandidate = p.pc.ontrack = p.pc.onconnectionstatechange = null;
    p.pc.close();
    for (const el of p.audioEls.values()) { el.srcObject = null; el.remove(); }
    this.peers.delete(id);
  }

  closeAll() {
    for (const id of [...this.peers.keys()]) this.closePeer(id);
    this.onChange();
  }

  /** Turunkan volume percakapan space selama pengumuman sekantor (pengumuman
   *  di atas, percakapan tidak diputus). exceptId = pengumum bila dia peer. */
  setDuck(on, exceptId = null) {
    this.duck = on ? exceptId ?? -1 : null;
    for (const p of this.peers.values()) {
      for (const el of p.audioEls.values()) el.volume = this.duck !== null && p.id !== this.duck ? 0.3 : 1;
    }
    if (this.speakerId && this.applySpeaker) this.applySpeaker().catch(() => {});
  }

  playAudio(peer, stream) {
    if (peer.audioEls.has(stream.id)) return;
    const el = document.createElement('audio');
    el.autoplay = true;
    el.volume = this.duck != null && peer.id !== this.duck ? 0.3 : 1;
    el.srcObject = stream;
    if (this.speakerId && el.setSinkId) el.setSinkId(this.speakerId).catch(() => {});
    this.audioBox.append(el);
    peer.audioEls.set(stream.id, el);
    el.play().catch(() => { this.audioBlocked = true; this.onChange(); });
  }

  /** Dipanggil dari klik pengguna bila autoplay audio diblokir browser. */
  resumeAudio() {
    this.audioBlocked = false;
    for (const p of this.peers.values()) for (const el of p.audioEls.values()) el.play().catch(() => { this.audioBlocked = true; });
    this.onChange();
  }

  async onSignal(from, data) {
    let peer = this.peers.get(from);
    // Server hanya meneruskan sinyal antar peer yang terhubung; bila pesan
    // `space` kita belum memuat dia, buat koneksinya sekarang.
    if (!peer && typeof RTCPeerConnection !== 'undefined' && data && data.description && data.description.type === 'offer') {
      this.openPeer(from);
      peer = this.peers.get(from);
    }
    if (!peer) return;
    const pc = peer.pc;
    try {
      if (data.description) {
        const d = data.description;
        const collision = d.type === 'offer' && (peer.makingOffer || pc.signalingState !== 'stable');
        peer.ignoreOffer = !peer.polite && collision;
        if (peer.ignoreOffer) return;
        await pc.setRemoteDescription(d);
        if (d.type === 'offer') {
          await pc.setLocalDescription();
          this.send(from, { description: pc.localDescription });
        }
      } else if (data.candidate) {
        try {
          await pc.addIceCandidate(data.candidate);
        } catch (e) {
          if (!peer.ignoreOffer) console.warn('rtc ice', e);
        }
      }
    } catch (e) {
      console.warn('rtc sinyal', e);
    }
  }

  // ---------- track lokal ----------

  attachLocal(peer) {
    this.setSender(peer, 'mic', this.mic, this.mainCarrier);
    this.setSender(peer, 'cam', this.cam, this.mainCarrier);
    this.setSender(peer, 'screen', this.screen ? this.screen.getVideoTracks()[0] || null : null, this.screenCarrier);
    this.setSender(peer, 'screenAudio', this.screen ? this.screen.getAudioTracks()[0] || null : null, this.screenCarrier);
  }

  setSender(peer, slot, track, carrier) {
    const s = peer.senders[slot];
    if (s) {
      s.replaceTrack(track).catch((e) => console.warn('replaceTrack', e));
      return;
    }
    if (track) peer.senders[slot] = peer.pc.addTrack(track, carrier);
  }

  updateSenders() {
    for (const p of this.peers.values()) this.attachLocal(p);
    this.onChange();
  }

  /**
   * Gagal cepat bila jelas tidak ada perangkat jenis ini (mis. laptop tanpa
   * kamera), daripada menunggu getUserMedia. Daftar yang kosong sama sekali
   * tidak disimpulkan apa-apa (sebagian browser menyembunyikannya sebelum izin).
   */
  async ensureDevice(kind) {
    const md = navigator.mediaDevices;
    if (!md || !md.enumerateDevices) return;
    let list;
    try { list = await md.enumerateDevices(); } catch { return; }
    if (Array.isArray(list) && list.length && !list.some((d) => d.kind === kind)) {
      const e = new Error(`tidak ada ${kind}`);
      e.name = 'NotFoundError';
      throw e;
    }
  }

  async setMic(on) {
    if (on) {
      if (!this.secure) throw new Error(INSECURE_MSG);
      await this.ensureDevice('audioinput');
      const track = await this._micTrack();
      if (!track) throw noDevice('mikrofon');
      if (this.mic) this.mic.stop();
      this.mic = track;
    } else if (this.mic) {
      this.mic.stop();
      this.mic = null;
    }
    this.updateSenders();
  }

  async setCam(on) {
    if (on) {
      if (!this.secure) throw new Error(INSECURE_MSG);
      await this.ensureDevice('videoinput');
      // Constraint kamera apa adanya seperti sebelum rangkaian fix kamera
      // 18 Des 2026: fps tidak dikunci dan tidak ada utak-atik constraint
      // setelah track didapat - itu membuat gambar kamera Mada gelap
      // banget. Denyut terang-redup dulu akarnya opacity tile
      // (mediaUi.js), bukan constraint kamera, jadi jangan diubah lagi.
      const track = await this._camTrack();
      if (!track) throw noDevice('kamera');
      if (this.cam) this.cam.stop();
      this.cam = track;
    } else if (this.cam) {
      this.cam.stop();
      this.cam = null;
    }
    this.updateSenders();
  }


  /** Minta pengguna memilih layar/jendela. `onEnded` dipanggil bila dihentikan dari browser. */
  async startShare(onEnded) {
    if (!window.isSecureContext) throw new Error(INSECURE_MSG);
    if (!this.canShare) {
      const e = new Error('Browser ini tidak mendukung berbagi layar (coba Chrome/Edge/Firefox di komputer).');
      e.name = 'NotSupportedError';
      throw e;
    }
    const s = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 15, max: 30 } }, audio: true });
    this.stopShare(false);
    this.screen = s;
    const v = s.getVideoTracks()[0];
    if (v) v.onended = () => { if (this.screen === s) { this.stopShare(); onEnded && onEnded(); } };
    this.updateSenders();
    return this.screenCarrier.id;
  }

  stopShare(update = true) {
    if (!this.screen) return;
    for (const t of this.screen.getTracks()) { t.onended = null; t.stop(); }
    this.screen = null;
    if (update) this.updateSenders();
  }

  stopAllLocal() {
    if (this.mic) { this.mic.stop(); this.mic = null; }
    if (this.cam) { this.cam.stop(); this.cam = null; }
    this.stopShare(false);
    this.updateSenders();
  }

  // ---------- stream peer (untuk UI & rekaman) ----------

  /** { main, screen } MediaStream dari peer (null bila belum ada). */
  streamsOf(id) {
    const p = this.peers.get(id);
    if (!p) return { main: null, screen: null };
    const sid = this.screenIdOf(id);
    if (sid) p.screenIds.add(sid);
    let main = null, screen = null;
    for (const [k, s] of p.streams) {
      if (k === sid) screen = s;
      else if (!p.screenIds.has(k)) main = s;
    }
    return { main, screen };
  }

  connectionState(id) {
    const p = this.peers.get(id);
    return p ? p.pc.connectionState : 'none';
  }

  /** Semua track audio yang sedang terdengar (untuk dicampur saat merekam). */
  audioTracks() {
    const out = [];
    if (this.mic) out.push(this.mic);
    if (this.screen) out.push(...this.screen.getAudioTracks());
    for (const p of this.peers.values()) for (const s of p.streams.values()) out.push(...s.getAudioTracks());
    return out.filter((t) => t.readyState === 'live');
  }
}
