// node tools/views.mjs <url> <outprefix> '<json [[x,z,yaw,pitch,tod], ...]>'
import { chromium } from 'playwright-core';
const [url, prefix, json] = process.argv.slice(2);
const views = JSON.parse(json);
const browser = await chromium.launch({
  executablePath: process.env.CHROME,
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, ignoreHTTPSErrors: true });
let failed = null;
page.on('pageerror', (e) => { failed = e.message; console.log('[pageerror]', e.message); });
page.on('console', (m) => { if (m.type() === 'error') console.log('[console]', m.text()); });
await page.goto(url);
await page.waitForFunction(() => window.__ready === true || document.getElementById('status')?.textContent.startsWith('Fehler'), null, { timeout: 240000 });
if (failed) { await browser.close(); process.exit(1); }
await page.evaluate(() => document.body.classList.add('locked'));
let i = 0;
for (const [x, z, yaw, pitch, tod, js] of views) {
  await page.evaluate(([x, z, yaw, pitch, tod]) => { window.__setView(x, z, yaw, pitch); if (tod != null) window.__tod(tod); }, [x, z, yaw, pitch, tod]);
  if (js) await page.evaluate(js);
  await page.waitForTimeout(1800);
  await page.screenshot({ path: `${prefix}${i++}.png` });
}
await browser.close();
