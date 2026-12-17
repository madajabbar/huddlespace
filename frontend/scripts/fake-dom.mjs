// DOM + media tiruan minimal untuk menjalankan modul frontend di Node tanpa
// browser (dipakai ui-check.mjs dan game-check.mjs). Bukan emulator lengkap:
// hanya API yang dipakai kode HuddleSpace (elemen, kelas, event + bubbling,
// selector sederhana, canvas 2D no-op, MediaStream/MediaRecorder/AudioContext).
const camel = (s) => s.replace(/-([a-z])/g, (_, c) => c.toUpperCase());
class Node {}
class TextNode extends Node {
  constructor(t) { super(); this.data = String(t); this.parentNode = null; }
  get textContent() { return this.data; }
  set textContent(v) { this.data = String(v); }
  remove() { if (this.parentNode) this.parentNode._drop(this); }
}
class ClassList {
  constructor(el) { this.el = el; }
  _get() { return this.el.className.split(/\s+/).filter(Boolean); }
  add(...c) { const a = this._get(); for (const x of c) if (!a.includes(x)) a.push(x); this.el.className = a.join(' '); }
  remove(...c) { this.el.className = this._get().filter((x) => !c.includes(x)).join(' '); }
  contains(c) { return this._get().includes(c); }
  toggle(c, force) {
    const want = force === undefined ? !this.contains(c) : !!force;
    if (want) this.add(c); else this.remove(c);
    return want;
  }
}
// measureText kira-kira (±0,6 × ukuran font per karakter, huruf besar lebih
// lebar) supaya ukuran label teks di scene mendekati browser.
let ctxFont = '48px sans-serif';
const approxWidth = (text) => {
  const px = parseInt((String(ctxFont).match(/(\d+)px/) || [0, 48])[1], 10);
  let w = 0;
  for (const ch of String(text)) w += ch === ' ' ? 0.28 : /[A-Z]/.test(ch) ? 0.68 : ch.codePointAt(0) > 0x2000 ? 1.1 : 0.55;
  return w * px;
};
const ctx2d = new Proxy({}, {
  get: (_, k) => (k === 'measureText' ? (t) => ({ width: approxWidth(t) }) : k === 'font' ? ctxFont
    : (k === 'createLinearGradient' || k === 'createRadialGradient') ? () => ({ addColorStop() {} })
      : k === 'getImageData' ? () => ({ data: new Uint8ClampedArray(4) }) : () => {}),
  set: (_, k, v) => { if (k === 'font') ctxFont = v; return true; },
});
export const counters = { drawImages: 0, sources: 0, disconnected: 0 };
const ctxCounting = new Proxy(ctx2d, { get: (t, k) => (k === 'drawImage' ? () => { counters.drawImages++; } : t[k]), set: () => true });

