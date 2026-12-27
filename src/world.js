import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import MAP from './data/map.json';
import { GeoBatch } from './geobatch.js';
import { WindowSystem } from './windows.js';
import { buildSlabSteps } from './plattenbau.js';
import { buildHouse, buildGarage, buildShed, buildShop } from './houses.js';
import { DRIVABLE, WALKWAYS, roadWidth, ribbon, dashes, kerbs, zebra, fillPolygon, slab, track } from './roads.js';
import * as P from './props.js';
import { Vegetation } from './vegetation.js';
import { Fleet, Traffic, TramFleet, tramLoops } from './vehicles.js';
import { buildTatra } from './tatra.js';
import { tramServices, stationsOn, buildTrams } from './tramlines.js';
import { GlowPoints, FarRing, Skyline } from './landmarks.js';
import { Signs, pedestrianLensTextures } from './signs.js';
import { Grid, colliderBox, polyBox } from './player.js';
import { Rng, TileNoise, smoothstep } from './util.js';
import { pairs, cleanPolygon, polygonArea, pointInPolygon, minRect, centroid, bbox, distToSegment, Path, chainLines, polylineLength } from './geo.js';

// The estate around 52.5476 N, 13.5639 E in Berlin-Marzahn, rebuilt from OpenStreetMap
// (© OpenStreetMap contributors, ODbL) and dressed as it would have looked in October 1984.
//
// The map reaches 2.3 km out (tools/osm-radii.mjs); you can walk about 1 km and fly about
// 1.4 km from the start. Detail is built around wherever you are: buildings with real window
// openings close by, painted windows further out, plain blocks on the horizon. buildArea()
// builds all of that around a point; when you have moved far enough from it, the next area is
// built around where you are heading, a few milliseconds per frame, sent to the GPU a few
// meshes at a time, and swapped in while you are still well inside the old one. Everything in
// an area that is placed at random is seeded by where it is, so the new build looks the same
// as the old one where they overlap. Traffic, trams and the skyline are built once.

const V = (x, y, z) => new THREE.Vector3(x, y, z);

// Plattenbau palettes: tints multiplied into the textures.
const PALETTES = [
  { panel: [1.0, 0.95, 0.86], accent: [0.8, 0.42, 0.27], tile: [0.62, 0.38, 0.24], plinth: [0.78, 0.74, 0.7], stair: 'tiles', gable: 'stripe', parapet: 'ribbed' },
  { panel: [0.95, 0.95, 0.93], accent: [0.92, 0.68, 0.3], tile: [0.9, 0.82, 0.62], plinth: [0.66, 0.64, 0.61], stair: 'facade', gable: 'checker', parapet: 'ribbed' },
  { panel: [0.98, 0.94, 0.85], accent: [0.52, 0.64, 0.5], tile: [0.42, 0.55, 0.46], plinth: [0.74, 0.72, 0.68], stair: 'tiles', gable: 'edges', parapet: 'ribbed' },
  { panel: [0.93, 0.93, 0.91], accent: [0.56, 0.64, 0.74], tile: [0.6, 0.66, 0.76], plinth: [0.7, 0.69, 0.66], stair: 'facade', gable: 'band', parapet: 'ribbed' },
  { panel: [1.0, 0.94, 0.84], accent: [0.85, 0.5, 0.3], tile: [0.8, 0.5, 0.33], plinth: [0.75, 0.7, 0.66], stair: 'facade', gable: 'checker', parapet: 'tiles' },
  { panel: [0.97, 0.97, 0.96], accent: [0.88, 0.88, 0.85], tile: [0.48, 0.32, 0.26], plinth: [0.6, 0.58, 0.56], stair: 'tiles', gable: 'plain', parapet: 'ribbed' },
];
const SCHOOL = { panel: [0.95, 0.93, 0.88], accent: [0.8, 0.8, 0.78], tile: [0.75, 0.42, 0.28], plinth: [0.66, 0.64, 0.61], stair: 'facade', gable: 'stripe', parapet: 'ribbed', frame: 0xd9d4c6 };

// Painted gables: a point inside the building (map metres), the way the gable faces (x east,
// z south) and the painting (textures.js). Two of the three identical 11-storey slabs at
// Oppermannstraße have abstract paintings on their west gables; the southern one is plain.
const MURALS = [
  { at: [22, -35], facing: [-1, 0], design: 'chain' }, // middle slab
  { at: [51, -88], facing: [-1, 0], design: 'emblem' }, // northern slab
];
// Slabs whose loggias face given ways (x east, z south), wherever their doors are. All three
// at Oppermannstraße have them on the south side and the east gable, only windows on the north.
const LOGGIAS = [
  { at: [-8, 23], facing: [[0, 1], [1, 0]] }, // southern slab
  { at: [22, -35], facing: [[0, 1], [1, 0]] }, // middle slab
  { at: [51, -88], facing: [[0, 1], [1, 0]] }, // northern slab
];

// Street names as they were in 1984, where OSM has no old_name for them.
const NAMES_1984 = { 'Landsberger Allee': 'Leninallee' };

const hashStr = (s) => { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return h >>> 0; };
/** A random stream that depends only on what it is for and where: the same in every build. */
function rngAt(...keys) {
  let h = 2166136261;
  for (const k of keys) {
    if (typeof k === 'number') h = Math.imul(h ^ Math.round(k * 10), 16777619);
    else for (let i = 0; i < k.length; i++) h = Math.imul(h ^ k.charCodeAt(i), 16777619);
    h = Math.imul(h ^ (h >>> 15), 2246822519);
  }
  return new Rng(h >>> 0);
}

/** Traffic lights all run on one cycle: cars green 0-26 s, yellow, red 29-44 (pedestrians walk 30-40). */
class Lights {
  constructor() { this.t = 0; this.cycle = 44; }
  get phase() { return this.t % this.cycle; }
  carsMustStop() { return this.phase > 26.5; }
  pedGreen() { const p = this.phase; return p > 30 && p < 40; }
  update(dt) {
    this.t += dt;
    const p = this.phase;
    const on = (m, v) => { m.emissiveIntensity = v ? 1.1 : 0.015; };
    on(this.mats.green, p < 26);
    on(this.mats.yellow, (p >= 26 && p < 29) || p > 42.5);
    on(this.mats.red, p >= 29 && p <= 42.5);
    on(this.mats.pedGreen, this.pedGreen());
    on(this.mats.pedRed, !this.pedGreen());
  }
}

/** Grid index of polyline segments (roads, paths) for nearest queries. */
class SegIndex {
  constructor(cell = 16) { this.cell = cell; this.map = new Map(); }
  key(i, j) { return i * 73856093 ^ j * 19349663; }
  add(ax, az, bx, bz, data) {
    const c = this.cell, r = (data.w ?? 0) / 2 + 1;
    const seg = { ax, az, bx, bz, data };
    for (let i = Math.floor((Math.min(ax, bx) - r) / c); i <= Math.floor((Math.max(ax, bx) + r) / c); i++) {
      for (let j = Math.floor((Math.min(az, bz) - r) / c); j <= Math.floor((Math.max(az, bz) + r) / c); j++) {
        const k = this.key(i, j);
        if (!this.map.has(k)) this.map.set(k, []);
        this.map.get(k).push(seg);
      }
    }
  }
  addLine(pts, data) { for (let i = 0; i < pts.length - 1; i++) this.add(pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1], data); }
  nearest(x, z, maxR = 30, filter = null) {
    const c = this.cell, n = Math.ceil(maxR / c);
    let best = null, bd = maxR;
    const ci = Math.floor(x / c), cj = Math.floor(z / c);
    for (let i = ci - n; i <= ci + n; i++) for (let j = cj - n; j <= cj + n; j++) {
      const l = this.map.get(this.key(i, j));
      if (!l) continue;
      for (const s of l) {
        if (filter && !filter(s.data)) continue;
        const d = distToSegment(x, z, s.ax, s.az, s.bx, s.bz);
        if (d < bd) { bd = d; best = s; }
      }
    }
    if (!best) return null;
    const dx = best.bx - best.ax, dz = best.bz - best.az, l2 = dx * dx + dz * dz || 1e-9;
    const t = Math.max(0, Math.min(1, ((x - best.ax) * dx + (z - best.az) * dz) / l2));
    const l = Math.sqrt(l2);
    return { d: bd, data: best.data, px: best.ax + dx * t, pz: best.az + dz * t, dir: [dx / l, dz / l] };
  }
  /** Is (x, z) on the surface of some segment (within its half width)? */
  inside(x, z, filter = null, margin = 0) {
    const l = this.map.get(this.key(Math.floor(x / this.cell), Math.floor(z / this.cell)));
    if (!l) return false;
    for (const s of l) {
      if (filter && !filter(s.data)) continue;
      if (distToSegment(x, z, s.ax, s.az, s.bx, s.bz) < s.data.w / 2 + margin) return true;
    }
    return false;
  }
}

/** Grid of things with a position (buildings), for "what is near here". */
class PointGrid {
  constructor(cell = 100) { this.cell = cell; this.map = new Map(); }
  key(i, j) { return i * 73856093 ^ j * 19349663; }
  add(x, z, item) {
    const k = this.key(Math.floor(x / this.cell), Math.floor(z / this.cell));
    if (!this.map.has(k)) this.map.set(k, []);
    this.map.get(k).push(item);
  }
  *near(x, z, r) {
    const c = this.cell;
    for (let i = Math.floor((x - r) / c); i <= Math.floor((x + r) / c); i++) {
      for (let j = Math.floor((z - r) / c); j <= Math.floor((z + r) / c); j++) yield* this.map.get(this.key(i, j)) ?? [];
    }
  }
}

