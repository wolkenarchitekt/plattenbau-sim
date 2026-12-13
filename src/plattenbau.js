import * as THREE from 'three';
import { Rng, smoothstep } from './util.js';
import { WINDOW_TYPES } from './windows.js';
import { pointInPolygon, minRect, polygonArea } from './geo.js';

// Generator for WBS 70 slab blocks ("Plattenbau"), the standard East German large-panel
// system of the 1970s and 80s: a 2.80 m storey grid, panels in 3.60/2.40 m bays, a raised
// ground floor over an exposed cellar plinth, stairwell strips with half-landing windows on
// the entrance side and stacked recessed loggias on the garden side.
//
// The generator wraps a real footprint polygon edge by edge, so L-shapes, bends and the long
// curved blocks of Marzahn come out right. Edge roles:
//   front  – has entrances: stairwell bays at the entrance positions, windows in between
//   plain  – faces the same way as a front but has no door
//   back   – garden side with pairs of loggias
//   gable  – short end of a slab, blank panels with tile patterns
//   filler – very short kinks, plain panels

export const FH = 2.8; // storey height
export const PLINTH = 1.2; // cellar plinth = ground floor level above grade
const LD = 1.25; // loggia depth
const UP = new THREE.Vector3(0, 1, 0);
const DOWN = new THREE.Vector3(0, -1, 0);

export class Side {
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
  /** Side for the polygon edge a->b with outward normal n (2D). */
  static fromEdge(a, b, n) {
    const N = new THREE.Vector3(n[0], 0, n[1]);
    const U = new THREE.Vector3(n[1], 0, -n[0]); // (-N) x up
    const dx = b[0] - a[0], dz = b[1] - a[1];
    const O = dx * U.x + dz * U.z >= 0 ? new THREE.Vector3(a[0], 0, a[1]) : new THREE.Vector3(b[0], 0, b[1]);
    return new Side(O, U, N);
  }
}

const mul = (c, k) => [c[0] * k, c[1] * k, c[2] * k];
const ao = (v) => 0.78 + 0.22 * smoothstep(-0.2, 3.0, v);

/** Facade primitives shared by all generators that work on Side frames. */
export function facadeKit(ctx, rng, pal, flat = false) {
  const { batch, M, windows } = ctx;
  const uvOff = [rng.next() * 10, rng.next() * 10];
  const seed = () => rng.next() * 97;

  function atlasUV(tile, pu, pv) {
    const col = tile % 2, row = tile >> 1;
    return [col * 0.5 + (0.003 + 0.994 * pu) * 0.5, 0.5 - row * 0.5 + (0.003 + 0.994 * pv) * 0.5];
  }

  /** One facade panel at depth d with rectangular holes. Holes get concrete reveals. */
  function panel(side, mat, x0, y0, w, h, holes = [], o = {}) {
    if (flat) holes = [];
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
    const q = (a, b, c, d, n, uv, k = 1) => batch.quad(mat, a, b, c, d, n, uv, mul(t, k), o.cast === false ? { cast: false } : undefined);
    if (!skip.includes('o')) q(p(u0, v0, d0), p(u1, v0, d0), p(u1, v1, d0), p(u0, v1, d0), side.N, [u0 * sc, v0 * sc, u1 * sc, v0 * sc, u1 * sc, v1 * sc, u0 * sc, v1 * sc]);
    if (!skip.includes('i')) q(p(u0, v0, d1), p(u1, v0, d1), p(u1, v1, d1), p(u0, v1, d1), side.nN, [u0 * sc, v0 * sc, u1 * sc, v0 * sc, u1 * sc, v1 * sc, u0 * sc, v1 * sc]);
    if (!skip.includes('t')) q(p(u0, v1, d0), p(u1, v1, d0), p(u1, v1, d1), p(u0, v1, d1), UP, [u0 * sc, d0 * sc, u1 * sc, d0 * sc, u1 * sc, d1 * sc, u0 * sc, d1 * sc]);
    if (!skip.includes('b')) q(p(u0, v0, d0), p(u1, v0, d0), p(u1, v0, d1), p(u0, v0, d1), DOWN, [u0 * sc, d0 * sc, u1 * sc, d0 * sc, u1 * sc, d1 * sc, u0 * sc, d1 * sc], 0.8);
    if (!skip.includes('l')) q(p(u0, v0, d0), p(u0, v0, d1), p(u0, v1, d1), p(u0, v1, d0), side.nU, [d0 * sc, v0 * sc, d1 * sc, v0 * sc, d1 * sc, v1 * sc, d0 * sc, v1 * sc], 0.92);
    if (!skip.includes('r')) q(p(u1, v0, d0), p(u1, v0, d1), p(u1, v1, d1), p(u1, v1, d0), side.U, [d0 * sc, v0 * sc, d1 * sc, v0 * sc, d1 * sc, v1 * sc, d0 * sc, v1 * sc], 0.92);
  }

  /** Window glass (+ frame, sill, streak) in a hole; flat facades get a painted window in front. */
  function addWindow(side, type, hl, frame, opts = {}) {
    const t = WINDOW_TYPES[type];
    const d = (opts.d ?? 0) + (flat ? -0.012 : hl.depth);
    windows.add(type, side.matrix(hl.x + t.w / 2, hl.y + t.h / 2, d), seed(), frame, {
      reveal: hl.depth,
      flat,
      streak: !flat && (opts.streak ?? true),
      streakLen: 0.6 + rng.next() * 1.6,
      sill: !flat && (opts.sill ?? true),
    });
  }

  return { panel, reveal, sideBox, addWindow, atlasUV, seed };
}

