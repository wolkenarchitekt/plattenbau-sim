import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { Rng, clamp } from './util.js';
import { GeoBatch } from './geobatch.js';
import { Path } from './geo.js';

// --------------------------------------------------------------------------- car models

function colorize(g, c) {
  if (g.index) g = g.toNonIndexed();
  const n = g.attributes.position.count;
  const a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { a[i * 3] = c[0]; a[i * 3 + 1] = c[1]; a[i * 3 + 2] = c[2]; }
  g.setAttribute('color', new THREE.BufferAttribute(a, 3));
  if (g.attributes.uv) g.deleteAttribute('uv');
  return g;
}

function box(sx, sy, sz, x, y, z, c, rx = 0, ry = 0, rz = 0) {
  const g = new THREE.BoxGeometry(sx, sy, sz);
  g.rotateX(rx); g.rotateY(ry); g.rotateZ(rz);
  g.translate(x, y, z);
  return colorize(g, c);
}

function cyl(r, h, x, y, z, c, axis = 'z', seg = 12) {
  const g = new THREE.CylinderGeometry(r, r, h, seg);
  if (axis === 'z') g.rotateX(Math.PI / 2);
  if (axis === 'x') g.rotateZ(Math.PI / 2);
  g.translate(x, y, z);
  return colorize(g, c);
}

/** Box spanning two points in the x/y side plane (for slanted pillars). */
function strut(x0, y0, x1, y1, w, z, depth, c) {
  const len = Math.hypot(x1 - x0, y1 - y0);
  const g = new THREE.BoxGeometry(len, w, depth);
  g.rotateZ(Math.atan2(y1 - y0, x1 - x0));
  g.translate((x0 + x1) / 2, (y0 + y1) / 2, z);
  return colorize(g, c);
}

function extrude(shape, depth, bevel = 0.05) {
  const g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 1, curveSegments: 5 });
  g.translate(0, 0, -depth / 2);
  return g;
}

function bodyShape(outline, wheels, archR, bottom) {
  const s = new THREE.Shape();
  const [x0, y0] = outline[0];
  s.moveTo(x0, y0);
  // bottom edge, rear to front, with wheel arches
  for (const wx of wheels) {
    s.lineTo(wx - archR, bottom);
    s.absarc(wx, bottom + 0.02, archR, Math.PI, 0, true);
  }
  for (let i = 1; i < outline.length; i++) s.lineTo(outline[i][0], outline[i][1]);
  s.closePath();
  return s;
}

const CAR_SPECS = {
  trabant: {
    L: 3.56, W: 1.5, wheels: [0.62, 2.64], tire: 0.28, arch: 0.35, bottom: 0.22,
    outline: [[0.02, 0.34], [3.36, 0.22], [3.55, 0.36], [3.56, 0.62], [3.46, 0.76], [3.15, 0.8], [2.32, 0.88], [0.72, 0.9], [0.2, 0.86], [0.03, 0.8], [0.0, 0.66]],
    cabin: [[0.66, 0.88], [1.04, 1.38], [2.0, 1.42], [2.42, 0.87]],
    cabinW: 1.28, bPillar: 1.6, cPillarW: 0.16,
    head: 'round', headY: 0.62, tailY: 0.7, plateF: 0.42, plateR: 0.58, bumper: [0.62, 0.62, 0.6],
    colors: ['#d8d3bf', '#8ea5b6', '#a4b096', '#c6b088', '#7d8996', '#e2dac2', '#9cb2c1', '#b9573c', '#5f7b62'],
  },
  wartburg: {
    L: 4.22, W: 1.64, wheels: [0.8, 3.25], tire: 0.3, arch: 0.37, bottom: 0.24,
    outline: [[0.0, 0.42], [4.06, 0.24], [4.2, 0.36], [4.22, 0.7], [4.18, 0.8], [3.0, 0.86], [2.86, 0.88], [0.95, 0.9], [0.06, 0.87], [0.0, 0.62]],
    cabin: [[0.95, 0.89], [1.38, 1.38], [2.45, 1.4], [2.9, 0.87]],
    cabinW: 1.42, bPillar: 1.95, cPillarW: 0.12,
    head: 'rect', headY: 0.64, tailY: 0.68, plateF: 0.44, plateR: 0.56, bumper: [0.85, 0.86, 0.86],
    colors: ['#c2b8a3', '#7a302a', '#e0dbce', '#5c6d79', '#98a488', '#cfa259', '#3c4e47'],
  },
  lada: {
    L: 4.13, W: 1.62, wheels: [0.75, 3.17], tire: 0.29, arch: 0.36, bottom: 0.25,
    outline: [[0.0, 0.42], [4.05, 0.25], [4.13, 0.4], [4.13, 0.76], [4.1, 0.81], [3.05, 0.86], [2.95, 0.88], [0.85, 0.9], [0.05, 0.87], [0.0, 0.7]],
    cabin: [[0.85, 0.89], [1.25, 1.4], [2.5, 1.42], [2.95, 0.87]],
    cabinW: 1.4, bPillar: 1.9, cPillarW: 0.14,
    head: 'rect', headY: 0.66, tailY: 0.7, plateF: 0.42, plateR: 0.58, bumper: [0.78, 0.78, 0.78],
    colors: ['#e6e2d8', '#c25b2e', '#6a4a34', '#384a5e', '#a6b2b6', '#8a2c25', '#d3c08a'],
  },
};