/** Coarse raster of where things stand (buildings, roads, paved areas) to keep clutter off them. */
class Occupancy {
  constructor(R, cell = 1, cx = 0, cz = 0) {
    this.R = R; this.cell = cell; this.n = Math.ceil((2 * R) / cell);
    this.x0 = cx - R; this.z0 = cz - R;
    this.a = new Uint8Array(this.n * this.n);
  }
  idx(x, z) {
    const i = Math.floor((x - this.x0) / this.cell), j = Math.floor((z - this.z0) / this.cell);
    if (i < 0 || j < 0 || i >= this.n || j >= this.n) return -1;
    return j * this.n + i;
  }
  set(x, z, v = 1) { const k = this.idx(x, z); if (k >= 0) this.a[k] = Math.max(this.a[k], v); }
  get(x, z) { const k = this.idx(x, z); return k < 0 ? 255 : this.a[k]; }
  /** Mark the inside of a polygon (scanline fill, one row per cell). */
  polygon(poly, v = 1) {
    const b = bbox(poly), c = this.cell, n = poly.length, xs = [];
    for (let z = Math.max(b.z0, this.z0); z <= Math.min(b.z1, this.z0 + 2 * this.R); z += c) {
      xs.length = 0;
      for (let i = 0; i < n; i++) {
        const [ax, az] = poly[i], [bx, bz] = poly[(i + 1) % n];
        if ((az <= z && bz > z) || (bz <= z && az > z)) xs.push(ax + ((z - az) / (bz - az)) * (bx - ax));
      }
      xs.sort((p, q) => p - q);
      for (let k = 0; k + 1 < xs.length; k += 2) {
        for (let x = Math.max(xs[k], this.x0); x <= Math.min(xs[k + 1], this.x0 + 2 * this.R); x += c) this.set(x, z, v);
      }
    }
  }
  line(pts, w, v = 1) {
    const c = this.cell, r = w / 2;
    for (let i = 0; i < pts.length - 1; i++) {
      const [ax, az] = pts[i], [bx, bz] = pts[i + 1];
      if (Math.max(ax, bx) + r < this.x0 || Math.min(ax, bx) - r > this.x0 + 2 * this.R || Math.max(az, bz) + r < this.z0 || Math.min(az, bz) - r > this.z0 + 2 * this.R) continue;
      for (let z = Math.min(az, bz) - r; z <= Math.max(az, bz) + r; z += c) for (let x = Math.min(ax, bx) - r; x <= Math.max(ax, bx) + r; x += c) {
        if (distToSegment(x, z, ax, az, bx, bz) <= r) this.set(x, z, v);
      }
    }
  }
  free(x, z, r = 0) {
    if (this.get(x, z)) return false;
    if (r > 0) for (const [dx, dz] of [[r, 0], [-r, 0], [0, r], [0, -r]]) if (this.get(x + dx, z + dz)) return false;
    return true;
  }
}

/** Distance from (x, z) to a bounding box (0 inside). */
const bbDist = (b, x, z) => Math.hypot(Math.max(b.x0 - x, 0, x - b.x1), Math.max(b.z0 - z, 0, z - b.z1));

