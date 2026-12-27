import * as THREE from 'three';
import { GeoBatch } from './geobatch.js';

// ČKD Tatra T6A2 motor car with a B6A2 trailer, as delivered to Berlin from 1988. Dimensions
// from the type sheet: 15.342 m over couplers, 14.5 m body, 2.20 m wide, 3.11 m high, floor at
// 0.90 m, bogie centres 6.70 m, bogie wheelbase 1.90 m; the rest is measured from photos.
//
// Model space: x forward, y up from the rail head, z to the right (the door side). The body is a
// shell of thin panels standing on an eight-sided plan (parallel sides, tapered ends), with real
// window openings, so you look through the glass at the seats.

export const CAR_LEN = 15.342; // over couplers: the distance between the cars' middles
export const BOGIE_X = 3.35; // bogie centres, from the middle of the car

const HW = 1.1; // half the body width
const SIDE = 6.0; // the parallel sides end here, the ends taper from here on
const NOSE = 7.25; // half the body length
const NOSE_HW = 0.85; // half width of the front at the waist
const WAIST = 1.54, HEAD = 2.82, EAVES = 2.92, ROOF = 3.11; // heights
const AXLE = 0.95, WHEEL_R = 0.35, GAUGE = 0.7175 + 0.035;
const WIRE = 5.4; // contact wire above the rail head
const DOORS = [5.3, 0, -5.3], DOOR_HW = 0.65;

const rgb = (hex) => new THREE.Color(hex).toArray();
const BLACK = [0.012, 0.012, 0.013], UNDER = [0.03, 0.029, 0.028], STEEL = [0.3, 0.3, 0.29];

/** The two Berlin liveries: as delivered to the BVB, and BVG yellow after the modernisation. */
const LIVERIES = {
  1984: {
    lower: rgb('#e8661c'), upper: rgb('#efe3c0'), line: BLACK, roof: rgb('#cfc6ab'), door: rgb('#e8661c'),
    skirt: rgb('#2b2927'), stripe: rgb('#efe3c0'), stripeTop: 0.73, skirtIn: 0.05, leaves: 4,
    seat: rgb('#8a3a22'), pole: rgb('#b9b7ae'), lamps: 'round', pantograph: 'scissor', arms: rgb('#b8321a'),
  },
  today: {
    lower: rgb('#f2b705'), upper: rgb('#f2b705'), line: null, roof: rgb('#e4e4df'), door: rgb('#f2b705'),
    skirt: rgb('#55585c'), stripe: rgb('#55585c'), stripeTop: 0.72, skirtIn: 0.0, leaves: 2,
    seat: rgb('#23406e'), pole: rgb('#f2b705'), lamps: 'square', pantograph: 'single', arms: rgb('#3a3c3e'),
  },
};

// ------------------------------------------------------------------------------- shape helpers

/** Outline through the points with rounded corners. */
export function rounded(pts, r, Kind = THREE.Shape) {
  const s = new Kind(), n = pts.length;
  pts.forEach((p, i) => {
    const a = pts[(i + n - 1) % n], b = pts[(i + 1) % n];
    const la = Math.hypot(a[0] - p[0], a[1] - p[1]), lb = Math.hypot(b[0] - p[0], b[1] - p[1]);
    const k = Math.min(r, la / 2, lb / 2);
    const p0 = [p[0] + ((a[0] - p[0]) / la) * k, p[1] + ((a[1] - p[1]) / la) * k];
    const p1 = [p[0] + ((b[0] - p[0]) / lb) * k, p[1] + ((b[1] - p[1]) / lb) * k];
    if (i) s.lineTo(...p0); else s.moveTo(...p0);
    s.quadraticCurveTo(p[0], p[1], p1[0], p1[1]);
  });
  s.closePath();
  return s;
}

const poly = (pts) => { const s = new THREE.Shape(); pts.forEach((p, i) => (i ? s.lineTo(...p) : s.moveTo(...p))); s.closePath(); return s; };
const rect = (u0, v0, u1, v1) => [[u0, v0], [u1, v0], [u1, v1], [u0, v1]];

