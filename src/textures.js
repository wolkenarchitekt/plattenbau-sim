import * as THREE from 'three';
import { Rng, TileNoise, fbmField, clamp, lerp, yieldFrame } from './util.js';

// Every texture in the scene is painted here at load time: no image files ship with the app.

let ANISO = 8;

function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  return { c, ctx, w, h };
}

function canvasTex(c, { srgb = true, repeat = true } = {}) {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.wrapS = t.wrapT = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  t.anisotropy = ANISO;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true;
  return t;
}

/**
 * Canvas pixels -> DataTexture. Transparent pixels get the average opaque colour so mipmaps
 * of alpha-tested foliage don't grow dark fringes. Rows are flipped to match CanvasTexture
 * orientation (canvas top = v 1).
 */
function dataTex(c, { srgb = true, repeat = false } = {}) {
  const ctx = c.getContext('2d');
  const w = c.width, h = c.height;
  const img = ctx.getImageData(0, 0, w, h).data;
  let r = 0, g = 0, b = 0, n = 0;
  for (let i = 0; i < img.length; i += 4) {
    if (img[i + 3] > 200) { r += img[i]; g += img[i + 1]; b += img[i + 2]; n++; }
  }
  if (n) { r /= n; g /= n; b /= n; }
  const out = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    const sy = h - 1 - y;
    for (let x = 0; x < w; x++) {
      const si = (sy * w + x) * 4, di = (y * w + x) * 4;
      const a = img[si + 3];
      if (a < 250) {
        const k = a / 255;
        out[di] = img[si] * k + r * (1 - k);
        out[di + 1] = img[si + 1] * k + g * (1 - k);
        out[di + 2] = img[si + 2] * k + b * (1 - k);
      } else {
        out[di] = img[si];
        out[di + 1] = img[si + 1];
        out[di + 2] = img[si + 2];
      }
      out[di + 3] = a;
    }
  }
  const t = new THREE.DataTexture(out, w, h, THREE.RGBAFormat);
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.wrapS = t.wrapT = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = ANISO;
  t.needsUpdate = true;
  return t;
}

