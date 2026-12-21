// Rekam space saat ini: gambar layar yang dibagikan / kamera peserta ke kanvas,
// campur semua audio yang kamu dengar, lalu MediaRecorder → file WebM yang
// diunduh di komputer perekam. Tidak ada yang diunggah ke server.
//
// Batasan (lihat README): rekaman ada di memori browser sampai dihentikan;
// tab yang disembunyikan memperlambat gambar video; hanya merekam apa yang
// diterima browser perekam (space yang sama).

import { spaceName } from './brand.js';

// Kualitas rekaman: kanvas 16:9 mengikuti tinggi sumber sampai target
// 1080p (sumber di atas 720p tidak diturunkan ke 720p; sumber di atas
// 1080p diturunkan ke 1080p supaya file tetap wajar), 30 fps stabil,
// bitrate video ±8 Mbps. Konsekuensinya file membesar (lihat LAPORAN).
const FPS = 30;
const VIDEO_BITRATE = 8_000_000;
const AUDIO_BITRATE = 128_000;
const MAX_H = 1080;
const MIN_H = 720;

/** Ukuran kanvas rekaman untuk sumber setinggi `srcH` (0 = belum tahu). */
export function recordCanvasSize(srcW, srcH) {
  if (!srcH) return { w: 1920, h: 1080 };
  const even = (n) => Math.max(2, Math.round(n / 2) * 2);
  const h = even(Math.min(MAX_H, Math.max(MIN_H, srcH)));
  return { w: even((h * 16) / 9), h };
}

function pickMime() {
  // VP9 bila didukung, fallback VP8, lalu WebM bawaan browser.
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
    // Ikuti sumber tertinggi yang sedang tampil (layar yang dibagikan
    // diutamakan, lalu kamera peserta). Belum ada sumber: 1080p supaya
    // layar yang mulai dibagikan di tengah rekaman tidak turun ke 720p.
    let srcW = 0, srcH = 0;
    try {
      const sc = this.sceneFn();
      const els = [sc.screen && sc.screen.el, ...(sc.cams || []).map((c) => c.el)].filter(Boolean);
      for (const el of els) {
        if (el.videoHeight > srcH) { srcW = el.videoWidth || 0; srcH = el.videoHeight; }
      }
    } catch { /* sumber belum siap: pakai 1080p */ }
    const size = recordCanvasSize(srcW, srcH);
    this.W = size.w;
    this.H = size.h;
    this.canvas = document.createElement('canvas');
    this.canvas.width = this.W;
    this.canvas.height = this.H;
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
    this.rec = new MediaRecorder(stream, {
      ...(mime ? { mimeType: mime } : {}),
      videoBitsPerSecond: VIDEO_BITRATE,
      audioBitsPerSecond: AUDIO_BITRATE,
    });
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
    const W = this.W || 1920, H = this.H || 1080;
    const S = H / 720; // skala tata letak dari acuan 720p
    g.fillStyle = '#1d1411';
    g.fillRect(0, 0, W, H);
    // Bilah judul
    g.fillStyle = '#2b1d18';
    g.fillRect(0, 0, W, 44 * S);
    g.font = `700 ${Math.round(22 * S)}px Segoe UI, system-ui, sans-serif`;
    g.textBaseline = 'middle';
    g.fillStyle = '#f2cc8f';
    g.fillText(`${spaceName()} · ${sc.title}`, 18 * S, 22 * S);
    const s = this.seconds;
    g.fillStyle = '#ff5a5f';
    g.textAlign = 'right';
    g.fillText(`● REC ${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`, W - 18 * S, 22 * S);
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
      g.fillRect(x, y + h - 26 * S, w, 26 * S);
      g.fillStyle = '#f7ecd9';
      g.font = `600 ${Math.round(15 * S)}px Segoe UI, system-ui, sans-serif`;
      g.fillText(c.name, x + 8 * S, y + h - 13 * S);
    };

    const top = 52 * S;
    if (sc.screen) {
      const stripH = sc.cams.length ? 118 * S : 0;
      g.fillStyle = '#000';
      g.fillRect(0, top, W, H - top - stripH);
      fit(sc.screen.el, 0, top, W, H - top - stripH - 6 * S);
      g.fillStyle = 'rgba(29,20,17,.8)';
      g.fillRect(12 * S, top + 10 * S, 300 * S, 30 * S);
      g.fillStyle = '#7ef0ff';
      g.font = `600 ${Math.round(16 * S)}px Segoe UI, system-ui, sans-serif`;
      g.fillText(`🖥 ${sc.screen.name} berbagi layar`, 22 * S, top + 25 * S);
      const tw = 176 * S, th = 104 * S;
      sc.cams.slice(0, 7).forEach((c, i) => card(c, 8 * S + i * (tw + 8 * S), H - th - 8 * S, tw, th));
    } else if (sc.cams.length) {
      const n = Math.min(sc.cams.length, 9);
      const cols = Math.ceil(Math.sqrt(n));
      const rows = Math.ceil(n / cols);
      const pad = 12 * S;
      const cw = (W - pad * (cols + 1)) / cols, ch = (H - top - pad * (rows + 1)) / rows;
      sc.cams.slice(0, 9).forEach((c, i) => card(c, pad + (i % cols) * (cw + pad), top + pad + Math.floor(i / cols) * (ch + pad), cw, ch));
    } else {
      g.fillStyle = '#f7ecd9';
      g.font = `600 ${Math.round(26 * S)}px Segoe UI, system-ui, sans-serif`;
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
