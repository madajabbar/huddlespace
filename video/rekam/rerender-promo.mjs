import * as L from './lib.mjs';
import { join } from 'node:path';
const D = { P1: 5, P2: 8, P3: 8, P4: 8, P5: 8, P6: 7, P7: 7, P8: 8, P9: 7, P10: 7, P11: 7 };
for (const [k, v] of Object.entries(D)) L.rerender('out/promo', k, v);
L.assemble(Object.keys(D).map((k) => join(process.cwd(), 'out/promo/clips', `${k}.mp4`)), 'out/promo-huddlespace.mp4', 'out/promo');
console.log('ok');
