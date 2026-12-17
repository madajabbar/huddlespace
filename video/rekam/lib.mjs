// Pustaka perekaman video HuddleSpace: Edge headless (GPU sungguhan) mengendalikan
// aplikasi yang berjalan lokal; frame diambil lewat CDP screencast lalu dirakit
// dengan ffmpeg. Tidak mengubah kode aplikasi: label/judul adegan disuntikkan
// sebagai elemen overlay di halaman hanya selama perekaman.
import { chromium } from 'playwright-core';
import { mkdirSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';

export const BASE = process.env.HS_BASE || 'https://localhost:8796';
export const INVITE = process.env.HS_INVITE || 'kode-demo-rahasia';
export const FFMPEG = process.env.FFMPEG;
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const HERE = process.cwd();
const fileUrl = (p) => 'file:///' + join(HERE, p).replace(/\\/g, '/');

export async function launch() {
  return chromium.launch({
    channel: 'msedge',
    headless: true,
    args: [
      '--use-angle=d3d11', '--ignore-gpu-blocklist', '--enable-gpu',
      '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream',
      `--use-file-for-fake-video-capture=${join(HERE, 'assets', 'cam.y4m')}`,
      '--auto-select-tab-capture-source-by-title=Presentasi Q4',
      '--autoplay-policy=no-user-gesture-required',
      '--window-size=1920,1080',
    ],
  });
}

// Pantau WebSocket aplikasi (tanpa mengubah kode aplikasi): dunia, posisi sendiri, pemain.
const WS_HOOK = `(() => {
  const W = window.WebSocket;
  window.__hs = { world: null, me: null, pos: null, players: {}, msgs: [] };
  window.WebSocket = class extends W {
    constructor(...a) {
      super(...a);
      this.addEventListener('message', (e) => {
        try {
          const m = JSON.parse(e.data);
          const hs = window.__hs;
          if (m.t === 'welcome') {
            hs.world = m.world; hs.me = m.you; hs.vehicles = m.vehicles;
            for (const p of m.players) hs.players[p.id] = p;
            const me = m.players.find((p) => p.id === m.you);
            hs.pos = { x: me.x, z: me.z };
          } else if (m.t === 'move' || m.t === 'correct') {
            const p = (hs.players[m.id] ||= {}); p.x = m.x; p.z = m.z;
            if (m.id === hs.me || m.t === 'correct') hs.pos = { x: m.x, z: m.z };
          } else if (m.t === 'join') { hs.players[m.player.id] = m.player; }
          else if (m.t === 'layout') { hs.world = m.world; }
          if (m.t !== 'move') hs.msgs.push(m);
          if (hs.msgs.length > 300) hs.msgs.shift();
        } catch {}
      });
      const send = this.send.bind(this);
      this.send = (d) => { try { const m = JSON.parse(d); if (m.t === 'move') window.__hs.pos = { x: m.x, z: m.z }; } catch {} return send(d); };
    }
  };
})();`;

// Layar yang dibagikan saat demo: slide "Rencana Kuartal 4" digambar di kanvas
// (headless tidak punya desktop untuk dibagikan). Hanya menggantikan sumber
// getDisplayMedia di halaman rekaman; kode aplikasi tidak diubah.
const SHARE_HOOK = `(() => {
  const md = navigator.mediaDevices; if (!md) return;
  md.getDisplayMedia = async () => {
    const c = document.createElement('canvas'); c.width = 1280; c.height = 720;
    const g = c.getContext('2d');
    const draw = () => {
      const t = performance.now() / 1000;
      const gr = g.createLinearGradient(0, 0, 1280, 720); gr.addColorStop(0, '#1b1426'); gr.addColorStop(1, '#3a2148');
      g.fillStyle = gr; g.fillRect(0, 0, 1280, 720);
      g.fillStyle = '#f7ecd9'; g.textAlign = 'center'; g.font = '800 64px Segoe UI'; g.fillText('Rencana Kuartal 4', 640, 230);
      g.fillStyle = '#e8c27a'; g.font = '32px Segoe UI'; g.fillText('Tim Produk · Rapat Mingguan', 640, 290);
      const vals = [0.45, 0.62, 0.55, 0.8];
      vals.forEach((v, i) => { const h = 260 * v * (0.92 + 0.08 * Math.sin(t * 2 + i)); g.fillStyle = ['#ff7eb6', '#7ef0ff', '#ffd36e', '#b6ff9e'][i]; g.fillRect(380 + i * 140, 640 - h, 90, h); });
      g.fillStyle = '#f7ecd9'; g.font = '24px Segoe UI'; ['Q1', 'Q2', 'Q3', 'Q4'].forEach((q, i) => g.fillText(q, 425 + i * 140, 675));
      requestAnimationFrame(draw);
    };
    draw();
    return c.captureStream(15);
  };
})();`;

// Gaya overlay perekaman (label adegan, langkah bernomor, kartu judul).
const OVERLAY_CSS = `
#hs-ov { position: fixed; inset: 0; pointer-events: none; z-index: 99999; font-family: 'Segoe UI', system-ui, sans-serif; }
#hs-ov .lbl { position: absolute; left: 50%; top: 92px; transform: translateX(-50%); padding: 12px 26px; border-radius: 16px;
  background: rgba(27,20,38,.82); color: #f7ecd9; font-size: 34px; font-weight: 700; letter-spacing: .3px;
  border: 2px solid rgba(214,165,78,.7); box-shadow: 0 10px 40px rgba(0,0,0,.45); white-space: nowrap; }
#hs-ov .lbl.bottom { top: auto; bottom: 120px; }
#hs-ov .lbl small { display: block; font-size: 21px; font-weight: 500; color: #e8c27a; margin-top: 2px; text-align: center; }
#hs-ov .step { position: absolute; left: 50%; top: 92px; transform: translateX(-50%); max-width: 1300px; padding: 14px 28px; border-radius: 16px;
  background: rgba(27,20,38,.86); color: #f7ecd9; border: 2px solid rgba(214,165,78,.75); box-shadow: 0 10px 40px rgba(0,0,0,.45); text-align: center; }
#hs-ov .step b { display: block; font-size: 34px; }
#hs-ov .step span { display: block; font-size: 22px; color: #e8c27a; margin-top: 4px; }
#hs-ov .hint { position: absolute; padding: 8px 16px; border-radius: 12px; background: #ff7eb6; color: #1b1426; font-size: 22px; font-weight: 800;
  box-shadow: 0 6px 24px rgba(255,126,182,.6); }
#hs-ov .curs { position: absolute; width: 34px; height: 34px; border-radius: 50%; border: 4px solid #ff7eb6; background: rgba(255,126,182,.25);
  transform: translate(-50%,-50%); transition: left .5s ease, top .5s ease; }
#hs-ov .card { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center;
  background: radial-gradient(ellipse at center, rgba(27,20,38,.72) 0%, rgba(27,20,38,.92) 70%); color: #f7ecd9; text-align: center; }
#hs-ov .card .logo { font-size: 150px; font-weight: 800; letter-spacing: 1px; line-height: 1; }
#hs-ov .card .logo span { color: #ff7eb6; text-shadow: 0 0 30px rgba(255,126,182,.7); }
#hs-ov .card .tag { font-size: 46px; color: #e8c27a; margin-top: 26px; font-weight: 600; }
#hs-ov .card .sub { font-size: 32px; color: #f7ecd9; opacity: .9; margin-top: 18px; max-width: 1400px; line-height: 1.4; }
#hs-ov .card .mark { font-size: 90px; margin-bottom: 10px; }
.dev-note { display: none !important; }
input[name=invite_code] { -webkit-text-security: disc; }
`;

export async function newUser(browser, { username, name, password = 'password-demo-1', register = true, pageInit, trustCert = true } = {}) {
  const ctx = await browser.newContext({
    viewport: { width: 1920, height: 1080 }, ignoreHTTPSErrors: trustCert, acceptDownloads: true,
    permissions: ['camera', 'microphone'],
  });
  await ctx.addInitScript(WS_HOOK);
  await ctx.addInitScript(SHARE_HOOK);
  await ctx.addInitScript(`(() => { const add = () => { if (document.getElementById('hs-ov-css') || !document.documentElement) return; const s = document.createElement('style'); s.id = 'hs-ov-css'; s.textContent = ${JSON.stringify(OVERLAY_CSS)}; (document.head || document.documentElement).appendChild(s); }; try { add(); } catch {} document.addEventListener('DOMContentLoaded', add); window.addEventListener('load', add); })();`);
  if (register) {
    const r = await ctx.request.post(`${BASE}/api/register`, { data: { username, display_name: name, password, invite_code: INVITE, email: `${username}@kantor.contoh` } });
    const reg = await r.json();
    if (!reg.dev_code) throw new Error('register gagal: ' + JSON.stringify(reg));
    const v = await ctx.request.post(`${BASE}/api/register/verify`, { data: { username, code: reg.dev_code } });
    if (v.status() !== 200) throw new Error('verify gagal ' + v.status());
  }
  const page = await ctx.newPage();
  if (pageInit) await pageInit(page);
  return { ctx, page, username, name };
}

export async function enterOffice(u, avatar) {
  if (avatar) await u.ctx.request.put(`${BASE}/api/me/avatar`, { data: avatar });
  await u.page.goto(BASE + '/');
  await u.page.waitForFunction(() => window.__hs && window.__hs.pos, null, { timeout: 30000 });
  await sleep(1500);
  await closeToasts(u.page);
}

export async function closeToasts(page) {
  await page.evaluate(() => { for (const t of document.querySelectorAll('.toasts > *')) t.remove(); });
}

export const pos = (page) => page.evaluate(() => window.__hs.pos);
export const world = (page) => page.evaluate(() => window.__hs.world);

/** Klik minimap ke titik dunia (x, z) → avatar berjalan (pathfinding aplikasi). */
export async function walkTo(page, x, z, { wait = true, timeout = 20000, tol = 1.2 } = {}) {
  const box = await page.locator('.minimap canvas').boundingBox();
  const w = await world(page);
  await page.mouse.click(box.x + (x / w.bounds.w) * box.width, box.y + (z / w.bounds.d) * box.height);
  if (!wait) return;
  const t0 = Date.now();
  let last = null, still = 0;
  while (Date.now() - t0 < timeout) {
    await sleep(150);
    const p = await pos(page);
    if (Math.hypot(p.x - x, p.z - z) < tol) return p;
    if (last && Math.hypot(p.x - last.x, p.z - last.z) < 0.01) { if (++still > 8) return p; } else still = 0;
    last = p;
  }
  return pos(page);
}

export async function hold(page, key, ms) {
  await page.keyboard.down(key); await sleep(ms); await page.keyboard.up(key);
}

/** Fokus ke kanvas 3D supaya tombol keyboard diterima aplikasi. */
export async function focusScene(page) {
  await page.evaluate(() => { const c = document.querySelector('canvas'); if (c) { c.tabIndex = c.tabIndex || 0; c.focus(); } document.activeElement && document.activeElement.blur && document.activeElement !== document.querySelector('canvas') && document.activeElement.blur(); });
}

export async function overlay(page, html) {
  await page.evaluate(({ html, css }) => {
    if (!document.getElementById('hs-ov-css')) { const s = document.createElement('style'); s.id = 'hs-ov-css'; s.textContent = css; document.head.appendChild(s); }
    let el = document.getElementById('hs-ov');
    if (!el) { el = document.createElement('div'); el.id = 'hs-ov'; document.body.appendChild(el); }
    el.innerHTML = html || '';
  }, { html, css: OVERLAY_CSS });
}
export const label = (page, title, sub = '', where = '') => overlay(page, `<div class="lbl ${where}">${title}${sub ? `<small>${sub}</small>` : ''}</div>`);
export const step = (page, title, sub = '') => overlay(page, `<div class="step"><b>${title}</b>${sub ? `<span>${sub}</span>` : ''}</div>`);

// ---------- screencast → klip MP4 ----------
export class Clip {
  constructor(page, name, outDir) { this.page = page; this.name = name; this.dir = resolve(outDir, 'frames', name); this.frames = []; }
  async start() {
    if (existsSync(this.dir)) rmSync(this.dir, { recursive: true });
    mkdirSync(this.dir, { recursive: true });
    this.cdp = await this.page.context().newCDPSession(this.page);
    this.cdp.on('Page.screencastFrame', async (f) => {
      const i = this.frames.length;
      const file = join(this.dir, `f${String(i).padStart(6, '0')}.jpg`);
      writeFileSync(file, Buffer.from(f.data, 'base64'));
      this.frames.push({ file, t: f.metadata.timestamp });
      try { await this.cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }); } catch {}
    });
    await this.cdp.send('Page.startScreencast', { format: 'jpeg', quality: 92, maxWidth: 1920, maxHeight: 1080, everyNthFrame: 1 });
    this.t0 = Date.now() / 1000;
  }
  async stop() {
    await this.cdp.send('Page.stopScreencast').catch(() => {});
    this.t1 = Date.now() / 1000;
    await sleep(100);
    await this.cdp.detach().catch(() => {});
    return this;
  }
  /** Rakit frame (durasi asli antar-frame) menjadi MP4 30 fps berdurasi tepat `secs`. */
  render(outFile, secs) {
    const fr = this.frames;
    if (!fr.length) throw new Error(`klip ${this.name} tanpa frame`);
    const lines = ['ffconcat version 1.0'];
    for (let i = 0; i < fr.length; i++) {
      const next = i + 1 < fr.length ? fr[i + 1].t : this.t1;
      const d = Math.max(0.001, next - fr[i].t);
      lines.push(`file '${fr[i].file.replace(/\\/g, '/')}'`, `duration ${d.toFixed(4)}`);
    }
    lines.push(`file '${fr[fr.length - 1].file.replace(/\\/g, '/')}'`);
    const list = join(this.dir, 'list.txt');
    writeFileSync(list, lines.join('\n'));
    execFileSync(FFMPEG, ['-loglevel', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', list,
      '-vf', `scale=1920:1080:flags=lanczos:in_range=pc:out_range=tv,fps=30,tpad=stop_mode=clone:stop_duration=${secs},trim=duration=${secs},setpts=PTS-STARTPTS,format=yuv420p`,
      '-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-r', '30', '-pix_fmt', 'yuv420p', '-color_range', 'tv', '-an', outFile]);
    return outFile;
  }
}

