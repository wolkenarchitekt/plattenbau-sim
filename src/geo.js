// 2D helpers for map geometry in the x/z plane (metres).

export function pointInPolygon(x, z, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, zi] = poly[i], [xj, zj] = poly[j];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

export function polygonArea(poly) {
  let a = 0;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) a += poly[j][0] * poly[i][1] - poly[i][0] * poly[j][1];
  return a / 2;
}

export function centroid(poly) {
  let x = 0, z = 0;
  for (const p of poly) { x += p[0]; z += p[1]; }
  return [x / poly.length, z / poly.length];
}

export function bbox(pts) {
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (const [x, z] of pts) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
  return { x0, x1, z0, z1 };
}

/** Flat [x0,z0,x1,z1,...] -> [[x,z],...] */
export const pairs = (flat) => {
  const out = [];
  for (let i = 0; i < flat.length; i += 2) out.push([flat[i], flat[i + 1]]);
  return out;
};

/** Drop duplicate points, tiny edges and nearly collinear vertices. */
export function cleanPolygon(poly, minEdge = 0.6, maxAngleDeg = 6) {
  let pts = poly.slice();
  const cosMin = Math.cos((maxAngleDeg * Math.PI) / 180);
  let changed = true;
  while (changed && pts.length > 3) {
    changed = false;
    for (let i = 0; i < pts.length && pts.length > 3; i++) {
      const a = pts[(i - 1 + pts.length) % pts.length], b = pts[i], c = pts[(i + 1) % pts.length];
      const d1 = Math.hypot(b[0] - a[0], b[1] - a[1]), d2 = Math.hypot(c[0] - b[0], c[1] - b[1]);
      if (d1 < minEdge) { pts.splice(i, 1); changed = true; break; }
      const dot = ((b[0] - a[0]) * (c[0] - b[0]) + (b[1] - a[1]) * (c[1] - b[1])) / (d1 * d2 || 1);
      if (dot > cosMin) { pts.splice(i, 1); changed = true; break; }
    }
  }
  return pts;
}

/** Minimum-area bounding rectangle: centre, length (long side), width, and the long axis direction. */
export function minRect(pts) {
  const P = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower = [], upper = [];
  for (const p of P) { while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop(); lower.push(p); }
  for (const p of P.slice().reverse()) { while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop(); upper.push(p); }
  const hull = lower.slice(0, -1).concat(upper.slice(0, -1));
  let best = null;
  for (let i = 0; i < hull.length; i++) {
    const a = hull[i], b = hull[(i + 1) % hull.length];
    const ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
    const c = Math.cos(ang), s = Math.sin(ang);
    let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
    for (const [x, z] of hull) {
      const u = x * c + z * s, v = -x * s + z * c;
      u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v);
    }
    const area = (u1 - u0) * (v1 - v0);
    if (!best || area < best.area) best = { area, u0, u1, v0, v1, c, s };
  }
  if (!best) return { cx: pts[0][0], cz: pts[0][1], len: 0, wid: 0, dirX: 1, dirZ: 0, ang: 0 };
  const { u0, u1, v0, v1, c, s } = best;
  const cu = (u0 + u1) / 2, cv = (v0 + v1) / 2;
  const cx = cu * c - cv * s, cz = cu * s + cv * c;
  const lu = u1 - u0, lv = v1 - v0;
  // report the long side as "len" and its direction
  if (lu >= lv) return { cx, cz, len: lu, wid: lv, dirX: c, dirZ: s, ang: Math.atan2(s, c) };
  return { cx, cz, len: lv, wid: lu, dirX: -s, dirZ: c, ang: Math.atan2(c, -s) };
}

export function distToSegment(x, z, ax, az, bx, bz) {
  const dx = bx - ax, dz = bz - az;
  const l2 = dx * dx + dz * dz || 1e-9;
  const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l2));
  return Math.hypot(x - (ax + dx * t), z - (az + dz * t));
}

export function distToPolyline(x, z, pts) {
  let d = Infinity;
  for (let i = 0; i < pts.length - 1; i++) d = Math.min(d, distToSegment(x, z, pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1]));
  return d;
}

export function polylineLength(pts) {
  let l = 0;
  for (let i = 0; i < pts.length - 1; i++) l += Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]);
  return l;
}