/** Height field (Float32, row 0 = top) -> tangent-space normal map (OpenGL convention). */
function normalTex(hf, w, h, strength, wrap = true) {
  const { c, ctx } = makeCanvas(w, h);
  const img = ctx.createImageData(w, h);
  const d = img.data;
  for (let y = 0; y < h; y++) {
    const yu = wrap ? (y - 1 + h) % h : Math.max(0, y - 1);
    const yd = wrap ? (y + 1) % h : Math.min(h - 1, y + 1);
    for (let x = 0; x < w; x++) {
      const xl = wrap ? (x - 1 + w) % w : Math.max(0, x - 1);
      const xr = wrap ? (x + 1) % w : Math.min(w - 1, x + 1);
      const gx = (hf[y * w + xr] - hf[y * w + xl]) * strength;
      const gy = (hf[yu * w + x] - hf[yd * w + x]) * strength;
      let nx = -gx, ny = -gy, nz = 1;
      const l = Math.hypot(nx, ny, nz);
      nx /= l; ny /= l; nz /= l;
      const i = (y * w + x) * 4;
      d[i] = (nx * 0.5 + 0.5) * 255;
      d[i + 1] = (ny * 0.5 + 0.5) * 255;
      d[i + 2] = (nz * 0.5 + 0.5) * 255;
      d[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return canvasTex(c, { srgb: false, repeat: wrap });
}

function heightFromCanvas(ctx, w, h) {
  const d = ctx.getImageData(0, 0, w, h).data;
  const out = new Float32Array(w * h);
  for (let i = 0; i < out.length; i++) out[i] = d[i * 4] / 255;
  return out;
}

function lumaField(ctx, w, h) {
  const d = ctx.getImageData(0, 0, w, h).data;
  const out = new Float32Array(w * h);
  for (let i = 0; i < out.length; i++) out[i] = (d[i * 4] * 0.3 + d[i * 4 + 1] * 0.59 + d[i * 4 + 2] * 0.11) / 255;
  return out;
}

/** Call fn(dx, dy) for each wrap offset, so shapes crossing an edge reappear on the other side. */
function wrap9(ctx, w, h, fn) {
  for (const oy of [-h, 0, h]) for (const ox of [-w, 0, w]) {
    ctx.save();
    ctx.translate(ox, oy);
    fn();
    ctx.restore();
  }
}

/** Add a dome to a Float32 height field. */
function stamp(hf, w, h, cx, cy, r, amount, wrap = true) {
  const r2 = r * r;
  const x0 = Math.floor(cx - r), x1 = Math.ceil(cx + r), y0 = Math.floor(cy - r), y1 = Math.ceil(cy + r);
  for (let y = y0; y <= y1; y++) {
    let yy = y;
    if (wrap) yy = ((y % h) + h) % h; else if (y < 0 || y >= h) continue;
    for (let x = x0; x <= x1; x++) {
      const dd = (x - cx) ** 2 + (y - cy) ** 2;
      if (dd > r2) continue;
      let xx = x;
      if (wrap) xx = ((x % w) + w) % w; else if (x < 0 || x >= w) continue;
      const i = yy * w + xx;
      hf[i] = Math.max(hf[i], amount * Math.sqrt(1 - dd / r2));
    }
  }
}

const rgb = (r, g, b, a = 1) => `rgba(${r | 0},${g | 0},${b | 0},${a})`;

// ------------------------------------------------------------------------------------------
// Facade panels: 2x2 atlas of WBS 70 outer wall panels with fine exposed aggregate
// ("Waschbeton"), sealed joints at the edges and different amounts of weathering.

function facadeAtlas() {
  const S = 1024, T = 512;
  const { c, ctx } = makeCanvas(S, S);
  const img = ctx.createImageData(S, S);
  const d = img.data;
  const hf = new Float32Array(S * S);
  const mott = fbmField(S, S, 6, 6, 5, 11);
  const blotch = fbmField(S, S, 24, 24, 3, 13);
  const rng = new Rng(5);
  const pal = [[150, 146, 140], [98, 95, 90], [228, 224, 214], [178, 160, 134], [124, 116, 106], [238, 236, 232], [190, 172, 150], [160, 140, 120]];
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const i = y * S + x;
      const m = 0.88 + 0.2 * mott[i] + (blotch[i] - 0.5) * 0.06;
      let r = 206 * m, g = 200 * m, b = 188 * m;
      let hv = 0.35 + rng.next() * 0.08;
      const q = rng.next();
      if (q < 0.45) {
        const p = pal[(rng.next() * pal.length) | 0];
        const k = 0.5 + rng.next() * 0.4;
        r = lerp(r, p[0] * m, k); g = lerp(g, p[1] * m, k); b = lerp(b, p[2] * m, k);
        hv += 0.2 + rng.next() * 0.3;
      } else if (q < 0.47) {
        r *= 0.8; g *= 0.8; b *= 0.8;
        hv -= 0.2;
      }
      const o = i * 4;
      d[o] = r; d[o + 1] = g; d[o + 2] = b; d[o + 3] = 255;
      hf[i] = hv;
    }
  }
  ctx.putImageData(img, 0, 0);

  // a scattering of bigger pebbles
  for (let k = 0; k < 5000; k++) {
    const x = rng.next() * S, y = rng.next() * S, r = 1.2 + rng.next() * 1.6;
    const p = pal[(rng.next() * pal.length) | 0];
    ctx.fillStyle = rgb(p[0] * 0.5 + 103, p[1] * 0.5 + 100, p[2] * 0.5 + 94, 0.75);
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
    stamp(hf, S, S, x, y, r, 0.9);
  }

  for (let ty = 0; ty < 2; ty++) {
    for (let tx = 0; tx < 2; tx++) {
      const t = ty * 2 + tx;
      const x0 = tx * T, y0 = ty * T;
      ctx.save();
      ctx.beginPath();
      ctx.rect(x0, y0, T, T);
      ctx.clip();
      const dirt = [0.6, 1.3, 0.9, 1.6][t];

      // run-off streaks from the joint above
      const nStreak = [10, 26, 16, 30][t];
      for (let k = 0; k < nStreak; k++) {
        const sx = x0 + rng.next() * T;
        const len = T * (0.15 + rng.next() * 0.8);
        const w = 1.5 + rng.next() * 9;
        const a = (0.03 + rng.next() * 0.1) * dirt;
        const g = ctx.createLinearGradient(0, y0, 0, y0 + len);
        g.addColorStop(0, rgb(58, 54, 48, a));
        g.addColorStop(0.6, rgb(62, 58, 52, a * 0.5));
        g.addColorStop(1, rgb(62, 58, 52, 0));
        ctx.fillStyle = g;
        let xx = sx;
        for (let yy = y0; yy < y0 + len; yy += 8) {
          xx += (rng.next() - 0.5) * 1.2;
          ctx.fillRect(xx - w / 2, yy, w, 8);
        }
      }
      // grime band under the top joint and above the bottom one
      let g = ctx.createLinearGradient(0, y0, 0, y0 + T * 0.12);
      g.addColorStop(0, rgb(50, 46, 42, 0.16 * dirt));
      g.addColorStop(1, rgb(50, 46, 42, 0));
      ctx.fillStyle = g;
      ctx.fillRect(x0, y0, T, T * 0.12);
      g = ctx.createLinearGradient(0, y0 + T, 0, y0 + T * 0.75);
      g.addColorStop(0, rgb(60, 56, 50, 0.14 * dirt));
      g.addColorStop(1, rgb(60, 56, 50, 0));
      ctx.fillStyle = g;
      ctx.fillRect(x0, y0 + T * 0.75, T, T * 0.25);

      if (t === 2) {
        // patched repairs with smoother mortar
        for (let k = 0; k < 4; k++) {
          const px = x0 + 40 + rng.next() * (T - 80), py = y0 + 40 + rng.next() * (T - 80);
          ctx.fillStyle = rgb(196, 192, 184, 0.75);
          ctx.beginPath();
          const n = 9, rr = 10 + rng.next() * 26;
          for (let j = 0; j < n; j++) {
            const ang = (j / n) * Math.PI * 2, rad = rr * (0.6 + rng.next() * 0.6);
            const fx = px + Math.cos(ang) * rad, fy = py + Math.sin(ang) * rad * 0.7;
            if (j === 0) ctx.moveTo(fx, fy); else ctx.lineTo(fx, fy);
          }
          ctx.closePath();
          ctx.fill();
        }
      }
      if (t === 3 || t === 1) {
        // rust bleeding from a corroded anchor
        const nr = t === 3 ? 3 : 1;
        for (let k = 0; k < nr; k++) {
          const px = x0 + 20 + rng.next() * (T - 40), py = y0 + 6 + rng.next() * T * 0.5;
          const len = 60 + rng.next() * 160;
          const gr = ctx.createLinearGradient(0, py, 0, py + len);
          gr.addColorStop(0, rgb(140, 72, 32, 0.55));
          gr.addColorStop(1, rgb(140, 90, 50, 0));
          ctx.fillStyle = gr;
          ctx.fillRect(px - 2, py, 4 + rng.next() * 3, len);
          ctx.fillStyle = rgb(110, 55, 25, 0.8);
          ctx.beginPath();
          ctx.arc(px, py, 2.5, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      if (t === 3) {
        g = ctx.createLinearGradient(0, y0 + T, 0, y0 + T * 0.7);
        g.addColorStop(0, rgb(78, 92, 60, 0.18));
        g.addColorStop(1, rgb(78, 92, 60, 0));
        ctx.fillStyle = g;
        ctx.fillRect(x0, y0 + T * 0.7, T, T * 0.3);
      }

      // sealed joints: dark elastic sealant, a slightly shadowed chamfer
      ctx.fillStyle = rgb(70, 68, 64);
      ctx.fillRect(x0, y0, T, 3);
      ctx.fillRect(x0, y0 + T - 3, T, 3);
      ctx.fillRect(x0, y0, 3, T);
      ctx.fillRect(x0 + T - 3, y0, 3, T);
      ctx.fillStyle = rgb(40, 38, 35, 0.35);
      ctx.fillRect(x0, y0 + 3, T, 3);
      ctx.fillRect(x0 + 3, y0, 2, T);
      ctx.fillStyle = rgb(255, 255, 250, 0.12);
      ctx.fillRect(x0, y0 + T - 5, T, 2);
      ctx.restore();

      for (let yy = y0; yy < y0 + T; yy++) {
        for (let xx = x0; xx < x0 + T; xx++) {
          const e = Math.min(xx - x0, x0 + T - 1 - xx, yy - y0, y0 + T - 1 - yy);
          if (e < 3) hf[yy * S + xx] = 0;
          else if (e < 6) hf[yy * S + xx] *= 0.4 + (e - 3) * 0.2;
        }
      }
    }
  }
  return { map: canvasTex(c, { repeat: false }), normalMap: normalTex(hf, S, S, 1.6, false) };
}

// Smooth formwork concrete for reveals, slabs, partitions and canopies (512 px = 2 m).
function concrete(seed = 21, base = [178, 175, 168]) {
  const S = 512;
  const { c, ctx } = makeCanvas(S, S);
  const img = ctx.createImageData(S, S);
  const d = img.data;
  const hf = new Float32Array(S * S);
  const m1 = fbmField(S, S, 5, 5, 5, seed);
  const m2 = fbmField(S, S, 40, 40, 2, seed + 1);
  const st = fbmField(S, S, 3, 3, 4, seed + 2);
  const rng = new Rng(seed);
  for (let i = 0; i < S * S; i++) {
    let m = 0.84 + 0.24 * m1[i] + (m2[i] - 0.5) * 0.08;
    if (st[i] > 0.6) m *= 1 - (st[i] - 0.6) * 0.5;
    let hv = 0.5 + (m2[i] - 0.5) * 0.3;
    const q = rng.next();
    if (q < 0.012) { m *= 0.62; hv = 0.1; }
    else if (q < 0.1) m *= 0.95 + rng.next() * 0.1;
    d[i * 4] = base[0] * m; d[i * 4 + 1] = base[1] * m; d[i * 4 + 2] = base[2] * m; d[i * 4 + 3] = 255;
    hf[i] = hv;
  }
  ctx.putImageData(img, 0, 0);
  return { map: canvasTex(c), normalMap: normalTex(hf, S, S, 1.2) };
}

// Coarse river-gravel exposed aggregate for plinths, planters and bench feet (512 px = 1 m).
function waschbeton(seed = 31) {
  const S = 512;
  const { c, ctx } = makeCanvas(S, S);
  const hf = new Float32Array(S * S);
  const rng = new Rng(seed);
  const m = fbmField(S, S, 6, 6, 4, seed);
  const img = ctx.createImageData(S, S);
  for (let i = 0; i < S * S; i++) {
    const k = 0.8 + m[i] * 0.3;
    img.data[i * 4] = 118 * k; img.data[i * 4 + 1] = 113 * k; img.data[i * 4 + 2] = 104 * k; img.data[i * 4 + 3] = 255;
    hf[i] = 0.1 * m[i];
  }
  ctx.putImageData(img, 0, 0);
  const pal = [[184, 172, 152], [140, 130, 116], [204, 198, 188], [108, 104, 98], [168, 142, 112], [150, 150, 148], [192, 176, 142], [130, 112, 96]];
  for (let k = 0; k < 3200; k++) {
    const x = rng.next() * S, y = rng.next() * S;
    const r = 3.5 + rng.next() ** 1.5 * 8;
    const p = pal[(rng.next() * pal.length) | 0];
    const sq = 0.7 + rng.next() * 0.3, rot = rng.next() * Math.PI;
    const draw = () => {
      const g = ctx.createRadialGradient(x - r * 0.3, y - r * 0.35, r * 0.1, x, y, r);
      g.addColorStop(0, rgb(p[0] * 1.15, p[1] * 1.15, p[2] * 1.15));
      g.addColorStop(0.7, rgb(p[0], p[1], p[2]));
      g.addColorStop(1, rgb(p[0] * 0.6, p[1] * 0.6, p[2] * 0.6));
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.ellipse(x, y, r, r * sq, rot, 0, Math.PI * 2);
      ctx.fill();
    };
    const nearEdge = x < r * 2 || x > S - r * 2 || y < r * 2 || y > S - r * 2;
    if (nearEdge) wrap9(ctx, S, S, draw); else draw();
    stamp(hf, S, S, x, y, r, 0.5 + r / 12);
  }
  return { map: canvasTex(c), normalMap: normalTex(hf, S, S, 0.9) };
}

// Vertical ribbed concrete for loggia parapets (512 px = 1.2 m wide, v spans one parapet).
function ribbed() {
  const S = 512;
  const { c, ctx } = makeCanvas(S, S);
  const img = ctx.createImageData(S, S);
  const hf = new Float32Array(S * S);
  const m = fbmField(S, S, 4, 4, 4, 41);
  const f = fbmField(S, S, 64, 64, 1, 42);
  const st = fbmField(S, S, 32, 2, 3, 43);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const i = y * S + x;
      const t = (x % 16) / 16;
      const rib = clamp((t - 0.08) / 0.2, 0, 1) * clamp((0.92 - t) / 0.2, 0, 1);
      const yy = y / S;
      let k = (0.8 + 0.2 * rib) * (0.9 + 0.18 * m[i]) * (0.97 + f[i] * 0.06);
      const grime = (1 - rib) * (0.2 + 0.5 * st[i]) * (0.4 + yy * 0.8);
      k *= 1 - grime * 0.35;
      if (yy > 0.9) k *= 0.85 + (1 - yy) * 1.5;
      img.data[i * 4] = 224 * k; img.data[i * 4 + 1] = 220 * k; img.data[i * 4 + 2] = 212 * k; img.data[i * 4 + 3] = 255;
      hf[i] = rib * 0.9 + f[i] * 0.06;
    }
  }
  ctx.putImageData(img, 0, 0);
  return { map: canvasTex(c), normalMap: normalTex(hf, S, S, 2.2) };
}

// Small glazed ceramic tiles (512 px = 1 m, 8x8 tiles). Base is near white: vertex colours tint them.
function tiles() {
  const S = 512, N = 8, P = S / N, G = 3;
  const { c, ctx } = makeCanvas(S, S);
  const rough = makeCanvas(S, S);
  const hf = new Float32Array(S * S);
  const rng = new Rng(51);
  ctx.fillStyle = rgb(150, 147, 140);
  ctx.fillRect(0, 0, S, S);
  rough.ctx.fillStyle = rgb(0, 235, 0);
  rough.ctx.fillRect(0, 0, S, S);
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      const x = i * P + G / 2, y = j * P + G / 2, s = P - G;
      if (rng.chance(0.018)) {
        ctx.fillStyle = rgb(130, 126, 118);
        ctx.fillRect(x, y, s, s);
        continue;
      }
      const k = 0.86 + rng.next() * 0.14;
      const g = ctx.createLinearGradient(x, y, x + s, y + s);
      g.addColorStop(0, rgb(240 * k, 237 * k, 230 * k));
      g.addColorStop(1, rgb(222 * k, 219 * k, 211 * k));
      ctx.fillStyle = g;
      ctx.fillRect(x, y, s, s);
      rough.ctx.fillStyle = rgb(0, 60 + rng.next() * 40, 0);
      rough.ctx.fillRect(x, y, s, s);
      if (rng.chance(0.05)) {
        ctx.strokeStyle = rgb(90, 88, 84, 0.7);
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(x + rng.next() * s, y);
        ctx.lineTo(x + rng.next() * s, y + s);
        ctx.stroke();
      }
      for (let yy = Math.floor(y); yy < y + s; yy++) for (let xx = Math.floor(x); xx < x + s; xx++) {
        const e = Math.min(xx - x, x + s - xx, yy - y, y + s - yy);
        hf[yy * S + xx] = e < 2 ? 0.5 + e * 0.25 : 1;
      }
    }
  }
  return {
    map: canvasTex(c),
    normalMap: normalTex(hf, S, S, 1.5),
    roughnessMap: canvasTex(rough.c, { srgb: false }),
  };
}

// Old asphalt with aggregate, cracks, patches and oil stains (1024 px = 8 m).
function asphalt() {
  const S = 1024;
  const { c, ctx } = makeCanvas(S, S);
  const hc = makeCanvas(S, S);
  const rng = new Rng(61);
  const m1 = fbmField(S, S, 6, 6, 5, 61);
  const m2 = fbmField(S, S, 64, 64, 2, 62);
  const img = ctx.createImageData(S, S);
  const himg = hc.ctx.createImageData(S, S);
  for (let i = 0; i < S * S; i++) {
    let k = 0.82 + 0.3 * m1[i] + (m2[i] - 0.5) * 0.1;
    let h = 128;
    const q = rng.next();
    if (q < 0.08) { k *= 1.35 + rng.next() * 0.5; h = 190; }
    else if (q < 0.13) { k *= 0.65; h = 70; }
    img.data[i * 4] = 76 * k; img.data[i * 4 + 1] = 75 * k; img.data[i * 4 + 2] = 73 * k; img.data[i * 4 + 3] = 255;
    himg.data[i * 4] = h; himg.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  hc.ctx.putImageData(himg, 0, 0);

  // patches of newer, darker asphalt
  for (let k = 0; k < 4; k++) {
    const x = rng.next() * S, y = rng.next() * S, w = 80 + rng.next() * 220, h = 60 + rng.next() * 160, a = rng.next() * Math.PI;
    wrap9(ctx, S, S, () => {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(a);
      ctx.fillStyle = rgb(50, 50, 52, 0.75);
      ctx.fillRect(-w / 2, -h / 2, w, h);
      ctx.strokeStyle = rgb(30, 30, 30, 0.6);
      ctx.lineWidth = 2;
      ctx.strokeRect(-w / 2, -h / 2, w, h);
      ctx.restore();
    });
  }
  // cracks (random walks, sometimes branching)
  const crack = (x, y, a, steps, w) => {
    const pts = [[x, y]];
    for (let s = 0; s < steps; s++) {
      a += (rng.next() - 0.5) * 0.9;
      x += Math.cos(a) * (3 + rng.next() * 4);
      y += Math.sin(a) * (3 + rng.next() * 4);
      pts.push([x, y]);
      if (rng.chance(0.03) && w > 0.8) crack(x, y, a + rng.sign() * 1.2, steps * 0.4 | 0, w * 0.6);
    }
    for (const [cx, col] of [[ctx, rgb(26, 26, 26, 0.85)], [hc.ctx, rgb(20, 20, 20)]]) {
      wrap9(cx, S, S, () => {
        cx.strokeStyle = col;
        cx.lineWidth = w;
        cx.lineJoin = 'round';
        cx.beginPath();
        pts.forEach(([px, py], i) => (i ? cx.lineTo(px, py) : cx.moveTo(px, py)));
        cx.stroke();
      });
    }
  };
  for (let k = 0; k < 9; k++) crack(rng.next() * S, rng.next() * S, rng.next() * 6.28, 30 + rng.int(0, 120), 1.2 + rng.next() * 1.4);
  // oil stains
  for (let k = 0; k < 7; k++) {
    const x = rng.next() * S, y = rng.next() * S, r = 14 + rng.next() * 40;
    wrap9(ctx, S, S, () => {
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, rgb(22, 20, 18, 0.4));
      g.addColorStop(1, rgb(22, 20, 18, 0));
      ctx.fillStyle = g;
      ctx.fillRect(x - r, y - r, r * 2, r * 2);
    });
  }
  const hf = heightFromCanvas(hc.ctx, S, S);
  return { map: canvasTex(c), normalMap: normalTex(hf, S, S, 2.0) };
}