/** Rekam satu adegan: jalankan `fn` sambil merekam, minimal `secs` detik. */
export async function scene(page, name, outDir, secs, fn) {
  const c = new Clip(page, name, outDir);
  await c.start();
  const t0 = Date.now();
  await fn();
  const left = secs * 1000 - (Date.now() - t0);
  if (left > 0) await sleep(left);
  await c.stop();
  const file = resolve(outDir, 'clips', `${name}.mp4`);
  mkdirSync(join(outDir, 'clips'), { recursive: true });
  c.render(file, secs);
  console.log(`  adegan ${name}: ${c.frames.length} frame, ${(c.t1 - c.t0).toFixed(1)} dtk → ${secs} dtk`);
  return file;
}

/** Gabung klip + trek audio hening (placeholder narasi) → MP4 final. */
export function assemble(clips, outFile, workDir) {
  const list = join(workDir, 'concat.txt');
  writeFileSync(list, clips.map((c) => `file '${c.replace(/\\/g, '/')}'`).join('\n'));
  execFileSync(FFMPEG, ['-loglevel', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', list,
    '-f', 'lavfi', '-i', 'anullsrc=channel_layout=stereo:sample_rate=48000',
    '-map', '0:v', '-map', '1:a', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '128k', '-shortest', '-movflags', '+faststart', outFile]);
}

