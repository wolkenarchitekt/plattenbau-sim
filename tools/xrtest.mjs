// Enter VR under IWER (headless) and take a screenshot of the canvas.
import { chromium } from 'playwright-core';
const [url, out] = process.argv.slice(2);
const browser = await chromium.launch({ executablePath: process.env.CHROME, args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, ignoreHTTPSErrors: true });
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') console.log('[console]', m.type(), m.text().slice(0, 300)); });
await page.goto(url);
await page.waitForFunction(() => window.__ready === true, null, { timeout: 240000 });
const btn = await page.$('#VRButton');
console.log('button text:', await btn.textContent());
await btn.click();
await page.waitForTimeout(3000);
console.log('presenting:', await page.evaluate(() => window.__renderer.xr.isPresenting));
// push the left stick forward for a second
await page.evaluate(() => {
  const d = window.__xrDevice;
  const left = d.controllers.left;
  left.updateAxes?.('thumbstick', 0, -1);
});
await page.waitForTimeout(1500);
await page.evaluate(() => window.__xrDevice.controllers.left.updateAxes?.('thumbstick', 0, 0));
const p = await page.evaluate(() => { const r = window.__scene.children.find((o) => o.isGroup && o.children.some((c) => c.isCamera)); return r ? r.position.toArray().map((v) => +v.toFixed(2)) : null; });
console.log('rig position after stick:', JSON.stringify(p));
console.log('calls', await page.evaluate(() => window.__renderer.info.render.calls));
await page.screenshot({ path: out });
await browser.close();
