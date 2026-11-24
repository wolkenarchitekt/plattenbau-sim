import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// Street furniture and courtyard equipment, written into the shared GeoBatch.
// Every builder takes (ctx, x, z, ry, opts); ctx = { batch, M, colliders, details, signs }.

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const PAINT = {
  red: [0.62, 0.1, 0.07], yellow: [0.85, 0.62, 0.08], blue: [0.1, 0.25, 0.55], green: [0.18, 0.36, 0.2],
  grey: [0.42, 0.43, 0.42], white: [0.85, 0.85, 0.82], cream: [0.86, 0.78, 0.42], orange: [0.8, 0.36, 0.08],
};

function rodBetween(a, b, r, seg = 6) {
  const len = a.distanceTo(b);
  const g = new THREE.CylinderGeometry(r, r, len, seg, 1, true);
  g.translate(0, len / 2, 0);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), b.clone().sub(a).normalize()));
  g.translate(a.x, a.y, a.z);
  return g;
}

/** Place a local-space geometry at (x, y, z) rotated by ry. */
function put(ctx, mat, geo, x, y, z, ry, opts) {
  ctx.batch.place(mat, geo, x, y, z, 0, ry, 0, 1, 1, 1, opts);
}

function rot(x, z, ry) {
  const c = Math.cos(ry), s = Math.sin(ry);
  return [x * c + z * s, -x * s + z * c];
}

function circleCollider(ctx, x, z, r) { ctx.colliders.push({ x, z, r }); }

function rectCollider(ctx, x, z, w, d, ry = 0) {
  const [ax, az] = rot(w / 2, d / 2, ry), [bx, bz] = rot(w / 2, -d / 2, ry);
  const hx = Math.max(Math.abs(ax), Math.abs(bx)), hz = Math.max(Math.abs(az), Math.abs(bz));
  ctx.colliders.push({ x0: x - hx, x1: x + hx, z0: z - hz, z1: z + hz });
}

// ------------------------------------------------------------------------------- lighting

/** Tall steel mast with a curved arm and a flat luminaire (main road). Returns the lamp position. */
export function mastLamp(ctx, x, z, ry, { h = 9, arm = 2.0, sodium = true } = {}) {
  const { M } = ctx;
  const pole = new THREE.CylinderGeometry(0.06, 0.12, h, 8);
  pole.translate(0, h / 2, 0);
  put(ctx, M.galv, pole, x, 0, z, ry, { color: [0.78, 0.8, 0.78] });
  const curve = new THREE.CubicBezierCurve3(V(0, h - 0.6, 0), V(0, h + 0.25, 0), V(arm * 0.4, h + 0.45, 0), V(arm, h + 0.32, 0));
  put(ctx, M.galv, new THREE.TubeGeometry(curve, 10, 0.045, 6), x, 0, z, ry, { color: [0.78, 0.8, 0.78] });
  const head = new THREE.BoxGeometry(0.8, 0.15, 0.34);
  head.translate(arm + 0.3, h + 0.28, 0);
  put(ctx, M.metal, head, x, 0, z, ry, { color: [0.7, 0.72, 0.7] });
  const lens = new THREE.BoxGeometry(0.62, 0.04, 0.26);
  lens.translate(arm + 0.32, h + 0.19, 0);
  put(ctx, sodium ? M.sodium : M.lamp, lens, x, 0, z, ry, { cast: false });
  circleCollider(ctx, x, z, 0.16);
  const [lx, lz] = rot(arm + 0.32, 0, ry);
  const pos = V(x + lx, h + 0.12, z + lz);
  ctx.details.streetLamps.push({ pos, kind: sodium ? 'sodium' : 'white' });
  ctx.details.lightPools.push({ pos: V(pos.x, 0.03, pos.z), r: 9, kind: sodium ? 'sodium' : 'white' });
  return pos;
}