function buildCar(spec) {
  const { L, W, wheels, tire } = spec;
  const paint = [], glass = [], trim = [];
  const white = [1, 1, 1];
  const body = extrude(bodyShape(spec.outline, wheels, spec.arch, spec.bottom), W - 0.1, 0.05);
  paint.push(colorize(body, white));
  const cab = new THREE.Shape();
  cab.moveTo(...spec.cabin[0]);
  for (let i = 1; i < spec.cabin.length; i++) cab.lineTo(...spec.cabin[i]);
  cab.closePath();
  const cabG = extrude(cab, spec.cabinW - 0.06, 0.03);
  glass.push(colorize(cabG, white));
  const [c0, c1, c2, c3] = spec.cabin;
  const roof = new THREE.Shape();
  roof.moveTo(c1[0] - 0.02, c1[1] - 0.03);
  roof.lineTo(c2[0] + 0.02, c2[1] - 0.03);
  roof.lineTo(c2[0], c2[1] + 0.03);
  roof.lineTo(c1[0], c1[1] + 0.03);
  roof.closePath();
  paint.push(colorize(extrude(roof, spec.cabinW + 0.02, 0.03), white));
  const hz = spec.cabinW / 2 + 0.005;
  for (const z of [hz, -hz]) {
    paint.push(strut(c0[0] + 0.02, c0[1], c1[0] + 0.02, c1[1], spec.cPillarW, z, 0.04, white));
    paint.push(strut(c3[0] - 0.03, c3[1], c2[0] - 0.02, c2[1], 0.07, z, 0.04, white));
    const by = (c1[1] + c0[1]) / 2;
    paint.push(box(0.08, c2[1] - c0[1], 0.04, spec.bPillar, by + 0.02, z, white));
  }
  // wheels, hubs, underbody
  for (const wx of wheels) for (const z of [W / 2 - 0.1, -(W / 2 - 0.1)]) {
    trim.push(cyl(tire, 0.17, wx, tire, z, [0.07, 0.07, 0.07], 'z', 9));
    trim.push(cyl(tire * 0.58, 0.18, wx, tire, z, [0.55, 0.56, 0.55], 'z', 6));
  }
  trim.push(box(L - 0.5, 0.18, W - 0.16, L / 2, spec.bottom + 0.06, 0, [0.06, 0.06, 0.06]));
  // bumpers
  trim.push(box(0.09, 0.11, W - 0.02, L + 0.04, 0.34, 0, spec.bumper));
  trim.push(box(0.09, 0.11, W - 0.02, -0.04, 0.36, 0, spec.bumper));
  // lamps and grille
  const lamp = [0.92, 0.92, 0.88];
  if (spec.head === 'round') {
    for (const z of [0.5, -0.5]) trim.push(cyl(0.085, 0.05, L - 0.01, spec.headY, z, lamp, 'x', 8));
    trim.push(box(0.03, 0.1, 0.62, L + 0.005, 0.5, 0, [0.18, 0.18, 0.18]));
  } else {
    for (const z of [0.55, -0.55]) trim.push(box(0.04, 0.13, 0.26, L - 0.005, spec.headY, z, lamp));
    trim.push(box(0.04, 0.14, 0.72, L - 0.005, spec.headY, 0, [0.16, 0.16, 0.16]));
  }
  for (const z of [W / 2 - 0.16, -(W / 2 - 0.16)]) {
    trim.push(box(0.04, 0.12, 0.2, 0.005, spec.tailY, z, [0.55, 0.06, 0.04]));
    trim.push(box(0.045, 0.06, 0.12, L - 0.01, spec.headY - 0.14, z * 1.05, [0.85, 0.5, 0.1]));
  }
  const center = (gs) => { const m = mergeGeometries(gs); m.translate(-L / 2, 0, 0); return m; };
  return {
    paint: center(paint), glass: center(glass), trim: center(trim),
    plates: [new THREE.Vector3(L / 2 + 0.095, spec.plateF, 0), new THREE.Vector3(-L / 2 - 0.095, spec.plateR, 0)],
  };
}

// --------------------------------------------------------------------------------- fleet

const _pm = new THREE.Matrix4();
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _p = new THREE.Vector3(), _s = new THREE.Vector3(1, 1, 1), _y = new THREE.Vector3(0, 1, 0);