export function buildWorld({ scene, T, M, env, quality, renderer = null, onProgress: report = () => {} }) {
  // loading steps and how long they take (window.__timings, next to the textures')
  let stepT = performance.now(), stepName = null;
  const onProgress = (name) => {
    const now = performance.now();
    if (stepName) (window.__timings ??= []).push([stepName, Math.round(now - stepT)]);
    stepName = name; stepT = now;
    report(name);
  };
  // detail around wherever you are
  const R_FULL = quality.low ? 160 : 230; // buildings with real window openings
  const R_MED = quality.low ? 450 : 620; // buildings with painted windows
  const R_GROUND = 790; // roads and areas
  const R_TREES = quality.low ? 300 : 400;
  const R_TREE_LITE = quality.low ? 140 : 200; // beyond this trees use the lighter model
  const R_PROPS = quality.low ? 260 : 340;
  const R_KERBS = R_PROPS + 50; // kerbs, sleepers and the like, where you can see them
  // the area you can explore, around the start point
  const R_WALK = quality.low ? 820 : 1040;
  const R_FLY = quality.low ? 1100 : 1360;
  // a new area is built when you are this far from the middle of the current one
  const REFOCUS = quality.low ? 100 : 130;
  const R_HORIZON = quality.low ? 2200 : 3000; // the far ring of high-rises ends here (it is all haze beyond)
  const BUDGET_MS = quality.low ? 3 : 5; // time per frame for building the next area

  const signs = new Signs(T.signs);

  M.marking = new THREE.MeshStandardMaterial({ color: 0xd6d4ca, roughness: 0.75, vertexColors: true, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  M.puddle = new THREE.MeshStandardMaterial({ color: 0x15161a, roughness: 0.03, metalness: 0.1, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3, envMapIntensity: 1.4 });
  M.marking.userData.uvScale = 1;

  // materials used by every area (made once)
  const shared = (m) => { m.userData.shared = true; return m; };
  const sleeperMat = shared(Object.assign(M.concrete.clone(), { vertexColors: false }));
  sleeperMat.color.set(0x8f8a82);
  const antennaMat = shared(Object.assign(M.galv.clone(), { vertexColors: false, side: THREE.DoubleSide }));
  const laundryMat = shared(new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, roughness: 0.9 }));
  const awningMat = (() => {
    const c = document.createElement('canvas');
    c.width = 64; c.height = 8;
    const g = c.getContext('2d');
    for (let i = 0; i < 8; i++) { g.fillStyle = i % 2 ? '#ffffff' : '#7a7a7a'; g.fillRect(i * 8, 0, 8, 8); }
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.userData.shared = true;
    return shared(new THREE.MeshStandardMaterial({ map: t, side: THREE.DoubleSide, roughness: 0.85 }));
  })();
  const poolMat = shared(new THREE.MeshBasicMaterial({ map: T.pool, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -6 }));
  const footMat = shared(new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }));
  const antennaGeo = P.antennaGeometry();
  const flowerGeo = P.flowerBoxGeometry(new Rng(5));
  const laundryGeo = new THREE.PlaneGeometry(1, 1).translate(0, -0.5, 0);
  const awningGeo = new THREE.PlaneGeometry(1, 1.0).translate(0, -0.5, 0).rotateX(-0.95);
  const poolGeo = new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2);
  for (const g of [antennaGeo, flowerGeo, laundryGeo, awningGeo, poolGeo]) g.userData.shared = true;

  // ------------------------------------------------------------------------ map data
  onProgress('Karte lesen');
  const roads = MAP.roads.map((r) => ({ ...r, pts: pairs(r.p), w: roadWidth(r) })).filter((r) => r.pts.length > 1);
  for (const r of roads) r.bb = bbox(r.pts);
  const drivable = roads.filter((r) => DRIVABLE.has(r.t));
  const walkways = roads.filter((r) => WALKWAYS.has(r.t));
  const roadIdx = new SegIndex(16);
  for (const r of drivable) roadIdx.addLine(r.pts, { w: r.w, road: r, drive: true });
  for (const r of walkways) roadIdx.addLine(r.pts, { w: r.w, road: r, drive: false });
  const roadDist = (x, z) => roadIdx.nearest(x, z, 60, (d) => d.drive)?.d ?? 60;
  const areas = MAP.areas.map((a) => ({ ...a, poly: cleanPolygon(pairs(a.p), 0.3, 2) })).filter((a) => a.poly.length >= 3);
  for (const a of areas) { a.bb = bbox(a.poly); a.c = centroid(a.poly); }
  const entrances = MAP.entrances.map(([x, z, nr]) => ({ x, z, nr }));
  const crossings = MAP.nodes.crossing.map(([x, z, kind, ref]) => ({ x, z, kind, ref }));
  const crossIdx = new SegIndex(10);
  for (const c of crossings) crossIdx.add(c.x, c.z, c.x, c.z, { w: 4.4 });
  const tramLines = MAP.rails.filter((r) => r.t === 'tram' && !r.tn).map((r) => pairs(r.p)).map((pts) => ({ pts, bb: bbox(pts) }));
  const tramChains = chainLines(tramLines.map((l) => l.pts)).map((pts) => ({ pts, bb: bbox(pts) }));
  const tramIdx = new SegIndex(20);
  tramChains.forEach((c, i) => tramIdx.addLine(c.pts, { w: 3, i }));
  const barriers = MAP.barriers.map((b) => { const pts = pairs(b.p); return { ...b, pts, bb: bbox(pts) }; });

  // buildings: what each one is, worked out once
  const shopNodes = MAP.nodes.shop;
  const bIdx = new PointGrid(100);
  const blds = [];
  for (const b of MAP.buildings) {
    const poly = cleanPolygon(pairs(b.p));
    if (poly.length < 3) continue;
    const area = Math.abs(polygonArea(poly));
    const c = centroid(poly);
    const t = b.t, lv = b.lv;
    const isShop = ['retail', 'commercial', 'supermarket'].includes(t) || (b.use && /supermarket|mall|convenience|kiosk|bakery/.test(b.use)) || shopNodes.some(([x, z]) => pointInPolygon(x, z, poly));
    const kind = ['garage', 'garages'].includes(t) ? 'garage'
      : ['shed', 'carport', 'roof', 'greenhouse', 'farm_auxiliary', 'service', 'pavilion', 'parking', 'ruins'].includes(t) || area < 22 ? 'shed'
        : isShop && (lv ?? 1) <= 2 ? 'shop'
          : (lv ?? 0) >= 4 || (['apartments', 'dormitory'].includes(t) && (lv ?? 0) >= 3) ? 'slab'
            : ['school', 'kindergarten', 'civic', 'office', 'public', 'sports_hall', 'sports_centre', 'fire_station', 'industrial', 'commercial', 'retail'].includes(t) || area > 450 ? 'school'
              : 'house';
    const rec = { b, poly, area, c, bb: bbox(poly), seed: hashStr(b.p.slice(0, 4).join(',')), kind };
    blds.push(rec);
    bIdx.add(c[0], c[1], rec);
  }
  // the big supermarkets are the Kaufhallen (one per neighbourhood), the other shops HO
  {
    const shops = blds.filter((r) => r.kind === 'shop').sort((a, b) => b.area - a.area);
    const halls = [];
    for (const r of shops) {
      if (r.area < 700 || halls.some((h) => Math.hypot(h.c[0] - r.c[0], h.c[1] - r.c[1]) < 600)) continue;
      r.kaufhalle = true;
      halls.push(r);
    }
  }
  const entrancesNear = (rec) => (rec.ents ??= entrances.filter((e) => Math.abs(e.x - rec.c[0]) < 120 && Math.abs(e.z - rec.c[1]) < 120 && rec.poly.some((p) => Math.hypot(p[0] - e.x, p[1] - e.z) < 80)));

  // ------------------------------------------------------------------------ traffic lights
  const lights = new Lights();
  const lens = pedestrianLensTextures();
  for (const t of Object.values(lens)) t.userData.shared = true;
  {
    const mk = (color, map) => shared(new THREE.MeshStandardMaterial({ color: 0x222222, emissive: color, emissiveIntensity: 0, emissiveMap: map ?? null, roughness: 0.3 }));
    lights.mats = { red: mk(0xff2a10), yellow: mk(0xffa000), green: mk(0x30ff60), pedRed: mk(0xff2a10, lens.stand), pedGreen: mk(0x30ff60, lens.walk) };
  }

  // ------------------------------------------------------------------------ moving traffic
  onProgress('Verkehr');
  const CAR_NEAR = quality.low ? 35 : 60; // metres up to which cars are drawn in full detail
  const traffic = (() => {
    const fleet = new Fleet(T, { moving: true, near: CAR_NEAR });
    const main = drivable.filter((r) => ['primary', 'secondary', 'tertiary'].includes(r.t));
    const directed = [];
    for (const r of main) {
      const pts = r.ow === -1 ? r.pts.slice().reverse() : r.pts;
      if (r.ow) directed.push({ pts, offset: 0, w: r.w });
      else { directed.push({ pts, offset: r.w / 4, w: r.w }); directed.push({ pts: pts.slice().reverse(), offset: r.w / 4, w: r.w }); }
    }
    // chain lines head to tail only, so one-way carriageways keep their direction
    const key = (p) => Math.round(p[0] / 0.8) + ',' + Math.round(p[1] / 0.8);
    const starts = new Map();
    directed.forEach((d, i) => { const k = key(d.pts[0]); if (!starts.has(k)) starts.set(k, []); starts.get(k).push(i); });
    const ends = new Set(directed.map((d) => key(d.pts[d.pts.length - 1])));
    const used = new Set();
    const chains = [];
    const order = directed.map((d, i) => i).sort((a, b) => (ends.has(key(directed[a].pts[0])) ? 1 : 0) - (ends.has(key(directed[b].pts[0])) ? 1 : 0));
    for (const i0 of order) {
      if (used.has(i0)) continue;
      used.add(i0);
      let pts = directed[i0].pts.slice();
      const offset = directed[i0].offset;
      for (;;) {
        const tail = pts[pts.length - 1], prev = pts[pts.length - 2];
        const cands = (starts.get(key(tail)) || []).filter((j) => !used.has(j) && Math.abs(directed[j].offset - offset) < 0.5);
        if (!cands.length) break;
        const dx = tail[0] - prev[0], dz = tail[1] - prev[1], l = Math.hypot(dx, dz) || 1;
        let best = -1, bd = 0.3;
        for (const j of cands) {
          const p = directed[j].pts;
          const ex = p[1][0] - p[0][0], ez = p[1][1] - p[0][1], el = Math.hypot(ex, ez) || 1;
          const d = (dx * ex + dz * ez) / (l * el);
          if (d > bd) { bd = d; best = j; }
        }
        if (best < 0) break;
        used.add(best);
        pts = pts.concat(directed[best].pts.slice(1));
      }
      chains.push({ pts, offset });
    }
    const routes = [];
    const signals = MAP.nodes.signal;
    const longest = chains.filter((c) => polylineLength(c.pts) > 250).sort((a, b) => polylineLength(b.pts) - polylineLength(a.pts));
    for (const c of longest.slice(0, quality.low ? 10 : 28)) {
      const path = new Path(c.pts);
      const stops = [];
      for (const [x, z] of signals) {
        const q = path.project(x, z);
        if (q.d < 9) stops.push(q.s - 6);
      }
      routes.push({ path, offset: c.offset, count: Math.max(1, Math.min(quality.low ? 3 : 5, Math.round(path.length / 180))), vmax: 11, signals: stops });
    }
    const t = new Traffic(fleet, routes, lights, new Rng(1984));
    fleet.build(scene);
    t.fleet = fleet;
    return t;
  })();

  // ------------------------------------------------------------------------ trams
  // two networks to switch between, the BVB lines of October 1984 and today's BVG lines
  // (tramlines.js). Each line runs out along its route and back on the other track, turning
  // round where you can't see them from anywhere you can get to. Its trams are spaced evenly.
  onProgress('Straßenbahnen');
  const TRAM_HIDE = 1000; // trams further than this from you are not drawn
  const TRAM_REACH = R_FLY + TRAM_HIDE + 100;
  const tramVoice = { position: V(0, 0, 0), v: 0 }; // follows the nearest tram, for the sound
  const tramNets = {};
  let tramEra = 'today';
  {
    const chains = chainLines(MAP.rails.filter((r) => r.t === 'tram' && !r.tn).map((r) => pairs(r.p))).filter((c) => polylineLength(c) > 300);
    const loops = tramLoops(chains, { near: R_FLY + 100, reach: TRAM_REACH });
    for (const era of ['1984', 'today']) {
      const services = tramServices(era, { lines: MAP.lines ?? [], nodes: MAP.nodes.tram, loops, reach: TRAM_REACH });
      // successive trams of a line take turns with its destinations (short workings)
      const trams = buildTrams(services, MAP.nodes.tram, (sv, k) => sv.dest.map((d) => signs.tramDest(era, sv.ref, d[k % d.length])));
      const calls = new Map(); // station -> lines calling there
      for (const sv of services) for (const Pth of sv.paths) for (const st of stationsOn(Pth, MAP.nodes.tram)) calls.set(st, new Set([...(calls.get(st) ?? []), sv.ref]));
      const fleet = trams.length ? new TramFleet(buildTatra(M, T, era), trams, TRAM_HIDE) : null;
      if (fleet) { fleet.group.visible = era === tramEra; scene.add(fleet.group); }
      tramNets[era] = { trams, fleet, calls };
    }
  }
  const order = (a, b) => a.localeCompare(b, 'de', { numeric: true });
  const callsAt = (station) => [...(tramNets[tramEra].calls.get(station) ?? [])].sort(order);

  // ------------------------------------------------------------------------ skyline
  // real bearings: Fernsehturm 10.9 km WSW, Kraftwerk Klingenberg 7.5 km SSW. Drawn nearer and
  // scaled down to the same angular size (and ~1.7x larger, or they would be a few pixels wide).
  const realXZ = (lat, lon) => {
    const { lat: lat0, lon: lon0 } = MAP.origin;
    const phi = (lat0 * Math.PI) / 180;
    return [(lon - lon0) * (111412.84 * Math.cos(phi) - 93.5 * Math.cos(3 * phi)), -(lat - lat0) * (111132.92 - 559.82 * Math.cos(2 * phi))];
  };
  const landmark = (lat, lon, at, boost) => { const [rx, rz] = realXZ(lat, lon); return { rx, rz, at, k: (at / Math.hypot(rx, rz)) * boost }; };
  const skyline = new Skyline(scene, T, { tv: landmark(52.520817, 13.409419, 3350, 1.7), plant: landmark(52.4937, 13.4975, 1800, 1.4) });

  // the high-rises on the horizon, as plain blocks; those where an area has real buildings are hidden
  const farRing = new FarRing(scene, T, MAP.far);

  // the ground: one big plane under everything
  {
    const S = 9000, seg = quality.low ? 100 : 150;
    const g = new THREE.PlaneGeometry(S, S, seg, seg);
    g.rotateX(-Math.PI / 2);
    const pos = g.attributes.position;
    const uv = g.attributes.uv;
    const col = new Float32Array(pos.count * 3);
    const nz = new TileNoise(7);
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), z = pos.getZ(i);
      uv.setXY(i, x / 5, -z / 5);
      const n1 = nz.fbm(x / 60 + 100, z / 60 + 100, 1e6, 1e6, 4);
      const n2 = nz.fbm(x / 18 + 300, z / 18 + 300, 1e6, 1e6, 3);
      const dry = smoothstep(0.45, 0.75, n1);
      const worn = smoothstep(0.62, 0.8, n2) * 0.25;
      col[i * 3] = 1 + dry * 0.2 - worn * 0.1;
      col[i * 3 + 1] = 1 + dry * 0.06 - worn * 0.15;
      col[i * 3 + 2] = 1 - dry * 0.25 - worn * 0.1;
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const mesh = new THREE.Mesh(g, M.grass);
    mesh.receiveShadow = true;
    scene.add(mesh);
  }

  // buildings are kept from one area to the next (the same building at the same level of detail
  // comes out the same), so an area only builds what is new to it
  const buildingCache = new Map(); // rec -> { flat, out }
  /** Build one building into its own batch and keep what it made. */
  function* captureBuilding(rec, flat) {
    const { b, poly, c, seed, kind } = rec;
    const batch = new GeoBatch({ chunk: quality.low ? 400 : 200, castOnlyChunked: quality.low });
    batch.noCast = flat;
    const winCalls = [];
    const windows = { add: (...a) => winCalls.push(a) };
    const out = { flat, colliders: [], solids: [], ground: [], signNames: new Set(), res: null,
      details: { entranceLamps: [], lightPools: [], streetLamps: [], flowerBoxes: [], laundry: [], awnings: [], antennas: [], footprints: [] } };
    const signAt = (cell, cc, U, N, w, h) => {
      const a = cc.clone().addScaledVector(U, -w / 2).add(V(0, -h / 2, 0));
      const bq = cc.clone().addScaledVector(U, w / 2).add(V(0, -h / 2, 0));
      const c2 = cc.clone().addScaledVector(U, w / 2).add(V(0, h / 2, 0));
      const d = cc.clone().addScaledVector(U, -w / 2).add(V(0, h / 2, 0));
      batch.quad(M.signs, a, bq, c2, d, N, [cell.u0, cell.v0, cell.u1, cell.v0, cell.u1, cell.v1, cell.u0, cell.v1], [1, 1, 1], { cast: false });
    };
    const sign = (side, name, u, v, w, h, d) => { out.signNames.add(name); signAt(signs.get(name), side.p(u, v, d), side.U, side.N, w, h); };
    const signQuad = (cell, cc, ry, w, h) => signAt(cell, cc, V(Math.cos(ry), 0, -Math.sin(ry)), V(Math.sin(ry), 0, Math.cos(ry)), w, h);
    const ctx = { batch, M, windows, details: out.details, colliders: out.colliders, solids: out.solids, ground: out.ground, signs, sign, signQuad };
    const t = b.t, lv = b.lv;
    if (kind === 'garage') buildGarage(ctx, { poly, seed, roadDist });
    else if (kind === 'shed') buildShed(ctx, { poly, seed, carport: ['carport', 'roof', 'parking'].includes(t) });
    else if (kind === 'shop') buildShop(ctx, { poly, seed, flat, roadDist, sign: rec.kaufhalle ? 'kaufhalle' : 'konsum' });
    else if (kind === 'slab') {
      const key = b.st ?? `${Math.floor(c[0] / 150)},${Math.floor(c[1] / 150)}`;
      const palette = PALETTES[hashStr(key) % PALETTES.length];
      const m = MURALS.find(({ at }) => pointInPolygon(at[0], at[1], poly));
      const mural = m && { mat: M.murals[m.design], facing: m.facing };
      const loggias = LOGGIAS.find(({ at }) => pointInPolygon(at[0], at[1], poly))?.facing;
      out.res = yield* buildSlabSteps(ctx, { poly, levels: lv ?? 5, entrances: entrancesNear(rec), palette, seed, flat, roadDist, mural, loggias, use: ['apartments', 'dormitory', 'residential', 'yes'].includes(t) ? 'residential' : 'generic' });
    } else if (kind === 'school') {
      const levels = lv ?? (t === 'school' ? 4 : t === 'kindergarten' ? 2 : 2);
      yield* buildSlabSteps(ctx, { poly, levels, entrances: entrancesNear(rec), palette: SCHOOL, seed, flat, roadDist, use: 'school' });
    } else {
      const church = t === 'church';
      buildHouse(ctx, {
        poly, seed, flat, roadDist,
        levels: lv ?? (t === 'terrace' ? 2 : 1),
        roof: b.roof === 'flat' ? 'flat' : b.roof === 'hipped' ? 'hipped' : b.roof === 'gabled' ? 'gabled' : undefined,
        pitch: church ? 52 : undefined,
        material: church ? M.tiles : undefined,
        tint: church ? [0.62, 0.32, 0.22] : undefined,
      });
    }
    out.groups = batch.snapshot();
    out.windows = winCalls;
    return out;
  }

  // ------------------------------------------------------------------------ an area
  /**
   * Everything around (cx, cz) that depends on how close it is: roads and areas, buildings at
   * three levels of detail, street furniture, courtyards, trees, parked cars, the ground. A
   * generator: it yields often so it can run a few milliseconds per frame.
   */
  function* buildArea(cx, cz) {
    signs.beginArea();
    const group = new THREE.Group();
    const batch = new GeoBatch({ chunk: quality.low ? 400 : 200, castOnlyChunked: quality.low });
    const windows = new WindowSystem(T, env);
    const colliders = [];
    const solids = []; // roofs: { poly, y, at?(x, z) }
    const ground = [];
    const details = { entranceLamps: [], lightPools: [], streetLamps: [], flowerBoxes: [], laundry: [], awnings: [], antennas: [], footprints: [] };
    const occ = new Occupancy(R_TREES + 20, 1, cx, cz);

    const within = (x, z, r) => (x - cx) ** 2 + (z - cz) ** 2 < r * r;
    const distTo = (pts) => { let d = Infinity; for (const [x, z] of pts) d = Math.min(d, Math.hypot(x - cx, z - cz)); return d; };
    const near = (item, pts, r) => bbDist(item.bb, cx, cz) < r && distTo(pts) < r;

    function signAt(cell, c, U, N, w, h) {
      const a = c.clone().addScaledVector(U, -w / 2).add(V(0, -h / 2, 0));
      const b = c.clone().addScaledVector(U, w / 2).add(V(0, -h / 2, 0));
      const cc = c.clone().addScaledVector(U, w / 2).add(V(0, h / 2, 0));
      const d = c.clone().addScaledVector(U, -w / 2).add(V(0, h / 2, 0));
      batch.quad(M.signs, a, b, cc, d, N, [cell.u0, cell.v0, cell.u1, cell.v0, cell.u1, cell.v1, cell.u0, cell.v1], [1, 1, 1], { cast: false });
    }
    const signQuad = (cell, c, ry, w, h) => signAt(cell, c, V(Math.cos(ry), 0, -Math.sin(ry)), V(Math.sin(ry), 0, Math.cos(ry)), w, h);
    const sign = (side, name, u, v, w, h, d) => signAt(signs.get(name), side.p(u, v, d), side.U, side.N, w, h);
    const ctx = { batch, M, windows, details, colliders, solids, ground, signs, sign, signQuad };
    const groundHeight = (x, z) => {
      let y = 0.03;
      for (const r of ground) {
        if (x < r.x0 || x > r.x1 || z < r.z0 || z > r.z1 || r.y <= y) continue;
        if (r.poly && !pointInPolygon(x, z, r.poly)) continue;
        y = r.y;
      }
      return y;
    };

    // ---------------------------------------------------------------------- roads and paths
    const roadY = 0.025;
    const myDrivable = drivable.filter((r) => near(r, r.pts, R_GROUND));
    for (const r of myDrivable) {
      ribbon(batch, M.asphalt, r.pts, r.w, roadY, { uv: 'world' });
      occ.line(r.pts, r.w + 0.6, 2);
      yield 'road';
    }
    for (const r of walkways) {
      if (!near(r, r.pts, R_GROUND)) continue;
      const sf = r.sf ?? '';
      const h = hashStr(r.p.slice(0, 2).join(','));
      let mat = M.sidewalk, y = 0.038 + (h % 6) * 0.0025;
      if (r.t === 'cycleway' || sf === 'asphalt') mat = M.asphalt;
      if (r.t === 'path' || r.t === 'track' || /unpaved|ground|dirt|grass|compacted|gravel|earth|sand/.test(sf)) mat = M.dirt;
      if (r.t === 'steps') mat = M.concrete;
      if (mat === M.dirt && r.t === 'path' && !sf) mat = (h >> 3) % 2 ? M.dirt : M.sidewalk;
      ribbon(batch, mat, r.pts, r.w, y, { uv: 'along', scale: mat.userData.uvScale });
      occ.line(r.pts, r.w + 0.3, 1);
      yield 'walkway';
    }
    // kerbs, lane markings, zebra crossings close to where you are
    for (const r of myDrivable) {
      if (['service'].includes(r.t) || !near(r, r.pts, R_KERBS)) continue;
      const blocked = (x, z) => roadIdx.inside(x, z, (d) => d.drive && d.road !== r, 0.25) || crossIdx.inside(x, z);
      kerbs(batch, M.concrete, r.pts, r.w, blocked, roadY);
      yield 'kerbs';
    }
    let marked = 0;
    for (const r of myDrivable) {
      if (r.t === 'service' || r.w < 5.5) continue;
      if (!r.ow) dashes(batch, M.marking, r.pts, 0, roadY + 0.004);
      else if ((r.l ?? 1) >= 2) dashes(batch, M.marking, r.pts, 0, roadY + 0.004);
      if (++marked % 20 === 0) yield 'markings';
    }
    for (const c of crossings) {
      if (!within(c.x, c.z, R_GROUND) || !/zebra|marked|traffic_signals|uncontrolled/.test(c.kind + c.ref)) continue;
      const n = roadIdx.nearest(c.x, c.z, 4, (d) => d.drive && d.road.t !== 'service');
      if (n) zebra(batch, M.marking, c.x, c.z, n.dir, n.data.w, roadY + 0.005);
    }
    yield 'markings';

    // ---------------------------------------------------------------------- surfaces
    const myAreas = areas.filter((a) => near(a, a.poly, R_GROUND));
    for (const a of myAreas) {
      if (a.k === 'parking') { fillPolygon(batch, /paving|concrete|grass_paver/.test(a.sf ?? '') ? M.sidewalk : M.asphalt, a.poly, 0.028); occ.polygon(a.poly, 2); }
      else if (a.k === 'paved') { fillPolygon(batch, M.sidewalk, a.poly, 0.032); occ.polygon(a.poly, 1); }
      else if (a.k === 'playground') { fillPolygon(batch, M.sand, a.poly, 0.03); }
      else if (a.k === 'pitch') { fillPolygon(batch, a.sf === 'grass' ? M.grass : M.dirt, a.poly, 0.027, { color: a.sf === 'grass' ? [1, 1, 1] : [1.25, 0.85, 0.7] }); occ.polygon(a.poly, 1); }
      else if (a.k === 'sand') fillPolygon(batch, M.sand, a.poly, 0.03);
      else if (a.k === 'water') { fillPolygon(batch, M.puddle, a.poly, 0.01); occ.polygon(a.poly, 3); colliders.push(...a.poly.map((p, i) => ({ seg: [p[0], p[1], a.poly[(i + 1) % a.poly.length][0], a.poly[(i + 1) % a.poly.length][1]] }))); }
      else if (a.k === 'platform') {
        slab(batch, M.sidewalk, M.concrete, a.poly, 0.25);
        occ.polygon(a.poly, 1);
        ground.push({ poly: a.poly, ...a.bb, y: 0.25 });
      }
      yield 'area ' + a.k;
    }

    // ---------------------------------------------------------------------- tram tracks
    const sleepers = [];
    for (const l of tramLines) {
      if (!near(l, l.pts, R_GROUND)) continue;
      track(batch, M, l.pts, { sleepers, withinDetail: (x, z) => within(x, z, R_KERBS - 20) });
      occ.line(l.pts, 3.2, 2);
      yield 'track';
    }
    if (sleepers.length) {
      const sl = new THREE.InstancedMesh(new THREE.BoxGeometry(0.22, 0.08, 2.3), sleeperMat, sleepers.length);
      const m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = V(0, 1, 0), one = V(1, 1, 1);
      sleepers.forEach(([x, z, ry], i) => sl.setMatrixAt(i, m.compose(V(x, 0.075, z), q.setFromAxisAngle(up, ry), one)));
      sl.receiveShadow = true;
      sl.computeBoundingSphere();
      group.add(sl);
    }
    // catenary: poles beside the tracks, contact and messenger wires
    for (const [ci, chain] of tramChains.entries()) {
      if (!near(chain, chain.pts, R_GROUND)) continue;
      const path = new Path(chain.pts);
      for (let s = 10; s < path.length; s += 34) {
        const [x, z] = path.point(s);
        if (!within(x, z, R_GROUND - 40)) continue;
        const [tx, tz] = path.tangent(s);
        // put the pole on the side away from the neighbouring track
        let side = 1;
        const o = tramIdx.nearest(x - tz * 4, z + tx * 4, 6, (d) => d.i !== ci);
        if (o && o.d < 2.5) side = -1;
        const px = x - tz * 2.1 * side, pz = z + tx * 2.1 * side;
        if (roadIdx.inside(px, pz, (d) => d.drive)) continue;
        batch.box(M.metal, px, 3.6, pz, 0.24, 7.2, 0.24, { color: [0.72, 0.78, 0.72] });
        batch.place(M.metal, new THREE.BoxGeometry(2.6, 0.1, 0.1), (px + x) / 2, 6.45, (pz + z) / 2, 0, Math.atan2(-(z - pz), x - px), 0);
        colliders.push({ x: px, z: pz, r: 0.2 });
      }
      ribbon(batch, M.metal, chain.pts, 0.025, 5.6, { uv: 'world', color: [0.4, 0.4, 0.4] });
      ribbon(batch, M.metal, chain.pts, 0.02, 6.4, { uv: 'world', color: [0.4, 0.4, 0.4] });
      yield 'catenary';
    }

    // ---------------------------------------------------------------------- buildings
    const mine = [];
    for (const rec of blds) {
      if (bbDist(rec.bb, cx, cz) > R_MED) continue;
      const d = distTo(rec.poly);
      if (d > R_MED) continue;
      mine.push({ rec, d });
      occ.polygon(rec.poly, 3);
      if (mine.length % 150 === 0) yield 'select buildings';
    }
    const built = [];
    const keep = new Set();
    for (const { rec, d } of mine) {
      const flat = d > R_FULL;
      let cached = buildingCache.get(rec);
      if (!cached || cached.flat !== flat) {
        cached = yield* captureBuilding(rec, flat);
        buildingCache.set(rec, cached);
        yield 'building ' + rec.kind + (flat ? ' flat' : '');
      }
      keep.add(rec);
      batch.append(cached.groups);
      for (const a of cached.windows) windows.add(...a);
      for (const [k, list] of Object.entries(cached.details)) for (const it of list) details[k].push(it);
      for (const c of cached.colliders) colliders.push(c);
      for (const c of cached.solids) solids.push(c);
      for (const c of cached.ground) ground.push(c);
      for (const n of cached.signNames) signs.touch(n);
      if (rec.kind === 'slab') built.push({ rec, poly: rec.poly, res: cached.res, d, flat });
      if (keep.size % 40 === 0) yield 'reuse buildings';
    }
    for (const rec of buildingCache.keys()) if (!keep.has(rec)) buildingCache.delete(rec);

    // ---------------------------------------------------------------------- street furniture
    let lampsDone = 0;
    for (const [x, z] of MAP.nodes.lamp) {
      if (!within(x, z, R_PROPS)) continue;
      const n = roadIdx.nearest(x, z, 14, (d) => d.drive);
      if (n && ['primary', 'secondary', 'primary_link', 'secondary_link', 'tertiary'].includes(n.data.road.t)) {
        P.mastLamp(ctx, x, z, Math.atan2(-(n.pz - z), n.px - x), { h: 10, arm: Math.min(2.4, Math.max(1.2, n.d - 0.4)), sodium: true });
      } else if (n && n.d < 9) {
        P.mastLamp(ctx, x, z, Math.atan2(-(n.pz - z), n.px - x), { h: 6.5, arm: 1.1, sodium: false });
      } else {
        P.pilzLamp(ctx, x, z);
      }
      occ.set(x, z, 1);
      if (++lampsDone % 12 === 0) yield 'lamps';
    }
    yield 'lamps';
    const facePath = (x, z) => {
      const n = roadIdx.nearest(x, z, 12);
      return n ? Math.atan2(n.px - x, n.pz - z) : rngAt('face', x, z).next() * Math.PI * 2;
    };
    for (const [x, z, dir] of MAP.nodes.bench) {
      if (!within(x, z, R_PROPS)) continue;
      P.bench(ctx, x, z, dir != null ? THREE.MathUtils.degToRad(180 - dir) : facePath(x, z), { painted: rngAt('bench', x, z).chance(0.4) });
      if (++lampsDone % 12 === 0) yield 'benches';
    }
    let n = 0;
    for (const [x, z] of MAP.nodes.waste) if (within(x, z, R_PROPS)) { P.litterBin(ctx, x, z, facePath(x, z)); if (++n % 15 === 0) yield 'furniture'; }
    for (const [x, z] of MAP.nodes.bike) if (within(x, z, R_PROPS)) { P.bikeStand(ctx, x, z, facePath(x, z) + Math.PI / 2, 3); if (++n % 15 === 0) yield 'furniture'; }
    for (const [x, z] of MAP.nodes.recycling) if (within(x, z, R_PROPS) && occ.free(x, z, 1.5)) { P.glassContainers(ctx, x, z, facePath(x, z)); if (++n % 15 === 0) yield 'furniture'; }
    for (const [x, z] of MAP.nodes.post) if (within(x, z, R_PROPS)) P.postBox(ctx, x, z, facePath(x, z));
    yield 'furniture';

    // Tram and bus stops: shelter and sign on the stop's platform, open to the track or the
    // road. OSM has the stop as a node on the track or, for most bus stops here, on the
    // carriageway (the stop position), and the platform as an area or a line beside it.
    const platformAreas = myAreas.filter((a) => a.k === 'platform');
    const platformLines = roads.filter((r) => r.t === 'platform' && near(r, r.pts, R_PROPS + 80));
    const usedPlatforms = new Set(); // one shelter per platform, however many stop nodes it has
    const stopPlates = new Set(); // stations whose plates list the lines calling there
    /** The nearest free platform of a stop (one of its name first): its middle, direction and half length. */
    const platformOf = (x, z, name, tram) => {
      let best = null;
      const consider = (pf, d, c, dir, half) => {
        const score = d + (pf.n && name && pf.n !== name ? 15 : 0);
        if (!usedPlatforms.has(pf) && (!best || score < best.score)) best = { pf, score, c, dir, half };
      };
      if (tram) {
        for (const a of platformAreas) {
          const d = Math.hypot(a.c[0] - x, a.c[1] - z);
          if (d < 30) { const r = minRect(a.poly); consider(a, d, a.c, [r.dirX, r.dirZ], r.len / 2); }
        }
      }
      for (const l of platformLines) {
        if ((l.pt === 'bus') === tram) continue; // tram and train platforms for trams, bus platforms for buses
        const path = new Path(l.pts), d = path.project(x, z).d;
        if (d < (tram ? 15 : 25)) consider(l, d, path.point(path.length / 2), path.tangent(path.length / 2), path.length / 2);
      }
      return best;
    };
    /** Shelter (if any) at c along dir, open towards (tx, tz), and the sign a few metres on. */
    const stopAt = (c, dir, half, tx, tz, shelter, plate) => {
      let ry = Math.atan2(-dir[1], dir[0]);
      if (Math.sin(ry) * (tx - c[0]) + Math.cos(ry) * (tz - c[1]) < 0) ry += Math.PI;
      if (shelter) P.tramShelter(ctx, c[0], c[1], ry);
      // the sign a few metres along the platform, either way, wherever it is off the road
      const along = shelter ? Math.min(9, Math.max(4.2, half - 1)) : 0;
      const onRoad = (s) => roadIdx.inside(c[0] + dir[0] * s, c[1] + dir[1] * s, (d) => d.drive, 0.4);
      const s = [along, -along, 4.2, -4.2].find((v) => !onRoad(v)) ?? along;
      P.stopSign(ctx, c[0] + dir[0] * s, c[1] + dir[1] * s, ry, 'hstop', plate);
    };
    for (const [x, z, station] of MAP.nodes.tram) {
      if (!within(x, z, R_PROPS + 40)) continue;
      const best = platformOf(x, z, station, true);
      if (!best) continue;
      usedPlatforms.add(best.pf);
      const track = tramIdx.nearest(best.c[0], best.c[1], 20);
      stopAt(best.c, best.dir, best.half, track?.px ?? x, track?.pz ?? z, best.pf.sh !== 0, signs.stopPlate(station, callsAt(station)));
      stopPlates.add(station);
    }
    // a bus stop stands clear of the road as drawn (platforms are often mapped closer to its middle)
    const clearOf = (c, road) => {
      const need = road.data.w / 2 + 1.4;
      if (road.d >= need) return c;
      const [ux, uz] = road.d > 0.2 ? [(c[0] - road.px) / road.d, (c[1] - road.pz) / road.d] : [-road.dir[1], road.dir[0]];
      return [road.px + ux * need, road.pz + uz * need];
    };
    for (const [x, z, name, shelter, onRoad] of MAP.nodes.bus) {
      if (!within(x, z, R_PROPS)) continue;
      const best = platformOf(x, z, name, false);
      if (best) {
        usedPlatforms.add(best.pf);
        const road = roadIdx.nearest(best.c[0], best.c[1], 20, (d) => d.drive);
        const c = road ? clearOf(best.c, road) : best.c;
        stopAt(c, best.dir, best.half, road?.px ?? x, road?.pz ?? z, shelter || best.pf.sh === 1);
      } else {
        // no platform mapped: along the road and open to it; a stop on the carriageway moves to
        // the kerb, on the side with a footway (else on the right of the way's direction)
        const road = roadIdx.nearest(x, z, 20, (d) => d.drive);
        if (!road) continue;
        let c = [x, z];
        if (onRoad) {
          const nx = -road.dir[1], nz = road.dir[0], off = road.data.w / 2 + 1.4;
          const walk = (s) => roadIdx.nearest(x + nx * off * s, z + nz * off * s, 8, (d) => !d.drive)?.d ?? 99;
          const s = walk(-1) < walk(1) ? -1 : 1;
          c = [x + nx * off * s, z + nz * off * s];
        }
        stopAt(clearOf(c, { ...road, d: Math.hypot(c[0] - road.px, c[1] - road.pz) }), road.dir, 4, road.px, road.pz, shelter);
      }
      if (++n % 6 === 0) yield 'bus stops';
    }
    yield 'tram stops';

    // traffic lights: a pole at the right-hand kerb, facing the cars that approach
    {
      const lensGeos = { red: [], yellow: [], green: [], pedRed: [], pedGreen: [] };
      const housing = M.metal;
      const pole = (x, z, carFace) => {
        const g = new THREE.Group();
        g.position.set(x, 0, z);
        g.rotation.y = carFace;
        const add = (geo, mat, px, py, pz, key) => {
          geo.translate(px, py, pz);
          g.updateMatrixWorld(true);
          const m = g.matrixWorld;
          if (key) lensGeos[key].push(geo.applyMatrix4(m));
          else batch.add(mat, geo, m, { color: mat === housing ? [0.45, 0.46, 0.45] : [1, 1, 1] });
        };
        add(new THREE.CylinderGeometry(0.06, 0.07, 4.2, 8), M.galv, 0, 2.1, 0);
        add(new THREE.BoxGeometry(0.34, 1.0, 0.22), housing, 0, 3.6, 0.16);
        [['red', 3.92], ['yellow', 3.6], ['green', 3.28]].forEach(([k, y]) => add(new THREE.CircleGeometry(0.11, 16), null, 0, y, 0.272, k));
        // pedestrian heads face across the road
        const ped = new THREE.Group();
        g.add(ped);
        ped.rotation.y = Math.PI / 2;
        ped.updateMatrixWorld(true);
        const addP = (geo, mat, px, py, pz, key) => {
          geo.translate(px, py, pz);
          if (key) lensGeos[key].push(geo.applyMatrix4(ped.matrixWorld));
          else batch.add(mat, geo, ped.matrixWorld, { color: [0.45, 0.46, 0.45] });
        };
        addP(new THREE.BoxGeometry(0.34, 0.7, 0.2), housing, 0, 2.3, 0.14);
        addP(new THREE.PlaneGeometry(0.26, 0.26), null, 0, 2.47, 0.241, 'pedRed');
        addP(new THREE.PlaneGeometry(0.26, 0.26), null, 0, 2.13, 0.241, 'pedGreen');
        colliders.push({ x, z, r: 0.1 });
      };
      for (const [x, z] of MAP.nodes.signal) {
        if (!within(x, z, R_PROPS)) continue;
        const n = roadIdx.nearest(x, z, 6, (d) => d.drive);
        if (!n) continue;
        const r = n.data.road;
        const [dx, dz] = n.dir;
        const dirs = r.ow ? [r.ow > 0 ? 1 : -1] : [1, -1];
        for (const s of dirs) {
          // right-hand kerb for travel direction s*dir; signal faces back along the road
          const tx = dx * s, tz = dz * s;
          const px = n.px - tz * (r.w / 2 + 0.7) - tx * 2, pz = n.pz + tx * (r.w / 2 + 0.7) - tz * 2;
          pole(px, pz, Math.atan2(-tx, -tz));
        }
      }
      for (const [k, list] of Object.entries(lensGeos)) {
        if (!list.length) continue;
        group.add(new THREE.Mesh(mergeGeometries(list.map((g) => { g.deleteAttribute('uv'); return g; })), lights.mats[k]));
      }
    }
    yield 'signals';

    // street signs at the ends of named roads, with their 1984 names
    {
      const placed = [];
      for (const r of myDrivable) {
        if (!r.n || r.t === 'service' || !within(r.pts[0][0], r.pts[0][1], R_PROPS)) continue;
        const label = r.o ?? NAMES_1984[r.n] ?? r.n;
        for (const end of [0, r.pts.length - 1]) {
          const [x, z] = r.pts[end];
          if (placed.some(([px, pz, l]) => l === label && Math.hypot(px - x, pz - z) < 60)) continue;
          const nb = r.pts[end === 0 ? 1 : end - 1];
          const dx = x - nb[0], dz = z - nb[1], l = Math.hypot(dx, dz) || 1;
          const ux = dx / l, uz = dz / l;
          const sx = x - uz * (r.w / 2 + 1.4) - ux * 3, sz = z + ux * (r.w / 2 + 1.4) - uz * 3;
          if (!occ.free(sx, sz) && occ.get(sx, sz) > 1) continue;
          placed.push([x, z, label]);
          batch.place(M.galv, new THREE.CylinderGeometry(0.035, 0.035, 2.9, 6), sx, 1.45, sz);
          const ry = Math.atan2(-uz, ux) + Math.PI / 2;
          for (const s of [0, Math.PI]) signQuad(signs.street(label), V(sx + Math.sin(ry + s) * 0.04, 2.75, sz + Math.cos(ry + s) * 0.04), ry + s, 1.0, 0.19);
          colliders.push({ x: sx, z: sz, r: 0.06 });
        }
      }
    }
    yield 'street signs';

    // fences, walls and hedges from the map
    for (const b of barriers) {
      if (!near(b, b.pts, R_PROPS)) continue;
      const pts = b.pts;
      if (b.k === 'fence') P.fenceRun(ctx, pts, b.m === 'wood' || b.m === 'pickets' || b.m === 'split_rail' || (!b.m && rngAt('fence', ...pts[0]).chance(0.4)) ? 'picket' : 'mesh', b.m === 'chain_link' ? 1.6 : 1.2);
      else if (b.k === 'wall' || b.k === 'retaining_wall') P.wallRun(ctx, pts, b.k === 'wall' ? 1.4 : 0.6);
      else if (b.k === 'hedge') for (let i = 0; i < pts.length - 1; i++) P.hedge(ctx, pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1], 1.1, 0.8);
      else if (b.k === 'guard_rail' || b.k === 'handrail') P.wallRun(ctx, pts, 0.75, M.galv, [0.9, 0.9, 0.9]);
      yield 'barrier';
    }

    // ---------------------------------------------------------------------- courtyards
    let carpetPos = null;
    const freeSpot = (x, z, r) => within(x, z, R_PROPS) && occ.free(x, z, r) && occ.free(x + r, z + r) && occ.free(x - r, z - r) && occ.free(x + r, z - r) && occ.free(x - r, z + r);
    for (const a of myAreas) {
      if (a.k !== 'playground' || !within(...a.c, R_PROPS)) continue;
      const rng = rngAt('playground', ...a.c);
      const r = minRect(a.poly);
      const ry = Math.atan2(-r.dirZ, r.dirX);
      const items = r.len * r.wid > 350 ? ['rocket', 'swings', 'sandbox', 'seesaw', 'arches'] : r.len * r.wid > 120 ? ['swings', 'sandbox', 'arches'] : ['sandbox'];
      const used = [];
      for (const item of items) {
        for (let tries = 0; tries < 30; tries++) {
          const u = (rng.next() - 0.5) * (r.len - 5), v = (rng.next() - 0.5) * (r.wid - 5);
          const x = r.cx + r.dirX * u - r.dirZ * v, z = r.cz + r.dirZ * u + r.dirX * v;
          if (!pointInPolygon(x, z, a.poly) || used.some(([px, pz]) => Math.hypot(px - x, pz - z) < 6) || !occ.free(x, z, 2)) continue;
          used.push([x, z]);
          if (item === 'rocket') P.rocket(ctx, x, z);
          else if (item === 'swings') P.swings(ctx, x, z, ry);
          else if (item === 'sandbox') P.sandbox(ctx, x, z, 4, 4);
          else if (item === 'seesaw') P.seesaw(ctx, x, z, ry);
          else P.climbingArches(ctx, x, z, ry);
          occ.set(x, z, 1);
          break;
        }
      }
      yield 'playgrounds';
    }
    // carpet racks, laundry poles and bin shelters around the slabs
    for (const { rec, res } of built) {
      const rng = rngAt('yard', rec.seed);
      for (const ed of res.edges) {
        if (ed.len < 20) continue;
        const [mx, mz] = ed.mid;
        const out = (d, along = 0) => [mx + ed.nrm[0] * d + ed.dir[0] * along, mz + ed.nrm[1] * d + ed.dir[1] * along];
        if (ed.role === 'back' && rng.chance(0.6)) {
          const [x, z] = out(14 + rng.next() * 6, (rng.next() - 0.5) * ed.len * 0.6);
          if (freeSpot(x, z, 3.5)) {
            const ry = Math.atan2(-ed.dir[1], ed.dir[0]);
            if (rng.chance(0.55)) { P.carpetRack(ctx, x, z, ry); if (!carpetPos || Math.hypot(x - cx, z - cz) < Math.hypot(carpetPos.x - cx, carpetPos.z - cz)) carpetPos = V(x, 1.4, z); }
            else {
              const lines = P.laundryPoles(ctx, x, z, ry, 6);
              for (const lz of lines) for (let u = -2.6; u < 2.6; u += 0.55 + rng.next() * 0.4) {
                if (rng.chance(0.45)) continue;
                const px = x + ed.dir[0] * u - ed.dir[1] * lz, pz = z + ed.dir[1] * u + ed.dir[0] * lz;
                details.laundry.push({ m: new THREE.Matrix4().makeRotationY(ry).setPosition(px, 2.02, pz), w: 0.35 + rng.next() * 0.5, h: 0.35 + rng.next() * 0.55, c: rng.next() });
              }
            }
            occ.polygon([[x - 4, z - 4], [x + 4, z - 4], [x + 4, z + 4], [x - 4, z + 4]], 1);
          }
        }
        if (ed.role === 'back' && rng.chance(0.2)) {
          const [x, z] = out(22 + rng.next() * 8, (rng.next() - 0.5) * ed.len * 0.5);
          if (freeSpot(x, z, 2.5)) { P.pingPong(ctx, x, z, Math.atan2(-ed.dir[1], ed.dir[0])); occ.polygon([[x - 2, z - 2], [x + 2, z - 2], [x + 2, z + 2], [x - 2, z + 2]], 1); }
        }
        if (ed.role === 'front') {
          for (const e of ed.ents) {
            if (!rng.chance(0.35)) continue;
            const t = e.t + (rng.chance(0.5) ? 3.2 : -3.2);
            const x = ed.a[0] + ed.dir[0] * t + ed.nrm[0] * 2.6, z = ed.a[1] + ed.dir[1] * t + ed.nrm[1] * 2.6;
            if (freeSpot(x, z, 0.9)) { P.hexPlanter(ctx, x, z, rng); occ.set(x, z, 1); }
          }
        }
        if (ed.role === 'front' && rng.chance(0.5)) {
          const [x, z] = out(6.5, (rng.chance(0.5) ? 0.4 : -0.4) * ed.len);
          if (freeSpot(x, z, 3.2)) {
            P.binShelter(ctx, x, z, Math.atan2(-ed.dir[1], ed.dir[0]) + Math.PI, rng);
            occ.polygon([[x - 3, z - 3], [x + 3, z - 3], [x + 3, z + 3], [x - 3, z + 3]], 1);
          }
        }
      }
      yield 'yard';
    }
    // GDR street furniture that OSM doesn't know about any more: a phone booth and an
    // advertising column by each Kaufhalle
    for (const { rec } of mine) {
      if (!rec.kaufhalle || !within(...rec.c, R_PROPS)) continue;
      const rng = rngAt('kaufhalle', rec.seed);
      const c = rec.c;
      for (let k = 0; k < 40; k++) {
        const a = rng.next() * Math.PI * 2, r = 16 + rng.next() * 12;
        const x = c[0] + Math.cos(a) * r, z = c[1] + Math.sin(a) * r;
        if (!freeSpot(x, z, 1.5)) continue;
        P.phoneBooth(ctx, x, z, facePath(x, z));
        occ.set(x, z, 1);
        break;
      }
      for (let k = 0; k < 40; k++) {
        const a = rng.next() * Math.PI * 2, r = 14 + rng.next() * 14;
        const x = c[0] + Math.cos(a) * r, z = c[1] + Math.sin(a) * r;
        if (!freeSpot(x, z, 1.5)) continue;
        P.litfass(ctx, x, z, 0);
        occ.set(x, z, 1);
        break;
      }
    }

    // ---------------------------------------------------------------------- vegetation
    const veg = new Vegetation(M, { variants: quality.low ? 1 : 2 });
    const species = (x, z) => {
      const h = hashStr(`${Math.round(x / 40)},${Math.round(z / 40)}`) % 100;
      return h < 40 ? 'linden' : h < 65 ? 'maple' : h < 85 ? 'birch' : 'poplar';
    };
    for (const [x, z] of MAP.nodes.tree) {
      if (!within(x, z, R_TREES)) continue;
      const rng = rngAt('tree', x, z);
      const sp = rng.chance(0.75) ? species(x, z) : rng.pick(['linden', 'maple', 'birch']);
      veg.addTree(sp, x, 0, z, rng, 0.75 + rng.next() * 0.35, !within(x, z, R_TREE_LITE));
      if (within(x, z, R_PROPS + 20)) colliders.push({ x, z, r: 0.3 });
    }
    yield 'trees';
    for (const a of myAreas) {
      if ((a.k !== 'wood' && a.k !== 'scrub') || bbDist(a.bb, cx, cz) > R_TREES) continue;
      const b = a.bb;
      const step = a.k === 'wood' ? 7 : 5;
      for (let z = Math.floor(b.z0 / step) * step; z < b.z1; z += step) for (let x = Math.floor(b.x0 / step) * step; x < b.x1; x += step) {
        // each grid point gets its own stream, so the same trees grow in every build
        const r2 = rngAt(a.k, x, z);
        const px = x + (r2.next() - 0.5) * step, pz = z + (r2.next() - 0.5) * step;
        if (!within(px, pz, R_TREES) || !pointInPolygon(px, pz, a.poly) || !occ.free(px, pz, 1)) continue;
        if (a.k === 'wood' || r2.chance(0.3)) veg.addTree(r2.pick(['birch', 'maple', 'linden', 'poplar']), px, 0, pz, r2, 0.7 + r2.next() * 0.4, !within(px, pz, R_TREE_LITE));
        else veg.addTree('shrub', px, 0, pz, r2, 0.9 + r2.next() * 0.6);
      }
      yield 'wood';
    }
    // bushes along the plinths of the slabs, fruit trees in the village gardens
    for (const { rec, poly, flat } of built) {
      if (flat) continue;
      const rng = rngAt('shrubs', rec.seed);
      for (let i = 0; i < poly.length; i++) {
        const a = poly[i], b = poly[(i + 1) % poly.length];
        const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
        for (let s = 2; s < len - 2; s += 7 + rng.next() * 9) {
          if (!rng.chance(0.4)) continue;
          const t = s / len;
          const nx = -(b[1] - a[1]) / len, nz = (b[0] - a[0]) / len;
          for (const sg of [1, -1]) {
            const x = a[0] + (b[0] - a[0]) * t + nx * 2.2 * sg, z = a[1] + (b[1] - a[1]) * t + nz * 2.2 * sg;
            if (!pointInPolygon(x, z, poly) && occ.free(x, z, 0.8)) { veg.addTree('shrub', x, 0, z, rng, 0.8 + rng.next() * 0.5); break; }
          }
        }
      }
    }
    yield 'shrubs';
    // garden trees and grass tufts on a fixed grid, each cell seeded by where it is
    {
      const G = 8, p = quality.low ? 0.028 : 0.03;
      for (let i = Math.floor((cx - R_PROPS) / G); i <= Math.floor((cx + R_PROPS) / G); i++) {
        for (let j = Math.floor((cz - R_PROPS) / G); j <= Math.floor((cz + R_PROPS) / G); j++) {
          const rng = rngAt('garden', i, j);
          if (!rng.chance(p)) continue;
          const x = (i + rng.next()) * G, z = (j + rng.next()) * G;
          if (!within(x, z, R_PROPS) || !occ.free(x, z, 2.5)) continue;
          let house = false;
          for (const h of bIdx.near(x, z, 16)) if (h.area < 220 && Math.abs(h.c[0] - x) < 16 && Math.abs(h.c[1] - z) < 16) { house = true; break; }
          if (house) veg.addTree(rng.chance(0.6) ? 'maple' : 'shrub', x, 0, z, rng, 0.45 + rng.next() * 0.2);
        }
      }
      yield 'gardens';
      const TG = 4, pt = (TG * TG * quality.tufts) / (Math.PI * R_PROPS * R_PROPS);
      for (let i = Math.floor((cx - R_PROPS) / TG); i <= Math.floor((cx + R_PROPS) / TG); i++) {
        for (let j = Math.floor((cz - R_PROPS) / TG); j <= Math.floor((cz + R_PROPS) / TG); j++) {
          const rng = rngAt('tuft', i, j);
          if (!rng.chance(pt)) continue;
          const x = (i + rng.next()) * TG, z = (j + rng.next()) * TG;
          if (!within(x, z, R_PROPS) || !occ.free(x, z)) continue;
          veg.addTuft(x, 0, z, rng, 0.9 + rng.next() * 0.6);
        }
      }
    }
    yield 'tufts';

    // soft contact darkening along building feet
    {
      const pos = [], col = [], idx = [];
      for (const poly of details.footprints) {
        if (distTo(poly) > R_FULL + 60) continue;
        for (let i = 0; i < poly.length; i++) {
          const a = poly[i], b = poly[(i + 1) % poly.length];
          const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
          if (len < 0.5) continue;
          let nx = -(b[1] - a[1]) / len, nz = (b[0] - a[0]) / len;
          if (pointInPolygon((a[0] + b[0]) / 2 + nx * 0.3, (a[1] + b[1]) / 2 + nz * 0.3, poly)) { nx = -nx; nz = -nz; }
          const w = 2.0, base = pos.length / 3;
          pos.push(a[0], 0.16, a[1], b[0], 0.16, b[1], b[0] + nx * w, 0.16, b[1] + nz * w, a[0] + nx * w, 0.16, a[1] + nz * w);
          col.push(0, 0, 0, 0.42, 0, 0, 0, 0.42, 0, 0, 0, 0, 0, 0, 0, 0);
          idx.push(base, base + 2, base + 1, base, base + 3, base + 2);
        }
      }
      if (idx.length) {
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
        g.setAttribute('color', new THREE.Float32BufferAttribute(col, 4));
        g.setIndex(idx);
        const m = new THREE.Mesh(g, footMat);
        m.renderOrder = 2;
        group.add(m);
      }
    }
    yield 'footprints';

    // ---------------------------------------------------------------------- parked cars
    const parked = new Fleet(T, { near: CAR_NEAR, era: tramEra });
    parked.at.set(cx, 0, cz);
    for (const a of myAreas) {
      if (a.k !== 'parking' || !within(...a.c, R_PROPS)) continue;
      const rng = rngAt('lot', ...a.c);
      const r = minRect(a.poly);
      if (r.wid < 4.6 || r.len < 5) continue;
      const rows = r.wid >= 10.5 ? [1, -1] : [1];
      for (const side of rows) {
        const v = side * (r.wid / 2 - 2.6);
        for (let u = -r.len / 2 + 1.5; u < r.len / 2 - 1.2; u += 2.6) {
          if (!rng.chance(0.55)) continue;
          const x = r.cx + r.dirX * u - r.dirZ * v, z = r.cz + r.dirZ * u + r.dirX * v;
          if (!pointInPolygon(x, z, a.poly)) continue;
          // nose towards the edge of the lot (or reversed in)
          const nx = -r.dirZ * side, nz = r.dirX * side;
          const flip = rng.chance(0.2) ? -1 : 1;
          const car = parked.add(x, z, Math.atan2(-nz * flip, nx * flip), { y: 0.03, rng });
          const ccx = Math.cos(car.ry), ccz = -Math.sin(car.ry);
          colliders.push({ x: x + ccx * 1.0, z: z + ccz * 1.0, r: 0.85 }, { x: x - ccx * 1.0, z: z - ccz * 1.0, r: 0.85 });
        }
      }
    }
    if (parked.cars.length) parked.build(group);
    yield 'parked cars';

    // ---------------------------------------------------------------------- instanced details
    const m4 = new THREE.Matrix4();
    const inst = (geo, mat, list, setter, { cast = true } = {}) => {
      if (!list.length) return null;
      const im = new THREE.InstancedMesh(geo, mat, list.length);
      list.forEach((it, i) => setter(im, it, i));
      im.castShadow = cast;
      im.receiveShadow = true;
      im.computeBoundingSphere();
      group.add(im);
      return im;
    };
    inst(antennaGeo, antennaMat, details.antennas, (im, a, i) => {
      m4.compose(V(a.x, a.y, a.z), new THREE.Quaternion().setFromAxisAngle(V(0, 1, 0), a.ry), V(1.6, a.h, 1.6));
      im.setMatrixAt(i, m4);
    }, { cast: false });
    inst(flowerGeo, M.paint, details.flowerBoxes, (im, m, i) => im.setMatrixAt(i, m));
    yield 'details';
    const laundryCols = ['#f4f2ea', '#f4f2ea', '#dfe6ee', '#9cb8d8', '#e8b8c0', '#f0d870', '#6a8ab0', '#c84a3a', '#f4f2ea'].map((c) => new THREE.Color(c));
    inst(laundryGeo, laundryMat, details.laundry, (im, l, i) => {
      im.setMatrixAt(i, l.m.clone().multiply(new THREE.Matrix4().makeScale(l.w, l.h, 1)));
      im.setColorAt(i, laundryCols[Math.floor(l.c * laundryCols.length)]);
    });
    const awnCols = ['#d4702a', '#3c7a4a', '#c8a030', '#4a6aa0'].map((x) => new THREE.Color(x));
    inst(awningGeo, awningMat, details.awnings, (im, a, i) => {
      im.setMatrixAt(i, a.m.clone().multiply(new THREE.Matrix4().makeScale(a.w, 1, 1)));
      im.setColorAt(i, awnCols[Math.floor(a.c * awnCols.length)]);
    });
    for (const p of details.entranceLamps) batch.box(M.lamp, p.x, p.y, p.z, 0.28, 0.07, 0.28, { cast: false });
    yield 'details';

    // light at night: additive pools on the ground and halos around the lamps
    const pools = [];
    const poolCol = { sodium: new THREE.Color(1.0, 0.55, 0.18).multiplyScalar(0.5), white: new THREE.Color(0.75, 0.82, 0.9).multiplyScalar(0.4), entrance: new THREE.Color(1.0, 0.8, 0.55).multiplyScalar(0.25) };
    const poolMesh = inst(poolGeo, poolMat, details.lightPools, (im, lp, i) => {
      const y = groundHeight(lp.pos.x, lp.pos.z) + 0.02;
      im.setMatrixAt(i, m4.compose(V(lp.pos.x, Math.max(lp.pos.y, y), lp.pos.z), new THREE.Quaternion(), V(lp.r, 1, lp.r)));
      im.setColorAt(i, poolCol[lp.kind]);
    }, { cast: false });
    if (poolMesh) { poolMesh.receiveShadow = false; poolMesh.renderOrder = 3; pools.push(poolMesh); }
    const glows = new GlowPoints(T.glow);
    for (const l of details.streetLamps) glows.add(l.pos, l.big ? 3.2 : l.small ? 1.1 : 1.8, l.kind === 'sodium' ? '#ffa040' : '#e8f0ff', 1);
    for (const p of details.entranceLamps) glows.add(p.clone().add(V(0, -0.06, 0)), 0.7, '#ffd8a0', 1);
    glows.build(group);
    yield 'details';

    // ---------------------------------------------------------------------- finish
    for (const step of batch.buildSteps(group)) yield 'merge';
    for (const step of windows.buildSteps(group)) yield 'windows';
    veg.build(group);
    yield 'vegetation';
    // collision grids for the player, made here so the swap doesn't have to
    const grids = { colliders: new Grid(colliders, colliderBox) };
    yield 'collision grid';
    grids.roofs = new Grid(solids, polyBox, 16);
    return { cx, cz, group, colliders, solids, ground, groundHeight, pools, glows, windows, carpetPos, built, occ, stopPlates, grids, parked, era: tramEra };
  }

  /** Run a generator to its end. */
  const runAll = (it) => { let r = it.next(); while (!r.done) r = it.next(); return r.value; };

  // what every area shares and must not be disposed with it
  const keepMats = new Set([...Object.values(M).filter((m) => m?.isMaterial), ...Object.values(M.murals ?? {}), ...Object.values(lights.mats)]);
  const keepTex = new Set();
  const collectTex = (o) => { if (!o || typeof o !== 'object') return; if (o.isTexture) { keepTex.add(o); return; } for (const v of Object.values(o)) if (v?.isTexture) keepTex.add(v); else if (v && typeof v === 'object' && !v.isMaterial) for (const w of Object.values(v)) if (w?.isTexture) keepTex.add(w); };
  for (const v of Object.values(T)) collectTex(v);
  function disposeArea(a) {
    a.group.traverse((o) => {
      if (o.geometry && !o.geometry.userData.shared) o.geometry.dispose();
      for (const m of [o.material].flat()) {
        if (!m || keepMats.has(m) || m.userData.shared) continue;
        for (const v of Object.values(m)) if (v?.isTexture && !keepTex.has(v) && !v.userData?.shared) v.dispose();
        m.dispose();
      }
      if (o.isInstancedMesh) o.dispose();
    });
  }

  // ------------------------------------------------------------------------ the first area
  onProgress('Plattenbauten');
  let area = runAll(buildArea(0, 0));
  onProgress('Zusammenbauen');
  scene.add(area.group);
  farRing.hideNear(0, 0, R_MED + 15, R_HORIZON);
  T.signs.texture.needsUpdate = true;
  if (renderer) signs.atlas.live(renderer);

  // a free spot near the requested coordinates, looking at the nearest slab
  function spawnPoint() {
    for (let r = 0; r < 40; r += 1) {
      for (let a = 0; a < Math.PI * 2; a += 0.3) {
        const x = Math.cos(a) * r, z = Math.sin(a) * r;
        if (area.occ.free(x, z, 1.2)) {
          let best = null, bd = Infinity;
          for (const { poly } of area.built) { const c = centroid(poly); const d = Math.hypot(c[0] - x, c[1] - z); if (d < bd) { bd = d; best = c; } }
          const yaw = best ? THREE.MathUtils.radToDeg(Math.atan2(-(best[0] - x), -(best[1] - z))) : 0;
          return { x, z, yaw };
        }
      }
    }
    return { x: 0, z: 0, yaw: 0 };
  }
  const spawn = spawnPoint();

  // ------------------------------------------------------------------------ streaming
  // the next area: built a few ms per frame, then its meshes sent to the GPU a few at a time
  // (drawn once into a 1x1 target with a plain material, so no new shaders are compiled), then
  // swapped in for the current one
  let next = null;
  const warmTarget = new THREE.WebGLRenderTarget(1, 1);
  const warmScene = new THREE.Scene();
  warmScene.overrideMaterial = new THREE.MeshBasicMaterial();
  const warmCam = new THREE.PerspectiveCamera();
  const motion = { x: 0, z: 0, px: null, pz: null };
  let api = null; // the world object returned below

  function warmOne(obj) {
    if (!renderer || obj.isPoints) return;
    const parent = obj.parent, culled = obj.frustumCulled;
    warmScene.add(obj);
    obj.frustumCulled = false;
    const xr = renderer.xr.enabled, target = renderer.getRenderTarget();
    renderer.xr.enabled = false;
    renderer.setRenderTarget(warmTarget);
    renderer.render(warmScene, warmCam);
    renderer.setRenderTarget(target);
    renderer.xr.enabled = xr;
    obj.frustumCulled = culled;
    parent.add(obj);
  }

  function stream(dt, player) {
    // which way you are going, smoothed, to build ahead of you
    if (motion.px != null && dt > 0) {
      const k = Math.min(1, dt * 2);
      motion.x += ((player.x - motion.px) / dt - motion.x) * k;
      motion.z += ((player.z - motion.pz) / dt - motion.z) * k;
    }
    motion.px = player.x; motion.pz = player.z;
    if (!next) {
      if ((player.x - area.cx) ** 2 + (player.z - area.cz) ** 2 < REFOCUS * REFOCUS) return;
      let ax = motion.x * 4, az = motion.z * 4;
      const al = Math.hypot(ax, az);
      if (al > REFOCUS) { ax *= REFOCUS / al; az *= REFOCUS / al; }
      let x = player.x + ax, z = player.z + az;
      const r = Math.hypot(x, z);
      if (r > R_FLY) { x *= R_FLY / r; z *= R_FLY / r; }
      next = { it: buildArea(Math.round(x / 10) * 10, Math.round(z / 10) * 10), started: performance.now(), cpu: 0 };
    }
    const t0 = performance.now();
    while (performance.now() - t0 < BUDGET_MS) {
      if (!next.area) {
        const r = next.it.next();
        if (r.done) {
          next.area = r.value;
          next.warm = next.area.group.children.slice();
        }
      } else if (next.warm.length) {
        warmOne(next.warm.pop());
      } else {
        next.cpu += performance.now() - t0;
        const old = area;
        area = next.area;
        scene.add(area.group);
        scene.remove(old.group);
        farRing.hideNear(area.cx, area.cz, R_MED + 15, R_HORIZON);
        disposeArea(old);
        if (area.era !== tramEra) for (const st of area.stopPlates) signs.stopPlate(st, callsAt(st));
        area.parked.setEra(tramEra);
        if (api.lastLights) api.setLights(...api.lastLights);
        api.stats = { builds: (api.stats?.builds ?? 0) + 1, seconds: (performance.now() - next.started) / 1000, cpuMs: Math.round(next.cpu), at: [area.cx, area.cz] };
        next = null;
        api.onSwap?.();
        return;
      }
    }
    next.cpu += performance.now() - t0;
  }

  /** Switch the trams (with the stop timetables) and the cars to those of 1984 or today. */
  function setTramEra(era) {
    tramEra = tramNets[era] ? era : 'today';
    for (const [e, net] of Object.entries(tramNets)) if (net.fleet) net.fleet.group.visible = e === tramEra;
    for (const st of area.stopPlates) signs.stopPlate(st, callsAt(st));
    area.era = tramEra;
    traffic.fleet.setEra(tramEra);
    area.parked.setEra(tramEra);
    return tramEra;
  }
  setTramEra(tramEra);
  onProgress(null);

  api = {
    get colliders() { return area.colliders; },
    get grids() { return area.grids; },
    get solids() { return area.solids; },
    groundHeight: (x, z) => area.groundHeight(x, z),
    signal: lights, traffic, fleet: traffic.fleet, tramVoice, skyline, signs,
    farMat: farRing.mat,
    get glows() { return area.glows; },
    get pools() { return area.pools; },
    get windows() { return area.windows; },
    get carpetPos() { return area.carpetPos ?? V(area.cx, 1.4, area.cz); },
    get area() { return { cx: area.cx, cz: area.cz, building: !!next }; },
    allTrams: Object.values(tramNets).flatMap((n) => n.trams),
    get trams() { return tramNets[tramEra].trams; },
    get tramEra() { return tramEra; },
    setTramEra,
    walkRadius: R_WALK, flyRadius: R_FLY, flyCeiling: 160, spawn,
    update(dt, t, player) {
      lights.update(dt);
      traffic.update(dt, player);
      traffic.fleet.update(player);
      area.parked.update(player);
      const net = tramNets[tramEra];
      net.fleet?.update(dt, player);
      let nearest = null, nd = Infinity;
      for (const tr of net.trams) {
        const d = Math.hypot(tr.position.x - player.x, tr.position.z - player.z);
        if (d < nd) { nd = d; nearest = tr; }
      }
      if (nearest) { tramVoice.position.copy(nearest.position); tramVoice.v = nearest.v; }
      skyline.follow(player);
      skyline.update(dt, t);
      stream(dt, player);
    },
    setLights(lamps, night, fogColor, uScale, alt = 0) {
      api.lastLights = [lamps, night, fogColor, uScale, alt];
      for (const p of area.pools) p.material.opacity = lamps;
      traffic.fleet.setLamps(lamps);
      area.glows.uniforms.uOpacity.value = lamps;
      area.glows.uniforms.uScale.value = uScale;
      farRing.mat.emissiveIntensity = night * 1.1;
      skyline.setAtmosphere(fogColor, night, uScale, alt);
    },
  };
  return api;
}
