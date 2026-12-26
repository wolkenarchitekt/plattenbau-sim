import * as THREE from 'three';
import { clamp, lerp, smoothstep } from './util.js';

/** Uniforms shared by every shader that needs to know the lighting (windows, sky). */
export function createEnvUniforms() {
  return {
    uSunDir: { value: new THREE.Vector3(0, 1, 0) },
    uSunCol: { value: new THREE.Color(1, 1, 1) },
    uAmb: { value: new THREE.Color(0.5, 0.5, 0.5) },
    uZenith: { value: new THREE.Color(0.3, 0.4, 0.6) },
    uHorizon: { value: new THREE.Color(0.7, 0.7, 0.7) },
    uGroundCol: { value: new THREE.Color(0.2, 0.2, 0.18) },
    uNight: { value: 0 },
    uLit: { value: 0 },
    uTime: { value: 0 },
  };
}

// Colours are sRGB hex; sun direction from elevation/azimuth in degrees (azimuth from north, clockwise).
export const PRESETS = [
  {
    name: 'Herbstnachmittag', sub: 'Oktober 1984, 16:20 Uhr',
    elev: 17, az: 232, sunCol: '#ffd2a0', sunI: 3.4, sunVis: 1,
    zenith: '#4f78b0', horizon: '#d9cfbd', glow: '#ffb070', ground: '#5d5a48',
    cloudLit: '#fff1de', cloudShade: '#9a9aa6', clouds: 0.42,
    fog: '#cfc6b4', fogD: 0.0024, envI: 0.85, exposure: 0.95,
    lit: 0.05, lamps: 0, night: 0,
  },
  {
    name: 'Grauer Vormittag', sub: 'November 1984, 10:40 Uhr',
    elev: 24, az: 160, sunCol: '#e8ecf0', sunI: 0.75, sunVis: 0,
    zenith: '#8b939c', horizon: '#c3c4c1', glow: '#d8d8d4', ground: '#55564e',
    cloudLit: '#c9cbcc', cloudShade: '#8d9196', clouds: 0.97,
    fog: '#babcb9', fogD: 0.0036, envI: 1.25, exposure: 1.05,
    lit: 0.14, lamps: 0, night: 0.05,
  },
  {
    name: 'Abenddämmerung', sub: 'Oktober 1984, 18:45 Uhr',
    elev: 14, az: 110, sunCol: '#a8b8e0', sunI: 0.3, sunVis: 0, glowAz: 262, glowElev: -3,
    zenith: '#1d3160', horizon: '#6f7590', glow: '#ff7a3c', ground: '#26272c',
    cloudLit: '#d08a72', cloudShade: '#3c4060', clouds: 0.38,
    fog: '#575c70', fogD: 0.0022, envI: 1.1, exposure: 1.6,
    lit: 0.56, lamps: 1, night: 0.7,
  },
  {
    name: 'Nacht', sub: 'Oktober 1984, 22:10 Uhr',
    elev: 38, az: 150, sunCol: '#90a8dc', sunI: 0.3, sunVis: 0, glowAz: 20, glowElev: -20,
    zenith: '#060b18', horizon: '#3a332c', glow: '#000000', ground: '#121214',
    cloudLit: '#3e3632', cloudShade: '#121318', clouds: 0.45,
    fog: '#1e1d20', fogD: 0.0022, envI: 1.6, exposure: 2.1,
    lit: 0.4, lamps: 1, night: 1,
  },
];