/** Polygon edges with outward normals. */
function edgesOf(poly) {
  const n = poly.length;
  const out = [];
  for (let i = 0; i < n; i++) {
    const a = poly[i], b = poly[(i + 1) % n];
    const dx = b[0] - a[0], dz = b[1] - a[1];
    const len = Math.hypot(dx, dz);
    if (len < 1e-3) continue;
    const dir = [dx / len, dz / len];
    let nrm = [dir[1], -dir[0]];
    const mx = (a[0] + b[0]) / 2, mz = (a[1] + b[1]) / 2;
    if (pointInPolygon(mx + nrm[0] * 0.3, mz + nrm[1] * 0.3, poly)) nrm = [-nrm[0], -nrm[1]];
    out.push({ a, b, len, dir, nrm, mid: [mx, mz], ents: [] });
  }
  return out;
}

/** A box standing on a roof (machine room): walls you bump into, a top you can stand on. */
function solidBox(ctx, x, z, w, d, ry, y) {
  const c = Math.cos(ry), s = Math.sin(ry);
  const poly = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => [x + (a * w / 2) * c + (b * d / 2) * s, z - (a * w / 2) * s + (b * d / 2) * c]);
  for (let i = 0; i < 4; i++) ctx.colliders.push({ seg: [...poly[i], ...poly[(i + 1) % 4]], top: y });
  ctx.solids?.push({ poly, y });
}

/**
 * spec: { poly, levels, entrances: [{x, z, nr}], palette, seed, flat, use: 'residential'|'school'|'generic',
 *         roadDist(x, z) -> metres to the nearest road, loggias?: [[x, z], ...] the ways the loggias face }
 */
export function buildSlab(ctx, spec) {
  const steps = buildSlabSteps(ctx, spec);
  let r = steps.next();
  while (!r.done) r = steps.next();
  return r.value;
}

