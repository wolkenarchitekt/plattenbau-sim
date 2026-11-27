import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { Rng, clamp } from './util.js';
import { GeoBatch } from './geobatch.js';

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

export class Fleet {
  constructor(tex) {
    this.tex = tex;
    this.cars = []; // { type, x, y, z, ry, color, moving }
    this.models = {};
    for (const [k, s] of Object.entries(CAR_SPECS)) this.models[k] = buildCar(s);
    this.rng = new Rng(77);
  }

  add(type, x, z, ry, { color = null, moving = false, y = 0.02 } = {}) {
    const spec = CAR_SPECS[type];
    const car = { type, x, y, z, ry, color: new THREE.Color(color ?? this.rng.pick(spec.colors)), moving, plate: this.rng.int(0, 63), L: spec.L, W: spec.W };
    this.cars.push(car);
    return car;
  }

  randomType() { return this.rng.weighted([[0.6, 'trabant'], [0.22, 'wartburg'], [0.18, 'lada']]); }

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

/** Tatra KT4D two-section tram in BVB cream and red, articulated so it bends through curves. */
export class Tram {
  constructor(M, tex, { paths, stops, sign }) {
    this.group = new THREE.Group();
    this.secL = 9.4;
    this.gapL = 0.7;
    const cream = [0.93, 0.88, 0.72], red = [0.72, 0.2, 0.1];
    const Wd = 2.18, secL = this.secL;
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
      b.box(M.dark, -out * (secL / 2 + this.gapL / 4), 1.7, 0, this.gapL / 2, 2.6, Wd - 0.2);
      if (front) {
        b.box(M.metal, 0, 3.25, 0, 1.6, 0.12, 1.2);
        b.place(M.metal, new THREE.BoxGeometry(0.05, 1.6, 0.05), -0.35, 4.3, 0, 0, 0, 0.55);
        b.place(M.metal, new THREE.BoxGeometry(0.05, 1.6, 0.05), 0.35, 4.3, 0, 0, 0, -0.55);
        b.box(M.metal, 0, 5.08, 0, 0.12, 0.06, 1.5);
      }
      for (const m of b.build(g)) m.castShadow = true;
      const sg = new THREE.PlaneGeometry(1.5, 0.26);
      const uv = sg.attributes.uv;
      for (let i = 0; i < uv.count; i++) uv.setXY(i, sign.u0 + uv.getX(i) * (sign.u1 - sign.u0), sign.v0 + uv.getY(i) * (sign.v1 - sign.v0));
      const sm = new THREE.Mesh(sg, new THREE.MeshBasicMaterial({ map: tex.signs.texture, transparent: true }));
      sm.rotation.y = out > 0 ? Math.PI / 2 : -Math.PI / 2;
      sm.position.set(endX + out * 0.075, 2.62, 0);
      g.add(sm);
      this.group.add(g);
      return g;
    };
    this.front = section(true);
    this.rear = section(false);
    this.paths = paths;
    this.stops = paths.map((p) => stops.map(([x, z]) => p.project(x, z)).filter((q) => q.d < 4.5).map((q) => q.s).sort((a, b) => a - b));
    this.track = 0;
    const p0 = paths[0];
    this.s = p0.length * 0.45;
    this.v = 0;
    this.dwell = 0;
    this.nextStop = this.stops[0].find((s) => s > this.s) ?? Infinity;
    this.onBell = null;
    this.position = new THREE.Vector3();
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
  }

  update(dt) {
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
      if (toStop < 0.4) { this.v = 0; this.dwell = 18; }
    } else {
      this.v = Math.min(12, this.v + 0.9 * dt);
    }
    this.s += this.v * dt;
    if (this.s > path.length) {
      // switch to the other track and come back
      this.track = (this.track + 1) % this.paths.length;
      this.s = this.secL * 2 + 2;
      this.nextStop = this.stops[this.track].find((s) => s > this.s) ?? Infinity;
    }
    this.place();
  }
}
