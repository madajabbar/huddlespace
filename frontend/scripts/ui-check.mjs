// Cek runtime modul UI Tahap 2 tanpa browser: DOM tiruan minimal (elemen,
// kelas, event klik + bubbling, selector sederhana) dan tiruan MediaRecorder /
// AudioContext / captureStream. Yang dibuktikan: HUD, toolbar + menu gerakan,
// strip media + panggung layar + badge REC, perekam (menggambar + mencampur
// audio → Blob), panel orang (ikon media), minimap (kunci + kendaraan), panel
// admin (buka paksa + log audit), dan pemotong foto (tolak tipe/ukuran, hasil
// JPEG) berjalan tanpa error dan memanggil callback yang benar.
//
// Pakai: node frontend/scripts/ui-check.mjs <url-server> <kode-undangan>
// (server dipakai untuk mengambil layout asli; membuat 1 akun uji "smk_ui…").

import { Element, mkEvent, FakeTrack, FakeStream, counters } from './fake-dom.mjs';

// ---------- uji ----------
const BASE = process.argv[2] || 'http://localhost:8788';
const INVITE = process.argv[3] || 'kode-lokal-uji';
const realFetch = globalThis.fetch;
const { registerVerified } = await import('../../scripts/register-otp.mjs');
const { cookie } = await registerVerified(realFetch, BASE, INVITE, 'smk_ui' + Math.random().toString(36).slice(2, 5), 'UI');
const world = await (await realFetch(`${BASE}/api/world`, { headers: { Cookie: cookie } })).json();
// fetch relatif ('/api/...') dari modul UI → server uji dengan sesi akun uji.
globalThis.fetch = (url, opts = {}) => realFetch(url.startsWith('/') ? BASE + url : url, { ...opts, headers: { ...(opts.headers || {}), Cookie: cookie } });

const { Hud } = await import('../src/ui/hud.js');
const { Toolbar, GESTURES, normalizeToolbarPrefs } = await import('../src/ui/toolbar.js');
const { MediaUi } = await import('../src/ui/mediaUi.js');
const { SpaceRecorder, canRecord, recordCanvasSize } = await import('../src/recorder.js');
const { Panel } = await import('../src/ui/panel.js');
const { Minimap } = await import('../src/ui/minimap.js');
const { openAdmin, AUDIT_ACTION_LABEL, attendanceUserLabel, attendanceEmailLabel } = await import('../src/ui/admin.js');
const { openPhotoCrop } = await import('../src/ui/photoCrop.js');