export class Element extends Node {
  constructor(tag) {
    super();
    this.tagName = tag.toUpperCase();
    this.childNodes = [];
    this.parentNode = null;
    this.className = '';
    this.classList = new ClassList(this);
    this.style = {};
    this.attributes = {};
    this.dataset = {};
    this.listeners = {};
    Object.assign(this, { scrollTop: 0, scrollHeight: 100, clientHeight: 100, clientWidth: 300, value: '', disabled: false, width: 300, height: 150, readyState: 4, videoWidth: 640, videoHeight: 360 });
  }
  get children() { return this.childNodes.filter((n) => n instanceof Element); }
  get firstChild() { return this.childNodes[0] || null; }
  get lastChild() { return this.childNodes[this.childNodes.length - 1] || null; }
  get parentElement() { return this.parentNode instanceof Element ? this.parentNode : null; }
  setAttribute(k, v) {
    v = String(v);
    this.attributes[k] = v;
    if (k.startsWith('data-')) this.dataset[camel(k.slice(5))] = v;
    if (['value', 'src', 'type', 'title', 'href', 'download'].includes(k)) this[k] = v;
    if (k === 'width' || k === 'height') this[k] = +v;
  }
  getAttribute(k) { return this.attributes[k] ?? null; }
  _adopt(n) {
    const node = typeof n === 'string' ? new TextNode(n) : n;
    if (node.parentNode) node.parentNode._drop(node);
    node.parentNode = this;
    return node;
  }
  append(...ns) { for (const n of ns) this.childNodes.push(this._adopt(n)); }
  appendChild(n) { this.append(n); return n; }
  prepend(...ns) { this.childNodes.unshift(...ns.map((n) => this._adopt(n))); }
  insertBefore(n, ref) {
    const node = this._adopt(n);
    const i = ref ? this.childNodes.indexOf(ref) : -1;
    if (i < 0) this.childNodes.push(node); else this.childNodes.splice(i, 0, node);
    return n;
  }
  replaceChildren(...ns) { this.textContent = ''; this.append(...ns); }
  _drop(n) { const i = this.childNodes.indexOf(n); if (i >= 0) this.childNodes.splice(i, 1); n.parentNode = null; }
  removeChild(n) { this._drop(n); return n; }
  remove() { if (this.parentNode) this.parentNode._drop(this); }
  get textContent() { return this.childNodes.map((c) => c.textContent).join(''); }
  set textContent(v) {
    for (const c of this.childNodes) c.parentNode = null;
    this.childNodes = [];
    if (v !== '' && v != null) this.append(new TextNode(v));
  }
  get innerHTML() { return this.textContent; }
  set innerHTML(v) { this.textContent = v ? String(v).replace(/<[^>]+>/g, '') : ''; }
  addEventListener(t, f) { (this.listeners[t] ||= []).push(f); }
  removeEventListener(t, f) { this.listeners[t] = (this.listeners[t] || []).filter((x) => x !== f); }
  dispatchEvent(ev) {
    ev.target ??= this;
    ev.currentTarget = this;
    for (const f of [...(this.listeners[ev.type] || [])]) f(ev);
    if (!ev._stop && this.parentNode && this.parentNode.dispatchEvent) this.parentNode.dispatchEvent(ev);
    return true;
  }
  click() { if (!this.disabled) this.dispatchEvent(mkEvent('click')); }
  focus() { document.activeElement = this; }
  blur() { if (document.activeElement === this) document.activeElement = document.body; }
  matches(sel) {
    return sel.split(',').some((one) => {
      const m = one.trim().match(/^([a-z0-9]*)((?:\.[\w-]+)*)(?:\[([\w-]+)(?:="?([^"\]]*)"?)?\])?$/i);
      if (!m) throw new Error(`selector tiruan tidak didukung: ${one}`);
      const [, tag, cls, attr, val] = m;
      if (tag && this.tagName !== tag.toUpperCase()) return false;
      for (const c of cls.split('.').filter(Boolean)) if (!this.classList.contains(c)) return false;
      if (attr && (val === undefined ? this.getAttribute(attr) == null : this.getAttribute(attr) !== val)) return false;
      return true;
    });
  }
  querySelectorAll(sel) {
    const out = [];
    const walk = (n) => { for (const c of n.children) { if (c.matches(sel)) out.push(c); walk(c); } };
    walk(this);
    return out;
  }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  closest(sel) { for (let n = this; n instanceof Element; n = n.parentNode) if (n.matches(sel)) return n; return null; }
  getBoundingClientRect() { return { left: 0, top: 0, width: 800, height: 600, right: 800, bottom: 600 }; }
  getContext() { return this.tagName === 'CANVAS' && this.width === 1280 ? ctxCounting : ctx2d; }
  toBlob(cb, type) {
    // JPEG tiruan yang lolos cek magic bytes server (FF D8 FF … FF D9).
    const body = type === 'image/jpeg' ? [0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, ...new Array(880).fill(0x55), 0xff, 0xd9] : new Array(900).fill(0);
    setTimeout(() => cb(new Blob([new Uint8Array(body)], { type: type || 'image/png' })), 0);
  }
  captureStream() { return new FakeStream([new FakeTrack('video')]); }
  setPointerCapture() {}
  releasePointerCapture() {}
  play() { return Promise.resolve(); }
  pause() {}
  scrollIntoView() {}
}
export const mkEvent = (type, extra = {}) => ({ type, bubbles: true, _stop: false, stopPropagation() { this._stop = true; }, preventDefault() {}, ...extra });

const docListeners = {};
export const winListeners = {};
globalThis.Node = Node;
globalThis.HTMLCanvasElement = class { };
HTMLCanvasElement.prototype.captureStream = () => {};
globalThis.document = {
  createElement: (t) => new Element(t),
  createElementNS: (_, t) => new Element(t),
  createTextNode: (t) => new TextNode(t),
  addEventListener: (t, f) => { (docListeners[t] ||= []).push(f); },
  removeEventListener: () => {},
  dispatchEvent: (ev) => { for (const f of docListeners[ev.type] || []) f(ev); },
  querySelector: (sel) => document.body.querySelector(sel),
  querySelectorAll: (sel) => document.body.querySelectorAll(sel),
  getElementById: () => null,
  activeElement: null,
  hidden: false,
};
document.body = new Element('body');
document.body.parentNode = document;
document.activeElement = document.body;
const store = new Map();
globalThis.localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
globalThis.window = globalThis;
window.devicePixelRatio = 1;
window.matchMedia = () => ({ matches: false, addEventListener() {} });
window.addEventListener = (t, f) => { (winListeners[t] ||= []).push(f); };
window.removeEventListener = (t, f) => { winListeners[t] = (winListeners[t] || []).filter((x) => x !== f); };
/** Kirim event keyboard seperti browser (keydown/keyup ke window). */
export function key(type, code, extra = {}) {
  const ev = mkEvent(type, { code, key: code, repeat: false, target: document.activeElement || document.body, ctrlKey: false, metaKey: false, altKey: false, ...extra });
  for (const f of [...(winListeners[type] || [])]) f(ev);
}
globalThis.requestAnimationFrame = (f) => setTimeout(() => f(performance.now()), 16);
globalThis.cancelAnimationFrame = clearTimeout;
globalThis.Image = class { set src(v) { this._src = v; setTimeout(() => this.onload && this.onload(), 0); } get src() { return this._src; } width = 800; height = 600; };

// ---------- media tiruan ----------
let uid = 0;
export class FakeTrack { constructor(kind) { this.kind = kind; this.id = `${kind}-${++uid}`; this.readyState = 'live'; } stop() { this.readyState = 'ended'; } }
export class FakeStream {
  constructor(tracks = []) { this.id = `s-${++uid}`; this.tracks = [...tracks]; }
  getTracks() { return this.tracks; }
  getVideoTracks() { return this.tracks.filter((t) => t.kind === 'video'); }
  getAudioTracks() { return this.tracks.filter((t) => t.kind === 'audio'); }
}
globalThis.MediaStream = FakeStream;
class FakeAudioContext {
  constructor() { this.currentTime = 0; this.destination = {}; this.state = 'running'; }
  createOscillator() { return { type: '', frequency: { value: 0 }, connect: (n) => n, start() {}, stop() {} }; }
  createMediaStreamDestination() { return { stream: new FakeStream([new FakeTrack('audio')]) }; }
  createConstantSource() { return { connect: (n) => n, start() {} }; }
  createGain() { return { gain: { value: 1, setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect: (n) => n }; }
  createMediaStreamSource(s) { if (!s.getAudioTracks().length) throw new Error('tanpa audio'); counters.sources++; return { connect() {}, disconnect() { counters.disconnected++; } }; }
  close() { return Promise.resolve(); }
}
window.AudioContext = FakeAudioContext;
class FakeMediaRecorder {
  static isTypeSupported(m) { return m === 'video/webm;codecs=vp8,opus'; }
  constructor(stream, opts) { this.stream = stream; this.mimeType = opts ? opts.mimeType : ''; this.state = 'inactive'; }
  start() { this.state = 'recording'; this.iv = setInterval(() => this.ondataavailable({ data: new Blob([new Uint8Array(1000)]) }), 100); }
  stop() { clearInterval(this.iv); this.state = 'inactive'; this.ondataavailable({ data: new Blob([new Uint8Array(500)]) }); setTimeout(() => this.onstop && this.onstop(), 0); }
}
window.MediaRecorder = FakeMediaRecorder;