// 50x50 cm concrete sidewalk slabs, worn and tilted (1024 px = 4 m).
function sidewalk() {
  const S = 1024, N = 8, P = S / N;
  const { c, ctx } = makeCanvas(S, S);
  const rng = new Rng(71);
  const m = fbmField(S, S, 8, 8, 4, 71);
  const f = fbmField(S, S, 128, 128, 1, 72);
  const img = ctx.createImageData(S, S);
  const hf = new Float32Array(S * S);
  const slab = [];
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    slab.push({ k: 0.88 + rng.next() * 0.16, w: rng.next() * 0.06 - 0.03, gx: (rng.next() - 0.5) * 0.25, gy: (rng.next() - 0.5) * 0.25 });
  }
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const i = y * S + x;
      const sl = slab[((y / P) | 0) * N + ((x / P) | 0)];
      const lx = (x % P) / P - 0.5, ly = (y % P) / P - 0.5;
      let k = sl.k * (0.9 + 0.16 * m[i]) * (0.96 + 0.08 * f[i]);
      const q = rng.next();
      if (q < 0.05) k *= 1.15; else if (q < 0.08) k *= 0.8;
      img.data[i * 4] = 182 * k * (1 + sl.w); img.data[i * 4 + 1] = 179 * k; img.data[i * 4 + 2] = 171 * k * (1 - sl.w); img.data[i * 4 + 3] = 255;
      hf[i] = 0.6 + lx * sl.gx + ly * sl.gy + f[i] * 0.04;
    }
  }
  ctx.putImageData(img, 0, 0);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const x = i * P, y = j * P;
    if (rng.chance(0.1)) {
      ctx.strokeStyle = rgb(70, 68, 62, 0.8);
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      let px = x + rng.next() * P, py = y;
      ctx.moveTo(px, py);
      for (let s = 0; s < 8; s++) { px += (rng.next() - 0.5) * 18; py += P / 8; ctx.lineTo(px, py); }
      ctx.stroke();
    }
    if (rng.chance(0.14)) {
      const cx = x + rng.next() * P, cy = y + rng.next() * P, r = 8 + rng.next() * 30;
      const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
      g.addColorStop(0, rgb(80, 74, 66, 0.25));
      g.addColorStop(1, rgb(80, 74, 66, 0));
      ctx.fillStyle = g;
      ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
    }
    if (rng.chance(0.06)) {
      ctx.fillStyle = rgb(95, 90, 80);
      ctx.beginPath();
      ctx.moveTo(x, y); ctx.lineTo(x + 10 + rng.next() * 16, y); ctx.lineTo(x, y + 10 + rng.next() * 16);
      ctx.fill();
    }
  }
  // joints with dirt and a little moss
  for (let j = 0; j <= N; j++) {
    for (let k = 0; k < S; k += 4) {
      const mossy = rng.chance(0.25);
      ctx.fillStyle = mossy ? rgb(78 + rng.next() * 20, 96 + rng.next() * 20, 52, 0.9) : rgb(92, 88, 80, 0.95);
      ctx.fillRect(k, j * P - 2, 4, 4);
      ctx.fillStyle = mossy ? rgb(78, 100, 52, 0.9) : rgb(92, 88, 80, 0.95);
      ctx.fillRect(j * P - 2, k, 4, 4);
    }
  }
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const ex = Math.min(x % P, P - (x % P)), ey = Math.min(y % P, P - (y % P));
    if (Math.min(ex, ey) < 2.5) hf[y * S + x] = 0.2;
  }
  return { map: canvasTex(c), normalMap: normalTex(hf, S, S, 3.0) };
}

