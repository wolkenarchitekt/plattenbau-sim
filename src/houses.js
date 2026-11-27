import * as THREE from 'three';
import { Rng } from './util.js';
import { Side, facadeKit } from './plattenbau.js';
import { minRect } from './geo.js';
import { WINDOW_TYPES } from './windows.js';

// Low buildings from the map: the old village and its 1930s settlement houses with plaster and
// tiled roofs, GDR garage rows, sheds, and single-storey shops ("Kaufhalle").

const UP = new THREE.Vector3(0, 1, 0);
const V = (x, y, z) => new THREE.Vector3(x, y, z);
const mul = (c, k) => [c[0] * k, c[1] * k, c[2] * k];

const PLASTER = [[0.86, 0.82, 0.74], [0.78, 0.74, 0.66], [0.84, 0.76, 0.6], [0.72, 0.7, 0.66], [0.88, 0.8, 0.72], [0.66, 0.6, 0.52], [0.8, 0.8, 0.78]];
const ROOFS = [[0.62, 0.26, 0.16], [0.52, 0.22, 0.14], [0.45, 0.3, 0.22], [0.42, 0.42, 0.42], [0.36, 0.34, 0.33], [0.58, 0.32, 0.2]];
const GARAGE_DOORS = [[0.36, 0.48, 0.36], [0.5, 0.52, 0.54], [0.45, 0.32, 0.22], [0.32, 0.4, 0.55], [0.62, 0.6, 0.55], [0.55, 0.26, 0.18]];

/** Four walls around the minimum rectangle of a footprint. */
function rectFrame(poly) {
  const r = minRect(poly);
  const ux = r.dirX, uz = r.dirZ; // long axis
  const vx = -uz, vz = ux;
  const c = (a, b) => [r.cx + ux * a + vx * b, r.cz + uz * a + vz * b];
  const L = r.len / 2, W = r.wid / 2;
  const corners = [c(-L, -W), c(L, -W), c(L, W), c(-L, W)];
  const walls = [];
  for (let i = 0; i < 4; i++) {
    const a = corners[i], b = corners[(i + 1) % 4];
    const mx = (a[0] + b[0]) / 2 - r.cx, mz = (a[1] + b[1]) / 2 - r.cz;
    const l = Math.hypot(mx, mz) || 1;
    walls.push({ a, b, len: Math.hypot(b[0] - a[0], b[1] - a[1]), nrm: [mx / l, mz / l], long: i % 2 === 0 });
  }
  return { r, corners, walls, ux, uz, vx, vz };
}

function wallSide(w) { return Side.fromEdge(w.a, w.b, w.nrm); }

function segColliders(ctx, corners, top) {
  for (let i = 0; i < corners.length; i++) {
    const a = corners[i], b = corners[(i + 1) % corners.length];
    ctx.colliders.push({ seg: [a[0], a[1], b[0], b[1]], top });
  }
}

/**
 * Register a roof you can land on when flying. Walls block up to a metre above the roof
 * (`rail`), so whoever stands on it doesn't walk off the edge.
 */
function solid(ctx, F, y, at, rail = 1) {
  for (const w of F.walls) ctx.colliders.push({ seg: [w.a[0], w.a[1], w.b[0], w.b[1]], top: y + rail });
  ctx.solids?.push({ poly: F.corners, y, at });
}

/**
 * Pitched-roof house. spec: { poly, levels, seed, flat, roof: 'gabled'|'hipped'|'flat', roadDist, material }
 */