/** Mushroom-shaped path light ("Pilzleuchte"). */
export function pilzLamp(ctx, x, z) {
  const { M } = ctx;
  const pole = new THREE.CylinderGeometry(0.045, 0.06, 3.3, 8);
  pole.translate(0, 1.65, 0);
  put(ctx, M.paint, pole, x, 0, z, 0, { color: PAINT.green });
  const cap = new THREE.SphereGeometry(0.45, 14, 5, 0, Math.PI * 2, 0, Math.PI / 2);
  cap.scale(1, 0.42, 1);
  cap.translate(0, 3.42, 0);
  put(ctx, M.paint, cap, x, 0, z, 0, { color: PAINT.green });
  const disc = new THREE.CylinderGeometry(0.4, 0.4, 0.05, 14);
  disc.translate(0, 3.4, 0);
  put(ctx, M.lamp, disc, x, 0, z, 0, { cast: false });
  circleCollider(ctx, x, z, 0.1);
  ctx.details.streetLamps.push({ pos: V(x, 3.36, z), kind: 'white', small: true });
  ctx.details.lightPools.push({ pos: V(x, 0.06, z), r: 5, kind: 'white' });
}

// ------------------------------------------------------------------------------ furniture

export function bench(ctx, x, z, ry, { painted = false } = {}) {
  const { M } = ctx;
  for (const sx of [-0.75, 0.75]) {
    const f = new THREE.BoxGeometry(0.1, 0.44, 0.52);
    f.translate(sx, 0.22, 0);
    put(ctx, M.waschbeton, f, x, 0, z, ry, { color: [0.9, 0.9, 0.88], uv: 'world' });
    const back = new THREE.BoxGeometry(0.08, 0.5, 0.1);
    back.rotateX(-0.2);
    back.translate(sx, 0.66, -0.24);
    put(ctx, M.metal, back, x, 0, z, ry);
  }
  const col = painted ? [0.42, 0.62, 0.4] : [0.72, 0.56, 0.4];
  for (let k = 0; k < 3; k++) {
    const s = new THREE.BoxGeometry(1.9, 0.04, 0.12);
    s.translate(0, 0.46, -0.16 + k * 0.15);
    put(ctx, M.wood, s, x, 0, z, ry, { color: col, uv: 'world', uvScale: 1.5 });
  }
  for (let k = 0; k < 2; k++) {
    const s = new THREE.BoxGeometry(1.9, 0.12, 0.035);
    s.rotateX(-0.2);
    s.translate(0, 0.64 + k * 0.17, -0.26 - k * 0.035);
    put(ctx, M.wood, s, x, 0, z, ry, { color: col, uv: 'world', uvScale: 1.5 });
  }
  rectCollider(ctx, x, z, 1.95, 0.6, ry);
}

export function sandbox(ctx, x, z, w, d) {
  const { M, batch } = ctx;
  const t = 0.22, h = 0.38;
  batch.box(M.waschbeton, x, h / 2 - 0.05, z - d / 2, w + t, h + 0.1, t, { color: [0.92, 0.92, 0.9] });
  batch.box(M.waschbeton, x, h / 2 - 0.05, z + d / 2, w + t, h + 0.1, t, { color: [0.92, 0.92, 0.9] });
  batch.box(M.waschbeton, x - w / 2, h / 2 - 0.05, z, t, h + 0.1, d - t, { color: [0.92, 0.92, 0.9] });
  batch.box(M.waschbeton, x + w / 2, h / 2 - 0.05, z, t, h + 0.1, d - t, { color: [0.92, 0.92, 0.9] });
  batch.box(M.sand, x, 0.1, z, w - t, 0.2, d - t);
  ctx.ground.push({ x0: x - w / 2 - t / 2, x1: x + w / 2 + t / 2, z0: z - d / 2 - t / 2, z1: z + d / 2 + t / 2, y: 0.2 });
}

