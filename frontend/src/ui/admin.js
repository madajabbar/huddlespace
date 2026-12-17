// Pengaturan admin: jumlah meja (baris × kolom), lepas claim, buka paksa
// ruangan terkunci, dan log audit terbaru.
import { h } from '../util.js';
import { api } from '../api.js';

const ACTION_LABEL = {
  room_lock: '🔒 Mengunci ruangan',
  room_unlock: '🔓 Membuka kunci',
  room_force_unlock: '🛠️ Buka paksa (admin)',
  room_auto_unlock: '🔓 Terbuka otomatis (kosong)',
  record_start: '⏺️ Mulai merekam',
  record_stop: '⏹ Berhenti merekam',
  set_desk_grid: '🗺️ Ubah jumlah meja',
  claim_desk: '🪑 Claim meja',
  release_desk: '↩️ Lepas claim',
};

export function openAdmin({ world, claims, locks = [], onRelease, onUnlock, toast }) {
  const g = world.grid;
  const deskName = (id) => (world.zones.find((z) => z.id === id) || {}).name || id;
  const opts = (max, cur) => Array.from({ length: max }, (_, i) => h('option', { value: i + 1, selected: i + 1 === cur }, i + 1));
  const rows = h('select', {}, ...opts(g.maxRows, g.rows));
  const cols = h('select', {}, ...opts(g.maxCols, g.cols));
  const count = h('b', {}, `${g.rows * g.cols}`);
  const upd = () => { count.textContent = `${rows.value * cols.value}`; };
  rows.addEventListener('change', upd);
  cols.addEventListener('change', upd);
  const msg = h('div');
  const save = async (force = false) => {
    msg.innerHTML = '';
    try {
      const r = await api('PUT', '/api/admin/desk-grid', { rows: +rows.value, cols: +cols.value, force });
      toast(`Denah diperbarui: ${r.desks} meja.`);
      close();
    } catch (e) {
      if (e.status === 409 && e.data && e.data.conflicts) {
        msg.append(h('div', { class: 'warn-box' },
          h('div', {}, 'Mengurangi meja akan melepas claim aktif berikut:'),
          h('ul', {}, ...e.data.conflicts.map((c) => h('li', {}, `${deskName(c.desk)} — ${c.owner_name}`))),
          h('button', { class: 'btn danger small', onclick: () => save(true) }, 'Ya, lepas claim tersebut dan kurangi meja')));
      } else {
        msg.append(h('div', { class: 'form-error' }, e.message));
      }
    }
  };
  const roomName = (id) => (world.zones.find((z) => z.id === id) || {}).name || id;
  const auditBox = h('div', { class: 'audit-box note' }, 'Memuat log…');
  api('GET', '/api/admin/audit').then((r) => {
    auditBox.innerHTML = '';
    if (!r.items.length) { auditBox.textContent = 'Belum ada catatan.'; return; }
    auditBox.append(h('table', { class: 'claims-table audit' }, h('tbody', {}, ...r.items.slice(0, 40).map((it) => h('tr', {},
      h('td', {}, new Date(it.ts * 1000).toLocaleString('id-ID', { dateStyle: 'short', timeStyle: 'short' })),
      h('td', {}, it.who || 'sistem'),
      h('td', {}, ACTION_LABEL[it.action] || it.action),
      h('td', {}, it.action.startsWith('room') || it.action.startsWith('record') ? roomName(it.detail.split(' ')[0]) + (it.detail.includes(' ') ? ' ' + it.detail.slice(it.detail.indexOf(' ') + 1) : '') : it.detail))))));
  }).catch((e) => { auditBox.textContent = `Gagal memuat log: ${e.message}`; });
  const claimRows = claims.length
    ? claims.map((c) => h('tr', {}, h('td', {}, deskName(c.desk)), h('td', {}, c.owner_name), h('td', {}, c.closed ? '🔒 tertutup' : 'terbuka'),
      h('td', {}, h('button', { class: 'btn small ghost', onclick: (e) => { onRelease(c.desk); e.target.closest('tr').remove(); } }, 'Lepas'))))
    : [h('tr', {}, h('td', { colspan: '4', class: 'note' }, 'Belum ada meja yang di-claim.'))];
  const modal = h('div', { class: 'modal' },
    h('h2', {}, '🛠️ Pengaturan admin'),
    h('p', { class: 'sub' }, 'Atur jumlah meja Open Space tanpa mengubah kode. Meja baru langsung bisa di-claim.'),
    h('div', { class: 'admin-grid' },
      h('label', { class: 'field' }, h('span', {}, 'Baris meja'), rows),
      h('label', { class: 'field' }, h('span', {}, 'Kolom meja'), cols),
      h('div', { style: { paddingBottom: '10px' } }, 'Total: ', count, ' meja'),
      h('button', { class: 'btn', onclick: () => save(false) }, 'Simpan denah')),
    h('div', { class: 'note' }, `Maksimum ${g.maxRows} × ${g.maxCols} = ${g.maxRows * g.maxCols} meja (lorong tetap lega). Mengurangi meja yang sedang di-claim butuh konfirmasi.`),
    msg,
    h('h3', { style: { margin: '20px 0 4px', fontSize: '15px' } }, 'Claim meja'),
    h('table', { class: 'claims-table' },
      h('thead', {}, h('tr', {}, h('th', {}, 'Meja'), h('th', {}, 'Pemilik'), h('th', {}, 'Mode'), h('th', {}, ''))),
      h('tbody', {}, ...claimRows)),
    h('div', { class: 'note' }, 'Melepas claim tercatat di log audit server.'),
    h('h3', { style: { margin: '20px 0 4px', fontSize: '15px' } }, 'Ruangan terkunci'),
    h('table', { class: 'claims-table' },
      h('tbody', {}, ...(locks.length
        ? locks.map((l) => h('tr', {}, h('td', {}, `🔒 ${roomName(l.room)}`), h('td', {}, `dikunci ${l.by_name}`),
          h('td', {}, h('button', { class: 'btn small ghost', onclick: (e) => { onUnlock(l.room); e.target.closest('tr').remove(); } }, 'Buka paksa'))))
        : [h('tr', {}, h('td', { class: 'note' }, 'Tidak ada ruangan yang terkunci.'))]))),
    h('div', { class: 'note' }, 'Buka paksa tercatat di log audit dan penghuni ruangan diberi tahu.'),
    h('h3', { style: { margin: '20px 0 4px', fontSize: '15px' } }, 'Log audit terbaru'),
    auditBox,
    h('div', { class: 'modal-foot' }, h('button', { class: 'btn ghost', onclick: () => close() }, 'Tutup')));
  const wrap = h('div', { class: 'modal-wrap', onclick: (e) => { if (e.target === wrap) close(); } }, modal);
  document.body.append(wrap);
  function close() { wrap.remove(); }
}
