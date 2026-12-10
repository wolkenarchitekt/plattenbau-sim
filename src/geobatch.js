import * as THREE from 'three';

const _v = new THREE.Vector3();
const _n = new THREE.Vector3();
const _m3 = new THREE.Matrix3();
const _m4 = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _s = new THREE.Vector3();
const _p = new THREE.Vector3();
const UNIT_BOX = new THREE.BoxGeometry(1, 1, 1);

/**
 * Collects static geometry into one mesh per material (and shadow flags) so the whole
 * estate renders in a few dozen draw calls. Every vertex carries a colour that the
 * materials multiply in (vertexColors), used for per-building tints and baked AO.
 */
export class GeoBatch {
  /** chunk: grid size in metres for splitting shadow-casting geometry, so it can be culled. */
  constructor({ chunk = 0, castOnlyChunked = false } = {}) {
    this.groups = new Map();
    this.chunk = chunk;
    this.castOnlyChunked = castOnlyChunked; // only the heavy facade materials cast shadows
    this.noCast = false; // set while adding distant, low-detail geometry
  }

  group(mat, cast = true, receive = true, x = 0, z = 0) {
    cast = cast && !this.noCast && (!this.castOnlyChunked || !!mat.userData.chunk);
    let key = mat.uuid + (cast ? '|c' : '') + (receive ? '|r' : '');
    if (cast && this.chunk && mat.userData.chunk) key += '#' + Math.floor(x / this.chunk) + ',' + Math.floor(z / this.chunk);
    let g = this.groups.get(key);
    if (!g) {
      g = { mat, cast, receive, pos: [], nor: [], uv: [], col: [], idx: [], parts: [] };
      this.groups.set(key, g);
    }
    return g;
  }

