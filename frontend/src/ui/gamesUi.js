// Game di Sudut Game (Tahap 3): lobby sesi (Duel Refleks + Ular Tangga) dan
// papan permainan. State sepenuhnya dari server (pesan `games`).
import { h } from '../util.js';

const KIND_TITLE = { party: 'Duel Refleks', board: 'Ular Tangga' };
const KIND_DESC = {
  party: '2–8 orang · 5 ronde · tekan secepatnya saat aba-aba "SEKARANG!" (curi start = gugur ronde itu).',
  board: '2–4 orang · giliran dadu dari server · lewat 100 memantul mundur.',
};

export class GamesUi {
  constructor(stage, { onAction, focusScene }) {
    this.onAction = onAction;
    this.focusScene = focusScene;
    this.state = { zone: null, sessions: [], mine: null, me: null };
    this.open = false;
    this.panel = h('section', { class: 'game-panel glass hidden', 'aria-label': 'Game' });
    this.head = h('div', { class: 'game-head' });
    this.body = h('div', { class: 'game-body' });
    this.panel.append(this.head, this.body);
    stage.append(this.panel);
    this.lastKey = '';
  }

  toggle(ctx) {
    if (this.open) { this.close(); return; }
    this.open = true;
    this.panel.classList.remove('hidden');
    this.update(ctx);
    this.focusScene();
  }

  close() {
    this.open = false;
    this.panel.classList.add('hidden');
  }

  update(ctx) {
    this.state = ctx;
    if (!this.open) return;
    this.render();
  }

  /** Dipanggil tiap ~0,25 dtk dari loop: render bila isi berubah. */
  tick() {
    if (!this.open) return;
    const key = this.renderKey();
    if (key === this.lastKey) return;
    this.lastKey = key;
    this.render();
  }

  renderKey() {
    const s = this.state;
    return JSON.stringify([s.zone, s.mine, s.sessions.map((x) => [x.id, x.phase, x.round, x.turn, x.round_winner, x.winner, x.false_starts, x.players.map((p) => [p.id, p.score, p.pos]), x.last_roll && [x.last_roll.id, x.last_roll.dice, x.last_roll.to, x.last_roll.auto]])]);
  }

  render() {
    const s = this.state;
    const me = s.me;
    this.head.innerHTML = '';
    this.head.append(h('b', {}, '🎮 Sudut Game'),
      h('span', { class: 'game-sub' }, s.zone ? 'kamu di Sudut Game' : 'masuk ke Sudut Game untuk main'),
      h('button', { class: 'icon-btn', type: 'button', title: 'Tutup', onclick: () => { this.close(); this.focusScene(); } }, '✕'));
    const b = this.body;
    b.innerHTML = '';
    if (!s.zone) {
      b.append(h('div', { class: 'game-empty' }, 'Lobby game hanya terlihat dan bisa dimainkan dari dalam Sudut Game. Berjalan ke ruangan di kanan bawah denah.'));
      return;
    }
    const mine = s.sessions.find((x) => x.id === s.mine) || null;
    if (mine) {
      this.renderSession(b, mine, me);
      return;
    }
    // Lobby: buat sesi atau gabung.
    b.append(h('div', { class: 'game-lobby' },
      h('div', { class: 'game-create' },
        h('button', { class: 'btn small', type: 'button', onclick: () => this.onAction('create', 'party') }, '＋ Duel Refleks'),
        h('button', { class: 'btn small', type: 'button', onclick: () => this.onAction('create', 'board') }, '＋ Ular Tangga')),
      h('div', { class: 'note' }, 'Duel Refleks: ' + KIND_DESC.party,
        h('br'), 'Ular Tangga: ' + KIND_DESC.board)));
    if (!s.sessions.length) {
      b.append(h('div', { class: 'game-empty' }, 'Belum ada sesi. Buat satu, lalu teman di ruangan ini bisa bergabung dari daftar yang sama.'));
      return;
    }
    for (const sess of s.sessions) {
      const full = sess.players.length >= sess.max_players;
      const running = !['lobby', 'done'].includes(sess.phase);
      b.append(h('div', { class: 'game-row' },
        h('div', { class: 'game-row-info' },
          h('b', {}, KIND_TITLE[sess.kind] || sess.kind),
          h('span', {}, ` ${sess.players.length}/${sess.max_players} · ${phaseLabel(sess)}`),
          h('div', { class: 'game-players' }, sess.players.map((p) => p.name).join(', '))),
        h('button', {
          class: 'btn small', type: 'button', disabled: full || running ? '' : null,
          title: running ? 'Sedang berjalan' : full ? 'Penuh' : 'Gabung sesi',
          onclick: () => this.onAction('join', sess.id),
        }, running ? 'Sedang main' : full ? 'Penuh' : 'Gabung')));
    }
  }

