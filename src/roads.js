import * as THREE from 'three';
import { distToPolyline, pairs } from './geo.js';

// Ribbon geometry for roads, paths, markings, kerbs and tram tracks along OSM polylines.

const UP = new THREE.Vector3(0, 1, 0);

export const DRIVABLE = new Set(['primary', 'primary_link', 'secondary', 'secondary_link', 'tertiary', 'tertiary_link', 'residential', 'unclassified', 'living_street', 'service']);
export const WALKWAYS = new Set(['footway', 'path', 'cycleway', 'steps', 'pedestrian', 'track', 'bridleway', 'platform']);

/** Carriageway width in metres from the OSM tags. */
export function roadWidth(r) {
  if (r.w && r.w > 2 && r.w < 30) return r.w;
  const lanes = r.l ?? (r.ow ? 1 : 2);
  switch (r.t) {
    case 'primary': case 'secondary': return Math.max(lanes, r.ow ? 2 : 2) * 3.4 + 0.6;
    case 'primary_link': case 'secondary_link': case 'tertiary_link': return 5;
    case 'tertiary': return 7;
    case 'residential': return 6;
    case 'unclassified': return 5.5;
    case 'living_street': return 5;
    case 'service': return r.svc === 'parking_aisle' ? 5.5 : r.svc === 'driveway' ? 3.2 : 4;
    case 'footway': return r.f === 'sidewalk' ? 2.4 : 2.0;
    case 'cycleway': return 1.8;
    case 'path': return 1.4;
    case 'steps': return 2.0;
    case 'pedestrian': return 4;
    case 'track': return 3;
    case 'platform': return 2.4;
    default: return 2;
  }
}

/** Left/right offset polylines with mitred joins. Returns { left, right } point arrays. */
export function offsets(pts, w) {
  const n = pts.length;
  const left = [], right = [];
  for (let i = 0; i < n; i++) {
    const p = pts[i];
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(n - 1, i + 1)];
    let n1, n2;
    const seg = (q0, q1) => {
      const dx = q1[0] - q0[0], dz = q1[1] - q0[1], l = Math.hypot(dx, dz) || 1;
      return [-dz / l, dx / l];
    };
    n1 = i > 0 ? seg(pts[i - 1], p) : seg(p, b);
    n2 = i < n - 1 ? seg(p, pts[i + 1]) : n1;
    let mx = n1[0] + n2[0], mz = n1[1] + n2[1];
    const ml = Math.hypot(mx, mz);
    if (ml < 1e-6) { mx = n1[0]; mz = n1[1]; } else { mx /= ml; mz /= ml; }
    const k = Math.min(3, 1 / Math.max(0.3, mx * n1[0] + mz * n1[1]));
    const h = (w / 2) * k;
    right.push([p[0] + mx * h, p[1] + mz * h]);
    left.push([p[0] - mx * h, p[1] - mz * h]);
  }
  return { left, right };
}

/**
 * Flat ribbon along pts. uv: 'world' (planar, per metre * scale) or 'along' (u across, v along).
 * color: [r,g,b]. Adds straight into the batch.
 */
export function ribbon(batch, mat, pts, w, y, { uv = 'along', scale = mat.userData.uvScale ?? 1, color = [1, 1, 1], cast = false } = {}) {
  if (pts.length < 2) return;
  const { left, right } = offsets(pts, w);
  let v = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const segLen = Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]);
    const L0 = left[i], R0 = right[i], L1 = left[i + 1], R1 = right[i + 1];
    const P = [new THREE.Vector3(L0[0], y, L0[1]), new THREE.Vector3(R0[0], y, R0[1]), new THREE.Vector3(R1[0], y, R1[1]), new THREE.Vector3(L1[0], y, L1[1])];
    let uvs;
    if (uv === 'world') uvs = P.flatMap((p) => [p.x * scale, -p.z * scale]);
    else uvs = [0, v * scale, w * scale, v * scale, w * scale, (v + segLen) * scale, 0, (v + segLen) * scale];
    batch.quad(mat, P[0], P[1], P[2], P[3], UP, uvs, color, { cast });
    v += segLen;
  }
}