/**
 * A polyline you can sample by distance: point, tangent. Used for vehicles on roads and rails.
 */
export class Path {
  constructor(pts) {
    this.pts = pts;
    this.cum = [0];
    for (let i = 1; i < pts.length; i++) this.cum.push(this.cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
    this.length = this.cum[this.cum.length - 1];
  }
  locate(s) {
    s = Math.max(0, Math.min(this.length, s));
    let lo = 0, hi = this.cum.length - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (this.cum[m] <= s) lo = m; else hi = m; }
    const seg = Math.max(1e-6, this.cum[lo + 1] - this.cum[lo]);
    return { i: lo, t: (s - this.cum[lo]) / seg };
  }
  point(s, offset = 0) {
    const { i, t } = this.locate(s);
    const a = this.pts[i], b = this.pts[i + 1] ?? a;
    const dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz) || 1;
    // offset to the right of the direction of travel (x east, z south: right of east is south)
    return [a[0] + dx * t - (dz / l) * offset, a[1] + dz * t + (dx / l) * offset];
  }
  tangent(s) {
    const { i } = this.locate(s);
    const a = this.pts[i], b = this.pts[i + 1] ?? this.pts[i];
    const dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz) || 1;
    return [dx / l, dz / l];
  }
  /** Arc length of the closest point on the path to (x, z). */
  project(x, z) {
    let best = Infinity, bs = 0;
    for (let i = 0; i < this.pts.length - 1; i++) {
      const [ax, az] = this.pts[i], [bx, bz] = this.pts[i + 1];
      const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz || 1e-9;
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l2));
      const d = Math.hypot(x - (ax + dx * t), z - (az + dz * t));
      if (d < best) { best = d; bs = this.cum[i] + t * Math.sqrt(l2); }
    }
    return { s: bs, d: best };
  }
}

/**
 * Join line strings that share end points into long chains (for tram tracks and roads).
 * Keeps going straight at junctions. Returns arrays of points.
 */
export function chainLines(lines, snap = 0.6) {
  const key = (p) => Math.round(p[0] / snap) + ',' + Math.round(p[1] / snap);
  const ends = new Map();
  lines.forEach((l, i) => {
    for (const [p, end] of [[l[0], 0], [l[l.length - 1], 1]]) {
      const k = key(p);
      if (!ends.has(k)) ends.set(k, []);
      ends.get(k).push({ i, end });
    }
  });
  const used = new Set();
  const chains = [];
  const dirAt = (l, end) => {
    const a = end ? l[l.length - 2] : l[1], b = end ? l[l.length - 1] : l[0];
    const dx = b[0] - a[0], dz = b[1] - a[1], n = Math.hypot(dx, dz) || 1;
    return [dx / n, dz / n]; // pointing out of the line at that end
  };
  // start at dead ends first so chains are as long as possible
  const order = lines.map((l, i) => i).sort((a, b) => {
    const deg = (i) => Math.min(ends.get(key(lines[i][0])).length, ends.get(key(lines[i][lines[i].length - 1])).length);
    return deg(a) - deg(b);
  });
  for (const start of order) {
    if (used.has(start)) continue;
    used.add(start);
    let chain = lines[start].slice();
    for (const forward of [true, false]) {
      for (;;) {
        const tip = forward ? chain[chain.length - 1] : chain[0];
        const outDir = forward ? dirAt(chain, 1) : dirAt(chain, 0);
        const cands = (ends.get(key(tip)) || []).filter((c) => !used.has(c.i));
        if (!cands.length) break;
        let best = null, bd = -2;
        for (const c of cands) {
          const l = lines[c.i];
          const into = dirAt(l, c.end); // pointing out of the candidate at the joint
          const d = -(into[0] * outDir[0] + into[1] * outDir[1]);
          if (d > bd) { bd = d; best = c; }
        }
        if (bd < 0.5) break;
        used.add(best.i);
        let l = lines[best.i].slice();
        if (forward) { if (best.end === 1) l.reverse(); chain = chain.concat(l.slice(1)); }
        else { if (best.end === 0) l.reverse(); chain = l.slice(0, -1).concat(chain); }
      }
    }
    chains.push(chain);
  }
  return chains;
}
