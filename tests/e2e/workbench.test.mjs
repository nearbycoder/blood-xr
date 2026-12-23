// Plays demos/workbench with the mouse, by touch and in an emulated headset.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import test from 'node:test';
import * as abi from '../../host/abi.js';
import { open } from './browser.mjs';

mkdirSync('dist/shots', { recursive: true });

// The bench on a flat page: its board's middle is here, and it isn't turned.
const BENCH = [0, 0.92, -0.72];
const RING = [0.47, 0, 0.205];

/** Where a point of the bench is on the page. */
const onPage = (page, [x, y, z]) => page.evaluate(([p, views]) => {
  const { input } = window.app.x;
  const through = (at, v) => [0, 1, 2, 3].map((r) => [0, 1, 2, 3].reduce((n, c) => n + input[at + c * 4 + r] * v[c], 0));
  const clip = through(views + 16, through(views, [...p, 1]));
  return { x: (clip[0] / clip[3] * 0.5 + 0.5) * innerWidth, y: (0.5 - clip[1] / clip[3] * 0.5) * innerHeight };
}, [[x + BENCH[0], y + BENCH[1], z + BENCH[2]], abi.IN_VIEWS]);

const saved = (page) => page.evaluate(() => {
  const key = Object.keys(localStorage).find((k) => k.endsWith('workbench.wasm:best'));
  return key ? Number(localStorage[key]) : 0;
});

async function drag(page, from, to, wait = 500) {
  const a = await onPage(page, from);
  const b = await onPage(page, to);
  await page.mouse.move(a.x, a.y);
  await page.waitForTimeout(80);
  await page.mouse.down();
  await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 8 });
  await page.mouse.move(b.x, b.y, { steps: 8 });
  await page.waitForTimeout(wait);
  await page.mouse.up();
  await page.waitForTimeout(250);
  await page.screenshot({ path: `dist/shots/workbench-drag${drag.n = (drag.n ?? 0) + 1}.png` });
}

test('a visitor builds a tower with the mouse, and it is remembered', async (t) => {
  const { page, errors, close } = await open('/demos/workbench/');
  t.after(close);
  await page.waitForFunction(() => window.app?.frames > 5);
  await page.screenshot({ path: 'dist/shots/workbench-flat.png' });
  // The four upper cubes of the pile, onto the ring.
  for (const [x, z] of [[0.19, 0.036], [0.246, 0.036], [0.19, -0.02], [0.246, -0.02]]) {
    await drag(page, [x, 0.1, z], RING);
  }
  await page.waitForTimeout(1500);
  await page.screenshot({ path: 'dist/shots/workbench-tower.png' });
  const best = await saved(page);
  assert.ok(best > 190 && best < 210, `four 5 cm cubes stand 20 cm tall, not ${best} mm`);

  await page.reload();
  await page.waitForFunction(() => window.app?.frames > 60);
  assert.equal(await saved(page), best);
  await page.screenshot({ path: 'dist/shots/workbench-again.png' });
  assert.deepEqual(errors, []);
});
