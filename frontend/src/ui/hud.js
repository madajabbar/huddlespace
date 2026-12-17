// HUD: badge space, kartu aksi kontekstual (claim/ketuk), toast, overlay.
import { h, KIND_LABEL } from '../util.js';

export class Hud {
  constructor(stage, { onAction }) {
    this.onAction = onAction;
    this.badgeName = h('div', { class: 'name' }, 'Memuat…');
    this.badgeKind = h('span', { class: 'kind-pill' }, '');
    this.badgeConn = h('div', { class: 'conn' }, '');
    const badge = h('div', { class: 'space-badge glass' },
      h('div', { class: 'label' }, 'Kamu sedang di'),
      h('div', { class: 'name' }, this.badgeName, this.badgeKind),
      this.badgeConn);
    this.action = h('div', { class: 'action-card glass hidden' });
    this.el = h('div', { class: 'hud hud-tl' }, badge, this.action);
    this.toasts = h('div', { class: 'toasts' });
    stage.append(this.el, this.toasts);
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

  /** ctx: { kind: 'free'|'mine'|'other'|'closed-out'|'none', zoneName, ownerName, closed } */
  setAction(ctx) {
    const key = JSON.stringify(ctx);
    if (key === this.actionKey) return;
    this.actionKey = key;
    const a = this.action;
    a.innerHTML = '';
    const btn = (label, act, cls = 'btn small') => h('button', { class: cls, onclick: () => this.onAction(act) }, label);
    switch (ctx.kind) {
      case 'free':
        a.append(h('div', { class: 'msg' }, h('b', {}, ctx.zoneName), ' belum ada pemiliknya.'),
          h('div', { class: 'row' }, btn([h('kbd', {}, 'C'), ' Claim meja ini'], 'claim')));
        break;
      case 'mine':
        a.append(h('div', { class: 'msg' }, h('b', {}, ctx.zoneName), ` mejamu · ${ctx.closed ? '🔒 tertutup (tamu harus mengetuk)' : '🟢 terbuka untuk tamu'}`),
          h('div', { class: 'row' },
            btn(ctx.closed ? 'Buka untuk tamu' : 'Tutup / jangan ganggu', ctx.closed ? 'open' : 'close'),
            btn('Lepas claim', 'release', 'btn small ghost')));
        break;
      case 'other':
        a.append(h('div', { class: 'msg' }, h('b', {}, ctx.zoneName), ` milik ${ctx.ownerName}${ctx.closed ? ' (tertutup)' : ''}`));
        if (ctx.isAdmin) a.append(h('div', { class: 'row' }, btn('Admin: lepas claim', 'admin-release', 'btn small ghost')));
        break;
      case 'closed-out':
        a.append(h('div', { class: 'msg' }, '🔒 ', h('b', {}, ctx.zoneName), ` milik ${ctx.ownerName} sedang tertutup.`),
          h('div', { class: 'row' }, btn([h('kbd', {}, 'K'), ' Ketuk'], 'knock')));
        break;
      default:
        a.classList.add('hidden');
        return;
    }
    a.classList.remove('hidden');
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