// Worn lawn seen from above with fallen leaves (1024 px = 5 m).
function grass() {
  const S = 1024;
  const { c, ctx } = makeCanvas(S, S);
  const rng = new Rng(81);
  const soil = fbmField(S, S, 8, 8, 4, 81);
  const zone = fbmField(S, S, 3, 3, 3, 82);
  const img = ctx.createImageData(S, S);
  for (let i = 0; i < S * S; i++) {
    const k = 0.75 + soil[i] * 0.4;
    img.data[i * 4] = 86 * k; img.data[i * 4 + 1] = 76 * k; img.data[i * 4 + 2] = 54 * k; img.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  // blades, bucketed by colour so each bucket is one stroke() call
  const buckets = new Map();
  for (let k = 0; k < 90000; k++) {
    const x = rng.next() * S, y = rng.next() * S;
    const z = zone[((y | 0) % S) * S + ((x | 0) % S)];
    const dry = clamp((z - 0.55) * 3, 0, 1) * 0.8 + (rng.chance(0.06) ? 0.6 : 0);
    const shade = rng.int(0, 5);
    const key = `${Math.round(dry * 4)}_${shade}`;
    if (!buckets.has(key)) buckets.set(key, []);
    const a = rng.next() * Math.PI * 2, l = 3 + rng.next() * 9;
    buckets.get(key).push(x, y, x + Math.cos(a) * l, y + Math.sin(a) * l);
  }
  ctx.lineCap = 'round';
  for (const [key, segs] of buckets) {
    const [dq, sh] = key.split('_').map(Number);
    const dry = dq / 4, k = 0.75 + sh * 0.09;
    const r = lerp(64, 150, dry) * k, g = lerp(104, 136, dry) * k, b = lerp(42, 70, dry) * k;
    ctx.strokeStyle = rgb(r, g, b, 0.9);
    ctx.lineWidth = 1.3;
    // only blades near the border need the wrapped copies
    const inner = [], edge = [];
    for (let i = 0; i < segs.length; i += 4) {
      const x = segs[i], y = segs[i + 1];
      (x < 14 || y < 14 || x > S - 14 || y > S - 14 ? edge : inner).push(segs[i], segs[i + 1], segs[i + 2], segs[i + 3]);
    }
    const draw = (list) => {
      ctx.beginPath();
      for (let i = 0; i < list.length; i += 4) { ctx.moveTo(list[i], list[i + 1]); ctx.lineTo(list[i + 2], list[i + 3]); }
      ctx.stroke();
    };
    draw(inner);
    wrap9(ctx, S, S, () => draw(edge));
  }
  // clover / moss patches
  for (let k = 0; k < 60; k++) {
    const x = rng.next() * S, y = rng.next() * S;
    for (let j = 0; j < 30; j++) {
      ctx.fillStyle = rgb(52 + rng.next() * 20, 88 + rng.next() * 25, 38, 0.8);
      ctx.beginPath();
      ctx.arc(x + (rng.next() - 0.5) * 30, y + (rng.next() - 0.5) * 30, 1.5 + rng.next() * 2, 0, 6.28);
      ctx.fill();
    }
  }
  // fallen leaves
  const lc = [[198, 156, 44], [186, 104, 34], [130, 86, 42], [160, 140, 60], [205, 176, 70]];
  for (let k = 0; k < 260; k++) {
    const x = rng.next() * S, y = rng.next() * S, p = rng.pick(lc), r = 3 + rng.next() * 4;
    ctx.fillStyle = rgb(p[0], p[1], p[2], 0.95);
    ctx.beginPath();
    ctx.ellipse(x, y, r, r * 0.55, rng.next() * 3.14, 0, 6.28);
    ctx.fill();
  }
  const hf = lumaField(ctx, S, S);
  return { map: canvasTex(c), normalMap: normalTex(hf, S, S, 2.0) };
}

function dirt(seed = 91, base = [112, 96, 72]) {
  const S = 512;
  const { c, ctx } = makeCanvas(S, S);
  const rng = new Rng(seed);
  const m = fbmField(S, S, 6, 6, 5, seed);
  const w = fbmField(S, S, 3, 3, 3, seed + 1);
  const img = ctx.createImageData(S, S);
  const hf = new Float32Array(S * S);
  for (let i = 0; i < S * S; i++) {
    let k = 0.7 + m[i] * 0.5;
    if (w[i] > 0.62) k *= 0.8;
    if (rng.chance(0.04)) k *= 1.3;
    img.data[i * 4] = base[0] * k; img.data[i * 4 + 1] = base[1] * k; img.data[i * 4 + 2] = base[2] * k; img.data[i * 4 + 3] = 255;
    hf[i] = m[i];
  }
  ctx.putImageData(img, 0, 0);
  for (let k = 0; k < 900; k++) {
    const x = rng.next() * S, y = rng.next() * S, r = 1 + rng.next() * 3, g = 110 + rng.next() * 70;
    ctx.fillStyle = rgb(g, g * 0.95, g * 0.88);
    ctx.beginPath();
    ctx.arc(x, y, r, 0, 6.28);
    ctx.fill();
    stamp(hf, S, S, x, y, r, 1);
  }
  return { map: canvasTex(c), normalMap: normalTex(hf, S, S, 1.5) };
}

function sand() {
  const S = 512;
  const { c, ctx } = makeCanvas(S, S);
  const rng = new Rng(95);
  const m = fbmField(S, S, 8, 8, 4, 95);
  const img = ctx.createImageData(S, S);
  for (let i = 0; i < S * S; i++) {
    const k = (0.86 + m[i] * 0.22) * (0.94 + rng.next() * 0.12);
    img.data[i * 4] = 206 * k; img.data[i * 4 + 1] = 186 * k; img.data[i * 4 + 2] = 146 * k; img.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  for (let k = 0; k < 30; k++) {
    const x = rng.next() * S, y = rng.next() * S;
    ctx.fillStyle = rgb(150, 130, 96, 0.25);
    ctx.beginPath();
    ctx.ellipse(x, y, 10, 18, rng.next() * 3, 0, 6.28);
    ctx.fill();
  }
  const hf = lumaField(ctx, S, S);
  return { map: canvasTex(c), normalMap: normalTex(hf, S, S, 2.0) };
}

function bark() {
  const W = 256, H = 512;
  const { c, ctx } = makeCanvas(W, H);
  const f = fbmField(W, H, 12, 4, 5, 101);
  const g = fbmField(W, H, 32, 32, 2, 102);
  const img = ctx.createImageData(W, H);
  const hf = new Float32Array(W * H);
  for (let i = 0; i < W * H; i++) {
    const v = 1 - Math.abs(f[i] - 0.5) * 2;
    const k = 0.45 + v * 0.65 + (g[i] - 0.5) * 0.15;
    img.data[i * 4] = 98 * k; img.data[i * 4 + 1] = 88 * k; img.data[i * 4 + 2] = 78 * k; img.data[i * 4 + 3] = 255;
    hf[i] = v;
  }
  ctx.putImageData(img, 0, 0);
  return { map: canvasTex(c), normalMap: normalTex(hf, W, H, 3) };
}

function birch() {
  const W = 256, H = 512;
  const { c, ctx } = makeCanvas(W, H);
  const rng = new Rng(111);
  const m = fbmField(W, H, 4, 8, 4, 111);
  const img = ctx.createImageData(W, H);
  for (let i = 0; i < W * H; i++) {
    let k = 0.86 + m[i] * 0.16;
    if (m[i] > 0.7) k *= 0.55;
    img.data[i * 4] = 226 * k; img.data[i * 4 + 1] = 223 * k; img.data[i * 4 + 2] = 214 * k; img.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  for (let k = 0; k < 170; k++) {
    const x = rng.next() * W, y = rng.next() * H, w = 6 + rng.next() * 34, h = 1 + rng.next() * 3;
    ctx.fillStyle = rgb(38, 34, 30, 0.85);
    wrap9(ctx, W, H, () => ctx.fillRect(x, y, w, h));
  }
  const hf = lumaField(ctx, W, H);
  return { map: canvasTex(c), normalMap: normalTex(hf, W, H, 1.5) };
}

// Leaf clusters: 2x2 atlas (linden, autumn mix, birch, poplar).
function leaves() {
  const S = 512, T = 256;
  const { c, ctx } = makeCanvas(S, S);
  const rng = new Rng(121);
  const sets = [
    { size: [10, 15], cols: [[72, 112, 40], [92, 128, 46], [60, 96, 36], [104, 136, 52]] },
    { size: [10, 15], cols: [[96, 124, 44], [176, 150, 46], [196, 132, 40], [120, 132, 48], [150, 120, 40]] },
    { size: [6, 9], cols: [[136, 150, 58], [168, 160, 64], [112, 136, 50], [190, 170, 70]] },
    { size: [9, 13], cols: [[54, 88, 38], [66, 100, 42], [120, 136, 110], [80, 110, 46]] },
  ];
  sets.forEach((set, vi) => {
    const ox = (vi % 2) * T, oy = ((vi / 2) | 0) * T;
    const cx = ox + T / 2, cy = oy + T / 2;
    ctx.save();
    ctx.beginPath();
    ctx.rect(ox, oy, T, T);
    ctx.clip();
    ctx.strokeStyle = rgb(80, 64, 48);
    ctx.lineWidth = 2;
    for (let k = 0; k < 7; k++) {
      const a = rng.next() * 6.28;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.quadraticCurveTo(cx + Math.cos(a + 0.4) * 50, cy + Math.sin(a + 0.4) * 50, cx + Math.cos(a) * 105, cy + Math.sin(a) * 105);
      ctx.stroke();
    }
    const n = vi === 2 ? 320 : 190;
    for (let k = 0; k < n; k++) {
      const rr = Math.sqrt(rng.next()) * 108;
      const a = rng.next() * 6.28;
      const x = cx + Math.cos(a) * rr, y = cy + Math.sin(a) * rr;
      const s = set.size[0] + rng.next() * (set.size[1] - set.size[0]);
      const p = rng.pick(set.cols);
      const k2 = 0.8 + rng.next() * 0.35;
      const rot = a + (rng.next() - 0.5) * 1.6;
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(rot);
      const g = ctx.createLinearGradient(0, -s * 0.5, 0, s * 0.5);
      g.addColorStop(0, rgb(p[0] * k2 * 1.15, p[1] * k2 * 1.15, p[2] * k2 * 1.1));
      g.addColorStop(1, rgb(p[0] * k2 * 0.75, p[1] * k2 * 0.75, p[2] * k2 * 0.7));
      ctx.fillStyle = g;
      ctx.beginPath();
      if (vi === 0) { // heart-ish linden leaf
        ctx.moveTo(s, 0);
        ctx.bezierCurveTo(s * 0.4, -s * 0.75, -s * 0.6, -s * 0.7, -s * 0.4, 0);
        ctx.bezierCurveTo(-s * 0.6, s * 0.7, s * 0.4, s * 0.75, s, 0);
      } else {
        ctx.ellipse(0, 0, s, s * (vi === 3 ? 0.62 : 0.5), 0, 0, 6.28);
      }
      ctx.fill();
      ctx.strokeStyle = rgb(p[0] * 0.6, p[1] * 0.6, p[2] * 0.5, 0.6);
      ctx.lineWidth = 0.8;
      ctx.beginPath();
      ctx.moveTo(-s * 0.9, 0);
      ctx.lineTo(s * 0.9, 0);
      ctx.stroke();
      ctx.restore();
    }
    ctx.restore();
  });
  return dataTex(c);
}

// Opaque dense foliage for clipped hedges (512 px = 1.5 m).
function foliage() {
  const S = 512;
  const { c, ctx } = makeCanvas(S, S);
  const rng = new Rng(125);
  ctx.fillStyle = rgb(26, 40, 18);
  ctx.fillRect(0, 0, S, S);
  const cols = [[54, 84, 32], [70, 100, 40], [44, 70, 28], [86, 112, 46], [62, 92, 36]];
  for (let k = 0; k < 5200; k++) {
    const x = rng.next() * S, y = rng.next() * S, s = 5 + rng.next() * 7, a = rng.next() * 6.28;
    const p = rng.pick(cols), kk = 0.6 + (k / 5200) * 0.6;
    const draw = () => {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(a);
      ctx.fillStyle = rgb(p[0] * kk, p[1] * kk, p[2] * kk);
      ctx.beginPath();
      ctx.ellipse(0, 0, s, s * 0.55, 0, 0, 6.28);
      ctx.fill();
      ctx.restore();
    };
    if (x < 14 || y < 14 || x > S - 14 || y > S - 14) wrap9(ctx, S, S, draw); else draw();
  }
  const hf = lumaField(ctx, S, S);
  return { map: canvasTex(c), normalMap: normalTex(hf, S, S, 2.5) };
}

// Grass tufts and weeds for the alpha-tested ground clutter (2 variants side by side).
function tufts() {
  const W = 512, H = 256;
  const { c, ctx } = makeCanvas(W, H);
  const rng = new Rng(131);
  for (let v = 0; v < 2; v++) {
    const ox = v * 256;
    for (let k = 0; k < 46; k++) {
      const bx = ox + 128 + (rng.next() - 0.5) * 120;
      const h = 90 + rng.next() * 150;
      const lean = (rng.next() - 0.5) * 130;
      const w = 3 + rng.next() * 4;
      const dry = rng.chance(0.25);
      const k2 = 0.7 + rng.next() * 0.45;
      ctx.fillStyle = dry ? rgb(176 * k2, 162 * k2, 96 * k2) : rgb(98 * k2, 142 * k2, 56 * k2);
      ctx.beginPath();
      ctx.moveTo(bx - w, H);
      ctx.quadraticCurveTo(bx + lean * 0.3, H - h * 0.6, bx + lean, H - h);
      ctx.quadraticCurveTo(bx + lean * 0.3 + w * 0.4, H - h * 0.6, bx + w, H);
      ctx.fill();
    }
    if (v === 1) {
      for (let k = 0; k < 7; k++) {
        const x = ox + 40 + rng.next() * 176, y = 40 + rng.next() * 90;
        ctx.strokeStyle = rgb(80, 110, 50);
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x + (rng.next() - 0.5) * 20, H);
        ctx.stroke();
        const yellow = rng.chance(0.6);
        ctx.fillStyle = yellow ? rgb(236, 196, 40) : rgb(240, 238, 230);
        ctx.beginPath();
        ctx.arc(x, y, yellow ? 7 : 6, 0, 6.28);
        ctx.fill();
        if (!yellow) {
          ctx.fillStyle = rgb(230, 190, 50);
          ctx.beginPath();
          ctx.arc(x, y, 2.5, 0, 6.28);
          ctx.fill();
        }
      }
    }
  }
  return dataTex(c);
}

// Net curtain ("Gardine") lace: single channel density pattern, tileable (256 px = 32 cm).
// The tulle itself is too fine to resolve, so it is a flat mid value; motifs are soft.
function lace() {
  const S = 256;
  const { c, ctx } = makeCanvas(S, S);
  ctx.fillStyle = rgb(95, 95, 95);
  ctx.fillRect(0, 0, S, S);
  ctx.filter = 'blur(1.2px)';
  const motif = (x, y, r) => {
    ctx.fillStyle = rgb(215, 215, 215);
    for (let k = 0; k < 6; k++) {
      const a = (k / 6) * 6.28;
      ctx.beginPath();
      ctx.ellipse(x + Math.cos(a) * r * 0.55, y + Math.sin(a) * r * 0.55, r * 0.42, r * 0.24, a, 0, 6.28);
      ctx.fill();
    }
    ctx.fillStyle = rgb(150, 150, 150);
    ctx.beginPath();
    ctx.arc(x, y, r * 0.2, 0, 6.28);
    ctx.fill();
  };
  wrap9(ctx, S, S, () => {
    for (let j = 0; j < 2; j++) for (let i = 0; i < 2; i++) {
      const x = i * 128 + (j % 2 ? 64 : 0), y = j * 128;
      motif(x, y, 30);
      ctx.strokeStyle = rgb(175, 175, 175);
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(x + 28, y);
      ctx.bezierCurveTo(x + 50, y - 30, x + 78, y + 30, x + 100, y);
      ctx.moveTo(x, y + 28);
      ctx.bezierCurveTo(x - 26, y + 50, x + 26, y + 78, x, y + 100);
      ctx.stroke();
      ctx.fillStyle = rgb(190, 190, 190);
      ctx.beginPath();
      ctx.arc(x + 64, y + 64, 8, 0, 6.28);
      ctx.fill();
    }
  });
  ctx.filter = 'none';
  return canvasTex(c, { srgb: false });
}

// Pot plants on the inner window sill: 4 variants in a row.
function plants() {
  const W = 512, H = 128;
  const { c, ctx } = makeCanvas(W, H);
  const rng = new Rng(141);
  const pot = (x, w, h, col = [168, 84, 52]) => {
    ctx.fillStyle = rgb(...col);
    ctx.beginPath();
    ctx.moveTo(x - w / 2, H - h);
    ctx.lineTo(x + w / 2, H - h);
    ctx.lineTo(x + w * 0.38, H);
    ctx.lineTo(x - w * 0.38, H);
    ctx.fill();
    ctx.fillStyle = rgb(col[0] * 0.8, col[1] * 0.8, col[2] * 0.8);
    ctx.fillRect(x - w / 2 - 2, H - h - 4, w + 4, 6);
  };
  // 0 spider plant
  for (let k = 0; k < 26; k++) {
    const a = -Math.PI / 2 + (rng.next() - 0.5) * 2.6, l = 40 + rng.next() * 50;
    ctx.strokeStyle = rng.chance(0.5) ? rgb(120, 160, 70) : rgb(190, 210, 150);
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(64, 90);
    ctx.quadraticCurveTo(64 + Math.cos(a) * l * 0.6, 90 + Math.sin(a) * l * 0.9, 64 + Math.cos(a) * l, 90 + Math.sin(a) * l * 0.3 + 20);
    ctx.stroke();
  }
  pot(64, 40, 34);
  // 1 cactus
  ctx.fillStyle = rgb(70, 110, 60);
  ctx.beginPath();
  ctx.ellipse(192, 64, 16, 34, 0, 0, 6.28);
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse(170, 66, 7, 14, -0.5, 0, 6.28);
  ctx.fill();
  ctx.fillStyle = rgb(220, 80, 120);
  ctx.beginPath();
  ctx.arc(192, 30, 6, 0, 6.28);
  ctx.fill();
  pot(192, 44, 30, [190, 100, 60]);
  // 2 cyclamen
  for (let k = 0; k < 12; k++) {
    ctx.fillStyle = rgb(50 + rng.next() * 20, 90 + rng.next() * 20, 50);
    ctx.beginPath();
    ctx.ellipse(320 + (rng.next() - 0.5) * 50, 78 + rng.next() * 12, 12, 9, rng.next(), 0, 6.28);
    ctx.fill();
  }
  for (let k = 0; k < 7; k++) {
    const x = 300 + rng.next() * 40, y = 30 + rng.next() * 25;
    ctx.strokeStyle = rgb(120, 60, 70);
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(320, 90);
    ctx.stroke();
    ctx.fillStyle = rgb(230, 70, 140);
    ctx.beginPath();
    ctx.ellipse(x, y, 5, 10, 0.3, 0, 6.28);
    ctx.fill();
  }
  pot(320, 40, 30, [230, 230, 222]);
  // 3 geranium
  for (let k = 0; k < 14; k++) {
    ctx.fillStyle = rgb(60 + rng.next() * 25, 100 + rng.next() * 20, 50);
    ctx.beginPath();
    ctx.arc(448 + (rng.next() - 0.5) * 56, 66 + rng.next() * 26, 10, 0, 6.28);
    ctx.fill();
  }
  for (let k = 0; k < 4; k++) {
    const x = 425 + rng.next() * 46, y = 28 + rng.next() * 28;
    for (let j = 0; j < 9; j++) {
      ctx.fillStyle = rgb(210 + rng.next() * 40, 30, 40);
      ctx.beginPath();
      ctx.arc(x + (rng.next() - 0.5) * 16, y + (rng.next() - 0.5) * 14, 4, 0, 6.28);
      ctx.fill();
    }
  }
  pot(448, 46, 32);
  return dataTex(c);
}

// --------------------------------------------------------------------------------- interiors
// Back walls of the rooms behind the windows (2 cols x 4 rows, 512x384 each = 3.6 x 2.7 m).
// Transparent where the wallpaper shows through.

function rooms() {
  const W = 1024, H = 1536, TW = 512, TH = 384;
  const { c, ctx } = makeCanvas(W, H);
  const rng = new Rng(151);
  const PX = TW / 3.6; // px per metre
  const tile = (i, fn) => {
    const ox = (i % 2) * TW, oy = ((i / 2) | 0) * TH;
    ctx.save();
    ctx.beginPath();
    ctx.rect(ox, oy, TW, TH);
    ctx.clip();
    ctx.translate(ox, oy + TH);
    ctx.scale(PX, -PX); // metres, y up from the floor
    fn();
    ctx.restore();
  };
  const box = (x, y, w, h, col) => { ctx.fillStyle = col; ctx.fillRect(x, y, w, h); };
  const veneer = (x, y, w, h, base) => {
    box(x, y, w, h, rgb(...base));
    ctx.strokeStyle = rgb(base[0] * 0.8, base[1] * 0.8, base[2] * 0.8, 0.5);
    ctx.lineWidth = 0.008;
    for (let k = 0; k < w * 30; k++) {
      const xx = x + rng.next() * w;
      ctx.beginPath();
      ctx.moveTo(xx, y);
      ctx.bezierCurveTo(xx + 0.02, y + h * 0.3, xx - 0.02, y + h * 0.6, xx + 0.01, y + h);
      ctx.stroke();
    }
  };
  const books = (x, y, w, h) => {
    let xx = x;
    while (xx < x + w - 0.03) {
      const bw = 0.025 + rng.next() * 0.04, bh = h * (0.7 + rng.next() * 0.28);
      box(xx, y, bw, bh, rgb(...rng.pick([[150, 40, 30], [40, 60, 110], [200, 180, 120], [60, 90, 50], [120, 80, 50], [220, 210, 190], [90, 30, 60]])));
      xx += bw + 0.004;
    }
  };
  const tv = (x, y, w, h) => {
    veneer(x - 0.04, y - 0.03, w + 0.08, h + 0.06, [110, 76, 46]);
    box(x, y, w * 0.78, h, rgb(36, 38, 40));
    box(x + 0.04, y + 0.04, w * 0.78 - 0.08, h - 0.08, rgb(70, 82, 86));
    box(x + w * 0.82, y + 0.05, w * 0.14, h - 0.1, rgb(160, 150, 130));
  };
  const schrankwand = (dark) => {
    const base = dark ? [84, 56, 36] : [128, 88, 54];
    veneer(0.05, 0, 3.5, 0.75, base);
    for (let k = 0; k < 5; k++) box(0.05 + k * 0.7, 0.05, 0.01, 0.65, rgb(40, 28, 20));
    veneer(0.05, 0.75, 3.5, 1.5, base);
    // open shelves and glass vitrines
    box(0.12, 0.85, 0.8, 1.3, rgb(base[0] * 0.55, base[1] * 0.55, base[2] * 0.55));
    books(0.14, 0.86, 0.76, 0.32);
    books(0.14, 1.26, 0.76, 0.3);
    box(0.12, 1.62, 0.8, 0.02, rgb(60, 40, 26));
    box(2.55, 0.85, 0.9, 1.3, rgb(140, 150, 150));
    for (let k = 0; k < 9; k++) box(2.62 + k * 0.09, 1.3 + (k % 3) * 0.3, 0.05, 0.14, rgb(230, 230, 236));
    tv(1.25, 0.95, 0.9, 0.62);
    veneer(1.05, 1.75, 1.3, 0.45, base);
    veneer(0.05, 2.25, 3.5, 0.2, base);
    box(1.6, 2.45, 0.12, 0.2, rgb(180, 60, 40));
  };
  // 0 living room with wall unit and TV
  tile(0, () => schrankwand(false));
  // 1 couch, picture, floor lamp
  tile(1, () => {
    box(0.3, 0.05, 2.4, 0.42, rgb(150, 92, 46));
    box(0.3, 0.4, 2.4, 0.42, rgb(170, 106, 54));
    for (let k = 0; k < 3; k++) box(0.42 + k * 0.76, 0.45, 0.66, 0.36, rgb(186, 118, 60));
    box(0.2, 0.05, 0.16, 0.65, rgb(130, 80, 40));
    box(2.64, 0.05, 0.16, 0.65, rgb(130, 80, 40));
    veneer(0.95, 1.25, 1.1, 0.75, [150, 110, 60]);
    box(1.0, 1.3, 1.0, 0.65, rgb(110, 140, 160));
    box(1.0, 1.3, 1.0, 0.28, rgb(80, 110, 60));
    box(3.05, 0, 0.04, 1.6, rgb(50, 50, 50));
    ctx.fillStyle = rgb(230, 200, 140);
    ctx.beginPath();
    ctx.moveTo(2.85, 1.55); ctx.lineTo(3.25, 1.55); ctx.lineTo(3.17, 1.85); ctx.lineTo(2.93, 1.85);
    ctx.fill();
  });
  // 2 bedroom with wardrobe and bed
  tile(2, () => {
    veneer(0.05, 0, 1.6, 2.2, [196, 160, 112]);
    box(0.84, 0.05, 0.015, 2.1, rgb(120, 90, 60));
    box(0.7, 1.0, 0.03, 0.15, rgb(200, 200, 190));
    box(0.95, 1.0, 0.03, 0.15, rgb(200, 200, 190));
    veneer(1.9, 0, 1.6, 0.9, [170, 130, 90]);
    box(1.95, 0.35, 1.5, 0.3, rgb(210, 190, 200));
    for (let k = 0; k < 6; k++) box(2.0 + k * 0.25, 0.4, 0.12, 0.2, rgb(170, 110, 150));
    veneer(2.4, 1.4, 0.6, 0.45, [150, 110, 60]);
    box(2.45, 1.45, 0.5, 0.35, rgb(210, 200, 170));
  });
  // 3 kitchen: tiles, cabinets, fridge
  tile(3, () => {
    for (let y = 0.85; y < 1.5; y += 0.15) for (let x = 0; x < 3.6; x += 0.15) {
      box(x + 0.004, y + 0.004, 0.142, 0.142, Math.abs(y - 1.3) < 0.07 ? rgb(70, 110, 150) : rgb(232, 232, 226));
    }
    box(0.9, 0, 2.6, 0.85, rgb(236, 232, 222));
    for (let k = 0; k < 4; k++) {
      box(0.95 + k * 0.64, 0.08, 0.6, 0.7, rgb(228, 120, 50));
      box(1.45 + k * 0.64, 0.6, 0.05, 0.02, rgb(200, 200, 200));
    }
    box(0.88, 0.85, 2.64, 0.04, rgb(160, 150, 140));
    for (let k = 0; k < 4; k++) box(0.95 + k * 0.64, 1.55, 0.6, 0.6, rgb(232, 120, 50));
    box(0.05, 0, 0.62, 1.35, rgb(236, 236, 232));
    box(0.08, 1.05, 0.56, 0.01, rgb(160, 160, 160));
    box(0.55, 1.1, 0.04, 0.15, rgb(160, 160, 160));
    box(1.9, 0.9, 0.4, 0.25, rgb(200, 200, 205));
  });
  // 4 children's room
  tile(4, () => {
    veneer(0.1, 0, 2.0, 0.6, [210, 180, 130]);
    box(0.15, 0.3, 1.9, 0.25, rgb(80, 130, 200));
    box(0.3, 1.3, 0.5, 0.7, rgb(230, 80, 60));
    box(0.9, 1.4, 0.6, 0.45, rgb(250, 210, 60));
    box(2.4, 0, 1.0, 0.75, rgb(240, 230, 210));
    veneer(2.4, 1.2, 1.0, 0.04, [180, 140, 90]);
    for (let k = 0; k < 6; k++) box(2.45 + k * 0.15, 1.24, 0.11, 0.12 + rng.next() * 0.1, rgb(...rng.pick([[220, 60, 50], [60, 140, 220], [250, 200, 40], [80, 180, 80]])));
  });
  // 5 darker wall unit, armchair and a rubber plant
  tile(5, () => {
    schrankwand(true);
    box(0, 0, 0.9, 0.5, rgb(90, 110, 60));
    box(0.05, 0.45, 0.8, 0.45, rgb(100, 124, 66));
    ctx.fillStyle = rgb(50, 90, 50);
    for (let k = 0; k < 10; k++) {
      ctx.beginPath();
      ctx.ellipse(3.3 + (rng.next() - 0.5) * 0.3, 0.6 + k * 0.12, 0.12, 0.06, rng.next(), 0, 6.28);
      ctx.fill();
    }
  });
  // 6 stairwell entrance hall: oil-painted dado, mailboxes
  tile(6, () => {
    box(0, 0, 3.6, 2.7, rgb(214, 210, 196));
    box(0, 0, 3.6, 1.5, rgb(86, 120, 100));
    box(0, 1.5, 3.6, 0.03, rgb(60, 70, 60));
    for (let j = 0; j < 4; j++) for (let i = 0; i < 6; i++) {
      box(0.3 + i * 0.3, 0.95 + j * 0.22, 0.27, 0.19, rgb(150, 160, 170));
      box(0.34 + i * 0.3, 1.08 + j * 0.22, 0.18, 0.02, rgb(40, 40, 40));
    }
    box(2.4, 0, 0.9, 2.1, rgb(130, 90, 60));
    box(2.47, 0.07, 0.76, 1.96, rgb(150, 104, 70));
    box(2.6, 0.4, 0.5, 0.04, rgb(60, 60, 60));
    for (let k = 0; k < 7; k++) box(1.0 + k * 0.18, 0, 0.18, 0.17 * (k + 1), rgb(120, 116, 108));
  });
  // 7 Kaufhalle shelves
  tile(7, () => {
    box(0, 0, 3.6, 2.7, rgb(220, 222, 214));
    for (let s = 0; s < 4; s++) {
      const y = 0.1 + s * 0.45;
      box(0, y, 3.6, 0.03, rgb(140, 140, 140));
      let x = 0.05;
      while (x < 3.5) {
        const w = 0.08 + rng.next() * 0.1, h = 0.15 + rng.next() * 0.22;
        box(x, y + 0.03, w, h, rgb(...rng.pick([[200, 60, 40], [230, 200, 60], [60, 120, 180], [240, 240, 230], [120, 160, 60], [180, 120, 60], [210, 150, 40]])));
        x += w + 0.01;
      }
    }
    box(0.5, 2.1, 2.6, 0.35, rgb(200, 50, 40));
    ctx.save();
    ctx.scale(1, -1);
    ctx.fillStyle = '#fff';
    ctx.font = 'bold 0.22px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('Obst · Gemüse', 1.8, -2.2);
    ctx.restore();
  });
  return dataTex(c);
}

// Wallpapers (2x2, each tile = 0.6 m of wall), light so the shader can tint them.
function wallpapers() {
  const S = 512, T = 256;
  const { c, ctx } = makeCanvas(S, S);
  const rng = new Rng(161);
  const img = ctx.createImageData(S, S);
  const n = fbmField(S, S, 64, 64, 2, 161);
  for (let i = 0; i < S * S; i++) {
    const k = 230 + (n[i] - 0.5) * 40 + (rng.next() - 0.5) * 10;
    img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = k;
    img.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  // 1: stripes
  for (let x = 0; x < T; x += 64) {
    ctx.fillStyle = rgb(205, 205, 205); ctx.fillRect(T + x + 6, 0, 20, T);
    ctx.fillStyle = rgb(170, 170, 170); ctx.fillRect(T + x + 34, 0, 3, T);
    ctx.fillRect(T + x + 42, 0, 3, T);
  }
  // 2: small flowers
  for (let j = 0; j < 6; j++) for (let i = 0; i < 6; i++) {
    const x = i * 43 + (j % 2 ? 21 : 0) + 10, y = T + j * 43 + 20;
    ctx.fillStyle = rgb(176, 176, 176);
    for (let k = 0; k < 5; k++) {
      const a = (k / 5) * 6.28;
      ctx.beginPath();
      ctx.arc(x + Math.cos(a) * 6, y + Math.sin(a) * 6, 4, 0, 6.28);
      ctx.fill();
    }
    ctx.fillStyle = rgb(200, 200, 200);
    ctx.beginPath();
    ctx.ellipse(x + 12, y + 10, 6, 3, 0.7, 0, 6.28);
    ctx.fill();
  }
  // 3: seventies circles
  ctx.save();
  ctx.beginPath();
  ctx.rect(T, T, T, T);
  ctx.clip();
  for (let j = 0; j < 3; j++) for (let i = 0; i < 3; i++) {
    const x = T + i * 128, y = T + j * 128;
    for (const [r, g] of [[56, 150], [42, 205], [28, 160], [14, 215]]) {
      ctx.fillStyle = rgb(g, g, g);
      ctx.beginPath();
      ctx.arc(x, y, r, 0, 6.28);
      ctx.fill();
    }
  }
  ctx.restore();
  return canvasTex(c, { repeat: false });
}

// Far-away blocks: a tiling facade with a matching emissive map for lit windows at night.
function farFacade() {
  const S = 512, BX = 6, FY = 8, CW = S / BX, CH = S / FY;
  const { c, ctx } = makeCanvas(S, S);
  const e = makeCanvas(S, S);
  const rng = new Rng(171);
  e.ctx.fillStyle = '#000';
  e.ctx.fillRect(0, 0, S, S);
  for (let j = 0; j < FY; j++) for (let i = 0; i < BX; i++) {
    const x = i * CW, y = j * CH;
    const k = 0.92 + rng.next() * 0.1;
    ctx.fillStyle = rgb(186 * k, 180 * k, 168 * k);
    ctx.fillRect(x, y, CW, CH);
    const loggia = i % 3 === 0;
    if (loggia) {
      ctx.fillStyle = rgb(92, 88, 82);
      ctx.fillRect(x + 4, y + 4, CW - 8, CH * 0.6);
      ctx.fillStyle = rgb(170 * k, 120 * k, 90 * k);
      ctx.fillRect(x + 4, y + CH * 0.6, CW - 8, CH * 0.35);
    } else {
      const ww = CW * 0.55, wh = CH * 0.48;
      const r = rng.chance(0.25) ? 120 : 52;
      ctx.fillStyle = rgb(r * 0.9, r, r * 1.08);
      ctx.fillRect(x + (CW - ww) / 2, y + CH * 0.22, ww, wh);
      ctx.fillStyle = rgb(200, 200, 196);
      ctx.fillRect(x + CW / 2 - 1, y + CH * 0.22, 2, wh);
      if (rng.chance(0.32)) {
        const b = 0.45 + rng.next() * 0.55;
        e.ctx.fillStyle = rng.chance(0.15) ? rgb(150 * b, 180 * b, 255 * b) : rgb(255 * b, 190 * b, 110 * b);
        e.ctx.fillRect(x + (CW - ww) / 2, y + CH * 0.22, ww, wh);
      }
    }
    ctx.fillStyle = rgb(90, 88, 84);
    ctx.fillRect(x, y, CW, 2);
    ctx.fillRect(x, y, 2, CH);
  }
  return { map: canvasTex(c), emissiveMap: canvasTex(e.c) };
}

function radial(size, stops) {
  const { c, ctx } = makeCanvas(size, size);
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  for (const [o, col] of stops) g.addColorStop(o, col);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  return canvasTex(c, { repeat: false });
}

function smoke() {
  const S = 128;
  const { c, ctx } = makeCanvas(S, S);
  const n = fbmField(S, S, 4, 4, 4, 181);
  const img = ctx.createImageData(S, S);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const i = y * S + x;
    const d = Math.hypot(x - S / 2, y - S / 2) / (S / 2);
    const a = clamp(1 - d, 0, 1) ** 1.5 * (0.4 + n[i] * 0.9);
    img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = 255;
    img.data[i * 4 + 3] = clamp(a, 0, 1) * 255;
  }
  ctx.putImageData(img, 0, 0);
  return dataTex(c);
}

// Dirt streaks below window sills: black with alpha, fading downwards.
function streak() {
  const W = 128, H = 256;
  const { c, ctx } = makeCanvas(W, H);
  const rng = new Rng(191);
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, 'rgba(0,0,0,0.5)');
  g.addColorStop(0.15, 'rgba(0,0,0,0.25)');
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(8, 0, W - 16, H * 0.5);
  for (let k = 0; k < 14; k++) {
    const x = 6 + rng.next() * (W - 12), w = 2 + rng.next() * 8, l = H * (0.3 + rng.next() * 0.7);
    const gg = ctx.createLinearGradient(0, 0, 0, l);
    const a = 0.2 + rng.next() * 0.35;
    gg.addColorStop(0, `rgba(0,0,0,${a})`);
    gg.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = gg;
    ctx.fillRect(x, 0, w, l);
  }
  const t = canvasTex(c, { repeat: false });
  return t;
}

// Scratched render ("Kratzputz") for the old houses (512 px = 1.5 m), light so it can be tinted.
function plaster() {
  const S = 512;
  const { c, ctx } = makeCanvas(S, S);
  const rng = new Rng(221);
  const m = fbmField(S, S, 5, 5, 4, 221);
  const g = fbmField(S, S, 96, 96, 2, 222);
  const st = fbmField(S, S, 6, 2, 3, 223);
  const img = ctx.createImageData(S, S);
  const hf = new Float32Array(S * S);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const i = y * S + x;
    const grain = g[i] + (rng.next() - 0.5) * 0.35;
    let k = (0.86 + 0.14 * m[i]) * (0.92 + 0.12 * grain);
    k *= 1 - Math.max(0, st[i] - 0.55) * 0.5 * (y / S);
    img.data[i * 4] = 236 * k; img.data[i * 4 + 1] = 232 * k; img.data[i * 4 + 2] = 224 * k; img.data[i * 4 + 3] = 255;
    hf[i] = grain;
  }
  ctx.putImageData(img, 0, 0);
  return { map: canvasTex(c), normalMap: normalTex(hf, S, S, 2.2) };
}

