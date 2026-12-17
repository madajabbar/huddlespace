// Tekstur prosedural dari canvas (tanpa aset eksternal, aman offline di LAN).
import * as THREE from 'three';

function canvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return [c, c.getContext('2d')];
}

function tex(c, repeat) {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(repeat[0], repeat[1]); }
  return t;
}

// Pseudo-acak deterministik supaya tekstur sama tiap kali.
function rng(seed) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

export function woodFloor() {
  const [c, g] = canvas(512, 512);
  const r = rng(7);
  const plankH = 64;
  for (let y = 0; y < 512; y += plankH) {
    let x = -Math.floor(r() * 200);
    while (x < 512) {
      const len = 160 + r() * 200;
      const base = 120 + r() * 30;
      g.fillStyle = `rgb(${base + 40},${base - 10},${base - 50})`;
      g.fillRect(x, y, len, plankH);
      // serat kayu
      g.globalAlpha = 0.12;
      for (let k = 0; k < 7; k++) {
        g.strokeStyle = r() > 0.5 ? '#5a3a22' : '#e0b07a';
        g.beginPath();
        const yy = y + 6 + r() * (plankH - 12);
        g.moveTo(x, yy);
        g.bezierCurveTo(x + len * 0.3, yy + (r() - 0.5) * 8, x + len * 0.7, yy + (r() - 0.5) * 8, x + len, yy);
        g.stroke();
      }
      g.globalAlpha = 1;
      g.fillStyle = 'rgba(40,22,12,.55)';
      g.fillRect(x, y, 2, plankH);
      x += len;
    }
    g.fillStyle = 'rgba(40,22,12,.6)';
    g.fillRect(0, y, 512, 2);
  }
  return tex(c, [12, 9]);
}

const FLOOR_COLORS = {
  'carpet-teal': ['#2f6f73', '#2a6266'],
  'carpet-amber': ['#a8763a', '#9b6c33'],
  'carpet-plum': ['#6b4a6e', '#5f4162'],
  'carpet-sage': ['#6f8a5e', '#647d55'],
  'tile-cream': ['#e9dcc3', '#d9c9ac'],
  'wood-stage': ['#8a5a3a', '#7a4e32'],
  'rug-warm': ['#b8553e', '#a84c37'],
  'carpet-neon': ['#2b2347', '#251e3e'],
  'ring-canvas': ['#c9b08a', '#b89c74'],
};

export function floorTexture(kind, w, d) {
  const [a, b] = FLOOR_COLORS[kind] || ['#7a5b45', '#6d5040'];
  const [c, g] = canvas(256, 256);
  g.fillStyle = a; g.fillRect(0, 0, 256, 256);
  if (kind === 'tile-cream') {
    g.strokeStyle = b; g.lineWidth = 3;
    for (let i = 0; i <= 256; i += 64) { g.beginPath(); g.moveTo(i, 0); g.lineTo(i, 256); g.stroke(); g.beginPath(); g.moveTo(0, i); g.lineTo(256, i); g.stroke(); }
    return tex(c, [w / 2, d / 2]);
  }
  if (kind === 'carpet-neon') {
    g.strokeStyle = 'rgba(126,240,255,.25)'; g.lineWidth = 2;
    for (let i = -256; i < 512; i += 32) { g.beginPath(); g.moveTo(i, 0); g.lineTo(i + 256, 256); g.stroke(); }
    g.strokeStyle = 'rgba(255,126,182,.2)';
    for (let i = -256; i < 512; i += 48) { g.beginPath(); g.moveTo(i + 256, 0); g.lineTo(i, 256); g.stroke(); }
    return tex(c, [w / 4, d / 4]);
  }
  if (kind === 'wood-stage') {
    for (let y = 0; y < 256; y += 32) { g.fillStyle = y % 64 ? a : b; g.fillRect(0, y, 256, 30); }
    return tex(c, [w / 3, d / 3]);
  }
  if (kind === 'ring-canvas') {
    // Kanvas ring: pita tepi merah-amber.
    g.strokeStyle = '#b8323a'; g.lineWidth = 10;
    g.strokeRect(5, 5, 246, 246);
    g.strokeStyle = 'rgba(214,165,78,.55)'; g.lineWidth = 2;
    g.strokeRect(14, 14, 228, 228);
    return tex(c, [w / 3, d / 3]);
  }
  // karpet: bintik halus
  const r = rng(kind.length * 31);
  for (let i = 0; i < 2500; i++) {
    g.fillStyle = r() > 0.5 ? b : 'rgba(255,255,255,.04)';
    g.fillRect(r() * 256, r() * 256, 2, 2);
  }
  return tex(c, [w / 3, d / 3]);
}

