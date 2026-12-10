import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import MAP from './data/map.json';
import { GeoBatch } from './geobatch.js';
import { WindowSystem } from './windows.js';
import { buildSlab } from './plattenbau.js';
import { buildHouse, buildGarage, buildShed, buildShop } from './houses.js';
import { DRIVABLE, WALKWAYS, roadWidth, ribbon, dashes, kerbs, zebra, fillPolygon, slab, track, offsets } from './roads.js';
import * as P from './props.js';
import { Vegetation } from './vegetation.js';
import { Fleet, Traffic, Tram, TramFleet, tramLoops } from './vehicles.js';
import { tramServices, stationsOn, buildTrams } from './tramlines.js';
import { GlowPoints, farBlocks, Skyline } from './landmarks.js';
import { Signs, pedestrianLensTextures } from './signs.js';
import { Rng, TileNoise, smoothstep } from './util.js';
import { pairs, cleanPolygon, polygonArea, pointInPolygon, minRect, centroid, bbox, distToSegment, Path, chainLines, polylineLength } from './geo.js';

// The estate around 52.5476 N, 13.5639 E in Berlin-Marzahn, rebuilt from OpenStreetMap
// (© OpenStreetMap contributors, ODbL) and dressed as it would have looked in October 1984.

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

// Street names as they were in 1984, where OSM has no old_name for them.
const NAMES_1984 = { 'Landsberger Allee': 'Leninallee' };

const hashStr = (s) => { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return h >>> 0; };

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

