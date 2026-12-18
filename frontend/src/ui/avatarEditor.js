// Panel kustom karakter dengan pratinjau 3D langsung.
import * as THREE from 'three';
import { h } from '../util.js';
import { Avatar, HAIR_STYLES, SKIN_TONES, HAIR_COLORS, CLOTH_COLORS, randomAvatar } from '../scene/avatar.js';
import { openPhotoCrop } from './photoCrop.js';

/**
 * photo: { url: string|null, upload(blob) → Promise<url>, remove() → Promise }
 */
export function openAvatarEditor(current, { onSave, onClose, photo, body, model, onEmail, email }) {
  let draft = { ...current };
  let photoUrl = photo ? photo.url : null;
  let bodyUrl = body ? body.url : null;
  let modelUrl = model ? model.url : null;
  let modelInfo = '';
  const canvas = h('canvas');
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight('#fff1dc', '#3a2a40', 1.6));
  const key = new THREE.DirectionalLight('#ffd9a8', 1.6);
  key.position.set(2, 4, 3);
  scene.add(key);
  const rim = new THREE.DirectionalLight('#ff7eb6', 0.8);
  rim.position.set(-3, 2, -2);
  scene.add(rim);
  const cam = new THREE.PerspectiveCamera(32, 3 / 4, 0.1, 50);
  cam.position.set(0, 1.35, 4.2);
  cam.lookAt(0, 1.0, 0);
  let av = new Avatar({ avatar: draft, name: '', status: 'available' });
  av.label.visible = false;
  av.root.rotation.y = Math.PI; // hadap kamera
  if (photoUrl) av.setPhoto(photoUrl);
  if (bodyUrl) av.setBodyImage(bodyUrl);
  av.onModelError = (msg) => { err.textContent = msg; };
  if (modelUrl) av.setModel(modelUrl);
  scene.add(av.root);

  const rebuild = () => {
    av.setAppearance(draft);
    refresh();
  };

  const groups = h('div');
  const fileInput = h('input', { type: 'file', accept: 'image/jpeg,image/png,image/webp', style: { display: 'none' } });
  fileInput.addEventListener('change', () => {
    const f = fileInput.files && fileInput.files[0];
    fileInput.value = '';
    if (!f) return;
    err.textContent = '';
    try {
      openPhotoCrop(f, {
        onDone: async (blob) => {
          try {
            photoUrl = await photo.upload(blob);
            av.setPhoto(photoUrl);
            refresh();
          } catch (e) { err.textContent = e.message; }
        },
      });
    } catch (e) { err.textContent = e.message; }
  });
  const bodyInput = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', style: { display: 'none' } });
  bodyInput.addEventListener('change', async () => {
    const f = bodyInput.files && bodyInput.files[0];
    bodyInput.value = '';
    if (!f || !body) return;
    err.textContent = '';
    try {
      bodyUrl = await body.upload(f);
      av.setBodyImage(bodyUrl);
      refresh();
    } catch (e) { err.textContent = e.message; }
  });
  const modelInput = h('input', { type: 'file', accept: '.glb,.vrm,model/gltf-binary', style: { display: 'none' } });
  modelInput.addEventListener('change', async () => {
    const f = modelInput.files && modelInput.files[0];
    modelInput.value = '';
    if (!f || !model) return;
    err.textContent = '';
    if (!/\.(glb|vrm)$/i.test(f.name)) { err.textContent = 'Format model tidak didukung. Pakai file .glb atau .vrm.'; return; }
    if (f.size > 50 * 1024 * 1024) { err.textContent = 'Model 3D terlalu besar: maksimal 50 MB.'; return; }
    try {
      const head = new Uint8Array(await f.slice(0, 4).arrayBuffer());
      if (String.fromCharCode(...head) !== 'glTF') {
        err.textContent = 'File ini bukan GLB/VRM yang sah (tanda glTF tidak ditemukan).';
        return;
      }
      modelInfo = 'Mengunggah & mengoptimasi model…';
      refresh();
      const r = await model.upload(f);
      modelUrl = r.url;
      modelInfo = r.info || '';
      av.setModel(modelUrl);
      refresh();
    } catch (e) { modelInfo = ''; err.textContent = e.message; refresh(); }
  });
  const refresh = () => {
    groups.innerHTML = '';
    if (photo) {
      groups.append(h('div', { class: 'opt-group photo-group' }, h('h4', {}, 'Foto wajah'),
        h('div', { class: 'photo-row' },
          photoUrl ? h('img', { class: 'photo-thumb', src: photoUrl, alt: 'Foto wajah' }) : h('div', { class: 'photo-thumb empty' }, '🙂'),
          h('div', { class: 'photo-actions' },
            h('button', { class: 'chip', onclick: () => fileInput.click() }, photoUrl ? '📷 Ganti foto' : '📷 Unggah foto'),
            photoUrl ? h('button', { class: 'chip', onclick: async () => {
              err.textContent = '';
              try { await photo.remove(); photoUrl = null; av.setPhoto(null); refresh(); } catch (e) { err.textContent = e.message; }
            } }, '🗑 Hapus foto') : null,
            h('div', { class: 'note' }, 'PNG/JPG/WebP (maks 2 MB), dipotong lingkaran & dikompres di browser. Tersimpan di server untuk akunmu dan terlihat semua orang. Berlaku langsung.')))));
    }
    if (body) {
      groups.append(h('div', { class: 'opt-group photo-group' }, h('h4', {}, 'Avatar badan dari gambar'),
        h('div', { class: 'photo-row' },
          bodyUrl ? h('img', { class: 'photo-thumb body-thumb', src: bodyUrl, alt: 'Avatar badan' }) : h('div', { class: 'photo-thumb empty' }, '🧍'),
          h('div', { class: 'photo-actions' },
            h('button', { class: 'chip', onclick: () => bodyInput.click() }, bodyUrl ? '🖼️ Ganti gambar badan' : '🖼️ Unggah gambar badan'),
            bodyUrl ? h('button', { class: 'chip', onclick: async () => {
              err.textContent = '';
              try { await body.remove(); bodyUrl = null; av.setBodyImage(null); refresh(); } catch (e) { err.textContent = e.message; }
            } }, '↩️ Kembali ke avatar bawaan') : null,
            h('div', { class: 'note' }, 'PNG transparan paling bagus (JPG/WebP juga bisa), maks 4 MB. Gambar menggantikan badan chibi sebagai sprite, tersimpan per akun dan terlihat semua orang.')))));
    }
    if (model) {
      groups.append(h('div', { class: 'opt-group photo-group' }, h('h4', {}, 'Avatar 3D (GLB/VRM)'),
        h('div', { class: 'photo-row' },
          h('div', { class: 'photo-thumb empty' }, modelUrl ? '🧊' : '🗿'),
          h('div', { class: 'photo-actions' },
            h('button', { class: 'chip', onclick: () => modelInput.click() }, modelUrl ? '🧊 Ganti model 3D' : '🧊 Unggah model 3D'),
            modelUrl ? h('button', { class: 'chip', onclick: async () => {
              err.textContent = '';
              try { await model.remove(); modelUrl = null; modelInfo = ''; av.setModel(null); refresh(); } catch (e) { err.textContent = e.message; }
            } }, '↩️ Kembali ke avatar bawaan/gambar') : null,
            h('div', { class: 'note' }, modelInfo || 'File .glb/.vrm maks 50 MB. Server memperkecil tekstur ke maks 1024 px; model menggantikan badan chibi/gambar, tersimpan per akun dan terlihat semua orang. Animasi idle/walk/run dipakai bila ada di model.')))));
    }
    const sw = (title, field, colors) => h('div', { class: 'opt-group' }, h('h4', {}, title),
      h('div', { class: 'swatches' }, ...colors.map((c) => h('button', {
        class: `swatch ${draft[field] === c ? 'active' : ''}`, style: { background: c }, title: c,
        onclick: () => { draft[field] = c; rebuild(); },
      }))));
    groups.append(
      sw('Warna kulit', 'skin', SKIN_TONES),
      h('div', { class: 'opt-group' }, h('h4', {}, 'Gaya rambut'),
        h('div', { class: 'chips' }, ...HAIR_STYLES.map(([id, label]) => h('button', {
          class: `chip ${draft.hair_style === id ? 'active' : ''}`, onclick: () => { draft.hair_style = id; rebuild(); },
        }, label)))),
      sw('Warna rambut', 'hair_color', HAIR_COLORS),
      sw('Warna baju', 'shirt', CLOTH_COLORS),
      sw('Warna celana', 'pants', CLOTH_COLORS),
      h('div', { class: 'opt-group' }, h('h4', {}, 'Aksesori'),
        h('div', { class: 'chips' }, ...[['glasses', '👓 Kacamata'], ['hat', '🎩 Topi'], ['headphones', '🎧 Headphone']].map(([f, label]) => h('button', {
          class: `chip ${draft[f] ? 'active' : ''}`, onclick: () => { draft[f] = !draft[f]; rebuild(); },
        }, label)))),
    );
  };
  refresh();

  const err = h('div', { class: 'form-error' });
  const saveBtn = h('button', { class: 'btn' }, 'Simpan');
  const close = () => {
    cancelAnimationFrame(raf);
    av.dispose();
    renderer.dispose();
    wrap.remove();
    onClose && onClose();
  };
  saveBtn.addEventListener('click', async () => {
    saveBtn.disabled = true;
    err.textContent = '';
    try {
      await onSave(draft);
      close();
    } catch (e) {
      err.textContent = e.message;
      saveBtn.disabled = false;
    }
  });
  const preview = h('div', { class: 'preview' }, canvas);
  const modal = h('div', { class: 'modal' },
    fileInput, bodyInput, modelInput,
    h('h2', {}, 'Kustom karakter'),
    h('p', { class: 'sub' }, 'Pilihanmu tersimpan di akun dan langsung terlihat oleh semua orang.'),
    h('div', { class: 'editor' }, preview, groups),
    err,
    h('div', { class: 'modal-foot' },
      onEmail ? h('button', { class: 'btn ghost', title: email ? `Email akun: ${email}` : 'Akun belum punya email', onclick: () => { close(); onEmail(); } }, email ? '📧 Email akun' : '📧 Lengkapi email') : '',
      h('button', { class: 'btn ghost', onclick: () => { draft = randomAvatar(); rebuild(); } }, '🎲 Acak'),
      h('button', { class: 'btn ghost', onclick: close }, 'Batal'),
      saveBtn));
  const wrap = h('div', { class: 'modal-wrap', onclick: (e) => { if (e.target === wrap) close(); } }, modal);
  document.body.append(wrap);
  const onKey = (e) => { if (e.code === 'Escape') { close(); window.removeEventListener('keydown', onKey); } };
  window.addEventListener('keydown', onKey);

  let raf = 0;
  let last = performance.now();
  const loop = (t) => {
    const dt = Math.min(0.05, (t - last) / 1000);
    last = t;
    const w = preview.clientWidth, hgt = preview.clientHeight;
    if (canvas.width !== Math.floor(w * renderer.getPixelRatio())) {
      renderer.setSize(w, hgt, false);
      cam.aspect = w / hgt;
      cam.updateProjectionMatrix();
    }
    av.root.rotation.y = Math.PI + Math.sin(t / 1400) * 0.6;
    av.update(dt, t / 1000, 0);
    renderer.render(scene, cam);
    raf = requestAnimationFrame(loop);
  };
  raf = requestAnimationFrame(loop);
}