let fail = 0;
const ok = (c, label) => { console.log(`${c ? '  ✔' : '  ✘'} ${label}`); if (!c) fail++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const byText = (root, text) => {
  const all = [root, ...root.querySelectorAll('button')].filter((b) => b.tagName === 'BUTTON');
  return all.find((b) => b.textContent.includes(text)) || null;
};
const app = new Element('div');
const stage = new Element('main');
app.append(stage);
document.body.append(app);

console.log('HUD');
const actions = [];
const hud = new Hud(stage, { onAction: (a) => actions.push(a) });
const ctxs = [
  { kind: 'free', zoneName: 'Meja A1' }, { kind: 'mine', zoneName: 'Meja A2', closed: true },
  { kind: 'other', zoneName: 'Meja A3', ownerName: 'Moona', closed: false, isAdmin: true },
  { kind: 'closed-out', zoneName: 'Meja B1', ownerName: 'Moona' }, { kind: 'room', zoneName: 'Ruang Meeting Besar', locked: true, byName: 'Mada' },
  { kind: 'locked-out', zoneName: 'Bilik Fokus 1', byName: 'Moona', isAdmin: true }, { kind: 'seated' }, { kind: 'driving', vehicle: 'car' },
  { kind: 'vehicle', vehicle: 'bike' }, { kind: 'vehicle-busy', vehicle: 'car', byName: 'Moona' }, { kind: 'seat', label: 'beanbag' },
];
hud.setAction(ctxs);
for (const [text, act] of [['Claim', 'claim'], ['Buka untuk tamu', 'open'], ['Admin: lepas', 'admin-release'], ['Ketuk pintu', 'knock-room'], ['Buka kunci', 'lock'], ['buka paksa', 'admin-unlock'], ['Berdiri', 'interact'], ['Turun', 'interact'], ['Naik sepeda', 'interact'], ['Duduk di beanbag', 'interact']]) {
  const b = byText(hud.action, text);
  actions.length = 0;
  if (b) b.click();
  ok(b && actions[0] === act, `kartu aksi "${text}" → ${act}`);
}
const t = hud.toast('🚪 Moona mengetuk Ruang Meeting Besar', { type: 'knock', actions: [['Buka kunci', () => actions.push('unlock-toast')]] });
byText(t, 'Buka kunci').click();
ok(actions.includes('unlock-toast') && !t.parentNode, 'toast ketukan: tombol "Buka kunci" bekerja lalu toast hilang');
for (let i = 1; i <= 5; i++) hud.notify(`👋 Orang${i} melambai padamu`, { kind: 'wave', timeout: 40 });
ok(hud.notifies.children.length === 3 && hud.notifyQueue.length === 2, 'popup wave/colek: maks 3 tampil, sisanya antre');
await sleep(60);
ok(hud.notifies.children.length === 2 && hud.notifies.textContent.includes('Orang5'), 'popup antre tampil bergantian setelah yang awal hilang sendiri');

console.log('\nToolbar');
const calls = [];
const rec = (name) => (...a) => calls.push([name, ...a]);
const tb = new Toolbar(stage, {
  emotes: world.emotes, isAdmin: true, userId: 42, focusScene: () => {},
  on: Object.fromEntries(['mic', 'cam', 'share', 'record', 'lock', 'desk', 'gesture', 'wave', 'emote', 'dance', 'toa', 'status', 'mediashare', 'games', 'avatar', 'devices', 'admin', 'logout'].map((k) => [k, rec(k)])),
});
for (const [label, name] of [['Mic', 'mic'], ['Kamera', 'cam'], ['Share', 'share'], ['Record', 'record'], ['Kunci', 'lock'], ['Ke Meja', 'desk']]) {
  calls.length = 0;
  const b = tb.wrap.querySelectorAll('button').find((bb) => bb.querySelector('.lbl') && bb.querySelector('.lbl').textContent === label);
  if (b) b.click();
  ok(b && calls[0] && calls[0][0] === name, `tombol ${label} → on.${name}()`);
}
tb.toggleEmotes();
const kinds = [];
for (const g of tb.wrap.querySelectorAll('.gesture')) { calls.length = 0; g.click(); if (calls[0]) kinds.push(calls[0][0] === 'gesture' ? calls[0][1] : calls[0][0]); }
ok(['thumbs', 'clap', 'salute', 'celebrate', 'backflip', 'wave', 'dance'].every((k) => kinds.includes(k)), `menu Emote berisi gerakan: ${kinds.join(', ')}`);
ok(GESTURES.length >= 5, 'GESTURES diekspor untuk shortcut');
tb.setMedia({ mic: true, cam: false, screen: true, rec: true, recSecs: 75 });
const recBtn = tb.wrap.querySelectorAll('button').find((bb) => bb.classList.contains('rec'));
ok(recBtn && recBtn.querySelector('.lbl').textContent === '01:15', 'tombol Record menampilkan durasi 01:15 saat merekam');
tb.setLock({ available: true, locked: true });
ok(tb.lockBtn.querySelector('.lbl').textContent === 'Buka' && !tb.lockBtn.disabled, 'tombol Kunci → "Buka" saat ruangan terkunci');
tb.setLock({ available: false, locked: false });
ok(tb.lockBtn.disabled, 'tombol Kunci nonaktif di luar ruangan berpintu');
tb.setStatus('dnd');
tb.setDancing(true);

// Kustomisasi + ciutkan toolbar: preferensi per pengguna, tombol wajib
// tidak bisa disembunyikan, indikator media tetap terlihat saat ciut.
const norm = normalizeToolbarPrefs({ minimized: true, hidden: ['mic', 'cam', 'logout', 'game', 'bogus', 'admin', 'game'] }, false);
ok(norm.minimized && norm.hidden.join(',') === 'game', 'normalizeToolbarPrefs: Mic/Kamera/Keluar/Admin(non-admin)/id asing tidak bisa disembunyikan');
ok(normalizeToolbarPrefs({ hidden: ['admin'] }, true).hidden.join(',') === 'admin', 'normalizeToolbarPrefs: Admin boleh disembunyikan oleh admin');
ok(tb.settingsMenu.querySelectorAll('.toolbar-setting').length === 17, 'panel Atur toolbar: 17 baris untuk admin (termasuk Ke Meja)');
ok(tb.settingsMenu.querySelector('.toolbar-settings-list')
  && tb.settingsMenu.querySelectorAll('.toolbar-setting-note').length === 3,
  'panel Atur toolbar: daftar bisa digulir, Mic/Kamera/Keluar berketerangan Selalu tampil');
tb.settingsMenu.classList.remove('hidden');
tb.settingsMenu.querySelector('.toolbar-settings-close').click();
ok(tb.settingsMenu.classList.contains('hidden'), 'panel Atur toolbar: tombol × menutup panel');
const micSetting = tb.settingsMenu.querySelector('input[data-tool-setting="mic"]');
ok(micSetting.disabled && micSetting.checked && tb.settingsMenu.textContent.includes('Selalu tampil'), 'saklar Mic nonaktif + keterangan "Selalu tampil"');
ok(tb.setToolVisible('mic', false) === false && tb.setToolVisible('logout', false) === false
  && !tb.micBtn.classList.contains('tool-hidden') && !tb.logoutBtn.classList.contains('tool-hidden'),
  'Mic & Keluar menolak disembunyikan lewat API juga');
const gameSetting = tb.settingsMenu.querySelector('input[data-tool-setting="game"]');
gameSetting.checked = false;
gameSetting.dispatchEvent(mkEvent('change'));
ok(tb.gameBtn.classList.contains('tool-hidden'), 'saklar Game dimatikan → tombol Game langsung hilang tanpa reload');
ok(JSON.parse(localStorage.getItem('hs_toolbar_42')).hidden.includes('game'), 'pilihan tombol tersimpan per pengguna (hs_toolbar_42)');
ok(normalizeToolbarPrefs({ hidden: ['desk'] }, false).hidden.join(',') === 'desk'
  && tb.settingsMenu.querySelector('input[data-tool-setting="desk"]'),
  'Ke Meja ikut daftar Atur toolbar dan boleh disembunyikan');
tb.setToolVisible('desk', false);
ok(tb.deskBtn.classList.contains('tool-hidden')
  && JSON.parse(localStorage.getItem('hs_toolbar_42')).hidden.includes('desk'),
  'Ke Meja disembunyikan lewat Atur toolbar + tersimpan per pengguna');
tb.setToolVisible('desk', true);
ok(!tb.deskBtn.classList.contains('tool-hidden'), 'Ke Meja dimunculkan lagi');
tb.toggleEmotes();
ok(!tb.emoteMenu.classList.contains('hidden'), 'menu Emote terbuka sebelum tombolnya disembunyikan');
tb.setToolVisible('emote', false);
ok(tb.emoteMenu.classList.contains('hidden'), 'menyembunyikan Emote menutup menu popup-nya (tidak nyangkut)');
tb.toggleEmotes();
ok(tb.emoteMenu.classList.contains('hidden'), 'shortcut Emote tidak membuka menu saat tombolnya disembunyikan');
tb.setToolVisible('emote', true);
byText(tb.settingsMenu, 'Kembalikan bawaan').click();
ok(!tb.gameBtn.classList.contains('tool-hidden') && gameSetting.checked
  && JSON.parse(localStorage.getItem('hs_toolbar_42')).hidden.length === 0,
  '"Kembalikan bawaan" memunculkan lagi semua tombol + saklar ikut menyala');
tb.setMedia({ mic: true, cam: true, screen: true, rec: true, recSecs: 75 });
tb.minBtn.click();
ok(tb.bar.classList.contains('hidden') && !tb.handle.classList.contains('hidden'), 'tombol ⌄ menciutkan toolbar jadi pegangan');
ok(!tb.handleChips.mic.classList.contains('hidden') && !tb.handleChips.cam.classList.contains('hidden')
  && !tb.handleChips.share.classList.contains('hidden') && !tb.handleChips.rec.classList.contains('hidden')
  && tb.handleChips.rec.textContent.includes('REC 01:15'),
  'toolbar ciut: indikator mic/kamera/share/REC + waktu tetap terlihat');
ok(JSON.parse(localStorage.getItem('hs_toolbar_42')).minimized === true, 'keadaan ciut tersimpan per pengguna');
tb.handle.click();
ok(!tb.bar.classList.contains('hidden') && tb.handle.classList.contains('hidden')
  && JSON.parse(localStorage.getItem('hs_toolbar_42')).minimized === false,
  'klik pegangan memunculkan toolbar lagi + pilihan tersimpan');
// Preferensi bertahan untuk sesi berikutnya (toolbar baru, pengguna sama).
tb.setToolVisible('game', false);
tb.setMinimized(true);
const stage2 = new Element('main');
document.body.append(stage2);
const tb2 = new Toolbar(stage2, { emotes: world.emotes, isAdmin: true, userId: 42, focusScene: () => {}, on: {} });
ok(tb2.bar.classList.contains('hidden') && tb2.gameBtn.classList.contains('tool-hidden')
  && !tb2.micBtn.classList.contains('tool-hidden'),
  'sesi baru pengguna sama: toolbar tetap ciut + Game tetap tersembunyi, Mic tetap tampil');
tb2.setMinimized(false);
tb2.resetPrefs();
// Non-admin: tidak ada tombol/baris Admin.
const stage3 = new Element('main');
document.body.append(stage3);
const tb3 = new Toolbar(stage3, { emotes: world.emotes, isAdmin: false, userId: 43, focusScene: () => {}, on: {} });
ok(!tb3.adminBtn && tb3.settingsMenu.querySelectorAll('.toolbar-setting').length === 16
  && !tb3.settingsMenu.querySelector('input[data-tool-setting="admin"]'),
  'non-admin: tombol + baris Admin tidak ditampilkan');
tb.setMedia({ mic: false, cam: false, screen: false, rec: false });

console.log('\nMedia UI + perekam');
window.innerWidth = 1280; window.innerHeight = 800;
const mcalls = [];
const mui = new MediaUi(stage, { onStopShare: () => mcalls.push('stopShare'), onStopRecord: () => mcalls.push('stopRecord'), onResumeAudio: () => mcalls.push('resume'), focusScene: () => {} });
const camB = new FakeStream([new FakeTrack('audio'), new FakeTrack('video')]);
const scrB = new FakeStream([new FakeTrack('video'), new FakeTrack('audio')]);
const myCam = new FakeTrack('video');
const state = (over = {}) => ({
  me: { id: 1, name: 'Mada', mic: true, camTrack: myCam, screen: null, recordingSecs: 5, ...over.me },
  peers: over.peers || [
    { id: 2, name: 'Moona', mic: false, cam: true, screen: true, recording: true, main: camB, screenStream: scrB, conn: 'connected' },
    { id: 3, name: 'Budi', mic: true, cam: false, screen: false, recording: false, main: null, screenStream: null, conn: 'connecting' },
  ],
  audioBlocked: over.audioBlocked ?? true,
});
mui.render(state());
const tiles = mui.strip.querySelectorAll('.tile');
ok(tiles.length === 3 && tiles.filter((x) => x.classList.contains('cam')).length === 2, 'strip: 3 peserta, 2 dengan video kamera (kamu + Moona)');
ok(tiles.some((x) => x.textContent.includes('🔇 Moona')) && tiles.some((x) => x.classList.contains('pending')), 'ikon mute terlihat; peer yang masih menyambung ditandai');
ok(!mui.stageEl.classList.contains('hidden') && mui.stageTitle.textContent.includes('Moona') && mui.stageVideo.srcObject.getVideoTracks()[0] === scrB.getVideoTracks()[0], 'panggung besar menampilkan layar Moona');
ok(mui.fixedPos && mui.stageEl.classList.contains('fixed-locked') && mui.stageEl.style.position === 'fixed'
  && mui.shareSize === 'penuh' && mui.sizeBtns.penuh.classList.contains('active')
  && ['Penuh', 'Sedang', 'Kecil'].every((t) => byText(mui.stageEl, t))
  && !byText(mui.stageEl, 'Kunci') && !byText(mui.stageEl, 'Lepas'),
  'presentasi penonton bawaan Penuh terkunci di tempat tetap, tombol Penuh/Sedang/Kecil tampil');
ok(mui.fixedPos.x >= 8 && mui.fixedPos.y >= 8
  && mui.fixedPos.x + mui.fixedPos.w <= 1280 - 8 && mui.fixedPos.y + mui.fixedPos.h <= 800 - 8
  && Math.abs((mui.fixedPos.h - 42) / mui.fixedPos.w - 9 / 16) < 0.02,
  'presentasi Penuh muat jendela (tombol ukuran terjangkau) dan proporsi 16:9 tidak kepotong');
ok(mui.stageStop.classList.contains('hidden'), 'tombol "Berhenti berbagi" hanya untuk presenter');
const badges = mui.rec.querySelectorAll('.rec-badge');
ok(badges.length === 2 && badges[1].textContent.includes('REC · Moona'), 'badge REC pendek: kamu + Moona');
const stopBtn = byText(mui.rec, '⏹ Simpan');
mui.render(state({ me: { recordingSecs: 6 } }));
ok(byText(mui.rec, '⏹ Simpan') === stopBtn && mui.rec.textContent.includes('REC 00:06'), 'timer REC berjalan tanpa membangun ulang tombol');
stopBtn.click();
ok(mcalls.includes('stopRecord'), 'tombol "⏹ Simpan" memanggil onStopRecord');
ok(!mui.audioBtn.classList.contains('hidden'), 'tombol "aktifkan suara" muncul bila autoplay diblokir');
// Strip peserta bisa diciutkan; indikator bicara tetap tampil saat tertutup.
ok(!mui.mediaBar.classList.contains('hidden') && mui.stripToggle.textContent.includes('Sembunyikan peserta'), 'tombol ciutkan strip peserta tampil');
mui.stripToggle.click();
ok(mui.strip.classList.contains('collapsed') && mui.stripToggle.textContent.includes('Tampilkan peserta'), 'strip peserta diciutkan lewat tombol');
ok(localStorage.getItem('hs_media_strip_collapsed_1') === '1', 'keadaan strip tersimpan per pengguna di localStorage');
mui.setSpeaking(new Set([3]), 1);
ok(!mui.speakingChip.classList.contains('hidden') && mui.speakingChip.textContent.includes('Budi'), 'strip tertutup: indikator kecil menunjukkan siapa yang bicara');
mui.setSpeaking(new Set(), 1);
ok(mui.speakingChip.classList.contains('hidden'), 'tidak ada yang bicara: indikator kecil hilang');
mui.stripToggle.click();
ok(!mui.strip.classList.contains('collapsed') && localStorage.getItem('hs_media_strip_collapsed_1') === '0', 'strip peserta dibuka lagi dan pilihan tersimpan');
// Ukuran presentasi Penuh/Sedang/Kecil ala Meet: strip peserta di sisi
// (area lebar) atau bawah (area sempit), panel kanan tidak menutupi,
// pilihan tersimpan per pengguna, PiP + REC Simpan terjangkau di semua ukuran.
const sizeBtn = (t) => byText(mui.sizeSeg, t);
const rect = (w, h, left = 0, top = 0) => () => ({ left, top, width: w, height: h, right: left + w, bottom: top + h });
stage.getBoundingClientRect = rect(1280, 800);
mui.applyStage();
ok(stage.classList.contains('presenting') && stage.classList.contains('present-rail')
  && mui.fixedPos.w >= 1000 && mui.fixedPos.x + mui.fixedPos.w <= 1280 - 164,
  `Penuh area lebar: presentasi besar (${Math.round(mui.fixedPos.w)}px), strip peserta di sisi kanan`);
const penuhW = mui.fixedPos.w;
sizeBtn('Sedang').click();
ok(mui.shareSize === 'sedang' && mui.fixedPos && mui.stageEl.classList.contains('fixed-locked')
  && mui.fixedPos.w < penuhW && mui.fixedPos.x > 8
  && localStorage.getItem('hs_share_size_1') === 'sedang'
  && byText(mui.stageEl, 'PiP') && byText(mui.rec, '⏹ Simpan'),
  'Sedang: lebih kecil, di tengah, terkunci, tersimpan per pengguna, PiP + Simpan terjangkau');
// Panel kanan terbuka menimpa panggung (mobile): presentasi menyempit.
app.classList.add('app');
const fakePanel = new Element('aside');
fakePanel.className = 'panel';
fakePanel.getBoundingClientRect = rect(340, 800, 940, 0);
app.append(fakePanel);
sizeBtn('Penuh').click();
ok(mui.panelInset === 340 && mui.fixedPos.x + mui.fixedPos.w <= 940,
  `panel kanan terbuka: presentasi menyempit, tidak tertutup panel (tepi kanan ${Math.round(mui.fixedPos.x + mui.fixedPos.w)} <= 940)`);
app.classList.add('panel-min');
mui.applyStage();
ok(mui.panelInset === 0 && mui.fixedPos.w >= 1000, 'panel diciutkan: presentasi kembali melebar');
app.classList.remove('panel-min', 'app');
fakePanel.remove();
sizeBtn('Kecil').click();
ok(mui.shareSize === 'kecil' && mui.stageEl.classList.contains('mini') && !mui.fixedPos
  && !stage.classList.contains('present-rail') && !stage.classList.contains('present-bottom')
  && localStorage.getItem('hs_share_size_1') === 'kecil'
  && byText(mui.stageEl, 'PiP') && byText(mui.rec, '⏹ Simpan'),
  'Kecil: melayang bebas diseret, strip kembali normal, PiP + Simpan terjangkau');
// Viewport sempit: strip di bawah, tidak menutupi presentasi.
window.innerWidth = 390; window.innerHeight = 700;
stage.getBoundingClientRect = rect(390, 700);
sizeBtn('Penuh').click();
ok(stage.classList.contains('present-bottom') && mui.fixedPos.x >= 8
  && mui.fixedPos.x + mui.fixedPos.w <= 390 - 8
  && mui.fixedPos.y + mui.fixedPos.h <= 700 - 92 - 76
  && ['Penuh', 'Sedang', 'Kecil'].every((t) => byText(mui.stageEl, t)),
  'viewport sempit: presentasi menyesuaikan, strip peserta di bawah tidak menutupi, tombol ukuran terjangkau');
window.innerWidth = 1280; window.innerHeight = 800;
stage.getBoundingClientRect = rect(1280, 800);
mui.applyStage();
// Pilihan ukuran bertahan untuk pengguna yang sama, tidak bocor ke pengguna lain.
sizeBtn('Sedang').click();
const stageSize = new Element('main');
document.body.append(stageSize);
stageSize.getBoundingClientRect = rect(1280, 800);
const muiSize = new MediaUi(stageSize, { onStopShare: () => {}, onStopRecord: () => {}, onResumeAudio: () => {}, focusScene: () => {} });
muiSize.render(state());
ok(muiSize.shareSize === 'sedang' && muiSize.fixedPos, 'sesi baru pengguna sama: ukuran Sedang tersimpan dipakai lagi');
muiSize.render(state({ me: { id: 9 }, peers: [] }));
muiSize.render(state({ me: { id: 9 }, peers: [state().peers[0]] }));
ok(muiSize.shareSize === 'penuh', 'pengguna lain tanpa pilihan tersimpan: bawaan Penuh');
sizeBtn('Penuh').click();
mui.render(state({ me: { screen: new FakeStream([new FakeTrack('video')]) } }));
ok(mui.stageTabs.querySelectorAll('button').length === 2, 'dua presenter berdekatan (area terbuka) → tab pilihan layar');
sizeBtn('Kecil').click();
ok(mui.stageEl.classList.contains('mini') && !mui.fixedPos && !mui.stageEl.classList.contains('fixed-locked')
  && mui.stageEl.style.position === '' && mui.sizeBtns.kecil.classList.contains('active'),
  'Kecil tidak terkunci: bebas digeser/diubah ukuran');
sizeBtn('Penuh').click();
ok(!mui.stageEl.classList.contains('mini') && mui.fixedPos && mui.stageEl.classList.contains('fixed-locked'),
  'Penuh lagi = terkunci lagi di tempat tetap');
sizeBtn('Kecil').click();
ok(mui.stageEl.classList.contains('mini') && !mui.fixedPos, 'Kecil lagi selalu bisa: panel tidak pernah nyangkut terkunci');
sizeBtn('Sedang').click();
ok(!mui.stageEl.classList.contains('mini') && mui.fixedPos && mui.shareSize === 'sedang',
  'ganti ukuran berulang tetap konsisten');
const scene = mui.recordingScene('Ruang Meeting Besar');
ok(scene.screen && scene.cams.length === 3, 'recordingScene: layar + 3 kartu peserta');
mui.render(state({ peers: [], me: { camTrack: null, recordingSecs: null }, audioBlocked: false }));
ok(mui.stageEl.classList.contains('hidden') && mui.strip.classList.contains('hidden') && !mui.rec.children.length, 'tanpa peer & media: strip, panggung, REC tersembunyi');
ok(!stage.classList.contains('presenting') && !stage.classList.contains('present-rail')
  && !stage.classList.contains('present-bottom') && mui.panelInset === 0,
  'presentasi berakhir: tata letak presentasi bersih, kembali ke kantor 3D normal');
// Presenter sendiri: pratinjau Kecil bawaan (bisa tetap berjalan), pilihan
// ukuran tersimpan tidak ditimpa, Penuh tetap bisa dipilih manual.
sizeBtn('Penuh').click();
mui.render(state({ me: { screen: new FakeStream([new FakeTrack('video')]) }, peers: [{ id: 3, name: 'Budi', mic: true, cam: false, screen: false, recording: false, main: null, screenStream: null, conn: 'connected' }] }));
ok(mui.shareSize === 'kecil' && mui.stageEl.classList.contains('mini') && !mui.fixedPos
  && !mui.stageStop.classList.contains('hidden')
  && localStorage.getItem('hs_share_size_1') === 'penuh',
  'layar sendiri mulai sebagai pratinjau Kecil, pilihan tersimpan Penuh tidak ditimpa');
sizeBtn('Penuh').click();
ok(mui.shareSize === 'penuh' && mui.fixedPos && mui.stageEl.classList.contains('fixed-locked'),
  'presenter sendiri tetap bisa memilih Penuh manual');
mui.render(state({ peers: [], me: { camTrack: null, recordingSecs: null, screen: null }, audioBlocked: false }));
ok(mui.stageEl.classList.contains('hidden') && !stage.classList.contains('presenting'),
  'berhenti berbagi: panggung hilang, tidak ada sisa layout');

ok(canRecord(), 'canRecord() dengan MediaRecorder + captureStream + AudioContext');
ok(recordCanvasSize(1920, 1080).h === 1080 && recordCanvasSize(2560, 1440).h === 1080 && recordCanvasSize(1600, 900).h === 900 && recordCanvasSize(640, 360).h === 720 && recordCanvasSize(0, 0).h === 1080, 'kanvas record mengikuti sumber sampai 1080p, tidak turun 720p bila sumber lebih tinggi');
let liveAudio = [new FakeTrack('audio'), new FakeTrack('audio')];
const sr = new SpaceRecorder({ scene: () => mui.recordingScene('Ruang Meeting Besar'), audioTracks: () => liveAudio });
mui.render(state());
mui.stageVideo.videoWidth = 1920; mui.stageVideo.videoHeight = 1080;
sr.start();
ok(sr.canvas.width === 1920 && sr.canvas.height === 1080, `sumber 1080p → kanvas record 1920×1080 (${sr.canvas.width}×${sr.canvas.height})`);
await sleep(250);
liveAudio = [liveAudio[0], new FakeTrack('audio')]; // satu orang keluar, satu masuk
sr.syncAudio();
ok(counters.sources === 3 && counters.disconnected === 1, `perekam mencampur audio & menyesuaikan saat peserta berganti (sumber ${counters.sources}, lepas ${counters.disconnected})`);
ok(counters.drawImages > 0, `perekam menggambar video ke kanvas (${counters.drawImages} drawImage)`);
const blob = await sr.stop();
ok(blob.size > 0 && blob.type === 'video/webm', `stop() → Blob ${blob.type} ${blob.size} byte`);

console.log('\nPanel, minimap, admin');
const panel = new Panel(app, { onSend: () => {}, onToggle: () => {}, focusScene: () => {} });
panel.setPeople([{ id: 2, name: 'Moona', status: 'busy', avatar: {}, isAdmin: false, where: 'Lounge', connected: true, isMe: false, desk: 'Meja A1', media: '🎙️📷🔴' }]);
ok(app.textContent.includes('🎙️📷🔴'), 'daftar orang menampilkan ikon mic/kamera/REC');
const mm = new Minimap(stage, { onClick: () => {} });
mm.setWorld(world);
mm.draw({ players: new Map(), myId: 1, claims: [], peers: new Set(), locks: [{ room: 'meeting-besar', by: 2, by_name: 'Moona' }], vehicles: world.vehicles.map((v) => ({ ...v, driver: null })) });
ok(true, 'minimap menggambar badge kunci + kendaraan tanpa error');
const unlocked = [];
openAdmin({ world, claims: [], locks: [{ room: 'meeting-besar', by: 2, by_name: 'Moona' }], onRelease: () => {}, onUnlock: (r) => unlocked.push(r), toast: () => {} });
await sleep(300);
const adm = document.body.children[document.body.children.length - 1];
const force = byText(adm, 'Buka paksa');
if (force) force.click();
ok(unlocked[0] === 'meeting-besar', 'admin: "Buka paksa" mengirim admin_unlock untuk ruangan itu');
// Akun uji bukan admin: server menolak /api/admin/audit (403) dan panel menampilkannya
// tanpa crash. Isi log untuk admin diuji di tes integrasi Rust.
ok(adm.textContent.includes('Log audit terbaru') && /Gagal memuat log/.test(adm.textContent), 'admin: bagian log audit tampil; penolakan server (non-admin) ditampilkan tanpa crash');
// Report kehadiran: bagian + pilihan tanggal + tombol unduh tampil; akun uji
// bukan admin sehingga server menolak (403) dan panel menampilkannya.
ok(adm.textContent.includes('Report kehadiran harian') && adm.textContent.includes('Unduh CSV') && adm.textContent.includes('Unduh JSON'), 'admin: bagian report kehadiran + tombol unduh CSV/JSON tampil');
ok(adm.querySelectorAll('input').filter((i) => i.type === 'date').length === 4, 'admin: report + ekspor audit punya pilihan tanggal awal & akhir');
ok(adm.textContent.includes('Ekspor CSV') && adm.textContent.includes('Ekspor JSON'), 'admin: tombol ekspor log audit CSV/JSON tampil');
ok(AUDIT_ACTION_LABEL.mic_on.includes('Mic menyala') && AUDIT_ACTION_LABEL.mic_off.includes('Mic mati') && AUDIT_ACTION_LABEL.audit_export.includes('Ekspor log audit'), 'admin: label audit mic menyala/mati + ekspor Bahasa Indonesia');
ok(attendanceUserLabel({ display_name: 'Sari', username: 'sari' }) === 'Sari (@sari)'
  && attendanceEmailLabel({ email: 'sari@contoh.test' }) === 'sari@contoh.test'
  && attendanceEmailLabel({ email: null }) === 'belum ada email', 'admin: report menampilkan nama, username, dan email (atau belum ada email)');
ok(/Gagal memuat report kehadiran/.test(adm.textContent), 'admin: report kehadiran ditolak server untuk non-admin, ditampilkan tanpa crash');
adm.remove();

console.log('\nPemotong foto');
let err = null;
try { openPhotoCrop(new File([new Uint8Array(10)], 'x.gif', { type: 'image/gif' }), { onDone() {} }); } catch (e) { err = e.message; }
ok(err && /JPG atau PNG/.test(err), 'tipe selain JPG/PNG ditolak');
err = null;
try { openPhotoCrop({ type: 'image/png', size: 16 * 1024 * 1024 }, { onDone() {} }); } catch (e) { err = e.message; }
ok(err && /terlalu besar/.test(err), 'file > 15 MB ditolak sebelum diproses');
let out = null;
openPhotoCrop(new File([new Uint8Array(2000)], 'wajah.jpg', { type: 'image/jpeg' }), { onDone: (b) => { out = b; } });
await sleep(20);
const crop = document.body.children[document.body.children.length - 1];
const cv = crop.querySelector('canvas');
cv.dispatchEvent(mkEvent('pointerdown', { clientX: 10, clientY: 10, pointerId: 1 }));
cv.dispatchEvent(mkEvent('pointermove', { clientX: 40, clientY: 25 }));
cv.dispatchEvent(mkEvent('pointerup'));
cv.dispatchEvent(mkEvent('wheel', { deltaY: -100 }));
byText(crop, 'Pakai foto ini').click();
await sleep(20);
ok(out && out.type === 'image/jpeg' && !crop.parentNode, 'geser + zoom + "Pakai foto ini" → JPEG hasil kompres, modal tertutup');

console.log(fail ? `\nGAGAL: ${fail}` : '\nSEMUA PEMERIKSAAN UI LOLOS');
process.exit(fail ? 1 : 0);
