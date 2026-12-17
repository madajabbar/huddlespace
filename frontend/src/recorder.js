// Rekam space saat ini: gambar layar yang dibagikan / kamera peserta ke kanvas,
// campur semua audio yang kamu dengar, lalu MediaRecorder → file WebM yang
// diunduh di komputer perekam. Tidak ada yang diunggah ke server.
//
// Batasan (lihat README): rekaman ada di memori browser sampai dihentikan;
// tab yang disembunyikan memperlambat gambar video; hanya merekam apa yang
// diterima browser perekam (space yang sama).

import { spaceName } from './brand.js';

const W = 1280, H = 720, FPS = 25;

function pickMime() {
  const c = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];
  return c.find((m) => window.MediaRecorder && MediaRecorder.isTypeSupported(m)) || '';
}

export function canRecord() {
  return !!(window.MediaRecorder && HTMLCanvasElement.prototype.captureStream && (window.AudioContext || window.webkitAudioContext));
}

export class SpaceRecorder {
  /**
   * @param {object} o
   * @param {()=>{title:string, screen:{el:HTMLVideoElement,name:string}|null, cams:{el:HTMLVideoElement|null,name:string}[]}} o.scene
   * @param {()=>MediaStreamTrack[]} o.audioTracks
   */
  constructor({ scene, audioTracks }) {
    this.sceneFn = scene;
    this.audioFn = audioTracks;
    this.chunks = [];
    this.connected = new Map();
  }

  start() {
    const mime = pickMime();
    this.canvas = document.createElement('canvas');
    this.canvas.width = W;
    this.canvas.height = H;
    this.g = this.canvas.getContext('2d');
    const AC = window.AudioContext || window.webkitAudioContext;
    this.ac = new AC();
    this.dest = this.ac.createMediaStreamDestination();
    // Nada senyap supaya track audio selalu ada walau belum ada yang bicara.
    const silent = this.ac.createConstantSource ? this.ac.createConstantSource() : null;
    if (silent) {
      const g0 = this.ac.createGain();
      g0.gain.value = 0;
      silent.connect(g0).connect(this.dest);
      silent.start();
    }
    this.syncAudio();
    const stream = new MediaStream([...this.canvas.captureStream(FPS).getVideoTracks(), ...this.dest.stream.getAudioTracks()]);
    this.rec = new MediaRecorder(stream, mime ? { mimeType: mime, videoBitsPerSecond: 2_500_000 } : undefined);
    this.mime = this.rec.mimeType || mime || 'video/webm';
    this.rec.ondataavailable = (e) => { if (e.data && e.data.size) this.chunks.push(e.data); };
    this.t0 = performance.now();
    this.rec.start(1000);
    this.timer = setInterval(() => this.draw(), 1000 / FPS);
    this.audioTimer = setInterval(() => this.syncAudio(), 1000);
  }

  get seconds() {
    return this.t0 ? Math.floor((performance.now() - this.t0) / 1000) : 0;
  }

  /** Sambungkan track audio baru (peer yang baru masuk) ke campuran. */
  syncAudio() {
    const live = this.audioFn();
    const ids = new Set(live.map((t) => t.id));
    for (const t of live) {
      if (this.connected.has(t.id)) continue;
      try {
        const src = this.ac.createMediaStreamSource(new MediaStream([t]));
        src.connect(this.dest);
        this.connected.set(t.id, src);
      } catch (e) { console.warn('rekam audio', e); }
    }
    for (const [id, src] of this.connected) if (!ids.has(id)) { try { src.disconnect(); } catch { /* sudah lepas */ } this.connected.delete(id); }
  }

