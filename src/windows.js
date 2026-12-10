import * as THREE from 'three';

// Window kinds understood by the glass shader.
export const KIND = { ROOM: 0, KITCHEN: 1, STAIR: 2, HALL: 3, CELLAR: 4, SHOP: 5 };

/**
 * Window catalogue (metres). sill = height of the opening above the storey floor.
 * transom = distance of the transom bar below the top (0 = none); mull = mullion x positions
 * as fractions of the width. room = [width, depth] of the faked room behind the glass.
 */
export const WINDOW_TYPES = {
  wide: { w: 1.8, h: 1.5, sill: 0.85, mull: [0.5], transom: 0.36, room: [3.6, 4.4], kind: KIND.ROOM },
  narrow: { w: 1.2, h: 1.35, sill: 1.0, mull: [], transom: 0.36, room: [2.6, 3.2], kind: KIND.KITCHEN },
  stair: { w: 1.2, h: 1.05, sill: 1.55, mull: [0.5], transom: 0, room: [2.4, 5], kind: KIND.STAIR },
  lwin: { w: 1.5, h: 1.5, sill: 0.85, mull: [0.5], transom: 0.36, room: [3.4, 4.2], kind: KIND.ROOM },
  ldoor: { w: 0.85, h: 2.2, sill: 0.0, mull: [], transom: 0.45, room: [3.4, 4.2], kind: KIND.ROOM, panel: 0.45 },
  tower: { w: 2.4, h: 1.5, sill: 0.85, mull: [0.33, 0.67], transom: 0.36, room: [3.6, 4.4], kind: KIND.ROOM },
  entrance: { w: 1.5, h: 2.3, sill: 0.0, mull: [0.6], transom: 0.5, room: [3.6, 4.0], kind: KIND.HALL, panel: 0.4, alu: true, roomH: 2.9 },
  cellar: { w: 0.8, h: 0.42, sill: 0, mull: [], transom: 0, room: [2, 2], kind: KIND.CELLAR },
  shop: { w: 3.0, h: 2.6, sill: 0.35, mull: [], transom: 0.5, room: [3.0, 9.0], kind: KIND.SHOP, alu: true, roomH: 3.6 },
  shopdoor: { w: 1.7, h: 2.4, sill: 0.0, mull: [0.5], transom: 0, room: [3.0, 9.0], kind: KIND.SHOP, alu: true, roomH: 3.6, panel: 0.3 },
  house: { w: 1.0, h: 1.25, sill: 0.9, mull: [0.5], transom: 0.32, room: [3.2, 3.6], kind: KIND.ROOM },
  hdoor: { w: 1.0, h: 2.1, sill: 0.0, mull: [], transom: 0, room: [2.6, 3.2], kind: KIND.ROOM, panel: 1.05 },
};

const vertexShader = /* glsl */ `
// One instanced mesh draws every window. The unit quad is scaled by the instance matrix; the
// window's size, bars and room come in as instance attributes.
attribute vec4 aSizeSeed; // w, h, seed, kind
attribute vec4 aShape;    // mullion 1 x, mullion 2 x (m from the left, <0 none), transom from top (<0 none), frame width
attribute vec4 aRoom;     // room width, depth, floor y (relative to the window centre), height
attribute vec3 aFrame;
varying vec3 vLocal;
varying vec3 vCamLocal;
varying vec3 vWorld;
varying vec3 vNormalW;
flat varying vec4 vSizeSeed;
flat varying vec4 vShape;
flat varying vec4 vRoom;
flat varying vec3 vFrame;
#include <common>
#include <fog_pars_vertex>
#include <shadowmap_pars_vertex>
void main() {
  mat4 inst = mat4(1.0);
  #ifdef USE_INSTANCING
    inst = instanceMatrix;
  #endif
  mat4 m = modelMatrix * inst;
  vec4 worldPosition = m * vec4(position, 1.0);
  vWorld = worldPosition.xyz;
  vec3 C = (m * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
  vec3 U = normalize((m * vec4(1.0, 0.0, 0.0, 0.0)).xyz);
  vec3 Y = normalize((m * vec4(0.0, 1.0, 0.0, 0.0)).xyz);
  vec3 N = normalize((m * vec4(0.0, 0.0, 1.0, 0.0)).xyz);
  vec3 rel = worldPosition.xyz - C;
  vLocal = vec3(dot(rel, U), dot(rel, Y), dot(rel, N));
  vec3 rc = cameraPosition - C;
  vCamLocal = vec3(dot(rc, U), dot(rc, Y), dot(rc, N));
  vNormalW = N;
  vSizeSeed = aSizeSeed;
  vShape = aShape;
  vRoom = aRoom;
  vFrame = aFrame;
  vec4 mvPosition = viewMatrix * worldPosition;
  gl_Position = projectionMatrix * mvPosition;
  vec3 transformedNormal = normalize(mat3(viewMatrix) * vNormalW);
  #include <shadowmap_vertex>
  #include <fog_vertex>
}
`;