/** A convex outline (counter-clockwise) moved inwards by d. */
export function inset(pts, d) {
  const n = pts.length;
  const lines = pts.map((p, i) => {
    const q = pts[(i + 1) % n], l = Math.hypot(q[0] - p[0], q[1] - p[1]);
    const dir = [(q[0] - p[0]) / l, (q[1] - p[1]) / l];
    return { p: [p[0] - dir[1] * d, p[1] + dir[0] * d], dir };
  });
  return pts.map((_, i) => {
    const A = lines[(i + n - 1) % n], B = lines[i];
    const t = ((B.p[0] - A.p[0]) * B.dir[1] - (B.p[1] - A.p[1]) * B.dir[0]) / (A.dir[0] * B.dir[1] - A.dir[1] * B.dir[0]);
    return [A.p[0] + A.dir[0] * t, A.p[1] + A.dir[1] * t];
  });
}

/** A plane to put panels on: origin, u and v axes, and the outward normal u × v. */
class Face {
  constructor(o, u, v = [0, 1, 0]) {
    this.o = new THREE.Vector3(...o);
    this.u = new THREE.Vector3(...u).normalize();
    this.v = new THREE.Vector3(...v).normalize();
    this.n = new THREE.Vector3().crossVectors(this.u, this.v);
  }
  /** Placement for geometry in u, v, n coordinates, moved out by `out`. */
  matrix(out = 0) {
    return new THREE.Matrix4().makeBasis(this.u, this.v, this.n).setPosition(this.o.clone().addScaledVector(this.n, out));
  }
}

class Builder {
  constructor(M) { this.M = M; this.b = new GeoBatch(); }

  /** A sheet with holes, `t` thick, its outer side `out` in front of the face. */
  sheet(mat, face, outline, color, { holes = [], t = 0.04, out = 0 } = {}) {
    const s = outline instanceof THREE.Shape ? outline : poly(outline);
    s.holes.push(...holes);
    const g = new THREE.ExtrudeGeometry(s, { depth: t, bevelEnabled: false, curveSegments: 3 });
    this.b.add(mat, g, face.matrix(out - t), { color });
  }

  flat(mat, face, outline, color, { holes = [], out = 0 } = {}) {
    const s = outline instanceof THREE.Shape ? outline : poly(outline);
    s.holes.push(...holes);
    this.b.add(mat, new THREE.ShapeGeometry(s, 3), face.matrix(out), { color });
  }

  /** The pane and its black rubber seal, set back into an opening. */
  pane(face, pts, r) {
    this.flat(this.M.plastic, face, rounded(pts, r), BLACK, { holes: [rounded(inset(pts, 0.03), r * 0.8, THREE.Path)], out: -0.008 });
    this.flat(this.M.tramGlass, face, rounded(pts, r), [1, 1, 1], { out: -0.014 });
  }

  box(mat, x, y, z, sx, sy, sz, color, opts) { this.b.box(mat, x, y, z, sx, sy, sz, { color, ...opts }); }

  /** Box lying on a face, centred at u, v, `t` thick and standing out of it. */
  plate(mat, face, u, v, su, sv, t, color) {
    this.b.add(mat, new THREE.BoxGeometry(su, sv, t).translate(u, v, t / 2), face.matrix(), { color });
  }

  /** Round bar between two points. */
  bar(mat, a, b, r, color, seg = 5) {
    const A = new THREE.Vector3(...a), d = new THREE.Vector3(...b).sub(A), l = d.length();
    const g = new THREE.CylinderGeometry(r, r, l, seg).translate(0, l / 2, 0);
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
    this.b.add(mat, g, new THREE.Matrix4().compose(A, q, new THREE.Vector3(1, 1, 1)), { color });
  }

  /** Solid lofted over a convex plan (x, z) that shrinks from ring to ring: [[y, inset], ...]. */
  loft(mat, plan, rings, color) {
    const n = plan.length, at = rings.map(([y, d]) => (d ? inset(plan, d) : plan).map(([x, z]) => [x, y, z]));
    const pos = [], idx = [];
    for (let e = 0; e < n; e++) {
      const base = pos.length / 3; // smooth up the side, sharp at the corners of the plan
      for (const ring of at) pos.push(...ring[e], ...ring[(e + 1) % n]);
      for (let k = 0; k < rings.length - 1; k++) {
        const a = base + k * 2;
        idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
      }
    }
    const top = at[at.length - 1], base = pos.length / 3;
    for (const p of top) pos.push(...p);
    for (let i = 1; i < n - 1; i++) idx.push(base, base + i + 1, base + i);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    this.b.add(mat, g, new THREE.Matrix4(), { color });
  }
}

