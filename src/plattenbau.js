import * as THREE from 'three';
import { Rng, smoothstep } from './util.js';
import { WINDOW_TYPES } from './windows.js';

// Generator for WBS 70 slab blocks ("Plattenbau"), the standard East German large-panel
// system of the 1970s and 80s: a 2.80 m storey grid, panels in 3.60/2.40 m bays, a raised
// ground floor over an exposed cellar plinth, stairwell strips with half-landing windows on
// the entrance side and stacked recessed loggias on the garden side.

export const FH = 2.8; // storey height
export const PLINTH = 1.2; // cellar plinth = ground floor level above grade
export const SECTION = 14.4; // one stairwell ("Aufgang")
const LD = 1.25; // loggia depth
const UP = new THREE.Vector3(0, 1, 0);
const DOWN = new THREE.Vector3(0, -1, 0);

const FRONT_BAYS = [['W', 3.6], ['N', 2.4], ['S', 2.4], ['N', 2.4], ['W', 3.6]];
const BACK_BAYS = [['L', 3.6], ['W', 3.6], ['W', 3.6], ['L', 3.6]];

class Side {
  constructor(O, U, N) {
    this.O = O; this.U = U; this.N = N;
    this.nU = U.clone().negate();
    this.nN = N.clone().negate();
  }
  /** facade coords -> world: u along the facade (to the right, seen from outside), v up, d into the wall */
  p(u, v, d) {
    return new THREE.Vector3().copy(this.O).addScaledVector(this.U, u).addScaledVector(UP, v).addScaledVector(this.N, -d);
  }
  matrix(u, v, d) {
    const m = new THREE.Matrix4().makeBasis(this.U, UP, this.N);
    m.setPosition(this.p(u, v, d));
    return m;
  }
}

const mul = (c, k) => [c[0] * k, c[1] * k, c[2] * k];
const ao = (v) => 0.78 + 0.22 * smoothstep(-0.2, 3.0, v);

