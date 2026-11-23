import * as THREE from 'three';
import { Rng, clamp } from './util.js';
import { GeoBatch } from './geobatch.js';

// ----------------------------------------------------------------------------- glow points

const glowVert = /* glsl */ `
attribute float aSize;
attribute vec3 aColor;
attribute float aAlpha;
uniform float uScale;
varying vec3 vColor;
varying float vAlpha;
#include <fog_pars_vertex>
void main() {
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mvPosition;
  gl_PointSize = aSize * projectionMatrix[1][1] * uScale / -mvPosition.z;
  vColor = aColor;
  vAlpha = aAlpha;
  #include <fog_vertex>
}
`;
const glowFrag = /* glsl */ `
uniform sampler2D uMap;
uniform float uOpacity;
uniform float uFogFade;
varying vec3 vColor;
varying float vAlpha;
#include <fog_pars_fragment>
void main() {
  vec4 t = texture2D(uMap, gl_PointCoord);
  float a = t.a * vAlpha * uOpacity;
  #ifdef USE_FOG
    float f = 1.0 - exp(-fogDensity * fogDensity * vFogDepth * vFogDepth);
    a *= 1.0 - f * uFogFade;
  #endif
  gl_FragColor = vec4(vColor * t.rgb, a);
  #include <colorspace_fragment>
}
`;

/** Camera-facing sprites in one draw call: lamp halos, aviation lights, smoke puffs. */
export class GlowPoints {
  constructor(map, { additive = true, fogFade = 0.85, fog = true } = {}) {
    this.items = [];
    this.uniforms = THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uScale: { value: 400 }, uOpacity: { value: 1 }, uFogFade: { value: fogFade } }]);
    this.uniforms.uMap = { value: map };
    this.material = new THREE.ShaderMaterial({
      uniforms: this.uniforms, vertexShader: glowVert, fragmentShader: glowFrag,
      transparent: true, depthWrite: false, fog, blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
  }
  add(pos, size, color, alpha = 1) {
    this.items.push({ pos: pos.clone(), size, color: new THREE.Color(color), alpha });
    return this.items.length - 1;
  }
  build(scene) {
    const n = this.items.length;
    const g = new THREE.BufferGeometry();
    this.pos = new Float32Array(n * 3);
    this.size = new Float32Array(n);
    this.col = new Float32Array(n * 3);
    this.alpha = new Float32Array(n);
    this.items.forEach((it, i) => {
      it.pos.toArray(this.pos, i * 3);
      this.size[i] = it.size;
      it.color.toArray(this.col, i * 3);
      this.alpha[i] = it.alpha;
    });
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    g.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1));
    g.setAttribute('aColor', new THREE.BufferAttribute(this.col, 3));
    g.setAttribute('aAlpha', new THREE.BufferAttribute(this.alpha, 1));
    this.geometry = g;
    this.points = new THREE.Points(g, this.material);
    this.points.frustumCulled = false;
    this.points.renderOrder = 5;
    scene.add(this.points);
    return this.points;
  }
  touch() {
    for (const k of ['position', 'aSize', 'aAlpha']) this.geometry.attributes[k].needsUpdate = true;
  }
}

// ------------------------------------------------------------------------------ far blocks

/** A ring of low-detail slabs and towers so the estate seems to go on forever. */
export function farBlocks(scene, T, rng, avoid) {
  const mat = new THREE.MeshStandardMaterial({
    map: T.far.map, emissiveMap: T.far.emissiveMap, emissive: 0xffffff, emissiveIntensity: 0, roughness: 0.92,
  });
  const roof = new THREE.MeshStandardMaterial({ color: 0x4a4844, roughness: 0.95 });
  mat.userData.uvScale = 1;
  const b = new GeoBatch();
  const g = new THREE.BoxGeometry(1, 1, 1);
  let placed = 0;
  for (let tries = 0; tries < 600 && placed < 95; tries++) {
    const a = rng.next() * Math.PI * 2;
    const r = 210 + rng.next() ** 0.8 * 560;
    const x = Math.cos(a) * r, z = Math.sin(a) * r;
    if (avoid(x, z, r)) continue;
    const tower = rng.chance(0.22);
    const floors = tower ? rng.pick([18, 21, 22]) : rng.pick([5, 6, 6, 11, 11, 11]);
    const H = 1.2 + floors * 2.8 + 0.9;
    const Lx = tower ? 24 + rng.next() * 6 : 43.2 + rng.int(0, 5) * 14.4;
    const Dz = tower ? 20 : 12;
    const ry = Math.round(a / (Math.PI / 2)) * (Math.PI / 2) + (rng.chance(0.2) ? Math.PI / 2 : 0);
    const m = new THREE.Matrix4().compose(new THREE.Vector3(x, H / 2, z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), ry), new THREE.Vector3(Lx, H, Dz));
    const k = 0.85 + rng.next() * 0.2;
    // uv: one texture repeat = 6 bays x 8 floors = 18 m x 22.4 m
    b.add(mat, g, m, { uv: 'world', uvScale: [1 / 18, 1 / 22.4], uvOffset: [rng.next(), (-1.2 / 22.4)], color: [k, k * 0.98, k * 0.95], cast: false, receive: false });
    const rm = new THREE.Matrix4().compose(new THREE.Vector3(x, H + 0.05, z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), ry), new THREE.Vector3(Lx - 0.1, 0.1, Dz - 0.1));
    b.add(roof, g, rm, { cast: false, receive: false });
    placed++;
  }
  roof.vertexColors = true;
  mat.vertexColors = true;
  b.build(scene);
  return mat;
}