// ------------------------------------------------------------------------------------- the car

/** How far the windscreen's top edge lies behind its foot: more at the front than at the back. */
const RAKE = { front: 0.36, rear: 0.2 };
/** Half width of the tapered ends at x (the taper's planes run on up past the raked screen). */
const halfAt = (x) => HW - ((HW - NOSE_HW) * (x - SIDE)) / (NOSE - SIDE);

/** The flat faces of the body, right side first, then round the front, left side and back. */
function faces() {
  const taperU = [NOSE - SIDE, 0, NOSE_HW - HW];
  const end = (out, rake) => {
    const h = EAVES - WAIST;
    const u = [0, 0, -out];
    return {
      out, top: NOSE - rake, slant: Math.hypot(rake, h),
      lower: new Face([out * NOSE, 0, 0], u),
      screen: new Face([out * NOSE, WAIST, 0], u, [-out * rake, h, 0]),
      // right and left taper, each with u running from the parallel side to the nose or back
      tapers: [1, -1].map((side) => {
        const dir = [out * taperU[0], 0, side * taperU[2]];
        const forward = side * out > 0;
        const o = forward ? [out * SIDE, 0, side * HW] : [out * NOSE, 0, side * NOSE_HW];
        return { side, forward, face: new Face(o, forward ? dir : dir.map((v) => -v)) };
      }),
    };
  };
  return {
    right: new Face([0, 0, HW], [1, 0, 0]), left: new Face([0, 0, -HW], [-1, 0, 0]),
    ends: [end(1, RAKE.front), end(-1, RAKE.rear)],
  };
}

const TAPER = Math.hypot(NOSE - SIDE, HW - NOSE_HW);