const skyVert = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_Position = p.xyww;
}
`;

const skyFrag = /* glsl */ `
uniform vec3 uZenith, uHorizon, uGround, uSunDir, uGlowDir, uSunCol, uGlow, uCloudLit, uCloudShade;
uniform float uSunVis, uClouds, uTime, uNight;
varying vec3 vDir;
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y);
}
float fbm(vec2 p) {
  float s = 0.0, a = 0.5;
  for (int i = 0; i < 5; i++) { s += a * noise(p); p = p * 2.03 + vec2(1.7, 9.2); a *= 0.5; }
  return s;
}
void main() {
  vec3 d = normalize(vDir);
  float y = d.y;
  float hz = pow(1.0 - clamp(y, 0.0, 1.0), 4.0);
  vec3 col = mix(uZenith, uHorizon, hz);
  if (y < 0.0) col = mix(uHorizon, uGround, smoothstep(0.0, 0.15, -y));
  float gd = max(dot(d, uGlowDir), 0.0);
  col += uGlow * (pow(gd, 5.0) * 0.55 * (0.3 + hz) + pow(gd, 48.0) * 0.6);
  float sd = dot(d, uSunDir);
  col += uSunCol * smoothstep(0.99955, 0.9998, sd) * uSunVis * 30.0;
  if (y > 0.0) {
    vec2 p = d.xz / (y + 0.1) * 1.2 + uTime * vec2(0.006, 0.002);
    float n = fbm(p);
    float n2 = fbm(p * 2.0 + 3.0);
    float cov = smoothstep(1.0 - uClouds - 0.05, 1.0 - uClouds + 0.3, n * 0.75 + n2 * 0.35);
    float shade = clamp((fbm(p + uGlowDir.xz * 0.12) - n) * 3.0 + 0.55, 0.0, 1.0);
    vec3 cc = mix(uCloudLit, uCloudShade, shade);
    cc += uGlow * pow(gd, 3.0) * 0.5 * (1.0 - shade);
    col = mix(col, cc, cov * smoothstep(0.0, 0.12, y));
    if (uNight > 0.5) {
      vec2 sp = floor(d.xz / (y + 0.3) * 260.0);
      float st = step(0.997, hash(sp)) * (1.0 - cov) * smoothstep(0.1, 0.4, y);
      col += vec3(0.8, 0.85, 1.0) * st * (uNight - 0.5) * 1.5;
    }
  }
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

const dirFrom = (elev, az) => {
  const e = THREE.MathUtils.degToRad(elev), a = THREE.MathUtils.degToRad(az);
  return new THREE.Vector3(Math.sin(a) * Math.cos(e), Math.sin(e), -Math.cos(a) * Math.cos(e)).normalize();
};

const SHADOW_STEPS = [1, 1.6, 2.4, 3.4];

/** Resolves a preset into linear colours and vectors that can be blended. */
function resolve(p) {
  const c = (h) => new THREE.Color(h);
  return {
    sunDir: dirFrom(p.elev, p.az),
    glowDir: dirFrom(p.glowElev ?? p.elev, p.glowAz ?? p.az),
    sunCol: c(p.sunCol), sunI: p.sunI, sunVis: p.sunVis,
    zenith: c(p.zenith), horizon: c(p.horizon), glow: c(p.glow), ground: c(p.ground),
    cloudLit: c(p.cloudLit), cloudShade: c(p.cloudShade), clouds: p.clouds,
    fog: c(p.fog), fogD: p.fogD, envI: p.envI, exposure: p.exposure,
    lit: p.lit, lamps: p.lamps, night: p.night,
  };
}

function blend(a, b, t) {
  const o = {};
  for (const k of Object.keys(a)) {
    const va = a[k], vb = b[k];
    if (va.isColor) o[k] = va.clone().lerp(vb, t);
    else if (va.isVector3) o[k] = va.clone().lerp(vb, t).normalize();
    else o[k] = lerp(va, vb, t);
  }
  return o;
}

export class Atmosphere {
  constructor({ renderer, scene, env, M, quality }) {
    this.renderer = renderer;
    this.scene = scene;
    this.env = env;
    this.M = M;
    this.index = 0;
    this.cur = resolve(PRESETS[0]);
    this.from = this.cur;
    this.to = this.cur;
    this.t = 1;
    this.listeners = [];

    this.skyUniforms = {
      uZenith: { value: new THREE.Color() }, uHorizon: { value: new THREE.Color() }, uGround: { value: new THREE.Color() },
      uSunDir: { value: new THREE.Vector3() }, uGlowDir: { value: new THREE.Vector3() }, uSunCol: { value: new THREE.Color() },
      uGlow: { value: new THREE.Color() }, uCloudLit: { value: new THREE.Color() }, uCloudShade: { value: new THREE.Color() },
      uSunVis: { value: 1 }, uClouds: { value: 0.5 }, uTime: env.uTime, uNight: env.uNight,
    };
    const skyMat = new THREE.ShaderMaterial({
      uniforms: this.skyUniforms, vertexShader: skyVert, fragmentShader: skyFrag,
      side: THREE.BackSide, depthWrite: false, depthTest: true, fog: false,
    });
    const skyGeo = new THREE.SphereGeometry(1000, 48, 24);
    this.sky = new THREE.Mesh(skyGeo, skyMat);
    this.sky.frustumCulled = false;
    this.sky.renderOrder = -10;
    scene.add(this.sky);
    // separate scene for capturing the environment map
    this.envScene = new THREE.Scene();
    this.envSky = new THREE.Mesh(skyGeo, skyMat);
    this.envScene.add(this.envSky);
    this.pmrem = new THREE.PMREMGenerator(renderer);
    this.envRT = null;
    this.envDirty = true;

    this.sun = new THREE.DirectionalLight(0xffffff, 3);
    this.sun.castShadow = true;
    const ss = quality.shadowSize;
    this.sun.shadow.mapSize.set(ss, ss);
    const ext = quality.shadowExtent;
    Object.assign(this.sun.shadow.camera, { left: -ext, right: ext, top: ext, bottom: -ext, near: 1, far: 700 });
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.06;
    this.sun.shadow.radius = 2;
    this.shadowExt = ext;
    this.shadowBase = ext;
    this.shadowLevel = 0;
    this.shadowMaxLevel = quality.low ? 2 : 3;
    scene.add(this.sun, this.sun.target);

    scene.fog = new THREE.FogExp2(0xcccccc, 0.003);
    this.apply(this.cur);
  }

  get preset() { return PRESETS[this.index]; }

  setPreset(i, instant = false) {
    this.index = (i + PRESETS.length) % PRESETS.length;
    this.from = this.cur;
    this.to = resolve(PRESETS[this.index]);
    this.t = instant ? 1 : 0;
    if (instant) { this.cur = this.to; this.apply(this.cur); this.envDirty = true; }
    for (const l of this.listeners) l(this.preset);
  }

  next() { this.setPreset(this.index + 1); }

  apply(s) {
    const u = this.skyUniforms, e = this.env;
    u.uZenith.value.copy(s.zenith);
    u.uHorizon.value.copy(s.horizon);
    u.uGround.value.copy(s.ground);
    u.uSunDir.value.copy(s.sunDir);
    u.uGlowDir.value.copy(s.glowDir);
    u.uSunCol.value.copy(s.sunCol);
    u.uGlow.value.copy(s.glow);
    u.uCloudLit.value.copy(s.cloudLit);
    u.uCloudShade.value.copy(s.cloudShade);
    u.uSunVis.value = s.sunVis;
    u.uClouds.value = s.clouds;

    this.sun.color.copy(s.sunCol);
    this.sun.intensity = s.sunI;
    this.sunDir = s.sunDir;
    this.scene.fog.color.copy(s.fog);
    this.scene.fog.density = s.fogD;
    this.scene.environmentIntensity = s.envI;
    this.renderer.toneMappingExposure = s.exposure;

    e.uSunDir.value.copy(s.sunDir);
    e.uSunCol.value.copy(s.sunCol).multiplyScalar(s.sunI * 0.32);
    // light reaching a vertical wall from the sky: mostly horizon, some zenith, scaled by env intensity
    e.uAmb.value.copy(s.horizon).lerp(s.zenith, 0.35).multiplyScalar(s.envI * 0.9);
    e.uZenith.value.copy(s.zenith);
    e.uHorizon.value.copy(s.horizon);
    e.uGroundCol.value.copy(s.ground);
    e.uNight.value = s.night;
    e.uLit.value = s.lit;

    const lamps = s.lamps;
    this.M.lamp.emissiveIntensity = lamps * 2.2;
    this.M.sodium.emissiveIntensity = lamps * 3.0;
    this.M.tramInterior.emissiveIntensity = 0.06 + lamps * 1.0;
    this.M.tramLight.emissiveIntensity = 0.25 + lamps * 2.5; // trams run with their lights on
    this.state = s;
  }

  updateEnvironment() {
    if (this.envRT) this.envRT.dispose();
    this.envRT = this.pmrem.fromScene(this.envScene, 0, 1, 2000, { size: 128 });
    this.scene.environment = this.envRT.texture;
    this.envDirty = false;
  }

  /**
   * Higher up you see further, so the shadow box grows in a few steps (a continuous change
   * would make the shadows swim). alt: metres above the ground.
   */
  setShadowReach(alt) {
    const up = [18, 50, 100];
    let L = this.shadowLevel;
    while (L < this.shadowMaxLevel && alt > up[L]) L++;
    while (L > 0 && alt < up[L - 1] - 6) L--;
    if (L === this.shadowLevel) return;
    this.shadowLevel = L;
    const k = SHADOW_STEPS[L], ext = this.shadowBase * k, sh = this.sun.shadow;
    this.shadowExt = ext;
    Object.assign(sh.camera, { left: -ext, right: ext, top: ext, bottom: -ext });
    sh.camera.updateProjectionMatrix();
    sh.normalBias = 0.06 * k;
    sh.bias = -0.0004 * k;
  }

  /**
   * Call every frame with the viewer position (shadow box and sky dome follow it), the view
   * direction and the height above ground (from up high, the box moves ahead of the viewer).
   */
  update(dt, viewPos, viewDir = null, alt = 0) {
    let changed = false;
    if (this.t < 1) {
      this.t = Math.min(1, this.t + dt / 2.5);
      const k = smoothstep(0, 1, this.t);
      this.cur = blend(this.from, this.to, k);
      this.apply(this.cur);
      this.envTimer = (this.envTimer ?? 0) + 1;
      if (this.envTimer % 8 === 0 || this.t >= 1) this.envDirty = true;
      changed = true;
    }
    if (this.envDirty) this.updateEnvironment();
    this.sky.position.copy(viewPos);

    // shadow camera follows the viewer, snapped to texels so shadows don't crawl
    const sun = this.sun;
    const dir = this.cur.sunDir.y > 0.05 ? this.cur.sunDir : new THREE.Vector3(0.3, 1, 0.2).normalize();
    const texel = (this.shadowExt * 2) / sun.shadow.mapSize.x;
    const center = new THREE.Vector3(viewPos.x, 0, viewPos.z);
    if (viewDir && alt > 5) {
      const h = Math.hypot(viewDir.x, viewDir.z);
      const ahead = this.shadowExt * 0.55 * Math.min(1, (alt - 5) / 40);
      if (h > 0.05) center.x += (viewDir.x / h) * ahead, center.z += (viewDir.z / h) * ahead;
    }
    const lightRot = new THREE.Matrix4().lookAt(new THREE.Vector3(), dir.clone().negate(), new THREE.Vector3(0, 1, 0));
    const inv = lightRot.clone().invert();
    center.applyMatrix4(inv);
    center.x = Math.round(center.x / texel) * texel;
    center.y = Math.round(center.y / texel) * texel;
    center.applyMatrix4(lightRot);
    sun.target.position.copy(center);
    sun.position.copy(center).addScaledVector(dir, 350);
    sun.target.updateMatrixWorld();
    return changed;
  }
}
