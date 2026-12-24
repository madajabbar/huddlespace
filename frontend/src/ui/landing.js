// Landing page sebelum login: sambutan nama ruang, pratinjau kantor,
// fitur, cara masuk, FAQ. Tema city-pop krem hangat sama dengan aplikasi.
import { h } from '../util.js';
import { PRODUCT_NAME, setSpaceName } from '../brand.js';

const FEATURES = [
  ['🗣️', 'Ngobrol karena dekat', 'Suara, kamera, dan chat hanya sampai ke orang di space yang sama — dekatkan avatar untuk menyapa, menjauh untuk pamit.'],
  ['🪑', 'Meja sendiri', 'Claim mejamu, pasang papan nama, atur terbuka atau tertutup. Tamu mengetuk, kamu yang memutuskan.'],
  ['🔐', 'Ruang terkunci', 'Ruang meeting bisa dikunci dari dalam. Yang di luar mengetuk pintu, yang di dalam tetap fokus.'],
  ['🖥️', 'Share & record', 'Berbagi layar satu presenter per ruang, rekam sesi jadi video WebM yang tersimpan di laptop presenter.'],
  ['🎲', 'Seru-seruan', 'Sudut game, ring boxing, sepeda, mobil kecil, joget, dan toa pengumuman sekantor.'],
];

const STEPS = [
  ['1', 'Punya kode undangan', 'Admin ruang membagikan kode undangan. Tanpa kode itu, pendaftaran tertutup.'],
  ['2', 'Daftar + verifikasi email', 'Isi username, email, dan password, lalu masukkan kode OTP 6 digit yang dikirim ke emailmu.'],
  ['3', 'Masuk pakai OTP atau Google', 'Setiap masuk: username + password lalu kode OTP ke email, atau tombol Masuk dengan Google bila admin mengaktifkannya.'],
];

const FAQ = [
  ['Siapa saja yang bisa masuk?', 'Hanya yang punya kode undangan dan email yang terverifikasi. Bila admin memasang daftar domain email kantor, hanya email berdomain itu yang boleh daftar dan masuk.'],
  ['Kenapa harus OTP setiap masuk?', 'Supaya akun tetap aman walau password bocor. Kode 6 digit dikirim ke emailmu, berlaku 10 menit, dan hanya bisa dipakai sekali. Bila admin mengaktifkan Masuk dengan Google, verifikasi Google menggantikan password + OTP untuk sesi itu.'],
  ['Apakah obrolanku terdengar semua orang?', 'Tidak. Suara, video, share layar, dan chat hanya beredar di space tempatmu berada: mejamu, ruanganmu, atau orang-orang terdekat di area terbuka.'],
  ['Berapa orang yang bisa masuk sekaligus?', 'Ruang video nyaman untuk sekitar 8–12 kamera dalam satu ruangan; total penghuni kantor bisa puluhan orang yang tersebar di banyak space.'],
  ['Rekaman tersimpan di mana?', 'Di laptop presenter sebagai file WebM. Server tidak menyimpan video rekamanmu.'],
];

function officePreview(spaceName) {
  const zone = (cls, label) => h('div', { class: `lp-zone ${cls}` }, h('span', {}, label));
  const avatar = (cls, initial, name) =>
    h('div', { class: `lp-avatar ${cls}` }, h('i', {}, initial), h('small', {}, name));
  return h('div', { class: 'lp-office', 'aria-hidden': 'true' },
    h('div', { class: 'lp-floor' },
      zone('lp-meeting', 'Ruang Meeting'),
      zone('lp-pantry', 'Pantry'),
      zone('lp-game', 'Sudut Game'),
      h('div', { class: 'lp-carpet' }, h('span', {}, 'Area terbuka')),
      h('div', { class: 'lp-desk lp-d1' }, h('span', {}, 'Meja Ana')),
      h('div', { class: 'lp-desk lp-d2' }, h('span', {}, 'Meja Budi')),
      h('div', { class: 'lp-desk lp-d3' }, h('span', {}, 'Meja kosong')),
      h('div', { class: 'lp-desk lp-d4' }, h('span', {}, 'Meja Sari')),
      avatar('lp-a1', 'A', 'Ana'),
      avatar('lp-a2', 'B', 'Budi'),
      avatar('lp-a3', 'S', 'Sari'),
      h('div', { class: 'lp-rec' }, h('i', {}), 'REC'),
      h('div', { class: 'lp-toa' }, `📣 Selamat datang di ${spaceName}!`),
    ));
}