function bodyShell(B, L) {
  const { M } = B, F = faces(), body = M.plastic;
  // horizontal bands of a wall from u0 to u1, up to the waist
  const lowerBands = (face, u0, u1) => {
    B.sheet(body, face, rect(u0, L.stripeTop, u1, WAIST), L.lower);
    B.sheet(body, face, rect(u0, 0.6, u1, L.stripeTop), L.stripe, { out: 0.012, t: 0.05 });
    if (L.line) B.sheet(body, face, rect(u0, WAIST - 0.035, u1, WAIST), L.line, { out: 0.006, t: 0.01 });
  };

  // the sides: bays of windows between the doors (right), and in the same rhythm on the left
  const win = (u0, u1) => rect(u0, 1.66, u1, 2.74);
  const windows = (face, list) => {
    for (const w of list) {
      B.pane(face, w, 0.09);
      const [u0, u1] = [w[0][0], w[1][0]];
      if (u1 - u0 > 1.2) B.plate(body, face, (u0 + u1) / 2, 2.42, u1 - u0 - 0.04, 0.03, 0.004, BLACK); // tilting upper pane
    }
  };
  for (const s of [1, -1]) {
    const a = DOOR_HW, b = 5.3 - DOOR_HW, m = (a + b) / 2;
    const list = [win(a + 0.09, m - 0.05), win(m + 0.05, b - 0.09)].map((w) => (s > 0 ? w : rect(-w[1][0], w[0][1], -w[0][0], w[2][1])));
    const [u0, u1] = s > 0 ? [a, b] : [-b, -a];
    B.sheet(body, F.right, rect(u0, WAIST, u1, HEAD), L.upper, { holes: list.map((w) => rounded(w, 0.09, THREE.Path)) });
    windows(F.right, list);
    lowerBands(F.right, u0, u1);
    B.sheet(body, F.right, s > 0 ? rect(5.95, WAIST, SIDE, HEAD) : rect(-SIDE, WAIST, -5.95, HEAD), L.upper);
    lowerBands(F.right, ...(s > 0 ? [5.95, SIDE] : [-SIDE, -5.95]));
  }
  {
    const edges = [-5.95, -4.7, -2.7, -0.7, 0.7, 2.7, 4.7, 5.95];
    const list = edges.slice(1).map((e, i) => win(edges[i] + 0.05, e - 0.05));
    B.sheet(body, F.left, rect(-SIDE, WAIST, SIDE, HEAD), L.upper, { holes: list.map((w) => rounded(w, 0.09, THREE.Path)) });
    windows(F.left, list);
    lowerBands(F.left, -SIDE, SIDE);
    for (const u of [-3.2, 3.6]) for (let k = 0; k < 6; k++) B.plate(body, F.left, u, 0.92 + k * 0.045, 0.24, 0.018, 0.006, UNDER); // vents
  }
  for (const f of [F.right, F.left]) B.sheet(body, f, rect(-SIDE, HEAD, SIDE, EAVES), L.upper);

  // skirts, open around the bogies; none under the doors, which reach down to the step
  const cut = 1.42;
  for (const f of [F.right, F.left]) {
    for (const [u0, u1] of [[-SIDE, -BOGIE_X - cut], [-BOGIE_X + cut, BOGIE_X - cut], [BOGIE_X + cut, SIDE]]) {
      const parts = f === F.left ? [[u0, u1]] : u0 < -5 ? [[-SIDE, -5.95]] : u0 > 4 ? [[5.95, SIDE]] : [[u0, -DOOR_HW], [DOOR_HW, u1]];
      for (const [p, q] of parts) B.sheet(body, f, poly([[p, 0.36], [q, 0.36], [q, 0.6], [p, 0.6]]), L.skirt, { out: -L.skirtIn });
    }
  }

  // folding doors, set back a little, with a tall window in every leaf
  for (const x of DOORS) {
    const n = L.leaves, w = (2 * DOOR_HW) / n;
    for (let i = 0; i < n; i++) {
      const u0 = x - DOOR_HW + i * w, m = n === 4 ? 0.055 : 0.13;
      const hole = rect(u0 + m, 1.22, u0 + w - m, 2.68);
      B.sheet(body, F.right, rect(u0 + 0.006, 0.4, u0 + w - 0.006, HEAD - 0.01), L.door, { holes: [rounded(hole, 0.07, THREE.Path)], out: -0.035, t: 0.03 });
      B.flat(M.tramGlass, F.right, rounded(hole, 0.07), [1, 1, 1], { out: -0.05 });
      B.flat(body, F.right, rounded(hole, 0.07), BLACK, { holes: [rounded(inset(hole, 0.022), 0.05, THREE.Path)], out: -0.034 });
    }
    B.box(body, x, 0.38, HW - 0.12, 2 * DOOR_HW, 0.04, 0.2, STEEL); // step edge
    B.plate(body, F.right, x + DOOR_HW - 0.03, 1.02, 0.035, 0.3, 0.012, BLACK);
  }

  // the tapered ends with their raked screens
  for (const E of F.ends) {
    const topU = (TAPER * (E.top - SIDE)) / (NOSE - SIDE);
    for (const { side, forward, face } of E.tapers) {
      const flip = (pts) => (forward ? pts : pts.map(([u, v]) => [TAPER - u, v]).reverse());
      const at = (v) => TAPER + ((topU - TAPER) * (v - WAIST)) / (EAVES - WAIST);
      const hole = flip([[0.1, 1.64], [at(1.64) - 0.1, 1.64], [at(2.76) - 0.1, 2.76], [0.1, 2.76]]);
      B.sheet(body, face, flip([[0, WAIST], [TAPER, WAIST], [topU, EAVES], [0, EAVES]]), L.upper, { holes: [rounded(hole, 0.13, THREE.Path)] });
      B.pane(face, hole, 0.13);
      lowerBands(face, 0, TAPER);
      B.sheet(body, face, rect(0, 0.36, TAPER, 0.6), L.skirt, { out: -L.skirtIn });
      const mid = (u) => (forward ? u : TAPER - u);
      B.plate(M.tramLight, face, mid(TAPER - 0.14), 1.0, 0.07, 0.13, 0.03, [0.75, 0.26, 0.02]); // indicator
      if (L.lamps === 'square' && E.out > 0) B.plate(body, face, mid(0.45), 1.35, 0.13, 0.17, 0.004, [0.85, 0.85, 0.83]); // the Berlin bear's plate
    }
    // front or back: panel below the waist, bumper, screen
    B.sheet(body, E.lower, rect(-NOSE_HW, L.stripeTop, NOSE_HW, WAIST), L.lower);
    if (L.line) B.sheet(body, E.lower, rect(-NOSE_HW, WAIST - 0.035, NOSE_HW, WAIST), L.line, { out: 0.006, t: 0.01 });
    B.sheet(body, E.lower, rect(-NOSE_HW - 0.02, 0.58, NOSE_HW + 0.02, L.stripeTop), L.stripe, { out: 0.045, t: 0.09 });
    B.sheet(body, E.lower, rect(-NOSE_HW + 0.06, 0.4, NOSE_HW - 0.06, 0.58), L.skirt, { out: -0.05 });
    const hTop = halfAt(E.top), s = E.slant, wAt = (v) => NOSE_HW + ((hTop - NOSE_HW) * v) / s;
    const hole = [[-wAt(0.07) + 0.075, 0.07], [wAt(0.07) - 0.075, 0.07], [wAt(s - 0.1) - 0.075, s - 0.1], [-wAt(s - 0.1) + 0.075, s - 0.1]];
    B.sheet(body, E.screen, [[-NOSE_HW, 0], [NOSE_HW, 0], [hTop, s], [-hTop, s]], L.upper, { holes: [rounded(hole, 0.1, THREE.Path)] });
    B.pane(E.screen, hole, 0.1);
  }

  // roof: rain gutter, then curving in to the flat top
  const t0 = F.ends[0].top, t1 = -F.ends[1].top;
  const plan = [[-SIDE, HW], [t1, halfAt(-t1)], [t1, -halfAt(-t1)], [-SIDE, -HW], [SIDE, -HW], [t0, -halfAt(t0)], [t0, halfAt(t0)], [SIDE, HW]];
  B.loft(body, inset(plan, -0.018), [[EAVES - 0.02, 0], [EAVES + 0.012, 0]], L.line ? L.upper : L.roof);
  B.loft(body, plan, [[EAVES, 0.0], [EAVES + 0.07, 0.035], [EAVES + 0.13, 0.12], [ROOF - 0.02, 0.26], [ROOF, 0.45]], L.roof);
  return F;
}