/** Dashed line along a polyline (lane markings). */
export function dashes(batch, mat, pts, offset, y, dash = 3, gap = 6, w = 0.12) {
  let carry = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const [ax, az] = pts[i], [bx, bz] = pts[i + 1];
    const dx = bx - ax, dz = bz - az, l = Math.hypot(dx, dz);
    if (l < 0.01) continue;
    const ux = dx / l, uz = dz / l, nx = -uz, nz = ux;
    let s = carry;
    while (s < l) {
      const s1 = Math.min(l, s + dash);
      const p0 = [ax + ux * s + nx * offset, az + uz * s + nz * offset];
      const p1 = [ax + ux * s1 + nx * offset, az + uz * s1 + nz * offset];
      ribbon(batch, mat, [p0, p1], w, y, { uv: 'world', scale: 1 });
      s += dash + gap;
    }
    carry = s - l;
  }
}

/**
 * Kerb stones along the road edges: top and road-facing side as quads, skipped where the edge
 * runs through another carriageway (junctions) or past a pedestrian crossing.
 */
export function kerbs(batch, mat, pts, w, blocked, y = 0.02) {
  const { left, right } = offsets(pts, w);
  const H = 0.13, T = 0.16;
  for (const [edge, sgn] of [[left, -1], [right, 1]]) {
    for (let i = 0; i < edge.length - 1; i++) {
      const a = edge[i], b = edge[i + 1];
      const segL = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const n = Math.max(1, Math.ceil(segL / 2));
      for (let k = 0; k < n; k++) {
        const t0 = k / n, t1 = (k + 1) / n;
        const p0 = [a[0] + (b[0] - a[0]) * t0, a[1] + (b[1] - a[1]) * t0];
        const p1 = [a[0] + (b[0] - a[0]) * t1, a[1] + (b[1] - a[1]) * t1];
        const mx = (p0[0] + p1[0]) / 2, mz = (p0[1] + p1[1]) / 2;
        if (blocked(mx, mz)) continue;
        // outward normal (away from the road centre)
        const dx = p1[0] - p0[0], dz = p1[1] - p0[1], l = Math.hypot(dx, dz) || 1;
        const ox = (-dz / l) * sgn, oz = (dx / l) * sgn;
        const A = new THREE.Vector3(p0[0], y + H, p0[1]), B = new THREE.Vector3(p1[0], y + H, p1[1]);
        const C = new THREE.Vector3(p1[0] + ox * T, y + H, p1[1] + oz * T), D = new THREE.Vector3(p0[0] + ox * T, y + H, p0[1] + oz * T);
        batch.quad(mat, A, B, C, D, UP, [0, 0, 1, 0, 1, 0.1, 0, 0.1], [1.08, 1.08, 1.05], { cast: false });
        const A2 = new THREE.Vector3(p0[0], y - 0.02, p0[1]), B2 = new THREE.Vector3(p1[0], y - 0.02, p1[1]);
        batch.quad(mat, A2, B2, B, A, new THREE.Vector3(-ox, 0, -oz), [0, 0, 1, 0, 1, 0.1, 0, 0.1], [0.95, 0.95, 0.92], { cast: false });
      }
    }
  }
}

/** Zebra stripes across a road at a crossing point. */
export function zebra(batch, mat, x, z, dir, roadW, y) {
  const [ux, uz] = dir;
  const nx = -uz, nz = ux;
  for (let o = -roadW / 2 + 0.4; o < roadW / 2 - 0.3; o += 1.0) {
    const cx = x + nx * (o + 0.25), cz = z + nz * (o + 0.25);
    ribbon(batch, mat, [[cx - ux * 2, cz - uz * 2], [cx + ux * 2, cz + uz * 2]], 0.5, y, { uv: 'world', scale: 1 });
  }
}