// car models are made once and shared by every fleet (the parked cars are rebuilt as you move)
let sharedModels = null;
function carModels() {
  if (!sharedModels) {
    sharedModels = {};
    for (const [k, s] of Object.entries(CAR_SPECS)) {
      const mdl = buildCar(s);
      for (const g of [mdl.paint, mdl.glass, mdl.trim]) g.userData.shared = true;
      sharedModels[k] = mdl;
    }
  }
  return sharedModels;
}

export class Fleet {
  constructor(tex) {
    this.tex = tex;
    this.cars = []; // { type, x, y, z, ry, color, moving }
    this.models = carModels();
    this.rng = new Rng(77);
  }

  /** rng: for colour and number plate, so a car is the same each time it is built. */
  add(type, x, z, ry, { color = null, moving = false, y = 0.02, rng = this.rng } = {}) {
    const spec = CAR_SPECS[type];
    const car = { type, x, y, z, ry, color: new THREE.Color(color ?? rng.pick(spec.colors)), moving, plate: rng.int(0, 63), L: spec.L, W: spec.W };
    this.cars.push(car);
    return car;
  }

  randomType(rng = this.rng) { return rng.weighted([[0.6, 'trabant'], [0.22, 'wartburg'], [0.18, 'lada']]); }

  build(scene) {
    const paintMat = new THREE.MeshStandardMaterial({ roughness: 0.42, metalness: 0.05 });
    const glassMat = new THREE.MeshStandardMaterial({ color: 0x182024, roughness: 0.04, metalness: 0.2 });
    const trimMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.25 });
    const plateMat = new THREE.MeshStandardMaterial({ map: this.tex.plates, roughness: 0.5 });
    plateMat.onBeforeCompile = (sh) => {
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nattribute float aPlate;')
        .replace('#include <uv_vertex>', '#include <uv_vertex>\n vMapUv = (uv + vec2(mod(aPlate, 4.0), 15.0 - floor(aPlate / 4.0))) * vec2(0.25, 1.0 / 16.0);');
    };
    this.meshes = {};
    this.byType = {};
    for (const type of Object.keys(CAR_SPECS)) {
      const list = this.cars.filter((c) => c.type === type);
      this.byType[type] = list;
      if (!list.length) continue;
      const mdl = this.models[type];
      const ms = [new THREE.InstancedMesh(mdl.paint, paintMat, list.length), new THREE.InstancedMesh(mdl.glass, glassMat, list.length), new THREE.InstancedMesh(mdl.trim, trimMat, list.length)];
      list.forEach((c, i) => ms[0].setColorAt(i, c.color));
      for (const m of ms) { m.castShadow = true; m.receiveShadow = true; m.frustumCulled = false; scene.add(m); }
      this.meshes[type] = ms;
    }
    const pg = new THREE.PlaneGeometry(0.52, 0.11);
    pg.rotateY(Math.PI / 2);
    const plateIdx = new Float32Array(this.cars.length * 2);
    let pi = 0;
    for (const type of Object.keys(CAR_SPECS)) {
      for (const c of this.byType[type]) {
        c._pi = pi;
        plateIdx[pi] = plateIdx[pi + 1] = c.plate;
        pi += 2;
      }
    }
    pg.setAttribute('aPlate', new THREE.InstancedBufferAttribute(plateIdx, 1));
    this.plates = new THREE.InstancedMesh(pg, plateMat, this.cars.length * 2);
    this.plates.frustumCulled = false;
    scene.add(this.plates);
    this.update(true);
  }

  update(all = false) {
    for (const type of Object.keys(CAR_SPECS)) {
      const list = this.byType[type];
      if (!list?.length) continue;
      const ms = this.meshes[type];
      const mdl = this.models[type];
      list.forEach((c, i) => {
        if (all || c.moving) {
          _q.setFromAxisAngle(_y, c.ry);
          _m.compose(_p.set(c.x, c.y, c.z), _q, _s);
          for (const m of ms) m.setMatrixAt(i, _m);
          mdl.plates.forEach((lp, k) => {
            _pm.makeRotationY(k === 0 ? 0 : Math.PI).setPosition(lp);
            this.plates.setMatrixAt(c._pi + k, _pm.premultiply(_m));
          });
        }
      });
      for (const m of ms) m.instanceMatrix.needsUpdate = true;
    }
    this.plates.instanceMatrix.needsUpdate = true;
  }
}

// -------------------------------------------------------------------------------- traffic

/**
 * Cars following real roads. routes: [{ path: Path, offset, count, vmax, signals: [s,...] }].
 * Cars keep their distance, stop before red lights and for anyone standing in their lane, and
 * start over at the beginning of the route when they reach its end (far out in the haze).
 */
