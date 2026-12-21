// HUD: badge space, kartu aksi kontekstual (claim/ketuk), toast, popup
// notifikasi pojok kiri bawah (wave/colek), overlay.
import { h, KIND_LABEL } from '../util.js';
import { onSpaceName } from '../brand.js';

export class Hud {
  constructor(stage, { onAction }) {
    this.onAction = onAction;
    this.badgeName = h('div', { class: 'name' }, 'Memuat…');
    this.badgeKind = h('span', { class: 'kind-pill' }, '');
    this.badgeConn = h('div', { class: 'conn' }, '');
    const badge = h('div', { class: 'space-badge glass' },
      h('div', { class: 'label' }, this.brandEl = h('span', { class: 'brand-name' }), ' · kamu sedang di'),
      h('div', { class: 'name' }, this.badgeName, this.badgeKind),
      this.badgeConn);
    // Header: nama ruang (HuddleSpace atau nama custom dari admin), berubah langsung.
    onSpaceName((n) => { this.brandEl.textContent = n; });
    this.action = h('div', { class: 'action-card glass hidden' });
    this.el = h('div', { class: 'hud hud-tl' }, badge, this.action);
    this.toasts = h('div', { class: 'toasts' });
    this.notifies = h('div', { class: 'notify-popups', 'aria-live': 'polite' });
    this.notifyQueue = [];
    stage.append(this.el, this.toasts, this.notifies);
    this.stage = stage;
    this.actionKey = '';
  }

  setSpace(space, peerNames) {
    this.badgeName.textContent = space.name;
    this.badgeKind.textContent = KIND_LABEL[space.kind] + (space.kind === 'room' ? (space.lockable ? ' · 🔓 bisa dikunci' : ' · tanpa pintu') : '');
    const n = peerNames.length;
    if (n === 0) {
      this.badgeConn.innerHTML = space.kind === 'desk'
        ? 'Belum terhubung dengan siapa pun — menunggu tamu masuk mejamu.'
        : space.kind === 'room' ? 'Hanya kamu di ruangan ini.' : 'Tidak ada orang di dekatmu.';
    } else {
      const names = peerNames.slice(0, 3).join(', ') + (n > 3 ? ` +${n - 3}` : '');
      this.badgeConn.innerHTML = '';
      this.badgeConn.append(h('b', {}, `● ${n} terhubung`), ` — ${names}`);
    }
  }

