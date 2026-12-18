// Panel kanan: Chat (tercakup space) dan daftar Orang (terhubung / tidak).
// Bisa diciutkan menjadi strip kecil di tepi kanan (desktop & mobile).
import { h, STATUS_LABEL, KIND_LABEL, timeStr } from '../util.js';

const SCOPE_ICON = { desk: '💺', room: '🚪', open: '🌆' };

export class Panel {
  constructor(app, { onSend, onToggle, focusScene, onGames, onPerson }) {
    this.app = app;
    this.onSend = onSend;
    this.onToggle = onToggle;
    this.focusScene = focusScene;
    this.onGames = onGames;
    this.onPerson = onPerson;
    this.tab = 'chat';
    this.unread = 0;

    this.tabChat = h('button', { class: 'active', onclick: () => this.setTab('chat') }, 'Chat ', this.chatBadge = h('span', { class: 'badge hidden' }, '0'));
    this.tabPeople = h('button', { onclick: () => this.setTab('people') }, 'Orang ', this.peopleCount = h('span', {}, ''));
    this.tabGames = h('button', { onclick: () => this.setTab('games') }, 'Game');
    const minBtn = h('button', { class: 'icon-btn', title: 'Ciutkan panel', onclick: () => this.setMinimized(true) }, '⇥');

    this.scope = h('div', { class: 'scope' });
    this.messages = h('div', { class: 'messages' }, h('div', { class: 'empty' }, 'Chat hanya terkirim ke orang yang sedang terhubung denganmu di space yang sama.'));
    this.input = h('input', { placeholder: 'Tulis pesan… (Enter kirim, Esc kembali)', maxlength: '500', autocomplete: 'off' });
    const form = h('form', { class: 'chat-form' }, this.input, h('button', { class: 'btn small', type: 'submit' }, 'Kirim'));
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const text = this.input.value.trim();
      if (text) this.onSend(text);
      this.input.value = '';
      // Kembalikan fokus ke scene supaya tombol gerak langsung bekerja.
      this.input.blur();
      this.focusScene();
    });
    this.chatView = h('div', { style: { display: 'flex', flexDirection: 'column', flex: '1', minHeight: '0' } }, this.scope, this.messages, form);
    this.peopleView = h('div', { class: 'people hidden' });
    // Tab Game: pengalih ke panel game di stage (dibuka lewat tab, bukan overlay).
    this.gamesView = h('div', { class: 'people hidden' }, h('div', { class: 'note', style: { padding: '10px' } }, 'Game dimainkan di Sudut Game. Duel Refleks (2–8 orang) dan Ular Tangga (2–4 orang).'),
      h('button', { class: 'btn small', onclick: () => this.onGames && this.onGames() }, '🎮 Buka lobby game'),
      h('div', { class: 'note', style: { padding: '10px' } }, 'Bisa juga dari tombol Game di toolbar.'));

    this.stripChat = h('button', { title: 'Chat', onclick: () => { this.setMinimized(false); this.setTab('chat'); } }, '💬', this.stripBadge = h('span', { class: 'badge hidden' }, '0'));
    const strip = h('div', { class: 'strip' },
      h('button', { title: 'Buka panel', onclick: () => this.setMinimized(false) }, '⇤'),
      this.stripChat,
      h('button', { title: 'Orang', onclick: () => { this.setMinimized(false); this.setTab('people'); } }, '👥'),
      h('button', { title: 'Game', onclick: () => { this.setMinimized(false); this.setTab('games'); } }, '🎮'),
      h('div', { class: 'vert' }, 'Chat · Orang'));

    this.el = h('aside', { class: 'panel' },
      h('div', { class: 'panel-head' }, h('div', { class: 'panel-tabs' }, this.tabChat, this.tabPeople, this.tabGames), minBtn),
      h('div', { class: 'panel-body' }, this.chatView, this.peopleView, this.gamesView),
      strip);
    app.append(this.el);
    const mobile = window.matchMedia('(max-width: 760px)').matches;
    this.setMinimized(mobile || localStorage.getItem('gr_panel_min') === '1', false);
  }

  setTab(t) {
    this.tab = t;
    this.tabChat.classList.toggle('active', t === 'chat');
    this.tabPeople.classList.toggle('active', t === 'people');
    this.tabGames.classList.toggle('active', t === 'games');
    this.chatView.classList.toggle('hidden', t !== 'chat');
    this.peopleView.classList.toggle('hidden', t !== 'people');
    this.gamesView.classList.toggle('hidden', t !== 'games');
    if (t === 'chat') this.clearUnread();
    this.focusScene();
  }

  setMinimized(min, save = true) {
    this.minimized = min;
    this.app.classList.toggle('panel-min', min);
    if (save) localStorage.setItem('gr_panel_min', min ? '1' : '0');
    if (!min && this.tab === 'chat') this.clearUnread();
    this.onToggle && this.onToggle(min);
    this.focusScene();
  }

  clearUnread() {
    this.unread = 0;
    this.chatBadge.classList.add('hidden');
    this.stripBadge.classList.add('hidden');
  }

  focusChat() {
    if (this.minimized) this.setMinimized(false);
    this.setTab('chat');
    this.input.focus();
  }

  setScope(space, peerCount) {
    this.scope.innerHTML = '';
    const who = peerCount ? `${peerCount} orang terhubung` : 'belum ada yang terhubung — pesan hanya terlihat olehmu';
    this.scope.append(h('span', { class: 'scope-ico' }, SCOPE_ICON[space.kind] || '💬'),
      h('span', {}, 'Cakupan: ', h('b', {}, space.name), ` · ${KIND_LABEL[space.kind]} · ${who}`));
  }

  addMessage(m, myId) {
    const empty = this.messages.querySelector('.empty');
    if (empty) empty.remove();
    const stick = this.messages.scrollTop + this.messages.clientHeight >= this.messages.scrollHeight - 30;
    const item = h('div', { class: `msg-item ${m.from === myId ? 'me' : ''}` },
      h('span', { class: 'who' }, m.from === myId ? 'Kamu' : m.name),
      h('span', {}, m.text),
      h('div', { class: 'meta' }, `${timeStr(m.ts)} · ${SCOPE_ICON[m.scope.kind] || ''} ${m.scope.name}${m.from === myId ? ` · terkirim ke ${m.delivered_to} orang` : ''}`));
    this.messages.append(item);
    while (this.messages.children.length > 300) this.messages.firstChild.remove();
    if (stick || m.from === myId) this.messages.scrollTop = this.messages.scrollHeight;
    if (m.from !== myId && (this.minimized || this.tab !== 'chat')) {
      this.unread++;
      for (const b of [this.chatBadge, this.stripBadge]) { b.textContent = this.unread; b.classList.remove('hidden'); }
    }
  }

  addSystem(text) {
    const empty = this.messages.querySelector('.empty');
    if (empty) empty.remove();
    this.messages.append(h('div', { class: 'msg-sys' }, text));
    this.messages.scrollTop = this.messages.scrollHeight;
  }

  /** people: [{id, name, status, avatar, where, connected, isMe, desk}] */
  setPeople(people) {
    this.peopleCount.textContent = `(${people.length})`;
    const v = this.peopleView;
    v.innerHTML = '';
    const me = people.filter((p) => p.isMe);
    const on = people.filter((p) => !p.isMe && p.connected);
    const off = people.filter((p) => !p.isMe && !p.connected);
    const row = (p) => h('div', {
        class: `person${p.isMe ? '' : ' clickable'}`,
        title: p.isMe ? '' : `Lihat profil ${p.name}`,
        onclick: p.isMe ? null : () => this.onPerson && this.onPerson(p.id),
      },
      h('div', { class: 'avatar-dot', style: { background: `linear-gradient(180deg, ${p.avatar.hair_color} 0 32%, ${p.avatar.skin} 32% 62%, ${p.avatar.shirt} 62%)` } },
        h('span', { class: `dot ${p.status}` })),
      h('div', { class: 'info' },
        h('div', { class: 'nm' }, p.name, p.isAdmin ? ' ⭐' : '', p.media ? h('span', { class: 'media-ico', title: 'Mic · kamera · berbagi layar · rekam' }, ` ${p.media}`) : null),
        h('div', { class: 'sub' }, `${STATUS_LABEL[p.status] || ''} · ${p.where}${p.desk ? ` · 💺 ${p.desk}` : ''}`)),
      p.isMe ? h('span', { class: 'pill me' }, 'kamu') : p.connected ? h('span', { class: 'pill on' }, 'terhubung') : h('span', { class: 'pill offc' }, 'tidak terhubung'));
    if (me.length) v.append(...me.map(row));
    v.append(h('div', { class: 'section-title' }, `Terhubung denganmu (${on.length})`));
    if (on.length) v.append(...on.map(row)); else v.append(h('div', { class: 'note', style: { padding: '0 8px' } }, 'Belum ada. Masuk ke space yang sama (meja, ruangan) atau dekati seseorang di area terbuka.'));
    v.append(h('div', { class: 'section-title' }, `Online lainnya (${off.length})`));
    v.append(...off.map(row));
  }
}