/** Fill a polygon flat at height y with planar UVs. */
export function fillPolygon(batch, mat, poly, y, { color = [1, 1, 1], scale = mat.userData.uvScale ?? 1, cast = false } = {}) {
  if (poly.length < 3) return;
  const tris = THREE.ShapeUtils.triangulateShape(poly.map(([x, z]) => new THREE.Vector2(x, z)), []);
  const pos = [], uv = [], idx = [];
  for (const [x, z] of poly) { pos.push(x, y, z); uv.push(x * scale, -z * scale); }
  for (const t of tris) idx.push(t[0], t[1], t[2]);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  if (g.attributes.normal.getY(0) < 0) {
    const I = g.index.array;
    for (let i = 0; i < I.length; i += 3) { const t = I[i + 1]; I[i + 1] = I[i + 2]; I[i + 2] = t; }
    g.computeVertexNormals();
  }
  batch.add(mat, g, new THREE.Matrix4(), { color, cast });
}

/** Raised slab (platforms): filled top plus vertical edge faces. */
export function slab(batch, mat, edgeMat, poly, top, opts = {}) {
  fillPolygon(batch, mat, poly, top, opts);
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    const A = new THREE.Vector3(a[0], 0, a[1]), B = new THREE.Vector3(b[0], 0, b[1]);
    const C = new THREE.Vector3(b[0], top, b[1]), D = new THREE.Vector3(a[0], top, a[1]);
    const dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz) || 1;
    // both windings are tried by the batch; pick the outward one by the polygon orientation
    batch.quad(edgeMat, A, B, C, D, new THREE.Vector3(dz / l, 0, -dx / l), [0, 0, l, 0, l, top, 0, top], [1, 1, 1], { cast: false });
    batch.quad(edgeMat, A, B, C, D, new THREE.Vector3(-dz / l, 0, dx / l), [0, 0, l, 0, l, top, 0, top], [1, 1, 1], { cast: false });
  }
}

/** Tram track: ballast bed, two rails. Sleepers are returned as positions for instancing. */
export function track(batch, M, pts, { sleepers, withinDetail }) {
  ribbon(batch, M.ballast, pts, 2.9, 0.045, { uv: 'along', scale: 1 / 1.5, color: [0.66, 0.62, 0.57] });
  const gauge = 1.435 / 2 + 0.035;
  for (const off of [-gauge, gauge]) {
    const { left, right } = offsets(pts, off * 2);
    const line = off < 0 ? left : right;
    ribbon(batch, M.rail, line, 0.07, 0.19, { uv: 'world', scale: 1, color: [1.3, 1.25, 1.2] });
    // the inner web, so the rail has some height
    const { left: l2, right: r2 } = offsets(line, 0.07);
    for (const side of [l2, r2]) {
      for (let i = 0; i < side.length - 1; i++) {
        const a = side[i], b = side[i + 1];
        const A = new THREE.Vector3(a[0], 0.08, a[1]), B = new THREE.Vector3(b[0], 0.08, b[1]);
        const C = new THREE.Vector3(b[0], 0.19, b[1]), D = new THREE.Vector3(a[0], 0.19, a[1]);
        const dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz) || 1;
        const sgn = side === l2 ? -1 : 1;
        batch.quad(M.rail, A, B, C, D, new THREE.Vector3((-dz / l) * sgn, 0, (dx / l) * sgn), [0, 0, l, 0, l, 0.1, 0, 0.1], [0.8, 0.78, 0.75], { cast: false });
      }
    }
  }
  if (!sleepers) return;
  let carry = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const [ax, az] = pts[i], [bx, bz] = pts[i + 1];
    const dx = bx - ax, dz = bz - az, l = Math.hypot(dx, dz);
    let s = carry;
    while (s < l) {
      const x = ax + (dx / l) * s, z = az + (dz / l) * s;
      if (withinDetail(x, z)) sleepers.push([x, z, Math.atan2(-dz, dx)]);
      s += 0.65;
    }
    carry = s - l;
  }
}

export { pairs };
