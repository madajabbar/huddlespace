// Titik masuk: cek sesi → layar masuk/daftar atau langsung ke kantor.
import './style.css';
import { api } from './api.js';
import { h } from './util.js';
import { Game } from './game.js';
import { PRODUCT_NAME, setSpaceName } from './brand.js';
import { showLanding } from './ui/landing.js';
import { startVersionWatch } from './version.js';

const root = document.getElementById('root');

// Tab lama memuat ulang sendiri setelah server di-deploy versi baru.
startVersionWatch();

async function boot() {
  try {
    const { user } = await api('GET', '/api/me');
    enter(user);
  } catch {
    let cfg = { registration_open: true, email_dev_mode: false };
    try { cfg = await api('GET', '/api/config'); } catch { /* abaikan */ }
    // Balik dari SSO Google: galat ditampilkan di form Masuk, akun Google
    // baru diarahkan ke form kode undangan. Parameter dibersihkan dari URL.
    const params = new URLSearchParams(globalThis.location?.search || '');
    const googleError = params.get('google_error');
    const googleDaftar = params.get('google_daftar');
    if (googleError || googleDaftar) {
      globalThis.history?.replaceState(null, '', globalThis.location.pathname);
      if (googleDaftar) showAuth(cfg, 'googleInvite');
      else showAuth(cfg, 'login', googleError);
      return;
    }
    // Belum login: landing page dulu, form masuk/daftar setelah tombol ditekan.
    showLanding(root, cfg, (mode) => showAuth(cfg, mode));
  }
}

/** Judul kartu masuk: "Huddle<span>Space</span>" untuk nama bawaan, nama ruang custom apa adanya (teks). */
function brandTitle(name) {
  const n = typeof name === 'string' && name.trim() ? name.trim() : PRODUCT_NAME;
  return n === PRODUCT_NAME ? h('h1', {}, 'Huddle', h('span', {}, 'Space')) : h('h1', { class: 'custom' }, n);
}

/** Masuk ke kantor. Akun lama tanpa email diminta melengkapi email (boleh nanti). */
function enter(user) {
  const game = new Game(root, user);
  if (user.need_email && !sessionStorage.getItem('gr-email-later')) {
    setTimeout(() => game.openEmail({ required: true }), 600);
  }
}

