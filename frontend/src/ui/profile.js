// Popup keterangan karakter: dibuka dengan klik avatar orang lain di map 3D
// atau nama di panel Orang. Menampilkan nama, status, space/ruang dia berada,
// admin atau bukan, dan tombol Wave/Colek.
import { h, STATUS_LABEL } from '../util.js';

export class ProfilePopup {
  constructor(stage, { onPoke, onWave, focusScene }) {
    this.onPoke = onPoke;
    this.onWave = onWave;
    this.focusScene = focusScene;
    this.el = h('div', { class: 'profile-pop glass hidden', role: 'dialog', 'aria-label': 'Profil karakter' });
    stage.append(this.el);
    this.person = null;
    document.addEventListener('pointerdown', (e) => {
      if (this.person && !this.el.contains(e.target)) this.close();
    });
  }

  /** person: { id, name, status, where, isAdmin, connected, desk, photoUrl } */
  open(person) {
    this.person = person;
    const p = person;
    const closeBtn = h('button', { class: 'icon-btn', title: 'Tutup', onclick: () => this.close() }, '✕');
    this.el.innerHTML = '';
    this.el.append(
      h('div', { class: 'profile-head' },
        p.photoUrl
          ? h('img', { class: 'profile-photo', src: p.photoUrl, alt: p.name })
          : h('div', { class: 'profile-photo empty' }, '🙂'),
        h('div', { class: 'profile-id' },
          h('div', { class: 'profile-name' }, p.name, p.isAdmin ? h('span', { class: 'pill admin' }, '⭐ Admin') : null),
          h('div', { class: 'profile-sub' },
            h('span', { class: `dot ${p.status}` }), ` ${STATUS_LABEL[p.status] || p.status}`)),
        closeBtn),
      h('div', { class: 'profile-rows' },
        h('div', {}, h('span', {}, 'Berada di'), h('b', {}, p.where || 'Area terbuka')),
        p.desk ? h('div', {}, h('span', {}, 'Meja'), h('b', {}, p.desk)) : null,
        h('div', {}, h('span', {}, 'Koneksi'), h('b', {}, p.connected ? 'Terhubung denganmu' : 'Tidak terhubung (space lain)')),
        h('div', {}, h('span', {}, 'Peran'), h('b', {}, p.isAdmin ? 'Admin' : 'Anggota'))),
      h('div', { class: 'profile-actions' },
        h('button', { class: 'btn small', title: 'Colek: kamu berjalan otomatis menyamperin dia (WASD/klik untuk membatalkan)', onclick: () => { this.onPoke(p.id); } }, '👉 Colek'),
        h('button', { class: 'btn small ghost', onclick: () => { this.onWave(); } }, '👋 Wave')),
    );
    this.el.classList.remove('hidden');
  }

  close() {
    this.person = null;
    this.el.classList.add('hidden');
    if (this.focusScene) this.focusScene();
  }
}
