// Uji asap Tahap 3 dari terminal (tanpa browser): tiga bot di server sungguhan
// memeriksa loncat/double jump, boxing di arena, toa pengumuman, dan game di
// Sudut Game (Duel Refleks + Ular Tangga).
//
// Pakai:  node scripts/smoke-t3.mjs [http://127.0.0.1:8788] [kode-undangan]
// Butuh Node 22+. Membuat 3 akun uji "smk_xxxx{a,b,c}". Jalankan terhadap server
// dengan GR_DATA_DIR terpisah, bukan database kantor.
import { NavGrid, moveWithCollision, inRect } from '../frontend/src/collision.js';
const args = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const BASE = args[0] || 'http://127.0.0.1:8788';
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
    this.fighters = [];
    this.games = [];
    this.toa = null;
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
            this.fighters = m.boxing || [];
            this.toa = m.toa || null;
            const me = m.players.find((p) => p.id === m.you);
            this.x = me.x; this.z = me.z;
            resolve();
            break;
          }
          case 'space': this.space = m.space; this.peers = m.peers; break;
          case 'claims': this.claims = m.claims; break;
          case 'locks': this.locks = m.locks; break;
          case 'correct': this.corrections++; this.x = m.x; this.z = m.z; break;
          case 'boxing': this.fighters = m.fighters; break;
          case 'toa': this.toa = m.toa; break;
          case 'games': this.games = m.sessions; this.gamesZone = m.zone; break;
          default: break;
        }
      };
      this.ws.onerror = (e) => reject(new Error(`ws ${this.name}: ${e.message || 'error'}`));
    });
  }
  send(o) { this.ws.send(JSON.stringify(o)); }
  has(t, pred = () => true) { return this.inbox.some((m) => m.t === t && pred(m)); }
  fighter(id = this.id) { return this.fighters.find((f) => f.id === id) || null; }
  solids() {
    const w = this.world;
    const out = [...w.walls, ...w.furniture.filter((f) => f.collide)].map((r) => ({ x: r.x, z: r.z, w: r.w, d: r.d }));
    for (const c of this.claims) {
      if (!c.closed || c.owner === this.id) continue;
      const z = w.zones.find((zz) => zz.id === c.desk);
      if (z && !inRect(z.rect, this.x, this.z)) out.push(z.rect);
    }
    for (const l of this.locks) {
      const z = w.zones.find((zz) => zz.id === l.room);
      if (z && inRect(z.rect, this.x, this.z)) continue;
      for (const d of w.doors) if (d.room === l.room && rectDist(d.rect, this.x, this.z) > 0) out.push(d.rect);
    }
    return out;
  }
  /** Jalan seperti klien: A* + sliding, 12 pesan/detik. */
  async walkTo(tx, tz, { run = true } = {}) {
    const r = this.world.movement.radius;
    const grid = new NavGrid(this.world.bounds, this.solids(), r);
    const path = grid.find(this.x, this.z, tx, tz) || [[tx, tz]];
    const dt = 1 / 12, speed = run ? 5.0 : 3.0;
    const before = this.corrections;
    let stuck = 0;
    outer: for (const [px, pz] of path) {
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
        if (moved < step * 0.2) { if (++stuck > 4) break outer; } else stuck = 0;
      }
    }
    this.send({ t: 'move', x: this.x, z: this.z, ry: 0, moving: false, running: false });
    await sleep(180);
    return { reached: Math.hypot(this.x - tx, this.z - tz) < 0.35, corrections: this.corrections - before };
  }
  /** Langkah kecil di udara dengan penghalang berbeda saat double jump. */
  async airStep(tx, tz, dt = 60) {
    const x0 = this.x, z0 = this.z;
    await sleep(dt);
    this.x = tx; this.z = tz;
    this.send({ t: 'move', x: tx, z: tz, ry: 0, moving: true, running: true });
    await sleep(20);
    return { moved: Math.hypot(tx - x0, tz - z0), corrected: this.inbox.some((m) => m.t === 'correct') };
  }
}

/** Berjalan ke dekat (tx,tz) lewat Sudut Game (pintu barat di x=50, z≈36). */
const TO_GAME = (x, z) => [[49.0, 36.0], [52.0, 36.0], [52.0, z]];