const fragmentShader = /* glsl */ `
uniform sampler2D uRooms;
uniform sampler2D uWallpaper;
uniform sampler2D uLace;
uniform sampler2D uPlants;
uniform vec3 uSunDir;
uniform vec3 uSunCol;
uniform vec3 uAmb;
uniform vec3 uZenith;
uniform vec3 uHorizon;
uniform vec3 uGroundCol;
uniform float uNight;
uniform float uLit;
uniform float uTime;

varying vec3 vLocal;
varying vec3 vCamLocal;
varying vec3 vWorld;
varying vec3 vNormalW;
flat varying vec4 vSizeSeed;
flat varying vec4 vShape;
flat varying vec4 vRoom;
flat varying vec3 vFrame;

// per-window description, unpacked at the top of main()
vec3 uRoomMin;
vec3 uRoomMax;
vec2 uSize;
vec2 uMull;
float uTransom;
float uFw;
float uMw;
int uKind;

#include <common>
#include <packing>
#include <fog_pars_fragment>
#include <bsdfs>
#include <lights_pars_begin>
#include <shadowmap_pars_fragment>
#include <shadowmask_pars_fragment>

float h1(float n) { return fract(sin(n * 12.9898 + 4.1414) * 43758.5453); }

// Texture lookups happen inside per-pixel branches, where implicit derivatives are undefined.
// So the mip level is computed up front: pixel footprint on the glass, scaled by distance.
float gFoot;    // metres per pixel on the glass plane
float gCamDist; // camera to glass
float lodFor(float texelsPerMetre, float dist) {
  return log2(max(gFoot * (dist / gCamDist) * texelsPerMetre, 1e-4));
}

const vec3 WALL[8] = vec3[8](
  vec3(0.78, 0.55, 0.26), vec3(0.52, 0.62, 0.40), vec3(0.80, 0.72, 0.55), vec3(0.66, 0.38, 0.24),
  vec3(0.46, 0.56, 0.66), vec3(0.85, 0.83, 0.76), vec3(0.62, 0.46, 0.36), vec3(0.76, 0.66, 0.30));
const vec3 FABRIC[6] = vec3[6](
  vec3(0.50, 0.16, 0.03), vec3(0.32, 0.18, 0.07), vec3(0.36, 0.34, 0.08), vec3(0.58, 0.38, 0.04),
  vec3(0.36, 0.07, 0.05), vec3(0.12, 0.22, 0.15));

vec3 wallpaper(vec2 p, float s, float lod) {
  float pat = floor(h1(s * 3.3) * 3.999);
  vec2 off = vec2(mod(pat, 2.0) * 0.5, (1.0 - floor(pat / 2.0)) * 0.5);
  vec2 f = fract(p / 0.6) * 0.5 + off;
  vec3 c = textureLod(uWallpaper, f, min(lod, 4.0)).rgb;
  return c * WALL[int(h1(s * 5.1) * 7.999)];
}

vec3 floorTex(vec2 p, float s) {
  float t = h1(s * 7.7);
  if (t < 0.45) {
    float plank = floor(p.x / 0.09);
    float v = h1(plank * 1.31 + floor((p.y + h1(plank) * 1.7) / 0.6) * 7.1);
    return mix(vec3(0.20, 0.09, 0.035), vec3(0.36, 0.19, 0.08), v);
  } else if (t < 0.75) {
    vec2 g = floor(p / 0.3);
    return mix(vec3(0.30, 0.22, 0.12), vec3(0.22, 0.15, 0.08), mod(g.x + g.y, 2.0));
  }
  return WALL[int(h1(s * 9.3) * 7.999)] * 0.35;
}

vec3 envColor(vec3 r) {
  vec3 c;
  if (r.y > 0.0) c = mix(uHorizon, uZenith, pow(r.y, 0.6));
  else c = mix(uHorizon * 0.55, uGroundCol, clamp(-r.y * 5.0, 0.0, 1.0));
  // the estate across the street: a ragged band of darker blocks and trees
  float az = atan(r.z, r.x);
  float sil = 0.06 + 0.14 * (0.5 + 0.5 * sin(az * 5.0 + 1.3)) * step(0.35, fract(az * 3.1));
  if (r.y < sil && r.y > -0.04) c = mix(c, uHorizon * 0.42 + uGroundCol * 0.25, 0.8);
  return c;
}

float frameDist(vec2 wp) {
  float d = min(min(wp.x - uFw, uSize.x - uFw - wp.x), min(wp.y - uFw, uSize.y - uFw - wp.y));
  bool below = true;
  if (uTransom > 0.0) {
    d = min(d, abs(wp.y - (uSize.y - uTransom)) - 0.035);
    below = wp.y < uSize.y - uTransom;
  }
  if (below) {
    if (uMull.x > 0.0) d = min(d, abs(wp.x - uMull.x) - uMw * 0.5);
    if (uMull.y > 0.0) d = min(d, abs(wp.x - uMull.y) - uMw * 0.5);
  }
  return d;
}

void main() {
  uSize = vSizeSeed.xy;
  float s = vSizeSeed.z;
  uKind = int(vSizeSeed.w + 0.5);
  uMull = vShape.xy;
  uTransom = vShape.z;
  uFw = vShape.w;
  uMw = uFw > 0.06 ? 0.085 : 0.06;
  uRoomMin = vec3(-vRoom.x * 0.5, vRoom.z, -vRoom.y);
  uRoomMax = vec3(vRoom.x * 0.5, vRoom.z + vRoom.w, 0.0);
  vec2 wp = vLocal.xy + uSize * 0.5;
  gFoot = max(length(dFdx(vLocal)), length(dFdy(vLocal)));
  gCamDist = max(length(vLocal - vCamLocal), 0.05);
  vec3 N = normalize(vNormalW);
  float shadow = getShadowMask();
  float sunN = max(dot(N, uSunDir), 0.0);
  vec3 ext = uAmb + uSunCol * sunN * shadow * 0.5;
  vec3 col;

  float fd = frameDist(wp);
  if (uKind != 4 && fd < 0.042) {
    // inner sash frames painted flat on the glass plane
    float bev = 0.78 + 0.22 * smoothstep(0.0, 0.042, fd);
    col = vFrame * ext * bev * 0.85;
  } else {
    float lit = step(h1(s * 3.7), uLit);
    vec3 lampCol = h1(s * 4.9) < 0.22 ? vec3(0.75, 0.86, 1.0) * 1.1 : vec3(1.0, 0.62, 0.30) * 1.3;
    if (uKind == 3) lit = step(h1(s * 3.7), uLit * 1.5);
    if (uKind == 5) { lit = 1.0 - step(0.85, uNight) * 0.75; lampCol = vec3(0.85, 0.95, 1.0) * 1.4; }
    vec3 inside = vec3(0.0);
    vec3 backLight = vec3(0.0);

    if (uKind == 2) {
      // ribbed ornament glass in the stairwell, half-landing flight behind it
      float litS = step(h1(s * 3.7), uLit * 0.9);
      float orn = 0.5 + 0.5 * sin(wp.x * 95.0 + sin(wp.y * 60.0) * 2.0);
      float flight = 1.0 - smoothstep(0.0, 0.06, abs(wp.y - 0.1 - wp.x * 0.55) - 0.1);
      vec3 base = uAmb * 0.3 * (0.85 + 0.3 * orn);
      vec3 lamp = vec3(1.0, 0.78, 0.5) * litS * 0.9 * (0.85 + 0.3 * orn);
      inside = (base + lamp) * mix(1.0, 0.4, flight);
    } else if (uKind == 4) {
      inside = uAmb * 0.025;
    } else {
      vec3 rd = normalize(vLocal - vCamLocal);
      vec3 bmin = uRoomMin, bmax = uRoomMax;
      float shift = uKind == 5 ? 0.0 : (h1(s * 1.7) - 0.5) * 0.8;
      bmin.x += shift; bmax.x += shift;
      vec3 inv = 1.0 / rd;
      vec3 tA = (bmin - vLocal) * inv;
      vec3 tB = (bmax - vLocal) * inv;
      vec3 tF = max(tA, tB);
      float t = min(min(tF.x, tF.y), tF.z);
      vec3 hp = vLocal + rd * t;
      float depth01 = clamp(hp.z / bmin.z, 0.0, 1.0);
      float hitDist = gCamDist + t;
      float lodWall = lodFor(427.0, hitDist);
      int variant;
      float r = h1(s * 2.3);
      if (uKind == 1) variant = r < 0.8 ? 3 : 0;
      else if (uKind == 3) variant = 6;
      else if (uKind == 5) variant = 7;
      else variant = r < 0.3 ? 0 : r < 0.5 ? 1 : r < 0.68 ? 2 : r < 0.82 ? 4 : 5;
      float roomH = bmax.y - bmin.y;
      vec3 alb;
      float faceK;
      vec2 lampXZ = vec2((bmin.x + bmax.x) * 0.5, bmin.z * 0.55);
      float tvOn = (variant == 0 || variant == 5) ? lit * step(h1(s * 13.0), 0.6) * step(0.3, uNight) : 0.0;
      float flick = 0.55 + 0.45 * h1(floor(uTime * 5.0) + s * 3.0);
      vec3 tvCol = vec3(0.35, 0.5, 1.0) * tvOn * flick;
      if (t == tF.z) {
        vec2 bu = clamp(vec2((hp.x - bmin.x) / (bmax.x - bmin.x), (hp.y - bmin.y) / 2.7), 0.002, 0.998);
        vec2 auv = vec2(float(variant % 2) * 0.5, 1.0 - float(variant / 2 + 1) * 0.25) + bu * vec2(0.5, 0.25);
        vec4 f = textureLod(uRooms, auv, lodFor(142.0, hitDist));
        alb = mix(wallpaper(hp.xy, s, lodWall), f.rgb, f.a);
        faceK = 0.7;
        // the TV screen glows
        if (tvOn > 0.0 && bu.x > 0.36 && bu.x < 0.53 && bu.y > 0.37 && bu.y < 0.56) alb += tvCol * 2.5;
      } else if (t == tF.x) {
        alb = wallpaper(vec2(hp.z, hp.y), s, lodWall);
        faceK = 0.85;
      } else if (rd.y < 0.0) {
        alb = floorTex(hp.xz, s);
        faceK = 1.0;
      } else {
        alb = vec3(0.82, 0.81, 0.78);
        faceK = 0.55;
        float ld = length(hp.xz - lampXZ);
        if (ld < 0.22) alb = mix(alb, vec3(0.9, 0.7, 0.4) * (0.4 + lit * 4.0), 0.85);
      }
      vec3 day = uAmb * 0.5 * mix(1.0, 0.28, depth01) * faceK;
      vec3 lampP = vec3(lampXZ.x, bmax.y - 0.45, lampXZ.y);
      float dl = length(hp - lampP);
      vec3 lamp = lampCol * lit * 1.4 / (1.0 + dl * dl * 0.3);
      vec3 tvP = vec3((bmin.x + bmax.x) * 0.5, bmin.y + 1.2, bmin.z);
      float dt = length(hp - tvP);
      inside = alb * (day + lamp + tvCol * 0.7 / (1.0 + dt * dt * 0.5));
      backLight = lampCol * lit * 0.5 + tvCol * 0.25;
    }

    // net curtains, drapes and pot plants
    float curtainA = 0.0;
    vec3 curtainC = vec3(0.0);
    if (uKind == 0 || uKind == 1) {
      bool kitchen = uKind == 1;
      float ct = h1(s * 11.3);
      float lace = textureLod(uLace, wp / 0.32, lodFor(800.0, gCamDist)).r;
      float fold = 0.5 + 0.5 * sin(wp.x * 40.0 + sin(wp.x * 6.0 + s) * 2.5);
      float a = (0.35 + 0.5 * lace) * (0.72 + 0.28 * fold);
      float cover = 0.0;
      if ((!kitchen && ct < 0.72) || (kitchen && ct < 0.3)) cover = step(0.03 + 0.012 * sin(wp.x * 30.0), wp.y);
      else if (ct < 0.92) cover = step(wp.y, uSize.y * 0.55 + 0.02 * sin(wp.x * 25.0));
      curtainA = a * cover;
      vec3 cl = uAmb * 0.42 + uSunCol * sunN * shadow * 0.22;
      curtainC = vec3(0.88, 0.86, 0.8) * (cl + backLight) * (0.82 + 0.18 * fold);
      if (!kitchen && h1(s * 17.9) < 0.62) {
        float closed = step(0.5, uNight) * step(h1(s * 19.1), 0.22);
        float dw = 0.22 + h1(s * 23.1) * 0.14;
        float inDrape = max(closed, step(wp.x, dw) + step(uSize.x - dw, wp.x));
        if (inDrape > 0.0) {
          vec3 fc = FABRIC[int(h1(s * 29.3) * 5.999)];
          float pat = h1(s * 31.7) < 0.5
            ? 0.8 + 0.2 * step(0.5, fract(wp.y * 6.0 + sin(wp.x * 20.0) * 0.2))
            : 0.82 + 0.18 * sin(wp.x * 60.0) * sin(wp.y * 60.0);
          float dfold = 0.6 + 0.4 * sin(wp.x * 28.0 + s);
          vec3 dc = fc * pat * dfold * (cl * 1.2 + backLight * 2.2);
          curtainC = mix(curtainC, dc, 0.96);
          curtainA = mix(curtainA, 1.0, 0.96);
        }
      }
      if (h1(s * 37.1) < 0.45 && wp.y < 0.38) {
        float q = wp.x / 0.5 + h1(s * 41.0) * 3.0;
        float slot = floor(q);
        if (h1(slot + s * 43.0) < 0.6) {
          float vi = floor(h1(slot * 7.0 + s) * 3.999);
          vec4 pl = textureLod(uPlants, vec2((vi + fract(q)) * 0.25, wp.y / 0.38), lodFor(300.0, gCamDist));
          curtainC = mix(curtainC, pl.rgb * (cl * 1.3 + backLight * 0.3), pl.a);
          curtainA = max(curtainA, pl.a);
        }
      }
    }
    inside = mix(inside, curtainC, curtainA);

    // double glazing: slightly tilted panes give each window its own reflection
    vec3 V = normalize(vWorld - cameraPosition);
    float pane = floor(wp.x / (uSize.x * 0.5)) + 2.0 * step(uSize.y - uTransom, wp.y);
    vec3 tilt = (vec3(h1(s * 47.0 + pane), h1(s * 53.0 + pane), h1(s * 59.0 + pane)) - 0.5) * 0.05;
    vec3 Nr = normalize(N + tilt);
    vec3 R = reflect(V, Nr);
    float cosT = clamp(dot(-V, Nr), 0.0, 1.0);
    float fres = 0.07 + 0.93 * pow(1.0 - cosT, 5.0);
    if (uKind == 2 || uKind == 4) fres *= 0.6;
    float glint = pow(max(dot(R, uSunDir), 0.0), 900.0) * 30.0 * shadow;
    col = inside * (1.0 - fres) * 0.86 + envColor(R) * fres + uSunCol * glint;
    if (uKind == 4) col = mix(col, ext * 0.18, 0.35); // grimy cellar glass
  }

  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <fog_fragment>
}
`;