function showAuth(cfg, initialMode = 'login', initialError = '') {
  // Nama ruang (bawaan HuddleSpace, bisa diubah admin) untuk judul tab & kartu masuk.
  setSpaceName(cfg.space_name);
  const regOpen = cfg.registration_open;
  const devMode = !!cfg.email_dev_mode;
  root.innerHTML = '';
  let mode = 'login';
  // Konteks langkah OTP: { username, email } (verifikasi daftar) / { email } (reset).
  let ctx = {};
  let resendTimer = 0;
  const err = h('div', { class: 'form-error' });
  const note = h('div', { class: 'form-note' });
  const fields = h('div');
  const extra = h('div', { class: 'auth-links' });
  const submit = h('button', { class: 'btn block', type: 'submit' }, 'Masuk');
  // Tombol SSO Google: hanya tampil bila server mengonfigurasikannya.
  const googleBox = h('div', {},
    h('button', {
      type: 'button', class: 'btn ghost block',
      onclick: () => { location.href = '/api/auth/google/start'; },
    }, 'Masuk dengan Google'),
    h('p', { class: 'auth-step', style: { textAlign: 'center', margin: '12px 0 0' } }, 'atau pakai username + password + kode OTP'));
  const tabLogin = h('button', { type: 'button', class: 'active', onclick: () => setMode('login') }, 'Masuk');
  const tabReg = h('button', { type: 'button', onclick: () => setMode('register') }, 'Daftar');
  const tabs = h('div', { class: 'tabs' }, tabLogin, tabReg);
  const input = (name, label, type = 'text', extraAttrs = {}) => h('label', { class: 'field' }, h('span', {}, label), h('input', { name, type, required: true, ...extraAttrs }));
  const link = (text, fn) => h('button', { type: 'button', class: 'link-btn', onclick: fn }, text);
  const devNote = () => (devMode ? h('div', { class: 'dev-note' }, '🛠️ Mode dev: server belum diberi RESEND_API_KEY, jadi email tidak dikirim sungguhan. Kode OTP tercatat di log server.') : '');

  function resendButton(send) {
    const btn = h('button', { type: 'button', class: 'link-btn' }, 'Kirim ulang kode');
    let left = ctx.resendAfter || 60;
    const tick = () => {
      if (left > 0) { btn.disabled = true; btn.textContent = `Kirim ulang kode (${left} dtk)`; left -= 1; resendTimer = setTimeout(tick, 1000); }
      else { btn.disabled = false; btn.textContent = 'Kirim ulang kode'; }
    };
    btn.onclick = async () => {
      err.textContent = '';
      btn.disabled = true;
      try {
        await send();
        note.textContent = 'Kode baru sudah dikirim.';
        left = 60;
      } catch (ex) {
        err.textContent = ex.message;
        left = (ex.data && ex.data.retry_after) || 0;
      }
      tick();
    };
    clearTimeout(resendTimer);
    tick();
    return btn;
  }

  function setMode(m, nextCtx) {
    mode = m;
    if (nextCtx) ctx = nextCtx;
    clearTimeout(resendTimer);
    tabs.style.display = m === 'login' || m === 'register' ? '' : 'none';
    googleBox.style.display = cfg.google_sso && (m === 'login' || m === 'register') ? '' : 'none';
    tabLogin.classList.toggle('active', m === 'login');
    tabReg.classList.toggle('active', m === 'register');
    fields.innerHTML = '';
    extra.innerHTML = '';
    err.textContent = '';
    note.textContent = '';
    submit.disabled = false;
    if (m === 'login') {
      fields.append(input('username', 'Username', 'text', { autocomplete: 'username', autofocus: true }), input('password', 'Password', 'password', { autocomplete: 'current-password' }));
      submit.textContent = 'Masuk';
      extra.append(link('Lupa password?', () => setMode('forgot', {})));
    } else if (m === 'register') {
      if (!regOpen) err.textContent = 'Registrasi sedang ditutup: admin belum mengatur kode undangan di server.';
      fields.append(
        input('invite_code', 'Kode undangan', 'text', { autocomplete: 'off' }),
        input('username', 'Username (huruf, angka, . _ -)', 'text', { autocomplete: 'username', minlength: '3', maxlength: '24' }),
        input('display_name', 'Nama tampilan', 'text', { maxlength: '32' }),
        input('email', 'Email (untuk kode verifikasi & reset password)', 'email', { autocomplete: 'email' }),
        input('password', 'Password (min. 8 karakter)', 'password', { autocomplete: 'new-password', minlength: '8' }),
        devNote(),
      );
      const domains = Array.isArray(cfg.allowed_email_domains) ? cfg.allowed_email_domains : [];
      if (domains.length) {
        fields.append(h('p', { class: 'auth-step' },
          'Pendaftaran khusus email berdomain: ', h('b', {}, domains.join(', ')), '.'));
      }
      submit.textContent = 'Daftar';
    } else if (m === 'loginOtp' || m === 'linkOtp') {
      const linking = m === 'linkOtp';
      fields.append(
        h('p', { class: 'auth-step' }, `Kode OTP 6 digit sudah dikirim ke ${ctx.email || 'email akunmu'} untuk akun `, h('b', {}, ctx.username), '. Berlaku 10 menit, sekali pakai.'),
        input('code', 'Kode OTP', 'text', { inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: '6', class: 'otp-input', autofocus: true }),
        h('p', { class: 'auth-step auth-why' },
          linking
            ? 'Email ini akan ditautkan ke akunmu dan dipakai untuk kode masuk berikutnya. '
            : 'Masuk selalu wajib kode OTP: password saja tidak cukup. ',
          'Kode belum masuk? Cek folder spam, atau tunggu lalu tekan "Kirim ulang kode".'),
        devNote(),
      );
      submit.textContent = linking ? 'Tautkan email & masuk' : 'Verifikasi & masuk';
      extra.append(
        resendButton(async () => {
          const r = linking
            ? await api('POST', '/api/login/email', { username: ctx.username, password: ctx.password, email: ctx.rawEmail })
            : await api('POST', '/api/login', { username: ctx.username, password: ctx.password });
          ctx.email = r.email;
        }),
        link('← Kembali', () => setMode('login', {})));
    } else if (m === 'linkEmail') {
      fields.append(
        h('p', { class: 'auth-step' },
          'Akunmu belum punya email. Sekarang masuk wajib kode OTP, jadi tautkan email dulu: ',
          'kami kirim kode verifikasi ke email itu, dan email tersebut jadi alamat kode masukmu berikutnya.'),
        input('email', 'Email', 'email', { autocomplete: 'email', autofocus: true }),
        devNote(),
      );
      submit.textContent = 'Kirim kode verifikasi';
      extra.append(link('← Kembali', () => setMode('login', {})));
    } else if (m === 'verify') {
      fields.append(
        h('p', { class: 'auth-step' }, `Kode 6 digit sudah dikirim ke ${ctx.email || 'email pendaftaran'} untuk akun `, h('b', {}, ctx.username), '. Berlaku 10 menit.'),
        input('code', 'Kode OTP', 'text', { inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: '6', class: 'otp-input', autofocus: true }),
        h('p', { class: 'auth-step auth-why' },
          'Langkah ini wajib dan tidak bisa dilewati: email yang terverifikasi adalah satu-satunya cara memulihkan akun bila lupa password, dan memastikan email itu benar milikmu. ',
          'Kode belum masuk? Cek folder spam, atau tunggu lalu tekan "Kirim ulang kode".'),
        devNote(),
      );
      submit.textContent = 'Aktifkan akun & masuk';
      extra.append(
        resendButton(async () => { const r = await api('POST', '/api/register/resend', { username: ctx.username }); ctx.email = r.email; }),
        link('← Kembali', () => setMode('login', {})));
    } else if (m === 'googleInvite') {
      const who = h('p', { class: 'auth-step' }, 'Akun Google kamu sah, tetapi belum terdaftar di kantor ini.');
      fields.append(
        who,
        h('p', { class: 'auth-step' }, 'Masukkan kode undangan kantor untuk menyelesaikan pendaftaran. Akun dibuat setelah kode benar.'),
        input('invite_code', 'Kode undangan', 'text', { autocomplete: 'off', autofocus: true }),
      );
      api('GET', '/api/auth/google/pending').then((r) => {
        who.textContent = `Akun Google ${r.email} sah, tetapi belum terdaftar di kantor ini.`;
      }).catch((ex) => { err.textContent = ex.message; });
      submit.textContent = 'Selesaikan pendaftaran';
      extra.append(link('Kembali ke Masuk', () => setMode('login', {})));
    } else if (m === 'forgot') {
      fields.append(
        h('p', { class: 'auth-step' }, 'Masukkan email akunmu. Bila terdaftar, kami kirim kode untuk membuat password baru.'),
        input('email', 'Email', 'email', { autocomplete: 'email', autofocus: true }),
        devNote(),
      );
      submit.textContent = 'Kirim kode reset';
      extra.append(link('← Kembali ke Masuk', () => setMode('login', {})));
    } else if (m === 'reset') {
      fields.append(
        h('p', { class: 'auth-step' }, `Bila ${ctx.email} terdaftar, kode reset sudah dikirim ke sana (cek juga folder spam). Kode berlaku 10 menit, sekali pakai.`),
        input('code', 'Kode OTP', 'text', { inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: '6', class: 'otp-input', autofocus: true }),
        input('password', 'Password baru (min. 8 karakter)', 'password', { autocomplete: 'new-password', minlength: '8' }),
        devNote(),
      );
      submit.textContent = 'Simpan password baru';
      extra.append(
        resendButton(async () => { await api('POST', '/api/password/forgot', { email: ctx.email }); }),
        link('← Kembali ke Masuk', () => setMode('login', {})));
    }
  }

  const form = h('form', {}, fields, err, note, submit, extra);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    err.textContent = '';
    submit.disabled = true;
    const data = Object.fromEntries(new FormData(form));
    try {
      if (mode === 'login') {
        const r = await api('POST', '/api/login', data);
        if (r.need_email) {
          setMode('linkEmail', { username: r.username, password: data.password });
        } else {
          // Password benar belum cukup: lanjut langkah OTP.
          setMode('loginOtp', { username: r.username, email: r.email, password: data.password, resendAfter: r.resend_after });
        }
      } else if (mode === 'loginOtp') {
        const { user } = await api('POST', '/api/login/verify', { username: ctx.username, code: data.code });
        enter(user);
      } else if (mode === 'linkEmail') {
        const r = await api('POST', '/api/login/email', { username: ctx.username, password: ctx.password, email: data.email });
        setMode('linkOtp', { username: r.username, email: r.email, rawEmail: String(data.email).trim().toLowerCase(), password: ctx.password, resendAfter: r.resend_after });
      } else if (mode === 'linkOtp') {
        const { user } = await api('POST', '/api/login/email/verify', { username: ctx.username, code: data.code });
        enter(user);
      } else if (mode === 'register') {
        const r = await api('POST', '/api/register', data);
        setMode('verify', { username: r.username, email: r.email, resendAfter: r.resend_after });
      } else if (mode === 'verify') {
        const { user } = await api('POST', '/api/register/verify', { username: ctx.username, code: data.code });
        enter(user);
      } else if (mode === 'googleInvite') {
        const { user } = await api('POST', '/api/auth/google/register', { invite_code: data.invite_code });
        enter(user);
      } else if (mode === 'forgot') {
        await api('POST', '/api/password/forgot', data);
        setMode('reset', { email: String(data.email).trim().toLowerCase(), resendAfter: 60 });
      } else if (mode === 'reset') {
        const r = await api('POST', '/api/password/reset', { email: ctx.email, code: data.code, password: data.password });
        setMode('login', {});
        note.textContent = 'Password baru tersimpan. Silakan masuk.';
        const u = form.querySelector('input[name=username]');
        if (u && r.username) u.value = r.username;
      }
    } catch (ex) {
      // Login ke akun yang belum verifikasi: langsung ke langkah OTP.
      if (mode === 'login' && ex.data && ex.data.need_verify) {
        setMode('verify', { username: ex.data.username, email: ex.data.email, resendAfter: 0 });
        err.textContent = ex.message;
        return;
      }
      err.textContent = ex.message;
      submit.disabled = false;
    }
  });

  root.append(h('div', { class: 'auth' }, h('div', { class: 'auth-card' },
    h('div', { class: 'brand' }, h('div', { class: 'brand-mark' }, '🏙️'), brandTitle(cfg.space_name)),
    h('p', { class: 'auth-sub' }, 'Kantor virtual kita — meja, ruang meeting, pantry, dan sudut game.'),
    tabs,
    cfg.google_sso ? googleBox : '',
    form)));
  setMode(['register', 'googleInvite'].includes(initialMode) ? initialMode : 'login');
  if (initialError) err.textContent = initialError;
}

boot();