// ---------------------------------------------------------------------- TV tower, chimneys

export class Skyline {
  constructor(scene, T) {
    this.group = new THREE.Group();
    scene.add(this.group);
    this.mats = [];
    const mk = (base) => {
      const m = new THREE.MeshBasicMaterial({ color: base, fog: false });
      m.userData.base = new THREE.Color(base);
      this.mats.push(m);
      return m;
    };
    // Fernsehturm am Alex: ~9.7 km WSW of Marzahn. Placed at 2.4 km and scaled to keep the same angular size.
    const k = 0.25;
    const tv = new THREE.Group();
    tv.position.set(-2340, 0, 540);
    const concrete = mk('#9a9a96');
    const shaft = new THREE.CylinderGeometry(9.5 * k * 0.5, 32 * k * 0.5, 205 * k, 20);
    shaft.translate(0, (205 * k) / 2, 0);
    tv.add(new THREE.Mesh(shaft, concrete));
    const ball = new THREE.SphereGeometry(16 * k, 24, 16);
    ball.translate(0, 212 * k, 0);
    tv.add(new THREE.Mesh(ball, mk('#b4b8bc')));
    const upper = new THREE.CylinderGeometry(4 * k, 4.6 * k, 50 * k, 12);
    upper.translate(0, 235 * k, 0);
    tv.add(new THREE.Mesh(upper, concrete));
    const ant = new THREE.CylinderGeometry(0.9 * k, 2.2 * k, 110 * k, 8);
    ant.translate(0, 313 * k, 0);
    tv.add(new THREE.Mesh(ant, mk('#b85a4a')));
    this.group.add(tv);
    this.tvTop = new THREE.Vector3(-2340, 368 * k, 540);
    this.tvBall = new THREE.Vector3(-2340, 212 * k, 540);

    // Heizkraftwerk chimneys to the south-west, with brown-coal smoke
    this.chimneys = [];
    const cm = mk('#8d8a84');
    for (let i = 0; i < 3; i++) {
      const p = new THREE.Vector3(-900 + i * 46, 0, 1500 + i * 12);
      const h = 72 + (i === 1 ? 8 : 0);
      const g = new THREE.CylinderGeometry(1.6, 3.6, h, 12);
      g.translate(0, h / 2, 0);
      const mesh = new THREE.Mesh(g, cm);
      mesh.position.copy(p);
      this.group.add(mesh);
      this.chimneys.push(new THREE.Vector3(p.x, h, p.z));
    }
    const hall = new THREE.BoxGeometry(180, 34, 60);
    hall.translate(-860, 17, 1560);
    this.group.add(new THREE.Mesh(hall, mk('#7f7d78')));

    this.smoke = new GlowPoints(T.smoke, { additive: false, fog: false });
    this.smoke.material.depthTest = true;
    this.puffs = [];
    const rng = new Rng(4);
    for (const c of this.chimneys) {
      for (let k2 = 0; k2 < 28; k2++) {
        const age = rng.next();
        this.puffs.push({ origin: c, age, seed: rng.next() });
        this.smoke.add(c, 10, '#8a8478', 0.5);
      }
    }
    this.smoke.build(scene);
    this.lights = new GlowPoints(T.glow, { fog: false });
    this.lights.add(this.tvTop, 7, '#ff2010', 1);
    this.lights.add(this.tvBall.clone().add(new THREE.Vector3(0, 4.3, 0)), 3, '#ff2010', 1);
    for (const c of this.chimneys) this.lights.add(c.clone().add(new THREE.Vector3(0, 1, 0)), 5, '#ff2010', 1);
    this.lights.build(scene);
    // the lit restaurant band on the sphere
    this.ballGlow = new GlowPoints(T.glow, { fog: false });
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      this.ballGlow.add(this.tvBall.clone().add(new THREE.Vector3(Math.cos(a) * 4.05, 0, Math.sin(a) * 4.05)), 2.2, '#ffd8a0', 0.8);
    }
    this.ballGlow.build(scene);
  }

  /** Haze the far silhouettes towards the fog colour. */
  setAtmosphere(fogColor, night, uScale) {
    for (const m of this.mats) {
      m.color.copy(m.userData.base).multiplyScalar(1 - night * 0.85).lerp(fogColor, 0.62 - night * 0.2);
    }
    this.night = night;
    this.lights.uniforms.uOpacity.value = 0.25 + night;
    this.ballGlow.uniforms.uOpacity.value = night;
    for (const g of [this.smoke, this.lights, this.ballGlow]) g.uniforms.uScale.value = uScale;
    this.smokeColor = new THREE.Color('#8a8478').multiplyScalar(1 - night * 0.8).lerp(fogColor, 0.45);
  }

  update(dt, t) {
    const s = this.smoke;
    this.puffs.forEach((p, i) => {
      p.age += dt / 70;
      if (p.age > 1) p.age -= 1;
      const a = p.age;
      const x = p.origin.x + a * 260 + Math.sin(p.seed * 20 + t * 0.05) * 6 * a;
      const y = p.origin.y + a * 70 + Math.sqrt(a) * 20;
      const z = p.origin.z - a * 80 + (p.seed - 0.5) * 30 * a;
      s.pos[i * 3] = x; s.pos[i * 3 + 1] = y; s.pos[i * 3 + 2] = z;
      s.size[i] = 12 + a * 90;
      s.alpha[i] = Math.min(1, a * 12) * (1 - a) * 0.75;
      if (this.smokeColor) this.smokeColor.toArray(s.col, i * 3);
    });
    s.geometry.attributes.aColor.needsUpdate = true;
    s.touch();
    const blink = (Math.sin(t * 3.1) > 0.2 ? 1 : 0.25) * (0.3 + (this.night ?? 0));
    this.lights.uniforms.uOpacity.value = blink;
  }
}

