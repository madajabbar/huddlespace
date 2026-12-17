import { chromium } from 'playwright-core';
import { readFileSync } from 'node:fs';
const b = await chromium.launch({ channel: 'msedge', headless: true });
const p = await b.newPage({ viewport: { width: 1920, height: 1080 } });
const mk = (bg, title, sub, badge) => `<!doctype html><html><body style="margin:0;width:1920px;height:1080px;overflow:hidden;font-family:'Segoe UI',sans-serif">
<div style="position:absolute;inset:0;background:url('data:image/png;base64,${readFileSync(bg).toString('base64')}') center/cover"></div>
<div style="position:absolute;inset:0;background:linear-gradient(90deg,rgba(27,20,38,.95) 0%,rgba(27,20,38,.85) 42%,rgba(27,20,38,.15) 75%)"></div>
<div style="position:absolute;left:110px;top:0;bottom:0;display:flex;flex-direction:column;justify-content:center;color:#f7ecd9;max-width:1000px">
<div style="display:inline-block;align-self:flex-start;padding:10px 26px;border-radius:40px;background:#ff7eb6;color:#1b1426;font-size:38px;font-weight:800;margin-bottom:34px">${badge}</div>
<div style="font-size:150px;font-weight:800;line-height:1">Huddle<span style="color:#ff7eb6;text-shadow:0 0 30px rgba(255,126,182,.7)">Space</span></div>
<div style="font-size:64px;font-weight:700;margin-top:30px;line-height:1.15">${title}</div>
<div style="font-size:40px;color:#e8c27a;margin-top:22px">${sub}</div></div></body></html>`;
for (const [bg, t, s, badge, out] of [
  ['out/bg-promo.png', 'Kantor kita,<br>versi 3D', 'Meja sendiri · meeting · game · boxing · toa', '▶ 1 menit', 'out/thumb-promo-huddlespace.png'],
  ['out/bg-tutorial.png', 'Cara pakai<br>langkah demi langkah', 'Daftar · bergerak · claim meja · mic & share · game', '📘 Tutorial 10 langkah', 'out/thumb-tutorial-huddlespace.png'],
]) {
  await p.setContent(mk(bg, t, s, badge));
  await p.waitForTimeout(500);
  await p.screenshot({ path: out });
}
await b.close();
