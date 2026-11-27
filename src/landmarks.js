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

/**
 * The real surrounding estate as low-detail blocks: OSM footprints reduced to their bounding
 * rectangles, textured with a tiling Plattenbau facade that lights up at night.
 * list: [[cx, cz, len, wid, angle, levels], ...]; keep(x, z) decides which ones to draw.
 */
export function farBlocks(scene, T, list, keep) {
  const mat = new THREE.MeshStandardMaterial({
    map: T.far.map, emissiveMap: T.far.emissiveMap, emissive: 0xffffff, emissiveIntensity: 0, roughness: 0.92, vertexColors: true,
  });
  const roof = new THREE.MeshStandardMaterial({ color: 0x4a4844, roughness: 0.95, vertexColors: true });
  mat.userData.uvScale = 1;
  const b = new GeoBatch();
  const g = new THREE.BoxGeometry(1, 1, 1);
  const up = new THREE.Vector3(0, 1, 0);
  for (const [cx, cz, len, wid, ang, lv] of list) {
    if (!keep(cx, cz)) continue;
    const H = 1.2 + lv * 2.8 + 0.9;
    const q = new THREE.Quaternion().setFromAxisAngle(up, -ang);
    const m = new THREE.Matrix4().compose(new THREE.Vector3(cx, H / 2, cz), q, new THREE.Vector3(len, H, wid));
    const k = 0.85 + ((Math.abs(cx * 7.1 + cz * 3.3) % 1) * 0.2);
    // uv: one texture repeat = 6 bays x 8 floors = 18 m x 22.4 m
    b.add(mat, g, m, { uv: 'world', uvScale: [1 / 18, 1 / 22.4], uvOffset: [(cx * 0.13) % 1, -1.2 / 22.4], color: [k, k * 0.98, k * 0.95], cast: false, receive: false });
    const rm = new THREE.Matrix4().compose(new THREE.Vector3(cx, H + 0.05, cz), q, new THREE.Vector3(len - 0.1, 0.1, wid - 0.1));
    b.add(roof, g, rm, { cast: false, receive: false });
  }
  b.build(scene);
  return mat;
}

// ---------------------------------------------------------------------- TV tower, chimneys

export class Skyline {
  /** tv / plant: { x, z, k } placed along their real bearings, scaled to keep the real angular size. */
  constructor(scene, T, { tv: tvAt = { x: -2340, z: 540, k: 0.25 }, plant = { x: -900, z: 1500, k: 0.25 } } = {}) {
    this.group = new THREE.Group();
    scene.add(this.group);
    this.mats = [];
    const mk = (base) => {
      const m = new THREE.MeshBasicMaterial({ color: base, fog: false });
      m.userData.base = new THREE.Color(base);
      this.mats.push(m);
      return m;
    };
    // Fernsehturm am Alex, placed nearer than it really is and scaled down to the same angular size
    const k = tvAt.k;
    const tv = new THREE.Group();
    tv.position.set(tvAt.x, 0, tvAt.z);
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
    this.tvTop = new THREE.Vector3(tvAt.x, 368 * k, tvAt.z);
    this.tvBall = new THREE.Vector3(tvAt.x, 212 * k, tvAt.z);

    // Heizkraftwerk chimneys to the south-west, with brown-coal smoke
    this.chimneys = [];
    const cm = mk('#8d8a84');
    const pk = plant.k / 0.25;
    for (let i = 0; i < 3; i++) {
      const p = new THREE.Vector3(plant.x + i * 46 * pk, 0, plant.z + i * 12 * pk);
      const h = (72 + (i === 1 ? 8 : 0)) * pk;
      const g = new THREE.CylinderGeometry(1.6 * pk, 3.6 * pk, h, 12);
      g.translate(0, h / 2, 0);
      const mesh = new THREE.Mesh(g, cm);
      mesh.position.copy(p);
      this.group.add(mesh);
      this.chimneys.push(new THREE.Vector3(p.x, h, p.z));
    }
    const hall = new THREE.BoxGeometry(180 * pk, 34 * pk, 60 * pk);
    hall.translate(plant.x + 40 * pk, 17 * pk, plant.z + 60 * pk);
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
    this.lights.add(this.tvTop, 60 * k, '#ff2010', 1);
    this.lights.add(this.tvBall.clone().add(new THREE.Vector3(0, 16 * k * 1.05, 0)), 30 * k, '#ff2010', 1);
    for (const c of this.chimneys) this.lights.add(c.clone().add(new THREE.Vector3(0, 1, 0)), 5, '#ff2010', 1);
    this.lights.build(scene);
    // the lit restaurant band on the sphere
    this.ballGlow = new GlowPoints(T.glow, { fog: false });
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      this.ballGlow.add(this.tvBall.clone().add(new THREE.Vector3(Math.cos(a) * 16.2 * k, 0, Math.sin(a) * 16.2 * k)), 8 * k, '#ffd8a0', 0.8);
    }
    this.ballGlow.build(scene);
  }

  /** Haze the far silhouettes towards the fog colour. */
  /** alt: viewer height. From up high you look through more haze, so the skyline fades. */
  setAtmosphere(fogColor, night, uScale, alt = 0) {
    const haze = 0.36 - night * 0.12 + Math.min(1, Math.max(0, alt - 10) / 130) * 0.4;
    for (const m of this.mats) {
      m.color.copy(m.userData.base).multiplyScalar(0.62 - night * 0.5).lerp(fogColor, haze);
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
