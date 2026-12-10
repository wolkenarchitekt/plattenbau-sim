import * as THREE from 'three';
import { Rng, clamp } from './util.js';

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
/**
 * The far ring: every high-rise of the map as a plain textured block (map.json `far`), built
 * once as instanced boxes. hideNear() hides the blocks where the detailed buildings stand.
 * The facade texture is mapped in the vertex shader: one repeat is 6 bays x 8 floors =
 * 18 m x 22.4 m, measured along each wall from its corner, from the ground up.
 */
export class FarRing {
  constructor(scene, T, list) {
    this.list = list;
    const n = Math.max(1, list.length);
    this.mat = new THREE.MeshStandardMaterial({ map: T.far.map, emissiveMap: T.far.emissiveMap, emissive: 0xffffff, emissiveIntensity: 0, roughness: 0.92 });
    this.mat.onBeforeCompile = (sh) => {
      sh.vertexShader = sh.vertexShader.replace('#include <uv_vertex>', `#include <uv_vertex>
        vec3 sc = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
        float along = abs(normal.z) > 0.5 ? (position.x + 0.5) * sc.x : (position.z + 0.5) * sc.z;
        vec2 fuv = vec2(along / 18.0 + fract(instanceMatrix[3].x * 0.13), (position.y + 0.5) * sc.y / 22.4 - 1.2 / 22.4);
        vMapUv = fuv;
        vEmissiveMapUv = fuv;`);
    };
    this.mat.customProgramCacheKey = () => 'far-ring';
    const roofMat = new THREE.MeshStandardMaterial({ color: 0x4a4844, roughness: 0.95 });
    const box = new THREE.BoxGeometry(1, 1, 1);
    this.walls = new THREE.InstancedMesh(box, this.mat, n);
    this.roofs = new THREE.InstancedMesh(box, roofMat, n);
    this.walls.frustumCulled = this.roofs.frustumCulled = false;
    this.mats = [];
    this.colors = [];
    const up = new THREE.Vector3(0, 1, 0);
    list.forEach(([cx, cz, len, wid, ang, lv], i) => {
      const H = 1.2 + lv * 2.8 + 0.9;
      const q = new THREE.Quaternion().setFromAxisAngle(up, -ang);
      const k = 0.85 + ((Math.abs(cx * 7.1 + cz * 3.3) % 1) * 0.2);
      this.mats.push([
        new THREE.Matrix4().compose(new THREE.Vector3(cx, H / 2, cz), q, new THREE.Vector3(len, H, wid)),
        new THREE.Matrix4().compose(new THREE.Vector3(cx, H + 0.05, cz), q, new THREE.Vector3(len - 0.1, 0.1, wid - 0.1)),
      ]);
      this.colors.push(new THREE.Color(k, k * 0.98, k * 0.95));
      this.walls.setColorAt(i, this.colors[i]);
    });
    this.hideNear(0, 0, 0);
    scene.add(this.walls, this.roofs);
  }

  /** Show only the blocks between r and rFar from (x, z), packed at the start of the instance buffers. */
  hideNear(x, z, r, rFar = Infinity) {
    let n = 0;
    this.list.forEach(([cx, cz], i) => {
      const d = Math.hypot(cx - x, cz - z);
      if (d <= r || d > rFar) return;
      this.walls.setMatrixAt(n, this.mats[i][0]);
      this.roofs.setMatrixAt(n, this.mats[i][1]);
      this.walls.setColorAt(n, this.colors[i]);
      n++;
    });
    this.walls.count = this.roofs.count = n;
    this.walls.instanceMatrix.needsUpdate = this.roofs.instanceMatrix.needsUpdate = true;
    if (this.walls.instanceColor) this.walls.instanceColor.needsUpdate = true;
  }
}

// ---------------------------------------------------------------------- TV tower, chimneys