export class Traffic {
  constructor(fleet, routes, lights, rng) {
    this.fleet = fleet;
    this.routes = routes;
    this.lights = lights;
    this.cars = [];
    for (const route of routes) {
      for (let i = 0; i < route.count; i++) {
        const car = fleet.add(fleet.randomType(), 0, 0, 0, { moving: true });
        car.route = route;
        car.s = (route.path.length * (i + rng.next() * 0.6)) / route.count;
        car.vmax = route.vmax * (0.85 + rng.next() * 0.25);
        car.v = car.vmax;
        this.cars.push(car);
        this.place(car);
      }
    }
  }

  place(car) {
    const { path, offset } = car.route;
    const [x, z] = path.point(car.s, offset);
    const [tx, tz] = path.tangent(car.s);
    car.x = x; car.z = z;
    car.ry = Math.atan2(-tz, tx);
  }

  update(dt, player) {
    const red = this.lights.carsMustStop();
    for (const car of this.cars) {
      const { route } = car;
      const L = route.path.length;
      let gap = Infinity;
      for (const o of this.cars) {
        if (o === car || o.route !== route) continue;
        const d = o.s - car.s;
        if (d > 0) gap = Math.min(gap, d - (o.L + car.L) / 2);
      }
      if (red) for (const sl of route.signals) {
        const d = sl - car.s - car.L / 2;
        if (d > -0.5 && d < 60) gap = Math.min(gap, d);
      }
      if (player && player.y < 2.5) { // only someone on the street, not flying over it
        for (let a = 3; a <= 12; a += 3) {
          const [px, pz] = route.path.point(car.s + a, route.offset);
          if (Math.hypot(px - player.x, pz - player.z) < 1.8) { gap = Math.min(gap, a - car.L / 2 - 1); break; }
        }
      }
      const want = gap < 2.5 ? 0 : Math.min(car.vmax, (gap - 2.5) * 0.8);
      if (car.v < want) car.v = Math.min(want, car.v + 1.6 * dt);
      else car.v = Math.max(want, car.v - 6 * dt);
      car.s += car.v * dt;
      if (car.s > L) { car.s -= L; car.v = car.vmax * 0.6; }
      this.place(car);
    }
  }
}

// ----------------------------------------------------------------------------------- tram

const TRAM_SEC = 9.4; // length of a section
const TRAM_GAP = 0.7; // bellows between the sections
const TRAM_DWELL = 18; // seconds at a stop