/** Coarse raster of where things stand (buildings, roads, paved areas) to keep clutter off them. */
class Occupancy {
  constructor(R, cell = 1) {
    this.R = R; this.cell = cell; this.n = Math.ceil((2 * R) / cell);
    this.a = new Uint8Array(this.n * this.n);
  }
  idx(x, z) {
    const i = Math.floor((x + this.R) / this.cell), j = Math.floor((z + this.R) / this.cell);
    if (i < 0 || j < 0 || i >= this.n || j >= this.n) return -1;
    return j * this.n + i;
  }
  set(x, z, v = 1) { const k = this.idx(x, z); if (k >= 0) this.a[k] = Math.max(this.a[k], v); }
  get(x, z) { const k = this.idx(x, z); return k < 0 ? 255 : this.a[k]; }
  polygon(poly, v = 1, grow = 0) {
    const b = bbox(poly), c = this.cell;
    for (let z = b.z0 - grow; z <= b.z1 + grow; z += c) for (let x = b.x0 - grow; x <= b.x1 + grow; x += c) {
      if (pointInPolygon(x, z, poly)) this.set(x, z, v);
    }
  }
  line(pts, w, v = 1) {
    const c = this.cell, r = w / 2;
    for (let i = 0; i < pts.length - 1; i++) {
      const [ax, az] = pts[i], [bx, bz] = pts[i + 1];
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

export function buildWorld({ scene, T, M, env, quality, onProgress = () => {} }) {
  const rng = new Rng(1984);
  const R_FULL = quality.low ? 160 : 230; // buildings with real window openings
  const R_MED = quality.low ? 450 : 620; // buildings with painted windows
  const R_GROUND = 790; // roads and areas
  const R_TREES = quality.low ? 300 : 400;
  const R_TREE_LITE = quality.low ? 140 : 200; // beyond this trees use the lighter model
  const R_PROPS = quality.low ? 260 : 340;
  const R_WALK = quality.low ? 260 : 330;
  const batch = new GeoBatch({ chunk: quality.low ? 400 : 200, castOnlyChunked: quality.low });
  const windows = new WindowSystem(T, env);
  const signs = new Signs(T.signs);
  const colliders = [];
  const solids = []; // roofs: { poly, y, at?(x, z) }
  const ground = [];
  const details = { entranceLamps: [], lightPools: [], streetLamps: [], flowerBoxes: [], laundry: [], awnings: [], antennas: [], footprints: [] };
  const occ = new Occupancy(R_TREES + 20, 1);

  M.marking = new THREE.MeshStandardMaterial({ color: 0xd6d4ca, roughness: 0.75, vertexColors: true, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  M.puddle = new THREE.MeshStandardMaterial({ color: 0x15161a, roughness: 0.03, metalness: 0.1, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3, envMapIntensity: 1.4 });
  M.marking.userData.uvScale = 1;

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
  const dist0 = (pts) => Math.min(...pts.map(([x, z]) => Math.hypot(x, z)));

  // ------------------------------------------------------------------------ map data
  const roads = MAP.roads.map((r) => ({ ...r, pts: pairs(r.p), w: roadWidth(r) })).filter((r) => r.pts.length > 1 && dist0(r.pts) < R_GROUND);
  const drivable = roads.filter((r) => DRIVABLE.has(r.t));
  const walkways = roads.filter((r) => WALKWAYS.has(r.t));
  const roadIdx = new SegIndex(16);
  for (const r of drivable) roadIdx.addLine(r.pts, { w: r.w, road: r, drive: true });
  for (const r of walkways) roadIdx.addLine(r.pts, { w: r.w, road: r, drive: false });
  const roadDist = (x, z) => roadIdx.nearest(x, z, 60, (d) => d.drive)?.d ?? 60;
  const areas = MAP.areas.map((a) => ({ ...a, poly: cleanPolygon(pairs(a.p), 0.3, 2) })).filter((a) => a.poly.length >= 3 && dist0(a.poly) < R_GROUND);
  const entrances = MAP.entrances.map(([x, z, nr]) => ({ x, z, nr }));
  const crossings = MAP.nodes.crossing.map(([x, z, kind, ref]) => ({ x, z, kind, ref }));

  // ------------------------------------------------------------------------ roads and paths
  onProgress('Straßen');
  const roadY = 0.025;
  for (const r of drivable) {
    ribbon(batch, M.asphalt, r.pts, r.w, roadY, { uv: 'world' });
    occ.line(r.pts, r.w + 0.6, 2);
  }
  walkways.forEach((r, i) => {
    const sf = r.sf ?? '';
    let mat = M.sidewalk, y = 0.038 + (i % 6) * 0.0025;
    if (r.t === 'cycleway' || sf === 'asphalt') mat = M.asphalt;
    if (r.t === 'path' || r.t === 'track' || /unpaved|ground|dirt|grass|compacted|gravel|earth|sand/.test(sf)) mat = M.dirt;
    if (r.t === 'steps') mat = M.concrete;
    if (mat === M.dirt && r.t === 'path' && !sf) mat = rng.chance(0.5) ? M.dirt : M.sidewalk;
    ribbon(batch, mat, r.pts, r.w, y, { uv: 'along', scale: mat.userData.uvScale });
    occ.line(r.pts, r.w + 0.3, 1);
  });
  // kerbs, lane markings, zebra crossings close to where you can walk
  const kerbRoads = drivable.filter((r) => !['service'].includes(r.t) && dist0(r.pts) < R_WALK + 60);
  const crossIdx = new SegIndex(10);
  for (const c of crossings) crossIdx.add(c.x, c.z, c.x, c.z, { w: 4.4 });
  for (const r of kerbRoads) {
    const blocked = (x, z) => roadIdx.inside(x, z, (d) => d.drive && d.road !== r, 0.25) || crossIdx.inside(x, z);
    kerbs(batch, M.concrete, r.pts, r.w, blocked, roadY);
  }
  for (const r of drivable) {
    if (r.t === 'service' || r.w < 5.5) continue;
    if (!r.ow) dashes(batch, M.marking, r.pts, 0, roadY + 0.004);
    else if ((r.l ?? 1) >= 2) dashes(batch, M.marking, r.pts, 0, roadY + 0.004);
  }
  for (const c of crossings) {
    if (!/zebra|marked|traffic_signals|uncontrolled/.test(c.kind + c.ref)) continue;
    const n = roadIdx.nearest(c.x, c.z, 4, (d) => d.drive && d.road.t !== 'service');
    if (n) zebra(batch, M.marking, c.x, c.z, n.dir, n.data.w, roadY + 0.005);
  }

  // ------------------------------------------------------------------------ surfaces
  for (const a of areas) {
    if (a.k === 'parking') { fillPolygon(batch, /paving|concrete|grass_paver/.test(a.sf ?? '') ? M.sidewalk : M.asphalt, a.poly, 0.028); occ.polygon(a.poly, 2); }
    else if (a.k === 'paved') { fillPolygon(batch, M.sidewalk, a.poly, 0.032); occ.polygon(a.poly, 1); }
    else if (a.k === 'playground') { fillPolygon(batch, M.sand, a.poly, 0.03); }
    else if (a.k === 'pitch') { fillPolygon(batch, a.sf === 'grass' ? M.grass : M.dirt, a.poly, 0.027, { color: a.sf === 'grass' ? [1, 1, 1] : [1.25, 0.85, 0.7] }); occ.polygon(a.poly, 1); }
    else if (a.k === 'sand') fillPolygon(batch, M.sand, a.poly, 0.03);
    else if (a.k === 'water') { fillPolygon(batch, M.puddle, a.poly, 0.01); occ.polygon(a.poly, 3); colliders.push(...a.poly.map((p, i) => ({ seg: [p[0], p[1], a.poly[(i + 1) % a.poly.length][0], a.poly[(i + 1) % a.poly.length][1]] }))); }
    else if (a.k === 'platform') {
      slab(batch, M.sidewalk, M.concrete, a.poly, 0.25);
      occ.polygon(a.poly, 1);
      const b = bbox(a.poly);
      ground.push({ poly: a.poly, ...b, y: 0.25 });
    }
  }

  // ------------------------------------------------------------------------ tram tracks
  onProgress('Straßenbahn');
  const tramLines = MAP.rails.filter((r) => r.t === 'tram' && !r.tn).map((r) => pairs(r.p));
  const sleepers = [];
  for (const pts of tramLines) {
    if (dist0(pts) > R_GROUND) continue;
    track(batch, M, pts, { sleepers, withinDetail: (x, z) => Math.hypot(x, z) < R_WALK + 40 });
    occ.line(pts, 3.2, 2);
  }
  {
    const sleeperMat = M.concrete.clone();
    sleeperMat.vertexColors = false;
    sleeperMat.color.set(0x8f8a82);
    const sl = new THREE.InstancedMesh(new THREE.BoxGeometry(0.22, 0.08, 2.3), sleeperMat, Math.max(1, sleepers.length));
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = V(0, 1, 0), one = V(1, 1, 1);
    sleepers.forEach(([x, z, ry], i) => sl.setMatrixAt(i, m.compose(V(x, 0.075, z), q.setFromAxisAngle(up, ry), one)));
    sl.count = sleepers.length;
    sl.receiveShadow = true;
    sl.computeBoundingSphere();
    scene.add(sl);
  }
  // catenary: poles beside the tracks, contact and messenger wires
  const tramChains = chainLines(tramLines.filter((p) => dist0(p) < R_GROUND));
  const tramIdx = new SegIndex(20);
  tramChains.forEach((c, i) => tramIdx.addLine(c, { w: 3, i }));
  for (const [ci, chain] of tramChains.entries()) {
    const path = new Path(chain);
    for (let s = 10; s < path.length; s += 34) {
      const [x, z] = path.point(s);
      if (Math.hypot(x, z) > R_GROUND - 40) continue;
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
    ribbon(batch, M.metal, chain, 0.025, 5.6, { uv: 'world', color: [0.4, 0.4, 0.4] });
    ribbon(batch, M.metal, chain, 0.02, 6.4, { uv: 'world', color: [0.4, 0.4, 0.4] });
  }

  // ------------------------------------------------------------------------ buildings
  onProgress('Plattenbauten');
  const built = [];
  let biggestShop = null;
  const shopNodes = MAP.nodes.shop;
  const blds = [];
  for (const b of MAP.buildings) {
    let poly = cleanPolygon(pairs(b.p));
    if (poly.length < 3) continue;
    const d = dist0(poly);
    if (d > R_MED) continue;
    const area = Math.abs(polygonArea(poly));
    blds.push({ b, poly, d, area });
    occ.polygon(poly, 3, 0.5);
  }
  for (const { b, poly, area } of blds) {
    if (['retail', 'commercial', 'supermarket'].includes(b.t) && (b.lv ?? 1) <= 2 && (!biggestShop || area > biggestShop.area)) biggestShop = { b, area };
  }
  for (const { b, poly, d, area } of blds) {
    const flat = d > R_FULL;
    const c = centroid(poly);
    const seed = hashStr(b.p.slice(0, 4).join(','));
    const near = entrances.filter((e) => Math.abs(e.x - c[0]) < 120 && Math.abs(e.z - c[1]) < 120 && poly.some((p) => Math.hypot(p[0] - e.x, p[1] - e.z) < 80));
    const t = b.t;
    const lv = b.lv;
    if (['garage', 'garages'].includes(t)) { buildGarage(ctx, { poly, seed, roadDist }); continue; }
    if (['shed', 'carport', 'roof', 'greenhouse', 'farm_auxiliary', 'service', 'pavilion', 'parking', 'ruins'].includes(t) || area < 22) {
      buildShed(ctx, { poly, seed, carport: ['carport', 'roof', 'parking'].includes(t) });
      continue;
    }
    const isShop = ['retail', 'commercial', 'supermarket'].includes(t) || (b.use && /supermarket|mall|convenience|kiosk|bakery/.test(b.use)) || shopNodes.some(([x, z]) => pointInPolygon(x, z, poly));
    if (isShop && (lv ?? 1) <= 2) {
      buildShop(ctx, { poly, seed, flat, roadDist, sign: biggestShop?.b === b ? 'kaufhalle' : 'konsum' });
      continue;
    }
    if ((lv ?? 0) >= 4 || ['apartments', 'dormitory'].includes(t) && (lv ?? 0) >= 3) {
      const key = b.st ?? `${Math.floor(c[0] / 150)},${Math.floor(c[1] / 150)}`;
      const palette = PALETTES[hashStr(key) % PALETTES.length];
      const m = MURALS.find(({ at }) => pointInPolygon(at[0], at[1], poly));
      const mural = m && { mat: M.murals[m.design], facing: m.facing };
      const res = buildSlab(ctx, { poly, levels: lv ?? 5, entrances: near, palette, seed, flat, roadDist, mural, use: ['apartments', 'dormitory', 'residential', 'yes'].includes(t) ? 'residential' : 'generic' });
      built.push({ poly, res, d, flat });
      continue;
    }
    if (['school', 'kindergarten', 'civic', 'office', 'public', 'sports_hall', 'sports_centre', 'fire_station', 'industrial', 'commercial', 'retail'].includes(t) || area > 450) {
      const levels = lv ?? (t === 'school' ? 4 : t === 'kindergarten' ? 2 : 2);
      buildSlab(ctx, { poly, levels, entrances: near, palette: SCHOOL, seed, flat, roadDist, use: 'school' });
      continue;
    }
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

  // ------------------------------------------------------------------------ street furniture
  onProgress('Laternen und Bänke');
  const within = (x, z, r) => Math.hypot(x, z) < r;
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
  }
  const facePath = (x, z) => {
    const n = roadIdx.nearest(x, z, 12);
    return n ? Math.atan2(n.px - x, n.pz - z) : rng.next() * Math.PI * 2;
  };
  for (const [x, z, dir] of MAP.nodes.bench) {
    if (!within(x, z, R_PROPS)) continue;
    P.bench(ctx, x, z, dir != null ? THREE.MathUtils.degToRad(180 - dir) : facePath(x, z), { painted: rng.chance(0.4) });
  }
  for (const [x, z] of MAP.nodes.waste) if (within(x, z, R_PROPS)) P.litterBin(ctx, x, z, facePath(x, z));
  for (const [x, z] of MAP.nodes.bike) if (within(x, z, R_PROPS)) P.bikeStand(ctx, x, z, facePath(x, z) + Math.PI / 2, 3);
  for (const [x, z] of MAP.nodes.recycling) if (within(x, z, R_PROPS) && occ.free(x, z, 1.5)) P.glassContainers(ctx, x, z, facePath(x, z));
  for (const [x, z] of MAP.nodes.post) if (within(x, z, R_PROPS)) P.postBox(ctx, x, z, facePath(x, z));
  for (const [x, z, , shelter] of MAP.nodes.bus) {
    if (!within(x, z, R_PROPS)) continue;
    const ry = facePath(x, z);
    P.stopSign(ctx, x, z, ry);
    if (shelter) P.tramShelter(ctx, x + Math.sin(ry) * -1.5, z + Math.cos(ry) * -1.5, ry + Math.PI);
  }
  // tram stops: shelter and sign on the platform next to the stop position
  const platformAreas = areas.filter((a) => a.k === 'platform');
  const platformLines = roads.filter((r) => r.t === 'platform');
  const doneStops = [];
  const stopPlates = new Set(); // stations whose plates list the lines calling there
  for (const [x, z, station] of MAP.nodes.tram) {
    if (!within(x, z, R_PROPS + 40)) continue;
    let best = null;
    for (const a of platformAreas) {
      const c = centroid(a.poly);
      const d = Math.hypot(c[0] - x, c[1] - z);
      if (d < 30 && (!best || d < best.d)) best = { d, c, r: minRect(a.poly) };
    }
    for (const l of platformLines) {
      const c = l.pts[Math.floor(l.pts.length / 2)];
      const d = Math.hypot(c[0] - x, c[1] - z);
      if (d < 30 && (!best || d < best.d)) { const r = minRect(l.pts); best = { d, c, r }; }
    }
    if (!best || doneStops.some((p) => Math.hypot(p[0] - best.c[0], p[1] - best.c[1]) < 5)) continue;
    doneStops.push(best.c);
    const ry = Math.atan2(-best.r.dirZ, best.r.dirX);
    P.tramShelter(ctx, best.c[0], best.c[1], ry);
    P.stopSign(ctx, best.c[0] + best.r.dirX * 9, best.c[1] + best.r.dirZ * 9, ry, 'hstop', signs.stopPlate(station));
    stopPlates.add(station);
  }

  // traffic lights: a pole at the right-hand kerb, facing the cars that approach
  const lights = new Lights();
  {
    const lens = pedestrianLensTextures();
    const mk = (color, map) => new THREE.MeshStandardMaterial({ color: 0x222222, emissive: color, emissiveIntensity: 0, emissiveMap: map ?? null, roughness: 0.3 });
    lights.mats = { red: mk(0xff2a10), yellow: mk(0xffa000), green: mk(0x30ff60), pedRed: mk(0xff2a10, lens.stand), pedGreen: mk(0x30ff60, lens.walk) };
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
      const mesh = new THREE.Mesh(mergeGeometries(list.map((g) => { g.deleteAttribute('uv'); return g; })), lights.mats[k]);
      scene.add(mesh);
    }
  }

  // street signs at the ends of named roads, with their 1984 names
  {
    const placed = [];
    for (const r of drivable) {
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

  // fences, walls and hedges from the map
  for (const b of MAP.barriers) {
    const pts = pairs(b.p);
    if (dist0(pts) > R_PROPS) continue;
    if (b.k === 'fence') P.fenceRun(ctx, pts, b.m === 'wood' || b.m === 'pickets' || b.m === 'split_rail' || (!b.m && rng.chance(0.4)) ? 'picket' : 'mesh', b.m === 'chain_link' ? 1.6 : 1.2);
    else if (b.k === 'wall' || b.k === 'retaining_wall') P.wallRun(ctx, pts, b.k === 'wall' ? 1.4 : 0.6);
    else if (b.k === 'hedge') for (let i = 0; i < pts.length - 1; i++) P.hedge(ctx, pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1], 1.1, 0.8);
    else if (b.k === 'guard_rail' || b.k === 'handrail') P.wallRun(ctx, pts, 0.75, M.galv, [0.9, 0.9, 0.9]);
  }

  // ------------------------------------------------------------------------ courtyards
  onProgress('Innenhöfe');
  let carpetPos = null;
  const freeSpot = (x, z, r) => within(x, z, R_PROPS) && occ.free(x, z, r) && occ.free(x + r, z + r) && occ.free(x - r, z - r) && occ.free(x + r, z - r) && occ.free(x - r, z + r);
  for (const a of areas.filter((a) => a.k === 'playground' && within(...centroid(a.poly), R_PROPS))) {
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
  }
  // carpet racks, laundry poles and bin shelters around the slabs
  for (const { res } of built) {
    for (const ed of res.edges) {
      if (ed.len < 20) continue;
      const [mx, mz] = ed.mid;
      const out = (d, along = 0) => [mx + ed.nrm[0] * d + ed.dir[0] * along, mz + ed.nrm[1] * d + ed.dir[1] * along];
      if (ed.role === 'back' && rng.chance(0.6)) {
        const [x, z] = out(14 + rng.next() * 6, (rng.next() - 0.5) * ed.len * 0.6);
        if (freeSpot(x, z, 3.5)) {
          const ry = Math.atan2(-ed.dir[1], ed.dir[0]);
          if (rng.chance(0.55)) { P.carpetRack(ctx, x, z, ry); carpetPos ??= V(x, 1.4, z); }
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
  }
  // GDR street furniture that OSM doesn't know about any more: a phone booth and the advertising column
  if (biggestShop) {
    const c = centroid(cleanPolygon(pairs(biggestShop.b.p)));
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

  // ------------------------------------------------------------------------ vegetation
  onProgress('Bäume pflanzen');
  const veg = new Vegetation(M, { variants: quality.low ? 1 : 2 });
  const species = (x, z) => {
    const h = hashStr(`${Math.round(x / 40)},${Math.round(z / 40)}`) % 100;
    return h < 40 ? 'linden' : h < 65 ? 'maple' : h < 85 ? 'birch' : 'poplar';
  };
  for (const [x, z] of MAP.nodes.tree) {
    if (!within(x, z, R_TREES)) continue;
    const sp = rng.chance(0.75) ? species(x, z) : rng.pick(['linden', 'maple', 'birch']);
    veg.addTree(sp, x, 0, z, rng, 0.75 + rng.next() * 0.35, !within(x, z, R_TREE_LITE));
    if (within(x, z, R_WALK + 10)) colliders.push({ x, z, r: 0.3 });
  }
  for (const a of areas) {
    if (a.k !== 'wood' && a.k !== 'scrub') continue;
    const b = bbox(a.poly);
    const step = a.k === 'wood' ? 7 : 5;
    for (let z = b.z0; z < b.z1; z += step) for (let x = b.x0; x < b.x1; x += step) {
      const px = x + (rng.next() - 0.5) * step, pz = z + (rng.next() - 0.5) * step;
      if (!within(px, pz, R_TREES) || !pointInPolygon(px, pz, a.poly) || !occ.free(px, pz, 1)) continue;
      if (a.k === 'wood' || rng.chance(0.3)) veg.addTree(rng.pick(['birch', 'maple', 'linden', 'poplar']), px, 0, pz, rng, 0.7 + rng.next() * 0.4, !within(px, pz, R_TREE_LITE));
      else veg.addTree('shrub', px, 0, pz, rng, 0.9 + rng.next() * 0.6);
    }
  }
  // bushes along the plinths of the slabs, fruit trees in the village gardens
  for (const { poly, flat } of built) {
    if (flat) continue;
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
  for (let k = 0; k < (quality.low ? 120 : 220); k++) {
    const x = (rng.next() - 0.5) * 2 * R_PROPS, z = (rng.next() - 0.5) * 2 * R_PROPS;
    if (!within(x, z, R_PROPS)) continue;
    // gardens: close to a small house, never on a path
    const house = blds.find((h) => h.area < 220 && Math.abs(centroid(h.poly)[0] - x) < 16 && Math.abs(centroid(h.poly)[1] - z) < 16);
    if (!house || !occ.free(x, z, 2.5)) continue;
    veg.addTree(rng.chance(0.6) ? 'maple' : 'shrub', x, 0, z, rng, 0.45 + rng.next() * 0.2);
  }
  for (let i = 0; i < quality.tufts; i++) {
    const a = rng.next() * Math.PI * 2, r = Math.sqrt(rng.next()) * R_PROPS;
    const x = Math.cos(a) * r, z = Math.sin(a) * r;
    if (!occ.free(x, z)) continue;
    veg.addTuft(x, 0, z, rng, 0.9 + rng.next() * 0.6);
  }
  veg.build(scene);

  // ------------------------------------------------------------------------ ground
  {
    const S = 6400, seg = 110;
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
      const far = smoothstep(300, 900, Math.hypot(x, z));
      const k = 1 - far * 0.25;
      col[i * 3] = (1 + dry * 0.2 - worn * 0.1) * k;
      col[i * 3 + 1] = (1 + dry * 0.06 - worn * 0.15) * k;
      col[i * 3 + 2] = (1 - dry * 0.25 - worn * 0.1) * k;
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const mesh = new THREE.Mesh(g, M.grass);
    mesh.receiveShadow = true;
    scene.add(mesh);
  }
  // soft contact darkening along building feet
  {
    const pos = [], col = [], idx = [];
    for (const poly of details.footprints) {
      if (dist0(poly) > R_FULL + 60) continue;
      const inside = pointInPolygon;
      for (let i = 0; i < poly.length; i++) {
        const a = poly[i], b = poly[(i + 1) % poly.length];
        const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
        if (len < 0.5) continue;
        let nx = -(b[1] - a[1]) / len, nz = (b[0] - a[0]) / len;
        if (inside((a[0] + b[0]) / 2 + nx * 0.3, (a[1] + b[1]) / 2 + nz * 0.3, poly)) { nx = -nx; nz = -nz; }
        const w = 2.0, base = pos.length / 3;
        pos.push(a[0], 0.16, a[1], b[0], 0.16, b[1], b[0] + nx * w, 0.16, b[1] + nz * w, a[0] + nx * w, 0.16, a[1] + nz * w);
        col.push(0, 0, 0, 0.42, 0, 0, 0, 0.42, 0, 0, 0, 0, 0, 0, 0, 0);
        idx.push(base, base + 2, base + 1, base, base + 3, base + 2);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 4));
    g.setIndex(idx);
    const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }));
    m.renderOrder = 2;
    scene.add(m);
  }

  // ------------------------------------------------------------------------ vehicles
  onProgress('Trabis parken');
  const fleet = new Fleet(T);
  {
    const lots = areas.filter((a) => a.k === 'parking' && within(...centroid(a.poly), R_PROPS)).map((a) => ({ a, d: Math.hypot(...centroid(a.poly)) })).sort((p, q) => p.d - q.d);
    let budget = quality.low ? 40 : 120;
    for (const { a } of lots) {
      if (budget <= 0) break;
      const r = minRect(a.poly);
      if (r.wid < 4.6 || r.len < 5) continue;
      const rows = r.wid >= 10.5 ? [1, -1] : [1];
      for (const side of rows) {
        const v = side * (r.wid / 2 - 2.6);
        for (let u = -r.len / 2 + 1.5; u < r.len / 2 - 1.2; u += 2.6) {
          if (!rng.chance(0.55) || budget <= 0) continue;
          const x = r.cx + r.dirX * u - r.dirZ * v, z = r.cz + r.dirZ * u + r.dirX * v;
          if (!pointInPolygon(x, z, a.poly)) continue;
          // nose towards the edge of the lot (or reversed in)
          const nx = -r.dirZ * side, nz = r.dirX * side;
          const flip = rng.chance(0.2) ? -1 : 1;
          const car = fleet.add(fleet.randomType(), x, z, Math.atan2(-nz * flip, nx * flip), { y: 0.03 });
          const cx = Math.cos(car.ry), cz = -Math.sin(car.ry);
          colliders.push({ x: x + cx * car.L * 0.25, z: z + cz * car.L * 0.25, r: 0.85 }, { x: x - cx * car.L * 0.25, z: z - cz * car.L * 0.25, r: 0.85 });
          budget--;
        }
      }
    }
  }
  // moving traffic on the main roads
  const routes = [];
  {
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
    const signals = MAP.nodes.signal;
    for (const c of chains.filter((c) => polylineLength(c.pts) > 250).sort((a, b) => polylineLength(b.pts) - polylineLength(a.pts)).slice(0, 8)) {
      const path = new Path(c.pts);
      const stops = [];
      for (const [x, z] of signals) {
        const q = path.project(x, z);
        if (q.d < 9) stops.push(q.s - 6);
      }
      routes.push({ path, offset: c.offset, count: Math.max(1, Math.min(quality.low ? 3 : 5, Math.round(path.length / 180))), vmax: 11, signals: stops });
    }
  }
  const traffic = new Traffic(fleet, routes, lights, rng);
  fleet.build(scene);
  // trams: two networks to switch between, the BVB lines of October 1984 and today's BVG lines
  // (tramlines.js). Each line runs out along its route and back on the other track, turning
  // round 1.3 km out, out of sight. Its trams are spaced evenly round the loop.
  const tramVoice = { position: V(0, 0, 0), v: 0 }; // follows the nearest tram, for the sound
  const tramNets = {};
  let tramEra = '1984';
  {
    const chains = chainLines(MAP.rails.filter((r) => r.t === 'tram' && !r.tn).map((r) => pairs(r.p))).filter((c) => polylineLength(c) > 300);
    const loops = tramLoops(chains, { near: 400, reach: 1300 });
    const template = Tram.template(M, T);
    for (const era of ['1984', 'today']) {
      const services = tramServices(era, { lines: MAP.lines ?? [], nodes: MAP.nodes.tram, loops, reach: 1300 });
      // successive trams of a line take turns with its destinations (short workings)
      const trams = buildTrams(services, MAP.nodes.tram, (sv, k) => sv.dest.map((d) => signs.tramDest(era, sv.ref, d[k % d.length])));
      const calls = new Map(); // station -> lines calling there
      for (const sv of services) for (const P of sv.paths) for (const st of stationsOn(P, MAP.nodes.tram)) calls.set(st, new Set([...(calls.get(st) ?? []), sv.ref]));
      const tramFleet = trams.length ? new TramFleet(template, trams) : null;
      if (tramFleet) { tramFleet.group.visible = era === tramEra; scene.add(tramFleet.group); }
      tramNets[era] = { trams, fleet: tramFleet, calls };
    }
  }
  /** Switch the trams (and the stop timetables) to the 1984 or today's network. */
  function setTramEra(era) {
    tramEra = tramNets[era] ? era : '1984';
    for (const [e, net] of Object.entries(tramNets)) if (net.fleet) net.fleet.group.visible = e === tramEra;
    const order = (a, b) => a.localeCompare(b, 'de', { numeric: true });
    for (const st of stopPlates) signs.stopPlate(st, [...(tramNets[tramEra].calls.get(st) ?? [])].sort(order));
    return tramEra;
  }
  setTramEra(tramEra);

  // ------------------------------------------------------------------------ instanced details
  onProgress('Balkonkästen und Antennen');
  const m4 = new THREE.Matrix4();
  const inst = (geo, mat, list, setter, { cast = true } = {}) => {
    if (!list.length) return null;
    const im = new THREE.InstancedMesh(geo, mat, list.length);
    list.forEach((it, i) => setter(im, it, i));
    im.castShadow = cast;
    im.receiveShadow = true;
    im.computeBoundingSphere();
    scene.add(im);
    return im;
  };
  const antennaMat = M.galv.clone();
  antennaMat.vertexColors = false;
  antennaMat.side = THREE.DoubleSide;
  inst(P.antennaGeometry(), antennaMat, details.antennas, (im, a, i) => {
    m4.compose(V(a.x, a.y, a.z), new THREE.Quaternion().setFromAxisAngle(V(0, 1, 0), a.ry), V(1.6, a.h, 1.6));
    im.setMatrixAt(i, m4);
  }, { cast: false });
  inst(P.flowerBoxGeometry(new Rng(5)), M.paint, details.flowerBoxes, (im, m, i) => im.setMatrixAt(i, m));
  const laundryCols = ['#f4f2ea', '#f4f2ea', '#dfe6ee', '#9cb8d8', '#e8b8c0', '#f0d870', '#6a8ab0', '#c84a3a', '#f4f2ea'].map((c) => new THREE.Color(c));
  const lg = new THREE.PlaneGeometry(1, 1);
  lg.translate(0, -0.5, 0);
  inst(lg, new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, roughness: 0.9 }), details.laundry, (im, l, i) => {
    im.setMatrixAt(i, l.m.clone().multiply(new THREE.Matrix4().makeScale(l.w, l.h, 1)));
    im.setColorAt(i, laundryCols[Math.floor(l.c * laundryCols.length)]);
  });
  {
    const c = document.createElement('canvas');
    c.width = 64; c.height = 8;
    const g = c.getContext('2d');
    for (let i = 0; i < 8; i++) { g.fillStyle = i % 2 ? '#ffffff' : '#7a7a7a'; g.fillRect(i * 8, 0, 8, 8); }
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    const ag = new THREE.PlaneGeometry(1, 1.0);
    ag.translate(0, -0.5, 0);
    ag.rotateX(-0.95);
    const awnCols = ['#d4702a', '#3c7a4a', '#c8a030', '#4a6aa0'].map((x) => new THREE.Color(x));
    inst(ag, new THREE.MeshStandardMaterial({ map: t, side: THREE.DoubleSide, roughness: 0.85 }), details.awnings, (im, a, i) => {
      im.setMatrixAt(i, a.m.clone().multiply(new THREE.Matrix4().makeScale(a.w, 1, 1)));
      im.setColorAt(i, awnCols[Math.floor(a.c * awnCols.length)]);
    });
  }
  for (const p of details.entranceLamps) batch.box(M.lamp, p.x, p.y, p.z, 0.28, 0.07, 0.28, { cast: false });

  // light at night: additive pools on the ground and halos around the lamps
  const pools = [];
  const poolMat = new THREE.MeshBasicMaterial({ map: T.pool, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -6 });
  const poolCol = { sodium: new THREE.Color(1.0, 0.55, 0.18).multiplyScalar(0.5), white: new THREE.Color(0.75, 0.82, 0.9).multiplyScalar(0.4), entrance: new THREE.Color(1.0, 0.8, 0.55).multiplyScalar(0.25) };
  const pg = new THREE.PlaneGeometry(2, 2);
  pg.rotateX(-Math.PI / 2);
  const poolMesh = inst(pg, poolMat, details.lightPools, (im, lp, i) => {
    const y = groundHeight(lp.pos.x, lp.pos.z) + 0.02;
    im.setMatrixAt(i, m4.compose(V(lp.pos.x, Math.max(lp.pos.y, y), lp.pos.z), new THREE.Quaternion(), V(lp.r, 1, lp.r)));
    im.setColorAt(i, poolCol[lp.kind]);
  }, { cast: false });
  if (poolMesh) { poolMesh.receiveShadow = false; poolMesh.renderOrder = 3; pools.push(poolMesh); }
  const glows = new GlowPoints(T.glow);
  for (const l of details.streetLamps) glows.add(l.pos, l.big ? 3.2 : l.small ? 1.1 : 1.8, l.kind === 'sodium' ? '#ffa040' : '#e8f0ff', 1);
  for (const p of details.entranceLamps) glows.add(p.clone().add(V(0, -0.06, 0)), 0.7, '#ffd8a0', 1);
  glows.build(scene);

  // ------------------------------------------------------------------------ far away
  onProgress('Bis zum Horizont');
  const farMat = farBlocks(scene, T, MAP.far, (x, z) => Math.hypot(x, z) > R_MED + 15);
  // real bearings from the start point: Fernsehturm 10.9 km WSW, Kraftwerk Klingenberg 7.5 km SSW
  const bearing = (lat, lon, at) => {
    const { lat: lat0, lon: lon0 } = MAP.origin;
    const phi = (lat0 * Math.PI) / 180;
    const x = (lon - lon0) * (111412.84 * Math.cos(phi) - 93.5 * Math.cos(3 * phi));
    const z = -(lat - lat0) * (111132.92 - 559.82 * Math.cos(2 * phi));
    const d = Math.hypot(x, z);
    return { x: (x / d) * at, z: (z / d) * at, k: at / d };
  };
  // (both drawn ~1.7x larger than their true angular size, or they would be a few pixels wide)
  const tvAt = bearing(52.520817, 13.409419, 3350);
  tvAt.k *= 1.7;
  const skyline = new Skyline(scene, T, { tv: tvAt, plant: (() => { const b = bearing(52.4937, 13.4975, 1800); return { ...b, k: b.k * 1.4 }; })() });

  // ------------------------------------------------------------------------ finish
  onProgress('Zusammenbauen');
  const staticMeshes = batch.build(scene);
  const windowMeshes = windows.build(scene);
  T.signs.texture.needsUpdate = true;

  function groundHeight(x, z) {
    let y = 0.03;
    for (const r of ground) {
      if (x < r.x0 || x > r.x1 || z < r.z0 || z > r.z1 || r.y <= y) continue;
      if (r.poly && !pointInPolygon(x, z, r.poly)) continue;
      y = r.y;
    }
    return y;
  }

  // a free spot near the requested coordinates, looking at the nearest slab
  function spawnPoint() {
    for (let r = 0; r < 40; r += 1) {
      for (let a = 0; a < Math.PI * 2; a += 0.3) {
        const x = Math.cos(a) * r, z = Math.sin(a) * r;
        if (occ.free(x, z, 1.2)) {
          let best = null, bd = Infinity;
          for (const { poly } of built) { const c = centroid(poly); const d = Math.hypot(c[0] - x, c[1] - z); if (d < bd) { bd = d; best = c; } }
          const yaw = best ? THREE.MathUtils.radToDeg(Math.atan2(-(best[0] - x), -(best[1] - z))) : 0;
          return { x, z, yaw };
        }
      }
    }
    return { x: 0, z: 0, yaw: 0 };
  }

  return {
    colliders, solids, groundHeight, signal: lights, traffic, fleet, tramVoice, skyline, farMat, glows, pools, windows,
    allTrams: Object.values(tramNets).flatMap((n) => n.trams),
    get trams() { return tramNets[tramEra].trams; },
    get tramEra() { return tramEra; },
    setTramEra,
    walkRadius: R_WALK, flyRadius: R_TREES + 30, flyCeiling: 160, spawn: spawnPoint(), carpetPos: carpetPos ?? V(0, 1.4, 0),
    info: { drawCalls: staticMeshes.length + windowMeshes.length },
    update(dt, t, player) {
      lights.update(dt);
      traffic.update(dt, player);
      fleet.update();
      const net = tramNets[tramEra];
      net.fleet?.update(dt, player);
      let nearest = null, nd = Infinity;
      for (const tr of net.trams) {
        const d = Math.hypot(tr.position.x - player.x, tr.position.z - player.z);
        if (d < nd) { nd = d; nearest = tr; }
      }
      if (nearest) { tramVoice.position.copy(nearest.position); tramVoice.v = nearest.v; }
      skyline.update(dt, t);
    },
    setLights(lamps, night, fogColor, uScale, alt = 0) {
      for (const p of pools) p.material.opacity = lamps;
      glows.uniforms.uOpacity.value = lamps;
      glows.uniforms.uScale.value = uScale;
      farMat.emissiveIntensity = night * 1.1;
      skyline.setAtmosphere(fogColor, night, uScale, alt);
    },
  };
}