/** Floor, ceiling, seats and poles, lit at night. All of it in one material. */
function interior(B, L, motor) {
  const m = B.M.tramInterior;
  const wall = rgb('#cfc7b2'), floor = rgb('#5b5249');
  B.box(m, 0, 0.88, 0, 2 * NOSE - 0.4, 0.04, 2 * NOSE_HW - 0.06, floor);
  B.box(m, 0, 0.88, 0, 2 * SIDE, 0.04, 2 * HW - 0.09, floor);
  B.box(m, 0, 2.87, 0, 2 * SIDE, 0.03, 2 * HW - 0.1, rgb('#e6e2d4'));
  for (const z of [0.5, -0.5]) B.box(m, 0, 2.845, z, 10.6, 0.03, 0.12, [1, 0.97, 0.88]); // strip lights
  B.box(m, 0, 1.25, -HW + 0.06, 2 * SIDE, 0.7, 0.02, wall);
  for (const x of [-2.65, 2.65]) B.box(m, x, 1.25, HW - 0.06, 3.9, 0.7, 0.02, wall);
  // seats facing forward: singles on both sides, clear of the doors on the right
  const seats = [];
  for (let x = -5.2; x < 5.0; x += 0.82) seats.push([x, -0.78]);
  for (const x0 of [-4.2, 1.15]) for (let k = 0; k < 4; k++) seats.push([x0 + k * 0.82, 0.78]);
  seats.forEach(([x, z], i) => {
    B.box(m, x, 1.32, z, 0.42, 0.06, 0.42, L.seat);
    B.box(m, x - 0.22, 1.6, z, 0.05, 0.56, 0.42, L.seat);
    B.box(m, x, 1.1, z, 0.06, 0.4, 0.3, UNDER);
    if ((i * 7 + (motor ? 0 : 3)) % 5 < 2) passenger(B, m, x - 0.04, 1.35, z, i + (motor ? 0 : 5));
  });
  const pole = (x, z) => B.bar(m, [x, 0.9, z], [x, 2.86, z], 0.018, L.pole, 5);
  for (const x of DOORS) for (const s of [-1, 1]) { pole(x + s * 0.75, 0.62); pole(x + s * 0.75, -0.42); }
  for (const z of [0.5, -0.5]) B.bar(m, [-5.8, 2.6, z], [5.8, 2.6, z], 0.016, L.pole, 4);
  if (motor) {
    // the driver's cab: partition, desk and driver
    B.box(m, 5.98, 1.35, -0.3, 0.04, 0.95, 1.5, wall);
    B.box(m, 6.88, 1.22, 0, 0.42, 0.62, 1.55, UNDER);
    B.box(m, 6.25, 1.32, 0, 0.46, 0.08, 0.46, UNDER);
    B.box(m, 6.02, 1.72, 0, 0.07, 0.7, 0.44, UNDER);
    passenger(B, m, 6.22, 1.36, 0, 2);
  }
}