/** Tatra KT4D two-section tram in BVB cream and red, articulated so it bends through curves. */
export class Tram {
  /** Both sections of the car, built once; every tram shares their geometry. */
  static template(M, tex) {
    const cream = [0.93, 0.88, 0.72], red = [0.72, 0.2, 0.1];
    const Wd = 2.18, secL = TRAM_SEC;
    const section = (front) => {
      const g = new THREE.Group();
      const b = new GeoBatch();
      b.box(M.paint, 0, 0.95, 0, secL, 1.1, Wd, { color: red });
      b.box(M.paint, 0, 2.75, 0, secL, 0.65, Wd, { color: cream });
      b.box(M.paint, 0, 3.12, 0, secL - 0.2, 0.12, Wd - 0.3, { color: [0.6, 0.6, 0.58] });
      b.box(M.darkGlass, 0, 1.88, 0, secL - 0.1, 0.84, Wd - 0.06);
      for (let k = 0; k <= 7; k++) b.box(M.paint, -secL / 2 + 0.1 + k * ((secL - 0.2) / 7), 1.88, 0, 0.12, 0.84, Wd + 0.01, { color: cream });
      b.box(M.paint, 0, 1.47, 0, secL + 0.01, 0.06, Wd + 0.02, { color: cream });
      b.box(M.dark, 0, 0.28, 0, secL - 2.0, 0.5, Wd - 0.4);
      for (const bx of [-secL / 2 + 1.6, secL / 2 - 1.6]) {
        b.box(M.dark, bx, 0.42, 0, 2.2, 0.5, Wd - 0.2);
        for (const wx of [-0.7, 0.7]) for (const wz of [-0.72, 0.72]) b.place(M.metal, new THREE.CylinderGeometry(0.33, 0.33, 0.12, 10), bx + wx, 0.33, wz, Math.PI / 2, 0, 0, 1, 1, 1);
      }
      const out = front ? 1 : -1;
      const endX = (out * secL) / 2;
      b.box(M.darkGlass, endX + out * 0.02, 1.95, 0, 0.06, 0.95, Wd - 0.2);
      b.box(M.paint, endX + out * 0.03, 2.62, 0, 0.06, 0.3, Wd - 0.5, { color: [0.1, 0.1, 0.1] });
      for (const z of [0.75, -0.75]) b.box(M.lamp, endX + out * 0.04, 0.95, z, 0.05, 0.16, 0.22);
      b.box(M.dark, endX + out * 0.08, 0.45, 0, 0.12, 0.18, Wd - 0.1);
      // bellows half towards the other section
      b.box(M.dark, -out * (secL / 2 + TRAM_GAP / 4), 1.7, 0, TRAM_GAP / 2, 2.6, Wd - 0.2);
      if (front) {
        b.box(M.metal, 0, 3.25, 0, 1.6, 0.12, 1.2);
        b.place(M.metal, new THREE.BoxGeometry(0.05, 1.6, 0.05), -0.35, 4.3, 0, 0, 0, 0.55);
        b.place(M.metal, new THREE.BoxGeometry(0.05, 1.6, 0.05), 0.35, 4.3, 0, 0, 0, -0.55);
        b.box(M.metal, 0, 5.08, 0, 0.12, 0.06, 1.5);
      }
      for (const m of b.build(g)) m.castShadow = true;
      // destination blind: each tram shows its own cell of the sign atlas (see TramFleet)
      const sm = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 0.26), new THREE.MeshBasicMaterial({ map: tex.signs.texture, transparent: true }));
      sm.userData.sign = true;
      sm.rotation.y = out > 0 ? Math.PI / 2 : -Math.PI / 2;
      sm.position.set(endX + out * 0.075, 2.62, 0);
      g.add(sm);
      return g;
    };
    return { front: section(true), rear: section(false) };
  }

  /**
   * paths: the line's two tracks [out, back] in the direction of travel. stops: arc lengths of
   * the stops on each. at: where on the loop (out, then back) the tram starts, in metres.
   * signs: the sign atlas cells it shows on each track. A tram only moves; TramFleet draws them.
   */
  constructor({ paths, stops, at = 0, signs = null }) {
    this.signs = signs;
    this.secL = TRAM_SEC;
    this.gapL = TRAM_GAP;
    this.front = new THREE.Object3D();
    this.rear = new THREE.Object3D();
    this.paths = paths;
    this.stops = stops;
    this.track = at < paths[0].length ? 0 : 1;
    this.s = Math.max(this.secL * 2 + 2, at - (this.track ? paths[0].length : 0));
    this.v = 8;
    this.dwell = 0;
    this.nextStop = this.stops[this.track].find((s) => s > this.s) ?? Infinity;
    this.onBell = null;
    this.position = new THREE.Vector3();
    this.dir = [1, 0];
    this.visible = true;
    this.place();
  }

  placeSection(g, sFront) {
    const path = this.paths[this.track];
    const a = path.point(sFront), b = path.point(sFront - this.secL);
    g.position.set((a[0] + b[0]) / 2, 0.18, (a[1] + b[1]) / 2);
    g.rotation.y = Math.atan2(-(a[1] - b[1]), a[0] - b[0]);
  }

  place() {
    this.placeSection(this.front, this.s);
    this.placeSection(this.rear, this.s - this.secL - this.gapL);
    this.position.copy(this.front.position);
    this.dir = this.paths[this.track].tangent(this.s);
  }

  /** vMax: speed limit from the tram ahead on the same track. */
  update(dt, vMax = Infinity) {
    const path = this.paths[this.track];
    const toStop = this.nextStop - this.s;
    if (this.dwell > 0) {
      this.dwell -= dt;
      if (this.dwell <= 0) {
        this.v = 0.1;
        this.nextStop = this.stops[this.track].find((s) => s > this.s + 1) ?? Infinity;
        this.onBell?.(this.position);
      }
    } else if (toStop < 70) {
      const want = Math.sqrt(Math.max(0, 2 * 1.0 * toStop));
      this.v = Math.min(this.v + 0.9 * dt, Math.max(0.6, want));
      if (toStop < 0.4) { this.v = 0; this.dwell = TRAM_DWELL; }
    } else {
      this.v = Math.min(12, this.v + 0.9 * dt);
    }
    if (this.dwell <= 0) this.v = Math.min(this.v, vMax);
    this.s += this.v * dt;
    if (this.s > path.length) {
      // the far end of the line: switch to the other track and come back
      this.track = (this.track + 1) % this.paths.length;
      this.s = this.secL * 2 + 2;
      this.nextStop = this.stops[this.track].find((s) => s > this.s) ?? Infinity;
    }
    this.place();
  }
}

