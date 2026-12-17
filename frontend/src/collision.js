// Tabrakan AABB (lingkaran avatar vs persegi) dengan sliding, plus pencarian jalur
// grid A* untuk klik-untuk-jalan. Penghalang sama dengan yang divalidasi server:
// dinding (termasuk kaca), furnitur padat, dan meja tertutup milik orang lain.

const EPS = 1e-4;

function overlapsCircle(r, x, z, rad) {
  return x > r.x - rad && x < r.x + r.w + rad && z > r.z - rad && z < r.z + r.d + rad;
}

export function inRect(r, x, z) {
  return x >= r.x && x < r.x + r.w && z >= r.z && z < r.z + r.d;
}

/** Apakah posisi (lingkaran radius rad) menabrak sesuatu. */
export function blockedAt(solids, x, z, rad, bounds) {
  if (bounds && (x < rad || z < rad || x > bounds.w - rad || z > bounds.d - rad)) return true;
  for (const r of solids) if (overlapsCircle(r, x, z, rad)) return true;
  return false;
}

/**
 * Gerakkan (x,z) sejauh (dx,dz) dengan sliding per sumbu. Langkah besar dipecah
 * supaya tidak menembus dinding tipis.
 */
export function moveWithCollision(x, z, dx, dz, rad, solids, bounds) {
  const len = Math.hypot(dx, dz);
  const steps = Math.max(1, Math.ceil(len / 0.08));
  const sx = dx / steps, sz = dz / steps;
  for (let i = 0; i < steps; i++) {
    // Penghalang yang sudah tumpang tindih di awal (mis. meja baru ditutup saat kita
    // di tepinya) diabaikan supaya pemain bisa keluar, bukan terlempar melewatinya.
    const active = solids.filter((r) => !overlapsCircle(r, x, z, rad));
    // Sumbu X
    let nx = x + sx;
    for (const r of active) {
      if (overlapsCircle(r, nx, z, rad)) nx = sx > 0 ? r.x - rad - EPS : r.x + r.w + rad + EPS;
    }
    if (bounds) nx = Math.min(Math.max(nx, rad), bounds.w - rad);
    // Jika koreksi malah menabrak benda lain, batalkan gerak sumbu ini.
    if (active.some((r) => overlapsCircle(r, nx, z, rad))) nx = x;
    x = nx;
    // Sumbu Z
    let nz = z + sz;
    for (const r of active) {
      if (overlapsCircle(r, x, nz, rad)) nz = sz > 0 ? r.z - rad - EPS : r.z + r.d + rad + EPS;
    }
    if (bounds) nz = Math.min(Math.max(nz, rad), bounds.d - rad);
    if (active.some((r) => overlapsCircle(r, x, nz, rad))) nz = z;
    z = nz;
  }
  return [x, z];
}

// ---------- Grid A* ----------

const CELL = 0.25;

export class NavGrid {
  constructor(bounds, solids, rad) {
    this.cols = Math.ceil(bounds.w / CELL);
    this.rows = Math.ceil(bounds.d / CELL);
    this.bounds = bounds;
    this.solids = solids;
    this.rad = rad;
    this.block = new Uint8Array(this.cols * this.rows);
    const pad = rad + 0.04;
    // Rasterisasi tiap persegi (diperluas radius) ke sel grid.
    for (const r of solids) {
      const c0 = Math.max(0, Math.floor((r.x - pad) / CELL));
      const c1 = Math.min(this.cols - 1, Math.floor((r.x + r.w + pad) / CELL));
      const r0 = Math.max(0, Math.floor((r.z - pad) / CELL));
      const r1 = Math.min(this.rows - 1, Math.floor((r.z + r.d + pad) / CELL));
      for (let j = r0; j <= r1; j++) {
        for (let i = c0; i <= c1; i++) {
          const cx = (i + 0.5) * CELL, cz = (j + 0.5) * CELL;
          if (overlapsCircle(r, cx, cz, pad)) this.block[j * this.cols + i] = 1;
        }
      }
    }
    for (let i = 0; i < this.cols; i++) { this.block[i] = 1; this.block[(this.rows - 1) * this.cols + i] = 1; }
    for (let j = 0; j < this.rows; j++) { this.block[j * this.cols] = 1; this.block[j * this.cols + this.cols - 1] = 1; }
  }

  cellOf(x, z) {
    return [Math.min(this.cols - 1, Math.max(0, Math.floor(x / CELL))), Math.min(this.rows - 1, Math.max(0, Math.floor(z / CELL)))];
  }

  free(i, j) {
    return i >= 0 && j >= 0 && i < this.cols && j < this.rows && !this.block[j * this.cols + i];
  }

  /** Garis pandang bebas antara dua titik (untuk merapikan jalur). */
  clearLine(ax, az, bx, bz) {
    const d = Math.hypot(bx - ax, bz - az);
    const n = Math.ceil(d / 0.1);
    for (let k = 0; k <= n; k++) {
      const t = n ? k / n : 0;
      if (blockedAt(this.solids, ax + (bx - ax) * t, az + (bz - az) * t, this.rad + 0.02, this.bounds)) return false;
    }
    return true;
  }

