import * as THREE from 'three';
import { Rng } from './util.js';
import { Path } from './geo.js';
import { CARS, carMaterial, carModel } from './cars.js';
import { BOGIE_X, CAR_LEN } from './tatra.js';

// --------------------------------------------------------------------------------- fleet

const _pm = new THREE.Matrix4();
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _p = new THREE.Vector3(), _s = new THREE.Vector3(1, 1, 1), _y = new THREE.Vector3(0, 1, 0);
const COATS = ['#3d4a5c', '#6b3f33', '#8fa3b8', '#4f5a3e', '#8a7a5c', '#2e2e33', '#7d2f3a'].map((c) => new THREE.Color(c));

const ERAS = ['1984', 'today'];
const TYPES = Object.keys(CARS);
const SHARES = Object.fromEntries(ERAS.map((e) => [e, TYPES.filter((t) => CARS[t].era === e).map((t) => [CARS[t].share, t])]));

// materials shared by every fleet (the parked cars are rebuilt as you move)
let sharedMats = null;
function carMaterials(tex) {
  if (!sharedMats) {
    const shared = (m) => { m.userData.shared = true; return m; };
    sharedMats = {
      parked: carMaterial(), moving: carMaterial(), // only moving cars have their lights on
      glass: shared(new THREE.MeshStandardMaterial({ color: 0x141b1e, roughness: 0.04, metalness: 0.1, transparent: true, opacity: 0.5, depthWrite: false, envMapIntensity: 1.4 })),
      plates: {},
    };
    for (const era of ERAS) {
      const m = shared(new THREE.MeshStandardMaterial({ map: tex.plates[era], roughness: 0.5 }));
      m.onBeforeCompile = (sh) => {
        sh.vertexShader = sh.vertexShader
          .replace('#include <common>', '#include <common>\nattribute float aPlate;')
          .replace('#include <uv_vertex>', '#include <uv_vertex>\n vMapUv = (uv + vec2(mod(aPlate, 4.0), 15.0 - floor(aPlate / 4.0))) * vec2(0.25, 1.0 / 16.0);');
      };
      m.customProgramCacheKey = () => 'car-plate';
      sharedMats.plates[era] = m;
    }
  }
  return sharedMats;
}

/**
 * Cars, parked or moving. Each place has a car of either period, and setEra() says which is
 * shown. Drawn with a few instanced meshes: the full model for the cars within `near` metres of
 * the viewer, a simple one beyond.
 */
export class Fleet {
  constructor(tex, { moving = false, near = 60, era = 'today' } = {}) {
    Object.assign(this, { tex, moving, near, era });
    this.cars = []; // { x, y, z, ry, looks } and what they look like now: { type, color, plate, L, W }
    this.rng = new Rng(77);
    this.at = new THREE.Vector3(); // the viewer, as the cars were last sorted
  }

  /** rng: for model, colour and number plate, so a car is the same each time it is built. */
  add(x, z, ry, { y = 0.02, rng = this.rng } = {}) {
    const looks = {};
    for (const era of ERAS) {
      const type = rng.weighted(SHARES[era]), spec = CARS[type];
      looks[era] = { type, L: spec.L, W: spec.W, color: new THREE.Color(rng.pick(spec.colors)), plate: rng.int(0, 63), coat: rng.pick(COATS) };
    }
    const car = { x, y, z, ry, looks, ...looks[this.era] };
    this.cars.push(car);
    return car;
  }

