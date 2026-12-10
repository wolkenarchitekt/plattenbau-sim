// Records the README screencasts: one take along a scripted camera path, rendered frame by
// frame on a fixed clock, so the video plays smoothly however slow the renderer is.
//
//   CHROME=$(command -v chromium) node tools/screencast.mjs "https://localhost:5173/" demo [out-prefix] [frames-dir]
//
// Writes <out>.mp4 (1280×720, 30 fps) and <out>.webp (animated preview for the README); the
// out prefix defaults to media/<shot>. The shots are in SHOTS below.
// Needs ffmpeg and img2webp (libwebp; set IMG2WEBP if it is not on the PATH).
// ANGLE=vulkan renders on the GPU (default: SwiftShader, which works anywhere but is slower).
// FPS=6 renders a quick draft. Frames go to a temp folder unless frames-dir is given.
import { chromium } from 'playwright-core';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

// Each shot is a camera path and the time-of-day changes along it.
// keys: [time s, x, feet height, z, yaw°, pitch°]. x and z are metres from the start point
// (+z is south), yaw 0 looks north and 90 west. Each channel is a monotone cubic through the
// keys, so the camera never overshoots (or dips below the street).
// tod: [time s, presses of T]. Two presses in one frame blend afternoon → dusk.
const SHOTS = {
  demo: {
    keys: [
      [0, -222, 0, 35, 258, 2], //       on the pavement of Bruno-Leuschner-Straße, walking east
      [5, -214, 0, 37, 252, 3], //       past the parked cars
      [9, -195, 14, 42, 235, -4], //     lift off along the road
      [13, -150, 50, 50, 195, -16], //   turn over the estate
      [17, -90, 82, 40, 145, -15], //    Fernsehturm and the Klingenberg chimneys on the horizon
      [21, -55, 80, 20, 122, -12], //    dusk falls
      [26, -95, 42, 4, 112, -6], //      glide towards the lit slabs at night
    ],
    tod: [[12.5, 2], [19, 1]],
  },
  // The three identical 11-storey slabs next to the start point, parallel and 63 m apart.
  'three-blocks': {
    keys: [
      [0, -53.7, 50, -73.6, 243, -33.7], //   from the west: three gables side by side
      [5, -39.6, 24, -50.7, 253.9, -16.5], // down past the gable of the middle one
      [9, -31.7, 9, -28.7, 279.3, 2.1], //    into the courtyard, over the playground
      [14, 2.1, 5, -7, 282.8, 9.2], //        along the loggias of the middle slab
      [18, 16.3, 8, 9.2, 333, 10.6], //       face it as dusk falls
      [26, 11.8, 40, 18.1, 333, -20.7], //    and rise while its windows light up
    ],
    tod: [[16, 2], [19.5, 1]],
  },
};

const [url, shotName = 'demo', out = `media/${shotName}`, framesArg] = process.argv.slice(2);
const shot = SHOTS[shotName];
if (!url || !shot) {
  console.log(`usage: node tools/screencast.mjs <url> [${Object.keys(SHOTS).join('|')}] [out-prefix] [frames-dir]`);
  process.exit(1);
}
const FPS = Number(process.env.FPS ?? 30);
const W = 1280, H = 720, SUPERSAMPLE = 1.5;
const { keys: KEYS, tod: TOD } = shot;

const channels = KEYS[0].length - 1;
const times = KEYS.map((k) => k[0]);
// Fritsch–Butland tangents for each channel
const tangents = KEYS.map((_, i) => {
  const m = [];
  for (let c = 1; c <= channels; c++) {
    if (i === 0 || i === KEYS.length - 1) { m.push(0); continue; }
    const h0 = times[i] - times[i - 1], h1 = times[i + 1] - times[i];
    const d0 = (KEYS[i][c] - KEYS[i - 1][c]) / h0, d1 = (KEYS[i + 1][c] - KEYS[i][c]) / h1;
    if (d0 * d1 <= 0) { m.push(0); continue; }
    const w0 = 2 * h1 + h0, w1 = h1 + 2 * h0;
    m.push((w0 + w1) / (w0 / d0 + w1 / d1));
  }
  return m;
});
function pose(t) {
  let i = 0;
  while (i < KEYS.length - 2 && t > times[i + 1]) i++;
  const h = times[i + 1] - times[i], s = Math.min(1, Math.max(0, (t - times[i]) / h));
  const s2 = s * s, s3 = s2 * s;
  const a = 2 * s3 - 3 * s2 + 1, b = s3 - 2 * s2 + s, c = -2 * s3 + 3 * s2, d = s3 - s2;
  return Array.from({ length: channels }, (_, k) =>
    a * KEYS[i][k + 1] + b * h * tangents[i][k] + c * KEYS[i + 1][k + 1] + d * h * tangents[i + 1][k]);
}

