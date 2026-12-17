// Uji asap end-to-end dari terminal (tanpa browser): dua bot mendaftar, terhubung
// lewat WebSocket, berjalan memakai kode tabrakan + pencarian jalur frontend yang
// sama, lalu memeriksa model space, chat tercakup, claim meja, meja tertutup + ketuk.
//
// Pakai:  node scripts/smoke.mjs [http://localhost:8788] [kode-undangan]
// Butuh Node 22+ (fetch & WebSocket bawaan). Membuat 2 akun uji "smk_xxxx".
import { NavGrid, moveWithCollision, inRect, blockedAt } from '../frontend/src/collision.js';

const args = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const TOUR = process.argv.includes('--tour');
const BASE = args[0] || 'http://localhost:8788';
const INVITE = args[1] || process.env.GR_INVITE_CODE || 'kode-lokal-uji';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const ok = (cond, label) => {
  console.log(`${cond ? '  ✔' : '  ✘'} ${label}`);
  if (!cond) failures++;
};

async function register(username) {
  const res = await fetch(`${BASE}/api/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, display_name: username.toUpperCase(), password: 'password-uji-123', invite_code: INVITE }),
  });
  const body = await res.json();
  if (!res.ok) throw new Error(`register ${username}: ${res.status} ${body.error}`);
  const cookie = res.headers.get('set-cookie').split(';')[0];
  return { user: body.user, cookie };
}

class Bot {
  constructor(name, cookie) {
    this.name = name;
    this.cookie = cookie;
    this.inbox = [];
    this.corrections = 0;
  }
  connect() {
    return new Promise((resolve, reject) => {
      const url = BASE.replace(/^http/, 'ws') + '/ws';
      this.ws = new WebSocket(url, { headers: { Cookie: this.cookie } });
      this.ws.onmessage = (ev) => {
        const m = JSON.parse(ev.data);
        this.inbox.push(m);
        if (m.t === 'welcome') {
          this.id = m.you;
          this.world = m.world;
          const me = m.players.find((p) => p.id === m.you);
          this.x = me.x; this.z = me.z;
          resolve();
        }
        if (m.t === 'space') { this.space = m.space; this.peers = m.peers; }
        if (m.t === 'claims') this.claims = m.claims;
        if (m.t === 'correct') { this.corrections++; this.x = m.x; this.z = m.z; }
      };
      this.ws.onerror = (e) => reject(new Error(`ws ${this.name}: ${e.message || 'error'}`));
    });
  }
  send(o) { this.ws.send(JSON.stringify(o)); }
  take(t) { const i = this.inbox.findIndex((m) => m.t === t); return i >= 0 ? this.inbox.splice(i, 1)[0] : null; }
  clear() { this.inbox = []; }
  solids(claims = this.claims || []) {
    const w = this.world;
    const base = [...w.walls, ...w.furniture.filter((f) => f.collide)].map((r) => ({ x: r.x, z: r.z, w: r.w, d: r.d }));
    for (const c of claims) {
      if (!c.closed || c.owner === this.id) continue;
      const z = w.zones.find((zz) => zz.id === c.desk);
      if (z && !inRect(z.rect, this.x, this.z)) base.push(z.rect);
    }
    return base;
  }
  /** Jalan ke (tx,tz) seperti klien: A* + sliding, 12 pesan/detik. */
  async walkTo(tx, tz, { allowBlocked = false } = {}) {
    const r = this.world.movement.radius;
    const grid = new NavGrid(this.world.bounds, this.solids(), r);
    const path = grid.find(this.x, this.z, tx, tz) || [[tx, tz]];
    const dt = 1 / 12, speed = 5.0;
    const before = this.corrections;
    let stuck = 0;
    for (const [px, pz] of path) {
      for (let guard = 0; guard < 2000; guard++) {
        const dx = px - this.x, dz = pz - this.z;
        const d = Math.hypot(dx, dz);
        if (d < 0.05) break;
        const step = Math.min(d, speed * dt);
        const [nx, nz] = moveWithCollision(this.x, this.z, (dx / d) * step, (dz / d) * step, r, this.solids(), this.world.bounds);
        const moved = Math.hypot(nx - this.x, nz - this.z);
        this.x = nx; this.z = nz;
        this.send({ t: 'move', x: nx, z: nz, ry: 0, moving: true, running: true });
        await sleep(dt * 1000);
        if (moved < step * 0.2) { if (++stuck > 4) return { reached: Math.hypot(this.x - tx, this.z - tz) < 0.3, corrections: this.corrections - before }; } else stuck = 0;
      }
    }
    this.send({ t: 'move', x: this.x, z: this.z, ry: 0, moving: false, running: false });
    await sleep(150);
    const reached = Math.hypot(this.x - tx, this.z - tz) < 0.3;
    if (!allowBlocked && !reached) console.log(`    (berhenti di ${this.x.toFixed(2)},${this.z.toFixed(2)})`);
    return { reached, corrections: this.corrections - before };
  }
}

async function main() {
  console.log(`Uji asap ke ${BASE}`);
  const tag = Math.random().toString(36).slice(2, 6);
  const ra = await register(`smk_${tag}a`);
  const rb = await register(`smk_${tag}b`);
  console.log(`  akun uji: ${ra.user.username} (id ${ra.user.id}), ${rb.user.username} (id ${rb.user.id})`);
  const A = new Bot('A', ra.cookie), B = new Bot('B', rb.cookie);
  await A.connect();
  await B.connect();
  ok(A.world.zones.filter((z) => z.kind === 'desk').length >= 12, 'layout dari server berisi ≥ 12 meja');

  // Cari meja kosong pertama (data uji lama mungkin sudah meng-claim meja).
  await sleep(200);
  const taken = new Set((A.claims || A.inbox.find((m) => m.t === 'welcome')?.claims || []).map((c) => c.desk));
  const desk = A.world.zones.find((z) => z.kind === 'desk' && !taken.has(z.id));
  const r = desk.rect;
  console.log(`\n1) Personal space — ${desk.name}`);
  let res = await A.walkTo(r.x + 0.8, r.z + r.d - 0.6);
  ok(res.reached && res.corrections === 0, `A berjalan ke ${desk.name} (A* + tabrakan klien), tanpa koreksi server`);
  ok(A.space && A.space.id === desk.id && A.peers.length === 0, 'A sendirian di mejanya: tidak terhubung ke siapa pun');
  A.send({ t: 'claim' });
  await sleep(300);
  ok((A.claims || []).some((c) => c.desk === desk.id && c.owner === A.id), 'A meng-claim meja (claim tersinkron)');

  res = await B.walkTo(r.x + r.w - 0.8, r.z + r.d - 0.6);
  ok(res.reached && res.corrections === 0, 'B masuk ke meja A');
  ok(B.space.id === desk.id && B.peers.includes(A.id) && A.peers.includes(B.id), 'A dan B terhubung di personal space yang sama');
  A.clear(); B.clear();
  A.send({ t: 'chat', text: 'halo dari meja' });
  await sleep(300);
  const chatB = B.take('chat');
  ok(chatB && chatB.text === 'halo dari meja' && chatB.scope.kind === 'desk', 'chat A diterima B dengan cakupan meja');

  console.log('\n2) Meja tertutup + ketuk');
  res = await B.walkTo(r.x + r.w - 0.8, r.z + r.d + 0.9);
  ok(res.reached, 'B keluar dari meja');
  A.send({ t: 'desk_mode', closed: true });
  await sleep(300);
  ok((B.claims || []).some((c) => c.desk === desk.id && c.closed), 'status tertutup tersinkron ke B');
  // Klien B menghormati penghalang: berhenti di garis meja.
  res = await B.walkTo(r.x + r.w - 0.8, r.z + r.d - 0.6, { allowBlocked: true });
  ok(!res.reached && !inRect(r, B.x, B.z), 'klien B terhalang di garis meja tertutup (berhenti di sisi penghalang)');
  // Klien termodifikasi mencoba menembus: server menolak.
  const sx = B.x, sz = B.z;
  B.send({ t: 'move', x: sx, z: r.z + r.d - 0.4, ry: 0, moving: true, running: false });
  await sleep(300);
  ok(B.corrections > 0 && !inRect(r, B.x, B.z), 'server menolak gerak menembus meja tertutup (correct)');
  A.clear();
  B.send({ t: 'knock', zone: desk.id });
  await sleep(300);
  const knock = A.take('knock');
  ok(knock && knock.from === B.id, 'A menerima notifikasi ketukan dari B');
  A.send({ t: 'desk_mode', closed: false });
  await sleep(300);

  console.log('\n3) Ruangan bersama vs luar');
  const room = A.world.zones.find((z) => z.id === 'meeting-besar');
  res = await B.walkTo(room.rect.x + 2, room.rect.z + 8.5);
  ok(res.reached && res.corrections === 0, 'B berjalan masuk Ruang Meeting Besar lewat pintu (memutari kaca)');
  ok(B.space.id === 'meeting-besar' && !B.peers.includes(A.id), 'B di ruang meeting tidak terhubung dengan A di meja');
  A.clear();
  B.send({ t: 'chat', text: 'rahasia rapat' });
  await sleep(300);
  ok(!A.take('chat'), 'chat dari dalam ruangan tidak sampai ke A di luar');
  // Tembus kaca langsung: server menolak.
  const before = B.corrections;
  B.send({ t: 'move', x: B.x, z: room.rect.z + room.rect.d + 0.5, ry: 0, moving: true, running: false });
  await sleep(300);
  ok(B.corrections > before, 'server menolak lompatan menembus dinding kaca');

  console.log('\n4) Area terbuka (proximity)');
  res = await A.walkTo(54, 23);
  res = await B.walkTo(55.5, 23);
  ok(A.space.kind === 'open' && A.peers.includes(B.id), 'A dan B berdekatan di area terbuka → terhubung');
  res = await B.walkTo(54, 15.5);
  ok(!A.peers.includes(B.id), 'B menjauh → koneksi putus');

  console.log('\n5) Lepas claim');
  A.send({ t: 'release' });
  await sleep(300);
  ok(!(A.claims || []).some((c) => c.desk === desk.id), 'claim A dilepas');

  if (TOUR) {
    console.log('\n6) Tur semua ruangan bersama (jalur klien, validasi server)');
    for (const z of A.world.zones.filter((zz) => zz.kind === 'room')) {
      // Titik bebas terdekat ke tengah ruangan.
      const grid = new NavGrid(A.world.bounds, A.solids(), A.world.movement.radius);
      let target = null;
      for (let rad = 0; rad < 5 && !target; rad += 0.25) {
        for (let k = 0; k < 16 && !target; k++) {
          const tx = z.rect.x + z.rect.w / 2 + Math.cos(k * Math.PI / 8) * rad;
          const tz = z.rect.z + z.rect.d / 2 + Math.sin(k * Math.PI / 8) * rad;
          const [ci, cj] = grid.cellOf(tx, tz);
          if (grid.free(ci, cj) && inRect(z.rect, tx, tz) && !blockedAt(A.solids(), tx, tz, A.world.movement.radius + 0.05, A.world.bounds)) target = [tx, tz];
        }
      }
      const res2 = await A.walkTo(target[0], target[1]);
      ok(res2.reached && res2.corrections === 0 && A.space.id === z.id, `${z.name}: tercapai lewat pintu/celah, tanpa koreksi server` + (res2.reached && res2.corrections === 0 && A.space.id === z.id ? "" : ` [reached=${res2.reached} koreksi=${res2.corrections} space=${A.space.id} pos=${A.x.toFixed(2)},${A.z.toFixed(2)} target=${target.map((v) => v.toFixed(2))}]`));
    }
  }

  A.ws.close(); B.ws.close();
  console.log(failures ? `\nGAGAL: ${failures} pemeriksaan` : '\nSEMUA PEMERIKSAAN LOLOS');
  console.log(`Catatan: akun uji ${ra.user.username} & ${rb.user.username} dibuat di database server ini.`);
  process.exit(failures ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
