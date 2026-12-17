// Potong foto wajah: crop persegi yang bisa digeser (drag) dan diperbesar
// (slider/scroll), lalu dikompres di browser ke JPEG 256×256 sebelum diunggah.
import { h } from '../util.js';

const OUT = 256;
const VIEW = 240;
export const MAX_INPUT_BYTES = 15 * 1024 * 1024;

/** Buka pemotong untuk `file`; `onDone(blob)` dipanggil dengan JPEG hasil. */
export function openPhotoCrop(file, { onDone, onCancel }) {
  if (!/^image\/(jpeg|png)$/.test(file.type)) throw new Error('Pilih foto JPG atau PNG.');
  if (file.size > MAX_INPUT_BYTES) throw new Error('Foto terlalu besar (maks 15 MB sebelum dikompres).');
  const url = URL.createObjectURL(file);
  const img = new Image();
  const canvas = h('canvas', { width: VIEW, height: VIEW, class: 'crop-canvas', title: 'Geser untuk memposisikan wajah · scroll untuk zoom' });
  const g = canvas.getContext('2d');
  const zoom = h('input', { type: 'range', min: '1', max: '4', step: '0.01', value: '1' });
  let base = 1, scale = 1, ox = 0, oy = 0; // ox/oy: posisi pusat gambar relatif pusat kotak (px tampilan)

  const clamp = () => {
    const w = img.width * base * scale, hh = img.height * base * scale;
    const mx = Math.max(0, (w - VIEW) / 2), my = Math.max(0, (hh - VIEW) / 2);
    ox = Math.min(mx, Math.max(-mx, ox));
    oy = Math.min(my, Math.max(-my, oy));
  };
  const draw = (ctx, size) => {
    const k = size / VIEW;
    const w = img.width * base * scale * k, hh = img.height * base * scale * k;
    ctx.fillStyle = '#2a1d17';
    ctx.fillRect(0, 0, size, size);
    ctx.drawImage(img, size / 2 - w / 2 + ox * k, size / 2 - hh / 2 + oy * k, w, hh);
  };
  const render = () => {
    clamp();
    draw(g, VIEW);
    // Panduan lingkaran wajah.
    g.save();
    g.fillStyle = 'rgba(29,20,17,.55)';
    g.beginPath();
    g.rect(0, 0, VIEW, VIEW);
    g.arc(VIEW / 2, VIEW / 2, VIEW / 2 - 4, 0, Math.PI * 2, true);
    g.fill('evenodd');
    g.strokeStyle = '#7ef0ff';
    g.lineWidth = 2;
    g.beginPath();
    g.arc(VIEW / 2, VIEW / 2, VIEW / 2 - 4, 0, Math.PI * 2);
    g.stroke();
    g.restore();
  };

  let drag = null;
  canvas.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, y: e.clientY, ox, oy }; canvas.setPointerCapture(e.pointerId); });
  canvas.addEventListener('pointermove', (e) => {
    if (!drag) return;
    ox = drag.ox + (e.clientX - drag.x);
    oy = drag.oy + (e.clientY - drag.y);
    render();
  });
  canvas.addEventListener('pointerup', () => { drag = null; });
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    scale = Math.min(4, Math.max(1, scale * (e.deltaY < 0 ? 1.08 : 1 / 1.08)));
    zoom.value = String(scale);
    render();
  }, { passive: false });
  zoom.addEventListener('input', () => { scale = +zoom.value; render(); });

  const err = h('div', { class: 'form-error' });
  const ok = h('button', { class: 'btn' }, 'Pakai foto ini');
  const close = () => { URL.revokeObjectURL(url); wrap.remove(); };
  ok.addEventListener('click', () => {
    const out = document.createElement('canvas');
    out.width = out.height = OUT;
    draw(out.getContext('2d'), OUT);
    out.toBlob((blob) => {
      if (!blob) { err.textContent = 'Gagal memproses foto.'; return; }
      close();
      onDone(blob);
    }, 'image/jpeg', 0.86);
  });
  const modal = h('div', { class: 'modal crop-modal' },
    h('h2', {}, 'Atur foto wajah'),
    h('p', { class: 'sub' }, 'Geser foto supaya wajah pas di lingkaran, lalu atur zoom. Foto dikompres jadi 256×256 sebelum diunggah dan hanya dipakai untuk avatarmu di aplikasi ini.'),
    h('div', { class: 'crop-body' }, canvas, h('label', { class: 'field' }, h('span', {}, '🔍 Zoom'), zoom)),
    err,
    h('div', { class: 'modal-foot' },
      h('button', { class: 'btn ghost', onclick: () => { close(); onCancel && onCancel(); } }, 'Batal'),
      ok));
  const wrap = h('div', { class: 'modal-wrap top' }, modal);
  img.onload = () => {
    base = Math.max(VIEW / img.width, VIEW / img.height);
    render();
  };
  img.onerror = () => { err.textContent = 'Foto tidak bisa dibaca.'; ok.disabled = true; };
  img.src = url;
  document.body.append(wrap);
}