  /**
   * Seperti `find`, tetapi bila tujuan ada di dalam penghalang atau tidak
   * terjangkau (mis. di atas meja, di balik dinding, di ruangan terkunci),
   * berjalan ke titik terjangkau yang paling dekat dengan tujuan, yaitu sisi
   * penghalang terdekat. Hasil: { path, x, z, exact }, atau null bila tidak ada
   * titik terjangkau yang lebih dekat dari posisi sekarang.
   */
  findNear(sx, sz, tx, tz) {
    const direct = this.find(sx, sz, tx, tz);
    if (direct) return { path: direct, x: tx, z: tz, exact: true };
    // Telusuri semua sel bebas yang terjangkau dari posisi sekarang (aturan
    // langkah sama dengan A*: tanpa memotong sudut), ambil yang terdekat ke tujuan.
    const C = this.cols;
    const [si, sj] = this.cellOf(sx, sz);
    const start = sj * C + si;
    const seen = new Uint8Array(C * this.rows);
    const queue = new Int32Array(C * this.rows);
    let head = 0, tail = 0;
    queue[tail++] = start;
    seen[start] = 1;
    const distTo = (c) => Math.hypot(((c % C) + 0.5) * CELL - tx, (((c / C) | 0) + 0.5) * CELL - tz);
    let best = -1, bestD = Math.hypot(sx - tx, sz - tz) - CELL; // harus lebih dekat dari posisi sekarang
    const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
    while (head < tail) {
      const cur = queue[head++];
      const ci = cur % C, cj = (cur / C) | 0;
      if (cur !== start) {
        const d = distTo(cur);
        if (d < bestD) { bestD = d; best = cur; }
      }
      for (const [di, dj] of dirs) {
        const ni = ci + di, nj = cj + dj;
        if (!this.free(ni, nj)) continue;
        if (di && dj && (!this.free(ci + di, cj) || !this.free(ci, cj + dj))) continue;
        const n = nj * C + ni;
        if (seen[n]) continue;
        seen[n] = 1;
        queue[tail++] = n;
      }
    }
    if (best < 0) return null;
    const bx = ((best % C) + 0.5) * CELL, bz = (((best / C) | 0) + 0.5) * CELL;
    const path = this.find(sx, sz, bx, bz);
    return path ? { path, x: bx, z: bz, exact: false } : null;
  }

  /** Jalur dari (sx,sz) ke (tx,tz) sebagai daftar titik, atau null bila tidak terjangkau. */
  find(sx, sz, tx, tz, maxIter = 80000) {
    const [si, sj] = this.cellOf(sx, sz);
    const [ti, tj] = this.cellOf(tx, tz);
    if (!this.free(ti, tj)) return null;
    const C = this.cols;
    const start = sj * C + si, goal = tj * C + ti;
    const g = new Float32Array(C * this.rows).fill(Infinity);
    const came = new Int32Array(C * this.rows).fill(-1);
    const closed = new Uint8Array(C * this.rows);
    const heap = new MinHeap();
    const hfn = (i, j) => {
      const dx = Math.abs(i - ti), dz = Math.abs(j - tj);
      return (dx + dz) + (Math.SQRT2 - 2) * Math.min(dx, dz);
    };
    g[start] = 0;
    heap.push(start, hfn(si, sj));
    let iter = 0;
    const dirs = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, Math.SQRT2], [1, -1, Math.SQRT2], [-1, 1, Math.SQRT2], [-1, -1, Math.SQRT2]];
    while (heap.size && iter++ < maxIter) {
      const cur = heap.pop();
      if (cur === goal) break;
      if (closed[cur]) continue;
      closed[cur] = 1;
      const ci = cur % C, cj = (cur / C) | 0;
      for (const [di, dj, cost] of dirs) {
        const ni = ci + di, nj = cj + dj;
        if (!this.free(ni, nj)) continue;
        if (di && dj && (!this.free(ci + di, cj) || !this.free(ci, cj + dj))) continue; // jangan potong sudut
        const n = nj * C + ni;
        const ng = g[cur] + cost;
        if (ng < g[n]) {
          g[n] = ng;
          came[n] = cur;
          heap.push(n, ng + hfn(ni, nj));
        }
      }
    }
    if (came[goal] === -1 && goal !== start) return null;
    const cells = [];
    for (let c = goal; c !== -1 && c !== start; c = came[c]) cells.push(c);
    cells.reverse();
    const pts = cells.map((c) => [((c % C) + 0.5) * CELL, (((c / C) | 0) + 0.5) * CELL]);
    pts.push([tx, tz]);
    // String-pulling: lompati titik yang bisa dicapai lurus.
    const out = [];
    let ax = sx, az = sz, k = 0;
    while (k < pts.length) {
      let far = k;
      for (let m = pts.length - 1; m > k; m--) {
        if (this.clearLine(ax, az, pts[m][0], pts[m][1])) { far = m; break; }
      }
      out.push(pts[far]);
      [ax, az] = pts[far];
      k = far + 1;
    }
    return out;
  }
}

class MinHeap {
  constructor() { this.k = []; this.p = []; }
  get size() { return this.k.length; }
  push(key, pri) {
    const k = this.k, p = this.p;
    k.push(key); p.push(pri);
    let i = k.length - 1;
    while (i > 0) {
      const par = (i - 1) >> 1;
      if (p[par] <= p[i]) break;
      [k[par], k[i]] = [k[i], k[par]]; [p[par], p[i]] = [p[i], p[par]];
      i = par;
    }
  }
  pop() {
    const k = this.k, p = this.p;
    const top = k[0];
    const lk = k.pop(), lp = p.pop();
    if (k.length) {
      k[0] = lk; p[0] = lp;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1;
        let m = i;
        if (l < k.length && p[l] < p[m]) m = l;
        if (r < k.length && p[r] < p[m]) m = r;
        if (m === i) break;
        [k[m], k[i]] = [k[i], k[m]]; [p[m], p[i]] = [p[i], p[m]];
        i = m;
      }
    }
    return top;
  }
}