const browser = await chromium.launch({
  executablePath: process.env.CHROME,
  args: process.env.ANGLE
    ? [`--use-angle=${process.env.ANGLE}`, '--enable-features=Vulkan', '--ignore-gpu-blocklist', '--enable-gpu']
    : ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});
const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: SUPERSAMPLE, ignoreHTTPSErrors: true });
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
page.on('console', (m) => { if (m.type() === 'error') console.log('[console]', m.text()); });

// Take over requestAnimationFrame before the app loads: frames only run when we step them,
// each one exactly 1/FPS later than the last.
await page.addInitScript(() => {
  let queue = [], now = 0, id = 0;
  window.requestAnimationFrame = (cb) => { queue.push({ id: ++id, cb }); return id; };
  window.cancelAnimationFrame = (i) => { queue = queue.filter((q) => q.id !== i); };
  window.__frames = () => queue.length;
  window.__step = (ms) => {
    now = now ? now + ms : performance.now();
    const q = queue;
    queue = [];
    for (const { cb } of q) cb(now);
  };
});
await page.goto(url);
await page.waitForFunction(() => window.__frames?.() > 0 || document.getElementById('status')?.textContent.startsWith('Fehler'), null, { timeout: 240000, polling: 200 });
await page.addStyleTag({ content: '#status,#overlay,#crosshair,#toast,#buttons,#fps,#VRButton { display: none !important; }' });

// The camera follows the path, not the player's walking and flying.
await page.evaluate(() => {
  const p = window.__player;
  p.update = () => {};
  window.__pose = ([x, y, z, yaw, pitch]) => {
    const g = window.__world.groundHeight(x, z);
    p.rig.position.set(x, y, z);
    p.groundY = y;
    p.altitude = Math.max(0, y - g);
    p.yaw = (yaw * Math.PI) / 180;
    p.pitch = (pitch * Math.PI) / 180;
    p.applyDesktopView();
  };
  window.__ground = (x, z) => window.__world.groundHeight(x, z);
});
const ground = await page.evaluate(([x, z]) => window.__ground(x, z), [KEYS[0][1], KEYS[0][3]]);
const frame = async (t) => {
  const [x, h, z, yaw, pitch] = pose(t);
  await page.evaluate(([p, ms]) => { window.__pose(p); window.__step(ms); }, [[x, ground + h, z, yaw, pitch], 1000 / FPS]);
};

// settle: shadows, environment map and traffic get going before the first frame
for (let i = 0; i < 2 * FPS; i++) await frame(0);
if (!(await page.evaluate(() => window.__ready))) throw new Error('the app did not start');

const frames = framesArg ?? mkdtempSync(join(tmpdir(), 'screencast-'));
mkdirSync(frames, { recursive: true });
const duration = times[times.length - 1] + 0.5;
const count = Math.round(duration * FPS);
const tod = TOD.map(([t, n]) => [Math.round(t * FPS), n]);
const t0 = Date.now();
for (let f = 0; f < count; f++) {
  for (const [at, n] of tod) if (at === f) await page.evaluate((n) => { for (let i = 0; i < n; i++) document.getElementById('todbtn').click(); }, n);
  await frame(f / FPS);
  await page.screenshot({ path: join(frames, `f${String(f).padStart(5, '0')}.png`) });
  if (f % FPS === 0) process.stdout.write(`\r${f}/${count} frames`);
}
console.log(`\r${count} frames in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
await browser.close();

mkdirSync(dirname(out), { recursive: true });
const ffmpeg = (...args) => {
  const r = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-framerate', String(FPS), '-i', join(frames, 'f%05d.png'), ...args], { stdio: 'inherit' });
  if (r.status !== 0) throw new Error('ffmpeg failed');
};
// sized for the repo: about 6 MB for the video and 4 MB for the preview
ffmpeg('-vf', `scale=${W}:${H}:flags=lanczos`, '-c:v', 'libx264', '-preset', 'slow', '-crf', '26', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', `${out}.mp4`);
// The preview goes through img2webp because ffmpeg's animated WebP keeps stale blocks from
// earlier frames wherever the picture changes slowly (the sky at dusk). -kmax 1: every frame
// is a key frame.
const small = mkdtempSync(join(tmpdir(), 'screencast-preview-'));
ffmpeg('-vf', 'fps=12,scale=640:-2:flags=lanczos', join(small, 'p%05d.png'));
const pngs = readdirSync(small).sort().map((f) => join(small, f));
const r = spawnSync(process.env.IMG2WEBP ?? 'img2webp', ['-lossy', '-q', '45', '-m', '6', '-kmax', '1', '-d', '83', '-loop', '0', ...pngs, '-o', `${out}.webp`], { stdio: ['ignore', 'ignore', 'inherit'] });
if (r.status !== 0) throw new Error('img2webp failed' + (r.error ? `: ${r.error.message}` : ''));
rmSync(small, { recursive: true });
if (!framesArg) rmSync(frames, { recursive: true });
console.log(`wrote ${out}.mp4 and ${out}.webp`);