// ------------------------------------------------------------------------------ the crane

function latticeBox(w, h, d, mod = 1.8) {
  const g = new THREE.BoxGeometry(w, h, d);
  const uv = g.attributes.uv;
  // face order px, nx, py, ny, pz, nz; 4 verts each
  const dims = [[d, h], [d, h], [w, d], [w, d], [w, h], [w, h]];
  for (let f = 0; f < 6; f++) for (let i = 0; i < 4; i++) {
    const k = f * 4 + i;
    uv.setXY(k, uv.getX(k) * Math.max(1, Math.round(dims[f][0] / mod)), uv.getY(k) * Math.max(1, Math.round(dims[f][1] / mod)));
  }
  return g;
}

export class Crane {
  constructor(scene, M, T, x, z, { mastH = 44, jib = 40, counter = 13, ry = 0 } = {}) {
    this.group = new THREE.Group();
    this.group.position.set(x, 0, z);
    scene.add(this.group);
    const lat = new THREE.MeshStandardMaterial({ map: T.lattice, alphaTest: 0.5, side: THREE.DoubleSide, color: 0xc0501e, roughness: 0.6, metalness: 0.3 });
    const paint = new THREE.MeshStandardMaterial({ color: 0xc0501e, roughness: 0.55, metalness: 0.2 });
    const cabMat = new THREE.MeshStandardMaterial({ color: 0xd8d2bc, roughness: 0.6 });
    // static parts are batched per moving parent: base, slewing part
    const batches = new Map();
    const add = (geo, mat, parent, px, py, pz) => {
      if (parent === this.group || parent === this.slew) {
        if (!batches.has(parent)) batches.set(parent, new GeoBatch());
        batches.get(parent).place(mat, geo, px, py, pz);
        return null;
      }
      const m = new THREE.Mesh(geo, mat);
      m.position.set(px, py, pz);
      m.castShadow = true;
      m.receiveShadow = true;
      parent.add(m);
      return m;
    };
    // portal base on rails
    add(new THREE.BoxGeometry(6, 0.6, 0.5), paint, this.group, 0, 1.2, 2.6);
    add(new THREE.BoxGeometry(6, 0.6, 0.5), paint, this.group, 0, 1.2, -2.6);
    for (const sx of [-2.6, 2.6]) for (const sz of [-2.6, 2.6]) {
      add(new THREE.BoxGeometry(0.9, 0.9, 0.5), M.dark, this.group, sx, 0.62, sz);
      add(new THREE.BoxGeometry(0.4, 1.4, 0.4), paint, this.group, sx * 0.6, 1.6, sz * 0.6);
    }
    add(new THREE.BoxGeometry(3.4, 1.0, 3.4), M.concrete, this.group, 0, 1.9, 0);
    add(latticeBox(1.8, mastH, 1.8), lat, this.group, 0, mastH / 2 + 2.4, 0);
    // slewing part
    this.slew = new THREE.Group();
    this.slew.position.y = mastH + 2.4;
    this.slew.rotation.y = ry;
    this.group.add(this.slew);
    add(new THREE.CylinderGeometry(1.4, 1.4, 0.5, 16), paint, this.slew, 0, 0.25, 0);
    add(new THREE.BoxGeometry(2.0, 2.2, 1.9), cabMat, this.slew, 1.6, -0.6, 1.5);
    add(new THREE.BoxGeometry(2.02, 0.9, 1.92), M.darkGlass, this.slew, 1.6, -0.2, 1.5);
    add(latticeBox(jib, 1.4, 1.4), lat, this.slew, jib / 2 + 0.6, 1.2, 0);
    add(latticeBox(counter, 1.0, 1.6), lat, this.slew, -counter / 2 - 0.6, 1.0, 0);
    for (let i = 0; i < 4; i++) add(new THREE.BoxGeometry(1.1, 2.2, 1.9), M.concrete, this.slew, -counter + 0.8 + i * 1.15, -0.4, 0);
    const apex = new THREE.Vector3(0, 9, 0);
    const cable = (a, b) => {
      const len = a.distanceTo(b);
      const g = new THREE.CylinderGeometry(0.035, 0.035, len, 4, 1, true);
      g.translate(0, len / 2, 0);
      g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize()));
      g.translate(a.x, a.y, a.z);
      add(g, M.metal, this.slew, 0, 0, 0);
    };
    add(latticeBox(1.0, 8.5, 1.0), lat, this.slew, 0, 4.6, 0);
    cable(apex, new THREE.Vector3(jib * 0.7, 1.9, 0));
    cable(apex, new THREE.Vector3(jib, 1.9, 0));
    cable(apex, new THREE.Vector3(-counter, 1.5, 0));
    // trolley, hoist rope, hook and a wall panel on its way up
    this.trolley = new THREE.Group();
    this.slew.add(this.trolley);
    add(new THREE.BoxGeometry(1.4, 0.4, 1.6), paint, this.trolley, 0, 0.3, 0);
    this.rope = add(new THREE.CylinderGeometry(0.03, 0.03, 1, 4, 1, true), M.metal, this.trolley, 0, 0, 0);
    this.hook = new THREE.Group();
    this.trolley.add(this.hook);
    add(new THREE.BoxGeometry(0.6, 0.8, 0.4), M.paint, this.hook, 0, 0, 0).material = new THREE.MeshStandardMaterial({ color: 0xd8b020, roughness: 0.5 });
    for (const sx of [-2.2, 2.2]) {
      const len = 3.2;
      const g = new THREE.CylinderGeometry(0.015, 0.015, len, 3, 1, true);
      const m = add(g, M.metal, this.hook, sx / 2, -1.6, 0);
      m.rotation.z = Math.atan2(sx / 2, 2.9);
    }
    const panel = new THREE.BoxGeometry(6.0, 2.8, 0.26);
    const pm = new THREE.MeshStandardMaterial({ map: T.concrete.map, color: 0xd0ccc4, roughness: 0.9 });
    this.load = add(panel, pm, this.hook, 0, -4.6, 0);
    for (const [parent, b] of batches) b.build(parent);
    this.mastTop = mastH + 2.4;
    this.jib = jib;
    // red jib-tip and mast-top warning lights
    this.tipLight = new THREE.Vector3();
  }

  update(t) {
    const cycle = t * 0.035;
    this.slew.rotation.y = 0.6 + Math.sin(cycle) * 1.1;
    const r = 18 + (Math.sin(cycle * 1.7 + 1) * 0.5 + 0.5) * (this.jib - 22);
    this.trolley.position.set(r, 0.6, 0);
    const drop = 14 + (Math.sin(cycle * 2.3) * 0.5 + 0.5) * 22;
    this.hook.position.y = -drop;
    this.hook.rotation.y = Math.sin(t * 0.21) * 0.25;
    this.rope.scale.y = drop;
    this.rope.position.y = -drop / 2;
    this.load.rotation.y = Math.sin(t * 0.13) * 0.05;
  }
}