  renderSession(b, sess, me) {
    const isHost = sess.host === me;
    const hostName = (sess.players.find((p) => p.id === sess.host) || {}).name || '?';
    const lobby = sess.phase === 'lobby';
    const done = sess.phase === 'done';
    const wrap = h('div', { class: 'game-sess' });
    wrap.append(h('div', { class: 'game-title' }, h('b', {}, KIND_TITLE[sess.kind] || sess.kind),
      h('span', { class: 'game-sub' }, ` host: ${hostName} · ${phaseLabel(sess)}`)));

    if (lobby || done) {
      if (done) wrap.append(this.resultCard(sess, me));
      wrap.append(h('div', { class: 'game-players-list' }, sess.players.map((p) =>
        h('div', { class: 'game-p' }, h('span', {}, p.name), h('b', {}, `${p.score} menang${sess.kind === 'board' ? ` · kotak ${p.pos}` : ''}`)))));
      const row = h('div', { class: 'game-actions' });
      if (isHost) {
        row.append(h('button', { class: 'btn small', type: 'button', disabled: sess.players.length < 2 ? '' : null, title: sess.players.length < 2 ? 'Butuh minimal 2 pemain' : '', onclick: () => this.onAction('start') }, done ? '↻ Main lagi' : '▶ Mulai'));
      } else {
        row.append(h('span', { class: 'note' }, 'Menunggu host memulai…'));
      }
      row.append(h('button', { class: 'btn small ghost', type: 'button', onclick: () => this.onAction('leave') }, 'Keluar sesi'));
      wrap.append(row);
      b.append(wrap);
      return;
    }

    if (sess.kind === 'party') wrap.append(this.partyBoard(sess, me));
    else wrap.append(this.boardView(sess, me));

    const row = h('div', { class: 'game-actions' },
      h('span', { class: 'note' }, 'Keluar dari Sudut Game = keluar dari sesi.'),
      h('button', { class: 'btn small ghost', type: 'button', onclick: () => this.onAction('leave') }, 'Keluar sesi'));
    wrap.append(row);
    b.append(wrap);
  }

  resultCard(sess, me) {
    if (sess.kind === 'party') {
      const top = [...sess.players].sort((a, b) => b.score - a.score)[0];
      const win = sess.winner != null ? sess.players.find((p) => p.id === sess.winner) : null;
      return h('div', { class: 'game-result' }, win ? `🏆 ${win.name} menang!` : 'Seri — tidak ada pemenang', top && !win ? '' : '');
    }
    const w = sess.winner != null ? sess.players.find((p) => p.id === sess.winner) : null;
    return h('div', { class: 'game-result' }, w ? `🏆 ${w.name} sampai kotak 100!` : 'Ronde selesai.');
  }

