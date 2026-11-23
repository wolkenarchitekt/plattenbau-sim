// Small math + noise toolkit shared by the procedural generators.

export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
export const lerp = (a, b, t) => a + (b - a) * t;
export const smoothstep = (a, b, x) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

export function mulberry32(a) {
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class Rng {
  constructor(seed = 1) { this._f = mulberry32(seed >>> 0); }
  next() { return this._f(); }
  range(a, b) { return a + (b - a) * this._f(); }
  int(a, b) { return Math.floor(a + (b - a + 1) * this._f()); } // inclusive
  pick(arr) { return arr[Math.floor(this._f() * arr.length) % arr.length]; }
  chance(p) { return this._f() < p; }
  sign() { return this._f() < 0.5 ? -1 : 1; }
  /** Pick from [[weight, value], ...] */
  weighted(list) {
    let total = 0;
    for (const [w] of list) total += w;
    let r = this._f() * total;
    for (const [w, v] of list) { if ((r -= w) <= 0) return v; }
    return list[list.length - 1][1];
  }
}

function hash2(ix, iy, seed) {
  let h = (Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed, 982451653)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** Tileable 2D value noise. Coordinates are in lattice cells; px/py give the wrap period. */
export class TileNoise {
  constructor(seed = 1) { this.seed = seed | 0; }
  noise(x, y, px, py) {
    const xi = Math.floor(x), yi = Math.floor(y);
    const xf = x - xi, yf = y - yi;
    const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
    const x0 = ((xi % px) + px) % px, x1 = (x0 + 1) % px;
    const y0 = ((yi % py) + py) % py, y1 = (y0 + 1) % py;
    const s = this.seed;
    const a = hash2(x0, y0, s), b = hash2(x1, y0, s), c = hash2(x0, y1, s), d = hash2(x1, y1, s);
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  }
  fbm(x, y, px, py, oct = 4, gain = 0.5) {
    let sum = 0, amp = 0.5, f = 1, norm = 0;
    for (let i = 0; i < oct; i++) {
      sum += amp * this.noise(x * f, y * f, px * f, py * f);
      norm += amp;
      amp *= gain;
      f *= 2;
    }
    return sum / norm;
  }
}

/** Fill a Float32Array (w*h) with tileable fBm in [0,1]. cx/cy = lattice cells across the texture. */
export function fbmField(w, h, cx, cy, oct, seed, gain = 0.5) {
  const n = new TileNoise(seed);
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const fy = (y / h) * cy;
    for (let x = 0; x < w; x++) out[y * w + x] = n.fbm((x / w) * cx, fy, cx, cy, oct, gain);
  }
  return out;
}

/** Stretch a field so its values span [0,1]. */
export function normalizeField(f) {
  let mn = Infinity, mx = -Infinity;
  for (let i = 0; i < f.length; i++) { if (f[i] < mn) mn = f[i]; if (f[i] > mx) mx = f[i]; }
  const k = 1 / Math.max(1e-6, mx - mn);
  for (let i = 0; i < f.length; i++) f[i] = (f[i] - mn) * k;
  return f;
}

export const yieldFrame = () => new Promise((r) => setTimeout(r, 0));