/** The rocket climbing frame every GDR playground seemed to have. */
export function rocket(ctx, x, z) {
  const { M } = ctx;
  const R = 1.05, top = 4.6;
  const parts = { red: [], yellow: [], blue: [], grey: [] };
  const ringCols = ['red', 'yellow', 'blue'];
  for (let i = 0; i < 8; i++) {
    const y = 0.55 + i * 0.58;
    if (y > top) break;
    const g = new THREE.TorusGeometry(R, 0.028, 5, 28);
    g.rotateX(Math.PI / 2);
    g.translate(0, y, 0);
    parts[ringCols[i % 3]].push(g);
  }
  const n = 6;
  for (let k = 0; k < n; k++) {
    const a = (k / n) * Math.PI * 2;
    const p0 = V(Math.cos(a) * R, 0, Math.sin(a) * R), p1 = V(Math.cos(a) * R, top, Math.sin(a) * R);
    parts.grey.push(rodBetween(p0, p1, 0.035));
    parts.red.push(rodBetween(p1, V(0, top + 1.9, 0), 0.03));
  }
  parts.red.push(rodBetween(V(0, top + 1.85, 0), V(0, top + 2.4, 0), 0.025));
  for (let k = 0; k < 3; k++) {
    const sh = new THREE.Shape();
    sh.moveTo(R, 0);
    sh.lineTo(R + 0.85, 0);
    sh.lineTo(R, 1.7);
    sh.closePath();
    const g = new THREE.ExtrudeGeometry(sh, { depth: 0.04, bevelEnabled: false });
    g.translate(0, 0, -0.02);
    g.rotateY((k / 3) * Math.PI * 2 + 0.5);
    parts.red.push(g);
  }
  for (const y of [1.71, 3.45]) {
    const g = new THREE.CylinderGeometry(R * 0.9, R * 0.9, 0.04, 16);
    g.translate(0, y, 0);
    parts.yellow.push(g);
  }
  for (const [k, list] of Object.entries(parts)) {
    for (const g of list) {
      if (g.attributes.uv) g.deleteAttribute('uv');
      put(ctx, M.paint, g, x, 0, z, 0, { color: PAINT[k] });
    }
  }
  circleCollider(ctx, x, z, R + 0.1);
}

export function swings(ctx, x, z, ry) {
  const { M } = ctx;
  const H = 2.3, half = 1.5;
  const col = { color: PAINT.blue };
  for (const sx of [-half, half]) {
    for (const sz of [-0.8, 0.8]) put(ctx, M.paint, rodBetween(V(sx, 0, sz), V(sx, H, 0), 0.04), x, 0, z, ry, col);
  }
  put(ctx, M.paint, rodBetween(V(-half - 0.1, H, 0), V(half + 0.1, H, 0), 0.05), x, 0, z, ry, col);
  for (const sx of [-0.6, 0.6]) {
    for (const cx of [-0.2, 0.2]) put(ctx, M.galv, rodBetween(V(sx + cx, 0.45, 0), V(sx + cx, H, 0), 0.008, 4), x, 0, z, ry);
    const seat = new THREE.BoxGeometry(0.48, 0.04, 0.2);
    seat.translate(sx, 0.45, 0);
    put(ctx, M.dark, seat, x, 0, z, ry);
  }
  for (const sx of [-half, half]) rectCollider(ctx, x + rot(sx, 0, ry)[0], z + rot(sx, 0, ry)[1], 0.3, 0.3);
}

export function seesaw(ctx, x, z, ry) {
  const { M } = ctx;
  const p = new THREE.BoxGeometry(0.3, 0.42, 0.3);
  p.translate(0, 0.21, 0);
  put(ctx, M.waschbeton, p, x, 0, z, ry, { uv: 'world' });
  const plank = new THREE.BoxGeometry(3.2, 0.06, 0.26);
  plank.rotateZ(0.16);
  plank.translate(0, 0.47, 0);
  put(ctx, M.wood, plank, x, 0, z, ry, { color: [0.85, 0.45, 0.25], uv: 'world' });
  for (const sx of [-1.2, 1.2]) {
    const hnd = new THREE.TorusGeometry(0.12, 0.018, 4, 10, Math.PI);
    hnd.rotateY(Math.PI / 2);
    hnd.translate(sx, 0.5 + sx * 0.16 + 0.04, 0);
    put(ctx, M.paint, hnd, x, 0, z, ry, { color: PAINT.yellow });
  }
  rectCollider(ctx, x, z, 3.2, 0.3, ry);
}

export function climbingArches(ctx, x, z, ry) {
  const { M } = ctx;
  for (let k = 0; k < 4; k++) {
    const g = new THREE.TorusGeometry(1.0, 0.03, 5, 16, Math.PI);
    g.translate(0, 0, (k - 1.5) * 0.45);
    put(ctx, M.paint, g, x, 0, z, ry, { color: k % 2 ? PAINT.yellow : PAINT.red });
  }
  for (const sx of [-1, 1]) put(ctx, M.paint, rodBetween(V(sx * 0.7, 0.7, -0.7), V(sx * 0.7, 0.7, 0.7), 0.025), x, 0, z, ry, { color: PAINT.grey });
  rectCollider(ctx, x, z, 2.1, 1.6, ry);
}

