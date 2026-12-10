import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { Rng } from './util.js';

// Procedural deciduous trees: tapered trunk and branches, crowns of leaf cards with
// spherical normals (so the crown shades like a volume), and darker cards inside the crown.

const SPECIES = {
  linden: { h: [9, 13], crown: [3.4, 4.2], crownBase: 0.35, branches: 7, cards: 64, card: [1.5, 2.2], tile: 0, bark: 'bark', lean: 0.55 },
  maple: { h: [8, 11], crown: [3.6, 3.6], crownBase: 0.3, branches: 6, cards: 58, card: [1.5, 2.3], tile: 1, bark: 'bark', lean: 0.6 },
  birch: { h: [9, 14], crown: [2.2, 3.8], crownBase: 0.4, branches: 6, cards: 48, card: [1.2, 1.8], tile: 2, bark: 'birch', lean: 0.35, slim: true },
  poplar: { h: [16, 22], crown: [1.9, 7.0], crownBase: 0.18, branches: 9, cards: 66, card: [1.4, 2.0], tile: 3, bark: 'bark', lean: 0.15 },
  shrub: { h: [1.6, 2.4], crown: [1.4, 1.0], crownBase: 0.0, branches: 0, cards: 22, card: [1.0, 1.4], tile: 0, bark: 'bark', lean: 0, shrub: true },
};

function tube(p0, p1, r0, r1, seg = 6) {
  const len = p0.distanceTo(p1);
  const g = new THREE.CylinderGeometry(r1, r0, len, seg, 1, true);
  g.translate(0, len / 2, 0);
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), p1.clone().sub(p0).normalize());
  g.applyQuaternion(q);
  g.translate(p0.x, p0.y, p0.z);
  // bark uv: around x, along y in metres
  const uv = g.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * Math.max(1, r0 * 12), uv.getY(i) * len * 0.8);
  return g;
}

// tree models are made once and shared by every area the world builds (see world.js)
const treeCache = new Map();
function sharedTree(kind, seed, lite = false) {
  const key = `${kind}:${seed}:${lite}`;
  if (!treeCache.has(key)) {
    const t = makeTree(kind, seed, lite);
    for (const g of [t.leaves, t.wood]) if (g) g.userData.shared = true;
    treeCache.set(key, t);
  }
  return treeCache.get(key);
}

