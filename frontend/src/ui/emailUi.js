// Melengkapi / mengganti email akun (Tahap 4). Dua langkah: masukkan email →
// server mengirim OTP 6 digit → masukkan kode. Akun lama (tanpa email) diminta
// melakukan ini supaya bisa memakai "Lupa password".
import { api } from '../api.js';
import { h } from '../util.js';

export function openEmailDialog({ current, devMode, onDone, onClose, required = false }) {
  const err = h('div', { class: 'form-error' });
  const info = h('p', { class: 'sub' });
  const body = h('div');
  const foot = h('div', { class: 'modal-foot' });
  const form = h('form', { class: 'modal email-modal' },
    h('h2', {}, current ? '📧 Ganti email akun' : '📧 Lengkapi email akun'),
    info, body, err, foot);
  const wrap = h('div', { class: 'modal-wrap top' }, form);
  let step = 'email';
  let email = '';

  const close = (done) => {
    wrap.remove();
    window.removeEventListener('keydown', onKey);
    if (done) onDone && onDone(done);
    onClose && onClose();
  };
  const onKey = (e) => { if (e.code === 'Escape') close(null); };

  const devNote = () => (devMode ? h('div', { class: 'dev-note' }, '🛠️ Mode dev: email tidak dikirim sungguhan. Kode OTP ada di log server (jendela server / docker compose logs).') : null);

  function render() {
    body.innerHTML = '';
    foot.innerHTML = '';
    err.textContent = '';
    const later = h('button', { class: 'btn ghost', type: 'button', onclick: () => close(null) }, required ? 'Nanti saja' : 'Batal');
    if (step === 'email') {
      info.textContent = current
        ? `Email sekarang: ${current}. Kode verifikasi dikirim ke alamat baru.`
        : 'Akunmu belum punya email. Tambahkan supaya bisa reset password sendiri kalau lupa.';
      const input = h('input', { name: 'email', type: 'email', required: true, autocomplete: 'email', placeholder: 'nama@contoh.com' });
      body.append(h('label', { class: 'field' }, h('span', {}, 'Email'), input), devNote() || '');
      foot.append(later, h('button', { class: 'btn', type: 'submit' }, 'Kirim kode'));
      setTimeout(() => input.focus(), 0);
    } else {
      info.textContent = `Kode 6 digit sudah dikirim ke ${email}. Berlaku 10 menit.`;
      const input = h('input', { name: 'code', inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: '6', required: true, placeholder: '123456', class: 'otp-input' });
      body.append(h('label', { class: 'field' }, h('span', {}, 'Kode OTP'), input), devNote() || '');
      foot.append(
        h('button', { class: 'btn ghost', type: 'button', onclick: () => { step = 'email'; render(); } }, 'Ganti alamat'),
        later,
        h('button', { class: 'btn', type: 'submit' }, 'Verifikasi'));
      setTimeout(() => input.focus(), 0);
    }
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    err.textContent = '';
    const btn = form.querySelector('button[type=submit]');
    if (btn) btn.disabled = true;
    const data = Object.fromEntries(new FormData(form));
    try {
      if (step === 'email') {
        await api('POST', '/api/me/email', { email: data.email });
        email = String(data.email).trim().toLowerCase();
        step = 'code';
        render();
      } else {
        const r = await api('POST', '/api/me/email/verify', { code: data.code });
        close(r.user);
      }
    } catch (ex) {
      err.textContent = ex.message;
      if (btn) btn.disabled = false;
    }
  });

  document.body.append(wrap);
  window.addEventListener('keydown', onKey);
  render();
  return { close: () => close(null) };
}