/** Karpet personal space: garis putus-putus + label. */
export function deskRug({ claimed, closed, mine }) {
  const [c, g] = canvas(512, 410);
  g.fillStyle = mine ? 'rgba(126,240,255,.10)' : claimed ? 'rgba(214,165,78,.14)' : 'rgba(255,240,220,.07)';
  g.fillRect(0, 0, 512, 410);
  const stroke = closed ? '#ef6461' : mine ? '#7ef0ff' : claimed ? '#e8c27a' : 'rgba(247,236,217,.65)';
  g.strokeStyle = stroke;
  g.lineWidth = 8;
  g.setLineDash([26, 18]);
  g.strokeRect(10, 10, 492, 390);
  g.setLineDash([]);
  g.fillStyle = stroke;
  g.font = '700 30px Segoe UI, system-ui, sans-serif';
  g.textAlign = 'center';
  g.globalAlpha = 0.85;
  g.fillText(closed ? '🔒 PERSONAL SPACE' : 'PERSONAL SPACE', 256, 386 - 14);
  g.globalAlpha = 1;
  const t = tex(c);
  return t;
}

/** Label teks (nama ruangan di lantai, papan nama, dsb). */
export function textTexture(text, { font = '700 48px Segoe UI, system-ui, sans-serif', color = '#f7ecd9', bg = null, pad = 24, glow = null, radius = 18, border = null } = {}) {
  const [m, mg] = canvas(8, 8);
  mg.font = font;
  const w = Math.ceil(mg.measureText(text).width) + pad * 2;
  const size = parseInt(font.match(/(\d+)px/)[1], 10);
  const hgt = Math.ceil(size * 1.5) + pad;
  const [c, g] = canvas(w, hgt);
  if (bg) {
    g.fillStyle = bg;
    roundRect(g, 2, 2, w - 4, hgt - 4, radius);
    g.fill();
    if (border) { g.strokeStyle = border; g.lineWidth = 4; g.stroke(); }
  }
  g.font = font;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  if (glow) { g.shadowColor = glow; g.shadowBlur = 18; }
  g.fillStyle = color;
  g.fillText(text, w / 2, hgt / 2 + 2);
  if (glow) { g.shadowBlur = 36; g.fillText(text, w / 2, hgt / 2 + 2); }
  const t = tex(c);
  t.userData = { aspect: w / hgt };
  return t;
}

export function roundRect(g, x, y, w, h, r) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

/** Pemandangan kota malam untuk jendela. */
export function skyline(seed = 3) {
  const [c, g] = canvas(1024, 256);
  const r = rng(seed);
  const grad = g.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0, '#120d2a');
  grad.addColorStop(0.55, '#3b1f4f');
  grad.addColorStop(1, '#ff8a6b');
  g.fillStyle = grad;
  g.fillRect(0, 0, 1024, 256);
  // bulan
  g.fillStyle = 'rgba(255,240,210,.9)';
  g.beginPath(); g.arc(150 + r() * 700, 46, 14, 0, Math.PI * 2); g.fill();
  for (let i = 0; i < 40; i++) { g.fillStyle = `rgba(255,255,255,${0.3 + r() * 0.5})`; g.fillRect(r() * 1024, r() * 90, 1.5, 1.5); }
  for (let layer = 0; layer < 2; layer++) {
    let x = 0;
    while (x < 1024) {
      const bw = 30 + r() * 70;
      const bh = (layer ? 90 : 60) + r() * (layer ? 120 : 80);
      g.fillStyle = layer ? '#1a1230' : '#2a1d45';
      g.fillRect(x, 256 - bh, bw, bh);
      for (let wy = 256 - bh + 8; wy < 250; wy += 12) {
        for (let wx = x + 5; wx < x + bw - 6; wx += 10) {
          if (r() > (layer ? 0.55 : 0.7)) {
            g.fillStyle = r() > 0.85 ? '#ff9ecf' : r() > 0.6 ? '#7ef0ff' : '#ffd98a';
            g.globalAlpha = 0.5 + r() * 0.5;
            g.fillRect(wx, wy, 4, 6);
            g.globalAlpha = 1;
          }
        }
      }
      x += bw + 2;
    }
  }
  return tex(c);
}

/** Tekstur emoji / simbol bulat untuk sprite. */
export function emojiTexture(emoji, size = 128) {
  const [c, g] = canvas(size, size);
  g.font = `${Math.floor(size * 0.78)}px "Segoe UI Emoji", "Apple Color Emoji", "Noto Color Emoji", sans-serif`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(emoji, size / 2, size / 2 + size * 0.05);
  return tex(c);
}

export function noteTexture(sym, color) {
  const [c, g] = canvas(96, 96);
  g.font = '700 72px Segoe UI Symbol, Segoe UI, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.shadowColor = color; g.shadowBlur = 14;
  g.fillStyle = color;
  g.fillText(sym, 48, 52);
  return tex(c);
}

export function screenTexture(title, sub) {
  const [c, g] = canvas(512, 288);
  const grad = g.createLinearGradient(0, 0, 512, 288);
  grad.addColorStop(0, '#24315e');
  grad.addColorStop(1, '#4b2a5e');
  g.fillStyle = grad; g.fillRect(0, 0, 512, 288);
  g.fillStyle = '#f7ecd9';
  g.font = '700 40px Segoe UI, sans-serif';
  g.textAlign = 'center';
  g.fillText(title, 256, 135);
  g.fillStyle = 'rgba(247,236,217,.65)';
  g.font = '24px Segoe UI, sans-serif';
  g.fillText(sub, 256, 180);
  return tex(c);
}