export function buildHouse(ctx, spec) {
  const { batch, M, windows, details } = ctx;
  const rng = new Rng(spec.seed);
  const F = rectFrame(spec.poly);
  const { r } = F;
  if (r.len < 2.5 || r.wid < 2) return;
  const plaster = spec.tint ?? rng.pick(PLASTER);
  const wallMat = spec.material ?? M.plaster;
  const pal = { panel: plaster, plinth: [0.6, 0.58, 0.55] };
  const kit = facadeKit(ctx, rng, pal, spec.flat);
  batch.noCast = !!spec.flat;
  const levels = Math.max(1, Math.round(spec.levels ?? 1));
  const base = 0.45;
  const H = base + levels * 2.75;
  const roofType = spec.roof ?? (r.len < 4 || r.wid > 13 ? 'flat' : rng.chance(0.35) ? 'hipped' : 'gabled');
  const frameCol = rng.chance(0.6) ? new THREE.Color(0xeeeae0) : new THREE.Color(0x6a4c32);

  // the wall facing the street gets the door
  let doorWall = F.walls[0], best = Infinity;
  for (const w of F.walls) {
    const d = spec.roadDist((w.a[0] + w.b[0]) / 2 + w.nrm[0] * 8, (w.a[1] + w.b[1]) / 2 + w.nrm[1] * 8);
    if (d < best) { best = d; doorWall = w; }
  }

  for (const w of F.walls) {
    const side = wallSide(w);
    const L = w.len;
    batch.quad(M.waschbeton, side.p(0, -0.3, 0), side.p(L, -0.3, 0), side.p(L, base, 0), side.p(0, base, 0), side.N,
      [0, 0, L, 0, L, 0.6, 0, 0.6], [0.62, 0.6, 0.57]);
    for (let f = 0; f < levels; f++) {
      const v0 = base + f * 2.75;
      const holes = [];
      const n = Math.max(0, Math.floor((L - 0.8) / 2.6));
      const type = 'house';
      const t = WINDOW_TYPES[type];
      let doorU = -1;
      if (w === doorWall && f === 0) doorU = L > 4 ? L * (rng.chance(0.5) ? 0.3 : 0.7) : L / 2;
      for (let k = 0; k < n; k++) {
        const u = ((k + 0.5) * L) / n;
        if (doorU >= 0 && Math.abs(u - doorU) < 1.3) continue;
        holes.push({ x: u - t.w / 2, y: v0 + t.sill, w: t.w, h: t.h, depth: 0.12, type });
      }
      if (doorU >= 0) holes.push({ x: doorU - 0.5, y: v0 + 0.02, w: 1.0, h: 2.1, depth: 0.12, type: 'hdoor' });
      kit.panel(side, wallMat, 0, v0, L, 2.75, holes, { tint: plaster });
      for (const hl of holes) kit.addWindow(side, hl.type, hl, hl.type === 'hdoor' ? new THREE.Color(0x5a3e28) : frameCol, { streak: hl.type !== 'hdoor', sill: hl.type !== 'hdoor' });
      if (doorU >= 0) {
        kit.sideBox(side, M.concrete, doorU - 0.8, doorU + 0.8, -0.3, 0.18, -1.0, 0, { skip: 'ib', tint: [0.85, 0.85, 0.82] });
        details.entranceLamps.push(side.p(doorU + 0.75, 2.35, -0.1));
      }
    }
  }

  // ------------------------------------------------------------------ roof
  const roofCol = spec.roofTint ?? rng.pick(ROOFS);
  const o = 0.35;
  const { ux, uz, vx, vz } = F;
  const P = (a, b, y) => V(r.cx + ux * a + vx * b, y, r.cz + uz * a + vz * b);
  const L = r.len / 2, W = r.wid / 2;
  const sc = 1 / 1.2;
  if (roofType === 'flat') {
    batch.quad(M.roof, P(-L - 0.1, -W - 0.1, H + 0.12), P(L + 0.1, -W - 0.1, H + 0.12), P(L + 0.1, W + 0.1, H + 0.12), P(-L - 0.1, W + 0.1, H + 0.12), UP, [0, 0, 1, 0, 1, 1, 0, 1], [0.9, 0.9, 0.9]);
    for (const w of F.walls) kit.sideBox(wallSide(w), M.metal, -0.1, w.len + 0.1, H, H + 0.14, -0.1, 0.2, { skip: 'i', cast: true });
    solid(ctx, F, H + 0.12);
  } else {
    const pitch = THREE.MathUtils.degToRad(spec.pitch ?? 40);
    const ridge = H + W * Math.tan(pitch);
    const eave = H - o * Math.tan(pitch);
    const hip = roofType === 'hipped' ? Math.min(W, L * 0.9) : 0;
    const q = (a, b, c, d, n, uv) => batch.quad(M.rooftiles, a, b, c, d, n, uv, roofCol);
    for (const s of [-1, 1]) {
      const n = new THREE.Vector3(vx * s * Math.sin(pitch), Math.cos(pitch), vz * s * Math.sin(pitch)).normalize();
      const slope = (W + o) / Math.cos(pitch);
      q(P(-L - o, s * (W + o), eave), P(L + o, s * (W + o), eave), P(L - hip + (hip ? 0 : o), 0, ridge), P(-L + hip - (hip ? 0 : o), 0, ridge), n,
        [0, 0, (2 * L + 2 * o) * sc, 0, (2 * L + 2 * o) * sc, slope * sc, 0, slope * sc]);
      // soffit under the eaves
      batch.quad(M.wood, P(-L - o, s * (W + o), eave), P(L + o, s * (W + o), eave), P(L, s * W, H), P(-L, s * W, H), new THREE.Vector3(0, -1, 0), [0, 0, 1, 0, 1, 0.3, 0, 0.3], [0.45, 0.38, 0.3], { cast: false });
    }
    for (const s of [-1, 1]) {
      if (hip) {
        const n = new THREE.Vector3(ux * s * Math.sin(pitch), Math.cos(pitch), uz * s * Math.sin(pitch)).normalize();
        const a = P(s * (L + o), -(W + o), eave), b = P(s * (L + o), W + o, eave), c = P(s * (L - hip), 0, ridge);
        q(a, b, c, c, n, [0, 0, 2 * W * sc, 0, W * sc, W * sc, W * sc, W * sc]);
      } else {
        // plaster gable triangle and a barge board
        const side = wallSide(F.walls[s < 0 ? 3 : 1]);
        const gl = F.walls[s < 0 ? 3 : 1].len;
        const a = side.p(0, H, 0), b = side.p(gl, H, 0), c = side.p(gl / 2, ridge, 0);
        batch.quad(wallMat, a, b, c, c, side.N, [0, H * 0.5, gl * 0.5, H * 0.5, gl * 0.25, ridge * 0.5, gl * 0.25, ridge * 0.5], plaster);
        if (levels === 1 && gl > 5) {
          const t = WINDOW_TYPES.house;
          const hl = { x: gl / 2 - t.w / 2, y: H + 0.35, w: t.w, h: Math.min(t.h, (ridge - H) * 0.5), depth: 0.1 };
          if (ridge - H > 2.2) kit.addWindow(side, 'house', { ...hl, h: t.h }, frameCol, { streak: false, sill: false });
        }
      }
    }
    // chimney
    const cx = (rng.next() - 0.5) * L;
    batch.box(M.tiles, r.cx + ux * cx + vx * 0.4, ridge - 0.2, r.cz + uz * cx + vz * 0.4, 0.5, 1.6, 0.5, { color: [0.62, 0.3, 0.22], ry: Math.atan2(-uz, ux) });
    // roof surface height under a point: the two slopes, cut by the hip ends
    const tp = Math.tan(pitch), hipSlope = (ridge - eave) / (hip + o);
    solid(ctx, F, ridge, (x, z) => {
      const dx = x - r.cx, dz = z - r.cz;
      const a = Math.abs(dx * ux + dz * uz), b = Math.abs(dx * vx + dz * vz);
      let y = H + (W - b) * tp;
      if (hip) y = Math.min(y, eave + (L + o - a) * hipSlope);
      return Math.max(H, y);
    });
  }
  details.footprints.push(F.corners);
  batch.noCast = false;
}

