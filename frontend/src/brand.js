// Nama produk & nama ruang. HuddleSpace adalah nama bawaan; admin bisa
// menggantinya (mis. nama tim/kantornya) dan nama itu yang tampil ke semua
// pengguna. Nilai datang dari server (/api/config di layar masuk, `welcome` dan
// `space_name` lewat WebSocket di dalam kantor). Selalu dipasang sebagai teks
// (textContent), tidak pernah sebagai HTML.

export const PRODUCT_NAME = 'HuddleSpace';

let current = PRODUCT_NAME;
const listeners = new Set();

export function spaceName() {
  return current;
}

/** Ganti nama ruang: perbarui judul tab dan semua elemen yang berlangganan. */
export function setSpaceName(name) {
  const n = typeof name === 'string' && name.trim() ? name.trim() : PRODUCT_NAME;
  current = n;
  if (typeof document !== 'undefined') document.title = n;
  for (const fn of listeners) fn(n);
}

/** Panggil `fn(nama)` sekarang dan tiap kali nama berubah. Mengembalikan fungsi berhenti. */
export function onSpaceName(fn) {
  listeners.add(fn);
  fn(current);
  return () => listeners.delete(fn);
}

/** Nama ruang untuk nama file: huruf kecil, a-z0-9 dan tanda hubung. */
export function spaceSlug(name = current) {
  const s = String(name).normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  return s || 'huddlespace';
}
