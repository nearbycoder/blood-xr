import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import test from 'node:test';
import { open } from './browser.mjs';

mkdirSync('dist/shots', { recursive: true });

for (const gpu of [false, true]) {
  const backend = gpu ? 'webgpu' : 'webgl';
  test(`Breaker 09 draws the room and the moving arms on ${backend}`, async (t) => {
    const { page, errors, close } = await open('/tests/e2e/gpu-scene.html', {
      headset: !gpu, viewport: { width: 960, height: 720 },
    });
    t.after(close);
    if (gpu) {
      await page.route('**/host/gl/renderer.js', (route) => route.fulfill({
        contentType: 'text/javascript',
        body: "export { createGPURenderer as createGLRenderer } from '/host/gpu/renderer.js';",
      }));
    }
    await page.goto(new URL('/demos/crusher/', page.url()).href);
    await page.waitForFunction(() => (window.app = document.querySelector('blood-xr').app)?.frames > 15
      && !app.renderer.stats.compiling);
    const stats = await page.evaluate(() => app.renderer.stats);
    assert.ok(stats.draws > 0 && stats.draws < 100);
    assert.ok(stats.triangles > 100000 && stats.triangles < 200000);
    await page.screenshot({ path: `dist/shots/crusher-${backend}.png` });
    await page.mouse.move(480, 360);
    await page.mouse.down();
    const start = await page.evaluate(() => app.frames);
    await page.waitForFunction((n) => app.frames > n + 25, start);
    await page.mouse.up();
    if (gpu) {
      await page.evaluate(() => app.renderer.device.queue.onSubmittedWorkDone());
    } else {
      await page.evaluate(() => app.enter('immersive-vr'));
      await page.waitForFunction((n) => app.frames > n + 12, await page.evaluate(() => app.frames));
    }
    assert.deepEqual(errors, []);
  });
}