/** Distance from x, z to a path's track, up to 10 m (further is 10). Its segments are kept in a grid. */
const trackGrids = new WeakMap();
function nearTrack(P, x, z) {
  let g = trackGrids.get(P);
  if (!g) {
    g = new Map();
    for (let i = 0; i < P.pts.length - 1; i++) {
      const [ax, az] = P.pts[i], [bx, bz] = P.pts[i + 1];
      for (let cx = Math.floor(Math.min(ax, bx) / 10); cx <= Math.floor(Math.max(ax, bx) / 10); cx++) {
        for (let cz = Math.floor(Math.min(az, bz) / 10); cz <= Math.floor(Math.max(az, bz) / 10); cz++) {
          const k = cx + ',' + cz;
          if (!g.has(k)) g.set(k, []);
          g.get(k).push(i);
        }
      }
    }
    trackGrids.set(P, g);
  }
  let best = 10;
  const cx = Math.floor(x / 10), cz = Math.floor(z / 10);
  for (let i = -1; i <= 1; i++) {
    for (let j = -1; j <= 1; j++) {
      for (const k of g.get(cx + i + ',' + (cz + j)) ?? []) {
        const [ax, az] = P.pts[k], [bx, bz] = P.pts[k + 1];
        const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz || 1e-9;
        const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l2));
        best = Math.min(best, Math.hypot(x - ax - dx * t, z - az - dz * t));
      }
    }
  }
  return best;
}

/**
 * All the trams, drawn with one instanced mesh per part of a section, so any number of them
 * costs the same few draw calls. Where lines share a track, a tram slows down behind the one
 * ahead and waits 30 m back. Junctions (where tracks merge or cross) are passed one tram at a
 * time, first come first served; the others wait before them. Trams further than `hide` metres
 * from the viewer are not drawn: that is where they turn round.
 */
export class TramFleet {
  constructor(template, trams, hide = 1000) {
    this.trams = trams;
    this.hide = hide;
    this.group = new THREE.Group();
    this.parts = [];
    for (const key of ['front', 'rear']) {
      const g = template[key];
      g.updateMatrixWorld(true);
      g.traverse((o) => {
        if (!o.isMesh) return;
        const n = Math.max(1, trams.length);
        let geometry = o.geometry, material = o.material;
        if (o.userData.sign) {
          // the sign's UVs (0..1) are mapped into each tram's cell of the atlas
          geometry = geometry.clone();
          geometry.setAttribute('signCell', new THREE.InstancedBufferAttribute(new Float32Array(4 * n), 4).setUsage(THREE.DynamicDrawUsage));
          material = material.clone();
          material.onBeforeCompile = (sh) => {
            sh.vertexShader = sh.vertexShader
              .replace('#include <common>', '#include <common>\nattribute vec4 signCell;')
              .replace('#include <uv_vertex>', '#include <uv_vertex>\n\tvMapUv = mix( signCell.xy, signCell.zw, uv );');
          };
          material.customProgramCacheKey = () => 'tram-sign';
        }
        const mesh = new THREE.InstancedMesh(geometry, material, n);
        mesh.castShadow = o.castShadow;
        mesh.receiveShadow = o.receiveShadow;
        mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        mesh.boundingSphere = new THREE.Sphere(); // around the trams in sight, set every frame
        this.parts.push({ mesh, key, local: o.matrixWorld.clone() });
        this.group.add(mesh);
      });
    }
    this._m = new THREE.Matrix4();
    // Junctions: where the tracks of two lines meet, merging or crossing (both directions of a
    // line never do). Each path's conflict zone with another runs from where it comes within
    // CLEAR of the other's track (two trams side by side would touch) to where it is clear of it
    // again, or for a merge, to where the two become one track: from there on the trams follow
    // each other. Tracks that only run close beside each other, as mapped, don't count.
    const CLEAR = 3.0, ON = 0.8, tramL = 2 * TRAM_SEC + TRAM_GAP;
    const paths = [...new Set(trams.flatMap((t) => t.paths))];
    const zones = []; // { P, a, b, x, z }
    const zonesOn = (P, Q) => {
      const d = [];
      for (let s = 0; s <= P.length; s++) { const [x, z] = P.point(s); d.push(nearTrack(Q, x, z)); }
      for (let s = 0; s < d.length; s++) {
        if (d[s] >= CLEAR) continue;
        const a = s;
        while (s + 1 < d.length && d[s + 1] < CLEAR) s++;
        const b = s;
        if (a === 0) continue; // on the same track from the start: they only part here
        let m = a, on = -1;
        for (let k = a; k <= b; k++) {
          if (d[k] < d[m]) m = k;
          if (on < 0 && d[k] < ON) on = k;
        }
        if (d[m] > 1) continue; // close beside it, but never on it
        let merge = false;
        if (on >= 0 && b - on >= 30 && d.slice(on, on + 30).every((v) => v < ON)) {
          const [px, pz] = P.point(on), [tx, tz] = P.tangent(on), [ux, uz] = Q.tangent(Q.project(px, pz).s);
          merge = tx * ux + tz * uz > 0; // running the same way: they follow each other from here
        }
        const [x, z] = P.point(merge ? on : m);
        zones.push({ P, a, b: merge ? on : b, x, z });
      }
    };
    paths.forEach((P, i) => {
      for (const Q of paths.slice(i + 1)) {
        if (trams.some((t) => t.paths.includes(P) && t.paths.includes(Q))) continue;
        zonesOn(P, Q);
        zonesOn(Q, P);
      }
    });
    // zones close together are one junction, passed by one tram at a time; a tram waits before
    // its first zone there, and the one passing lets go once its tail is out of its last
    this.junctions = [];
    this.passages = new Map(); // path -> [{ J, enter, exit }]
    for (const zn of zones) {
      let J = this.junctions.find((J) => Math.hypot(J.x - zn.x, J.z - zn.z) < 60);
      if (!J) { J = { x: zn.x, z: zn.z, holder: null, queue: [] }; this.junctions.push(J); }
      const list = this.passages.get(zn.P) ?? [];
      let pass = list.find((p) => p.J === J);
      if (!pass) { pass = { J, enter: Infinity, exit: -Infinity }; list.push(pass); }
      pass.enter = Math.min(pass.enter, zn.a - 3);
      pass.exit = Math.max(pass.exit, zn.b + tramL + 2);
      this.passages.set(zn.P, list);
    }
  }