async function main() {
  console.log(`Uji asap Tahap 3 ke ${BASE}`);
  const tag = Math.random().toString(36).slice(2, 6);
  const [RA, RB, RC] = await Promise.all([register(`smk_${tag}a`), register(`smk_${tag}b`), register(`smk_${tag}c`)]);
  console.log(`  akun uji: ${RA.user.username} (id ${RA.user.id}), ${RB.user.username}, ${RC.user.username}`);
  const A = new Bot('A', RA.cookie), B = new Bot('B', RB.cookie), C = new Bot('C', RC.cookie);
  await Promise.all([A.connect(), B.connect(), C.connect()]);
  await sleep(200);

  console.log('\n1) Loncat & double jump');
  // A di lorong utara Meja A1 (z ≈ 12.2), lalu loncat biasa.
  const arena = A.world.zones.find((z) => z.arena);
  const game = A.world.zones.find((z) => z.games);
  const deskA1 = A.world.zones.find((z) => z.id === 'desk-r1-c1');
  ok(!!arena && !!game, `layout punya Arena Boxing (${arena?.name}) & Sudut Game (${game?.name})`);
  ok(!!deskA1, 'Meja A1 ada (zona ' + deskA1?.name + ')');
  await A.walkTo(49.0, 12.2);
  await A.walkTo(15.5, 12.2);
  await sleep(150);
  A.send({ t: 'jump', n: 1 });
  ok(await sleep(150).then(() => B.has('jump', (m) => m.id === A.id && m.n === 1)), 'loncat (Spasi) tersiar ke semua orang');
  // Double jump di udara; meja A1 ada di z 14.3..15.4 → terbang ke selatan melewatinya.
  A.send({ t: 'jump', n: 2 });
  await sleep(80);
  ok(B.has('jump', (m) => m.id === A.id && m.n === 2), 'double jump di udara tersiar (n=2)');
  let crossed = false;
  for (let i = 0; i < 14; i++) {
    const r = await A.airStep(15.5, Math.min(17.2, A.z + 0.42));
    if (r.corrected) break;
    if (A.z > 16.2) { crossed = true; break; }
  }
  ok(crossed, `double jump melewati Meja A1 (z=${A.z.toFixed(2)})`);
  // Mendarat di dalam meja A1 → didorong keluar oleh server (tick). A ternyata
  // mendarat di sisi selatan meja; untuk menguji, terbang sampai tepat di atas
  // tengah meja (x 15.5, z 14.85) lalu berhenti di udara.
  await sleep(1600);
  await A.walkTo(15.5, 12.2);
  await sleep(150);
  A.send({ t: 'jump', n: 1 });
  await sleep(120);
  A.send({ t: 'jump', n: 2 });
  await sleep(60);
  for (let i = 0; i < 8 && A.z < 14.85 - 0.02; i++) {
    await A.airStep(15.5, Math.min(14.85, A.z + 0.45), 50);
  }
  ok(inRect(deskA1.rect, A.x, A.z), `berhenti di udara tepat di atas Meja A1 (${A.x.toFixed(2)},${A.z.toFixed(2)})`);
  // Selesai double jump (0,8 dtk + kelonggaran 0,2 dtk): server mendaratkan &
  // mendorong keluar dari meja ke titik bebas terdekat (sisi selatan, z≈15.75 —
  // di dalam zona meja tetapi di luar persegi meja yang padat).
  await sleep(1600);
  ok(!inRect({ x: 14.3, z: 14.3, w: 2.4, d: 1.1 }, A.x, A.z), `mendarat di atas meja → didorong keluar oleh server (${A.x.toFixed(2)},${A.z.toFixed(2)})`);
  ok(A.corrections > 0, 'server mengirim koreksi posisi pendaratan');
  // Coba double jump menembus kaca Ruang Meeting Besar (z = 10): harus ditolak.
  await A.walkTo(13.6, 11.8);
  await A.walkTo(3.0, 11.8);
  await sleep(150);
  A.send({ t: 'jump', n: 1 });
  await sleep(120);
  A.send({ t: 'jump', n: 2 });
  await sleep(80);
  let glassCrossed = false;
  for (let i = 0; i < 12; i++) {
    const r = await A.airStep(3.0, Math.max(8.2, A.z - 0.42));
    if (r.corrected) break;
    if (A.z < 10.0) glassCrossed = true;
  }
  ok(!glassCrossed && A.z > 10.0, `kaca Ruang Meeting Besar tetap padat walau double jump (z=${A.z.toFixed(2)})`);
  await sleep(1600);
  ok(A.corrections > 0, 'server mengoreksi upaya menembus kaca saat double jump');

  console.log('\n2) Boxing di arena');
  await A.walkTo(49.0, 36.5);
  await A.walkTo(42.5, 36.5);
  await A.walkTo(42.5, 39.2);
  await B.walkTo(49.0, 36.5);
  await B.walkTo(42.5, 36.5);
  await B.walkTo(42.5, 40.6);
  await sleep(250);
  ok(!!A.fighter() && !!B.fighter(), 'A & B di arena menjadi petinju (state boxing dari server)');
  ok(A.world.zones.find((z) => z.id === 'boxing').arena === true, 'zona boxing ditandai arena');
  // Pukul: A menghadap B (selatan = ry π).
  const face = (id, x, z) => Math.atan2(-(x - A.x), -(z - A.z));
  A.send({ t: 'punch', ry: face(B.id, B.x, B.z) });
  await sleep(150);
  ok(B.has('punch', (m) => m.id === A.id && m.target === B.id && m.blocked === false), 'pukulan kena (target B, tidak ditangkis)');
  const hpAfter = B.fighter().hp;
  ok(hpAfter === 100 - 12, `HP B berkurang 12 (${hpAfter})`);
  ok(B.fighter().blocking === false, 'B tidak menangkis');
  // B menangkis → kerusakan kecil. Dekatkan dulu supaya masih dalam jangkauan
  // (B terdorong menjauh oleh pukulan pertama).
  B.send({ t: 'block', on: true });
  await sleep(120);
  ok(B.fighter().blocking === true, 'tangkis B aktif (state server)');
  if (Math.hypot(B.x - A.x, B.z - A.z) > 1.2) {
    const k = 0.7 / Math.hypot(B.x - A.x, B.z - A.z);
    await A.walkTo(A.x + (B.x - A.x) * k, A.z + (B.z - A.z) * k);
  }
  await sleep(350);
  A.send({ t: 'punch', ry: face(B.id, B.x, B.z) });
  await sleep(150);
  ok(B.has('punch', (m) => m.target === B.id && m.blocked === true), 'pukulan ditangkis terisi blocked=true');
  ok(B.fighter().hp === hpAfter - 3, `tangkisan mengurangi damage (${B.fighter().hp})`);
  // Pukul di luar arena: ditolak.
  C.send({ t: 'punch', ry: 0 });
  await sleep(120);
  ok(C.has('error', (m) => m.message.includes('arena')), 'pukulan di luar arena ditolak server');
  // KO: terus pukul sampai HP habis (kejar sambil menghadap lawan).
  B.send({ t: 'block', on: false });
  await sleep(100);
  for (let i = 0; i < 12 && B.fighter().hp > 0; i++) {
    const d = Math.hypot(B.x - A.x, B.z - A.z);
    if (d > 1.1) {
      // Dekat ke B (dalam ring) supaya tetap dalam jangkauan.
      const k = 0.6 / Math.max(d, 1e-6);
      await A.walkTo(A.x + (B.x - A.x) * k, A.z + (B.z - A.z) * k);
    }
    await sleep(430);
    A.send({ t: 'punch', ry: Math.atan2(-(B.x - A.x), -(B.z - A.z)) });
    await sleep(90);
  }
  ok(B.fighter().hp === 0 && B.fighter().ko === true, `HP habis → KO (hp ${B.fighter().hp}, ko ${B.fighter().ko})`);
  ok(A.fighter().wins === 1, `yang meng-KO dapat 1 poin kemenangan (${A.fighter().wins})`);
  await sleep(3200);
  ok(B.fighter().hp === 100 && B.fighter().ko === false, 'bangun setelah 3 detik dengan HP penuh');
  // Keluar arena: mode boxing mati, HP pulih.
  await B.walkTo(42.5, 36.9);
  await sleep(200);
  ok(!B.fighter(), 'keluar arena → bukan petinju lagi (HP pulih)');
  ok(B.toa === null, 'tidak ada toa aktif saat ini');

  console.log('\n3) Toa pengumuman');
  A.send({ t: 'toa', text: 'Rapat jam 3 di Ruang Meeting Besar!' });
  await sleep(200);
  ok(B.toa && B.toa.id === A.id && B.toa.text.includes('Rapat jam 3'), 'toa tampil ke semua orang (teks + nama pengumum)');
  ok(C.toa && C.toa.id === A.id, 'C di meja/luar juga menerima toa');
  C.send({ t: 'toa', text: 'Saya juga' });
  await sleep(150);
  ok(C.has('error', (m) => m.message.includes('sedang memakai toa')), 'hanya satu toa aktif pada satu waktu');
  // Sinyal WebRTC toa: A (di arena) ↔ C (di luar, tidak terhubung) diteruskan.
  C.send({ t: 'rtc', to: A.id, data: { toa: true, description: { type: 'offer', sdp: 'x' } } });
  await sleep(150);
  ok(A.has('rtc', (m) => m.from === C.id && m.data.toa === true), 'sinyal audio toa antara pengumum & pendengar diteruskan walau beda space');
  // Sinyal bukan toa antar space tetap dibuang.
  A.send({ t: 'rtc', to: C.id, data: { description: { type: 'offer', sdp: 'y' } } });
  await sleep(150);
  ok(!C.has('rtc', (m) => m.from === A.id), 'sinyal WebRTC biasa antar space berbeda tetap dibuang');
  A.send({ t: 'toa_stop' });
  await sleep(150);
  ok(B.toa === null && C.toa === null, 'tombol berhenti → toa mati untuk semua');
  A.send({ t: 'toa', text: 'Lagi dong' });
  await sleep(150);
  ok(A.has('error', (m) => m.message.includes('detik lagi')), 'cooldown 60 detik per pengguna ditolak');

  console.log('\n4) Game di Sudut Game');
  // Coba buat sesi dari luar Sudut Game: ditolak.
  B.send({ t: 'game_create', kind: 'party' });
  await sleep(150);
  ok(B.has('error', (m) => m.message.includes('Sudut Game')), 'membuat sesi game di luar Sudut Game ditolak');
  // Masuk Sudut Game.
  const entry = [[49.0, 36.0], [52.0, 36.0], [53.0, 35.5]];
  await A.walkTo(49.0, 36.0);
  await A.walkTo(52.0, 36.0);
  await B.walkTo(49.0, 36.0);
  await B.walkTo(52.0, 36.0);
  await sleep(250);
  ok(A.gamesZone === 'game', 'A di Sudut Game → menerima daftar sesi');
  A.send({ t: 'game_create', kind: 'party' });
  await sleep(200);
  ok(A.games.length === 1 && A.games[0].kind === 'party' && A.games[0].host === A.id, 'A membuat sesi Duel Refleks (host)');
  const partyId = A.games[0].id;
  ok(!C.has('games', (m) => m.sessions?.length), 'C di luar tidak menerima daftar sesi');
  B.send({ t: 'game_join', session: partyId });
  await sleep(200);
  ok(B.games.some((s) => s.id === partyId && s.players.length === 2), 'B bergabung → 2 pemain');
  B.send({ t: 'game_start' });
  await sleep(150);
  ok(B.has('error', (m) => m.message.includes('host')), 'bukan host tidak bisa memulai');
  A.send({ t: 'game_start' });
  await sleep(200);
  ok(A.games[0].phase === 'ready' && A.games[0].round === 1, 'host memulai → ronde 1, fase ready');
  // Tunggu aba-aba tepat (jangan curi start), lalu B tekan.
  let go = false;
  for (let i = 0; i < 60; i++) {
    if (B.games[0]?.phase === 'go') { go = true; break; }
    await sleep(80);
  }
  ok(go, 'aba-aba "SEKARANG!" datang dari server');
  B.send({ t: 'game_react' });
  await sleep(150);
  ok(A.games[0].phase === 'result' && A.games[0].round_winner === B.id, 'B menekan → menang ronde 1, terlihat A');
  ok(typeof A.games[0].reaction_ms === 'number' && A.games[0].reaction_ms < 2000, `waktu reaksi diukur server (${A.games[0].reaction_ms} ms)`);
  // Curi start di ronde 2: A menekan saat "ready" → gugur (tidak menang).
  for (let i = 0; i < 60; i++) { if (A.games[0]?.phase === 'ready') break; await sleep(150); }
  ok(A.games[0].phase === 'ready', 'ronde 2 dimulai (ready)');
  A.send({ t: 'game_react' });
  await sleep(120);
  ok(A.games[0].false_starts.includes(A.id), 'curi start A tercatat (false_starts)');
  // Ular Tangga: C masuk, buat sesi board.
  await C.walkTo(49.0, 36.0);
  await C.walkTo(52.0, 36.0);
  await sleep(250);
  ok(C.gamesZone === 'game', 'C di Sudut Game → ada sesi board');
  // A & B masih di sesi party; C buat sesi sendiri.
  C.send({ t: 'game_create', kind: 'board' });
  await sleep(200);
  const boardSess = C.games.find((s) => s.kind === 'board');
  ok(!!boardSess && boardSess.host === C.id, 'C membuat sesi Ular Tangga');
  // Selesai: keluar sesi party & board supaya ring dengan tes lain.
  A.send({ t: 'game_leave' });
  B.send({ t: 'game_leave' });
  C.send({ t: 'game_leave' });
  await sleep(200);
  ok(A.games.length === 0 && C.games.length === 0, 'semua keluar sesi → daftar kosong');
  // C keluar Sudut Game → tidak menerima daftar lagi.
  await C.walkTo(49.0, 36.0);
  await sleep(200);
  ok(C.gamesZone === null, 'keluar Sudut Game → daftar sesi kosong');

  A.ws.close(); B.ws.close(); C.ws.close();
  console.log(failures ? `\nGAGAL: ${failures} pemeriksaan` : '\nSEMUA PEMERIKSAAN TAHAP 3 LOLOS');
  console.log(`Catatan: akun uji ${RA.user.username}, ${RB.user.username}, ${RC.user.username} dibuat di database server ini.`);
  process.exit(failures ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
