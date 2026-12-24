// Pengaturan admin: report kehadiran harian, nama ruang, jumlah meja
// (baris × kolom), lepas claim, buka paksa ruangan terkunci, dan log audit.
import { h } from '../util.js';
import { api } from '../api.js';

export const AUDIT_ACTION_LABEL = {
  mic_on: '🎙️ Mic menyala',
  mic_off: '🔇 Mic mati',
  audit_export: '⬇️ Ekspor log audit',
  register: 'Daftar akun',
  daftar_google: 'Daftar lewat Google',
  login_google: 'Masuk lewat Google',
  login_google_ditolak: 'Masuk Google ditolak',
  login_google_ditolak_domain: 'Masuk Google ditolak (domain)',
  email_verified: 'Email terverifikasi',
  email_set: 'Email ditautkan/diganti',
  password_reset: 'Reset password',
  akun_google_tersambung: 'Akun Google tersambung',
  toa: '📢 Toa teks',
  announce_voice: '📢 Pengumuman suara (podium)',
  toa_stop_admin: '📢 Toa dimatikan admin',
  mediashare_set: 'Media bersama dipasang/diganti',
  mediashare_close: 'Media bersama ditutup',
  room_lock: '🔒 Mengunci ruangan',
  room_unlock: '🔓 Membuka kunci',
  room_force_unlock: '🛠️ Buka paksa (admin)',
  room_auto_unlock: '🔓 Terbuka otomatis (kosong)',
  record_start: '⏺️ Mulai merekam',
  record_stop: '⏹ Berhenti merekam',
  set_desk_grid: '🗺️ Ubah jumlah meja',
  claim_desk: '💺 Claim meja',
  release_desk: '↩️ Lepas claim',
  grant_admin: 'Menjadikan admin',
  revoke_admin: 'Mencabut admin',
  set_email_domains: 'Ubah domain email yang boleh masuk',
  set_space_name: '🏷️ Ganti nama ruang',
};

/** Batas sama dengan server (backend/src/brand.rs). */
export const SPACE_NAME_MAX = 40;

/** Validasi di klien (server tetap memvalidasi ulang). Mengembalikan pesan galat atau ''. */
export function spaceNameError(raw) {
  const n = String(raw || '').trim();
  if (!n) return 'Nama ruang tidak boleh kosong.';
  if ([...n].length > SPACE_NAME_MAX) return `Nama ruang maksimal ${SPACE_NAME_MAX} karakter.`;
  return '';
}

/** Tanggal hari ini di Asia/Jakarta sebagai "YYYY-MM-DD". */
export function jakartaToday() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date());
}

/** Geser tanggal "YYYY-MM-DD" sejumlah hari (aritmetika UTC, tanpa zona). */
export function shiftDate(iso, days) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Validasi rentang report di klien (server tetap memvalidasi ulang). */
export function attendanceRangeError(from, to) {
  if (!from || !to) return 'Pilih tanggal awal dan tanggal akhir dulu.';
  if (from > to) return 'Tanggal awal tidak boleh setelah tanggal akhir.';
  if (shiftDate(from, 366) <= to) return 'Rentang maksimal 366 hari; persempit tanggalnya.';
  return '';
}

/** Label pengguna report kehadiran: nama + username. */
export function attendanceUserLabel(d) {
  return `${d.display_name} (@${d.username})`;
}

/** Email pengguna report kehadiran; akun lama tanpa email dinyatakan jelas. */
export function attendanceEmailLabel(d) {
  return d.email || 'belum ada email';
}