  build(scene) {
    const mats = carMaterials(this.tex), body = this.moving ? mats.moving : mats.parked;
    const mesh = (geo, mat, n, { cast = true, color = false } = {}) => {
      const m = new THREE.InstancedMesh(geo, mat, n);
      if (color) m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(n * 3).fill(1), 3);
      m.castShadow = cast; m.receiveShadow = true; m.frustumCulled = false; m.count = 0;
      if (this.moving) { m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); m.instanceColor?.setUsage(THREE.DynamicDrawUsage); }
      scene.add(m);
      return m;
    };
    this.meshes = {};
    for (const type of TYPES) {
      const n = this.cars.filter((c) => c.looks[CARS[type].era].type === type).length;
      if (!n) continue;
      const { near, far } = carModel(type);
      this.meshes[type] = { near: mesh(near.body, body, n, { color: true }), far: mesh(far.body, body, n, { color: true }), glass: mesh(near.glass, mats.glass, n, { cast: false }) };
      if (this.moving) this.meshes[type].driver = mesh(near.driver, mats.parked, n, { cast: false, color: true });
    }
    const pg = new THREE.PlaneGeometry(0.52, 0.11).rotateY(Math.PI / 2);
    pg.setAttribute('aPlate', new THREE.InstancedBufferAttribute(new Float32Array(this.cars.length * 2), 1));
    this.plates = mesh(pg, mats.plates[this.era], this.cars.length * 2, { cast: false });
    this.sort();
  }

  /** Show the cars of 1984 or of today. */
  setEra(era) {
    if (era === this.era) return;
    this.era = era;
    for (const c of this.cars) Object.assign(c, c.looks[era]);
    if (!this.meshes) return;
    this.plates.material = carMaterials(this.tex).plates[era];
    this.sort();
  }

  /** Parked cars only change when the viewer has moved. */
  update(viewer) {
    if (!this.meshes || (!this.moving && this.at.distanceToSquared(viewer) < 9)) return;
    this.at.copy(viewer);
    this.sort();
  }

  sort() {
    const all = Object.values(this.meshes).flatMap((o) => Object.values(o)).concat(this.plates);
    for (const m of all) m.count = 0;
    const put = (m, color) => { const i = m.count++; m.setMatrixAt(i, _m); if (color) m.setColorAt(i, color); };
    const aPlate = this.plates.geometry.attributes.aPlate;
    for (const c of this.cars) {
      const o = this.meshes[c.type], d = Math.hypot(c.x - this.at.x, c.y - this.at.y, c.z - this.at.z);
      _m.compose(_p.set(c.x, c.y, c.z), _q.setFromAxisAngle(_y, c.ry), _s);
      if (d < this.near) {
        put(o.near, c.color); put(o.glass);
        if (o.driver) put(o.driver, c.coat);
      } else put(o.far, c.color);
      if (d > this.near * 2.5) continue; // too small to see
      carModel(c.type).plates.forEach((lp, k) => {
        aPlate.setX(this.plates.count, c.plate);
        this.plates.setMatrixAt(this.plates.count++, _pm.makeRotationY(k * Math.PI).setPosition(lp).premultiply(_m));
      });
    }
    for (const m of all) {
      m.visible = m.count > 0;
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
    }
    aPlate.needsUpdate = true;
  }

  /** Head and tail lights of the moving cars, 0 by day to 1 at night. */
  setLamps(lamps) { if (this.moving) carMaterials(this.tex).moving.emissiveIntensity = lamps * 2.2; }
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
        const car = fleet.add(0, 0, 0);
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

const TRAM_LEN = 2 * CAR_LEN; // motor car and trailer
const BOGIE_HIDE = 250, INTERIOR_HIDE = 450; // metres from the viewer
const TRAM_DWELL = 18; // seconds at a stop
const RAIL_TOP = 0.19; // as built by track() in roads.js

/** A Tatra T6A2 motor car pulling a B6A2 trailer (modelled in tatra.js). */
export class Tram {
  /**
   * paths: the line's two tracks [out, back] in the direction of travel. stops: arc lengths of
   * the stops on each. at: where on the loop (out, then back) the tram starts, in metres.
   * signs: the sign atlas cells it shows on each track. A tram only moves; TramFleet draws them.
   */
  constructor({ paths, stops, at = 0, signs = null }) {
    this.signs = signs;
    // what TramFleet draws: the cars and their bogies, by the part of the model they show
    this.units = { motor: [new THREE.Object3D()], trailer: [new THREE.Object3D()], bogie: Array.from({ length: 4 }, () => new THREE.Object3D()) };
    this.paths = paths;
    this.stops = stops;
    this.track = at < paths[0].length ? 0 : 1;
    this.s = Math.max(TRAM_LEN + 2, at - (this.track ? paths[0].length : 0));
    this.v = 8;
    this.dwell = 0;
    this.nextStop = this.stops[this.track].find((s) => s > this.s) ?? Infinity;
    this.onBell = null;
    this.position = new THREE.Vector3();
    this.dir = [1, 0];
    this.visible = true;
    this.place();
  }

  /** Put g on the track between two points of it, the front one first. */
  placeBetween(g, s1, s0) {
    const path = this.paths[this.track];
    const a = path.point(s1), b = path.point(s0);
    g.position.set((a[0] + b[0]) / 2, RAIL_TOP, (a[1] + b[1]) / 2);
    g.rotation.y = Math.atan2(-(a[1] - b[1]), a[0] - b[0]);
  }

