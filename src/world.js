import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { GeoBatch } from './geobatch.js';
import { WindowSystem } from './windows.js';
import { buildPlattenbau } from './plattenbau.js';
import * as P from './props.js';
import { Vegetation } from './vegetation.js';
import { Fleet, Traffic, Tram } from './vehicles.js';
import { GlowPoints, farBlocks, Skyline, Crane } from './landmarks.js';
import { Signs, pedestrianLensTextures, pathAlphaTexture } from './signs.js';
import { Rng, TileNoise, smoothstep } from './util.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);

// Building palettes: tints multiplied into the textures.
const PAL = {
  beige: { panel: [1.0, 0.95, 0.86], accent: [0.8, 0.42, 0.27], tile: [0.62, 0.38, 0.24], plinth: [0.78, 0.74, 0.7], stair: 'tiles', gable: 'stripe', parapet: 'ribbed' },
  grey: { panel: [0.95, 0.95, 0.93], accent: [0.92, 0.68, 0.3], tile: [0.9, 0.82, 0.62], plinth: [0.66, 0.64, 0.61], stair: 'facade', gable: 'checker', parapet: 'ribbed' },
  green: { panel: [0.98, 0.94, 0.85], accent: [0.52, 0.64, 0.5], tile: [0.42, 0.55, 0.46], plinth: [0.74, 0.72, 0.68], stair: 'tiles', gable: 'edges', parapet: 'ribbed' },
  blue: { panel: [0.93, 0.93, 0.91], accent: [0.56, 0.64, 0.74], tile: [0.6, 0.66, 0.76], plinth: [0.7, 0.69, 0.66], stair: 'facade', gable: 'band', parapet: 'ribbed' },
  terra: { panel: [1.0, 0.94, 0.84], accent: [0.85, 0.5, 0.3], tile: [0.8, 0.5, 0.33], plinth: [0.75, 0.7, 0.66], stair: 'facade', gable: 'checker', parapet: 'tiles' },
  white: { panel: [0.97, 0.97, 0.96], accent: [0.88, 0.88, 0.85], tile: [0.48, 0.32, 0.26], plinth: [0.6, 0.58, 0.56], stair: 'tiles', gable: 'plain', parapet: 'ribbed' },
  raw: { panel: [0.86, 0.86, 0.84], accent: [0.86, 0.86, 0.84], tile: [0.8, 0.8, 0.8], plinth: [0.7, 0.7, 0.68], stair: 'facade', gable: 'plain' },
};

/** Traffic and pedestrian lights at the crosswalk to the tram stop. */
class Signal {
  constructor(x) {
    this.x = x;
    this.t = 0;
    this.cycle = 44;
    this.lenses = { red: [], yellow: [], green: [], pedRed: [], pedGreen: [] };
  }
  get phase() { return this.t % this.cycle; }
  // 0-26 cars green, 26-29 yellow, 29-44 red (pedestrians green 30-40)
  carsMustStop() { const p = this.phase; return p > 26.5; }
  pedGreen() { const p = this.phase; return p > 30 && p < 40; }
  stopLine(dir) { return dir > 0 ? this.x - 4.5 : this.x + 4.5; }
  update(dt) {
    this.t += dt;
    const p = this.phase;
    const on = (m, v) => { m.emissiveIntensity = v ? 1.1 : 0.015; };
    on(this.mats.green, p < 26);
    on(this.mats.yellow, p >= 26 && p < 29 || p > 42.5);
    on(this.mats.red, p >= 29 && p <= 42.5);
    const pg = this.pedGreen();
    on(this.mats.pedGreen, pg);
    on(this.mats.pedRed, !pg);
  }
}