/** Carpet beating rack ("Teppichklopfstange") with a rug thrown over it. */
export function carpetRack(ctx, x, z, ry) {
  const { M } = ctx;
  const w = 1.35;
  for (const sx of [-w, w]) put(ctx, M.galv, rodBetween(V(sx, 0, 0), V(sx, 1.95, 0), 0.04), x, 0, z, ry);
  put(ctx, M.galv, rodBetween(V(-w, 1.9, 0), V(w, 1.9, 0), 0.03), x, 0, z, ry);
  put(ctx, M.galv, rodBetween(V(-w, 1.25, 0), V(w, 1.25, 0), 0.025), x, 0, z, ry);
  const rug = new THREE.PlaneGeometry(1.7, 1.25, 1, 1);
  for (const side of [-1, 1]) {
    const g = rug.clone();
    g.translate(0, -0.62, 0);
    g.rotateX(side * 0.12);
    g.translate(0, 1.93, side * 0.03);
    put(ctx, M.paint, g, x + rot(0.3, 0, ry)[0], 0, z + rot(0.3, 0, ry)[1], ry, { color: [0.45, 0.08, 0.06], cast: true });
  }
  rectCollider(ctx, x, z, 2.8, 0.2, ry);
}

/** Pair of T-shaped laundry poles with lines; returns line endpoints for hanging laundry. */
export function laundryPoles(ctx, x, z, ry, len = 6) {
  const { M } = ctx;
  for (const sx of [-len / 2, len / 2]) {
    put(ctx, M.galv, rodBetween(V(sx, 0, 0), V(sx, 2.1, 0), 0.04), x, 0, z, ry);
    put(ctx, M.galv, rodBetween(V(sx, 2.05, -0.65), V(sx, 2.05, 0.65), 0.03), x, 0, z, ry);
    circleCollider(ctx, x + rot(sx, 0, ry)[0], z + rot(sx, 0, ry)[1], 0.12);
  }
  const lines = [];
  for (let k = 0; k < 4; k++) {
    const lz = -0.55 + k * 0.37;
    put(ctx, M.galv, rodBetween(V(-len / 2, 2.03, lz), V(len / 2, 2.03, lz), 0.005, 3), x, 0, z, ry, { cast: false });
    lines.push(lz);
  }
  return lines;
}

export function binShelter(ctx, x, z, ry, rng) {
  const { M } = ctx;
  const W = 5.4, Dp = 1.6, H = 1.35;
  const wall = (sx, sz, wx, wz) => {
    const g = new THREE.BoxGeometry(wx, H, wz);
    g.translate(sx, H / 2, sz);
    put(ctx, M.waschbeton, g, x, 0, z, ry, { uv: 'world', color: [0.85, 0.85, 0.83] });
  };
  wall(0, -Dp / 2, W, 0.18);
  wall(-W / 2, 0, 0.18, Dp);
  wall(W / 2, 0, 0.18, Dp);
  const bins = mergeGeometries([
    new THREE.CylinderGeometry(0.33, 0.3, 0.95, 14).translate(0, 0.475, 0),
    new THREE.CylinderGeometry(0.36, 0.36, 0.05, 14).translate(0, 0.98, 0),
    new THREE.CylinderGeometry(0.05, 0.05, 0.06, 6).translate(0, 1.03, 0),
  ].map((g) => { g.deleteAttribute('uv'); return g; }));
  for (let k = 0; k < 6; k++) {
    if (rng.chance(0.15)) continue;
    put(ctx, M.galv, bins, x + rot(-2.2 + k * 0.88, 0.05, ry)[0], 0, z + rot(-2.2 + k * 0.88, 0.05, ry)[1], ry + rng.next(), { color: [0.75, 0.76, 0.74] });
  }
  rectCollider(ctx, x, z, W + 0.2, Dp + 0.2, ry);
}