const COATS = ['#3d4a5c', '#6b3f33', '#8fa3b8', '#4f5a3e', '#8a7a5c', '#2e2e33', '#7d2f3a'].map(rgb);
const HAIR = ['#2a211a', '#6b5233', '#8f8a82', '#3a2a1e'].map(rgb);
function passenger(B, m, x, y, z, i) {
  const coat = COATS[i % COATS.length];
  B.b.place(m, new THREE.CylinderGeometry(0.13, 0.17, 0.56, 7), x, y + 0.3, z, 0, 0, 0, 0.85, 1, 1.25, { color: coat });
  B.b.place(m, new THREE.SphereGeometry(0.115, 7, 5), x + 0.02, y + 0.72, z, 0, 0, 0, 0.95, 1.15, 0.85, { color: rgb('#d3a083') });
  B.b.place(m, new THREE.SphereGeometry(0.122, 7, 5), x - 0.025, y + 0.765, z, 0, 0, 0, 0.95, 1, 0.92, { color: HAIR[i % HAIR.length] });
}

function underfloor(B, F) {
  const m = B.M.paint;
  B.box(m, 0, 0.8, 0, 2 * SIDE, 0.12, 2 * HW - 0.14, UNDER);
  B.box(m, 0, 0.52, 0, 3.3, 0.5, 1.7, UNDER); // equipment boxes between the bogies
  for (const { out } of F.ends) {
    B.box(m, out * 6.0, 0.62, 0, 2.2, 0.3, 1.5, UNDER);
    B.box(m, out * 6.55, 0.27, 0, 0.08, 0.2, 1.75, UNDER); // lifeguard
    // coupler, up to where it meets the next car's
    B.box(m, out * (NOSE + 0.1), 0.52, 0, CAR_LEN - 2 * NOSE - 0.44, 0.14, 0.16, STEEL);
    B.box(m, out * (CAR_LEN / 2 - 0.08), 0.52, 0, 0.16, 0.24, 0.3, UNDER);
  }
}