export { fileUrl };

export const card = (page, { title = 'Huddle<span>Space</span>', tag = '', sub = '', mark = '🏙️' } = {}) =>
  overlay(page, `<div class="card">${mark ? `<div class="mark">${mark}</div>` : ''}<div class="logo">${title}</div>${tag ? `<div class="tag">${tag}</div>` : ''}${sub ? `<div class="sub">${sub}</div>` : ''}</div>`);

/** Putar kamera dengan menyeret kanvas pelan-pelan. */
export async function orbit(page, dx, ms = 2000, dy = 0) {
  const steps = Math.max(10, Math.round(ms / 40));
  const x0 = 800, y0 = 600;
  await page.mouse.move(x0, y0);
  await page.mouse.down();
  for (let i = 1; i <= steps; i++) { await page.mouse.move(x0 + (dx * i) / steps, y0 + (dy * i) / steps); await sleep(ms / steps); }
  await page.mouse.up();
}

/** Zoom kamera: n > 0 menjauh, n < 0 mendekat. */
export async function zoom(page, n) {
  await page.mouse.move(800, 600);
  for (let i = 0; i < Math.abs(n); i++) { await page.mouse.wheel(0, n > 0 ? 120 : -120); await sleep(60); }
}

export async function click(page, text, sel = 'button') {
  await page.locator(sel, { hasText: text }).first().click();
}