export class Skyline {
  /**
   * tv / plant: { rx, rz, at, k }: real position (map metres), the distance from the viewer it is
   * drawn at, and its scale there, so it keeps its real angular size. Each landmark is a group
   * that follow() keeps on its true bearing from wherever you are.
   */
  constructor(scene, T, { tv: tvAt, plant }) {
    this.group = new THREE.Group();
    scene.add(this.group);
    this.mats = [];
    const mk = (base) => {
      const m = new THREE.MeshBasicMaterial({ color: base, fog: false });
      m.userData.base = new THREE.Color(base);
      this.mats.push(m);
      return m;
    };
    const anchor = (at) => { const g = new THREE.Group(); this.group.add(g); return { g, ...at }; };
    this.tvA = anchor(tvAt);
    this.plantA = anchor(plant);
    // Fernsehturm am Alex, placed nearer than it really is and scaled down to the same angular size
    const k = tvAt.k;
    const tv = this.tvA.g;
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
    this.tvTop = new THREE.Vector3(0, 368 * k, 0);
    this.tvBall = new THREE.Vector3(0, 212 * k, 0);

    // Heizkraftwerk chimneys to the south-west, with brown-coal smoke
    this.chimneys = [];
    const cm = mk('#8d8a84');
    const pk = plant.k / 0.25;
    const pg = this.plantA.g;
    for (let i = 0; i < 3; i++) {
      const p = new THREE.Vector3(i * 46 * pk, 0, i * 12 * pk);
      const h = (72 + (i === 1 ? 8 : 0)) * pk;
      const g = new THREE.CylinderGeometry(1.6 * pk, 3.6 * pk, h, 12);
      g.translate(0, h / 2, 0);
      const mesh = new THREE.Mesh(g, cm);
      mesh.position.copy(p);
      pg.add(mesh);
      this.chimneys.push(new THREE.Vector3(p.x, h, p.z));
    }
    const hall = new THREE.BoxGeometry(180 * pk, 34 * pk, 60 * pk);
    hall.translate(40 * pk, 17 * pk, 60 * pk);
    pg.add(new THREE.Mesh(hall, mk('#7f7d78')));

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
    this.smoke.build(pg);
    this.lights = new GlowPoints(T.glow, { fog: false });
    this.lights.add(this.tvTop, 60 * k, '#ff2010', 1);
    this.lights.add(this.tvBall.clone().add(new THREE.Vector3(0, 16 * k * 1.05, 0)), 30 * k, '#ff2010', 1);
    this.lights.build(tv);
    this.plantLights = new GlowPoints(T.glow, { fog: false });
    for (const c of this.chimneys) this.plantLights.add(c.clone().add(new THREE.Vector3(0, 1, 0)), 5, '#ff2010', 1);
    this.plantLights.build(pg);
    // the lit restaurant band on the sphere
    this.ballGlow = new GlowPoints(T.glow, { fog: false });
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      this.ballGlow.add(this.tvBall.clone().add(new THREE.Vector3(Math.cos(a) * 16.2 * k, 0, Math.sin(a) * 16.2 * k)), 8 * k, '#ffd8a0', 0.8);
    }
    this.ballGlow.build(tv);
    this.follow({ x: 0, z: 0 });
  }

  /** Keep each landmark on its true bearing from the viewer, at its real angular size. */
  follow(viewer) {
    for (const a of [this.tvA, this.plantA]) {
      const dx = a.rx - viewer.x, dz = a.rz - viewer.z, d = Math.hypot(dx, dz);
      a.g.position.set(viewer.x + (dx / d) * a.at, 0, viewer.z + (dz / d) * a.at);
      a.g.scale.setScalar(Math.hypot(a.rx, a.rz) / d);
    }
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
    this.plantLights.uniforms.uOpacity.value = 0.25 + night;
    this.ballGlow.uniforms.uOpacity.value = night;
    for (const g of [this.smoke, this.lights, this.plantLights, this.ballGlow]) g.uniforms.uScale.value = uScale;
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
    this.plantLights.uniforms.uOpacity.value = blink;
  }
}