export function hexPlanter(ctx, x, z, rng) {
  const { M } = ctx;
  const g = new THREE.CylinderGeometry(0.78, 0.72, 0.6, 6);
  g.translate(0, 0.3, 0);
  put(ctx, M.waschbeton, g, x, 0, z, rng.next(), { uv: 'world' });
  const soil = new THREE.CylinderGeometry(0.68, 0.68, 0.02, 6);
  soil.translate(0, 0.56, 0);
  put(ctx, M.dirt, soil, x, 0, z, 0, { uv: 'world', color: [0.6, 0.55, 0.5] });
  const cols = [[0.75, 0.1, 0.12], [0.85, 0.55, 0.1], [0.8, 0.35, 0.55], [0.85, 0.8, 0.2]];
  const c = rng.pick(cols);
  for (let k = 0; k < 16; k++) {
    const a = rng.next() * 6.28, r = Math.sqrt(rng.next()) * 0.55;
    const leaf = new THREE.IcosahedronGeometry(0.11, 0);
    leaf.translate(Math.cos(a) * r, 0.64, Math.sin(a) * r);
    put(ctx, M.paint, leaf, x, 0, z, 0, { color: [0.2, 0.35, 0.14] });
    if (k % 2) {
      const fl = new THREE.IcosahedronGeometry(0.06, 0);
      fl.translate(Math.cos(a) * r, 0.74, Math.sin(a) * r);
      put(ctx, M.paint, fl, x, 0, z, 0, { color: c });
    }
  }
  circleCollider(ctx, x, z, 0.8);
}

export function hedge(ctx, x0, z0, x1, z1, h = 0.95, w = 0.8) {
  const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
  const len = Math.hypot(x1 - x0, z1 - z0);
  const ry = Math.atan2(-(z1 - z0), x1 - x0);
  const g = new THREE.BoxGeometry(len, h, w, Math.max(1, Math.round(len / 2)), 2, 1);
  // a slightly lumpy top
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    if (p.getY(i) > 0) p.setY(i, p.getY(i) + Math.sin(p.getX(i) * 2.1 + cx) * 0.05);
  }
  g.translate(0, h / 2, 0);
  ctx.batch.place(ctx.M.hedge, g, cx, 0, cz, 0, ry, 0, 1, 1, 1, { uv: 'world', uvScale: 1 / 1.5 });
  rectCollider(ctx, cx, cz, len, w, ry);
}

export function phoneBooth(ctx, x, z, ry) {
  const { M, batch } = ctx;
  const col = { color: [0.9, 0.78, 0.28] };
  const W = 1.0, H = 2.3;
  for (const [sx, sz] of [[-W / 2, -W / 2], [W / 2, -W / 2], [-W / 2, W / 2], [W / 2, W / 2]]) {
    const g = new THREE.BoxGeometry(0.07, H, 0.07);
    g.translate(sx, H / 2, sz);
    put(ctx, M.paint, g, x, 0, z, ry, col);
  }
  const roof = new THREE.BoxGeometry(W + 0.1, 0.16, W + 0.1);
  roof.translate(0, H + 0.05, 0);
  put(ctx, M.paint, roof, x, 0, z, ry, col);
  const base = new THREE.BoxGeometry(W + 0.04, 0.32, W + 0.04);
  base.translate(0, 0.16, 0);
  put(ctx, M.paint, base, x, 0, z, ry, { color: PAINT.grey });
  for (const [sx, sz, a] of [[0, -W / 2, 0], [-W / 2, 0, Math.PI / 2], [W / 2, 0, Math.PI / 2], [0, W / 2, 0]]) {
    const g = new THREE.BoxGeometry(W - 0.06, H - 0.55, 0.02);
    g.rotateY(a);
    g.translate(sx, 0.32 + (H - 0.55) / 2, sz);
    put(ctx, M.glass, g, x, 0, z, ry);
  }
  const phone = new THREE.BoxGeometry(0.22, 0.32, 0.14);
  phone.translate(0, 1.4, -W / 2 + 0.1);
  put(ctx, M.dark, phone, x, 0, z, ry);
  const s = ctx.signs.get('telefon');
  for (const side of [1, -1]) {
    const [ox, oz] = rot(0, side * (W / 2 + 0.051), ry);
    ctx.signQuad(s, V(x + ox, H + 0.05, z + oz), ry + (side < 0 ? Math.PI : 0), 0.7, 0.13);
  }
  rectCollider(ctx, x, z, W + 0.1, W + 0.1, ry);
}