export function buildPlattenbau(ctx, spec) {
  const { batch, M, windows, details } = ctx;
  const rng = new Rng(spec.seed);
  const pal = spec.palette;
  const sections = spec.sections;
  const floors = spec.floors;
  const D = spec.depth ?? 12;
  const L = sections * SECTION;
  const top = PLINTH + floors * FH;
  const raw = !!spec.raw;
  const built = spec.builtFloors ?? floors;
  const rot = spec.rot ?? 0;
  const cr = Math.cos(rot), sr = Math.sin(rot);
  const W = (x, z) => new THREE.Vector3(spec.x + x * cr + z * sr, 0, spec.z - x * sr + z * cr);
  const dir = (x, z) => new THREE.Vector3(x * cr + z * sr, 0, -x * sr + z * cr);
  const sides = {
    front: new Side(W(-L / 2, D / 2), dir(1, 0), dir(0, 1)),
    back: new Side(W(L / 2, -D / 2), dir(-1, 0), dir(0, -1)),
    left: new Side(W(-L / 2, -D / 2), dir(0, 1), dir(-1, 0)),
    right: new Side(W(L / 2, D / 2), dir(0, -1), dir(1, 0)),
  };
  const uvOff = [rng.next() * 10, rng.next() * 10];
  const frameBase = new THREE.Color(pal.frame ?? 0xf2efe6);
  const frameCol = () => {
    const c = frameBase.clone();
    if (rng.chance(0.06)) c.lerp(new THREE.Color(0xd8d2c0), 0.7);
    if (rng.chance(0.03)) c.set(0x6b4a2e);
    return c;
  };
  const tileFor = (v) => rng.weighted(v < 5 ? [[3, 0], [2, 1], [2, 2], [4, 3]] : [[4, 0], [3, 1], [2, 2], [1.5, 3]]);
  const panelTint = () => mul(pal.panel, 0.97 + rng.next() * 0.06);
  const seed = () => rng.next() * 97;

  // ------------------------------------------------------------------ primitives

  function atlasUV(tile, pu, pv) {
    const col = tile % 2, row = tile >> 1;
    return [col * 0.5 + (0.003 + 0.994 * pu) * 0.5, 0.5 - row * 0.5 + (0.003 + 0.994 * pv) * 0.5];
  }

  /** One facade panel at depth d with rectangular holes. Holes get concrete reveals. */
  function panel(side, mat, x0, y0, w, h, holes = [], o = {}) {
    const d0 = o.d ?? 0;
    const tint = o.tint ?? pal.panel;
    const sc = mat.userData.uvScale ?? 1;
    const rect = (ua, va, ub, vb) => {
      const P = [side.p(ua, va, d0), side.p(ub, va, d0), side.p(ub, vb, d0), side.p(ua, vb, d0)];
      const corners = [[ua, va], [ub, va], [ub, vb], [ua, vb]];
      const uv = [];
      for (const [u, v] of corners) {
        if (o.tile != null) uv.push(...atlasUV(o.tile, (u - x0) / w, (v - y0) / h));
        else if (o.localV) uv.push(u * sc + uvOff[0], (v - y0) / h);
        else uv.push(u * sc + uvOff[0], v * sc + uvOff[1]);
      }
      const k = o.ao ?? 1;
      const cols = corners.map(([, v]) => mul(tint, ao(v) * k));
      batch.quad(mat, P[0], P[1], P[2], P[3], side.N, uv, cols);
    };
    const xs = [x0, x0 + w];
    for (const hl of holes) xs.push(Math.max(x0, hl.x), Math.min(x0 + w, hl.x + hl.w));
    xs.sort((a, b) => a - b);
    for (let i = 0; i < xs.length - 1; i++) {
      const a = xs[i], b = xs[i + 1];
      if (b - a < 1e-4) continue;
      const mid = (a + b) / 2;
      const cov = holes.filter((hl) => hl.x < mid && hl.x + hl.w > mid).sort((p, q) => p.y - q.y);
      let y = y0;
      for (const hl of cov) {
        if (hl.y > y + 1e-4) rect(a, y, b, hl.y);
        y = Math.max(y, hl.y + hl.h);
      }
      if (y < y0 + h - 1e-4) rect(a, y, b, y0 + h);
    }
    for (const hl of holes) reveal(side, hl, d0, o.revealTint ?? tint);
  }

  function reveal(side, hl, d0, tint) {
    const m = M.concrete, sc = m.userData.uvScale;
    const { x, y, w, h } = hl;
    const d1 = d0 + hl.depth;
    const out = mul(tint, 0.9 * ao(y)), inn = mul(tint, 0.6 * ao(y));
    const q = (a, b, c, d, n, uv, cols) => batch.quad(m, a, b, c, d, n, uv, cols);
    q(side.p(x, y, d0), side.p(x, y, d1), side.p(x, y + h, d1), side.p(x, y + h, d0), side.U,
      [d0 * sc, y * sc, d1 * sc, y * sc, d1 * sc, (y + h) * sc, d0 * sc, (y + h) * sc], [out, inn, inn, out]);
    q(side.p(x + w, y, d0), side.p(x + w, y, d1), side.p(x + w, y + h, d1), side.p(x + w, y + h, d0), side.nU,
      [d0 * sc, y * sc, d1 * sc, y * sc, d1 * sc, (y + h) * sc, d0 * sc, (y + h) * sc], [out, inn, inn, out]);
    q(side.p(x, y + h, d0), side.p(x + w, y + h, d0), side.p(x + w, y + h, d1), side.p(x, y + h, d1), DOWN,
      [x * sc, d0 * sc, (x + w) * sc, d0 * sc, (x + w) * sc, d1 * sc, x * sc, d1 * sc], [mul(out, 0.85), mul(out, 0.85), inn, inn]);
    q(side.p(x, y, d0), side.p(x + w, y, d0), side.p(x + w, y, d1), side.p(x, y, d1), UP,
      [x * sc, d0 * sc, (x + w) * sc, d0 * sc, (x + w) * sc, d1 * sc, x * sc, d1 * sc], [out, out, inn, inn]);
  }

  /** Box aligned with a facade: u0..u1 along it, v0..v1 up, d0..d1 into the wall (negative = outside). */
  function sideBox(side, mat, u0, u1, v0, v1, d0, d1, o = {}) {
    const sc = mat.userData.uvScale ?? 1;
    const t = o.tint ?? [1, 1, 1];
    const skip = o.skip ?? '';
    const p = (u, v, d) => side.p(u, v, d);
    const q = (a, b, c, d, n, uv, k = 1) => batch.quad(mat, a, b, c, d, n, uv, mul(t, k));
    if (!skip.includes('o')) q(p(u0, v0, d0), p(u1, v0, d0), p(u1, v1, d0), p(u0, v1, d0), side.N, [u0 * sc, v0 * sc, u1 * sc, v0 * sc, u1 * sc, v1 * sc, u0 * sc, v1 * sc]);
    if (!skip.includes('i')) q(p(u0, v0, d1), p(u1, v0, d1), p(u1, v1, d1), p(u0, v1, d1), side.nN, [u0 * sc, v0 * sc, u1 * sc, v0 * sc, u1 * sc, v1 * sc, u0 * sc, v1 * sc]);
    if (!skip.includes('t')) q(p(u0, v1, d0), p(u1, v1, d0), p(u1, v1, d1), p(u0, v1, d1), UP, [u0 * sc, d0 * sc, u1 * sc, d0 * sc, u1 * sc, d1 * sc, u0 * sc, d1 * sc]);
    if (!skip.includes('b')) q(p(u0, v0, d0), p(u1, v0, d0), p(u1, v0, d1), p(u0, v0, d1), DOWN, [u0 * sc, d0 * sc, u1 * sc, d0 * sc, u1 * sc, d1 * sc, u0 * sc, d1 * sc], 0.8);
    if (!skip.includes('l')) q(p(u0, v0, d0), p(u0, v0, d1), p(u0, v1, d1), p(u0, v1, d0), side.nU, [d0 * sc, v0 * sc, d1 * sc, v0 * sc, d1 * sc, v1 * sc, d0 * sc, v1 * sc], 0.92);
    if (!skip.includes('r')) q(p(u1, v0, d0), p(u1, v0, d1), p(u1, v1, d1), p(u1, v1, d0), side.U, [d0 * sc, v0 * sc, d1 * sc, v0 * sc, d1 * sc, v1 * sc, d0 * sc, v1 * sc], 0.92);
  }

  function addWindow(side, type, hl, opts = {}) {
    if (raw) return;
    const t = WINDOW_TYPES[type];
    windows.add(type, side.matrix(hl.x + t.w / 2, hl.y + t.h / 2, (opts.d ?? 0) + hl.depth), seed(), opts.frame ?? frameCol(), {
      reveal: hl.depth,
      streak: opts.streak ?? true,
      streakLen: 0.6 + rng.next() * 1.6,
      sill: opts.sill ?? true,
    });
  }

  function winHole(type, u, bw, v0, depth = 0.12) {
    const t = WINDOW_TYPES[type];
    return { x: u + (bw - t.w) / 2, y: v0 + t.sill, w: t.w, h: t.h, depth };
  }

  const floorBuilt = (f) => f < built || (f === built && raw);
  const partial = (f) => raw && f === built && rng.chance(0.45);

  // ------------------------------------------------------------------ bays

  function plinth(side, u, bw, cellar, vTop = PLINTH) {
    const holes = [];
    if (cellar) holes.push({ x: u + (bw - 0.8) / 2, y: 0.42, w: 0.8, h: 0.42, depth: 0.1 });
    panel(side, M.waschbeton, u, -0.4, bw, vTop + 0.4, holes, { tint: pal.plinth });
    if (cellar && !raw) addWindow(side, 'cellar', holes[0], { streak: false, sill: false, frame: new THREE.Color(0x5a5650) });
  }

  function attika(side, u, bw) {
    if (built < floors) return;
    panel(side, M.facade, u, top, bw, 0.9, [], { tile: 1, tint: mul(pal.panel, 0.96) });
  }

  function windowBay(side, u, bw, kind) {
    plinth(side, u, bw, kind === 'W');
    const type = kind === 'W' ? (spec.wideType ?? 'wide') : 'narrow';
    for (let f = 0; f < floors; f++) {
      if (!floorBuilt(f) || partial(f)) continue;
      const v0 = PLINTH + f * FH;
      const hl = winHole(type, u, bw, v0);
      panel(side, M.facade, u, v0, bw, FH, [hl], { tile: tileFor(v0), tint: panelTint() });
      addWindow(side, type, hl);
    }
    attika(side, u, bw);
  }

  function solidBay(side, u, bw, gi) {
    plinth(side, u, bw, false);
    for (let f = 0; f < floors; f++) {
      if (!floorBuilt(f) || partial(f)) continue;
      const v0 = PLINTH + f * FH;
      const pattern = pal.gable ?? 'plain';
      let tiled = false;
      if (pattern === 'stripe') tiled = gi === 1;
      else if (pattern === 'checker') tiled = gi > 0 && gi < 3 && (gi + f) % 2 === 0;
      else if (pattern === 'band') tiled = f >= floors - 3 && gi > 0 && gi < 3;
      else if (pattern === 'edges') tiled = gi === 0 || gi === 3;
      if (tiled && !raw) panel(side, M.tiles, u, v0, bw, FH, [], { tint: pal.tile });
      else panel(side, M.facade, u, v0, bw, FH, [], { tile: tileFor(v0), tint: panelTint() });
    }
    attika(side, u, bw);
  }

  function stairBay(side, u, sec) {
    const bw = 2.4;
    const tiled = pal.stair === 'tiles' && !raw;
    const mat = tiled ? M.tiles : M.facade;
    const tint = tiled ? pal.tile : pal.panel;
    // ground: entrance door, stairwell window above the canopy
    const door = { x: u + 0.45, y: 0.3, w: 1.5, h: 2.3, depth: 0.3 };
    const win0 = { x: u + 0.6, y: PLINTH + 1.75, w: 1.2, h: 1.05, depth: 0.12 };
    panel(side, mat, u, -0.4, bw, PLINTH + FH + 0.4, [door, win0], tiled ? { tint } : { tile: 3, tint: panelTint() });
    if (!raw) {
      windows.add('entrance', side.matrix(door.x + 0.75, door.y + 1.15, 0.3), seed(), new THREE.Color(0x6a4a30), { reveal: 0.3, streak: false, sill: false });
    }
    addWindow(side, 'stair', win0, { streak: false });
    for (let f = 1; f < floors; f++) {
      if (!floorBuilt(f) || partial(f)) continue;
      const v0 = PLINTH + f * FH;
      const hl = { x: u + 0.6, y: v0 + 1.55, w: 1.2, h: 1.05, depth: 0.12 };
      panel(side, mat, u, v0, bw, FH, [hl], tiled ? { tint } : { tile: tileFor(v0), tint: panelTint() });
      addWindow(side, 'stair', hl, { streak: !tiled });
    }
    attika(side, u, bw);
    if (raw) return;

    // entrance landing, steps, canopy, lamp, house number, bell panel
    const cTint = mul(pal.panel, 0.92);
    sideBox(side, M.concrete, u - 0.2, u + bw + 0.2, -0.3, 0.3, -1.9, 0, { tint: cTint, skip: 'ib' });
    sideBox(side, M.concrete, u - 0.2, u + bw + 0.2, -0.3, 0.15, -2.3, -1.9, { tint: cTint, skip: 'ib' });
    sideBox(side, M.concrete, u - 0.3, u + bw + 0.3, 2.7, 2.86, -1.7, 0, { tint: cTint, skip: 'i' });
    sideBox(side, M.metal, u - 0.32, u + bw + 0.32, 2.84, 2.9, -1.72, 0, { skip: 'ib' });
    sideBox(side, M.galv, u + 0.12, u + 0.34, 1.05, 1.55, -0.03, 0, { skip: 'i' });
    details.entranceLamps.push(side.p(u + bw / 2, 2.66, -0.85));
    details.lightPools.push({ pos: side.p(u + bw / 2, 0.33, -1.2), r: 2.6, kind: 'entrance' });
    const num = spec.numbers?.[sec] ?? sec + 1;
    ctx.sign(side, `nr${num}`, u + bw - 0.22, 2.15, 0.32, 0.24, -0.012);
    for (const [d0, d1, y] of [[-1.9, 0, 0.3], [-2.3, -1.9, 0.15]]) {
      const a = side.p(u - 0.2, 0, d0), b = side.p(u + bw + 0.2, 0, d1);
      ctx.ground.push({ x0: Math.min(a.x, b.x), x1: Math.max(a.x, b.x), z0: Math.min(a.z, b.z), z1: Math.max(a.z, b.z), y });
    }
  }

  function loggiaBay(side, u, mirror, sec) {
    const bw = 3.6;
    const accent = raw ? mul(pal.panel, 0.95) : pal.accent;
    panel(side, M.waschbeton, u, -0.4, bw, PLINTH + 0.2, [], { tint: pal.plinth });
    const concreteTint = mul(pal.panel, 0.94);
    for (let f = 0; f < floors; f++) {
      if (!floorBuilt(f)) continue;
      const y = PLINTH + f * FH;
      const yc = y + FH - 0.2;
      // slab edge, piers
      panel(side, M.concrete, u, y - 0.2, bw, 0.2, [], { tint: concreteTint });
      if (partial(f)) continue;
      panel(side, M.concrete, u, y, 0.08, FH - 0.2, [], { tint: concreteTint });
      panel(side, M.concrete, u + bw - 0.08, y, 0.08, FH - 0.2, [], { tint: concreteTint });
      // parapet with metal coping
      panel(side, pal.parapet === 'tiles' && !raw ? M.tiles : M.ribbed, u + 0.08, y, bw - 0.16, 1.05, [], { tint: pal.parapet === 'tiles' && !raw ? pal.tile : accent, localV: pal.parapet !== 'tiles' });
      sideBox(side, M.galv, u + 0.08, u + bw - 0.08, y + 1.05, y + 1.09, -0.03, 0.12, { skip: 'il' });
      // the recess: floor, ceiling, side walls, back wall with door and window
      const ui0 = u + 0.08, ui1 = u + bw - 0.08;
      const fl = mul(concreteTint, 0.75), cl = mul(concreteTint, 0.55);
      const sc = M.concrete.userData.uvScale;
      batch.quad(M.concrete, side.p(ui0, y, 0.12), side.p(ui1, y, 0.12), side.p(ui1, y, LD), side.p(ui0, y, LD), UP,
        [ui0 * sc, 0, ui1 * sc, 0, ui1 * sc, LD * sc, ui0 * sc, LD * sc], [fl, fl, mul(fl, 0.7), mul(fl, 0.7)]);
      batch.quad(M.concrete, side.p(ui0, yc, 0), side.p(ui1, yc, 0), side.p(ui1, yc, LD), side.p(ui0, yc, LD), DOWN,
        [ui0 * sc, 0, ui1 * sc, 0, ui1 * sc, LD * sc, ui0 * sc, LD * sc], [cl, cl, mul(cl, 0.75), mul(cl, 0.75)]);
      const sw = mul(concreteTint, 0.8), swi = mul(concreteTint, 0.55);
      batch.quad(M.concrete, side.p(ui0, y, 0), side.p(ui0, y, LD), side.p(ui0, yc, LD), side.p(ui0, yc, 0), side.U,
        [0, y * sc, LD * sc, y * sc, LD * sc, yc * sc, 0, yc * sc], [sw, swi, swi, sw]);
      batch.quad(M.concrete, side.p(ui1, y, 0), side.p(ui1, y, LD), side.p(ui1, yc, LD), side.p(ui1, yc, 0), side.nU,
        [0, y * sc, LD * sc, y * sc, LD * sc, yc * sc, 0, yc * sc], [sw, swi, swi, sw]);
      const doorX = mirror ? ui1 - 0.25 - 0.85 : ui0 + 0.25;
      const winX = mirror ? doorX - 0.3 - 1.5 : doorX + 0.85 + 0.3;
      const door = { x: doorX, y: y + 0.02, w: 0.85, h: 2.2, depth: 0.12 };
      const win = { x: winX, y: y + 0.85, w: 1.5, h: 1.5, depth: 0.12 };
      panel(side, M.facade, ui0, y, ui1 - ui0, yc - y, [door, win], { d: LD, tile: 0, tint: mul(pal.panel, 0.95), ao: 0.72 });
      addWindow(side, 'ldoor', door, { d: LD, streak: false, sill: false });
      addWindow(side, 'lwin', win, { d: LD, streak: false });

      if (!raw) {
        // what people keep on their loggia
        const r = rng.next();
        if (r < 0.34) {
          const fx = ui0 + 0.4 + rng.next() * (ui1 - ui0 - 1.4);
          details.flowerBoxes.push(side.matrix(fx + 0.5, y + 1.09, 0.2));
        } else if (r < 0.5 && f > 0) {
          const n = 2 + rng.int(0, 3);
          for (let k = 0; k < n; k++) {
            const lx = ui0 + 0.3 + rng.next() * (ui1 - ui0 - 0.6);
            const m = side.matrix(lx, y + 1.95, 0.55 + rng.next() * 0.4);
            details.laundry.push({ m, w: 0.4 + rng.next() * 0.5, h: 0.35 + rng.next() * 0.45, c: rng.next() });
          }
        }
        if (rng.chance(0.08)) details.awnings.push({ m: side.matrix((ui0 + ui1) / 2, yc - 0.05, 0.02), w: ui1 - ui0, c: rng.next() });
      }
    }
    if (built >= floors) panel(side, M.concrete, u, top - 0.2, bw, 0.2, [], { tint: mul(pal.panel, 0.94) });
    attika(side, u, bw);
  }

  // ------------------------------------------------------------------ facades

  const fs = sides.front;
  for (let s = 0; s < sections; s++) {
    let u = s * SECTION;
    for (const [k, bw] of FRONT_BAYS) {
      if (k === 'S') stairBay(fs, u, s);
      else windowBay(fs, u, bw, k);
      u += bw;
    }
  }
  const bs = sides.back;
  for (let s = 0; s < sections; s++) {
    let u = s * SECTION;
    BACK_BAYS.forEach(([k, bw], i) => {
      if (k === 'L') loggiaBay(bs, u, i === 0, s);
      else windowBay(bs, u, bw, 'W');
      u += bw;
    });
  }
  const gableBays = D >= 14 ? [3.6, 3.6, 3.6, 3.6] : [2.4, 3.6, 3.6, 2.4];
  const scale = D / gableBays.reduce((a, b) => a + b, 0);
  for (const gs of [sides.left, sides.right]) {
    let u = 0;
    gableBays.forEach((bw0, gi) => {
      const bw = bw0 * scale;
      if (spec.gableWindows && bw >= 3) windowBay(gs, u, bw, 'W');
      else solidBay(gs, u, bw, gi);
      u += bw;
    });
  }

  // ------------------------------------------------------------------ roof

  const roofY = built >= floors ? top + 0.75 : PLINTH + built * FH;
  {
    const a = W(-L / 2, D / 2), b = W(L / 2, D / 2), c = W(L / 2, -D / 2), d = W(-L / 2, -D / 2);
    for (const p of [a, b, c, d]) p.y = roofY;
    batch.quad(raw ? M.concrete : M.roof, a, b, c, d, UP, [0, 0, L * 0.5, 0, L * 0.5, D * 0.5, 0, D * 0.5], raw ? [0.7, 0.7, 0.7] : [1, 1, 1]);
  }
  if (raw) {
    // dark void behind the open window holes
    const c = W(0, 0);
    batch.box(M.concrete, c.x, roofY / 2 - 0.1, c.z, L - 2.8, roofY - 0.1, D - 2.8, { ry: rot, color: [0.1, 0.1, 0.1] });
  } else {
    for (const [s, len] of [[sides.front, L], [sides.back, L], [sides.left, D], [sides.right, D]]) {
      sideBox(s, M.metal, -0.06, len + 0.06, top + 0.88, top + 0.97, -0.06, 0.32, { skip: 'i' });
    }
    for (let s = 0; s < sections; s++) {
      const lx = -L / 2 + s * SECTION + 7.2;
      if (floors >= 9) {
        const c = W(lx, 1.2);
        batch.box(M.concrete, c.x, roofY + 1.4, c.z, 3.4, 2.8, 6.2, { ry: rot, color: mul(pal.panel, 0.9) });
        batch.box(M.metal, c.x, roofY + 2.85, c.z, 3.6, 0.1, 6.4, { ry: rot });
      } else {
        const c = W(lx, 3.0);
        batch.box(M.concrete, c.x, roofY + 1.0, c.z, 2.6, 2.0, 3.0, { ry: rot, color: mul(pal.panel, 0.9) });
      }
      const n = 2 + rng.int(0, 3);
      for (let k = 0; k < n; k++) {
        const p = W(lx + (rng.next() - 0.5) * 12, (rng.next() - 0.5) * (D - 3));
        details.antennas.push({ x: p.x, y: roofY, z: p.z, ry: rng.next() * Math.PI, h: 2.5 + rng.next() * 2.5 });
      }
      for (let k = 0; k < 2; k++) {
        const p = W(lx + (rng.next() - 0.5) * 10, (rng.next() - 0.5) * (D - 4));
        batch.box(M.concrete, p.x, roofY + 0.45, p.z, 0.5, 0.9, 0.5, { ry: rot, color: mul(pal.panel, 0.8) });
      }
    }
  }

  // footprint for collisions, ground AO and the shadow-blob under the slab
  const corners = [W(-L / 2, -D / 2), W(L / 2, -D / 2), W(L / 2, D / 2), W(-L / 2, D / 2)];
  const xs = corners.map((p) => p.x), zs = corners.map((p) => p.z);
  const box = { x0: Math.min(...xs), x1: Math.max(...xs), z0: Math.min(...zs), z1: Math.max(...zs) };
  ctx.colliders.push(box);
  details.footprints.push(box);
  return { box, top, L, D, sides };
}