  /**
   * Quad from four corners, counter-clockwise seen from the front.
   * uv: [u0,v0, u1,v1, u2,v2, u3,v3]; col: [r,g,b] or four [r,g,b].
   */
  quad(mat, a, b, c, d, n, uv, col, opts) {
    const g = this.group(mat, opts?.cast ?? true, opts?.receive ?? true, a.x, a.z);
    const base = g.pos.length / 3;
    g.pos.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z, d.x, d.y, d.z);
    for (let i = 0; i < 4; i++) g.nor.push(n.x, n.y, n.z);
    for (let i = 0; i < 8; i++) g.uv.push(uv[i]);
    if (Array.isArray(col[0])) for (const cc of col) g.col.push(cc[0], cc[1], cc[2]);
    else for (let i = 0; i < 4; i++) g.col.push(col[0], col[1], col[2]);
    // wind the triangles so they face along n, whatever order the corners came in
    _v.subVectors(b, a);
    _p.subVectors(c, a);
    _v.cross(_p);
    if (_v.dot(n) >= 0) g.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    else g.idx.push(base, base + 2, base + 1, base, base + 3, base + 2);
  }

  /**
   * Add an arbitrary geometry. uv: 'keep' (own uvs * uvScale) or 'world' (planar projection
   * on the dominant axis, scaled by uvScale = repeats per metre).
   */
  add(mat, geom, matrix, { color = [1, 1, 1], uv = 'keep', uvScale = 1, uvOffset = null, aoFn = null, cast = true, receive = true } = {}) {
    const P = geom.attributes.position, N = geom.attributes.normal, U = geom.attributes.uv, C = geom.attributes.color;
    _v.fromBufferAttribute(P, 0).applyMatrix4(matrix);
    const g = this.group(mat, cast, receive, _v.x, _v.z);
    _m3.getNormalMatrix(matrix);
    const flip = matrix.determinant() < 0;
    const base = g.pos.length / 3;
    const su = Array.isArray(uvScale) ? uvScale[0] : uvScale, sv = Array.isArray(uvScale) ? uvScale[1] : uvScale;
    const ou = uvOffset ? uvOffset[0] : 0, ov = uvOffset ? uvOffset[1] : 0;
    for (let i = 0; i < P.count; i++) {
      _v.fromBufferAttribute(P, i).applyMatrix4(matrix);
      if (N) _n.fromBufferAttribute(N, i).applyMatrix3(_m3).normalize(); else _n.set(0, 1, 0);
      g.pos.push(_v.x, _v.y, _v.z);
      g.nor.push(_n.x, _n.y, _n.z);
      let u = 0, v = 0;
      if (uv === 'world') {
        const ax = Math.abs(_n.x), ay = Math.abs(_n.y), az = Math.abs(_n.z);
        if (ay >= ax && ay >= az) { u = _v.x; v = -_v.z; }
        else if (ax >= az) { u = _n.x > 0 ? -_v.z : _v.z; v = _v.y; }
        else { u = _n.z > 0 ? _v.x : -_v.x; v = _v.y; }
        u *= su; v *= sv;
      } else if (U) {
        u = U.getX(i) * su; v = U.getY(i) * sv;
      }
      g.uv.push(u + ou, v + ov);
      let r = color[0], gg = color[1], b = color[2];
      if (C) { r *= C.getX(i); gg *= C.getY(i); b *= C.getZ(i); }
      if (aoFn) { const k = aoFn(_v, _n); r *= k; gg *= k; b *= k; }
      g.col.push(r, gg, b);
    }
    if (geom.index) {
      const I = geom.index;
      for (let i = 0; i < I.count; i += 3) {
        const a = base + I.getX(i), b = base + I.getX(i + 1), c = base + I.getX(i + 2);
        if (flip) g.idx.push(a, c, b); else g.idx.push(a, b, c);
      }
    } else {
      for (let i = 0; i < P.count; i += 3) {
        if (flip) g.idx.push(base + i, base + i + 2, base + i + 1); else g.idx.push(base + i, base + i + 1, base + i + 2);
      }
    }
  }

  /** Place a geometry with an inline transform. */
  place(mat, geom, x, y, z, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1, opts) {
    _e.set(rx, ry, rz, 'YXZ');
    _q.setFromEuler(_e);
    _m4.compose(_p.set(x, y, z), _q, _s.set(sx, sy, sz));
    this.add(mat, geom, _m4, opts);
  }

  /** Axis-aligned (optionally y-rotated) box from centre and size, world-mapped UVs by default. */
  box(mat, cx, cy, cz, sx, sy, sz, opts = {}) {
    const ry = opts.ry ?? 0;
    this.place(mat, UNIT_BOX, cx, cy, cz, 0, ry, 0, sx, sy, sz, { uv: 'world', uvScale: mat.userData.uvScale ?? 1, ...opts });
  }

  /** The collected geometry as typed arrays, one entry per group (to keep, and append later). */
  snapshot() {
    const out = [];
    for (const [key, g] of this.groups) {
      if (!g.idx.length) continue;
      out.push({ key, mat: g.mat, cast: g.cast, receive: g.receive, pos: Float32Array.from(g.pos), nor: Float32Array.from(g.nor), uv: Float32Array.from(g.uv), col: Float32Array.from(g.col), idx: Uint32Array.from(g.idx) });
    }
    return out;
  }

  /** Append geometry kept with snapshot() (from a batch with the same chunk settings); not copied until build(). */
  append(groups) {
    for (const s of groups) {
      let g = this.groups.get(s.key);
      if (!g) { g = { mat: s.mat, cast: s.cast, receive: s.receive, pos: [], nor: [], uv: [], col: [], idx: [], parts: [] }; this.groups.set(s.key, g); }
      g.parts.push(s);
    }
  }

  build(parent) {
    const steps = this.buildSteps(parent);
    let r = steps.next();
    while (!r.done) r = steps.next();
    return r.value;
  }

  /** build() one mesh at a time, yielding in between (for building while the scene runs). */
  *buildSteps(parent) {
    const meshes = [];
    for (const g of this.groups.values()) {
      const pieces = [{ pos: g.pos, nor: g.nor, uv: g.uv, col: g.col, idx: g.idx }, ...g.parts].filter((p) => p.idx.length);
      if (!pieces.length) continue;
      let nv = 0, ni = 0;
      for (const p of pieces) { nv += p.pos.length / 3; ni += p.idx.length; }
      const pos = new Float32Array(nv * 3), nor = new Float32Array(nv * 3), uv = new Float32Array(nv * 2), col = new Float32Array(nv * 3);
      const idx = nv > 65535 ? new Uint32Array(ni) : new Uint16Array(ni);
      let v = 0, k = 0, done = 0;
      for (const p of pieces) {
        pos.set(p.pos, v * 3); nor.set(p.nor, v * 3); uv.set(p.uv, v * 2); col.set(p.col, v * 3);
        const pi = p.idx, n = pi.length;
        for (let i = 0; i < n; i++) idx[k + i] = pi[i] + v;
        v += p.pos.length / 3; k += n;
        done += n;
        if (done > 60000) { done = 0; yield; }
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
      geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
      geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
      geo.setIndex(new THREE.BufferAttribute(idx, 1));
      geo.computeBoundingSphere();
      const mesh = new THREE.Mesh(geo, g.mat);
      mesh.castShadow = g.cast;
      mesh.receiveShadow = g.receive;
      mesh.matrixAutoUpdate = false;
      mesh.updateMatrix();
      parent.add(mesh);
      meshes.push(mesh);
      yield;
    }
    this.groups.clear();
    return meshes;
  }
}