/** Single garage or a row of them: flat roof, sheet-metal doors facing the access road. */
export function buildGarage(ctx, spec) {
  const { batch, M } = ctx;
  const rng = new Rng(spec.seed);
  const F = rectFrame(spec.poly);
  const { r } = F;
  if (r.len < 2) return;
  const H = 2.45;
  let doorWall = F.walls[1], best = Infinity;
  for (const w of F.walls) {
    const d = spec.roadDist((w.a[0] + w.b[0]) / 2 + w.nrm[0] * 5, (w.a[1] + w.b[1]) / 2 + w.nrm[1] * 5);
    if (d < best) { best = d; doorWall = w; }
  }
  const kit = facadeKit(ctx, rng, { panel: [0.8, 0.79, 0.76] }, true);
  for (const w of F.walls) {
    const side = wallSide(w);
    kit.panel(side, M.concrete, 0, -0.2, w.len, H + 0.2, [], { tint: [0.82, 0.8, 0.76] });
    if (w === doorWall) {
      const n = Math.max(1, Math.round(w.len / 3.0));
      const bw = w.len / n;
      for (let k = 0; k < n; k++) {
        const col = rng.pick(GARAGE_DOORS);
        kit.sideBox(side, M.ribbed, k * bw + 0.25, (k + 1) * bw - 0.25, 0, 2.05, -0.03, 0, { tint: col, skip: 'ib' });
      }
    }
  }
  solid(ctx, F, H + 0.12);
  const { ux, uz, vx, vz } = F;
  const P = (a, b, y) => V(r.cx + ux * a + vx * b, y, r.cz + uz * a + vz * b);
  const L = r.len / 2 + 0.15, W = r.wid / 2 + 0.15;
  batch.quad(M.roof, P(-L, -W, H + 0.1), P(L, -W, H + 0.1), P(L, W, H + 0.1), P(-L, W, H + 0.1), UP, [0, 0, 1, 0, 1, 1, 0, 1], [0.8, 0.8, 0.8]);
  for (const w of F.walls) kit.sideBox(wallSide(w), M.metal, -0.15, w.len + 0.15, H - 0.05, H + 0.12, -0.15, 0.1, { skip: 'i' });
}