// Plain clay tiles ("Biberschwanz"), rows of rounded tiles; u along the eaves, v up the slope (512 px = 1.2 m).
function roofTiles() {
  const S = 512, ROWS = 8, COLS = 7;
  const { c, ctx } = makeCanvas(S, S);
  const hc = makeCanvas(S, S);
  const rng = new Rng(231);
  ctx.fillStyle = rgb(120, 116, 110);
  ctx.fillRect(0, 0, S, S);
  hc.ctx.fillStyle = '#000';
  hc.ctx.fillRect(0, 0, S, S);
  const rh = S / ROWS, cw = S / COLS;
  for (let r = ROWS; r >= -1; r--) {
    const off = r % 2 ? cw / 2 : 0;
    for (let k = -1; k <= COLS; k++) {
      const x = k * cw + off, y = r * rh;
      const t = 0.8 + rng.next() * 0.3;
      const draw = (g, fill) => {
        g.fillStyle = fill;
        g.beginPath();
        g.moveTo(x + 2, y - rh * 0.6);
        g.lineTo(x + cw - 2, y - rh * 0.6);
        g.lineTo(x + cw - 2, y + rh * 0.55);
        g.quadraticCurveTo(x + cw / 2, y + rh * 1.05, x + 2, y + rh * 0.55);
        g.closePath();
        g.fill();
      };
      const grd = ctx.createLinearGradient(0, y - rh * 0.6, 0, y + rh);
      grd.addColorStop(0, rgb(170 * t, 166 * t, 160 * t));
      grd.addColorStop(1, rgb(235 * t, 230 * t, 222 * t));
      draw(ctx, grd);
      const hg = hc.ctx.createLinearGradient(0, y - rh * 0.6, 0, y + rh);
      hg.addColorStop(0, rgb(60, 60, 60));
      hg.addColorStop(1, rgb(230, 230, 230));
      draw(hc.ctx, hg);
      if (rng.chance(0.08)) {
        ctx.fillStyle = rgb(90, 110, 60, 0.5);
        ctx.beginPath();
        ctx.arc(x + cw / 2, y + rh * 0.4, 6 + rng.next() * 8, 0, 6.28);
        ctx.fill();
      }
    }
  }
  const hf = heightFromCanvas(hc.ctx, S, S);
  // flip v so the rounded tile ends point down the slope (uv v grows up the roof)
  return { map: canvasTex(c), normalMap: normalTex(hf, S, S, 3) };
}