/** GDR stop sign: yellow disc with a green H. */
export function stopSign(ctx, x, z, ry, label = 'hstop') {
  const { M } = ctx;
  put(ctx, M.galv, rodBetween(V(0, 0, 0), V(0, 2.55, 0), 0.035), x, 0, z, ry);
  const s = ctx.signs.get(label);
  for (const side of [0, Math.PI]) {
    const [ox, oz] = rot(0, side ? -0.03 : 0.03, ry);
    ctx.signQuad(s, V(x + ox, 2.6, z + oz), ry + side, 0.5, 0.5);
  }
  const plate = ctx.signs.get('fahrplan');
  ctx.signQuad(plate, V(x + rot(0, 0.03, ry)[0], 1.7, z + rot(0, 0.03, ry)[1]), ry, 0.36, 0.5);
  circleCollider(ctx, x, z, 0.08);
}

export function tramShelter(ctx, x, z, ry) {
  const { M } = ctx;
  const L = 6, Dp = 1.6, H = 2.5;
  for (const sx of [-L / 2, L / 2]) for (const sz of [-Dp / 2, Dp / 2]) {
    const g = new THREE.BoxGeometry(0.08, H, 0.08);
    g.translate(sx, H / 2, sz);
    put(ctx, M.metal, g, x, 0, z, ry);
  }
  const roof = new THREE.BoxGeometry(L + 0.4, 0.1, Dp + 0.5);
  roof.translate(0, H + 0.05, 0);
  put(ctx, M.metal, roof, x, 0, z, ry, { color: [0.75, 0.75, 0.72] });
  const back = new THREE.BoxGeometry(L, H - 0.3, 0.02);
  back.translate(0, (H - 0.3) / 2 + 0.25, -Dp / 2);
  put(ctx, M.glass, back, x, 0, z, ry);
  for (const sx of [-L / 2, L / 2]) {
    const g = new THREE.BoxGeometry(0.02, H - 0.3, Dp);
    g.translate(sx, (H - 0.3) / 2 + 0.25, 0);
    put(ctx, M.glass, g, x, 0, z, ry);
  }
  const seat = new THREE.BoxGeometry(L - 1, 0.05, 0.4);
  seat.translate(0, 0.45, -Dp / 2 + 0.25);
  put(ctx, M.wood, seat, x, 0, z, ry, { uv: 'world', color: [0.7, 0.55, 0.4] });
  rectCollider(ctx, x + rot(0, -Dp / 2, ry)[0], z + rot(0, -Dp / 2, ry)[1], L, 0.2, ry);
}

export function litfass(ctx, x, z, ry) {
  const { M } = ctx;
  const s = ctx.signs.get('litfass');
  const g = new THREE.CylinderGeometry(0.62, 0.62, 2.4, 24, 1, true);
  const uv = g.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, s.u0 + uv.getX(i) * (s.u1 - s.u0), s.v0 + uv.getY(i) * (s.v1 - s.v0));
  g.translate(0, 1.55, 0);
  put(ctx, M.signs, g, x, 0, z, ry);
  const base = new THREE.CylinderGeometry(0.66, 0.7, 0.35, 24);
  base.translate(0, 0.17, 0);
  put(ctx, M.paint, base, x, 0, z, 0, { color: [0.16, 0.24, 0.18] });
  const dome = new THREE.SphereGeometry(0.68, 20, 6, 0, Math.PI * 2, 0, Math.PI / 2);
  dome.scale(1, 0.45, 1);
  dome.translate(0, 2.75, 0);
  put(ctx, M.paint, dome, x, 0, z, 0, { color: [0.16, 0.24, 0.18] });
  const ring = new THREE.CylinderGeometry(0.7, 0.7, 0.08, 24);
  ring.translate(0, 2.75, 0);
  put(ctx, M.paint, ring, x, 0, z, 0, { color: [0.16, 0.24, 0.18] });
  circleCollider(ctx, x, z, 0.72);
}