  /**
   * ctxs: daftar konteks aksi (ditampilkan bertumpuk). Jenis: free, mine,
   * other, closed-out (meja); room (dalam ruangan berpintu), locked-out (dekat
   * ruangan terkunci); seated, driving, seat, vehicle (duduk/kendaraan);
   * boxing (di arena); games (di Sudut Game).
   */
  setAction(ctxs) {
    if (!Array.isArray(ctxs)) ctxs = [ctxs];
    ctxs = ctxs.filter((c) => c && c.kind !== 'none');
    const key = JSON.stringify(ctxs);
    if (key === this.actionKey) return;
    this.actionKey = key;
    const a = this.action;
    a.innerHTML = '';
    const btn = (label, act, cls = 'btn small') => h('button', { class: cls, onclick: () => this.onAction(act) }, label);
    const kb = (k, label) => [h('kbd', {}, k), ` ${label}`];
    for (const ctx of ctxs) {
      const sec = h('div', { class: 'sec' });
      switch (ctx.kind) {
        case 'free':
          sec.append(h('div', { class: 'msg' }, h('b', {}, ctx.zoneName), ' belum ada pemiliknya.'),
            h('div', { class: 'row' }, btn(kb('C', 'Claim meja ini'), 'claim')));
          break;
        case 'mine':
          sec.append(h('div', { class: 'msg' }, h('b', {}, ctx.zoneName), ` mejamu · ${ctx.closed ? '🔒 tertutup (tamu harus mengetuk)' : '🟢 terbuka untuk tamu'}`),
            h('div', { class: 'row' },
              btn(ctx.closed ? 'Buka untuk tamu' : 'Tutup / jangan ganggu', ctx.closed ? 'open' : 'close'),
              btn('Lepas claim', 'release', 'btn small ghost')));
          break;
        case 'other':
          sec.append(h('div', { class: 'msg' }, h('b', {}, ctx.zoneName), ` milik ${ctx.ownerName}${ctx.closed ? ' (tertutup)' : ''}`));
          if (ctx.isAdmin) sec.append(h('div', { class: 'row' }, btn('Admin: lepas claim', 'admin-release', 'btn small ghost')));
          break;
        case 'closed-out':
          sec.append(h('div', { class: 'msg' }, '🔒 ', h('b', {}, ctx.zoneName), ` milik ${ctx.ownerName} sedang tertutup.`),
            h('div', { class: 'row' }, btn(kb('K', 'Ketuk'), 'knock')));
          break;
        case 'room':
          sec.append(h('div', { class: 'msg' }, ctx.locked ? '🔒 ' : '🔓 ', h('b', {}, ctx.zoneName),
            ctx.locked ? ` dikunci oleh ${ctx.byName}. Orang luar harus mengetuk.` : ' terbuka — siapa pun bisa masuk.'),
          h('div', { class: 'row' }, btn(kb('L', ctx.locked ? 'Buka kunci' : 'Kunci ruangan'), 'lock')));
          break;
        case 'locked-out':
          sec.append(h('div', { class: 'msg' }, '🔒 ', h('b', {}, ctx.zoneName), ` sedang dikunci oleh ${ctx.byName}.`),
            h('div', { class: 'row' }, btn(kb('K', 'Ketuk pintu'), 'knock-room'),
              ctx.isAdmin ? btn('Admin: buka paksa', 'admin-unlock', 'btn small ghost') : null));
          break;
        case 'seated':
          sec.append(h('div', { class: 'msg' }, '💺 Kamu sedang duduk. Gerak atau tekan E untuk berdiri.'),
            h('div', { class: 'row' }, btn(kb('E', 'Berdiri'), 'interact')));
          break;
        case 'driving':
          sec.append(h('div', { class: 'msg' }, ctx.vehicle === 'car' ? '🚗 Kamu menyetir mobil kecil.' : '🚲 Kamu naik sepeda.'),
            h('div', { class: 'row' }, btn(kb('E', 'Turun'), 'interact')));
          break;
        case 'vehicle':
          sec.append(h('div', { class: 'row' }, btn(kb('E', ctx.vehicle === 'car' ? 'Naik mobil kecil 🚗' : 'Naik sepeda 🚲'), 'interact')));
          break;
        case 'vehicle-busy':
          sec.append(h('div', { class: 'msg' }, `${ctx.vehicle === 'car' ? '🚗' : '🚲'} Sedang dipakai ${ctx.byName}.`));
          break;
        case 'seat':
          sec.append(h('div', { class: 'row' }, btn(kb('E', `Duduk${ctx.label ? ` di ${ctx.label}` : ''} 💺`), 'interact')));
          break;
        case 'boxing':
          if (ctx.ko) {
            sec.append(h('div', { class: 'msg' }, '🥊 KO! Bangun sebentar lagi dengan HP penuh.'));
          } else {
            sec.append(h('div', { class: 'msg' }, '🥊 ', h('b', {}, ctx.arenaName || 'Arena Boxing'), ' — mode boxing aktif'),
              h('div', { class: 'row' },
                h('span', { class: 'note' }, `Klik kiri / J = pukul · tahan klik kanan / K = tangkis · HP ${ctx.hp}/100 · skor ${ctx.wins || 0}`)));
          }
          break;
        case 'announce':
          sec.append(h('div', { class: 'msg' }, '📢 ', h('b', {}, ctx.label || 'Podium Area Presentasi'),
            ctx.mine ? ' — kamu sedang mengumumkan ke seluruh kantor.'
              : ctx.active ? ` — ${ctx.byName} sedang mengumumkan.`
                : ' — berdiri di podium ini untuk pengumuman suara sekantor (maks 30 detik).'),
            h('div', { class: 'row' },
              ctx.mine ? btn('⏹ Berhenti mengumumkan', 'announce-stop')
                : ctx.active ? h('span', { class: 'note' }, 'Tunggu pengumuman selesai.')
                  : ctx.wait > 0 ? h('span', { class: 'note' }, `Bisa dipakai lagi ${ctx.wait} detik lagi.`)
                    : btn('🎙️ Mulai pengumuman suara', 'announce')));
          break;
        case 'games':
          sec.append(h('div', { class: 'msg' }, '🎮 ', h('b', {}, 'Sudut Game'), ' — Duel Refleks atau Ular Tangga.'),
            h('div', { class: 'row' }, btn('Buka lobby game', 'games')));
          break;
        default:
          continue;
      }
      a.append(sec);
    }
    a.classList.toggle('hidden', !a.children.length);
  }

  toast(text, { type = '', timeout = 3500, actions = [] } = {}) {
    const t = h('div', { class: `toast glass ${type}` }, h('span', {}, text));
    for (const [label, fn] of actions) {
      t.append(h('button', { class: 'btn small', onclick: () => { fn(); t.remove(); } }, label));
    }
    if (actions.length) t.append(h('button', { class: 'btn small ghost', onclick: () => t.remove() }, 'Tutup'));
    this.toasts.append(t);
    if (timeout) setTimeout(() => t.remove(), timeout);
    while (this.toasts.children.length > 4) this.toasts.firstChild.remove();
    return t;
  }

  /**
   * Popup notifikasi pojok kiri bawah (wave/colek): tampil sebentar lalu
   * hilang sendiri. Maksimal 3 tampil sekaligus; sisanya antre (maksimal
   * 6 antrean, yang lebih lama dibuang supaya tidak menumpuk).
   */
  notify(text, { kind = '', timeout = 4500 } = {}) {
    if (this.notifies.children.length >= 3) {
      if (this.notifyQueue.length >= 6) this.notifyQueue.shift();
      this.notifyQueue.push([text, { kind, timeout }]);
      return;
    }
    const t = h('div', { class: `notify-popup glass ${kind}` }, h('span', {}, text));
    this.notifies.append(t);
    setTimeout(() => {
      t.remove();
      const next = this.notifyQueue.shift();
      if (next) this.notify(next[0], next[1]);
    }, timeout);
  }

  overlay(title, text, buttons) {
    this.clearOverlay();
    const card = h('div', { class: 'card glass' }, h('h3', {}, title), h('p', {}, text));
    const row = h('div', { class: 'row', style: { display: 'flex', gap: '8px', justifyContent: 'center' } });
    for (const [label, fn, cls] of buttons) row.append(h('button', { class: cls || 'btn', onclick: fn }, label));
    card.append(row);
    this.ov = h('div', { class: 'overlay' }, card);
    this.stage.append(this.ov);
  }

  clearOverlay() {
    if (this.ov) { this.ov.remove(); this.ov = null; }
  }
}