// Fence infills with alpha: wooden pickets and chain-link mesh (one tile = 2 m wide).
function fences() {
  const pick = makeCanvas(256, 256);
  let g = pick.ctx;
  const rng = new Rng(241);
  for (let k = 0; k < 14; k++) {
    const x = k * (256 / 14) + 2, w = 256 / 14 - 7;
    const t = 0.75 + rng.next() * 0.25;
    g.fillStyle = rgb(150 * t, 128 * t, 100 * t);
    g.beginPath();
    g.moveTo(x, 256); g.lineTo(x, 30); g.lineTo(x + w / 2, 18); g.lineTo(x + w, 30); g.lineTo(x + w, 256);
    g.fill();
  }
  g.fillStyle = rgb(118, 100, 80);
  g.fillRect(0, 70, 256, 14);
  g.fillRect(0, 200, 256, 14);
  const mesh = makeCanvas(256, 256);
  g = mesh.ctx;
  g.strokeStyle = rgb(150, 152, 150);
  g.lineWidth = 2.2;
  for (let k = -16; k < 32; k++) {
    g.beginPath(); g.moveTo(k * 16, 256); g.lineTo(k * 16 + 256, 0); g.stroke();
    g.beginPath(); g.moveTo(k * 16, 0); g.lineTo(k * 16 + 256, 256); g.stroke();
  }
  g.fillStyle = rgb(140, 142, 140);
  g.fillRect(0, 8, 256, 6);
  return { picket: dataTex(pick.c, { repeat: true }), mesh: dataTex(mesh.c, { repeat: true }) };
}