/** buildSlab() one facade at a time, yielding in between (for building while the scene runs). */
export function* buildSlabSteps(ctx, spec) {
  const { batch, M, details, windows } = ctx;
  const rng = new Rng(spec.seed);
  const pal = spec.palette;
  const floors = Math.max(1, Math.round(spec.levels));
  const top = PLINTH + floors * FH;
  const flat = !!spec.flat;
  const use = spec.use ?? 'residential';
  const residential = use === 'residential';
  const tower = floors >= 15;
  const kit = facadeKit(ctx, rng, pal, flat);
  const { panel, sideBox, addWindow } = kit;
  batch.noCast = flat;
  const poly = spec.poly;
  const edges = edgesOf(poly);
  const rect = minRect(poly);
  const depth = Math.min(rect.wid, rect.len);

  const frameBase = new THREE.Color(pal.frame ?? 0xf2efe6);
  const frameCol = () => {
    const c = frameBase.clone();
    if (rng.chance(0.06)) c.lerp(new THREE.Color(0xd8d2c0), 0.7);
    if (rng.chance(0.03)) c.set(0x6b4a2e);
    return c;
  };
  const tileFor = (v) => rng.weighted(v < 5 ? [[3, 0], [2, 1], [2, 2], [4, 3]] : [[4, 0], [3, 1], [2, 2], [1.5, 3]]);
  const panelTint = () => mul(pal.panel, 0.97 + rng.next() * 0.06);

  // ------------------------------------------------------------------ edge roles
  for (const e of spec.entrances ?? []) {
    let best = null, bd = 2.5;
    for (const ed of edges) {
      const t = Math.max(0, Math.min(ed.len, (e.x - ed.a[0]) * ed.dir[0] + (e.z - ed.a[1]) * ed.dir[1]));
      const px = ed.a[0] + ed.dir[0] * t, pz = ed.a[1] + ed.dir[1] * t;
      const d = Math.hypot(px - e.x, pz - e.z);
      if (d < bd) { bd = d; best = { ed, t }; }
    }
    if (best) best.ed.ents.push({ t: best.t, nr: e.nr });
  }
  const n = edges.length;
  edges.forEach((ed, i) => {
    const prev = edges[(i - 1 + n) % n], next = edges[(i + 1) % n];
    const perp = Math.abs(ed.dir[0] * prev.dir[0] + ed.dir[1] * prev.dir[1]) < 0.5 && Math.abs(ed.dir[0] * next.dir[0] + ed.dir[1] * next.dir[1]) < 0.5;
    // an end cap: both neighbours turn away from it in the same direction (a U), and are long.
    // WBS 70 slabs often step in about 6 m before the end, so a slab-deep end (9 m or more)
    // also counts when its neighbours are only that long.
    const nb = Math.min(prev.len, next.len);
    const uTurn = prev.dir[0] * next.dir[0] + prev.dir[1] * next.dir[1] < -0.7 && (nb > Math.min(8, ed.len * 0.6) || (ed.len >= 9 && nb >= 4.5));
    if (ed.ents.length) ed.role = 'front';
    else if (ed.len < 2.6) ed.role = 'filler';
    else if (perp && uTurn && ed.len <= 18.5) ed.role = 'gable';
    else ed.role = 'long';
  });
  if (spec.mural) {
    // the painting goes on the gable that faces most nearly the given way
    const [fx, fz] = spec.mural.facing;
    let best = null, bd = 0.5;
    for (const ed of edges) {
      const dot = ed.nrm[0] * fx + ed.nrm[1] * fz;
      if (ed.role === 'gable' && dot > bd) { bd = dot; best = ed; }
    }
    if (best) best.mural = spec.mural.mat;
  }
  const fronts = edges.filter((e) => e.role === 'front');
  const longs = edges.filter((e) => e.role === 'long');
  if (!fronts.length && longs.length) {
    // no mapped doors: the long sides that face a road get generated stairwells
    for (const ed of longs) {
      const opp = longs.filter((o) => o !== ed && o.nrm[0] * ed.nrm[0] + o.nrm[1] * ed.nrm[1] < -0.5);
      const dHere = spec.roadDist(ed.mid[0] + ed.nrm[0] * 12, ed.mid[1] + ed.nrm[1] * 12);
      const dOpp = opp.length ? Math.min(...opp.map((o) => spec.roadDist(o.mid[0] + o.nrm[0] * 12, o.mid[1] + o.nrm[1] * 12))) : Infinity;
      ed.genFront = dHere <= dOpp;
    }
    for (const ed of longs) if (ed.genFront && ed.len > 8) {
      const k = Math.max(1, Math.round(ed.len / 16));
      for (let i = 0; i < k; i++) ed.ents.push({ t: ((i + 0.5) * ed.len) / k, nr: null });
      ed.role = 'front';
    }
  }
  const frontNow = edges.filter((e) => e.role === 'front');
  for (const ed of edges) {
    if (ed.role !== 'long') continue;
    let near = null, nd = Infinity;
    for (const f of frontNow) {
      const d = Math.hypot(f.mid[0] - ed.mid[0], f.mid[1] - ed.mid[1]);
      if (d < nd) { nd = d; near = f; }
    }
    const same = near && near.nrm[0] * ed.nrm[0] + near.nrm[1] * ed.nrm[1] > 0.3;
    ed.role = !near || same || !residential ? 'plain' : 'back';
    if (tower && ed.role === 'back' && rng.chance(0.5)) ed.role = 'plain';
  }
  if (spec.loggias) {
    // told which ways the loggias face: on the long sides (but the doors') and the gables that
    // face one of them, only windows on the other long sides and on the flanks of the steps
    const faces = (ed) => spec.loggias.some(([fx, fz]) => ed.nrm[0] * fx + ed.nrm[1] * fz > 0.7);
    for (const ed of edges) {
      const end = Math.abs(ed.nrm[0] * rect.dirX + ed.nrm[1] * rect.dirZ) > 0.7; // faces the way the slab runs
      if (ed.role === 'back' || ed.role === 'plain') ed.role = faces(ed) && !end ? 'back' : 'plain';
      else if (ed.role === 'gable' && end && !ed.mural && faces(ed)) ed.loggias = true;
    }
  }

  // ------------------------------------------------------------------ bays

  function plinth(side, u, bw, cellar) {
    const holes = [];
    if (cellar) holes.push({ x: u + (bw - 0.8) / 2, y: 0.42, w: 0.8, h: 0.42, depth: 0.1 });
    panel(side, M.waschbeton, u, -0.4, bw, PLINTH + 0.4, holes, { tint: pal.plinth });
    if (cellar) addWindow(side, 'cellar', holes[0], new THREE.Color(0x5a5650), { streak: false, sill: false });
  }

  function attika(side, u, bw) {
    panel(side, M.facade, u, top, bw, 0.9, [], { tile: 1, tint: mul(pal.panel, 0.96) });
  }

  function windowBay(side, u, bw, kind) {
    let type = kind === 'W' ? (tower && bw >= 2.9 ? 'tower' : 'wide') : 'narrow';
    if (WINDOW_TYPES[type].w > bw - 0.35) type = 'narrow';
    if (WINDOW_TYPES[type].w > bw - 0.3) return solidBay(side, u, bw, -1);
    plinth(side, u, bw, kind === 'W' && bw > 2);
    for (let f = 0; f < floors; f++) {
      const v0 = PLINTH + f * FH;
      const t = WINDOW_TYPES[type];
      const hl = { x: u + (bw - t.w) / 2, y: v0 + t.sill, w: t.w, h: t.h, depth: 0.12 };
      panel(side, M.facade, u, v0, bw, FH, [hl], { tile: tileFor(v0), tint: panelTint() });
      addWindow(side, type, hl, frameCol());
    }
    attika(side, u, bw);
  }

  /** A gable painted over its whole height: the panels carry the mural, one storey per quad. */
  function paintedGable(side, L, mat) {
    const k = Math.max(1, Math.round(L / 3.0));
    const bw = L / k;
    for (let i = 0; i < k; i++) plinth(side, i * bw, bw, false);
    for (let f = 0; f < floors; f++) {
      const v0 = PLINTH + f * FH, v1 = v0 + FH;
      const t0 = f / floors, t1 = (f + 1) / floors;
      const a = ao(v0), b = ao(v1);
      batch.quad(mat, side.p(0, v0, 0), side.p(L, v0, 0), side.p(L, v1, 0), side.p(0, v1, 0), side.N,
        [0, t0, 1, t0, 1, t1, 0, t1], [[a, a, a], [a, a, a], [b, b, b], [b, b, b]]);
    }
    for (let i = 0; i < k; i++) attika(side, i * bw, bw);
  }

  function solidBay(side, u, bw, gi, ng = 4) {
    plinth(side, u, bw, false);
    for (let f = 0; f < floors; f++) {
      const v0 = PLINTH + f * FH;
      const pattern = gi < 0 ? 'plain' : pal.gable ?? 'plain';
      const inner = gi > 0 && gi < ng - 1;
      let tiled = false;
      if (pattern === 'stripe') tiled = gi === 1 || (ng > 4 && gi === ng - 2);
      else if (pattern === 'checker') tiled = inner && (gi + f) % 2 === 0;
      else if (pattern === 'band') tiled = f >= floors - 3 && inner;
      else if (pattern === 'edges') tiled = gi === 0 || gi === ng - 1;
      if (tiled) panel(side, M.tiles, u, v0, bw, FH, [], { tint: pal.tile });
      else panel(side, M.facade, u, v0, bw, FH, [], { tile: tileFor(v0), tint: panelTint() });
    }
    attika(side, u, bw);
  }

  function stairBay(side, u, nr) {
    const bw = 2.4;
    const tiled = pal.stair === 'tiles';
    const mat = tiled ? M.tiles : M.facade;
    const tint = tiled ? pal.tile : pal.panel;
    // ground: entrance door, stairwell window above the canopy
    const door = { x: u + 0.45, y: 0.3, w: 1.5, h: 2.3, depth: 0.3 };
    const win0 = { x: u + 0.6, y: PLINTH + 1.75, w: 1.2, h: 1.05, depth: 0.12 };
    const upper = floors > 1;
    panel(side, mat, u, -0.4, bw, PLINTH + (upper ? FH : FH) + 0.4, upper ? [door, win0] : [door], tiled ? { tint } : { tile: 3, tint: panelTint() });
    windows.add('entrance', side.matrix(door.x + 0.75, door.y + 1.15, flat ? -0.012 : 0.3), kit.seed(), new THREE.Color(0x6a4a30), { reveal: 0.3, streak: false, sill: false, flat });
    if (upper) addWindow(side, 'stair', win0, frameCol(), { streak: false });
    for (let f = 1; f < floors; f++) {
      const v0 = PLINTH + f * FH;
      const hl = { x: u + 0.6, y: v0 + 1.55, w: 1.2, h: 1.05, depth: 0.12 };
      panel(side, mat, u, v0, bw, FH, [hl], tiled ? { tint } : { tile: tileFor(v0), tint: panelTint() });
      addWindow(side, 'stair', hl, frameCol(), { streak: !tiled });
    }
    attika(side, u, bw);

    // entrance landing, steps, canopy, lamp, house number, bell panel
    const cTint = mul(pal.panel, 0.92);
    sideBox(side, M.concrete, u - 0.2, u + bw + 0.2, -0.3, 0.3, -1.9, 0, { tint: cTint, skip: 'ib' });
    sideBox(side, M.concrete, u - 0.2, u + bw + 0.2, -0.3, 0.15, -2.3, -1.9, { tint: cTint, skip: 'ib' });
    sideBox(side, M.concrete, u - 0.3, u + bw + 0.3, 2.7, 2.86, -1.7, 0, { tint: cTint, skip: 'i' });
    sideBox(side, M.metal, u - 0.32, u + bw + 0.32, 2.84, 2.9, -1.72, 0, { skip: 'ib' });
    sideBox(side, M.galv, u + 0.12, u + 0.34, 1.05, 1.55, -0.03, 0, { skip: 'i' });
    details.entranceLamps.push(side.p(u + bw / 2, 2.66, -0.85));
    details.lightPools.push({ pos: side.p(u + bw / 2, 0.33, -1.2), r: 2.6, kind: 'entrance' });
    if (nr) ctx.sign(side, `nr${nr}`, u + bw - 0.22, 2.15, 0.32, 0.24, -0.012);
    for (const [d0, d1, y] of [[-1.9, 0, 0.3], [-2.3, -1.9, 0.15]]) {
      const a = side.p(u - 0.2, 0, d0), b = side.p(u + bw + 0.2, 0, d1);
      ctx.ground.push({ x0: Math.min(a.x, b.x), x1: Math.max(a.x, b.x), z0: Math.min(a.z, b.z), z1: Math.max(a.z, b.z), y });
    }
  }

  function loggiaBay(side, u, bw, mirror) {
    const accent = pal.accent;
    panel(side, M.waschbeton, u, -0.4, bw, PLINTH + 0.2, [], { tint: pal.plinth });
    const concreteTint = mul(pal.panel, 0.94);
    const tilesParapet = pal.parapet === 'tiles';
    for (let f = 0; f < floors; f++) {
      const y = PLINTH + f * FH;
      const yc = y + FH - 0.2;
      // slab edge, piers
      panel(side, M.concrete, u, y - 0.2, bw, 0.2, [], { tint: concreteTint });
      panel(side, M.concrete, u, y, 0.08, FH - 0.2, [], { tint: concreteTint });
      panel(side, M.concrete, u + bw - 0.08, y, 0.08, FH - 0.2, [], { tint: concreteTint });
      // parapet with metal coping
      panel(side, tilesParapet ? M.tiles : M.ribbed, u + 0.08, y, bw - 0.16, 1.05, [], { tint: tilesParapet ? pal.tile : accent, localV: !tilesParapet });
      sideBox(side, M.galv, u + 0.08, u + bw - 0.08, y + 1.05, y + 1.09, -0.03, 0.12, { skip: 'il' });
      // the recess: floor, ceiling, side walls, back wall with door and window
      const ui0 = u + 0.08, ui1 = u + bw - 0.08;
      const fl = mul(concreteTint, 0.75), cl = mul(concreteTint, 0.55);
      const sc = M.concrete.userData.uvScale;
      batch.quad(M.concrete, side.p(ui0, yc, 0), side.p(ui1, yc, 0), side.p(ui1, yc, LD), side.p(ui0, yc, LD), DOWN,
        [ui0 * sc, 0, ui1 * sc, 0, ui1 * sc, LD * sc, ui0 * sc, LD * sc], [cl, cl, mul(cl, 0.75), mul(cl, 0.75)]);
      if (!flat) {
        batch.quad(M.concrete, side.p(ui0, y, 0.12), side.p(ui1, y, 0.12), side.p(ui1, y, LD), side.p(ui0, y, LD), UP,
          [ui0 * sc, 0, ui1 * sc, 0, ui1 * sc, LD * sc, ui0 * sc, LD * sc], [fl, fl, mul(fl, 0.7), mul(fl, 0.7)]);
        const sw = mul(concreteTint, 0.8), swi = mul(concreteTint, 0.55);
        batch.quad(M.concrete, side.p(ui0, y, 0), side.p(ui0, y, LD), side.p(ui0, yc, LD), side.p(ui0, yc, 0), side.U,
          [0, y * sc, LD * sc, y * sc, LD * sc, yc * sc, 0, yc * sc], [sw, swi, swi, sw]);
        batch.quad(M.concrete, side.p(ui1, y, 0), side.p(ui1, y, LD), side.p(ui1, yc, LD), side.p(ui1, yc, 0), side.nU,
          [0, y * sc, LD * sc, y * sc, LD * sc, yc * sc, 0, yc * sc], [sw, swi, swi, sw]);
      }
      const winW = bw >= 3.4 ? 1.5 : 1.2;
      const doorX = mirror ? ui1 - 0.2 - 0.85 : ui0 + 0.2;
      const winX = mirror ? doorX - 0.25 - winW : doorX + 0.85 + 0.25;
      const door = { x: doorX, y: y + 0.02, w: 0.85, h: 2.2, depth: 0.12 };
      const win = { x: winX, y: y + 0.85, w: winW, h: 1.5, depth: 0.12 };
      const holes = winX > ui0 + 0.05 && winX + winW < ui1 - 0.05 ? [door, win] : [door];
      panel(side, M.facade, ui0, y, ui1 - ui0, yc - y, holes, { d: LD, tile: 0, tint: mul(pal.panel, 0.95), ao: 0.72 });
      addWindow(side, 'ldoor', door, frameCol(), { d: LD, streak: false, sill: false });
      if (holes.length > 1) addWindow(side, winW > 1.3 ? 'lwin' : 'narrow', win, frameCol(), { d: LD, streak: false });

      // what people keep on their loggia
      const r = flat ? 1 : rng.next();
      if (r < 0.34) {
        const fx = ui0 + 0.4 + rng.next() * Math.max(0.1, ui1 - ui0 - 1.4);
        details.flowerBoxes.push(side.matrix(fx + 0.5, y + 1.09, 0.2));
      } else if (r < 0.5 && f > 0) {
        const k = 2 + rng.int(0, 3);
        for (let i = 0; i < k; i++) {
          const lx = ui0 + 0.3 + rng.next() * (ui1 - ui0 - 0.6);
          details.laundry.push({ m: side.matrix(lx, y + 1.95, 0.55 + rng.next() * 0.4), w: 0.4 + rng.next() * 0.5, h: 0.35 + rng.next() * 0.45, c: rng.next() });
        }
      }
      if (!flat && rng.chance(0.08)) details.awnings.push({ m: side.matrix((ui0 + ui1) / 2, yc - 0.05, 0.02), w: ui1 - ui0, c: rng.next() });
    }
    panel(side, M.concrete, u, top - 0.2, bw, 0.2, [], { tint: mul(pal.panel, 0.94) });
    attika(side, u, bw);
  }

  /** Window bays filling u0..u1 on a facade. */
  function* fillSpan(side, u0, u1) {
    const s = u1 - u0;
    if (s < 0.05) return;
    if (s < 1.6) { solidBay(side, u0, s, -1); return; }
    const k = Math.max(1, Math.round(s / 3.0));
    const bw = s / k;
    for (let i = 0; i < k; i++) {
      windowBay(side, u0 + i * bw, bw, bw >= 2.9 && i % 2 === 0 ? 'W' : bw >= 2.9 ? 'N' : bw >= 2.3 ? 'W' : 'N');
      if (i % 4 === 3) yield;
    }
  }

  // ------------------------------------------------------------------ facades
  const stairs = [];
  for (const ed of edges) {
    const side = Side.fromEdge(ed.a, ed.b, ed.nrm);
    const L = ed.len;
    // edge parameter t runs from a; u runs from O
    const toU = (t) => (side.O.x === ed.a[0] && side.O.z === ed.a[1] ? t : L - t);
    if (ed.role === 'front') {
      const ents = ed.ents.map((e) => ({ u: Math.max(1.2, Math.min(L - 1.2, toU(e.t))), nr: e.nr })).sort((a, b) => a.u - b.u);
      const kept = [];
      for (const e of ents) if (!kept.length || e.u - kept[kept.length - 1].u > 3.2) kept.push(e);
      let u = 0;
      for (const e of kept) {
        const s0 = e.u - 1.2;
        if (L < 2.4) break;
        yield* fillSpan(side, u, s0);
        stairBay(side, s0, e.nr);
        stairs.push(side.p(e.u, 0, 4.0));
        u = s0 + 2.4;
      }
      yield* fillSpan(side, u, L);
    } else if (ed.role === 'plain') {
      yield* fillSpan(side, 0, L);
    } else if (ed.role === 'back') {
      const k = Math.max(1, Math.round(L / 3.6));
      const bw = L / k;
      for (let i = 0; i < k; i++) {
        const loggia = bw >= 2.9 && floors >= 4 && (k < 3 ? i === 0 : i % 4 === 0 || i % 4 === 3);
        if (loggia) loggiaBay(side, i * bw, bw, i % 4 === 0);
        else windowBay(side, i * bw, bw, 'W');
        if (i % 4 === 3) yield;
      }
    } else if (ed.role === 'gable' && ed.mural) {
      paintedGable(side, L, ed.mural);
    } else if (ed.role === 'gable' && ed.loggias) {
      // a pair of loggias in the middle, one for each end flat, windows towards the corners
      const k = Math.max(1, Math.round(L / 3.0));
      const bw = L / k, mid = (k - 1) / 2;
      for (let i = 0; i < k; i++) {
        if (Math.abs(i - mid) < 1 && bw >= 2.9) loggiaBay(side, i * bw, bw, i > mid);
        else windowBay(side, i * bw, bw, 'W');
      }
    } else if (ed.role === 'gable') {
      const k = Math.max(1, Math.round(L / 3.0));
      const bw = L / k;
      for (let i = 0; i < k; i++) {
        if (tower && bw >= 2.6) windowBay(side, i * bw, bw, 'W');
        else solidBay(side, i * bw, bw, i, k);
      }
    } else {
      solidBay(side, 0, L, -1);
    }
    // roof edge coping
    sideBox(side, M.metal, -0.06, L + 0.06, top + 0.88, top + 0.97, -0.06, 0.32, { skip: 'i', cast: false });
    // top: up to where the wall blocks; a metre above the roof so you can't walk off it
    ctx.colliders.push({ seg: [ed.a[0], ed.a[1], ed.b[0], ed.b[1]], top: top + 1.75 });
    yield;
  }

  // ------------------------------------------------------------------ roof
  const roofY = top + 0.75;
  {
    const contour = poly.map(([x, z]) => new THREE.Vector2(x, z));
    const tris = THREE.ShapeUtils.triangulateShape(contour, []);
    const pos = [], idx = [];
    for (const [x, z] of poly) pos.push(x, roofY, z);
    for (const t of tris) idx.push(t[0], t[1], t[2]);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    // make sure the roof faces up
    if (g.attributes.normal.getY(0) < 0) { const I = g.index.array; for (let i = 0; i < I.length; i += 3) { const t = I[i + 1]; I[i + 1] = I[i + 2]; I[i + 2] = t; } g.computeVertexNormals(); }
    batch.add(M.roof, g, new THREE.Matrix4(), { uv: 'world', uvScale: 0.5, cast: false });
  }
  // lift machine rooms over the stairwells, vents, antennas
  for (const p of stairs) {
    if (!pointInPolygon(p.x, p.z, poly)) continue;
    const ry = Math.atan2(-rect.dirZ, rect.dirX);
    const big = floors >= 9;
    if (big) {
      batch.box(M.concrete, p.x, roofY + 1.4, p.z, 3.4, 2.8, 5.2, { ry: ry + Math.PI / 2, color: mul(pal.panel, 0.9) });
      batch.box(M.metal, p.x, roofY + 2.85, p.z, 3.6, 0.1, 5.4, { ry: ry + Math.PI / 2 });
    } else {
      batch.box(M.concrete, p.x, roofY + 1.0, p.z, 2.6, 2.0, 3.0, { ry: ry + Math.PI / 2, color: mul(pal.panel, 0.9) });
    }
    solidBox(ctx, p.x, p.z, big ? 3.4 : 2.6, big ? 5.2 : 3.0, ry + Math.PI / 2, roofY + (big ? 2.9 : 2.0));
  }
  const area = Math.abs(polygonArea(poly));
  const nAnt = Math.min(40, Math.round(area / 90));
  for (let k = 0, tries = 0; k < nAnt && tries < nAnt * 10; tries++) {
    const x = rect.cx + (rng.next() - 0.5) * rect.len * Math.abs(rect.dirX) + (rng.next() - 0.5) * rect.wid * Math.abs(rect.dirZ);
    const z = rect.cz + (rng.next() - 0.5) * rect.len * Math.abs(rect.dirZ) + (rng.next() - 0.5) * rect.wid * Math.abs(rect.dirX);
    if (!pointInPolygon(x, z, poly)) continue;
    if (residential && (!flat || k % 4 === 0)) details.antennas.push({ x, y: roofY, z, ry: rng.next() * Math.PI, h: 2.5 + rng.next() * 2.5 });
    if (k % 3 === 0 && !flat) batch.box(M.concrete, x, roofY + 0.45, z, 0.5, 0.9, 0.5, { color: mul(pal.panel, 0.8) });
    k++;
  }
  ctx.solids?.push({ poly, y: roofY });
  details.footprints.push(poly);
  batch.noCast = false;
  return { top, edges };
}