/** Sheds, carports and other small outbuildings. */
export function buildShed(ctx, spec) {
  const { batch, M } = ctx;
  const F = rectFrame(spec.poly);
  const { r } = F;
  if (r.len < 1) return;
  const H = spec.carport ? 2.3 : 2.2;
  const ry = Math.atan2(-F.uz, F.ux);
  if (spec.carport) {
    for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      const x = r.cx + F.ux * a * (r.len / 2 - 0.1) + F.vx * b * (r.wid / 2 - 0.1);
      const z = r.cz + F.uz * a * (r.len / 2 - 0.1) + F.vz * b * (r.wid / 2 - 0.1);
      batch.box(M.wood, x, H / 2, z, 0.12, H, 0.12, { color: [0.5, 0.4, 0.3] });
    }
    batch.box(M.metal, r.cx, H + 0.05, r.cz, r.len + 0.3, 0.1, r.wid + 0.3, { ry });
    ctx.solids?.push({ poly: F.corners, y: H + 0.1 }); // a roof on posts: walk under it or land on it
    return;
  }
  batch.box(M.wood, r.cx, H / 2, r.cz, r.len, H, r.wid, { ry, color: spec.tint ?? [0.62, 0.55, 0.46] });
  batch.box(M.roof, r.cx, H + 0.05, r.cz, r.len + 0.3, 0.1, r.wid + 0.3, { ry });
  segColliders(ctx, F.corners, H + 1.1);
  ctx.solids?.push({ poly: F.corners, y: H + 0.1 });
}