export function showLanding(root, cfg, onAuth) {
  const spaceName = (cfg.space_name || '').trim() || PRODUCT_NAME;
  setSpaceName(spaceName);
  const domains = Array.isArray(cfg.allowed_email_domains) ? cfg.allowed_email_domains : [];
  root.innerHTML = '';

  const hero = h('header', { class: 'lp-hero' },
    h('nav', { class: 'lp-nav' },
      h('div', { class: 'lp-logo' }, h('span', { class: 'lp-logo-mark' }, '🏢'), spaceName),
      h('div', { class: 'lp-nav-actions' },
        h('button', { class: 'lp-btn ghost', onclick: () => onAuth('login') }, 'Masuk'),
        h('button', { class: 'lp-btn primary', onclick: () => onAuth('register') }, 'Daftar'))),
    h('div', { class: 'lp-hero-grid' },
      h('div', { class: 'lp-hero-text' },
        h('p', { class: 'lp-eyebrow' }, 'Kantor virtual untuk tim kita'),
        h('h1', {}, 'Selamat datang di ', h('span', { class: 'lp-grad' }, spaceName)),
        h('p', { class: 'lp-lead' },
          'Jalan-jalan di kantor 3D, duduk di mejamu, rapat di ruang kaca, ngopi di pantry. ',
          'Ngobrol hanya dengan yang dekat — seperti kantor sungguhan, dari laptop masing-masing.'),
        domains.length
          ? h('p', { class: 'lp-domain-note' },
              'Khusus email kantor berdomain: ', h('b', {}, domains.join(', ')))
          : '',
        h('div', { class: 'lp-cta' },
          h('button', { class: 'lp-btn primary big', onclick: () => onAuth('login') }, 'Masuk ke kantor'),
          cfg.google_sso
            ? h('button', { class: 'lp-btn ghost big', onclick: () => { location.href = '/api/auth/google/start'; } }, 'Masuk dengan Google')
            : '',
          h('button', { class: 'lp-btn ghost big', onclick: () => onAuth('register') }, 'Daftar dengan kode undangan')),
        h('p', { class: 'lp-cta-note' }, cfg.google_sso
          ? 'Masuk diverifikasi kode OTP ke email, atau langsung dengan akun Google kantor.'
          : 'Masuk selalu diverifikasi kode OTP ke email. Aman, tanpa ribet.')),
      officePreview(spaceName)));

  const features = h('section', { class: 'lp-section' },
    h('h2', {}, 'Di dalam kantor ada apa saja?'),
    h('div', { class: 'lp-cards' },
      ...FEATURES.map(([icon, title, body]) =>
        h('article', { class: 'lp-card' }, h('div', { class: 'lp-card-icon' }, icon), h('h3', {}, title), h('p', {}, body)))));

  const steps = h('section', { class: 'lp-section lp-steps-wrap' },
    h('h2', {}, 'Cara masuk, tiga langkah'),
    h('div', { class: 'lp-steps' },
      ...STEPS.map(([n, title, body]) =>
        h('article', { class: 'lp-step' }, h('div', { class: 'lp-step-n' }, n), h('h3', {}, title), h('p', {}, body)))));

  const faq = h('section', { class: 'lp-section' },
    h('h2', {}, 'Sering ditanyakan'),
    h('div', { class: 'lp-faq' },
      ...FAQ.map(([q, a]) => h('details', {}, h('summary', {}, q), h('p', {}, a)))));

  const closing = h('section', { class: 'lp-closing' },
    h('h2', {}, 'Sampai ketemu di kantor!'),
    h('p', {}, `Mejamu di ${spaceName} sudah menunggu.`),
    h('button', { class: 'lp-btn primary big', onclick: () => onAuth('login') }, 'Masuk sekarang'));

  root.append(h('div', { class: 'landing' }, hero, features, steps, faq, closing,
    h('footer', { class: 'lp-footer' }, `${spaceName} · kantor virtual tim kita`)));
}
