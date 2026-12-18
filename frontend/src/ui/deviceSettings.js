// Panel setting perangkat: mikrofon, speaker, kamera.
// Pilihan tersimpan di localStorage dan berlaku tanpa reload; mengganti
// perangkat saat mic/kamera menyala mengganti track langsung.
import { h } from '../util.js';

export function openDeviceSettings(media, { toast, onSwitched, focusScene }) {
  const err = h('div', { class: 'form-error' });
  const body = h('div', { class: 'device-body' }, h('p', { class: 'sub' }, 'Memuat daftar perangkat…'));
  const close = () => { wrap.remove(); document.removeEventListener('keydown', onKey); focusScene && focusScene(); };
  const onKey = (e) => { if (e.code === 'Escape') close(); };
  document.addEventListener('keydown', onKey);
  const modal = h('div', { class: 'modal device-modal' },
    h('h2', {}, '⚙️ Setting perangkat'),
    h('p', { class: 'sub' }, 'Pilihan tersimpan di browser ini dan berlaku langsung, tanpa memuat ulang halaman.'),
    body, err,
    h('div', { class: 'modal-foot' },
      h('button', { class: 'btn ghost', onclick: () => load() }, '↻ Muat ulang daftar'),
      h('button', { class: 'btn', onclick: close }, 'Selesai')));
  const wrap = h('div', { class: 'modal-wrap', onclick: (e) => { if (e.target === wrap) close(); } }, modal);
  document.body.append(wrap);

  const select = (label, devices, current, fallbackLabel, onchange, disabledNote) => {
    const sel = h('select', { class: 'device-select' },
      h('option', { value: '' }, fallbackLabel),
      ...devices.map((d, i) => h('option', { value: d.deviceId }, d.label || `${label} ${i + 1}`)));
    sel.value = current && devices.some((d) => d.deviceId === current) ? current : '';
    if (disabledNote) sel.disabled = true;
    sel.addEventListener('change', async () => {
      err.textContent = '';
      sel.disabled = true;
      try {
        await onchange(sel.value);
        if (onSwitched) onSwitched();
      } catch (e) {
        err.textContent = e.message || 'Gagal mengganti perangkat.';
      } finally {
        sel.disabled = !!disabledNote;
      }
    });
    return h('label', { class: 'field' }, h('span', {}, label), sel,
      disabledNote ? h('div', { class: 'note' }, disabledNote) : null,
      !devices.length && !disabledNote
        ? h('div', { class: 'note' }, 'Tidak ada perangkat terdeteksi. Nama perangkat tampil setelah izin mic/kamera diberikan.')
        : null);
  };

  async function load() {
    body.innerHTML = '';
    let list;
    try {
      list = await media.listDevices();
    } catch (e) {
      err.textContent = `Gagal membaca daftar perangkat: ${e.message || e}`;
      return;
    }
    const speakerNote = media.speakerSupported
      ? null
      : 'Browser ini tidak mendukung memilih speaker (setSinkId tidak tersedia). Suara keluar lewat speaker bawaan sistem; coba Chrome/Edge di komputer untuk memilih speaker di sini.';
    body.append(
      select('🎙️ Mikrofon (input)', list.audioinput, media.devices.micId, 'Mikrofon bawaan sistem',
        async (id) => { await media.switchMic(id); toast(media.mic ? 'Mikrofon diganti dan langsung dipakai.' : 'Pilihan mikrofon tersimpan.'); }),
      select('🔊 Speaker (output)', list.audiooutput, media.devices.speakerId, 'Speaker bawaan sistem',
        async (id) => { await media.setSpeaker(id); toast('Speaker diganti dan langsung dipakai.'); },
        speakerNote),
      select('📷 Kamera', list.videoinput, media.devices.camId, 'Kamera bawaan sistem',
        async (id) => { await media.switchCam(id); toast(media.cam ? 'Kamera diganti dan langsung dipakai.' : 'Pilihan kamera tersimpan.'); }),
      h('p', { class: 'note' }, media.mic || media.cam
        ? 'Mic/kamera sedang menyala: mengganti pilihan di atas langsung mengganti track yang terkirim ke orang lain.'
        : 'Mic/kamera sedang mati: pilihan dipakai saat kamu menyalakannya.'),
    );
  }
  load();
}