  update(dt, viewer) {
    const trams = this.trams;
    const inPassage = (t, J, slack) => {
      const pass = (this.passages.get(t.paths[t.track]) ?? []).find((p) => p.J === J);
      return pass && t.s >= pass.enter - slack && t.s <= pass.exit;
    };
    for (const J of this.junctions) {
      if (J.holder && !inPassage(J.holder, J, 0)) J.holder = null;
      J.queue = J.queue.filter((t) => inPassage(t, J, 80));
      // the one holding it, held up behind a tram that waits for it, hands it over (they share
      // the track there, so they pass one after the other)
      const b = J.holder?.blocker;
      if (b && J.queue.includes(b)) { J.queue.splice(J.queue.indexOf(b), 1); J.holder = b; }
    }
    trams.forEach((a, ia) => {
      let vMax = Infinity;
      a.blocker = null;
      trams.forEach((b, ib) => {
        if (a === b) return;
        const dx = b.position.x - a.position.x, dz = b.position.z - a.position.z;
        if (dx * dx + dz * dz > 100 * 100 || b.dir[0] * a.dir[0] + b.dir[1] * a.dir[1] < 0.3) return;
        // position is the middle of the front section, so compare it with a's own middle
        const q = a.paths[a.track].project(b.position.x, b.position.z);
        const ahead = q.s - (a.s - a.secL / 2);
        // within 2 m the order is not clear (where two routes start at nearly the same point):
        // then the later one in the list waits
        if (q.d < 1.5 && (Math.abs(ahead) < 2 ? ia > ib : ahead > 0)) {
          const v = Math.max(0, (ahead - 32) * 0.5);
          if (v < vMax) { vMax = v; a.blocker = b; }
        }
      });
      // junctions: hold it to pass; otherwise queue and stop before it
      for (const pass of this.passages.get(a.paths[a.track]) ?? []) {
        const { J, enter, exit } = pass;
        if (J.holder === a || a.s > exit || a.s < enter - 80) continue;
        if (a.s > enter) { J.holder ??= a; continue; } // already in it (as placed at the start)
        if (!J.queue.includes(a)) J.queue.push(a);
        if (!J.holder && J.queue[0] === a) { J.holder = J.queue.shift(); continue; }
        vMax = Math.min(vMax, Math.max(0, (enter - a.s) * 0.5));
      }
      a.update(dt, vMax);
      a.visible = Math.hypot(a.position.x - viewer.x, a.position.z - viewer.z) < this.hide;
    });
    // only the trams in sight are drawn, packed at the start of each instanced mesh
    const shown = trams.filter((t) => t.visible);
    const sphere = this.parts[0]?.mesh.boundingSphere;
    if (sphere && shown.length) {
      sphere.center.set(0, 0, 0);
      for (const t of shown) sphere.center.add(t.position);
      sphere.center.divideScalar(shown.length);
      sphere.radius = 16 + Math.max(...shown.map((t) => t.position.distanceTo(sphere.center)));
    }
    for (const { mesh, key, local } of this.parts) {
      mesh.visible = shown.length > 0;
      mesh.count = shown.length;
      mesh.boundingSphere.copy(sphere);
      const cells = mesh.geometry.attributes.signCell;
      shown.forEach((t, i) => {
        const sec = t[key];
        sec.updateMatrix();
        mesh.setMatrixAt(i, this._m.multiplyMatrices(sec.matrix, local));
        const c = t.signs?.[t.track];
        if (cells && c) cells.setXYZW(i, c.u0, c.v0, c.u1, c.v1);
      });
      mesh.instanceMatrix.needsUpdate = true;
      if (cells) cells.needsUpdate = true;
    }
  }
}