  partyBoard(sess, me) {
    const box = h('div', { class: 'game-party' });
    const lim = sess.secs_left != null ? ` · ${Math.max(0, Math.ceil(sess.secs_left))} dtk` : '';
    let signal;
    if (sess.phase === 'ready') signal = 'Siap-siap… jangan menekan sebelum aba-aba!';
    else if (sess.phase === 'go') signal = 'SEKARANG! TEKAN!';
    else signal = sess.round_winner != null
      ? `Ronde ${sess.round} dimenangkan ${(sess.players.find((p) => p.id === sess.round_winner) || {}).name || '?'}${sess.reaction_ms != null ? ` (${sess.reaction_ms} ms)` : ''}`
      : `Ronde ${sess.round}: tidak ada pemenang.`;
    box.append(
      h('div', { class: `game-signal ${sess.phase}` }, signal),
      h('div', { class: 'game-round' }, `Ronde ${sess.round} / ${sess.rounds}${lim}`),
      h('div', { class: 'game-players-list' }, sess.players.map((p) => {
        const out = sess.false_starts.includes(p.id);
        return h('div', { class: `game-p ${out ? 'out' : ''}` },
          h('span', {}, p.name, p.id === me ? ' (kamu)' : '', out ? ' · curi start' : ''),
          h('b', {}, `${p.score} menang`));
      })),
      h('button', {
        class: 'btn game-react', type: 'button', 'data-key': 'Enter',
        onclick: () => this.onAction('react'),
      }, 'TEKAN (Enter)'));
    return box;
  }

  boardView(sess, me) {
    const wrap = h('div', { class: 'game-board-wrap' });
    const jumps = new Map(sess.jumps || []);
    // Papan 10×10, kotak 1 di kiri bawah, zig-zag.
    const grid = h('div', { class: 'game-board' });
    const cellAt = (n) => {
      const row = Math.floor((n - 1) / 10);
      const col = row % 2 === 0 ? (n - 1) % 10 : 9 - ((n - 1) % 10);
      return [col, 9 - row];
    };
    const byPos = new Map();
    for (const p of sess.players) {
      if (!byPos.has(p.pos)) byPos.set(p.pos, []);
      byPos.get(p.pos).push(p);
    }
    const roll = sess.last_roll;
    for (let row = 0; row < 10; row++) {
      for (let col = 0; col < 10; col++) {
        const n = row * 10 + (row % 2 === 0 ? col : 9 - col) + 1;
        const jump = jumps.get(n);
        const cell = h('div', { class: `game-cell${jump ? (jump > n ? ' ladder' : ' snake') : ''}${roll && roll.to === n ? ' landed' : ''}` },
          h('span', { class: 'n' }, String(n)));
        if (jump) cell.append(h('span', { class: 'jump' }, jump > n ? `⬆️${jump}` : `🐍${jump}`));
        for (const p of byPos.get(n) || []) cell.append(h('span', { class: 'tok', title: p.name }, p.name.slice(0, 2)));
        grid.append(cell);
      }
    }
    wrap.append(grid);
    const turn = sess.players.find((p) => p.id === sess.turn);
    const myTurn = sess.turn === me;
    const rollTxt = roll
      ? `${(sess.players.find((p) => p.id === roll.id) || {}).name || '?'} melempar ${roll.dice}${roll.auto ? ' (otomatis)' : ''}: ${roll.from} → ${roll.landed}${roll.via === 'ladder' ? ' ⬆️' : roll.via === 'snake' ? ' 🐍' : roll.via === 'bounce' ? ' ↺' : ''}${roll.to !== roll.landed ? ` → ${roll.to}` : ''}`
      : 'Lempar dadu untuk memulai.';
    wrap.append(h('div', { class: 'game-roll' }, h('span', {}, rollTxt), turn ? h('b', {}, `Giliran: ${turn.name}${myTurn ? ' (kamu)' : ''}`) : null));
    wrap.append(h('div', { class: 'game-players-list' }, sess.players.map((p) =>
      h('div', { class: `game-p${sess.turn === p.id ? ' turn' : ''}` }, h('span', {}, p.name, p.id === me ? ' (kamu)' : ''), h('b', {}, `kotak ${p.pos}`)))));
    wrap.append(h('button', { class: 'btn', type: 'button', disabled: myTurn ? null : '', onclick: () => this.onAction('roll') }, myTurn ? '🎲 Lempar dadu (Enter)' : 'Menunggu giliran…'));
    return wrap;
  }
}

function phaseLabel(sess) {
  switch (sess.phase) {
    case 'lobby': return 'lobby';
    case 'ready': return 'menunggu aba-aba';
    case 'go': return 'SEKARANG!';
    case 'result': return 'hasil ronde';
    case 'playing': return 'sedang main';
    case 'done': return 'selesai';
    default: return sess.phase;
  }
}