function makeTree(kind, seed, lite = false) {
  const sp = { ...SPECIES[kind] };
  // the distant model has no branches and fewer, bigger cards spread through the whole crown
  if (lite) { sp.cards = Math.round(sp.cards * 0.5); sp.branches = 0; sp.card = [sp.card[0] * 1.5, sp.card[1] * 1.5]; }
  const rng = new Rng(seed);
  const H = sp.h[0] + rng.next() * (sp.h[1] - sp.h[0]);
  const wood = [];
  const leaves = [];
  const trunkTop = new THREE.Vector3((rng.next() - 0.5) * 0.4, H * (sp.shrub ? 0.2 : 0.72), (rng.next() - 0.5) * 0.4);
  const r0 = sp.shrub ? 0.03 : (sp.slim ? 0.13 : 0.18) * (H / 11);
  if (!sp.shrub) {
    const mid = new THREE.Vector3(trunkTop.x * 0.3 + (rng.next() - 0.5) * 0.2, H * 0.35, trunkTop.z * 0.3 + (rng.next() - 0.5) * 0.2);
    wood.push(tube(new THREE.Vector3(0, -0.2, 0), mid, r0 * 1.15, r0 * 0.85, 7));
    wood.push(tube(mid, trunkTop, r0 * 0.85, r0 * 0.4, 7));
  }
  const crownR = sp.crown[0] * (H / ((sp.h[0] + sp.h[1]) / 2));
  const crownH = sp.crown[1] * (H / ((sp.h[0] + sp.h[1]) / 2));
  const crownC = new THREE.Vector3(trunkTop.x, sp.shrub ? H * 0.5 : H - crownH, trunkTop.z);
  const tips = [];
  for (let b = 0; b < sp.branches; b++) {
    const a = (b / sp.branches) * Math.PI * 2 + rng.next() * 0.6;
    const startY = H * (sp.crownBase + rng.next() * (0.72 - sp.crownBase));
    const t = startY / trunkTop.y;
    const start = new THREE.Vector3(trunkTop.x * t, startY, trunkTop.z * t);
    const out = crownR * (0.55 + rng.next() * 0.45);
    const end = new THREE.Vector3(start.x + Math.cos(a) * out, startY + (H - startY) * (0.4 + rng.next() * sp.lean), start.z + Math.sin(a) * out);
    wood.push(tube(start, end, r0 * 0.42, r0 * 0.12, 5));
    tips.push(end);
  }
  tips.push(trunkTop.clone().add(new THREE.Vector3(0, crownH * 0.4, 0)));

  // leaf cards on an ellipsoid around the crown, biased towards branch tips
  const atlasU = (sp.tile % 2) * 0.5, atlasV = sp.tile < 2 ? 0.5 : 0;
  const center = sp.shrub ? new THREE.Vector3(0, H * 0.5, 0) : new THREE.Vector3(trunkTop.x, H - crownH * 0.9, trunkTop.z);
  for (let k = 0; k < sp.cards; k++) {
    let p;
    // cluster around branch tips; without branches that would pile everything on the trunk top
    if (tips.length > 1 && rng.chance(0.55)) {
      const tp = rng.pick(tips);
      p = tp.clone().add(new THREE.Vector3((rng.next() - 0.5) * 1.6, (rng.next() - 0.5) * 1.4, (rng.next() - 0.5) * 1.6));
    } else {
      const th = rng.next() * Math.PI * 2, ph = Math.acos(rng.next() * 1.8 - 0.9), rr = 0.45 + Math.sqrt(rng.next()) * 0.55;
      p = new THREE.Vector3(Math.cos(th) * Math.sin(ph) * crownR * rr, Math.cos(ph) * crownH * rr, Math.sin(th) * Math.sin(ph) * crownR * rr).add(center);
    }
    const s = sp.card[0] + rng.next() * (sp.card[1] - sp.card[0]);
    const g = new THREE.PlaneGeometry(s, s);
    g.rotateZ(rng.next() * Math.PI * 2);
    g.rotateX((rng.next() - 0.5) * 2.2);
    g.rotateY(rng.next() * Math.PI * 2);
    g.translate(p.x, p.y, p.z);
    const uv = g.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, atlasU + uv.getX(i) * 0.5, atlasV + uv.getY(i) * 0.5);
    // spherical normals and crown AO in vertex colours
    const pos = g.attributes.position;
    const nor = g.attributes.normal;
    const col = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      const v = new THREE.Vector3().fromBufferAttribute(pos, i).sub(center);
      const n = v.clone().multiply(new THREE.Vector3(1 / crownR, 1 / crownH, 1 / crownR));
      const depth = Math.min(1, n.length());
      n.normalize();
      nor.setXYZ(i, n.x, n.y * 0.9 + 0.15, n.z);
      const k2 = (0.55 + 0.45 * depth) * (0.9 + 0.2 * rng.next()) * (0.85 + 0.15 * Math.max(0, n.y));
      col[i * 3] = col[i * 3 + 1] = col[i * 3 + 2] = k2;
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    leaves.push(g);
  }
  for (const w of wood) {
    const c = new Float32Array(w.attributes.position.count * 3).fill(1);
    w.setAttribute('color', new THREE.BufferAttribute(c, 3));
  }
  return {
    wood: wood.length ? mergeGeometries(wood) : null,
    leaves: mergeGeometries(leaves),
    height: H,
    trunkR: r0,
  };
}

export class Vegetation {
  constructor(M, { variants = 2 } = {}) {
    this.M = M;
    this.variants = variants;
    this.trees = { linden: [], maple: [], birch: [], poplar: [], shrub: [] };
    this.tufts = [];
  }