/** The stretch of a polyline around its point nearest the start, cut where it gets `reach` out. */
export function aroundStart(pts, reach) {
  let k = 0;
  pts.forEach((p, j) => { if (Math.hypot(p[0], p[1]) < Math.hypot(pts[k][0], pts[k][1])) k = j; });
  let a = k, b = k;
  while (a > 0 && Math.hypot(pts[a][0], pts[a][1]) < reach) a--;
  while (b < pts.length - 1 && Math.hypot(pts[b][0], pts[b][1]) < reach) b++;
  return pts.slice(a, b + 1);
}

/** Points of a path between arc lengths s0 and s1 (s0 > s1 runs backwards). */
function slicePath(P, s0, s1) {
  const lo = Math.min(s0, s1), hi = Math.max(s0, s1);
  const pts = [P.point(lo)];
  for (let i = 1; i < P.pts.length - 1; i++) if (P.cum[i] > lo && P.cum[i] < hi) pts.push(P.pts[i]);
  pts.push(P.point(hi));
  return s0 <= s1 ? pts : pts.reverse();
}

/**
 * The tram lines to run, as loops: for each line that passes within `near` metres of the
 * start point, a route out along one track and back along the other. Routes follow the track
 * on through junctions and end where they get `reach` metres from the start point, so the
 * trams turn round out of sight. Trams keep right. chains: track polylines from chainLines().
 */
export function tramLoops(chains, { near = 400, reach = 1300 } = {}) {
  const paths = chains.map((c) => new Path(c));
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1];

  // a track and everything that runs on from its ends at junctions, until it is far enough out
  function route(i) {
    let pts = chains[i].slice();
    for (const atEnd of [true, false]) {
      for (let n = 0; n < 8; n++) {
        const tip = atEnd ? pts[pts.length - 1] : pts[0], prev = atEnd ? pts[pts.length - 2] : pts[1];
        if (Math.hypot(tip[0], tip[1]) > reach) break;
        const l = Math.hypot(tip[0] - prev[0], tip[1] - prev[1]) || 1;
        const out = [(tip[0] - prev[0]) / l, (tip[1] - prev[1]) / l];
        let best = null, bestLen = 5;
        for (const P of paths) {
          const q = P.project(tip[0], tip[1]);
          if (q.d > 1) continue;
          const d = dot(P.tangent(q.s), out);
          if (Math.abs(d) < 0.9) continue;
          const len = d > 0 ? P.length - q.s : q.s;
          if (len > bestLen) { bestLen = len; best = d > 0 ? slicePath(P, q.s, P.length) : slicePath(P, q.s, 0); }
        }
        if (!best) break;
        pts = atEnd ? pts.concat(best.slice(1)) : best.reverse().concat(pts.slice(1));
      }
    }
    return aroundStart(pts, reach);
  }

  const loops = [];
  const onLoop = (x, z) => loops.some(({ out, back }) => out.project(x, z).d < 6 || back.project(x, z).d < 6);
  const seeds = paths.map((P, i) => ({ i, q: P.project(0, 0) })).filter((o) => o.q.d < near).sort((a, b) => a.q.d - b.q.d);
  for (const { i, q } of seeds) {
    const A = paths[i], p = A.point(q.s), t = A.tangent(q.s);
    if (onLoop(p[0], p[1])) continue;
    // the other track runs alongside, a few metres to one side
    let other = null;
    paths.forEach((P, j) => {
      if (j === i) return;
      const r = P.project(p[0], p[1]);
      if (r.d > 1.5 && r.d < 7 && Math.abs(dot(P.tangent(r.s), t)) > 0.9 && (!other || r.d < other.d)) other = { j, d: r.d, p: P.point(r.s) };
    });
    let out = new Path(route(i));
    let back = other ? new Path(route(other.j)) : new Path(route(i).reverse());
    // keep right: the oncoming track must be on the left
    if (other) {
      const right = [-t[1], t[0]];
      if (dot([other.p[0] - p[0], other.p[1] - p[1]], right) > 0) out = new Path(out.pts.slice().reverse());
      const to = out.tangent(out.project(p[0], p[1]).s), r = back.project(other.p[0], other.p[1]);
      if (dot(back.tangent(r.s), to) > 0) back = new Path(back.pts.slice().reverse());
    }
    loops.push({ out, back, single: !other, near: q.d });
  }
  return loops;
}

/**
 * Arc lengths where a tram on each path stops: one per station, at the stop node nearest the
 * track (stations have a node per direction and often one for the platform).
 */
export function tramStops(paths, nodes) {
  return paths.map((P) => {
    const qs = nodes.map(([x, z]) => P.project(x, z)).filter((q) => q.d < 4.5).sort((a, b) => a.s - b.s);
    const stations = [];
    for (const q of qs) {
      const last = stations[stations.length - 1];
      if (last && q.s - last.s0 < 60) { if (q.d < last.q.d) last.q = q; } else stations.push({ s0: q.s, q });
    }
    return stations.map((st) => st.q.s);
  });
}