  /** s is where the front coupler is. The cars rest on their bogies, so their ends swing out in curves. */
  place() {
    const { motor, trailer, bogie } = this.units;
    [motor[0], trailer[0]].forEach((car, i) => {
      const mid = this.s - CAR_LEN * (i + 0.5);
      this.placeBetween(car, mid + BOGIE_X, mid - BOGIE_X);
      this.placeBetween(bogie[i * 2], mid + BOGIE_X + 0.95, mid + BOGIE_X - 0.95);
      this.placeBetween(bogie[i * 2 + 1], mid - BOGIE_X + 0.95, mid - BOGIE_X - 0.95);
    });
    this.position.copy(motor[0].position);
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
      this.s = TRAM_LEN + 2;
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
 * All the trams, drawn with one instanced mesh per part of a car, so any number of them
 * costs the same few draw calls. Where lines share a track, a tram slows down behind the one
 * ahead and waits a dozen metres behind it. Junctions (where tracks merge or cross) are passed
 * one tram at a time, first come first served; the others wait before them. Trams further than
 * `hide` metres from the viewer are not drawn: that is where they turn round. The bogies and the
 * interior, only a few pixels by then, already go at BOGIE_HIDE and INTERIOR_HIDE.
 */
export class TramFleet {
  constructor(template, trams, hide = 1000) {
    this.trams = trams;
    this.hide = hide;
    this.group = new THREE.Group();
    this.parts = [];
    for (const key of ['motor', 'trailer', 'bogie']) {
      const g = template[key];
      g.updateMatrixWorld(true);
      g.traverse((o) => {
        if (!o.isMesh) return;
        const n = Math.max(1, trams.length) * (trams[0]?.units[key].length ?? 1);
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
        const reach = key === 'bogie' ? BOGIE_HIDE : o.material.name === 'tramInterior' ? INTERIOR_HIDE : Infinity;
        this.parts.push({ mesh, key, reach, local: o.matrixWorld.clone() });
        this.group.add(mesh);
      });
    }
    this._m = new THREE.Matrix4();
    // Junctions: where the tracks of two lines meet, merging or crossing (both directions of a
    // line never do). Each path's conflict zone with another runs from where it comes within
    // CLEAR of the other's track (two trams side by side would touch) to where it is clear of it
    // again, or for a merge, to where the two become one track: from there on the trams follow
    // each other. Tracks that only run close beside each other, as mapped, don't count.
    const CLEAR = 3.0, ON = 0.8, tramL = TRAM_LEN;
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
        // position is the middle of the motor car, so compare it with a's own middle
        const q = a.paths[a.track].project(b.position.x, b.position.z);
        const ahead = q.s - (a.s - CAR_LEN / 2);
        // within 2 m the order is not clear (where two routes start at nearly the same point):
        // then the later one in the list waits
        if (q.d < 1.5 && (Math.abs(ahead) < 2 ? ia > ib : ahead > 0)) {
          const v = Math.max(0, (ahead - TRAM_LEN - 12) * 0.5);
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
      a.distance = Math.hypot(a.position.x - viewer.x, a.position.z - viewer.z);
      a.visible = a.distance < this.hide;
    });
    // only the trams in sight are drawn, packed at the start of each instanced mesh
    const shown = trams.filter((t) => t.visible);
    const sphere = this.parts[0]?.mesh.boundingSphere;
    if (sphere && shown.length) {
      sphere.center.set(0, 0, 0);
      for (const t of shown) sphere.center.add(t.position);
      sphere.center.divideScalar(shown.length);
      sphere.radius = CAR_LEN * 1.5 + 3 + Math.max(...shown.map((t) => t.position.distanceTo(sphere.center)));
    }
    for (const { mesh, key, reach, local } of this.parts) {
      mesh.visible = shown.length > 0;
      mesh.boundingSphere.copy(sphere);
      const cells = mesh.geometry.attributes.signCell;
      let i = 0;
      for (const t of shown) {
        if (t.distance > reach) continue;
        const c = t.signs?.[t.track];
        for (const unit of t.units[key]) {
          unit.updateMatrix();
          mesh.setMatrixAt(i, this._m.multiplyMatrices(unit.matrix, local));
          if (cells && c) cells.setXYZW(i, c.u0, c.v0, c.u1, c.v1);
          i++;
        }
      }
      mesh.count = i;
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
