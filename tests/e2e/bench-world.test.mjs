// The benchmark people run in a headset, on a pretend display that is too slow past known loads.
import assert from 'node:assert/strict';
import test from 'node:test';
import * as abi from '../../host/abi.js';
import { open } from './browser.mjs';

/** Ten frames for each real one, on a clock of its own: a minute and a half passes in ten seconds. */
function fastDisplay() {
  const real = window.requestAnimationFrame.bind(window);
  let waiting = [];
  let now = 1000;
  window.slow = () => false;
  const beat = () => {
    real(beat);
    for (let i = 0; i < 10; i++) {
      const due = waiting;
      waiting = [];
      now += window.slow() ? 2000 / 72 : 1000 / 72;
      for (const call of due) call(now);
    }
  };
  real(beat);
  window.requestAnimationFrame = (call) => waiting.push(call);
}

test('the benchmark finds where a display starts to miss frames', async (t) => {
  const { page, errors, close } = await open('/host/abi.js');
  t.after(close);
  await page.addInitScript(fastDisplay);
  await page.goto(new URL('/demos/bench-world/', page.url()).href);
  errors.length = 0; // The first page has no icon.
  await page.waitForFunction(() => window.app?.frames > 30);
  await page.evaluate(([draws, triangles]) => {
    // The board and the sky take a few draws of their own.
    // Only the counting is on trial, so spare a machine without a GPU eleven million triangles.
    const draw = app.renderer.drawFlat;
    app.renderer.drawFlat = (x) => { if (x.out[triangles] < 100_000) draw.call(app.renderer, x); };
    window.slow = () => app.x.out[draws] > 200 || app.x.out[triangles] > 1_200_000;
  }, [abi.OUT_DRAWS, abi.OUT_TRIANGLES]);
  await page.mouse.move(640, 360);
  await page.mouse.down();
  await page.waitForTimeout(100);
  await page.mouse.up();
  const saved = await page.waitForFunction(() => localStorage.getItem('bxr:/dist/bench-world.wasm:result'), null, { timeout: 50000 });
  const lines = (await saved.jsonValue()).split('\n');
  assert.match(lines[0], /^Draw calls: 176 \(224 was too much\)/);
  assert.match(lines[1], /^Triangles: 1\.0 million \(1\.5 million was too much\)/);
  assert.match(lines[2], /^Moving things: 60,000, the most it tries/);
  assert.match(lines[3], /^Full-view layers: 40, the most it tries/);
  assert.match(lines[4], /^72 Hz measured, 0 reported, 0 of \d+ easy frames late, mode 0/);
  assert.deepEqual(errors, []);
});