/** Single-storey shop: tiled walls, a glass front facing the street or car park, sign on the fascia. */
export function buildShop(ctx, spec) {
  const { batch, M, windows, details } = ctx;
  const rng = new Rng(spec.seed);
  const F = rectFrame(spec.poly);
  const { r } = F;
  if (r.len < 6) return buildHouse(ctx, { ...spec, roof: 'flat', levels: 1 });
  const H = spec.height ?? 4.8;
  let front = F.walls[0], best = Infinity;
  for (const w of F.walls) {
    const d = spec.roadDist((w.a[0] + w.b[0]) / 2 + w.nrm[0] * 10, (w.a[1] + w.b[1]) / 2 + w.nrm[1] * 10) - w.len * 0.15;
    if (d < best) { best = d; front = w; }
  }
  const pal = { panel: [0.9, 0.86, 0.74] };
  const kit = facadeKit(ctx, rng, pal, spec.flat);
  for (const w of F.walls) {
    const side = wallSide(w);
    const L = w.len;
    if (w === front) {
      kit.panel(side, M.waschbeton, 0, -0.2, L, 0.6, [], { tint: [0.62, 0.6, 0.57] });
      kit.panel(side, M.ribbed, 0, 3.0, L, H - 3.0, [], { tint: [0.95, 0.95, 0.93], localV: true });
      const n = Math.max(1, Math.floor((L - 0.6) / 3.3));
      const bw = (L - 0.6) / n;
      const doorAt = Math.floor(n / 2);
      for (let k = 0; k < n; k++) {
        const u0 = 0.3 + k * bw;
        kit.sideBox(side, M.metal, u0 - 0.12, u0 + 0.12, 0.4, 3.0, -0.05, 0.25, { tint: [0.85, 0.85, 0.83], skip: 'i' });
        const door = k === doorAt;
        const type = door ? 'shopdoor' : 'shop';
        const t = WINDOW_TYPES[type];
        const m = side.matrix(u0 + bw / 2, (door ? 0.4 : 0.4) + t.h / 2 + (door ? 0 : 0.0), spec.flat ? -0.012 : 0.16);
        windows.add(type, m, rng.next() * 97, new THREE.Color(0x8a8a86), { reveal: 0.16, sill: false, streak: false, flat: spec.flat });
        if (door) {
          kit.sideBox(side, M.concrete, u0 - 0.2, u0 + bw + 0.2, 2.95, 3.12, -2.4, 0, { tint: [0.95, 0.95, 0.93], skip: 'i' });
          details.entranceLamps.push(side.p(u0 + bw / 2, 2.9, -1.4));
        }
        // the glass sits in a dark recess
        if (!spec.flat) batch.quad(M.dark, side.p(u0 + 0.12, 0.4, 0.16), side.p(u0 + bw - 0.12, 0.4, 0.16), side.p(u0 + bw - 0.12, 3.0, 0.16), side.p(u0 + 0.12, 3.0, 0.16), side.N, [0, 0, 1, 0, 1, 1, 0, 1], [0.3, 0.3, 0.3]);
      }
      kit.sideBox(side, M.metal, L - 0.42, L - 0.18, 0.4, 3.0, -0.05, 0.25, { tint: [0.85, 0.85, 0.83], skip: 'i' });
      const label = spec.sign ?? 'konsum';
      const cell = ctx.signs.get(label);
      const sw = label === 'kaufhalle' ? Math.min(L * 0.7, 11) : 2.4;
      const sh = label === 'kaufhalle' ? sw * 0.146 : 0.96;
      ctx.sign(side, label, L / 2, 3.9, sw, sh, -0.03);
    } else {
      // precast wall panels
      const n = Math.max(1, Math.round(L / 3));
      for (let k = 0; k < n; k++) kit.panel(side, M.facade, (k * L) / n, -0.2, L / n, H + 0.2, [], { tile: k % 4, tint: [0.92, 0.9, 0.84] });
    }
  }
  solid(ctx, F, H + 0.05);
  const { ux, uz, vx, vz } = F;
  const P = (a, b, y) => V(r.cx + ux * a + vx * b, y, r.cz + uz * a + vz * b);
  const L = r.len / 2, W = r.wid / 2;
  batch.quad(M.roof, P(-L, -W, H + 0.05), P(L, -W, H + 0.05), P(L, W, H + 0.05), P(-L, W, H + 0.05), UP, [0, 0, 1, 0, 1, 1, 0, 1], [1, 1, 1], { cast: false });
  for (const w of F.walls) kit.sideBox(wallSide(w), M.metal, -0.08, w.len + 0.08, H - 0.05, H + 0.15, -0.08, 0.25, { skip: 'i' });
  details.footprints.push(F.corners);
}

export { rectFrame, mul };
