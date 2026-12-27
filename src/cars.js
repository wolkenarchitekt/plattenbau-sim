import * as THREE from 'three';
import { mergeGeometries, mergeVertices, toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';
import { rounded, inset } from './tatra.js';

// The three most common cars of each period.
//
// 1984: about half of the GDR's cars were Trabants and just under a fifth Wartburgs; the Lada was
// the leading import (Škoda deliveries had nearly stopped by 1982). Today: the VW Golf, VW Polo
// and Opel Corsa are the three models with more than a million registered in Germany (KBA).
//
// Model space while building: x forward from the rear bumper, y up from the road, z to the right.
// The lower body is a skin over a rounded plan, cut out around the wheels; the cabin on top has
// real window openings. Overall lengths, widths, heights and wheelbases are the makers' figures,
// the rest is measured from photos.

const rgb = (hex) => new THREE.Color(hex).toArray();
const WHITE = [1, 1, 1], BLACK = [0.012, 0.012, 0.013], DARK = [0.035, 0.035, 0.037], CHROME = [0.6, 0.6, 0.59], SILVER = [0.42, 0.43, 0.44];
const LAMP = [0.85, 0.85, 0.8], RED = [0.42, 0.012, 0.01], AMBER = [0.8, 0.27, 0.02], GLASS = [0.012, 0.016, 0.018];

/**
 * x0, x1: ends of the body, without old-style bumpers. top: height of the shoulder line, bonnet and
 * boot; crown: how much higher they are in the middle. side, front, rear: how far the skin is set
 * back at each height. corner: [depth, width, bow] of the plan's corners. cabin: feet and tops of
 * the screens; windows: [rear foot, front foot, front top, rear top] in x, y.
 */
export const CARS = {
  trabant: { // Trabant 601: 3.555 x 1.505 x 1.44 m, wheelbase 2.02 m
    era: '1984', share: 0.6, L: 3.555, W: 1.505, x0: 0.07, x1: 3.49, sill: 0.23, wheels: [0.89, 2.91], tire: 0.275, tread: 0.145, arch: 0.335, wheel: 'steel',
    top: [[0, 0.85], [0.6, 0.9], [2.5, 0.91], [3.2, 0.87], [3.55, 0.8]], crown: [[0, 0.03], [0.5, 0.09], [2.6, 0.13], [3.2, 0.09], [3.5, 0.03]], round: 0.045,
    side: [[0.23, 0.05], [0.4, 0.015], [0.6, 0], [0.9, 0.015]], front: [[0.25, 0.07], [0.45, 0.03], [0.65, 0], [0.85, 0.04]], rear: [[0.25, 0.09], [0.5, 0.03], [0.85, 0]],
    cornerF: [0.16, 0.2, 0.07], cornerR: [0.07, 0.1, 0.04],
    cabin: { foot: 0.665, tumble: 0.17, rear: [[0.5, 0.88], [0.8, 1.35]], front: [[2.6, 0.9], [2.28, 1.36]], roof: 1.385, crown: 0.055, bow: 0.09 },
    windows: [[[0.77, 0.97], [1.53, 0.97], [1.53, 1.31], [0.9, 1.31]], [[1.62, 0.97], [2.46, 0.97], [2.23, 1.31], [1.62, 1.31]]],
    doors: [[1.575, 2.55]], bumper: { y: [0.33, 0.43], color: CHROME }, seal: BLACK, plate: [0.3, 0.6],
    colors: ['#d8d3bf', '#8ea5b6', '#a4b096', '#c6b088', '#7d8996', '#e2dac2', '#9cb2c1', '#b9573c', '#5f7b62'],
    details(b) {
      for (const s of [1, -1]) {
        b.round('front', s * 0.6, 0.67, 0.105, 0.05, CHROME); b.round('front', s * 0.6, 0.67, 0.088, 0.065, LAMP, 1);
        b.on('front', s * 0.5, s * 0.63, 0.48, 0.53, AMBER);
        b.on('rear', s * 0.645, s * 0.755, 0.6, 0.83, AMBER); b.on('rear', s * 0.645, s * 0.755, 0.5, 0.6, RED, 0.35);
      }
      b.on('front', -0.44, 0.44, 0.5, 0.63, CHROME);
      for (let k = 0; k < 4; k++) b.on('front', -0.42, 0.42, 0.512 + k * 0.029, 0.529 + k * 0.029, DARK, 0, 0.016);
      b.line(0.12, 3.4, 0.88, BLACK, 0.008); // where the wings are joined
    },
  },
  wartburg: { // Wartburg 353: 4.22 x 1.64 x 1.495 m, wheelbase 2.45 m
    era: '1984', share: 0.22, L: 4.22, W: 1.64, x0: 0.06, x1: 4.15, sill: 0.25, wheels: [0.93, 3.38], tire: 0.3, tread: 0.165, arch: 0.36, wheel: 'steel',
    top: [[0, 0.89], [0.9, 0.93], [3.0, 0.93], [3.9, 0.87], [4.2, 0.84]], crown: [[0, 0.02], [0.8, 0.05], [3.1, 0.07], [4.1, 0.03]], round: 0.03,
    side: [[0.25, 0.05], [0.42, 0.015], [0.62, 0], [0.74, 0], [0.92, 0.035]], front: [[0.25, 0.1], [0.45, 0.04], [0.6, 0.02], [0.85, 0]], rear: [[0.25, 0.1], [0.5, 0.03], [0.88, 0]],
    cornerF: [0.07, 0.09, 0.07], cornerR: [0.06, 0.08, 0.04],
    cabin: { foot: 0.72, tumble: 0.2, rear: [[0.86, 0.91], [1.24, 1.39]], front: [[3.06, 0.92], [2.6, 1.4]], roof: 1.425, crown: 0.06, bow: 0.1 },
    windows: [[[1.27, 0.99], [2.0, 0.99], [2.0, 1.36], [1.4, 1.36]], [[2.08, 0.99], [2.88, 0.99], [2.55, 1.36], [2.08, 1.36]]],
    doors: [[1.16, 2.04], [2.04, 3.0]], bumper: { y: [0.36, 0.47], color: CHROME }, seal: BLACK, plate: [0.33, 0.62],
    colors: ['#c2b8a3', '#7a302a', '#e0dbce', '#5c6d79', '#98a488', '#cfa259', '#3c4e47'],
    details(b) {
      b.on('front', -0.74, 0.74, 0.57, 0.79, DARK);
      for (let k = 0; k < 4; k++) b.on('front', -0.47, 0.47, 0.6 + k * 0.045, 0.618 + k * 0.045, CHROME, 0, 0.018);
      for (const s of [1, -1]) {
        b.on('front', s * 0.49, s * 0.73, 0.585, 0.775, CHROME, 0, 0.016); b.on('front', s * 0.505, s * 0.715, 0.6, 0.76, LAMP, 1, 0.024);
        b.on('front', s * 0.86, s * 1.0, 0.61, 0.69, AMBER);
        b.on('rear', s * 0.5, s * 0.66, 0.64, 0.75, RED, 0.35); b.on('rear', s * 0.66, s * 0.78, 0.64, 0.75, AMBER);
        for (let k = 0; k < 4; k++) b.cabinBox(1.08 + k * 0.03, 1.08 + k * 0.045, s, 0.09, 0.018, BLACK); // air slots behind the rear windows
      }
      b.line(0.3, 3.95, 0.735, null, 0.012);
    },
  },
  lada: { // Lada 1200 (VAZ-2101): 4.07 x 1.61 x 1.44 m, wheelbase 2.42 m
    era: '1984', share: 0.18, L: 4.07, W: 1.61, x0: 0.07, x1: 3.99, sill: 0.24, wheels: [0.93, 3.35], tire: 0.29, tread: 0.155, arch: 0.345, wheel: 'cap',
    top: [[0, 0.87], [0.9, 0.91], [2.9, 0.91], [3.8, 0.86], [4.0, 0.83]], crown: [[0, 0.02], [0.8, 0.05], [3.0, 0.07], [3.9, 0.035]], round: 0.035,
    side: [[0.24, 0.05], [0.42, 0.012], [0.6, 0], [0.76, 0.004], [0.9, 0.03]], front: [[0.25, 0.08], [0.45, 0.03], [0.62, 0.02], [0.84, 0]], rear: [[0.25, 0.09], [0.5, 0.02], [0.87, 0.0]],
    cornerF: [0.08, 0.1, 0.03], cornerR: [0.07, 0.09, 0.03],
    cabin: { foot: 0.7, tumble: 0.2, rear: [[0.82, 0.89], [1.2, 1.33]], front: [[2.99, 0.9], [2.52, 1.34]], roof: 1.365, crown: 0.055, bow: 0.09 },
    windows: [[[1.1, 0.965], [1.93, 0.965], [1.93, 1.305], [1.3, 1.305]], [[2.01, 0.965], [2.82, 0.965], [2.48, 1.305], [2.01, 1.305]]],
    doors: [[1.12, 1.97], [1.97, 2.92]], bumper: { y: [0.36, 0.46], color: CHROME }, seal: CHROME, plate: [0.33, 0.62],
    colors: ['#e6e2d8', '#c25b2e', '#6a4a34', '#384a5e', '#a6b2b6', '#8a2c25', '#d3c08a'],
    details(b) {
      b.on('front', -0.73, 0.73, 0.52, 0.78, CHROME); b.on('front', -0.71, 0.71, 0.54, 0.76, DARK, 0, 0.014);
      for (let k = 0; k < 5; k++) b.on('front', -0.46, 0.46, 0.565 + k * 0.038, 0.578 + k * 0.038, CHROME, 0, 0.02);
      for (const s of [1, -1]) {
        b.round('front', s * 0.58, 0.65, 0.103, 0.03, CHROME); b.round('front', s * 0.58, 0.65, 0.086, 0.045, LAMP, 1);
        b.on('front', s * 0.86, s * 0.91, 0.58, 0.63, AMBER);
        b.on('rear', s * 0.44, s * 0.6, 0.62, 0.72, RED, 0.35); b.on('rear', s * 0.6, s * 0.74, 0.62, 0.72, AMBER);
        b.box(4.06, 0.4, s * 0.4, 0.05, 0.19, 0.045, BLACK); b.box(0.01, 0.4, s * 0.4, 0.05, 0.19, 0.045, BLACK); // overriders
      }
      b.line(0.3, 3.75, 0.76, null, 0.012);
    },
  },
  golf: { // VW Golf VII: 4.255 x 1.799 x 1.452 m, wheelbase 2.62 m
    era: 'today', share: 0.575, L: 4.255, W: 1.799, x0: 0, x1: 4.255, sill: 0.18, wheels: [0.775, 3.395], tire: 0.316, tread: 0.205, arch: 0.365, wheel: 'alloy',
    top: [[0, 1.0], [0.9, 1.0], [2.0, 0.96], [3.1, 0.92], [3.6, 0.88], [3.95, 0.82], [4.26, 0.74]], crown: [[0, 0.01], [0.5, 0.02], [3.1, 0.08], [3.9, 0.06], [4.2, 0.03]], round: 0.06,
    side: [[0.2, 0.07], [0.35, 0.025], [0.6, 0.005], [0.74, 0], [0.76, 0.012], [1.0, 0.06]], front: [[0.2, 0.12], [0.35, 0.02], [0.5, 0], [0.62, 0.03], [0.75, 0.1]], rear: [[0.2, 0.12], [0.35, 0.03], [0.55, 0], [0.62, 0.05], [1.0, 0.11]],
    cornerF: [0.32, 0.36, 0.12], cornerR: [0.2, 0.24, 0.07],
    cabin: { foot: 0.785, tumble: 0.27, rear: [[0.16, 0.99], [0.46, 1.36]], front: [[3.16, 0.88], [2.2, 1.35]], roof: 1.4, crown: 0.05, bow: 0.14, spoiler: 0.16 },
    windows: [[[0.86, 1.04], [1.74, 1.02], [1.74, 1.345], [1.02, 1.335]], [[1.82, 1.02], [2.78, 0.985], [2.13, 1.325], [1.82, 1.345]]],
    doors: [[0.98, 1.78], [1.78, 2.82]], seal: BLACK, plate: [0.42, 0.45], color3: 1,
    details(b) {
      b.on('front', -0.62, 0.62, 0.61, 0.675, BLACK); b.on('front', -0.62, 0.62, 0.64, 0.647, CHROME, 0, 0.018);
      b.on('front', -0.58, 0.58, 0.27, 0.4, BLACK); b.badge('front', 0.645);
      b.on('rear', -0.6, 0.6, 0.24, 0.31, BLACK); b.badge('rear', 0.85);
      for (const s of [1, -1]) {
        b.headlamp([[s * 0.52, 0.62], [s * 1.0, 0.665], [s * 1.06, 0.735], [s * 0.55, 0.69]]);
        b.on('front', s * 0.64, s * 0.76, 0.3, 0.37, BLACK); b.lamp('front', [[s * 0.9, 0.705], [s * 1.0, 0.71], [s * 1.03, 0.728], [s * 0.9, 0.722]], AMBER, 0, 0.02);
        b.lamp('rear', [[s * 0.42, 0.79], [s * 0.93, 0.75], [s * 0.97, 0.9], [s * 0.45, 0.91]], RED, 0.35);
      }
    },
  },
  polo: { // VW Polo V: 3.97 x 1.682 x 1.462 m, wheelbase 2.47 m
    era: 'today', share: 0.23, L: 3.97, W: 1.682, x0: 0, x1: 3.97, sill: 0.18, wheels: [0.69, 3.16], tire: 0.3, tread: 0.185, arch: 0.35, wheel: 'alloy',
    top: [[0, 0.99], [0.8, 1.0], [1.8, 0.97], [2.85, 0.92], [3.35, 0.88], [3.7, 0.83], [3.97, 0.75]], crown: [[0, 0.01], [0.5, 0.02], [2.9, 0.08], [3.6, 0.07], [3.95, 0.03]], round: 0.06,
    side: [[0.2, 0.07], [0.35, 0.025], [0.6, 0.005], [0.78, 0], [0.8, 0.012], [1.0, 0.05]], front: [[0.2, 0.12], [0.35, 0.02], [0.5, 0], [0.62, 0.02], [0.75, 0.08]], rear: [[0.2, 0.12], [0.35, 0.03], [0.52, 0], [0.58, 0.05], [1.0, 0.1]],
    cornerF: [0.28, 0.32, 0.1], cornerR: [0.17, 0.22, 0.06],
    cabin: { foot: 0.735, tumble: 0.25, rear: [[0.17, 0.98], [0.46, 1.37]], front: [[2.92, 0.88], [2.08, 1.36]], roof: 1.41, crown: 0.05, bow: 0.13, spoiler: 0.1 },
    windows: [[[0.74, 1.05], [1.6, 1.03], [1.6, 1.355], [0.88, 1.345]], [[1.68, 1.03], [2.58, 0.99], [2.02, 1.335], [1.68, 1.355]]],
    doors: [[0.88, 1.64], [1.64, 2.64]], seal: BLACK, plate: [0.4, 0.46], color3: 1,
    details(b) {
      b.on('front', -0.55, 0.55, 0.605, 0.69, BLACK); b.on('front', -0.55, 0.55, 0.628, 0.636, CHROME, 0, 0.018);
      b.on('front', -0.46, 0.46, 0.27, 0.39, BLACK); b.badge('front', 0.65);
      b.on('rear', -0.55, 0.55, 0.24, 0.3, BLACK); b.badge('rear', 0.87);
      for (const s of [1, -1]) {
        b.headlamp([[s * 0.5, 0.605], [s * 0.86, 0.62], [s * 0.95, 0.76], [s * 0.53, 0.7]]);
        b.lamp('front', [[s * 0.83, 0.67], [s * 0.89, 0.68], [s * 0.94, 0.75], [s * 0.86, 0.73]], AMBER, 0, 0.02);
        b.round('front', s * 0.6, 0.34, 0.06, 0.02, BLACK); b.round('front', s * 0.6, 0.34, 0.042, 0.026, SILVER);
        b.lamp('rear', [[s * 0.54, 0.74], [s * 0.86, 0.73], [s * 0.9, 0.95], [s * 0.6, 0.95]], RED, 0.35);
      }
    },
  },
  corsa: { // Opel Corsa D: 3.999 x 1.737 x 1.488 m, wheelbase 2.511 m
    era: 'today', share: 0.195, L: 3.999, W: 1.737, x0: 0, x1: 3.999, sill: 0.18, wheels: [0.65, 3.161], tire: 0.305, tread: 0.185, arch: 0.355, wheel: 'cover',
    top: [[0, 0.98], [0.8, 1.02], [1.8, 0.99], [2.85, 0.95], [3.35, 0.92], [3.7, 0.87], [4.0, 0.76]], crown: [[0, 0.01], [0.5, 0.02], [2.9, 0.09], [3.6, 0.08], [3.95, 0.04]], round: 0.08,
    side: [[0.2, 0.08], [0.35, 0.03], [0.6, 0.005], [0.75, 0], [1.02, 0.055]], front: [[0.2, 0.12], [0.35, 0.03], [0.5, 0], [0.62, 0.03], [0.8, 0.13]], rear: [[0.2, 0.12], [0.35, 0.03], [0.55, 0], [0.62, 0.04], [1.0, 0.13]],
    cornerF: [0.32, 0.38, 0.13], cornerR: [0.2, 0.28, 0.09],
    cabin: { foot: 0.755, tumble: 0.31, rear: [[0.2, 0.97], [0.5, 1.37]], front: [[3.04, 0.9], [2.02, 1.38]], roof: 1.435, crown: 0.05, bow: 0.15, spoiler: 0.1 },
    windows: [[[0.62, 1.1], [1.54, 1.04], [1.54, 1.38], [0.84, 1.35]], [[1.62, 1.04], [2.62, 1.0], [2.0, 1.345], [1.62, 1.385]]],
    doors: [[0.84, 1.58], [1.58, 2.7]], seal: BLACK, plate: [0.4, 0.44], color3: 1,
    details(b) {
      b.lamp('front', [[-0.4, 0.6], [0.4, 0.6], [0.47, 0.71], [-0.47, 0.71]], BLACK); b.on('front', -0.44, 0.44, 0.655, 0.685, CHROME, 0, 0.018);
      b.lamp('front', [[-0.42, 0.27], [0.42, 0.27], [0.55, 0.4], [-0.55, 0.4]], BLACK); b.badge('front', 0.67);
      b.on('rear', -0.5, 0.5, 0.24, 0.3, BLACK); b.badge('rear', 0.86);
      for (const s of [1, -1]) {
        b.headlamp([[s * 0.54, 0.6], [s * 0.86, 0.66], [s * 1.06, 0.84], [s * 0.62, 0.74]]);
        b.lamp('front', [[s * 0.9, 0.72], [s * 0.96, 0.75], [s * 1.04, 0.825], [s * 0.94, 0.79]], AMBER, 0, 0.02);
        b.lamp('front', [[s * 0.62, 0.3], [s * 0.8, 0.33], [s * 0.78, 0.4], [s * 0.66, 0.38]], BLACK);
        b.lamp('rear', [[s * 0.62, 0.72], [s * 0.88, 0.74], [s * 0.95, 0.96], [s * 0.72, 0.97]], RED, 0.35);
      }
    },
  },
};
// what people buy: white, greys and black, some blue and red
const TODAY = ['#e9eaea', '#e9eaea', '#15171a', '#15171a', '#8d9296', '#8d9296', '#4b5056', '#4b5056', '#1d3459', '#a3161b', '#5d7f9e', '#b9b2a3'];
for (const s of Object.values(CARS)) s.colors ??= TODAY;

/** Height or depth at x on a line through points sorted by x. */
function along(pts, x) {
  if (x <= pts[0][0]) return pts[0][1];
  for (let i = 1; i < pts.length; i++) {
    const [x0, y0] = pts[i - 1], [x1, y1] = pts[i];
    if (x <= x1) return y0 + ((y1 - y0) * (x - x0)) / (x1 - x0);
  }
  return pts[pts.length - 1][1];
}
const lerp = (a, b, t) => a + (b - a) * t;

class CarBuilder {
  /** far: the simple version for cars in the distance. */
  constructor(spec, far) {
    Object.assign(this, { spec, far, body: [], glass: [], HW: spec.W / 2 });
  }

  /** glow: how brightly it lights up at dusk, in its own colour. paint: takes the car's colour. */
  add(g, color, { paint = false, glow = 0, to = this.body } = {}) {
    if (g.index) g = g.toNonIndexed();
    const n = g.attributes.position.count, col = new Float32Array(n * 3), fx = new Float32Array(n * 2);
    for (let i = 0; i < n; i++) { col.set(color, i * 3); fx[i * 2] = paint ? 1 : 0; fx[i * 2 + 1] = glow; }
    const out = new THREE.BufferGeometry();
    out.setAttribute('position', g.attributes.position);
    out.setAttribute('normal', g.attributes.normal);
    out.setAttribute('color', new THREE.BufferAttribute(col, 3));
    out.setAttribute('fx', new THREE.BufferAttribute(fx, 2));
    to.push(out);
  }

  /** A surface through rows of points, facing the way of `ref`. */
  grid(rows, ref, color, opts = {}) {
    const pos = [], idx = [], nr = rows.length, nc = rows[0].length;
    for (const r of rows) for (const p of r) pos.push(...p);
    for (let i = 0; i < nr - 1; i++) for (let j = 0; j < nc - 1; j++) {
      const a = i * nc + j;
      idx.push(a, a + 1, a + nc, a + 1, a + nc + 1, a + nc);
    }
    this.mesh(pos, idx, ref, color, opts);
  }

  mesh(pos, idx, ref, color, opts = {}) {
    const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), sum = new THREE.Vector3(), keep = [];
    for (let i = 0; i < idx.length; i += 3) {
      a.fromArray(pos, idx[i] * 3); b.fromArray(pos, idx[i + 1] * 3); c.fromArray(pos, idx[i + 2] * 3);
      const n = b.sub(a).cross(c.sub(a));
      if (n.lengthSq() < 1e-12) continue; // folded away, as beside the wheel arches
      sum.add(n); keep.push(idx[i], idx[i + 1], idx[i + 2]);
    }
    if (sum.dot(a.set(...ref)) < 0) for (let i = 0; i < keep.length; i += 3) [keep[i], keep[i + 1]] = [keep[i + 1], keep[i]];
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(keep);
    this.add(toCreasedNormals(g, opts.crease ?? 0.6), color, opts);
  }

  box(x, y, z, sx, sy, sz, color, opts) { this.add(new THREE.BoxGeometry(sx, sy, sz).translate(x, y, z), color, opts); }

  // ------------------------------------------------------------------------ the lower body's skin

  topAt(x, z) { return along(this.spec.top, x) + along(this.spec.crown, x) * (1 - Math.min(1, z / this.HW) ** 2); }
  /** Rounding of the shoulder: how far the skin has moved in, d below the top edge. */
  edge(d) { const r = this.spec.round; return d < r ? r - Math.sqrt(Math.max(0, r * r - (r - d) ** 2)) : 0; }

  /** Point on the side, s: 1 right, -1 left. */
  sideAt(x, y, s, out = 0) { return [x, y, s * (this.HW - along(this.spec.side, y) - this.edge(along(this.spec.top, x) - y) + out)]; }

  /** Around the end of the car: q is the distance from its middle, running on along the side. */
  plan(end, q) {
    const { spec, HW } = this, front = end === 'front', dir = front ? 1 : -1;
    const [depth, width, bow] = front ? spec.cornerF : spec.cornerR, tip = front ? spec.x1 : spec.x0, flat = HW - width, a = Math.abs(q);
    if (a > HW) return { x: tip - dir * (bow + depth + a - HW), z: HW, w: 0, dir };
    if (a <= flat) return { x: tip - dir * bow * (a / flat) ** 2, z: a, w: 1, dir };
    const c = (a - flat) / width, k = Math.sqrt(Math.max(0, 1 - c * c));
    return { x: tip - dir * (bow + depth * (1 - k)), z: a, w: k, dir };
  }
  /** q as the length along the plan's outline, or back again: even steps round the corners. */
  arc(end, q, back = false) {
    const [depth, width] = end === 'front' ? this.spec.cornerF : this.spec.cornerR, flat = this.HW - width, len = (depth + width) * 0.8, a = Math.abs(q);
    if (a <= flat) return q;
    if (back) return Math.sign(q) * (a > flat + len ? this.HW + a - flat - len : flat + width * Math.sin(((a - flat) / len) * (Math.PI / 2)));
    return Math.sign(q) * (a > this.HW ? flat + len + a - this.HW : flat + (len * Math.asin((a - flat) / width)) / (Math.PI / 2));
  }
  endAt(end, q, y, out = 0) {
    const { x, z, w, dir } = this.plan(end, q), { spec, HW } = this, e = this.edge(this.topAt(x, z) - y);
    return [x - dir * w * (along(spec[end], y) + e - out), y, Math.sign(q) * (z * (1 - (along(spec.side, y) + e * (1 - w)) / HW) + out * (1 - w))];
  }

  skin() {
    const { spec, HW, far } = this, { wheels, tire, arch, sill, cabin } = spec;
    // columns from the middle of the back round to the middle of the front
    const ends = (end) => {
      const [, width] = end === 'front' ? spec.cornerF : spec.cornerR, flat = HW - width, n = far ? 2 : 6, m = far ? 1 : 3, out = [];
      for (let i = 0; i < m; i++) out.push({ end, q: (flat * i) / m });
      for (let i = 0; i <= n; i++) out.push({ end, q: flat + width * Math.sin((i / n) * Math.PI / 2) });
      return out;
    };
    const xa = this.plan('rear', HW).x, xb = this.plan('front', HW).x;
    const under = (x) => { const w = wheels.find((v) => Math.abs(x - v) < arch); return w === undefined ? sill : tire + Math.sqrt(arch * arch - (x - w) ** 2); };
    const xs = new Map([cabin.rear[0][0] + 0.1, cabin.front[0][0] - 0.1].map((x) => [x, under(x)]));
    for (let i = 1, n = far ? 4 : 12; i < n; i++) {
      const x = lerp(xa, xb, i / n);
      if (!wheels.some((w) => Math.abs(x - w) < arch + 0.02)) xs.set(x, sill);
    }
    for (const w of wheels) {
      const n = far ? 6 : 12;
      xs.set(w - arch - 0.002, sill); xs.set(w + arch + 0.002, sill);
      for (let i = 0; i <= n; i++) xs.set(w - arch * Math.cos((i / n) * Math.PI), tire + arch * Math.sin((i / n) * Math.PI));
    }
    const side = [...xs].sort((a, b) => a[0] - b[0]).filter(([x]) => x > xa && x < xb).map(([x, yb]) => ({ x, yb }));
    const cols = [...ends('rear'), ...side, ...ends('front').reverse()];
    const ts = far ? [0, 0.5, 1] : [0, 0.12, 0.25, 0.38, 0.52, 0.65, 0.8, 0.9, 1], r = spec.round, rim = far ? [0] : [r * 0.4, r * 0.1, 0];
    for (const s of [1, -1]) {
      const at = (c, y) => (c.end ? this.endAt(c.end, s * Math.max(c.q, 1e-6), y) : this.sideAt(c.x, y, s));
      const topY = (c) => { if (!c.end) return along(spec.top, c.x); const p = this.plan(c.end, c.q); return this.topAt(p.x, p.z); };
      const rows = [...ts.map((t) => cols.map((c) => at(c, lerp(c.yb ?? sill, topY(c) - r, t)))), ...rim.map((d) => cols.map((c) => at(c, topY(c) - d)))];
      this.grid(rows, [0, 0, s], WHITE, { paint: true });
      // bonnet and boot, from the edge to the middle; along the cabin only a ledge up to it
      const rim1 = rows[rows.length - 1], m = far ? 2 : 4;
      const lid = (from, to) => {
        const across = [];
        for (let j = 0; j <= m; j++) across.push(cols.slice(from, to).map((c, i) => {
          const [x, , z] = rim1[from + i], z1 = (z * (m - j)) / m, xn = c.end ? this.plan(c.end, c.q).x : c.x;
          return [x, this.topAt(xn, c.end && j === 0 ? this.plan(c.end, c.q).z : j === 0 ? HW : Math.abs(z1)), z1];
        }));
        this.grid(across, [0, 1, 0], WHITE, { paint: true });
      };
      const i0 = cols.findIndex((c) => c.x >= cabin.rear[0][0] + 0.099), i1 = cols.findIndex((c) => c.x >= cabin.front[0][0] - 0.101);
      lid(0, i0 + 1); lid(i1, cols.length);
      const mid = rim1.slice(i0, i1 + 1);
      this.grid([mid, mid.map(([x, y]) => [x, y + 0.004, s * (this.cabinZ(y) - 0.01)])], [0, 1, 0], WHITE, { paint: true });
      // wheel arches
      for (const w of wheels) {
        const n = far ? 6 : 12, arc = Array.from({ length: n + 1 }, (_, i) => [w - arch * Math.cos((i / n) * Math.PI), tire + arch * Math.sin((i / n) * Math.PI)]);
        const lip = arc.map(([x, y]) => this.sideAt(x, y, s));
        this.grid([lip, lip.map(([x, y, z]) => [x, y, z - s * 0.24])], [0, -1, 0], BLACK);
      }
    }
    this.box((spec.x0 + spec.x1) / 2, (sill + 0.52) / 2, 0, spec.x1 - spec.x0 - 2 * spec.cornerF[0] - 0.4, 0.52 - sill, 2 * HW - 0.46, BLACK);
  }

  // ---------------------------------------------------------------- things on the skin

  /** A patch on the front or back between q0..q1 and y0..y1. */
  on(end, q0, q1, y0, y1, color, glow = 0, out = 0.008) { this.lamp(end, [[q0, y0], [q1, y0], [q1, y1], [q0, y1]], color, glow, out); }
  /** The same with any four corners: two at the bottom, two at the top. */
  lamp(end, [a, b, c, d], color, glow = 0, out = 0.012) {
    if (this.far && Math.abs(a[1] - d[1]) < 0.03) return;
    const A = (q) => this.arc(end, q), n = this.far ? 3 : Math.max(2, Math.ceil(Math.abs(A(b[0]) - A(a[0])) / 0.08)), m = this.far ? 1 : 4, rows = [];
    for (let j = 0; j <= m; j++) rows.push(Array.from({ length: n + 1 }, (_, i) => {
      const u = i / n, v = j / m;
      const q = this.arc(end, lerp(lerp(A(a[0]), A(b[0]), u), lerp(A(d[0]), A(c[0]), u), v), true), p = this.plan(end, q);
      return this.endAt(end, q, Math.min(this.topAt(p.x, p.z) - 0.2 * this.spec.round, lerp(lerp(a[1], b[1], u), lerp(d[1], c[1], u), v)), this.far ? out + 0.012 : out);
    }));
    this.grid(rows, [end === 'front' ? 1 : -1, 0, 0], color, { glow });
  }
  /** A modern headlamp: dark housing, clear lens and the lamp behind it. */
  headlamp(p) {
    const shrink = (k, u) => { const c = [0, 1].map((i) => lerp((p[0][i] + p[3][i]) / 2, (p[1][i] + p[2][i]) / 2, u)); return p.map((v) => v.map((x, i) => lerp(c[i], x, k))); };
    this.lamp('front', p, DARK, 0, 0.012);
    this.lamp('front', shrink(0.86, 0.5), [0.36, 0.38, 0.4], 0.25, 0.016);
    this.lamp('front', shrink(0.42, 0.34), LAMP, 1, 0.02);
  }
  /** A round lamp of radius r standing `t` out of the front or back. */
  round(end, q, y, r, t, color, glow = 0) {
    const [x, , z] = this.endAt(end, q, y), dir = end === 'front' ? 1 : -1;
    this.add(new THREE.CylinderGeometry(r * 0.9, r, t + 0.1, this.far ? 8 : 16).rotateZ(-dir * Math.PI / 2).translate(x + dir * (t - 0.1) / 2, y, z), color, { glow });
  }
  badge(end, y) { if (!this.far) this.round(end, 0, y, 0.05, 0.022, SILVER); }
  /** A thin line along both sides; no colour: a crease in the paint. */
  line(x0, x1, y, color, h) {
    if (this.far) return;
    const { wheels, arch, tire } = this.spec, reach = (w) => (Math.abs(y - tire) < arch ? Math.sqrt(arch * arch - (y - tire) ** 2) : 0);
    const cuts = [x0, ...wheels.flatMap((w) => (reach(w) ? [w - reach(w) - 0.01, w + reach(w) + 0.01] : [])), x1];
    for (const s of [1, -1]) for (let i = 0; i < cuts.length; i += 2) {
      const xs = Array.from({ length: 7 }, (_, k) => lerp(cuts[i], cuts[i + 1], k / 6));
      this.grid([xs.map((x) => this.sideAt(x, y - h / 2, s, 0.004)), xs.map((x) => this.sideAt(x, y + h / 2, s, 0.004))], [0, 0, s], color ?? CHROME);
    }
  }
  bumper() {
    const { bumper, W } = this.spec;
    if (!bumper) return;
    const [y0, y1] = bumper.y, reach = W / 2 + 0.12, n = this.far ? 6 : 16;
    for (const end of ['front', 'rear']) {
      const qs = Array.from({ length: n + 1 }, (_, i) => lerp(-reach, reach, i / n));
      const ring = [[y0, 0], [y0, 0.055], [(y0 + y1) / 2, 0.066], [y1, 0.055], [y1, 0]];
      this.grid(ring.map(([y, out]) => qs.map((q) => { const [x, , z] = this.endAt(end, q, 0.45, out + 0.015); return [x, y, z]; })), [end === 'front' ? 1 : -1, 0, 0], bumper.color, { crease: 0.9 });
      for (const s of [1, -1]) { const [x, , z] = this.endAt(end, s * (reach - 0.04), 0.45, 0.045); this.box(x, (y0 + y1) / 2, z, 0.13, y1 - y0 + 0.015, 0.075, BLACK); }
    }
  }

  // ------------------------------------------------------------------------------------ the cabin

  cabinZ(y, out = 0) { const c = this.spec.cabin; return c.foot - (y - 0.9) * c.tumble + out; }
  roofEdge(x) { const c = this.spec.cabin, [rx, ry] = c.rear[1], [fx, fy] = c.front[1], m = rx + (fx - rx) * 0.5; const t = x < m ? (m - x) / (m - rx) : (x - m) / (fx - m); return c.roof - (c.roof - (x < m ? ry : fy)) * Math.min(1, t) ** 2; }
  cabinBox(x, y, s, sx, sy, color) { if (!this.far) this.box(x, y, s * (this.cabinZ(y) + 0.002), sx, sy, 0.012, color); }

  /** A flat outline on the side of the cabin. */
  panel(shape, s, out, color, opts = {}) {
    const g = new THREE.ShapeGeometry(shape, this.far ? 1 : 3), p = g.attributes.position, pos = [];
    for (let i = 0; i < p.count; i++) pos.push(p.getX(i), p.getY(i), s * this.cabinZ(p.getY(i), out));
    this.mesh(pos, [...g.index.array], [0, 0, s], color, opts);
  }

  cabin() {
    const { spec, far } = this, c = spec.cabin, n = far ? 3 : 8;
    const [[rx0, ry0], [rx1, ry1]] = c.rear, [[fx0, fy0], [fx1, fy1]] = c.front;
    const glassTo = far ? this.body : this.glass, glass = far ? GLASS : WHITE;
    // side panels with the window openings; on their inside a dark lining
    const roofline = Array.from({ length: n + 1 }, (_, i) => lerp(fx1, rx1, i / n)).map((x) => [x, this.roofEdge(x)]);
    const outline = () => { const s = new THREE.Shape(); [[rx0, ry0 - 0.03], [fx0, fy0 - 0.03], ...roofline].forEach((p, i) => (i ? s.lineTo(...p) : s.moveTo(...p))); s.closePath(); return s; };
    for (const s of [1, -1]) {
      const holed = (r) => { const o = outline(); if (!far) for (const w of spec.windows) o.holes.push(rounded(w, r, THREE.Path)); return o; };
      this.panel(holed(0.05), s, 0, WHITE, { paint: true });
      if (!far) {
        const lining = holed(0.05), g = new THREE.ShapeGeometry(lining, 2), p = g.attributes.position, pos = [];
        for (let i = 0; i < p.count; i++) pos.push(p.getX(i), p.getY(i), s * this.cabinZ(p.getY(i), -0.03));
        this.mesh(pos, [...g.index.array], [0, 0, -s], DARK);
      }
      if (spec.color3 && !far) { // the black pillar between the doors' windows
        const [a, b] = spec.windows;
        this.panel(new THREE.Shape([a[1], b[0], b[3], a[2]].map((p) => new THREE.Vector2(...p))), s, 0.003, BLACK);
      }
      for (const w of spec.windows) {
        this.panel(rounded(w, 0.05), s, far ? 0.004 : -0.012, glass, { to: glassTo });
        if (far) continue;
        const ring = rounded(inset(w, -0.014), 0.06);
        ring.holes.push(rounded(inset(w, 0.004), 0.05, THREE.Path));
        this.panel(ring, s, 0.004, spec.seal);
      }
    }
    // windscreen, rear window and roof: s runs across from -1 to 1
    const crown = (s) => c.crown * (1 - Math.abs(s) ** 3), bow = (s) => c.bow * (1 - s * s);
    const edgeAt = (x, y, s, dir, k) => [x + dir * bow(s) * k, y + crown(s) * k, s * this.cabinZ(y)];
    const across = far ? [-1, -0.5, 0, 0.5, 1] : [-1, -0.92, -0.8, -0.5, -0.2, 0.2, 0.5, 0.8, 0.92, 1];
    const screen = (foot, top, dir) => {
      const P = (s, t, out = 0) => {
        const y = lerp(foot[1] - 0.03, top[1], t), x = lerp(foot[0], top[0], t), len = Math.hypot(top[0] - foot[0], top[1] - foot[1]);
        const p = edgeAt(x, y, s, dir, dir > 0 ? lerp(1.4, 0.75, t) : 0.6);
        p[1] = y + crown(s) * t;
        p[0] += (out * dir * (top[1] - foot[1])) / len; p[1] += (out * Math.abs(top[0] - foot[0])) / len;
        return p;
      };
      const patch = (s0, s1, t0, t1, out, color, opts, m = far ? 2 : 6) => this.grid([t0, (t0 + t1) / 2, t1].map((t) => Array.from({ length: m + 1 }, (_, i) => P(lerp(s0, s1, i / m), t, out))), [dir, 0.5, 0], color, opts);
      const S = 0.925, t0 = 0.1, t1 = 0.925;
      if (far) { patch(-1, 1, 0, 1, 0, WHITE, { paint: true }, 4); patch(-S, S, t0, t1, 0.012, GLASS, {}, 4); return; }
      patch(-1, -S, 0, 1, 0, WHITE, { paint: true }, 1); patch(S, 1, 0, 1, 0, WHITE, { paint: true }, 1);
      patch(-S, S, 0, t0, 0, spec.color3 ? BLACK : WHITE, { paint: !spec.color3 }, 8); patch(-S, S, t1, 1, 0, WHITE, { paint: true }, 8);
      const e = 0.022;
      patch(-S, -S + e, t0, t1, 0.003, BLACK, {}, 1); patch(S - e, S, t0, t1, 0.003, BLACK, {}, 1); patch(-S, S, t0, t0 + 0.035, 0.003, BLACK, {}, 8); patch(-S, S, t1 - 0.035, t1, 0.003, BLACK, {}, 8);
      patch(-S, S, t0, t1, -0.006, WHITE, { to: this.glass }, 8);
      for (const z of dir > 0 ? [-0.35, 0.25] : [0]) { // wipers
        const a = P(z, t0 + 0.02, 0.015), b = P(z + 0.5, t0 + 0.1, 0.015), d = P(z + 0.5, t0 + 0.13, 0.015), f = P(z, t0 + 0.045, 0.015);
        if (dir > 0 || spec.color3) this.grid([[a, b], [f, d]], [dir, 0.5, 0], BLACK);
      }
      this.lastScreen = P;
    };
    screen(...c.rear, -1);
    screen(...c.front, 1);
    const xs = Array.from({ length: n + 1 }, (_, i) => i / n);
    const roof = (dy, ref, color, opts) => this.grid(xs.map((t) => across.map((s) => {
      const x = lerp(rx1, fx1, t), y = this.roofEdge(x);
      return [x - bow(s) * 0.6 * (1 - t) ** 3 + bow(s) * 0.75 * t ** 3, y + crown(s) + dy, s * this.cabinZ(y)];
    })), ref, color, opts);
    roof(0, [0, 1, 0], WHITE, { paint: true });
    if (!far) roof(-0.03, [0, -1, 0], DARK, {});
    // a lip over the rear window of the hatchbacks, a rain gutter on the old cars
    if (c.spoiler) {
      const lip = (k, dy) => across.map((s) => [rx1 - bow(s) * 0.6 + 0.03 - k, ry1 + crown(s) + dy, s * (this.cabinZ(ry1) - k * 0.25)]);
      this.grid([lip(0, 0.004), lip(c.spoiler, -0.022), lip(c.spoiler, -0.045), lip(0, -0.06)], [-1, 0.5, 0], WHITE, { paint: true });
    } else if (!far) {
      for (const s of [1, -1]) this.grid([roofline.map(([x, y]) => [x, y - 0.012, s * (this.cabinZ(y) + 0.002)]), roofline.map(([x, y]) => [x, y, s * (this.cabinZ(y) + 0.014)]), roofline.map(([x, y]) => [x, y + 0.01, s * (this.cabinZ(y) - 0.01)])], [0, 0, s], spec.seal === CHROME ? CHROME : WHITE, { paint: spec.seal !== CHROME });
    }
  }

  // ------------------------------------------------------------------------------- the small parts

  doors() {
    if (this.far) return;
    const { spec } = this, modern = !!spec.color3, { wheels, arch, tire } = spec;
    const cut = (x, y0, y1) => { for (const s of [1, -1]) this.grid([-0.004, 0.004].map((d) => Array.from({ length: 13 }, (_, i) => this.sideAt(x + d, lerp(y0, y1, i / 12), s, 0.007))), [0, 0, s], BLACK); };
    const foot = (x) => { const w = wheels.find((v) => Math.abs(x - v) < arch + 0.015); return w === undefined ? spec.sill + 0.07 : tire + Math.sqrt(Math.max(0, (arch + 0.015) ** 2 - (x - w) ** 2)); };
    for (const x of new Set(spec.doors.flat())) cut(x, foot(x), along(spec.top, x) - 0.02);
    for (const [a] of spec.doors) for (const s of [1, -1]) {
      const y = modern ? 0.83 : 0.82, [x, , z] = this.sideAt(a + 0.14, y, s);
      this.box(x, y, z + s * 0.017, modern ? 0.17 : 0.14, 0.024, 0.024, modern ? WHITE : spec.seal === CHROME ? CHROME : BLACK, { paint: modern });
    }
    // mirrors: the old cars often had only the driver's
    const [fx] = spec.windows[1][1];
    for (const s of modern ? [1, -1] : [-1]) {
      const y = along(spec.top, fx) + (modern ? 0.1 : 0.12), z = s * (this.cabinZ(y) + (modern ? 0.13 : 0.1)), r = modern ? 0.1 : 0.075;
      this.add(new THREE.SphereGeometry(1, 10, 7).scale(modern ? 0.075 : 0.03, r * 0.62, r).translate(fx - 0.06, y, z), modern ? WHITE : BLACK, { paint: modern });
      this.add(new THREE.CircleGeometry(1, 10).scale(r * 0.8, r * 0.48, 1).rotateY(-Math.PI / 2).translate(fx - 0.06 - (modern ? 0.077 : 0.032), y, z), CHROME);
      this.box(fx - 0.04, y - 0.045, z - s * (modern ? 0.09 : 0.06), 0.04, 0.03, 0.12, BLACK);
    }
  }

  wheels() {
    const { spec, HW, far } = this, { tire: r, tread: w } = spec;
    for (const x of spec.wheels) for (const s of [1, -1]) {
      const z = s * (HW - along(spec.side, r) - 0.015 - w / 2);
      const disc = (rad, wide, color, seg, out = 0, r1 = rad) => this.add(new THREE.CylinderGeometry(s > 0 ? rad : r1, s > 0 ? r1 : rad, wide, seg).rotateX(Math.PI / 2).translate(x, r, z + s * out), color);
      disc(r, w, [0.02, 0.02, 0.021], far ? 9 : 22);
      const rim = spec.wheel === 'steel' || spec.wheel === 'cap' ? r * 0.64 : r * 0.72;
      if (far) { disc(rim, w + 0.01, SILVER, 8); continue; }
      const face = w / 2;
      if (spec.wheel === 'steel') { // a dished steel disc with a hub in the middle
        disc(rim, 0.01, SILVER, 18, face); disc(rim * 0.78, 0.012, [0.2, 0.2, 0.2], 18, face + 0.001); disc(rim * 0.7, 0.03, SILVER, 14, face, rim * 0.5); disc(rim * 0.24, 0.045, BLACK, 10, face);
      } else if (spec.wheel === 'cap') { // chrome hub cap
        disc(rim, 0.01, SILVER, 18, face); disc(rim * 0.82, 0.012, [0.16, 0.16, 0.16], 18, face + 0.001); disc(rim * 0.6, 0.05, CHROME, 14, face, rim * 0.42);
      } else { // alloys and plastic covers: spokes over the dark brake
        disc(rim, 0.01, SILVER, 20, face); disc(rim * 0.9, 0.012, DARK, 20, face + 0.001); disc(rim * 0.24, 0.03, SILVER, 12, face);
        const n = spec.wheel === 'alloy' ? 5 : 7;
        for (let i = 0; i < n; i++) for (const d of spec.wheel === 'alloy' ? [-0.13, 0.13] : [0]) {
          const g = new THREE.BoxGeometry(d ? 0.024 : 0.05, rim * 0.78, 0.018).translate(0, rim * 0.55, 0).rotateZ((i / n) * Math.PI * 2 + d).translate(x, r, z + s * (face + 0.006));
          this.add(g, SILVER);
        }
      }
    }
  }

  /** Seats, dashboard and steering wheel (on the left). */
  interior() {
    if (this.far) return;
    const { spec, HW } = this, [[rx0], [rx1]] = spec.cabin.rear, [[fx0], [fx1]] = spec.cabin.front, belt = along(spec.top, (rx0 + fx0) / 2);
    const cloth = spec.color3 ? [0.045, 0.047, 0.052] : [0.16, 0.12, 0.085], b = spec.windows[1][0][0];
    const x0 = rx1 - 0.05, x1 = fx0 - 0.25, m = (x0 + x1) / 2;
    this.box(m, 0.45, 0, x1 - x0, 0.1, 2 * HW - 0.3, DARK); // floor
    for (const s of [1, -1]) this.box(m, (belt + 0.45) / 2, s * (HW - 0.14), x1 - x0, belt - 0.47, 0.03, DARK); // door trim
    this.box(x1 + 0.03, belt - 0.12, 0, 0.42, 0.2, 2 * HW - 0.36, DARK); // dashboard
    this.box((rx0 + x0) / 2 + 0.1, belt - 0.05, 0, Math.max(0.1, x0 - rx0 - 0.1), 0.03, 2 * HW - 0.4, DARK); // parcel shelf
    const seat = (x, z, w) => {
      this.box(x, 0.62, z, 0.5, 0.14, w, cloth);
      this.add(new THREE.BoxGeometry(0.11, w > 1 ? 0.5 : 0.6, w).translate(0, w > 1 ? 0.25 : 0.3, 0).rotateZ(0.22).translate(x - 0.24, 0.64, z), cloth);
      if (spec.color3) this.add(new THREE.BoxGeometry(0.08, 0.16, 0.24).translate(x - 0.4, 1.28, z), cloth);
    };
    for (const z of [-0.36, 0.36]) seat(b + 0.18, z, 0.48);
    seat(Math.max(b - 0.72, x0 + 0.46), 0, 1.16);
    this.add(new THREE.TorusGeometry(0.18, 0.013, 5, 16).rotateY(Math.PI / 2).rotateZ(0.4).translate(b + 0.66, belt + 0.04, -0.36), BLACK);
  }

  /** The driver, only in cars that move. */
  driver() {
    const x = this.spec.windows[1][0][0] + 0.12, z = -0.36, out = [], put = (g, c) => this.add(g, c, { to: out, paint: c === WHITE });
    put(new THREE.CylinderGeometry(0.12, 0.16, 0.5, 8).scale(0.8, 1, 1.3).rotateZ(0.15).translate(x, 0.88, z), WHITE);
    put(new THREE.SphereGeometry(0.105, 9, 7).scale(0.95, 1.2, 0.85).translate(x - 0.02, 1.22, z), rgb('#d3a083'));
    put(new THREE.SphereGeometry(0.112, 9, 7).scale(0.95, 1, 0.92).translate(x - 0.045, 1.255, z), rgb('#3a2a1e'));
    for (const s of [1, -1]) put(new THREE.CylinderGeometry(0.035, 0.045, 0.5, 6).rotateZ(-1.15).translate(x + 0.26, 0.98, z + s * 0.16), WHITE);
    return this.finish(out);
  }

  finish(list) {
    const g = mergeVertices(mergeGeometries(list)).translate(-this.spec.L / 2, 0, 0);
    g.userData.shared = true; // kept when an area is thrown away
    return g;
  }

  build() {
    const { spec } = this;
    this.skin(); this.cabin(); this.bumper(); spec.details(this); this.doors(); this.interior(); this.wheels();
    return { body: this.finish(this.body), glass: this.far ? null : this.finish(this.glass), driver: this.far ? null : this.driver() };
  }

  /** Middle of the number plates, just clear of the skin. */
  plates() {
    const { spec } = this, out = spec.bumper ? 0.088 : 0.016;
    return ['front', 'rear'].map((end, i) => {
      const y = spec.plate[i], dir = i ? -1 : 1, o = spec.bumper && !i ? out : 0.016;
      const x = [-0.05, 0, 0.05].map((d) => this.endAt(end, 0, y + d, o)[0]).reduce((a, b) => (a * dir > b * dir ? a : b));
      return new THREE.Vector3(x - spec.L / 2, y, 0);
    });
  }
}

/** type -> { near, far, plates }: made once, when first needed. */
const models = new Map();
export function carModel(type) {
  if (!models.has(type)) {
    const spec = CARS[type], near = new CarBuilder(spec, false);
    models.set(type, { near: near.build(), far: new CarBuilder(spec, true).build(), plates: near.plates() });
  }
  return models.get(type);
}

/** Car paint, trim and lamps in one material: fx.x marks the paint, fx.y what glows. */
export function carMaterial() {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.1, emissive: 0xffffff, emissiveIntensity: 0 });
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 fx;\nvarying vec2 vFx;')
      .replace('#include <color_vertex>', `vFx = fx;
        vColor = vec4( color, 1.0 );
        #ifdef USE_INSTANCING_COLOR
          vColor.rgb *= mix( vec3( 1.0 ), instanceColor.rgb, fx.x );
        #endif`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vFx;')
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = mix( roughness, 0.24, vFx.x );')
      .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance *= vColor.rgb * vFx.y;');
  };
  m.customProgramCacheKey = () => 'car';
  m.userData.shared = true;
  return m;
}
