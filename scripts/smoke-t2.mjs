// Uji asap Tahap 2 dari terminal (tanpa browser): tiga bot di server sungguhan.
// Memeriksa: sinyal WebRTC hanya antar peer yang terhubung, satu presenter per
// space + REC, berhenti otomatis saat pindah space, kunci ruangan + ketuk,
// kendaraan (naik, kecepatan, penghalang, parkir), duduk, gerakan, foto wajah.
//
// Pakai:  node scripts/smoke-t2.mjs [http://localhost:8788] [kode-undangan]
// Butuh Node 22+. Membuat 3 akun uji "smk_xxxx{a,b,c}" — jalankan terhadap
// server dengan GR_DATA_DIR terpisah, bukan database kantor.
import { NavGrid, moveWithCollision, inRect } from '../frontend/src/collision.js';

const args = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const BASE = args[0] || 'http://localhost:8788';
const INVITE = args[1] || process.env.GR_INVITE_CODE || 'kode-lokal-uji';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const ok = (cond, label, extra = '') => {
  console.log(`${cond ? '  ✔' : '  ✘'} ${label}${cond || !extra ? '' : `  [${extra}]`}`);
  if (!cond) failures++;
};
const rectDist = (r, x, z) => Math.hypot(Math.max(r.x - x, 0, x - (r.x + r.w)), Math.max(r.z - z, 0, z - (r.z + r.d)));

