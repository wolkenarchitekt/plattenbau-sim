// Headless screenshot helper: node tools/shot.mjs <url> <out.png> [js to eval before the shot]
import { chromium } from 'playwright-core';
const [url, out, script] = process.argv.slice(2);
const browser = await chromium.launch({
  executablePath: process.env.CHROME ?? `${process.env.HOME}/.cache/ms-playwright/chromium-1248/chrome-linux64/chrome`,
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, ignoreHTTPSErrors: true });
page.on('console', (m) => { if (m.type() !== 'debug') console.log('[console]', m.type(), m.text()); });
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
const t0 = Date.now();
await page.goto(url);
let failed = null;
page.on('pageerror', (e) => { failed = e; });
page.on('console', (m) => { if (m.type() === 'error' && /Error/.test(m.text())) failed = m.text(); });
await Promise.race([
  page.waitForFunction(() => window.__ready === true, null, { timeout: 240000 }),
  new Promise((_, rej) => { const iv = setInterval(() => { if (failed) { clearInterval(iv); rej(new Error('page failed: ' + failed)); } }, 200); }),
]).catch(async (e) => { console.log(String(e).slice(0, 500)); await browser.close(); process.exit(1); });
console.log('ready after', ((Date.now() - t0) / 1000).toFixed(1), 's');
if (script) { await page.evaluate(script); }
await page.waitForTimeout(1500);
await page.screenshot({ path: out });
const info = await page.evaluate(() => { const r = window.__renderer; return r ? { calls: r.info.render.calls, tris: r.info.render.triangles, geos: r.info.memory.geometries, tex: r.info.memory.textures } : null; });
console.log('info', JSON.stringify(info));
await browser.close();
