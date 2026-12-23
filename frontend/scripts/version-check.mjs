// Uji logika auto-refresh versi baru (frontend/src/version.js) tanpa browser:
// stub document/window/fetch/sessionStorage/location, lalu simulasikan
// deploy versi baru saat tidak sibuk, saat sibuk (record/share), dan
// anti-loop reload untuk versi yang sama.
// Jalan: node frontend/scripts/version-check.mjs
import assert from 'node:assert';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let metaVersion = 'v1';
let serverVersion = 'v1';
let reloads = 0;
const store = new Map();

globalThis.document = {
  hidden: false,
  querySelector: () => (metaVersion ? { content: metaVersion } : null),
  addEventListener: () => {},
  createElement: () => ({ style: {}, textContent: '' }),
  body: { append: () => {} },
};
globalThis.window = { addEventListener: () => {} };
globalThis.sessionStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
};
globalThis.location = { reload: () => { reloads += 1; } };
globalThis.fetch = async () => ({
  ok: true,
  json: async () => ({ version: serverVersion }),
});

const v = await import('../src/version.js');
let busy = false;
let prompts = [];
v.setVersionBusyCheck(() => busy, (text, actions) => prompts.push({ text, actions }));

// 1. Versi sama: tidak reload, tidak prompt.
v.checkVersionNow();
await sleep(20);
assert.equal(reloads, 0, 'versi sama tidak boleh reload');

// 2. Versi baru saat sibuk (record/share): prompt sekali, reload ditunda.
serverVersion = 'v2';
busy = true;
v.checkVersionNow();
await sleep(20);
v.checkVersionNow();
await sleep(20);
assert.equal(reloads, 0, 'sibuk: reload harus ditunda');
assert.equal(prompts.length, 1, 'prompt sibuk hanya sekali per versi');
assert.match(prompts[0].text, /Versi baru tersedia/);
assert.equal(prompts[0].actions.length, 1, 'ada pilihan muat ulang sekarang');

// 3. Sibuk selesai: cek berikutnya reload sekali + penanda anti-loop tercatat.
busy = false;
v.checkVersionNow();
await sleep(900); // reload dijadwalkan 700 ms setelah pemberitahuan
assert.equal(reloads, 1, 'setelah sibuk selesai harus reload sekali');
assert.equal(store.get('gr-reloaded-version'), 'v2');

// 4. Anti-loop: modul segar, halaman masih versi lama, tetapi versi server
//    sudah pernah di-reload -> tidak reload lagi.
reloads = 0;
store.set('gr-reloaded-version', 'v9');
serverVersion = 'v9';
const v2mod = await import('../src/version.js?anti-loop=1');
v2mod.setVersionBusyCheck(() => false, () => {});
v2mod.checkVersionNow();
await sleep(900);
assert.equal(reloads, 0, 'versi yang sudah di-reload tidak boleh reload lagi');

console.log('version-check: semua lolos');