export function buildWorld({ scene, T, M, env, quality, onProgress = () => {} }) {
  const rng = new Rng(1984);
  const batch = new GeoBatch();
  const windows = new WindowSystem(T, env);
  const signs = new Signs(T.signs);
  const colliders = [];
  const ground = [];
  const paved = []; // rects where nothing grows
  const details = { entranceLamps: [], lightPools: [], streetLamps: [], flowerBoxes: [], laundry: [], awnings: [], antennas: [], footprints: [] };

  M.marking = new THREE.MeshStandardMaterial({ color: 0xd6d4ca, roughness: 0.75, vertexColors: true, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  M.puddle = new THREE.MeshStandardMaterial({ color: 0x15161a, roughness: 0.03, metalness: 0.1, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3, envMapIntensity: 1.4 });

  function signAt(cell, c, U, N, w, h) {
    const a = c.clone().addScaledVector(U, -w / 2).add(V(0, -h / 2, 0));
    const b = c.clone().addScaledVector(U, w / 2).add(V(0, -h / 2, 0));
    const cc = c.clone().addScaledVector(U, w / 2).add(V(0, h / 2, 0));
    const d = c.clone().addScaledVector(U, -w / 2).add(V(0, h / 2, 0));
    batch.quad(M.signs, a, b, cc, d, N, [cell.u0, cell.v0, cell.u1, cell.v0, cell.u1, cell.v1, cell.u0, cell.v1], [1, 1, 1], { cast: false });
  }
  const signQuad = (cell, c, ry, w, h) => signAt(cell, c, V(Math.cos(ry), 0, -Math.sin(ry)), V(Math.sin(ry), 0, Math.cos(ry)), w, h);
  const sign = (side, name, u, v, w, h, d) => signAt(signs.get(name), side.p(u, v, d), side.U, side.N, w, h);
  const ctx = { batch, M, windows, details, colliders, ground, signs, sign, signQuad };

  // ------------------------------------------------------------------------ paving helpers
  const rect = (x0, x1, z0, z1) => ({ x0: Math.min(x0, x1), x1: Math.max(x0, x1), z0: Math.min(z0, z1), z1: Math.max(z0, z1) });
  function road(x0, x1, z0, z1) {
    const r = rect(x0, x1, z0, z1);
    batch.box(M.asphalt, (r.x0 + r.x1) / 2, -0.03, (r.z0 + r.z1) / 2, r.x1 - r.x0, 0.1, r.z1 - r.z0, { cast: false });
    paved.push(r);
    ground.push({ ...r, y: 0.02 });
  }
  function walk(x0, x1, z0, z1, top = 0.14, mat = M.sidewalk) {
    const r = rect(x0, x1, z0, z1);
    batch.box(mat, (r.x0 + r.x1) / 2, top / 2 - 0.05, (r.z0 + r.z1) / 2, r.x1 - r.x0, top + 0.1, r.z1 - r.z0, { cast: false });
    paved.push(r);
    ground.push({ ...r, y: top });
  }
  function curb(x0, x1, z0, z1) {
    const r = rect(x0, x1, z0, z1);
    batch.box(M.concrete, (r.x0 + r.x1) / 2, 0.05, (r.z0 + r.z1) / 2, r.x1 - r.x0, 0.2, r.z1 - r.z0, { cast: false, color: [1.08, 1.08, 1.05] });
  }
  function marking(x0, x1, z0, z1, y = 0.021) {
    const a = V(x0, y, z1), b = V(x1, y, z1), c = V(x1, y, z0), d = V(x0, y, z0);
    batch.quad(M.marking, a, b, c, d, V(0, 1, 0), [0, 0, 1, 0, 1, 1, 0, 1], [1, 1, 1], { cast: false });
  }
  const dashes = (x0, x1, z, len = 3, gap = 6, w = 0.12) => {
    for (let x = x0; x < x1; x += len + gap) marking(x, Math.min(x1, x + len), z - w / 2, z + w / 2);
  };

  // ------------------------------------------------------------------------ main road
  onProgress('Straßen');
  const RX = 700;
  road(-RX, RX, -89, -81.5);
  road(-RX, RX, -72.5, -65);
  dashes(-RX, RX, -85.25);
  dashes(-RX, RX, -68.75);
  marking(-RX, RX, -81.85, -81.7);
  marking(-RX, RX, -72.3, -72.15);
  curb(-RX, RX, -89.1, -88.9);
  curb(-RX, RX, -81.6, -81.4);
  curb(-RX, RX, -72.6, -72.4);
  curb(-RX, -74, -65.1, -64.9);
  curb(-68, 68, -65.1, -64.9);
  curb(74, RX, -65.1, -64.9);
  walk(-RX, RX, -93, -89);
  walk(-RX, -74, -65, -61);
  walk(-68, 68, -65, -61);
  walk(74, RX, -65, -61);
  // crosswalk (zebra) to the tram stop
  const CW = 26.25;
  for (const [z0, z1] of [[-89, -81.5], [-72.5, -65]]) {
    for (let z = z0 + 0.3; z < z1 - 0.3; z += 1.0) marking(CW - 2, CW + 2, z, z + 0.5);
  }
  marking(CW - 4.6, CW - 4.4, -72.4, -65.1);
  marking(CW + 4.4, CW + 4.6, -88.9, -81.6);

  // median with tram tracks
  batch.box(M.waschbeton, 0, 0.0, -77, RX * 2, 0.24, 9, { cast: false, color: [0.62, 0.58, 0.54], uvScale: 1.5 });
  ground.push({ ...rect(-RX, RX, -81.5, -72.5), y: 0.12 });
  paved.push(rect(-RX, RX, -81.5, -72.5));
  const tracks = [{ z: -79.4, dir: -1 }, { z: -74.6, dir: 1 }];
  for (const t of tracks) {
    for (const off of [-0.72, 0.72]) batch.box(M.metal, 0, 0.19, t.z + off, RX * 2, 0.12, 0.07, { cast: false, color: [1.3, 1.25, 1.2] });
  }
  // sleepers (instanced), catenary poles and wires
  {
    const n = 2 * Math.floor(520 / 0.65);
    const sleeperMat = M.concrete.clone();
    sleeperMat.vertexColors = false;
    const sl = new THREE.InstancedMesh(new THREE.BoxGeometry(2.4, 0.1, 0.24), sleeperMat, n);
    const m = new THREE.Matrix4();
    let i = 0;
    for (const t of tracks) for (let x = -260; x < 260 && i < n; x += 0.65) { m.makeTranslation(x, 0.14, t.z); sl.setMatrixAt(i++, m); }
    sl.count = i;
    const col = new THREE.Color(0.8, 0.78, 0.74);
    for (let k = 0; k < i; k++) sl.setColorAt(k, col);
    sl.receiveShadow = true;
    sl.computeBoundingSphere();
    scene.add(sl);
    for (let x = -330; x <= 330; x += 33) {
      batch.box(M.metal, x, 3.6, -77, 0.26, 7.2, 0.26, { color: [0.75, 0.82, 0.76] });
      batch.box(M.metal, x, 6.4, -77, 0.12, 0.12, 6.4, { color: [0.75, 0.82, 0.76] });
      colliders.push({ x, z: -77, r: 0.2 });
    }
    for (const t of tracks) {
      batch.box(M.metal, 0, 5.6, t.z, 660, 0.025, 0.025, { cast: false });
      batch.box(M.metal, 0, 6.35, t.z, 660, 0.02, 0.02, { cast: false });
    }
  }
  // tram stop platform between the tracks
  walk(-12, 24.3, -78.1, -75.9, 0.3);
  P.tramShelter(ctx, 4, -77.0, 0);
  P.stopSign(ctx, 16, -77.6, 0);
  P.stopSign(ctx, -8, -76.4, Math.PI);
  walk(CW - 2, CW + 2, -81.5, -72.5, 0.14);

  // main road lamps, poplars on the verge
  for (let x = -320; x <= 320; x += 32) {
    if (Math.abs(x - CW) < 6) continue;
    if (Math.abs(Math.abs(x) - 71) > 6) P.mastLamp(ctx, x + 6, -64.2, Math.PI / 2, { h: 10, arm: 2.4 });
    P.mastLamp(ctx, x - 10, -89.8, -Math.PI / 2, { h: 10, arm: 2.4 });
  }

  // ------------------------------------------------------------------------ side streets and service roads
  road(-74, -68, -65, 75);
  road(68, 74, -65, 75);
  road(-68, 68, -53.5, -47.5);
  road(-68, 68, 44.5, 50.5);
  road(-40, 40, -58.5, -53.5);
  road(-44, 44, 50.5, 55.5);
  for (let x = -40; x <= 40; x += 2.6) marking(x - 0.06, x + 0.06, -58.4, -54.0);
  for (let x = -44; x <= 44; x += 2.6) marking(x - 0.06, x + 0.06, 51.0, 55.4);
  // sidewalks: outer sides of the streets, inner sides split by the service roads
  walk(-76, -74, -61, 75);
  walk(74, 76, -61, 75);
  for (const [z0, z1] of [[-61, -53.5], [-47.5, 44.5], [50.5, 75]]) {
    walk(-68, -64, z0, z1);
    walk(64, 68, z0, z1);
  }
  walk(-64, 64, -47.5, -45.5);
  walk(-64, 64, 42.5, 44.5);
  for (const [x0, x1] of [[-74.1, -73.9], [-68.1, -67.9], [67.9, 68.1], [73.9, 74.1]]) curb(x0, x1, -61, 75);
  curb(-68, 68, -47.6, -47.4);
  curb(-68, 68, 44.4, 44.6);
  // estate lamps along the service roads
  for (let x = -60; x <= 60; x += 24) {
    P.mastLamp(ctx, x, -46.0, Math.PI / 2, { h: 6.5, arm: 1.1, sodium: false });
    P.mastLamp(ctx, x + 12, 43.0, -Math.PI / 2, { h: 6.5, arm: 1.1, sodium: false });
  }
  for (let z = -40; z <= 60; z += 26) {
    P.mastLamp(ctx, -75.2, z, 0, { h: 6.5, arm: 1.1, sodium: false });
    P.mastLamp(ctx, 75.2, z + 13, Math.PI, { h: 6.5, arm: 1.1, sodium: false });
  }

  // ------------------------------------------------------------------------ the blocks
  onProgress('Plattenbauten');
  const specs = [
    { name: 'b1', x: 0, z: -36, rot: Math.PI, sections: 5, floors: 11, palette: PAL.beige, seed: 11, numbers: [133, 131, 129, 127, 125] },
    { name: 'b3', x: 0, z: 32, rot: 0, sections: 6, floors: 11, palette: PAL.grey, seed: 33, numbers: [2, 4, 6, 8, 10, 12] },
    { name: 'b2', x: 54, z: -2, rot: Math.PI / 2, sections: 3, floors: 6, palette: PAL.green, seed: 22, numbers: [21, 23, 25] },
    { name: 'b4', x: -54, z: -2, rot: -Math.PI / 2, sections: 3, floors: 6, palette: PAL.blue, seed: 44, numbers: [14, 16, 18] },
    { name: 'b5', x: -10, z: -106, rot: 0, sections: 5, floors: 11, palette: PAL.terra, seed: 55, numbers: [120, 122, 124, 126, 128] },
    { name: 'tower', x: -98, z: -28, rot: Math.PI / 2, sections: 2, floors: 17, depth: 14.4, gableWindows: true, palette: PAL.white, seed: 66, numbers: [40, 42] },
    { name: 'raw', x: 124, z: 34, rot: 0, sections: 4, floors: 11, raw: true, builtFloors: 6, palette: PAL.raw, seed: 77 },
  ];
  const blocks = {};
  for (const s of specs) blocks[s.name] = buildPlattenbau(ctx, s);
  for (const fp of details.footprints) paved.push({ ...fp });

  // entrance paths from the sidewalk to every landing
  const entrance = (b, len) => {
    const s = b.sides.front;
    const n = Math.round(b.L / 14.4);
    for (let i = 0; i < n; i++) {
      const u = i * 14.4 + 7.2;
      const a = s.p(u - 1.4, 0, -2.3), c = s.p(u + 1.4, 0, -2.3 - len);
      walk(a.x, c.x, a.z, c.z, 0.1);
    }
  };
  entrance(blocks.b1, 1.2);
  entrance(blocks.b3, 1.7);
  entrance(blocks.b2, 1.8);
  entrance(blocks.b4, 1.8);
  entrance(blocks.b5, 4.4);
  walk(-91, -76, -28.6, -27.4, 0.1);
  walk(-91, -76, -14.2, -13.0, 0.1);
  walk(-91, -76, -42.8, -41.6, 0.1);
  // north block: sidewalk to the main road
  walk(-60, 40, -100.5, -93, 0.1, M.sidewalk);

  // ------------------------------------------------------------------------ courtyard
  onProgress('Innenhof');
  walk(-46, 46, -1.25, 1.25, 0.06);
  walk(-1.25, 1.25, -28, 22, 0.06);
  walk(40.5, 43, -45.5, 1.25, 0.06);
  walk(-43, -40.5, -45.5, 1.25, 0.06);
  walk(-64, 64, 20.5, 23, 0.06);
  walk(-46, -36, -6.5, -4, 0.06);
  // playground
  walk(-36, -24, -22, -10, 0.03, M.sand);
  P.sandbox(ctx, -18.5, -15, 5, 5);
  P.rocket(ctx, -31, -17);
  P.swings(ctx, -28, -11.8, 0);
  P.seesaw(ctx, -19, -21.5, 0.2);
  P.climbingArches(ctx, -13, -9.5, 0.6);
  for (const [x, z, r] of [[-22, -7.5, Math.PI], [-16, -7.5, Math.PI], [-11, -14, -Math.PI / 2], [-25, -24, 0], [-37.5, -16, Math.PI / 2]]) P.bench(ctx, x, z, r);
  for (const [x, z, r] of [[-8, 2.6, Math.PI], [8, 2.6, Math.PI], [8, -2.6, 0], [-3, 12, -Math.PI / 2], [3, -16, Math.PI / 2], [30, 18.6, 0]]) P.bench(ctx, x, z, r, { painted: rng.chance(0.5) });
  P.pingPong(ctx, 16, 10, 0.1);
  const lines1 = P.laundryPoles(ctx, 24, -14, 0, 6);
  const lines2 = P.laundryPoles(ctx, 24, -19, 0, 6);
  for (const [lz0, lines] of [[-14, lines1], [-19, lines2]]) {
    for (const lz of lines) {
      for (let x = -2.6; x < 2.6; x += 0.5 + rng.next() * 0.4) {
        if (rng.chance(0.35)) continue;
        const m = new THREE.Matrix4().makeTranslation(24 + x, 2.02, lz0 + lz);
        details.laundry.push({ m, w: 0.35 + rng.next() * 0.5, h: 0.35 + rng.next() * 0.55, c: rng.next(), double: true });
      }
    }
  }
  P.carpetRack(ctx, 33, -23, 0.05);
  for (let x = -40; x <= 40; x += 18) P.pilzLamp(ctx, x + 4, 2.2);
  for (let z = -24; z <= 18; z += 14) P.pilzLamp(ctx, -2.2, z);
  P.pilzLamp(ctx, -38, -6);
  P.pilzLamp(ctx, 39, -20);
  P.pilzLamp(ctx, -39, -30);
  P.pilzLamp(ctx, 30, 24.5);
  P.pilzLamp(ctx, -30, 24.5);
  P.lawnHoops(ctx, -46, -1.6, -2, -1.6);
  P.lawnHoops(ctx, 2, -1.6, 40, -1.6);
  P.lawnHoops(ctx, -46, 1.6, -2, 1.6);
  P.lawnHoops(ctx, 2, 1.6, 40, 1.6);
  P.lawnHoops(ctx, -1.6, -27, -1.6, -2);
  P.lawnHoops(ctx, 1.6, 2, 1.6, 20);

  // ------------------------------------------------------------------------ fronts
  for (const x of [-30, -16, 14, 28]) P.hedge(ctx, x - 3.5, -44.9, x + 3.5, -44.9, 0.9, 0.7);
  for (const x of [-36, -22, -8, 6, 20, 34]) P.hedge(ctx, x - 4.2, 42.0, x + 4.2, 42.0, 0.9, 0.7);
  for (const z of [-16, -2, 12]) {
    P.hedge(ctx, 62.6, z - 4, 62.6, z + 4, 0.9, 0.7);
    P.hedge(ctx, -62.6, z - 4, -62.6, z + 4, 0.9, 0.7);
  }
  P.binShelter(ctx, 44, -51, Math.PI, rng);
  P.binShelter(ctx, -47, -44.2, 0, rng);
  P.binShelter(ctx, 48, 40.5, 0, rng);
  P.binShelter(ctx, 66, 25.5, Math.PI / 2, rng);
  for (const [x, z] of [[-25.5, -45.8], [-11.5, -45.8], [17.3, -45.8], [31.2, -45.8], [-38, 41.2], [-9.6, 41.2], [19.3, 41.2], [-80, -21]]) P.hexPlanter(ctx, x, z, rng);
  P.phoneBooth(ctx, 33, -62.6, 0);
  P.phoneBooth(ctx, 79.5, -33.5, Math.PI / 2);
  P.stopSign(ctx, -66.6, -30, Math.PI / 2, 'hstop');
  P.litfass(ctx, 79.5, -40, 0);
  const streetSign = (x, z, ry, name) => {
    batch.place(M.galv, new THREE.CylinderGeometry(0.035, 0.035, 2.9, 6), x, 1.45, z);
    for (const s of [0, Math.PI]) signQuad(signs.get('street:' + name), V(x + Math.sin(ry + s) * 0.04, 2.75, z + Math.cos(ry + s) * 0.04), ry + s, 1.0, 0.19);
    colliders.push({ x, z, r: 0.06 });
  };
  streetSign(-66.4, -62, 0, 'Allee der Kosmonauten');
  streetSign(66.4, -62, 0, 'Allee der Kosmonauten');
  streetSign(-66.4, -59.5, Math.PI / 2, 'Max-Herrmann-Straße');
  streetSign(66.4, -59.5, -Math.PI / 2, 'Ludwig-Renn-Straße');
  streetSign(-66.4, 46, Math.PI / 2, 'Marchwitzastraße');

  // ------------------------------------------------------------------------ traffic lights
  const signal = new Signal(CW);
  {
    const lens = pedestrianLensTextures();
    const mk = (color, map) => new THREE.MeshStandardMaterial({ color: 0x222222, emissive: color, emissiveIntensity: 0, emissiveMap: map ?? null, roughness: 0.3 });
    signal.mats = { red: mk(0xff2a10), yellow: mk(0xffa000), green: mk(0x30ff60), pedRed: mk(0xff2a10, lens.stand), pedGreen: mk(0x30ff60, lens.walk) };
    const housing = new THREE.MeshStandardMaterial({ color: 0x2b2d2c, roughness: 0.6 });
    const pole = (x, z, ry, car, carFace = 0) => {
      const g = new THREE.Group();
      g.position.set(x, 0, z);
      g.rotation.y = ry;
      const add = (geo, mat, px, py, pz) => { const m = new THREE.Mesh(geo, mat); m.position.set(px, py, pz); m.castShadow = true; g.add(m); return m; };
      add(new THREE.CylinderGeometry(0.06, 0.07, car ? 4.2 : 3.0, 8), M.galv, 0, car ? 2.1 : 1.5, 0);
      add(new THREE.BoxGeometry(0.34, 0.7, 0.2), housing, 0, 2.3, 0.14);
      add(new THREE.PlaneGeometry(0.26, 0.26), signal.mats.pedRed, 0, 2.47, 0.241);
      add(new THREE.PlaneGeometry(0.26, 0.26), signal.mats.pedGreen, 0, 2.13, 0.241);
      if (car) {
        // the car signal faces the oncoming traffic
        const head = new THREE.Group();
        head.rotation.y = carFace - ry;
        g.add(head);
        const addH = (geo, mat, px, py, pz) => { const m = new THREE.Mesh(geo, mat); m.position.set(px, py, pz); m.castShadow = true; head.add(m); return m; };
        addH(new THREE.BoxGeometry(0.34, 1.0, 0.22), housing, 0, 3.6, 0.16);
        [['red', 3.92], ['yellow', 3.6], ['green', 3.28]].forEach(([k, y]) => addH(new THREE.CircleGeometry(0.11, 16), signal.mats[k], 0, y, 0.272));
      }
      // flatten: housings and poles into the batch, lens faces merged per material
      g.updateMatrixWorld(true);
      g.traverse((o) => {
        if (!o.isMesh) return;
        const lensKey = Object.keys(signal.mats).find((k) => signal.mats[k] === o.material);
        if (lensKey) lensGeos[lensKey].push(o.geometry.clone().applyMatrix4(o.matrixWorld));
        else batch.add(o.material === housing ? M.metal : o.material, o.geometry, o.matrixWorld, { color: o.material === housing ? [0.45, 0.46, 0.45] : [1, 1, 1] });
      });
      colliders.push({ x, z, r: 0.1 });
    };
    const lensGeos = { red: [], yellow: [], green: [], pedRed: [], pedGreen: [] };
    pole(CW - 2.6, -64.5, Math.PI, true, -Math.PI / 2); // south kerb, signal for eastbound cars
    pole(CW + 2.6, -89.5, 0, true, Math.PI / 2);        // north kerb, westbound cars
    pole(CW + 2.4, -72.9, 0, false);
    pole(CW - 2.4, -81.1, Math.PI, false);
    for (const [k, list] of Object.entries(lensGeos)) {
      const merged = mergeGeometries(list.map((x) => { x.deleteAttribute('normal'); x.computeVertexNormals(); return x; }));
      scene.add(new THREE.Mesh(merged, signal.mats[k]));
    }
  }

  // ------------------------------------------------------------------------ Kaufhalle
  onProgress('Kaufhalle');
  {
    const x0 = 86, x1 = 118, z0 = -60, z1 = -36, H = 4.8;
    walk(76, 86, -60, -30, 0.14);
    batch.box(M.tiles, (x0 + x1) / 2 + 0.3, H / 2, (z0 + z1) / 2, x1 - x0 - 0.6, H, z1 - z0, { color: [0.86, 0.8, 0.66] });
    batch.box(M.roof, (x0 + x1) / 2, H + 0.05, (z0 + z1) / 2, x1 - x0, 0.1, z1 - z0);
    batch.box(M.waschbeton, x0 + 0.1, 0.2, (z0 + z1) / 2, 0.4, 0.4, z1 - z0, { color: [0.6, 0.58, 0.55] });
    batch.box(M.ribbed, x0 + 0.05, 3.9, (z0 + z1) / 2, 0.5, 1.8, z1 - z0 + 0.2, { color: [0.95, 0.95, 0.93] });
    batch.box(M.metal, x0, 4.86, (z0 + z1) / 2, 0.7, 0.12, z1 - z0 + 0.3);
    const U = V(0, 0, 1), N = V(-1, 0, 0);
    const basis = new THREE.Matrix4().makeBasis(U, V(0, 1, 0), N);
    let z = z0 + 0.6;
    let k = 0;
    while (z + 3.0 < z1 - 0.5) {
      const door = k === 3;
      if (door) {
        for (const dz of [0.0, 1.75]) {
          const m = basis.clone().setPosition(x0 + 0.16, 0.4 + 1.2, z + dz + 0.85);
          windows.add('shopdoor', m, rng.next() * 97, new THREE.Color(0x8a8a86), { reveal: 0.16, sill: false, streak: false });
        }
        ground.push({ ...rect(x0 - 2, x0 + 0.2, z, z + 3.5), y: 0.4 });
        batch.box(M.concrete, x0 - 1.0, 0.27, z + 1.75, 2.4, 0.26, 4.4, { color: [0.9, 0.9, 0.88] });
        batch.box(M.concrete, x0 - 1.4, 3.1, z + 1.75, 3.0, 0.18, 5.0, { color: [0.95, 0.95, 0.93] });
        details.entranceLamps.push(V(x0 - 1.4, 2.98, z + 1.75));
        z += 3.6;
      } else {
        const m = basis.clone().setPosition(x0 + 0.16, 0.4 + 1.3, z + 1.5);
        windows.add('shop', m, rng.next() * 97, new THREE.Color(0x8a8a86), { reveal: 0.16, sill: false, streak: false });
        z += 3.3;
      }
      batch.box(M.metal, x0 + 0.1, 1.7, z - 0.15, 0.24, 2.6, 0.3, { color: [0.85, 0.85, 0.83] });
      k++;
    }
    signQuad(signs.get('kaufhalle'), V(x0 - 0.22, 3.95, (z0 + z1) / 2), -Math.PI / 2, 11, 1.6);
    signQuad(signs.get('konsum'), V(x0 + 6, 3.95, z0 - 0.2), Math.PI, 2.4, 0.96);
    signQuad(signs.get('banner'), V(x0 + 18, 3.4, z0 - 0.12), Math.PI, 12, 1.4);
    signQuad(signs.get('shopsign'), V(x0 - 0.02, 2.6, z0 + 3.6 * 3 + 0.6 - 0.4), -Math.PI / 2, 1.2, 0.22);
    colliders.push(rect(x0 - 0.1, x1, z0, z1));
    paved.push(rect(x0 - 2, x1 + 2, z0 - 2, z1 + 2));
    // bicycle stand
    for (let i = 0; i < 6; i++) {
      const g = new THREE.TorusGeometry(0.35, 0.02, 4, 10, Math.PI);
      batch.place(M.galv, g, 80, 0.12, -54 + i * 0.8, 0, Math.PI / 2, 0);
    }
  }

  // ------------------------------------------------------------------------ construction site
  onProgress('Baustelle');
  {
    const sx0 = 88, sx1 = 162, sz0 = 8, sz1 = 60;
    batch.box(M.mud, (sx0 + sx1) / 2, -0.04, (sz0 + sz1) / 2, sx1 - sx0, 0.1, sz1 - sz0, { cast: false });
    paved.push(rect(sx0, sx1, sz0, sz1));
    ground.push({ ...rect(sx0, sx1, sz0, sz1), y: 0.01 });
    // fence of grey boards with a gate towards the street
    const fence = (ax, az, bx, bz) => {
      const len = Math.hypot(bx - ax, bz - az), n = Math.ceil(len / 2.5);
      for (let i = 0; i < n; i++) {
        const t0 = i / n, t1 = (i + 1) / n;
        const x = ax + (bx - ax) * (t0 + t1) / 2, z = az + (bz - az) * (t0 + t1) / 2;
        const ry = Math.atan2(-(bz - az), bx - ax);
        batch.place(M.wood, new THREE.BoxGeometry(len / n - 0.04, 2.0 + (i % 3) * 0.05, 0.04), x, 1.0, z, 0, ry, 0, 1, 1, 1, { uv: 'world', color: [0.82, 0.78, 0.7] });
      }
      const r = rect(ax, bx, az, bz);
      colliders.push({ x0: r.x0 - 0.1, x1: r.x1 + 0.1, z0: r.z0 - 0.1, z1: r.z1 + 0.1 });
    };
    fence(sx0, sz0, sx1, sz0);
    fence(sx1, sz0, sx1, sz1);
    fence(sx0, sz1, sx1, sz1);
    fence(sx0, sz0, sx0, 28);
    fence(sx0, 36, sx0, sz1);
    signQuad(signs.get('baustelle'), V(sx0 - 0.04, 1.4, 22), -Math.PI / 2, 2.4, 0.6);
    // crane rails
    for (const rz of [18.4, 23.6]) batch.box(M.metal, 124, 0.08, rz, 64, 0.14, 0.1, { color: [1.2, 1.15, 1.1] });
    for (let x = 93; x < 155; x += 1.0) batch.box(M.wood, x, 0.03, 21, 0.22, 0.08, 6.4, { cast: false, color: [0.5, 0.45, 0.4] });
    // wall panels waiting in their racks
    for (let r = 0; r < 3; r++) {
      const cx = 100 + r * 12, cz = 50;
      batch.box(M.metal, cx, 1.6, cz, 6.4, 0.12, 0.12);
      batch.box(M.metal, cx - 3.1, 0.8, cz, 0.12, 1.6, 2.8);
      batch.box(M.metal, cx + 3.1, 0.8, cz, 0.12, 1.6, 2.8);
      for (let k = 0; k < 4; k++) {
        const side = k % 2 ? 1 : -1;
        batch.place(M.concrete, new THREE.BoxGeometry(6, 2.8, 0.24), cx, 1.45, cz + side * (0.25 + (k >> 1) * 0.3), side * 0.08, 0, 0, 1, 1, 1, { uv: 'world', color: [0.85, 0.84, 0.8] });
      }
      colliders.push(rect(cx - 3.3, cx + 3.3, cz - 1.6, cz + 1.6));
    }
    for (let k = 0; k < 5; k++) batch.box(M.concrete, 146, 0.14 + k * 0.26, 52, 3.6, 0.24, 1.2, { color: [0.82, 0.82, 0.8] });
    colliders.push(rect(144, 148, 51.2, 52.8));
    // site hut ("Bauwagen") on wheels
    {
      const bx = 98, bz = 14;
      batch.box(M.wood, bx, 1.75, bz, 6.0, 2.3, 2.4, { color: [0.36, 0.5, 0.36] });
      const roof = new THREE.CylinderGeometry(1.4, 1.4, 6.2, 12, 1, false, -0.6, 1.2);
      batch.place(M.roof, roof, bx, 2.1, bz, 0, 0, Math.PI / 2);
      batch.box(M.darkGlass, bx - 1.5, 2.0, bz - 1.21, 1.0, 0.7, 0.02);
      batch.box(M.darkGlass, bx + 1.0, 2.0, bz - 1.21, 1.0, 0.7, 0.02);
      batch.box(M.wood, bx + 2.4, 1.6, bz - 1.21, 0.9, 1.9, 0.04, { color: [0.3, 0.4, 0.3] });
      for (const wx of [-2, 2]) for (const wz of [-1.0, 1.0]) batch.place(M.dark, new THREE.CylinderGeometry(0.4, 0.4, 0.2, 12), bx + wx, 0.4, bz + wz, Math.PI / 2, 0, 0);
      batch.box(M.wood, bx + 2.4, 0.3, bz - 1.6, 1.0, 0.1, 0.6, { color: [0.5, 0.45, 0.4] });
      colliders.push(rect(bx - 3.1, bx + 3.1, bz - 1.3, bz + 1.3));
    }
    // floodlight masts
    for (const [x, z] of [[92, 44], [158, 14]]) {
      batch.box(M.metal, x, 6, z, 0.2, 12, 0.2);
      batch.box(M.lamp, x, 12.1, z, 1.2, 0.4, 0.3);
      details.streetLamps.push({ pos: V(x, 12, z), kind: 'white', big: true });
      details.lightPools.push({ pos: V(x, 0.03, z), r: 16, kind: 'white' });
      colliders.push({ x, z, r: 0.2 });
    }
  }

  // ------------------------------------------------------------------------ puddles and desire paths
  const puddleGeos = [];
  const puddle = (x, z, rx, rz, a = 0) => {
    const g = new THREE.CircleGeometry(1, 20);
    const p = g.attributes.position;
    for (let i = 1; i < p.count; i++) {
      const ang = Math.atan2(p.getY(i), p.getX(i));
      const k = 0.8 + 0.2 * Math.sin(ang * 3 + x) + 0.1 * Math.sin(ang * 7 + z);
      p.setXY(i, p.getX(i) * k, p.getY(i) * k);
    }
    g.rotateX(-Math.PI / 2);
    g.scale(rx, 1, rz);
    g.rotateY(a);
    g.translate(x, groundHeight(x, z) + 0.006, z);
    puddleGeos.push(g);
  };
  {
    const pathTex = pathAlphaTexture();
    const pm = new THREE.MeshStandardMaterial({ map: T.dirt.map, alphaMap: pathTex, transparent: true, depthWrite: false, roughness: 0.95, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
    const pathGeos = [];
    const desire = (pts, w = 1.1) => {
      const curve = new THREE.CatmullRomCurve3(pts.map(([x, z]) => V(x, 0.012, z)));
      const n = 24, pos = [], uv = [], idx = [];
      const len = curve.getLength();
      for (let i = 0; i <= n; i++) {
        const t = i / n;
        const p = curve.getPoint(t), tg = curve.getTangent(t);
        const side = V(-tg.z, 0, tg.x).normalize().multiplyScalar(w / 2);
        pos.push(p.x - side.x, p.y, p.z - side.z, p.x + side.x, p.y, p.z + side.z);
        uv.push(0, (t * len) / 3, 1, (t * len) / 3);
        if (i < n) { const b = i * 2; idx.push(b, b + 2, b + 1, b + 1, b + 2, b + 3); }
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      g.setIndex(idx);
      g.computeVertexNormals();
      pathGeos.push(g);
    };
    desire([[-40.5, -24], [-34, -24.5], [-28, -23.5]]);
    desire([[1.3, 14], [10, 17], [22, 18.5], [40, 20.5]]);
    desire([[12, -28.5], [18, -24], [21.5, -16.5]]);
    desire([[-60, 60], [-30, 66], [0, 72], [30, 80]], 1.3);
    desire([[43, -45.5], [52, -40], [60, -34], [64, -30]], 1.0);
    const mesh = new THREE.Mesh(mergeGeometries(pathGeos), pm);
    mesh.receiveShadow = true;
    mesh.renderOrder = 1;
    scene.add(mesh);
  }

  // ------------------------------------------------------------------------ vegetation
  onProgress('Bäume pflanzen');
  const veg = new Vegetation(M);
  const isPaved = (x, z, m = 0) => paved.some((r) => x > r.x0 - m && x < r.x1 + m && z > r.z0 - m && z < r.z1 + m);
  const blocked = (x, z, r) => isPaved(x, z, r) || colliders.some((c) => (c.r != null ? Math.hypot(c.x - x, c.z - z) < c.r + r : x > c.x0 - r && x < c.x1 + r && z > c.z0 - r && z < c.z1 + r));
  const trees = [];
  const nearFacade = (x, z, m) => details.footprints.some((r) => x > r.x0 - m && x < r.x1 + m && z > r.z0 - m && z < r.z1 + m);
  const plant = (kind, x, z, s = 1, minGap = 5) => {
    if (blocked(x, z, kind === 'shrub' ? 0.6 : 1.2)) return false;
    if (kind !== 'shrub' && nearFacade(x, z, 4.5)) return false;
    if (trees.some((t) => Math.hypot(t.x - x, t.z - z) < minGap)) return false;
    veg.addTree(kind, x, 0, z, rng, s);
    trees.push({ x, z });
    if (kind !== 'shrub') colliders.push({ x, z, r: 0.3 });
    return true;
  };
  for (let x = -300; x <= 300; x += 13) if (Math.abs(x - CW) > 6 && Math.abs(Math.abs(x) - 71) > 7) plant('poplar', x + 3, -60.0, 1, 4);
  for (let x = -300; x <= 300; x += 15) plant('linden', x, -96.5, 0.9, 4);
  for (let z = -56; z <= 72; z += 13) { plant('linden', -79, z, 1); plant('linden', 79, z + 6, 1); }
  // courtyard: a loose mix, planted when the estate was built (so not too big yet)
  let n = 0;
  for (let i = 0; i < 900 && n < 46; i++) {
    const x = -46 + rng.next() * 92, z = -28 + rng.next() * 50;
    const kind = rng.weighted([[3, 'linden'], [2, 'maple'], [2, 'birch']]);
    if (plant(kind, x, z, 0.75 + rng.next() * 0.3, 7)) n++;
  }
  for (const [x, z] of [[-35, -3], [-15, -26], [36, -8], [36, 9], [-35, 13]]) plant('shrub', x, z, 1, 2);
  for (let i = 0; i < 40; i++) {
    const s = blocks[rng.pick(['b1', 'b3', 'b2', 'b4'])].sides.back;
    const p = s.p(rng.next() * 40, 0, -2.2 - rng.next() * 1.5);
    plant('shrub', p.x, p.z, 0.8 + rng.next() * 0.4, 2.2);
  }
  // around the tower, south fields and the far periphery
  for (let i = 0; i < 400; i++) {
    const x = -180 + rng.next() * 360, z = -130 + rng.next() * 300;
    if (Math.abs(x) < 70 && z > -62 && z < 58) continue;
    const kind = rng.weighted([[3, 'linden'], [2, 'birch'], [2, 'maple'], [1, 'poplar']]);
    plant(kind, x, z, 0.8 + rng.next() * 0.4, 9);
  }
  for (let i = 0; i < 260; i++) {
    const a = rng.next() * Math.PI * 2, r = 190 + rng.next() * 160;
    plant(rng.weighted([[3, 'linden'], [1, 'poplar'], [2, 'birch']]), Math.cos(a) * r, Math.sin(a) * r, 1, 8);
  }
  // grass clutter: denser along plinths, paths and fences, thinner on open lawn
  for (let i = 0; i < quality.tufts; i++) {
    let x, z;
    if (i % 3 === 0) {
      const fp = rng.pick(details.footprints);
      const side = rng.int(0, 3);
      x = side < 2 ? fp.x0 + rng.next() * (fp.x1 - fp.x0) : side === 2 ? fp.x0 - 0.2 - rng.next() * 1.2 : fp.x1 + 0.2 + rng.next() * 1.2;
      z = side >= 2 ? fp.z0 + rng.next() * (fp.z1 - fp.z0) : side === 0 ? fp.z0 - 0.2 - rng.next() * 1.2 : fp.z1 + 0.2 + rng.next() * 1.2;
    } else {
      x = -110 + rng.next() * 240; z = -100 + rng.next() * 190;
    }
    if (isPaved(x, z, 0.05)) continue;
    veg.addTuft(x, 0, z, rng, 0.9 + rng.next() * 0.6);
  }
  veg.build(scene);

  // ------------------------------------------------------------------------ base ground
  {
    const S = 2400, seg = 110;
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
      const far = smoothstep(250, 700, Math.hypot(x, z));
      let r = 1 + dry * 0.2 - worn * 0.1, gg = 1 + dry * 0.06 - worn * 0.15, b = 1 - dry * 0.25 - worn * 0.1;
      const k = 1 - far * 0.2;
      col[i * 3] = r * k; col[i * 3 + 1] = gg * k; col[i * 3 + 2] = b * k;
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const mesh = new THREE.Mesh(g, M.grass);
    mesh.receiveShadow = true;
    scene.add(mesh);
  }

  // soft contact darkening around building feet and under trees
  {
    const pos = [], col = [], idx = [];
    const ring = (x0, x1, z0, z1, w, a) => {
      const inner = [[x0, z0], [x1, z0], [x1, z1], [x0, z1]];
      const outer = [[x0 - w, z0 - w], [x1 + w, z0 - w], [x1 + w, z1 + w], [x0 - w, z1 + w]];
      const base = pos.length / 3;
      for (const [x, z] of inner) { pos.push(x, 0.15, z); col.push(0, 0, 0, a); }
      for (const [x, z] of outer) { pos.push(x, 0.15, z); col.push(0, 0, 0, 0); }
      for (let i = 0; i < 4; i++) {
        const j = (i + 1) % 4;
        idx.push(base + i, base + 4 + i, base + j, base + j, base + 4 + i, base + 4 + j);
      }
    };
    for (const fp of details.footprints) ring(fp.x0, fp.x1, fp.z0, fp.z1, 2.2, 0.45);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 4));
    g.setIndex(idx);
    const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }));
    m.renderOrder = 2;
    scene.add(m);
  }

  // ------------------------------------------------------------------------ vehicles
  onProgress('Trabis parken');
  const fleet = new Fleet(T);
  for (let x = -38.7; x < 40; x += 2.6) {
    if (rng.chance(0.68)) fleet.add(fleet.randomType(), x + (rng.next() - 0.5) * 0.15, -56.2 + (rng.next() - 0.5) * 0.3, (rng.chance(0.8) ? -Math.PI / 2 : Math.PI / 2) + (rng.next() - 0.5) * 0.05);
  }
  for (let x = -42.7; x < 44; x += 2.6) {
    if (rng.chance(0.6)) fleet.add(fleet.randomType(), x + (rng.next() - 0.5) * 0.15, 53.0 + (rng.next() - 0.5) * 0.3, (rng.chance(0.8) ? Math.PI / 2 : -Math.PI / 2) + (rng.next() - 0.5) * 0.05);
  }
  for (let z = -42; z < 70; z += 5.4) {
    if (z > -56 && z < -46) continue;
    if (z > 42 && z < 53) continue;
    if (rng.chance(0.55)) fleet.add(fleet.randomType(), -69.1, z, Math.PI / 2);
    if (rng.chance(0.5)) fleet.add(fleet.randomType(), 69.1, z + 2, -Math.PI / 2);
  }
  for (let z = -57; z < -36; z += 2.7) if (rng.chance(0.4)) fleet.add(fleet.randomType(), 77.6, z, 0, { y: 0.14 });
  const carRects = () => {
    for (const c of fleet.cars) {
      if (c.moving) continue;
      const along = Math.abs(Math.cos(c.ry)) > 0.5;
      colliders.push(along ? rect(c.x - c.L / 2, c.x + c.L / 2, c.z - c.W / 2, c.z + c.W / 2) : rect(c.x - c.W / 2, c.x + c.W / 2, c.z - c.L / 2, c.z + c.L / 2));
    }
  };
  carRects();
  const traffic = new Traffic(fleet, [
    { z: -66.9, dir: 1, count: 3, x0: -450, x1: 450 },
    { z: -70.6, dir: 1, count: 2, x0: -450, x1: 450 },
    { z: -87.1, dir: -1, count: 3, x0: -450, x1: 450 },
    { z: -83.4, dir: -1, count: 2, x0: -450, x1: 450 },
  ], signal, rng);
  fleet.build(scene);
  const tram = new Tram(M, T, { tracks, stopX: 4, x0: -420, x1: 420, sign: signs.get('tramdest') });
  scene.add(tram.group);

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
  inst(P.antennaGeometry(), antennaMat, details.antennas, (im, a, i) => {
    m4.compose(V(a.x, a.y, a.z), new THREE.Quaternion().setFromAxisAngle(V(0, 1, 0), a.ry), V(1.6, a.h, 1.6));
    im.setMatrixAt(i, m4);
  }, { cast: false });
  inst(P.flowerBoxGeometry(new Rng(5)), M.paint, details.flowerBoxes, (im, m, i) => im.setMatrixAt(i, m));
  const laundryCols = ['#f4f2ea', '#f4f2ea', '#dfe6ee', '#9cb8d8', '#e8b8c0', '#f0d870', '#6a8ab0', '#c84a3a', '#f4f2ea'].map((c) => new THREE.Color(c));
  const lg = new THREE.PlaneGeometry(1, 1);
  lg.translate(0, -0.5, 0);
  const laundryMat = new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, roughness: 0.9 });
  inst(lg, laundryMat, details.laundry, (im, l, i) => {
    const m = l.m.clone().multiply(new THREE.Matrix4().makeScale(l.w, l.h, 1));
    im.setMatrixAt(i, m);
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
  const farMat = farBlocks(scene, T, rng, (x, z) => {
    if (Math.abs(x) < 190 && Math.abs(z) < 150) return true;
    if (Math.abs(z + 77) < 20) return true; // keep the main road open
    return false;
  });
  const skyline = new Skyline(scene, T);
  const crane = new Crane(scene, M, T, 124, 21, { mastH: 42, jib: 40, counter: 13 });
  colliders.push(rect(120.5, 127.5, 17.5, 24.5));

  // ------------------------------------------------------------------------ finish
  onProgress('Zusammenbauen');
  const staticMeshes = batch.build(scene);
  const windowMeshes = windows.build(scene);
  T.signs.texture.needsUpdate = true;

  function groundHeight(x, z) {
    let y = 0;
    for (const r of ground) if (x >= r.x0 && x <= r.x1 && z >= r.z0 && z <= r.z1 && r.y > y) y = r.y;
    return y;
  }

  // late puddles (need groundHeight)
  for (const [x, z, rx, rz] of [[-12, -56.5, 1.6, 0.9], [20, -50, 1.2, 0.8], [-30, 53, 2.0, 1.1], [110, 30, 2.4, 1.6], [130, 48, 3.2, 1.8], [96, 22, 1.5, 1.1], [-70, 10, 1.1, 0.7], [5, -0.3, 0.8, 0.5]]) puddle(x, z, rx, rz, rng.next() * 3);
  {
    const pm = new THREE.Mesh(mergeGeometries(puddleGeos), M.puddle);
    pm.receiveShadow = true;
    scene.add(pm);
  }

  const info = {
    triangles: 0,
    drawCalls: staticMeshes.length + windowMeshes.length,
  };

  return {
    colliders, groundHeight, info, signal, traffic, fleet, tram, crane, skyline, farMat, glows, pools, windows,
    update(dt, t, player) {
      signal.update(dt);
      traffic.update(dt, player);
      fleet.update();
      tram.update(dt);
      crane.update(t);
      skyline.update(dt, t);
    },
    setLights(lamps, night, fogColor, uScale) {
      for (const p of pools) p.material.opacity = lamps;
      glows.uniforms.uOpacity.value = lamps;
      glows.uniforms.uScale.value = uScale;
      farMat.emissiveIntensity = night * 1.1;
      skyline.setAtmosphere(fogColor, night, uScale);
    },
  };
}