  draw() {
    const g = this.g;
    const sc = this.sceneFn();
    g.fillStyle = '#1d1411';
    g.fillRect(0, 0, W, H);
    // Bilah judul
    g.fillStyle = '#2b1d18';
    g.fillRect(0, 0, W, 44);
    g.font = '700 22px Segoe UI, system-ui, sans-serif';
    g.textBaseline = 'middle';
    g.fillStyle = '#f2cc8f';
    g.fillText(`${spaceName()} · ${sc.title}`, 18, 22);
    const s = this.seconds;
    g.fillStyle = '#ff5a5f';
    g.textAlign = 'right';
    g.fillText(`● REC ${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`, W - 18, 22);
    g.textAlign = 'left';

    const fit = (el, x, y, w, h) => {
      if (!el || el.readyState < 2 || !el.videoWidth) return false;
      const r = Math.min(w / el.videoWidth, h / el.videoHeight);
      const dw = el.videoWidth * r, dh = el.videoHeight * r;
      g.drawImage(el, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
      return true;
    };
    const card = (c, x, y, w, h) => {
      g.fillStyle = '#3a2a22';
      g.fillRect(x, y, w, h);
      if (!fit(c.el, x, y, w, h)) {
        g.fillStyle = '#e07a5f';
        g.beginPath();
        g.arc(x + w / 2, y + h / 2 - 10, Math.min(w, h) * 0.18, 0, Math.PI * 2);
        g.fill();
        g.fillStyle = '#1d1411';
        g.font = `800 ${Math.floor(Math.min(w, h) * 0.18)}px Segoe UI, system-ui, sans-serif`;
        g.textAlign = 'center';
        g.fillText((c.name || '?').slice(0, 1).toUpperCase(), x + w / 2, y + h / 2 - 8);
        g.textAlign = 'left';
      }
      g.fillStyle = 'rgba(29,20,17,.75)';
      g.fillRect(x, y + h - 26, w, 26);
      g.fillStyle = '#f7ecd9';
      g.font = '600 15px Segoe UI, system-ui, sans-serif';
      g.fillText(c.name, x + 8, y + h - 13);
    };

    const top = 52;
    if (sc.screen) {
      const stripH = sc.cams.length ? 118 : 0;
      g.fillStyle = '#000';
      g.fillRect(0, top, W, H - top - stripH);
      fit(sc.screen.el, 0, top, W, H - top - stripH - 6);
      g.fillStyle = 'rgba(29,20,17,.8)';
      g.fillRect(12, top + 10, 260, 30);
      g.fillStyle = '#7ef0ff';
      g.font = '600 16px Segoe UI, system-ui, sans-serif';
      g.fillText(`🖥 ${sc.screen.name} berbagi layar`, 22, top + 25);
      const tw = 176, th = 104;
      sc.cams.slice(0, 7).forEach((c, i) => card(c, 8 + i * (tw + 8), H - th - 8, tw, th));
    } else if (sc.cams.length) {
      const n = Math.min(sc.cams.length, 9);
      const cols = Math.ceil(Math.sqrt(n));
      const rows = Math.ceil(n / cols);
      const pad = 12;
      const cw = (W - pad * (cols + 1)) / cols, ch = (H - top - pad * (rows + 1)) / rows;
      sc.cams.slice(0, 9).forEach((c, i) => card(c, pad + (i % cols) * (cw + pad), top + pad + Math.floor(i / cols) * (ch + pad), cw, ch));
    } else {
      g.fillStyle = '#f7ecd9';
      g.font = '600 26px Segoe UI, system-ui, sans-serif';
      g.textAlign = 'center';
      g.fillText('Rekaman suara — belum ada kamera atau layar yang dibagikan', W / 2, H / 2);
      g.textAlign = 'left';
    }
  }

  /** Hentikan dan kembalikan Blob WebM. */
  stop() {
    return new Promise((resolve) => {
      clearInterval(this.timer);
      clearInterval(this.audioTimer);
      const done = () => {
        const blob = new Blob(this.chunks, { type: this.mime.split(';')[0] || 'video/webm' });
        for (const src of this.connected.values()) { try { src.disconnect(); } catch { /* */ } }
        this.connected.clear();
        if (this.ac) this.ac.close().catch(() => {});
        resolve(blob);
      };
      if (!this.rec || this.rec.state === 'inactive') return done();
      this.rec.onstop = done;
      this.rec.stop();
    });
  }
}

export function downloadBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