export function pingPong(ctx, x, z, ry) {
  const { M } = ctx;
  const top = new THREE.BoxGeometry(2.74, 0.08, 1.52);
  top.translate(0, 0.72, 0);
  put(ctx, M.concrete, top, x, 0, z, ry, { uv: 'world', color: [0.62, 0.7, 0.62] });
  for (const sx of [-0.9, 0.9]) {
    const leg = new THREE.BoxGeometry(0.18, 0.7, 1.1);
    leg.translate(sx, 0.35, 0);
    put(ctx, M.concrete, leg, x, 0, z, ry, { uv: 'world' });
  }
  const net = new THREE.BoxGeometry(0.03, 0.14, 1.6);
  net.translate(0, 0.83, 0);
  put(ctx, M.metal, net, x, 0, z, ry);
  rectCollider(ctx, x, z, 2.8, 1.6, ry);
}

// ------------------------------------------------------------------- instanced roof/loggia bits

/** TV aerial on a mast: thin flat strips instead of boxes (rendered double-sided). */
export function antennaGeometry() {
  const parts = [];
  parts.push(new THREE.CylinderGeometry(0.025, 0.03, 1, 4, 1, true).translate(0, 0.5, 0));
  for (const [y, len] of [[0.8, 1.7], [0.55, 1.3]]) {
    parts.push(new THREE.PlaneGeometry(len, 0.025).translate(len * 0.25, y, 0));
    for (let k = 0; k < 5; k++) {
      const el = 0.28 + (k === 0 ? 0.25 : 0) - k * 0.02;
      parts.push(new THREE.PlaneGeometry(0.014, el * 2).rotateX(-Math.PI / 2).translate(-len * 0.25 + (k / 4) * len, y, 0));
    }
  }
  for (const g of parts) { if (g.attributes.uv) g.deleteAttribute('uv'); }
  return mergeGeometries(parts.map((g) => (g.index ? g.toNonIndexed() : g)));
}

export function flowerBoxGeometry(rng) {
  const parts = [];
  const col = (g, c) => {
    if (g.index) g = g.toNonIndexed();
    const n = g.attributes.position.count, a = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) a.set(c, i * 3);
    g.setAttribute('color', new THREE.BufferAttribute(a, 3));
    if (g.attributes.uv) g.deleteAttribute('uv');
    return g;
  };
  parts.push(col(new THREE.BoxGeometry(1.0, 0.17, 0.19).translate(0, 0.085, 0), [0.55, 0.28, 0.16]));
  for (let k = 0; k < 4; k++) {
    const x = -0.36 + (k / 3) * 0.72 + (rng.next() - 0.5) * 0.06;
    parts.push(col(new THREE.OctahedronGeometry(0.15, 0).scale(1.1, 0.6, 0.7).translate(x, 0.22, 0), [0.18, 0.34, 0.12]));
    parts.push(col(new THREE.OctahedronGeometry(0.07, 0).translate(x + 0.04, 0.3, 0.02), k % 2 ? [0.78, 0.08, 0.08] : [0.85, 0.3, 0.5]));
  }
  return mergeGeometries(parts);
}

// ------------------------------------------------------------------------ small street items

/** Litter bin on a post. */
export function litterBin(ctx, x, z, ry) {
  const { M } = ctx;
  put(ctx, M.galv, rodBetween(V(0, 0, 0), V(0, 0.95, 0), 0.03, 5), x, 0, z, ry);
  const bin = new THREE.CylinderGeometry(0.2, 0.17, 0.5, 10, 1, true);
  bin.translate(0, 0.72, 0.2);
  put(ctx, M.paint, bin, x, 0, z, ry, { color: [0.3, 0.42, 0.3] });
  circleCollider(ctx, x, z, 0.12);
}

/** Row of bicycle hoops. */
export function bikeStand(ctx, x, z, ry, n = 4) {
  const g = new THREE.TorusGeometry(0.36, 0.02, 4, 10, Math.PI);
  g.deleteAttribute('uv');
  for (let i = 0; i < n; i++) put(ctx, ctx.M.galv, g, x + rot((i - (n - 1) / 2) * 0.8, 0, ry)[0], 0.05, z + rot((i - (n - 1) / 2) * 0.8, 0, ry)[1], ry + Math.PI / 2, { cast: false });
}

