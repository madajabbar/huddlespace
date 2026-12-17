// Utilitas DOM kecil.
export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'html') el.innerHTML = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

export const STATUS_LABEL = { available: 'Tersedia', busy: 'Sibuk', dnd: 'Jangan ganggu' };
export const STATUS_COLOR = { available: '#7bd389', busy: '#f4b740', dnd: '#ef6461' };
export const KIND_LABEL = { desk: 'Personal space', room: 'Ruangan bersama', open: 'Area terbuka' };

export function isTyping(e) {
  const t = e.target;
  return t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
}

export function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }

export function timeStr(ts) {
  const d = new Date(ts * 1000);
  return d.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
}