/** Head and tail lights. The lamps glow at dusk, like the street's. */
function lights(B, F, L, motor) {
  const { M } = B, [front, rear] = F.ends;
  const round = (face, u, v, r, t, color, mat) => B.b.add(mat, new THREE.CylinderGeometry(r, r * 1.05, t, 14).rotateX(Math.PI / 2).translate(u, v, t / 2), face.matrix(), { color });
  const chrome = [0.62, 0.62, 0.6], glow = [1, 0.96, 0.84], red = [0.3, 0.004, 0.003];
  for (const u of [-0.6, 0.6]) {
    if (motor && L.lamps === 'round') {
      round(front.lower, u, 0.98, 0.115, 0.035, chrome, M.metal);
      round(front.lower, u, 0.98, 0.09, 0.05, glow, M.tramLight);
    } else if (motor) {
      B.plate(M.plastic, front.lower, u, 0.98, 0.27, 0.19, 0.012, L.lower.map((c) => c * 0.75));
      B.plate(M.tramLight, front.lower, u, 0.98, 0.19, 0.12, 0.02, glow);
    }
    B.plate(M.tramLight, rear.lower, u, 0.9, 0.24, 0.11, 0.02, red);
  }
  if (!motor) return;
  // wiper, and mirrors on both sides of the cab
  B.b.add(M.paint, new THREE.BoxGeometry(0.022, 0.8, 0.02).translate(0, 0.4, 0.012).rotateZ(-0.62), front.screen.matrix().multiply(new THREE.Matrix4().makeTranslation(-0.05, 0.05, 0)), { color: BLACK });
  for (const s of [1, -1]) {
    B.bar(M.paint, [6.72, 2.62, s * 0.95], [6.8, 2.58, s * 1.2], 0.014, BLACK, 4);
    B.box(M.paint, 6.8, 2.4, s * 1.22, 0.07, 0.34, 0.17, BLACK);
  }
}

function roofGear(B, L, motor) {
  const m = B.M.paint, dark = rgb('#3b3a37'), y = ROOF;
  const hatch = (x, l, h, w, c) => B.loft(m, [[x - l / 2, w], [x - l / 2, -w], [x + l / 2, -w], [x + l / 2, w]], [[y - 0.03, 0], [y + h, h * 0.45]], c);
  if (!motor) {
    hatch(-1.5, 1.5, 0.12, 0.42, L.roof);
    hatch(2.2, 1.5, 0.12, 0.42, L.roof);
    return;
  }
  hatch(-0.6, 2.7, 0.28, 0.62, dark); // braking resistors
  if (L.pantograph === 'single') {
    hatch(5.9, 1.5, 0.13, 0.72, L.roof);
    hatch(5.2, 1.3, 0.3, 0.45, dark);
    B.box(m, 2.0, y + 0.12, 0.1, 0.7, 0.26, 0.6, dark);
  } else {
    for (const z of [0.72, -0.72]) B.box(m, 0.6, y + 0.02, z, 9.5, 0.03, 0.12, L.roof.map((c) => c * 0.8)); // walkways
  }

  // the pantograph stands over the front bogie, its head on the contact wire
  const px = BOGIE_X, base = y + 0.24, top = WIRE - 0.05;
  for (const z of [0.55, -0.55]) B.box(m, px, y + 0.14, z, 1.9, 0.07, 0.07, L.arms);
  for (const x of [px - 0.75, px + 0.75]) {
    B.box(m, x, y + 0.14, 0, 0.07, 0.07, 1.2, L.arms);
    for (const z of [0.5, -0.5]) B.bar(m, [x, y - 0.02, z], [x, y + 0.12, z], 0.05, rgb('#6b3a26'), 6); // insulators
  }
  const head = (x) => {
    for (const dx of [-0.15, 0.15]) {
      B.box(m, x + dx, top, 0, 0.05, 0.045, 1.15, UNDER);
      for (const s of [1, -1]) B.bar(m, [x + dx, top, s * 0.57], [x + dx, top - 0.16, s * 0.84], 0.02, UNDER, 4); // horns
    }
    for (const z of [0.4, -0.4]) B.box(m, x, top - 0.04, z, 0.34, 0.03, 0.03, UNDER);
  };
  if (L.pantograph === 'scissor') {
    const knee = base + (top - base) * 0.5;
    for (const s of [1, -1]) {
      const kx = px + s * 1.12;
      for (const z of [0.5, -0.5]) {
        B.bar(m, [px + s * 0.42, base - 0.06, z], [kx, knee, z * 0.92], 0.028, L.arms);
        B.bar(m, [kx, knee, z * 0.92], [px + s * 0.12, top - 0.05, z * 0.75], 0.018, L.arms);
      }
      B.bar(m, [kx, knee, 0.5], [kx, knee, -0.5], 0.02, L.arms);
      B.bar(m, [kx, knee, 0.46], [px + s * 0.12, top - 0.05, -0.375], 0.011, L.arms, 4);
      B.bar(m, [px + s * 0.42, base - 0.06, 0.55], [px + s * 0.42, base - 0.06, -0.55], 0.035, L.arms);
    }
    head(px);
  } else {
    const knee = [px + 1.05, base + (top - base) * 0.47, 0];
    B.bar(m, [px - 0.55, base, 0], knee, 0.055, L.arms, 6);
    B.bar(m, [px - 0.3, base - 0.06, 0.12], [knee[0] + 0.12, knee[1] - 0.06, 0.05], 0.016, STEEL, 4);
    for (const s of [1, -1]) B.bar(m, knee, [px - 0.15, top - 0.07, s * 0.36], 0.024, STEEL);
    B.bar(m, [px - 0.15, top - 0.07, 0.4], [px - 0.15, top - 0.07, -0.4], 0.02, STEEL);
    B.box(m, px - 0.55, base - 0.02, 0, 0.3, 0.16, 0.5, UNDER);
    head(px - 0.15);
  }
}