// ------------------------------------------------------------------------- frame geometry

/** Box without its back face (windows are only ever seen from outside). */
function pushBox(arr, cx, cy, cz, sx, sy, sz, faces = 'ftblr') {
  const x0 = cx - sx / 2, x1 = cx + sx / 2, y0 = cy - sy / 2, y1 = cy + sy / 2, z0 = cz - sz / 2, z1 = cz + sz / 2;
  const q = (a, b, c, d, n) => arr.push({ a, b, c, d, n });
  if (faces.includes('f')) q([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], [0, 0, 1]);
  if (faces.includes('t')) q([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], [0, 1, 0]);
  if (faces.includes('b')) q([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], [0, -1, 0]);
  if (faces.includes('l')) q([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], [-1, 0, 0]);
  if (faces.includes('r')) q([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [1, 0, 0]);
}

function quadsToGeometry(quads) {
  const pos = [], nor = [], idx = [];
  for (const { a, b, c, d, n } of quads) {
    const base = pos.length / 3;
    pos.push(...a, ...b, ...c, ...d);
    for (let i = 0; i < 4; i++) nor.push(...n);
    idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setIndex(idx);
  return g;
}

export function frameMetrics(t) {
  return { fw: t.alu ? 0.05 : 0.065, mw: t.alu ? 0.06 : 0.085 };
}

function frameGeometry(t) {
  const { w, h } = t;
  const { fw, mw } = frameMetrics(t);
  const fd = 0.08, fz = 0.005;
  const q = [];
  // outer frame: only the front and the face towards the glass are ever visible
  pushBox(q, 0, h / 2 - fw / 2, fz, w, fw, fd, 'fb');
  pushBox(q, 0, -h / 2 + fw / 2, fz, w, fw, fd, 'ft');
  pushBox(q, -w / 2 + fw / 2, 0, fz, fw, h - fw * 2, fd, 'fr');
  pushBox(q, w / 2 - fw / 2, 0, fz, fw, h - fw * 2, fd, 'fl');
  const below = t.transom ? h - t.transom : h;
  if (t.transom) pushBox(q, 0, h / 2 - t.transom, fz, w - fw * 2, 0.07, fd * 0.9, 'fb');
  for (const m of t.mull) {
    const x = -w / 2 + m * w, top = -h / 2 + below;
    pushBox(q, x, (-h / 2 + fw + top) / 2, fz, mw, top - (-h / 2 + fw), fd * 0.9, 'fl');
  }
  if (t.panel) pushBox(q, 0, -h / 2 + fw + t.panel / 2, -0.005, w - fw * 2, t.panel, 0.04, 'ft');
  if (t.kind === KIND.HALL) {
    // push bars on both leaves
    const x0 = -w / 2 + t.mull[0] * w;
    pushBox(q, (-w / 2 + x0) / 2, -h / 2 + 1.0, 0.08, (x0 + w / 2) * 0.6, 0.035, 0.035);
    pushBox(q, (x0 + w / 2) / 2, -h / 2 + 1.0, 0.08, (w / 2 - x0) * 0.6, 0.035, 0.035);
  }
  return quadsToGeometry(q);
}

// ------------------------------------------------------------------------------- system

export class WindowSystem {
  constructor(tex, env) {
    this.tex = tex;
    this.env = env;
    this.items = new Map(); // type -> [{matrix, seed, frame}]
    this.sills = [];
    this.streaks = [];
  }

  /**
   * matrix: world transform of the glass plane centre (local +z = outward normal).
   * reveal: how far the glass sits behind the facade surface.
   */
  add(type, matrix, seed, frame, { reveal = 0.12, sill = true, streak = true, streakLen = 1.2, flat = false } = {}) {
    const t = WINDOW_TYPES[type];
    if (!this.items.has(type)) this.items.set(type, []);
    this.items.get(type).push({ matrix: matrix.clone(), seed, frame, flat });
    if (sill && t.sill > 0.1) {
      const m = new THREE.Matrix4().makeTranslation(0, -t.h / 2 - 0.015, 0.075 + (reveal - 0.12) * 0.5).multiply(
        new THREE.Matrix4().makeScale(t.w + 0.08, 0.03, Math.max(0.2, reveal + 0.09)),
      );
      this.sills.push(matrix.clone().multiply(m));
    }
    if (streak && streakLen > 0) {
      const m = new THREE.Matrix4().makeTranslation(0, -t.h / 2 - 0.03 - streakLen / 2, reveal + 0.003).multiply(
        new THREE.Matrix4().makeScale(t.w + 0.12, streakLen, 1),
      );
      this.streaks.push(matrix.clone().multiply(m));
    }
  }

  build(scene) {
    const steps = this.buildSteps(scene);
    let r = steps.next();
    while (!r.done) r = steps.next();
    return r.value;
  }

  /** build() in steps, yielding in between (for building while the scene runs). */
  *buildSteps(scene) {
    const { tex, env } = this;
    const frameMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.55, metalness: 0.0 });
    const sillMat = new THREE.MeshStandardMaterial({ color: 0x9c9c98, roughness: 0.4, metalness: 0.55 });
    const meshes = [];
    // frames: one instanced mesh per window type, only for windows set into real openings
    for (const [type, list] of this.items) {
      const framed = list.filter((it) => !it.flat);
      if (!framed.length) continue;
      const fm = new THREE.InstancedMesh(frameGeometry(WINDOW_TYPES[type]), frameMat, framed.length);
      for (let i = 0; i < framed.length; i++) {
        fm.setMatrixAt(i, framed[i].matrix);
        fm.setColorAt(i, framed[i].frame);
        if (i % 1500 === 1499) yield;
      }
      fm.receiveShadow = true;
      fm.castShadow = false;
      fm.computeBoundingSphere();
      scene.add(fm);
      meshes.push(fm);
      yield;
    }
    // glass: a single instanced mesh for every window in the estate
    const all = [];
    for (const [type, list] of this.items) for (const it of list) all.push([WINDOW_TYPES[type], it]);
    const n = all.length;
    const gg = new THREE.PlaneGeometry(1, 1);
    const sizeSeed = new Float32Array(n * 4), shape = new Float32Array(n * 4), room = new Float32Array(n * 4), frames = new Float32Array(n * 3);
    const glass = new THREE.InstancedMesh(gg, null, n);
    const sc = new THREE.Matrix4();
    for (let i = 0; i < n; i++) {
      const [t, it] = all[i];
      const { fw } = frameMetrics(t);
      sizeSeed.set([t.w, t.h, it.seed, t.kind], i * 4);
      shape.set([t.mull[0] != null ? t.mull[0] * t.w : -1, t.mull[1] != null ? t.mull[1] * t.w : -1, t.transom || -1, fw], i * 4);
      room.set([t.room[0], t.room[1], -(t.sill + t.h / 2), t.roomH ?? 2.62], i * 4);
      frames.set([it.frame.r, it.frame.g, it.frame.b], i * 3);
      glass.setMatrixAt(i, sc.makeScale(t.w, t.h, 1).premultiply(it.matrix));
      if (i % 1500 === 1499) yield;
    }
    yield;
    gg.setAttribute('aSizeSeed', new THREE.InstancedBufferAttribute(sizeSeed, 4));
    gg.setAttribute('aShape', new THREE.InstancedBufferAttribute(shape, 4));
    gg.setAttribute('aRoom', new THREE.InstancedBufferAttribute(room, 4));
    gg.setAttribute('aFrame', new THREE.InstancedBufferAttribute(frames, 3));
    const uniforms = THREE.UniformsUtils.merge([THREE.UniformsLib.lights, THREE.UniformsLib.fog]);
    uniforms.uRooms = { value: tex.rooms };
    uniforms.uWallpaper = { value: tex.wallpaper };
    uniforms.uLace = { value: tex.lace };
    uniforms.uPlants = { value: tex.plants };
    for (const k of ['uSunDir', 'uSunCol', 'uAmb', 'uZenith', 'uHorizon', 'uGroundCol', 'uNight', 'uLit', 'uTime']) uniforms[k] = env[k];
    glass.material = new THREE.ShaderMaterial({ uniforms, vertexShader, fragmentShader, lights: true, fog: true });
    glass.receiveShadow = true;
    // the facade has real openings, so without this the sun shines through every window and
    // a slab's shadow on the ground comes out striped
    glass.castShadow = true;
    glass.computeBoundingSphere();
    scene.add(glass);
    meshes.push(glass);
    this.glassMats = [glass.material];
    yield;
    if (this.sills.length) {
      const sillGeo = new THREE.BufferGeometry();
      sillGeo.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, 0.5, -0.5, 0.5, 0.5, -0.5, 0.5, 0.5, 0.5, -0.5, 0.5, 0.5, -0.5, -0.5, 0.5, 0.5, -0.5, 0.5, 0.5, 0.5, 0.5, -0.5, 0.5, 0.5], 3));
      sillGeo.setAttribute('normal', new THREE.Float32BufferAttribute([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1], 3));
      sillGeo.setIndex([0, 3, 2, 0, 2, 1, 4, 5, 6, 4, 6, 7]);
      const sm = new THREE.InstancedMesh(sillGeo, sillMat, this.sills.length);
      for (let i = 0; i < this.sills.length; i++) { sm.setMatrixAt(i, this.sills[i]); if (i % 5000 === 4999) yield; }
      sm.receiveShadow = true;
      sm.castShadow = false;
      sm.computeBoundingSphere();
      scene.add(sm);
      meshes.push(sm);
    }
    if (this.streaks.length) {
      const mat = new THREE.MeshBasicMaterial({
        map: tex.streak, color: 0x3a342c, transparent: true, opacity: 0.5, depthWrite: false,
        polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
      });
      const st = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), mat, this.streaks.length);
      for (let i = 0; i < this.streaks.length; i++) { st.setMatrixAt(i, this.streaks[i]); if (i % 5000 === 4999) yield; }
      st.computeBoundingSphere();
      st.renderOrder = 1;
      scene.add(st);
      meshes.push(st);
    }
    return meshes;
  }
}