export function openAdmin({ world, claims, locks = [], onRelease, onUnlock, toast, spaceName = 'HuddleSpace' }) {
  // ---- Report kehadiran harian ----
  const attToday = jakartaToday();
  const attFrom = h('input', { type: 'date', value: shiftDate(attToday, -6), 'aria-label': 'Tanggal awal report kehadiran' });
  const attTo = h('input', { type: 'date', value: attToday, 'aria-label': 'Tanggal akhir report kehadiran' });
  const attBox = h('div', { class: 'note' }, 'Memuat report…');
  const attMsg = h('div');
  const attError = (text) => {
    attMsg.innerHTML = '';
    if (text) attMsg.append(h('div', { class: 'form-error' }, text));
  };
  const renderAttendance = (r) => {
    attBox.innerHTML = '';
    attBox.className = '';
    if (!r.days.length) {
      attBox.className = 'note';
      attBox.textContent = 'Belum ada sesi kehadiran pada rentang ini. Pencatatan dimulai sejak fitur report terpasang; hari sebelum itu kosong bukan berarti tidak hadir.';
      return;
    }
    const detail = (d) => h('td', { class: 'att-detail' }, ...d.sessions.map((s) => h('div', {},
      `${s.start}–${s.end} (${s.duration_label}, ${s.end_reason})`,
      s.continued_from_previous_day ? ' [lanjutan hari sebelumnya]' : '',
      s.continues_next_day ? ' [lanjut hari berikutnya]' : '')));
    attBox.append(h('div', { class: 'att-scroll' }, h('table', { class: 'claims-table att' },
      h('thead', {}, h('tr', {},
        h('th', {}, 'Tanggal'), h('th', {}, 'Pengguna'), h('th', {}, 'Masuk pertama'),
        h('th', {}, 'Keluar terakhir'), h('th', {}, 'Total'), h('th', {}, 'Detail sesi'))),
      h('tbody', {}, ...r.days.map((d) => h('tr', {},
        h('td', {}, d.date),
        h('td', {}, attendanceUserLabel(d),
          h('div', { class: 'att-email' }, attendanceEmailLabel(d)),
          d.running ? h('div', { class: 'att-running' }, '● sedang berjalan') : ''),
        h('td', {}, d.first_start),
        h('td', {}, d.last_end),
        h('td', {}, h('b', {}, d.total_label)),
        detail(d)))))));
  };
  const loadAttendance = async () => {
    const bad = attendanceRangeError(attFrom.value, attTo.value);
    attError(bad);
    if (bad) return;
    attBox.className = 'note';
    attBox.textContent = 'Memuat report…';
    try {
      renderAttendance(await api('GET', `/api/admin/attendance?from=${attFrom.value}&to=${attTo.value}`));
    } catch (e) {
      attBox.className = 'note';
      attBox.textContent = `Gagal memuat report kehadiran: ${e.message}`;
    }
  };
  const downloadAttendance = async (format) => {
    const bad = attendanceRangeError(attFrom.value, attTo.value);
    attError(bad);
    if (bad) return;
    try {
      const res = await fetch(
        `/api/admin/attendance?from=${attFrom.value}&to=${attTo.value}&format=${format}&unduh=1`,
        { credentials: 'same-origin' });
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        throw new Error((data && data.error) || `Gagal mengunduh (${res.status})`);
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = h('a', { href: url, download: `kehadiran-${attFrom.value}-sd-${attTo.value}.${format}` });
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      toast(`Report kehadiran ${format === 'xlsx' ? 'Excel' : format.toUpperCase()} diunduh.`);
    } catch (e) {
      attError(e.message);
    }
  };
  loadAttendance();
  // ---- Nama ruang ----
  const nameInput = h('input', { type: 'text', value: spaceName, maxlength: String(SPACE_NAME_MAX), autocomplete: 'off', 'aria-label': 'Nama ruang' });
  const nameMsg = h('div');
  const saveName = async () => {
    nameMsg.textContent = '';
    const bad = spaceNameError(nameInput.value);
    if (bad) { nameMsg.append(h('div', { class: 'form-error' }, bad)); return; }
    try {
      const r = await api('PUT', '/api/admin/space-name', { name: nameInput.value.trim() });
      nameInput.value = r.space_name;
      toast(`Nama ruang disimpan: ${r.space_name}`);
    } catch (e) {
      nameMsg.append(h('div', { class: 'form-error' }, e.message));
    }
  };
  nameInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); saveName(); } });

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
  // ---- Ekspor log audit ----
  const auditToday = jakartaToday();
  const auditFrom = h('input', { type: 'date', value: shiftDate(auditToday, -6), 'aria-label': 'Tanggal awal ekspor log audit' });
  const auditTo = h('input', { type: 'date', value: auditToday, 'aria-label': 'Tanggal akhir ekspor log audit' });
  const auditMsg = h('div');
  const downloadAudit = async (format) => {
    const bad = attendanceRangeError(auditFrom.value, auditTo.value);
    auditMsg.innerHTML = '';
    if (bad) { auditMsg.append(h('div', { class: 'form-error' }, bad)); return; }
    try {
      const res = await fetch(
        `/api/admin/audit/export?from=${auditFrom.value}&to=${auditTo.value}&format=${format}`,
        { credentials: 'same-origin' });
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        throw new Error((data && data.error) || `Gagal mengunduh (${res.status})`);
      }
      const truncated = res.headers.get('x-audit-truncated') === 'true';
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = h('a', { href: url, download: `log-audit-${auditFrom.value}-sd-${auditTo.value}.${format}` });
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      toast(truncated
        ? 'Log audit diunduh, tetapi terpotong pada 10.000 baris pertama — persempit rentang tanggal untuk sisanya.'
        : `Log audit ${format.toUpperCase()} diunduh.`);
    } catch (e) {
      auditMsg.append(h('div', { class: 'form-error' }, e.message));
    }
  };
  const auditBox = h('div', { class: 'audit-box note' }, 'Memuat log…');
  api('GET', '/api/admin/audit').then((r) => {
    auditBox.innerHTML = '';
    if (!r.items.length) { auditBox.textContent = 'Belum ada catatan.'; return; }
    auditBox.append(h('table', { class: 'claims-table audit' }, h('tbody', {}, ...r.items.slice(0, 40).map((it) => h('tr', {},
      h('td', {}, new Date(it.ts * 1000).toLocaleString('id-ID', { dateStyle: 'short', timeStyle: 'short' })),
      h('td', {}, it.who || 'sistem'),
      h('td', {}, AUDIT_ACTION_LABEL[it.action] || it.action),
      h('td', {}, it.action.startsWith('room') || it.action.startsWith('record') || it.action.startsWith('mic_') ? roomName(it.detail.split(' ')[0]) + (it.detail.includes(' ') ? ' ' + it.detail.slice(it.detail.indexOf(' ') + 1) : '') : it.detail))))));
  }).catch((e) => { auditBox.textContent = `Gagal memuat log: ${e.message}`; });
  const usersBox = h('div', { class: 'note' }, 'Memuat pengguna…');
  const renderUsers = (users) => {
    usersBox.innerHTML = '';
    const admins = users.filter((u) => u.is_admin && !u.pending).length;
    usersBox.append(h('table', { class: 'claims-table' },
      h('thead', {}, h('tr', {}, h('th', {}, 'Pengguna'), h('th', {}, 'Status'), h('th', {}, ''))),
      h('tbody', {}, ...users.map((u) => {
        const lastAdmin = u.is_admin && admins <= 1;
        const btn = h('button', { class: 'btn small ghost', disabled: lastAdmin ? '' : null,
          title: lastAdmin ? 'Admin terakhir tidak bisa dicabut' : '',
          onclick: async () => {
            btn.disabled = true;
            try {
              const r = await api('PUT', `/api/admin/users/${u.id}/admin`, { is_admin: !u.is_admin });
              toast(r.user.is_admin ? `${u.display_name} sekarang admin.` : `Admin ${u.display_name} dicabut.`);
              loadUsers();
            } catch (e) { toast(e.message); btn.disabled = false; }
          } }, u.is_admin ? 'Cabut admin' : 'Jadikan admin');
        return h('tr', {}, h('td', {}, `${u.display_name} (@${u.username})`),
          h('td', {}, u.pending ? 'menunggu verifikasi' : (u.is_admin ? 'admin' : 'pengguna')),
          h('td', {}, btn));
      }))));
  };
  const loadUsers = () => api('GET', '/api/admin/users')
    .then((r) => renderUsers(r.users))
    .catch((e) => { usersBox.textContent = `Gagal memuat pengguna: ${e.message}`; });
  loadUsers();
  // ---- Whitelist domain email ----
  const domainInput = h('textarea', { rows: '3', placeholder: 'kantor.co.id\nsatu domain per baris; kosong = semua domain boleh', 'aria-label': 'Domain email yang boleh masuk', style: { width: '100%' } });
  const domainMsg = h('div');
  let myEmail = null;
  const domainWarn = () => {
    domainMsg.innerHTML = '';
    const list = domainInput.value.split(/[\n,]/).map((d) => d.trim().toLowerCase().replace(/^@/, '')).filter(Boolean);
    const myDomain = myEmail && myEmail.includes('@') ? myEmail.split('@').pop().toLowerCase() : null;
    if (list.length && myDomain && !list.includes(myDomain)) {
      domainMsg.append(h('div', { class: 'warn-box' },
        `Peringatan: domain emailmu sendiri (${myDomain}) tidak ada di daftar. Sesimu yang berjalan tidak diputus, tetapi kamu tidak akan bisa masuk lagi setelah keluar sampai domainmu ditambahkan.`));
    } else if (list.length && !myDomain) {
      domainMsg.append(h('div', { class: 'warn-box' },
        'Peringatan: akunmu belum punya email. Setelah keluar, kamu hanya bisa masuk dengan menautkan email berdomain dalam daftar ini.'));
    }
  };
  domainInput.addEventListener('input', domainWarn);
  api('GET', '/api/admin/email-domains').then((r) => {
    domainInput.value = (r.domains || []).join('\n');
    myEmail = r.my_email || null;
    domainWarn();
  }).catch((e) => { domainMsg.append(h('div', { class: 'form-error' }, `Gagal memuat daftar domain: ${e.message}`)); });
  const saveDomains = async () => {
    const domains = domainInput.value.split(/[\n,]/).map((d) => d.trim()).filter(Boolean);
    try {
      const r = await api('PUT', '/api/admin/email-domains', { domains });
      domainInput.value = r.domains.join('\n');
      domainWarn();
      toast(r.domains.length ? `Whitelist domain disimpan: ${r.domains.join(', ')}` : 'Whitelist dikosongkan: semua domain boleh masuk.');
    } catch (e) {
      domainMsg.innerHTML = '';
      domainMsg.append(h('div', { class: 'form-error' }, e.message));
    }
  };
  const claimRows = claims.length
    ? claims.map((c) => h('tr', {}, h('td', {}, deskName(c.desk)), h('td', {}, c.owner_name), h('td', {}, c.closed ? '🔒 tertutup' : 'terbuka'),
      h('td', {}, h('button', { class: 'btn small ghost', onclick: (e) => { onRelease(c.desk); e.target.closest('tr').remove(); } }, 'Lepas'))))
    : [h('tr', {}, h('td', { colspan: '4', class: 'note' }, 'Belum ada meja yang di-claim.'))];
  const modal = h('div', { class: 'modal' },
    h('h2', {}, '🛠️ Pengaturan admin'),
    h('h3', { style: { margin: '8px 0 4px', fontSize: '15px' } }, '📋 Report kehadiran harian'),
    h('p', { class: 'sub' }, 'Per akun per hari (Asia/Jakarta): total durasi terhubung di ruang sejak masuk setelah login sampai terputus/logout, jam masuk pertama, jam keluar terakhir, dan detail tiap sesi. Unduh Excel untuk laporan rapi 4 sheet (Ringkasan, Matriks Harian, Detail Sesi, Harian); CSV/JSON adalah data mentah. Sesi melewati tengah malam dipecah per hari; sesi yang masih berjalan dihitung sampai report dibuat.'),
    h('div', { class: 'admin-grid att-range' },
      h('label', { class: 'field' }, h('span', {}, 'Dari tanggal'), attFrom),
      h('label', { class: 'field' }, h('span', {}, 'Sampai tanggal'), attTo),
      h('button', { class: 'btn', onclick: () => loadAttendance() }, 'Tampilkan'),
      h('button', { class: 'btn', onclick: () => downloadAttendance('xlsx') }, '📊 Unduh Excel'),
      h('button', { class: 'btn ghost', onclick: () => downloadAttendance('csv') }, '⬇ Unduh CSV'),
      h('button', { class: 'btn ghost', onclick: () => downloadAttendance('json') }, '⬇ Unduh JSON')),
    attMsg,
    attBox,
    h('h3', { style: { margin: '20px 0 4px', fontSize: '15px' } }, 'Nama ruang'),
    h('div', { class: 'admin-grid admin-name' },
      h('label', { class: 'field' }, h('span', {}, `Tampil di judul tab, layar masuk, header, sambutan, toa, dan nama file rekaman (maks ${SPACE_NAME_MAX} karakter)`), nameInput),
      h('button', { class: 'btn', onclick: () => saveName() }, 'Simpan nama')),
    nameMsg,
    h('div', { class: 'note' }, 'Bawaan: HuddleSpace. Berlaku langsung untuk semua yang sedang online dan tercatat di log audit.'),
    h('h3', { style: { margin: '20px 0 4px', fontSize: '15px' } }, 'Pengguna & admin'),
    usersBox,
    h('div', { class: 'note' }, 'Admin bisa membuka panel ini dan mengatur ruang. Perubahan tercatat di log audit; admin terakhir tidak bisa dicabut.'),
    h('h3', { style: { margin: '20px 0 4px', fontSize: '15px' } }, 'Domain email yang boleh masuk'),
    h('p', { class: 'sub' }, 'Satu domain per baris, tanpa @ (mis. kantor.co.id). Bila terisi, hanya email berdomain itu yang boleh daftar dan masuk. Kosong = semua domain boleh. Sesi yang sedang berjalan tidak diputus; perubahan tercatat di log audit.'),
    h('label', { class: 'field' }, domainInput),
    domainMsg,
    h('button', { class: 'btn', onclick: () => saveDomains() }, 'Simpan daftar domain'),
    h('h3', { style: { margin: '20px 0 4px', fontSize: '15px' } }, 'Denah meja'),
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
    h('p', { class: 'sub' }, 'Termasuk mic menyala/mati tiap pengguna. Ekspor per rentang tanggal (Asia/Jakarta) berisi waktu WIB, pengguna, peristiwa, dan detail; maksimal 10.000 baris — bila terpotong dinyatakan di file dan di sini. Ekspor tercatat di log audit.'),
    h('div', { class: 'admin-grid att-range' },
      h('label', { class: 'field' }, h('span', {}, 'Dari tanggal'), auditFrom),
      h('label', { class: 'field' }, h('span', {}, 'Sampai tanggal'), auditTo),
      h('button', { class: 'btn ghost', onclick: () => downloadAudit('csv') }, '⬇ Ekspor CSV'),
      h('button', { class: 'btn ghost', onclick: () => downloadAudit('json') }, '⬇ Ekspor JSON')),
    auditMsg,
    auditBox,
    h('div', { class: 'modal-foot' }, h('button', { class: 'btn ghost', onclick: () => close() }, 'Tutup')));
  const wrap = h('div', { class: 'modal-wrap', onclick: (e) => { if (e.target === wrap) close(); } }, modal);
  document.body.append(wrap);
  function close() { wrap.remove(); }
}