/** One bogie, centred: it turns under the car to follow the track. */
function bogie(B) {
  const m = B.M.paint, rust = rgb('#5e4a3a');
  for (const x of [AXLE, -AXLE]) {
    for (const s of [1, -1]) {
      const put = (r, w, z, c, seg) => B.b.place(m, new THREE.CylinderGeometry(r, r, w, seg), x, WHEEL_R, s * z, Math.PI / 2, 0, 0, 1, 1, 1, { color: c });
      put(WHEEL_R, 0.09, GAUGE, rust, 16);
      put(WHEEL_R + 0.022, 0.025, GAUGE - 0.055, STEEL, 16); // flange
      put(WHEEL_R - 0.07, 0.1, GAUGE, UNDER, 10);
      put(0.1, 0.16, GAUGE + 0.05, rust, 8);
      B.box(m, x, WHEEL_R + 0.02, s * 0.9, 0.24, 0.2, 0.12, UNDER); // axle box
    }
    B.bar(m, [x, WHEEL_R, 0.7], [x, WHEEL_R, -0.7], 0.06, UNDER, 6);
    B.box(m, x * 0.4, 0.42, 0, 0.5, 0.36, 0.9, UNDER); // motors
  }
  for (const s of [1, -1]) {
    B.box(m, 0, 0.5, s * 0.9, 2.1, 0.11, 0.1, UNDER);
    B.bar(m, [0, 0.45, s * 0.9], [0, 0.72, s * 0.9], 0.09, rust, 8); // spring
    B.box(m, 0, 0.17, s * GAUGE, 0.95, 0.12, 0.08, STEEL); // magnetic track brake
  }
  B.box(m, 0, 0.6, 0, 0.36, 0.14, 1.7, UNDER);
}

/**
 * The motor car, the trailer and a bogie as groups, one mesh per material, for TramFleet to
 * instance. era: '1984' for the BVB's orange and cream, 'today' for BVG yellow.
 */
export function buildTatra(M, tex, era) {
  const L = LIVERIES[era];
  const finish = (B, g) => { for (const m of B.b.build(g)) m.castShadow = m.material !== M.tramInterior; return g; };
  const car = (motor) => {
    const B = new Builder(M), g = new THREE.Group();
    const F = bodyShell(B, L);
    interior(B, L, motor);
    underfloor(B, F);
    lights(B, F, L, motor);
    roofGear(B, L, motor);
    finish(B, g);
    // destination: at the top of the windscreen, and in the trailer's rear window. Each tram
    // shows its own cell of the sign atlas (see TramFleet)
    const E = F.ends[motor ? 0 : 1];
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 0.258), new THREE.MeshBasicMaterial({ map: tex.signs.texture, transparent: true }));
    sign.userData.sign = true;
    E.screen.matrix(-0.005).multiply(new THREE.Matrix4().makeTranslation(0, E.slant - 0.27, 0)).decompose(sign.position, sign.quaternion, sign.scale);
    g.add(sign);
    return g;
  };
  const B = new Builder(M);
  bogie(B);
  return { motor: car(true), trailer: car(false), bogie: finish(B, new THREE.Group()) };
}