/** Yellow Deutsche Post letterbox on a post. */
export function postBox(ctx, x, z, ry) {
  const { M } = ctx;
  put(ctx, M.galv, rodBetween(V(0, 0, 0), V(0, 0.9, 0), 0.035, 6), x, 0, z, ry);
  const box = new THREE.BoxGeometry(0.42, 0.6, 0.3);
  box.translate(0, 1.15, 0);
  put(ctx, M.paint, box, x, 0, z, ry, { color: [0.88, 0.7, 0.08] });
  const lid = new THREE.CylinderGeometry(0.15, 0.15, 0.42, 10, 1, false, 0, Math.PI);
  lid.rotateZ(Math.PI / 2);
  lid.translate(0, 1.45, 0);
  put(ctx, M.paint, lid, x, 0, z, ry, { color: [0.88, 0.7, 0.08] });
  circleCollider(ctx, x, z, 0.25);
}

/** Bottle banks for the SERO collection. */
export function glassContainers(ctx, x, z, ry) {
  const { M } = ctx;
  const cols = [[0.25, 0.42, 0.28], [0.8, 0.8, 0.76], [0.45, 0.3, 0.2]];
  for (let i = 0; i < 3; i++) {
    const g = new THREE.CylinderGeometry(0.62, 0.7, 1.5, 12);
    g.translate((i - 1) * 1.55, 0.75, 0);
    put(ctx, M.paint, g, x, 0, z, ry, { color: cols[i] });
    const top = new THREE.SphereGeometry(0.62, 12, 4, 0, Math.PI * 2, 0, Math.PI / 2);
    top.scale(1, 0.45, 1);
    top.translate((i - 1) * 1.55, 1.5, 0);
    put(ctx, M.paint, top, x, 0, z, ry, { color: cols[i] });
  }
  rectCollider(ctx, x, z, 4.6, 1.4, ry);
}

/** Fence along a polyline: posts and a textured, alpha-tested infill. kind: 'picket' | 'mesh'. */
export function fenceRun(ctx, pts, kind = 'mesh', h = 1.3) {
  const { M, batch } = ctx;
  const mat = kind === 'picket' ? M.fencePicket : M.fenceMesh;
  for (let i = 0; i < pts.length - 1; i++) {
    const [ax, az] = pts[i], [bx, bz] = pts[i + 1];
    const len = Math.hypot(bx - ax, bz - az);
    if (len < 0.2) continue;
    const n = new THREE.Vector3(-(bz - az) / len, 0, (bx - ax) / len);
    const A = V(ax, 0.02, az), B = V(bx, 0.02, bz), C = V(bx, h, bz), D = V(ax, h, az);
    const rep = Math.max(1, Math.round(len / 2));
    batch.quad(mat, A, B, C, D, n, [0, 0, rep, 0, rep, 1, 0, 1], [1, 1, 1], { cast: true });
    const posts = Math.max(1, Math.round(len / 2.5));
    for (let k = 0; k <= posts; k++) {
      const t = k / posts;
      batch.box(kind === 'picket' ? M.wood : M.galv, ax + (bx - ax) * t, h / 2 + 0.03, az + (bz - az) * t, 0.07, h + 0.06, 0.07, { color: kind === 'picket' ? [0.5, 0.42, 0.34] : [0.8, 0.8, 0.8] });
    }
    ctx.colliders.push({ seg: [ax, az, bx, bz] });
  }
}

/** Low wall along a polyline. */
export function wallRun(ctx, pts, h = 1.0, mat = null, color = [0.85, 0.83, 0.8]) {
  const { M, batch } = ctx;
  for (let i = 0; i < pts.length - 1; i++) {
    const [ax, az] = pts[i], [bx, bz] = pts[i + 1];
    const len = Math.hypot(bx - ax, bz - az);
    if (len < 0.2) continue;
    batch.box(mat ?? M.concrete, (ax + bx) / 2, h / 2, (az + bz) / 2, len + 0.2, h, 0.24, { ry: Math.atan2(-(bz - az), bx - ax), color });
    ctx.colliders.push({ seg: [ax, az, bx, bz] });
  }
}
