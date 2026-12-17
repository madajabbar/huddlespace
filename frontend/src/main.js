// Titik masuk: cek sesi → layar masuk/daftar atau langsung ke kantor.
import './style.css';
import { api } from './api.js';
import { h } from './util.js';
import { Game } from './game.js';

const root = document.getElementById('root');

async function boot() {
  try {
    const { user } = await api('GET', '/api/me');
    new Game(root, user);
  } catch {
    let regOpen = true;
    try { regOpen = (await api('GET', '/api/config')).registration_open; } catch { /* abaikan */ }
    showAuth(regOpen);
  }
}

function showAuth(regOpen) {
  root.innerHTML = '';
  let mode = 'login';
  const err = h('div', { class: 'form-error' });
  const fields = h('div');
  const submit = h('button', { class: 'btn block', type: 'submit' }, 'Masuk');
  const tabLogin = h('button', { type: 'button', class: 'active', onclick: () => setMode('login') }, 'Masuk');
  const tabReg = h('button', { type: 'button', onclick: () => setMode('register') }, 'Daftar');
  const input = (name, label, type = 'text', extra = {}) => h('label', { class: 'field' }, h('span', {}, label), h('input', { name, type, required: true, ...extra }));

  function setMode(m) {
    mode = m;
    tabLogin.classList.toggle('active', m === 'login');
    tabReg.classList.toggle('active', m === 'register');
    fields.innerHTML = '';
    err.textContent = '';
    if (m === 'login') {
      fields.append(input('username', 'Username', 'text', { autocomplete: 'username', autofocus: true }), input('password', 'Password', 'password', { autocomplete: 'current-password' }));
      submit.textContent = 'Masuk';
    } else {
      if (!regOpen) err.textContent = 'Registrasi sedang ditutup: admin belum mengatur kode undangan di server.';
      fields.append(
        input('invite_code', 'Kode undangan', 'text', { autocomplete: 'off' }),
        input('username', 'Username (huruf, angka, . _ -)', 'text', { autocomplete: 'username', minlength: '3', maxlength: '24' }),
        input('display_name', 'Nama tampilan', 'text', { maxlength: '32' }),
        input('password', 'Password (min. 8 karakter)', 'password', { autocomplete: 'new-password', minlength: '8' }),
      );
      submit.textContent = 'Daftar & masuk';
    }
  }

  const form = h('form', {}, fields, err, submit);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    err.textContent = '';
    submit.disabled = true;
    const data = Object.fromEntries(new FormData(form));
    try {
      const { user } = await api('POST', mode === 'login' ? '/api/login' : '/api/register', data);
      new Game(root, user);
    } catch (ex) {
      err.textContent = ex.message;
      submit.disabled = false;
    }
  });

  root.append(h('div', { class: 'auth' }, h('div', { class: 'auth-card' },
    h('div', { class: 'brand' }, h('div', { class: 'brand-mark' }, '🏙️'), h('h1', {}, 'Gather ', h('span', {}, 'Rust'))),
    h('p', { class: 'auth-sub' }, 'Kantor virtual kita — meja, ruang meeting, pantry, dan sudut game.'),
    h('div', { class: 'tabs' }, tabLogin, tabReg),
    form,
    h('div', { class: 'auth-foot' }, 'Pengguna pertama yang mendaftar menjadi admin.'))));
  setMode('login');
}

boot();