async function register(username) {
  const res = await fetch(`${BASE}/api/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, display_name: username.toUpperCase(), password: 'password-uji-123', invite_code: INVITE }),
  });
  const body = await res.json();
  if (!res.ok) throw new Error(`register ${username}: ${res.status} ${body.error}`);
  return { user: body.user, cookie: res.headers.get('set-cookie').split(';')[0] };
}

class Bot {
  constructor(name, cookie) {
    this.name = name;
    this.cookie = cookie;
    this.inbox = [];
    this.corrections = 0;
    this.claims = [];
    this.locks = [];
    this.vehicles = [];
    this.vehicle = null;
    this.seat = null;
  }
  connect() {
    return new Promise((resolve, reject) => {
      this.ws = new WebSocket(BASE.replace(/^http/, 'ws') + '/ws', { headers: { Cookie: this.cookie } });
      this.ws.onmessage = (ev) => {
        const m = JSON.parse(ev.data);
        this.inbox.push(m);
        switch (m.t) {
          case 'welcome': {
            this.id = m.you;
            this.world = m.world;
            this.claims = m.claims;
            this.locks = m.locks;
            this.vehicles = m.vehicles;
            const me = m.players.find((p) => p.id === m.you);
            this.x = me.x; this.z = me.z;
            resolve();
            break;
          }
          case 'space': this.space = m.space; this.peers = m.peers; break;
          case 'claims': this.claims = m.claims; break;
          case 'locks': this.locks = m.locks; break;
          case 'vehicles': this.vehicles = m.vehicles; break;
          case 'correct': this.corrections++; this.x = m.x; this.z = m.z; break;
          case 'ride': if (m.id === this.id) { this.vehicle = m.vehicle; this.x = m.x; this.z = m.z; } break;
          case 'seat': if (m.id === this.id) { this.seat = m.seat; this.x = m.x; this.z = m.z; } break;
          default: break;
        }
      };
      this.ws.onerror = (e) => reject(new Error(`ws ${this.name}: ${e.message || 'error'}`));
    });
  }
  send(o) { this.ws.send(JSON.stringify(o)); }
  take(t, pred = () => true) { const i = this.inbox.findIndex((m) => m.t === t && pred(m)); return i >= 0 ? this.inbox.splice(i, 1)[0] : null; }
  clear() { this.inbox = []; }
  zone(id) { return this.world.zones.find((z) => z.id === id); }
  /** Penghalang sama seperti klien (game.js solids()). */
  solids() {
    const w = this.world;
    const out = [...w.walls, ...w.furniture.filter((f) => f.collide)].map((r) => ({ x: r.x, z: r.z, w: r.w, d: r.d }));
    for (const c of this.claims) {
      if (!c.closed || c.owner === this.id) continue;
      const z = this.zone(c.desk);
      if (z && !inRect(z.rect, this.x, this.z)) out.push(z.rect);
    }
    for (const l of this.locks) {
      const z = this.zone(l.room);
      if (z && inRect(z.rect, this.x, this.z)) continue;
      for (const d of w.doors) if (d.room === l.room && rectDist(d.rect, this.x, this.z) > 0) out.push(d.rect);
    }
    if (this.vehicle) {
      const own = (this.claims.find((c) => c.owner === this.id) || {}).desk;
      for (const d of w.doors) if (rectDist(d.rect, this.x, this.z) > 0) out.push(d.rect);
      for (const z of w.zones) if (z.kind === 'desk' && z.id !== own && rectDist(z.rect, this.x, this.z) > 0) out.push(z.rect);
    }
    return out;
  }
  params() {
    const mv = this.world.movement;
    if (!this.vehicle) return { r: mv.radius, speed: 5.0 };
    const car = (this.vehicles.find((v) => v.id === this.vehicle) || {}).kind === 'car';
    return { r: car ? mv.carRadius : mv.bikeRadius, speed: (car ? mv.carSpeed : mv.bikeSpeed) * 0.95 };
  }
  /** Jalan/berkendara ke (tx,tz) seperti klien: A* + sliding, 12 pesan/detik. */
  async walkTo(tx, tz) {
    const { r, speed } = this.params();
    const path = new NavGrid(this.world.bounds, this.solids(), r).find(this.x, this.z, tx, tz) || [[tx, tz]];
    const dt = 1 / 12;
    const before = this.corrections;
    let stuck = 0;
    outer: for (const [px, pz] of path) {
      for (let guard = 0; guard < 3000; guard++) {
        const dx = px - this.x, dz = pz - this.z;
        const d = Math.hypot(dx, dz);
        if (d < 0.05) break;
        const step = Math.min(d, speed * dt);
        const [nx, nz] = moveWithCollision(this.x, this.z, (dx / d) * step, (dz / d) * step, r, this.solids(), this.world.bounds);
        const moved = Math.hypot(nx - this.x, nz - this.z);
        this.x = nx; this.z = nz;
        this.send({ t: 'move', x: nx, z: nz, ry: Math.atan2(-dx, -dz), moving: true, running: true });
        await sleep(dt * 1000);
        if (moved < step * 0.2) { if (++stuck > 4) break outer; } else stuck = 0;
      }
    }
    this.send({ t: 'move', x: this.x, z: this.z, ry: 0, moving: false, running: false });
    await sleep(200);
    return { reached: Math.hypot(this.x - tx, this.z - tz) < 0.3, corrections: this.corrections - before };
  }
}

function tinyJpeg() {
  const head = [0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00];
  return new Uint8Array([...head, ...new Array(400).fill(0x55), 0xff, 0xd9]);
}

async function main() {
  console.log(`Uji asap Tahap 2 ke ${BASE}`);
  const tag = Math.random().toString(36).slice(2, 6);
  const [ra, rb, rc] = [await register(`smk_${tag}a`), await register(`smk_${tag}b`), await register(`smk_${tag}c`)];
  console.log(`  akun uji: ${[ra, rb, rc].map((r) => `${r.user.username} (id ${r.user.id})`).join(', ')}`);
  const A = new Bot('A', ra.cookie), B = new Bot('B', rb.cookie), C = new Bot('C', rc.cookie);
  await A.connect(); await B.connect(); await C.connect();
  ok(Array.isArray(A.vehicles) && A.vehicles.length >= 4 && Array.isArray(A.locks), 'welcome memuat kendaraan & kunci ruangan');
  ok((A.world.seats || []).length > 20, `layout memuat ${A.world.seats.length} tempat duduk`);

  const room = A.zone('meeting-besar');
  console.log('\n1) Sinyal WebRTC tercakup space');
  let res = await A.walkTo(2, 8.5);
  ok(res.reached && res.corrections === 0, 'A masuk Ruang Meeting Besar');
  res = await B.walkTo(4, 8.5);
  ok(res.reached && res.corrections === 0, 'B masuk Ruang Meeting Besar');
  res = await C.walkTo(7, 11.8);
  ok(res.reached && !inRect(room.rect, C.x, C.z), 'C menunggu di luar pintu');
  ok(A.peers.includes(B.id) && !A.peers.includes(C.id), 'A terhubung ke B, tidak ke C');
  A.clear(); B.clear(); C.clear();
  A.send({ t: 'rtc', to: B.id, data: { description: { type: 'offer', sdp: 'v=0 uji' } } });
  A.send({ t: 'rtc', to: C.id, data: { description: { type: 'offer', sdp: 'v=0 bocor?' } } });
  await sleep(300);
  const sig = B.take('rtc');
  ok(sig && sig.from === A.id && sig.data.description.sdp === 'v=0 uji', 'offer A diteruskan ke B (pengirim dicap server)');
  ok(!C.take('rtc'), 'offer A ke C (space lain) dibuang server');

  console.log('\n2) Status mic/kamera, satu presenter per space, REC');
  A.send({ t: 'media', mic: true, cam: true });
  await sleep(250);
  ok(C.take('media', (m) => m.id === A.id && m.mic && m.cam), 'status mic/kamera A terlihat orang lain');
  A.send({ t: 'share', on: true, stream: '{layar-a}' });
  await sleep(250);
  ok(B.take('media', (m) => m.id === A.id && m.screen && m.screen_stream === '{layar-a}'), 'B tahu A berbagi layar (+ id stream)');
  B.clear();
  B.send({ t: 'share', on: true, stream: 'layar-b' });
  await sleep(250);
  ok(B.take('error'), 'presenter kedua di ruangan yang sama ditolak');
  A.send({ t: 'record', on: true });
  await sleep(250);
  ok(B.take('media', (m) => m.id === A.id && m.recording), 'REC A terlihat oleh B (space yang sama)');
  A.clear(); B.clear();
  res = await A.walkTo(7, 12.2);
  await sleep(200);
  const stop = B.take('media', (m) => m.id === A.id && !m.screen && !m.recording);
  ok(stop && A.take('notice'), 'A keluar ruangan → berbagi layar & rekaman berhenti otomatis');
  A.send({ t: 'media', mic: false, cam: false });

  console.log('\n3) Kunci ruangan + ketuk pintu');
  // A kembali masuk, B mengunci.
  res = await A.walkTo(2, 8.5);
  B.send({ t: 'lock', on: true });
  await sleep(300);
  ok(C.locks.some((l) => l.room === 'meeting-besar' && l.by === B.id), 'C melihat badge kunci (state dari server)');
  res = await C.walkTo(7, 8.5);
  ok(!res.reached && !inRect(room.rect, C.x, C.z), 'klien C tertahan di pintu terkunci');
  const cb = C.corrections;
  C.send({ t: 'move', x: 7, z: 10.0, ry: 0, moving: true, running: false });
  await sleep(300);
  ok(C.corrections > cb, 'server menolak C menembus pintu terkunci');
  A.clear(); B.clear();
  C.send({ t: 'knock', zone: 'meeting-besar' });
  await sleep(300);
  ok(A.take('knock', (m) => m.from === C.id) && B.take('knock', (m) => m.from === C.id), 'ketukan C sampai ke semua penghuni (A dan B)');
  A.send({ t: 'lock', on: false });
  await sleep(300);
  ok(!C.locks.length, 'penghuni lain (A) membuka kunci');
  res = await C.walkTo(7, 8.5);
  ok(res.reached && res.corrections === 0, 'C bisa masuk setelah kunci dibuka');

  console.log('\n4) Kendaraan');
  const bike = A.vehicles.find((v) => v.kind === 'bike' && v.driver == null);
  // Titik dekat sepeda di space yang sama (sepeda bisa saja terparkir di tepi zona meja).
  const zoneAt = (x, z) => (A.world.zones.find((zz) => inRect(zz.rect, x, z)) || {}).id || null;
  const near = [[0, -1.3], [0, 1.3], [-1.3, 0], [1.3, 0]].map(([ox, oz]) => [bike.x + ox, bike.z + oz])
    .find(([x, z]) => zoneAt(x, z) === zoneAt(bike.x, bike.z) && !A.solids().some((r) => rectDist(r, x, z) < 0.35));
  res = await A.walkTo(near[0], near[1]);
  ok(res.reached && res.corrections === 0, `A berjalan ke ${bike.id}`);
  B.clear();
  A.send({ t: 'mount', vehicle: bike.id });
  await sleep(300);
  ok(A.vehicle === bike.id && B.take('ride', (m) => m.id === A.id && m.vehicle === bike.id), 'A naik sepeda; B melihatnya');
  res = await A.walkTo(36, 38);
  ok(res.reached && res.corrections === 0, 'A bersepeda ~8 m/s lewat area terbuka tanpa koreksi server');
  const desk = A.world.zones.filter((z) => z.kind === 'desk').sort((a, b) => b.rect.z - a.rect.z)[0];
  const dx = desk.rect.x + desk.rect.w / 2;
  res = await A.walkTo(dx, desk.rect.z + desk.rect.d + 1.2);
  res = await A.walkTo(dx, desk.rect.z + desk.rect.d - 1);
  ok(!res.reached && !inRect(desk.rect, A.x, A.z), `klien: sepeda tertahan di batas ${desk.name}`);
  const ac = A.corrections;
  A.send({ t: 'move', x: dx, z: desk.rect.z + desk.rect.d - 0.3, ry: 0, moving: true, running: true });
  await sleep(300);
  ok(A.corrections > ac, 'server menolak sepeda masuk personal space meja');
  const px = A.x, pz = A.z;
  B.clear();
  A.send({ t: 'dismount' });
  await sleep(300);
  const parked = A.vehicles.find((v) => v.id === bike.id);
  ok(A.vehicle === null && parked && parked.driver == null && Math.hypot(parked.x - px, parked.z - pz) < 0.01, 'turun: sepeda terparkir di posisi terakhir');
  ok(Math.hypot(A.x - px, A.z - pz) > 0.5, 'A berdiri di samping sepeda');

  console.log('\n5) Duduk');
  const seats = A.world.seats.filter((s) => s.zone === 'lounge');
  const seat = seats[0];
  const front = [seat.x - Math.sin(seat.ry) * 0.95, seat.z - Math.cos(seat.ry) * 0.95];
  res = await B.walkTo(front[0], front[1]);
  ok(res.reached, 'B berdiri di depan sofa Lounge');
  A.clear();
  B.send({ t: 'sit', seat: seat.id });
  await sleep(300);
  ok(B.seat === seat.id && A.take('seat', (m) => m.id === B.id && m.seat === seat.id), 'B duduk; A melihat pose duduk');
  const bc = B.corrections;
  B.send({ t: 'move', x: B.x, z: B.z - 0.3, ry: 0, moving: true, running: false });
  await sleep(250);
  ok(B.corrections > bc, 'gerak saat duduk ditolak (harus berdiri dulu)');
  B.send({ t: 'stand' });
  await sleep(300);
  ok(B.seat === null, 'B berdiri lagi');
  res = await B.walkTo(14, 41.5);
  ok(res.reached && res.corrections === 0, 'B bisa berjalan setelah berdiri');

  console.log('\n6) Gerakan');
  B.clear();
  A.send({ t: 'gesture', kind: 'backflip' });
  A.send({ t: 'gesture', kind: 'backflip' });
  await sleep(300);
  const flips = B.inbox.filter((m) => m.t === 'gesture' && m.id === A.id);
  ok(flips.length === 1 && flips[0].kind === 'backflip', 'backflip A terlihat B; spam saat animasi diabaikan');
  await sleep(1000); // tunggu animasi backflip (1,1 s) selesai
  for (const k of ['thumbs', 'clap', 'salute', 'celebrate']) {
    B.clear();
    A.send({ t: 'gesture', kind: k });
    await sleep(1900);
    ok(B.take('gesture', (m) => m.id === A.id && m.kind === k), `gerakan "${k}" tersinkron`);
  }

  console.log('\n7) Foto wajah');
  B.clear();
  let r = await fetch(`${BASE}/api/me/photo`, { method: 'POST', headers: { Cookie: A.cookie, 'Content-Type': 'image/jpeg' }, body: tinyJpeg() });
  const up = await r.json();
  await sleep(250);
  ok(r.ok && B.take('photo', (m) => m.id === A.id && m.photo === up.photo), 'unggah foto A → semua klien diberi tahu');
  r = await fetch(`${BASE}/api/photos/${up.photo}`, { headers: { Cookie: B.cookie } });
  ok(r.ok && r.headers.get('content-type') === 'image/jpeg', 'B bisa memuat foto A');
  r = await fetch(`${BASE}/api/photos/${up.photo}`);
  ok(r.status === 401, 'foto tidak bisa dimuat tanpa sesi');
  r = await fetch(`${BASE}/api/me/photo`, { method: 'POST', headers: { Cookie: A.cookie }, body: new TextEncoder().encode('<svg onload=alert(1)>') });
  ok(r.status === 400, 'file bukan JPG/PNG ditolak');
  B.clear();
  r = await fetch(`${BASE}/api/me/photo`, { method: 'DELETE', headers: { Cookie: A.cookie } });
  await sleep(250);
  ok(r.ok && B.take('photo', (m) => m.id === A.id && m.photo === null), 'hapus foto → kembali ke wajah biasa di semua klien');

  A.ws.close(); B.ws.close(); C.ws.close();
  console.log(failures ? `\nGAGAL: ${failures} pemeriksaan` : '\nSEMUA PEMERIKSAAN TAHAP 2 LOLOS');
  console.log(`Catatan: akun uji ${ra.user.username}, ${rb.user.username}, ${rc.user.username} dibuat di database server ini.`);
  process.exit(failures ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