/** Matikan mic/kamera bila sedang menyala (cek status tombol toolbar). */
export async function mediaOff(page) {
  for (const k of ['Mic', 'Kamera']) {
    const on = await page.locator('button.tool', { hasText: k }).first().evaluate((b) => b.classList.contains('active'));
    if (on) await page.keyboard.press(k === 'Mic' ? 'KeyM' : 'KeyV');
  }
}

/** Render ulang klip dari frame tersimpan (list.txt) tanpa merekam ulang. */
export function rerender(outDir, name, secs) {
  const list = resolve(outDir, 'frames', name, 'list.txt');
  const outFile = resolve(outDir, 'clips', `${name}.mp4`);
  execFileSync(FFMPEG, ['-loglevel', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', list,
    '-vf', `scale=1920:1080:flags=lanczos:in_range=pc:out_range=tv,fps=30,tpad=stop_mode=clone:stop_duration=${secs},trim=duration=${secs},setpts=PTS-STARTPTS,format=yuv420p`,
    '-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-r', '30', '-pix_fmt', 'yuv420p', '-color_range', 'tv', '-an', outFile]);
  return outFile;
}

/** Label langkah tanpa innerHTML/CSS sisipan (untuk halaman peringatan sertifikat yang memakai Trusted Types). */
export async function stepDom(page, title, sub = '') {
  await page.evaluate(({ title, sub }) => {
    const old = document.getElementById('hs-ovd'); if (old) old.remove();
    const box = document.createElement('div'); box.id = 'hs-ovd';
    Object.assign(box.style, { position: 'fixed', left: '50%', top: '92px', transform: 'translateX(-50%)', padding: '14px 28px', borderRadius: '16px',
      background: 'rgba(27,20,38,.92)', color: '#f7ecd9', border: '2px solid rgba(214,165,78,.75)', boxShadow: '0 10px 40px rgba(0,0,0,.35)',
      textAlign: 'center', fontFamily: "'Segoe UI', system-ui, sans-serif", zIndex: '99999', pointerEvents: 'none' });
    const b = document.createElement('div'); b.textContent = title; Object.assign(b.style, { fontSize: '34px', fontWeight: '700' });
    box.appendChild(b);
    if (sub) { const s = document.createElement('div'); s.textContent = sub; Object.assign(s.style, { fontSize: '22px', color: '#e8c27a', marginTop: '4px' }); box.appendChild(s); }
    document.body.appendChild(box);
  }, { title, sub });
}
