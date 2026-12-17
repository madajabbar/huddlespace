import { chromium } from 'playwright-core';
const b = await chromium.launch({ channel: 'msedge', headless: true });
const p = await b.newPage({ viewport: { width: 640, height: 480 } });
await p.goto('file:///' + process.cwd().replace(/\\/g, '/') + '/assets/cam.html');
await p.screenshot({ path: 'assets/cam.png' });
await b.close();