// Weathered vertical boards (256 px = 1 m, 8 boards), grain along v.
function wood() {
  const W = 256, H = 256, N = 8, P = W / N;
  const { c, ctx } = makeCanvas(W, H);
  const f = fbmField(W, H, 24, 3, 4, 201);
  const rng = new Rng(202);
  const tone = Array.from({ length: N }, () => 0.82 + rng.next() * 0.22);
  const img = ctx.createImageData(W, H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x, b = (x / P) | 0, lx = x % P;
    let v = tone[b] * (0.84 + 0.22 * Math.sin(f[i] * 30 + b * 2.1) * 0.5 + 0.1 * f[i]);
    if (lx < 1.5 || lx > P - 1.5) v *= 0.45;
    img.data[i * 4] = 196 * v; img.data[i * 4 + 1] = 184 * v; img.data[i * 4 + 2] = 166 * v; img.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  for (let b = 0; b < N; b++) {
    for (let k = 0; k < 2; k++) {
      ctx.fillStyle = rgb(70, 60, 50, 0.7);
      ctx.beginPath();
      ctx.arc(b * P + P / 2, 30 + k * 150 + rng.next() * 40, 1.6, 0, 6.28);
      ctx.fill();
    }
  }
  return canvasTex(c);
}

// ------------------------------------------------------------------------------ gable murals
// The abstract paintings on the west gables of two of the three identical 11-storey slabs at
// Oppermannstraße, traced from aerial views: bars of turquoise or light blue and aubergine,
// thin black double lines and grey dashes, on the middle slab also mauve blocks and two
// bird-like marks, all on a pale gable. The shapes are in pixels of the traced views. Each
// design puts an anchor pixel at a point on the wall (metres from the bottom left of the
// painted area, above the plinth). The views look down at the gables, so a traced pixel is
// taller on the wall than it is wide.

const MURAL = { bays: 4, floors: 11, w: 11.4, h: 30.8 };
const TRACE = [0.028, 0.035]; // metres per traced pixel, across and up
const INK = [26, 24, 32], DASH = [112, 112, 118];

/** Mirror [colour, x0, x1, y0, y1] rectangles about the vertical line x = cx. */
const mirrorX = (cx, rects) => rects.map(([k, x0, x1, y0, y1]) => [k, 2 * cx - x1, 2 * cx - x0, y0, y1]);

// right half of the north emblem; the left half is its mirror image
const EMBLEM_HALF = [
  ['blue', 216, 259, 99, 218], ['blue', 216, 259, 259, 373],
  ['dark', 253, 291, 131, 185], ['dark', 253, 291, 292, 344],
  ['dark', 301, 335, 160, 184], ['dark', 301, 335, 292, 316],
  ['blue', 297, 327, 194, 283],
  ['ink', 335, 341, 197, 281], ['ink', 349, 359, 197, 281],
];

const MURAL_DESIGNS = {
  // north slab: one emblem, symmetric both ways, a little above the middle of the gable
  emblem: {
    colours: { bg: [212, 208, 200], blue: [74, 146, 168], dark: [64, 32, 52], ink: INK, dash: DASH },
    anchor: [190, 238], at: [5.7, 19.9],
    rects: [
      ...EMBLEM_HALF, ...mirrorX(190, EMBLEM_HALF),
      // broken double lines above and below, dashes across the middle
      ['ink', 181, 187, 30, 88], ['ink', 193, 199, 30, 88], ['ink', 181, 187, 101, 117], ['ink', 193, 199, 101, 117],
      ['ink', 181, 187, 355, 369], ['ink', 193, 199, 355, 369], ['ink', 181, 187, 383, 434], ['ink', 193, 199, 383, 434],
      ['dash', 113, 182, 236, 241], ['dash', 198, 267, 236, 241],
    ],
  },
  // middle slab: a ring of bars between the ends of two more, a bird-like mark at each end
  chain: {
    colours: { bg: [214, 208, 196], blue: [86, 164, 206], dark: [66, 36, 64], ink: INK, dash: DASH, mauve: [160, 136, 138] },
    anchor: [207, 370], at: [5.63, 16.1],
    rects: [
      // top: the upper right quarter of a ring
      ['blue', 235, 272, 25, 141], ['dark', 275, 316, 48, 109], ['dark', 329, 362, 84, 113],
      ['blue', 324, 350, 123, 214], ['ink', 367, 373, 129, 215], ['ink', 382, 393, 129, 215],
      // middle ring, left half
      ['blue', 140, 177, 230, 347], ['dark', 99, 138, 260, 311], ['dark', 51, 86, 289, 313],
      ['blue', 67, 93, 327, 408], ['ink', 28, 36, 329, 412], ['ink', 44, 50, 329, 412],
      ['blue', 144, 182, 401, 506], ['dark', 106, 144, 425, 477], ['dark', 60, 93, 424, 449],
      // middle ring, right half, with mauve where the left has blue
      ['mauve', 271, 324, 249, 321], ['dark', 301, 313, 254, 273], ['dark', 327, 344, 251, 314],
      ['blue', 325, 352, 326, 412], ['ink', 363, 369, 328, 414], ['ink', 377, 384, 328, 414],
      ['mauve', 271, 323, 427, 467], ['dark', 302, 316, 465, 483], ['dark', 325, 343, 424, 481],
      ['dash', 128, 200, 367, 373], ['dash', 215, 292, 367, 373],
      ['ink', 196, 203, 231, 248], ['ink', 201, 208, 487, 501],
      // bottom: the lower right quarter of a ring
      ['ink', 363, 367, 515, 579], ['ink', 376, 386, 516, 592], ['blue', 324, 350, 520, 598],
      ['blue', 243, 276, 577, 680], ['dark', 324, 358, 604, 626], ['dark', 277, 315, 605, 652],
      // the bird-like marks: a block, a head, a tick and a dot (their wings are polygons)
      ['mauve', 128, 198, 43, 72], ['ink', 157, 172, 23, 42], ['ink', 162, 169, 77, 106], ['ink', 203, 216, 17, 38],
      ['mauve', 150, 210, 630, 648], ['ink', 173, 185, 608, 627], ['ink', 177, 190, 660, 673], ['ink', 217, 228, 658, 678],
    ],
    polys: [
      ['ink', [[86, 51], [160, 36], [163, 45], [88, 56]]],
      ['ink', [[112, 655], [188, 656], [189, 665], [113, 660]]],
    ],
  },
};

let muralGrain = null;
function gableMural(design, seed) {
  const W = 512, H = 1392;
  const { w: MW, h: MH, bays, floors } = MURAL;
  const bw = MW / bays, fh = MH / floors;
  const D = MURAL_DESIGNS[design];
  const { c, ctx } = makeCanvas(W, H);
  // the design first, drawn by the canvas so its edges are antialiased
  const X = (x) => ((D.at[0] + (x - D.anchor[0]) * TRACE[0]) / MW) * W;
  const Y = (y) => (1 - (D.at[1] - (y - D.anchor[1]) * TRACE[1]) / MH) * H;
  const paint = (k) => rgb(...D.colours[k]);
  ctx.fillStyle = paint('bg');
  ctx.fillRect(0, 0, W, H);
  for (const [k, x0, x1, y0, y1] of D.rects) {
    ctx.fillStyle = paint(k);
    ctx.fillRect(X(x0), Y(y0), X(x1 + 1) - X(x0), Y(y1 + 1) - Y(y0));
  }
  for (const [k, pts] of D.polys ?? []) {
    ctx.fillStyle = paint(k);
    ctx.beginPath();
    pts.forEach(([x, y], i) => (i ? ctx.lineTo(X(x), Y(y)) : ctx.moveTo(X(x), Y(y))));
    ctx.fill();
  }
  const img = ctx.getImageData(0, 0, W, H);
  const d = img.data;
  const hf = new Float32Array(W * H);
  // mottling at half and fading at an eighth of the resolution: both are smooth
  muralGrain ??= { fine: fbmField(W / 2, H / 2, 48, 130, 2, 71), broad: fbmField(W / 8, H / 8, 3, 8, 2, 72) };
  const { fine, broad } = muralGrain;
  const rng = new Rng(seed);
  const jw = 0.03; // sealed joint between panels, metres
  for (let y = 0; y < H; y++) {
    const my = (1 - (y + 0.5) / H) * MH;
    const jy = Math.abs(my - Math.round(my / fh) * fh);
    for (let x = 0; x < W; x++) {
      const i = y * W + x, o = i * 4;
      const mx = ((x + 0.5) / W) * MW;
      // paint over aggregate: pebbles show through as specks, the paint has faded unevenly
      let m = 0.92 + 0.12 * fine[(y >> 1) * (W >> 1) + (x >> 1)];
      let hv = 0.5;
      if (rng.next() < 0.05) { m *= 0.86 + rng.next() * 0.22; hv += 0.25; }
      const fade = 0.1 + 0.16 * broad[(y >> 3) * (W >> 3) + (x >> 3)];
      let r = lerp(d[o], 196, fade) * m, g = lerp(d[o + 1], 192, fade) * m, b = lerp(d[o + 2], 184, fade) * m;
      const jx = Math.abs(mx - Math.round(mx / bw) * bw);
      if (Math.min(jx, jy) < jw) { r *= 0.5; g *= 0.5; b *= 0.5; hv = 0.05; }
      d[o] = r; d[o + 1] = g; d[o + 2] = b;
      hf[i] = hv;
    }
  }
  ctx.putImageData(img, 0, 0);
  // grime run off the roof edge and the joints
  for (let k = 0; k < 46; k++) {
    const x = rng.next() * W, y0 = k < 18 ? 0 : Math.round(rng.next() * floors) * (H / floors);
    const len = (k < 18 ? 3 + rng.next() * 9 : 0.6 + rng.next() * 2) * (H / MH);
    const g = ctx.createLinearGradient(0, y0, 0, y0 + len);
    g.addColorStop(0, rgb(70, 64, 58, 0.08 + rng.next() * 0.1));
    g.addColorStop(1, rgb(70, 64, 58, 0));
    ctx.fillStyle = g;
    ctx.fillRect(x, y0, 2 + rng.next() * 6, len);
  }
  return { map: canvasTex(c, { repeat: false }), normalMap: normalTex(hf, W, H, 1.2, false) };
}

// ------------------------------------------------------------------------------------ signs

class SignAtlas {
  constructor(w = 2048, h = 2048) {
    const { c, ctx } = makeCanvas(w, h);
    this.c = c; this.ctx = ctx; this.w = w; this.h = h;
    this.freeRects = [{ x: 0, y: 0, w, h }]; // guillotine packing: cells go into the best-fitting free rectangle
    this.items = new Map();
    ctx.clearRect(0, 0, w, h);
    this.texture = canvasTex(c, { repeat: false });
  }
  /** The free rectangle that fits a w × h cell (plus a 4 px gap) most snugly. */
  fit(w, h) {
    let best = null;
    for (const r of this.freeRects) if (r.w >= w + 4 && r.h >= h + 4 && (!best || r.w * r.h < best.w * best.h)) best = r;
    return best;
  }
  /** Is there room for a new w × h cell? */
  hasRoom(w, h) { return !!this.fit(w, h); }
  /** Give a cell's space back (its sign is no longer needed). */
  free(name) {
    const r = this.items.get(name);
    if (!r) return;
    this.items.delete(name);
    this.freeRects.push({ x: r.px.x, y: r.px.y, w: r.px.w + 4, h: r.px.h + 4 });
  }
  /**
   * After this, a cell painted later goes to the GPU on its own (copyTextureToTexture) instead
   * of the whole atlas being uploaded again.
   */
  live(renderer) { this.renderer = renderer; }
  /** Copy one cell of the canvas into the texture on the GPU. */
  upload(px) {
    if (!this.renderer) { this.texture.needsUpdate = true; return; }
    const { x, y, w, h } = px;
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    c.getContext('2d').drawImage(this.c, x, y, w, h, 0, 0, w, h);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = this.texture.colorSpace;
    this.renderer.copyTextureToTexture(t, this.texture, null, new THREE.Vector2(x, this.h - y - h));
    t.dispose();
  }
  /** Reserve a cell and paint it. Returns {u0, v0, u1, v1} with v up. */
  add(name, w, h, draw) {
    if (this.items.has(name)) return this.items.get(name);
    const f = this.fit(w, h);
    if (!f) {
      console.warn('sign atlas full, reusing a cell for', name);
      return this.items.values().next().value;
    }
    const x = f.x, y = f.y, W = w + 4, H = h + 4;
    // split what is left of the rectangle along its shorter side
    this.freeRects.splice(this.freeRects.indexOf(f), 1);
    if (f.w - W > f.h - H) {
      if (f.w > W) this.freeRects.push({ x: f.x + W, y: f.y, w: f.w - W, h: f.h });
      if (f.h > H) this.freeRects.push({ x: f.x, y: f.y + H, w: W, h: f.h - H });
    } else {
      if (f.w > W) this.freeRects.push({ x: f.x + W, y: f.y, w: f.w - W, h: H });
      if (f.h > H) this.freeRects.push({ x: f.x, y: f.y + H, w: f.w, h: f.h - H });
    }
    const ctx = this.ctx;
    ctx.save();
    ctx.translate(x, y);
    ctx.beginPath();
    ctx.rect(0, 0, w, h);
    ctx.clip();
    draw(ctx, w, h);
    ctx.restore();
    const r = { u0: x / this.w, u1: (x + w) / this.w, v0: 1 - (y + h) / this.h, v1: 1 - y / this.h, px: { x, y, w, h } };
    this.items.set(name, r);
    this.upload(r.px);
    return r;
  }
  /** Paint a cell again (same place, same size), e.g. when what a sign says changes. */
  repaint(name, draw) {
    const r = this.items.get(name);
    if (!r) return;
    const { x, y, w, h } = r.px, ctx = this.ctx;
    ctx.save();
    ctx.translate(x, y);
    ctx.beginPath();
    ctx.rect(0, 0, w, h);
    ctx.clip();
    ctx.clearRect(0, 0, w, h);
    draw(ctx, w, h);
    ctx.restore();
    this.upload(r.px);
  }
}

export const font = (px, weight = 'bold', family = '"DejaVu Sans Condensed", "Arial Narrow", Arial, sans-serif') => `${weight} ${px}px ${family}`;

/** Number plates: Berlin's of the GDR (I and one more letter), or today's with the blue euro strip. */
function plates(era) {
  const W = 512, H = 512, CW = 128, CH = 32;
  const { c, ctx } = makeCanvas(W, H);
  const rng = new Rng(211);
  const letters = 'ABCEHIKLMNOPRTUVZ';
  for (let j = 0; j < 16; j++) for (let i = 0; i < 4; i++) {
    const x = i * CW, y = j * CH;
    ctx.fillStyle = rgb(236, 234, 226);
    ctx.fillRect(x, y, CW, CH);
    ctx.strokeStyle = '#111';
    ctx.lineWidth = 2;
    ctx.strokeRect(x + 2, y + 2, CW - 4, CH - 4);
    const today = era === 'today', letter = () => letters[rng.int(0, letters.length - 1)];
    if (today) { ctx.fillStyle = '#1c3f94'; ctx.fillRect(x + 3, y + 3, 11, CH - 6); }
    const txt = today ? `B·${letter()}${letter()} ${rng.int(100, 9999)}` : `I${letters[rng.int(0, letters.length - 1)]} ${rng.int(10, 99)}-${rng.int(10, 99)}`;
    ctx.fillStyle = '#111';
    ctx.font = font(22);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.save();
    ctx.translate(x + CW / 2 + (today ? 6 : 0), y + CH / 2 + 1);
    ctx.scale(today ? 0.8 : 0.92, 1);
    ctx.fillText(txt, 0, 0);
    ctx.restore();
  }
  return canvasTex(c, { repeat: false });
}

// ----------------------------------------------------------------------------------- export

export async function createTextures(onStep = () => {}, { aniso = 8 } = {}) {
  ANISO = aniso;
  const T = {};
  const steps = [
    ['Gießen der Betonplatten', () => { T.facade = facadeAtlas(); }],
    ['Waschbeton', () => { T.concrete = concrete(); T.waschbeton = waschbeton(); T.ribbed = ribbed(); T.tiles = tiles(); }],
    ['Asphalt und Gehwegplatten', () => { T.asphalt = asphalt(); T.sidewalk = sidewalk(); }],
    ['Rasen und Sand', () => { T.grass = grass(); T.dirt = dirt(); T.sand = sand(); T.mud = dirt(93, [86, 74, 58]); }],
    ['Bäume', () => { T.bark = bark(); T.birch = birch(); T.leaves = leaves(); T.tufts = tufts(); T.foliage = foliage(); }],
    ['Gardinen und Schrankwände', () => { T.lace = lace(); T.plants = plants(); T.rooms = rooms(); T.wallpaper = wallpapers(); }],
    ['Giebelbilder', () => { T.murals = { emblem: gableMural('emblem', 81), chain: gableMural('chain', 82) }; }],
    ['Kleinkram', () => {
      T.far = farFacade();
      T.plaster = plaster();
      T.rooftiles = roofTiles();
      T.fences = fences();
      T.glow = radial(128, [[0, 'rgba(255,255,255,1)'], [0.25, 'rgba(255,255,255,0.5)'], [1, 'rgba(255,255,255,0)']]);
      T.pool = radial(128, [[0, 'rgba(255,255,255,1)'], [0.5, 'rgba(255,255,255,0.35)'], [1, 'rgba(255,255,255,0)']]);
      T.blob = radial(128, [[0, 'rgba(0,0,0,0.85)'], [0.6, 'rgba(0,0,0,0.4)'], [1, 'rgba(0,0,0,0)']]);
      T.smoke = smoke();
      T.streak = streak();
      T.wood = wood();
      T.plates = { 1984: plates('1984'), today: plates('today') };
      T.signs = new SignAtlas();
    }],
  ];
  const timings = (window.__timings = []);
  for (const [label, fn] of steps) {
    onStep(label);
    await yieldFrame();
    const t0 = performance.now();
    fn();
    timings.push([label, Math.round(performance.now() - t0)]);
  }
  return T;
}