  addTree(kind, x, y, z, rng, scale = 1, lite = false) {
    this.trees[kind].push({ x, y, z, ry: rng.next() * Math.PI * 2, s: scale * (0.85 + rng.next() * 0.3), lite });
  }

  addTuft(x, y, z, rng, s = 1) {
    this.tufts.push({ x, y, z, ry: rng.next() * Math.PI, s: s * (0.6 + rng.next() * 0.7), v: rng.chance(0.25) ? 1 : 0 });
  }

  build(scene) {
    const meshes = [];
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), p = new THREE.Vector3(), s = new THREE.Vector3();
    for (const [kind, list] of Object.entries(this.trees)) {
      if (!list.length) continue;
      // three variants per species, instances spread across them
      const nv = kind === 'shrub' ? 1 : this.variants;
      const variants = Array.from({ length: nv }, (_, i) => [sharedTree(kind, 1000 + i * 77 + kind.length * 13), i, false]);
      if (kind !== 'shrub' && list.some((t) => t.lite)) variants.push([sharedTree(kind, 999 + kind.length, true), -1, true]);
      const near = list.filter((t) => !t.lite);
      variants.forEach(([v, vi, lite]) => {
        const inst = lite ? list.filter((t) => t.lite) : near.filter((_, i) => i % nv === vi);
        if (!inst.length) return;
        const barkMat = SPECIES[kind].bark === 'birch' ? this.M.birch : this.M.bark;
        const parts = [[v.leaves, this.M.leaves]];
        if (v.wood) parts.push([v.wood, barkMat]);
        for (const [geo, mat] of parts) {
          const im = new THREE.InstancedMesh(geo, mat, inst.length);
          inst.forEach((t, i) => {
            e.set(0, t.ry, 0);
            q.setFromEuler(e);
            m4.compose(p.set(t.x, t.y, t.z), q, s.set(t.s, t.s, t.s));
            im.setMatrixAt(i, m4);
          });
          im.castShadow = true;
          im.receiveShadow = true;
          im.computeBoundingSphere();
          scene.add(im);
          meshes.push(im);
        }
      });
    }
    if (this.tufts.length) {
      // two crossed cards per tuft; variant picks the left or right half of the atlas
      const mk = (vi) => {
        const a = new THREE.PlaneGeometry(0.55, 0.32);
        a.translate(0, 0.15, 0);
        const b = a.clone().rotateY(Math.PI / 2);
        const g = mergeGeometries([a, b]);
        const uv = g.attributes.uv;
        for (let i = 0; i < uv.count; i++) uv.setX(i, vi * 0.5 + uv.getX(i) * 0.5);
        const n = g.attributes.normal;
        for (let i = 0; i < n.count; i++) n.setXYZ(i, 0, 1, 0);
        const c = new Float32Array(g.attributes.position.count * 3);
        const pos = g.attributes.position;
        for (let i = 0; i < pos.count; i++) { const k = 0.85 + pos.getY(i) * 1.2; c[i * 3] = c[i * 3 + 1] = c[i * 3 + 2] = k; }
        g.setAttribute('color', new THREE.BufferAttribute(c, 3));
        return g;
      };
      for (const vi of [0, 1]) {
        const list = this.tufts.filter((t) => t.v === vi);
        if (!list.length) continue;
        const im = new THREE.InstancedMesh(mk(vi), this.M.tufts, list.length);
        list.forEach((t, i) => {
          e.set(0, t.ry, 0);
          q.setFromEuler(e);
          m4.compose(p.set(t.x, t.y, t.z), q, s.set(t.s, t.s * (0.8 + (i % 5) * 0.1), t.s));
          im.setMatrixAt(i, m4);
        });
        im.receiveShadow = true;
        im.computeBoundingSphere();
        scene.add(im);
        meshes.push(im);
      }
    }
    return meshes;
  }
}
