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

/** Opens the demo, with its running app as `window.app`. */
async function visit(options) {
  const it = await open('/demos/workbench/', options);
  const app = () => Object.defineProperty(window, 'app', { get: () => document.querySelector('blood-xr')?.app, configurable: true });
  await it.page.addInitScript(app);
  await it.page.evaluate(app);
  return it;
}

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
}

test('a visitor builds a tower with the mouse, and it is remembered', async (t) => {
  const { page, errors, close } = await visit();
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

test('clicking the first domino topples the whole chain', async (t) => {
  const { page, errors, close } = await visit();
  t.after(close);
  await page.waitForFunction(() => window.app?.frames > 5);
  // Reset calls the opening show off.
  const reset = await onPage(page, [-0.30, -0.012, 0.40]);
  await page.mouse.click(reset.x, reset.y);
  await page.waitForTimeout(2500);
  // Everything rests, so the top of the tower of planks looks the same until the chain's bell lets
  // the heavy ball go.
  const top = await onPage(page, [0.205, 0.5, -0.20]);
  const look = () => page.screenshot({ clip: { x: top.x - 60, y: top.y - 30, width: 120, height: 60 } });
  const before = await look();
  assert.ok(before.equals(await look()));
  const first = await onPage(page, [-0.26, 0.045, -0.205]);
  await page.mouse.click(first.x, first.y);
  await page.waitForTimeout(6000);
  await page.screenshot({ path: 'dist/shots/workbench-chain.png' });
  assert.ok(!before.equals(await look()), 'the tower still stands');
  assert.deepEqual(errors, []);
});

/** Drives a page's emulated right controller, pointing straight down with its mallet at a place. */
async function reach(page, [x, y, z], grip, ms = 300) {
  await page.evaluate(async ([to, grip, ms]) => {
    const c = window.headset.controllers.right;
    c.quaternion.set(-Math.SQRT1_2, 0, 0, Math.SQRT1_2);
    c.updateButtonValue('squeeze', grip ? 1 : 0);
    const from = [c.position.x, c.position.y, c.position.z];
    const start = performance.now();
    for (let k = 0; k < 1;) {
      await new Promise((done) => setTimeout(done, 8));
      k = Math.min((performance.now() - start) / ms, 1);
      c.position.set(...from.map((v, i) => v + (to[i] - v) * k));
    }
  }, [[x, y + 0.075, z], grip, ms]);
}

/** Lifts a block at `from` with the controller and lets go of it at `to`. Both are in the bench's space. */
async function carry(page, bench, from, to) {
  const at = ([x, y, z]) => [x + bench[0], y + bench[1], z + bench[2]];
  await reach(page, at([from[0], from[1] + 0.2, from[2]]), false);
  await reach(page, at([from[0], from[1] + 0.045, from[2]]), false);
  await reach(page, at([from[0], from[1] + 0.045, from[2]]), true, 150);
  await reach(page, at([from[0], 0.3, from[2]]), true);
  await reach(page, at([to[0], 0.3, to[2]]), true, 500);
  await reach(page, at([to[0], to[1] + 0.048, to[2]]), true, 500);
  await reach(page, at([to[0], to[1] + 0.048, to[2]]), true, 250);
  await reach(page, at([to[0], to[1] + 0.048, to[2]]), false, 100);
  await reach(page, at([to[0], 0.35, to[2]]), false);
}

const lookDown = (page) => page.evaluate(() => window.headset.quaternion.set(-0.27, 0, 0, 0.963));

test('in VR a controller stacks blocks', async (t) => {
  const { page, errors, close } = await visit({ headset: true });
  t.after(close);
  await lookDown(page);
  await page.getByRole('button', { name: 'Enter VR' }).click();
  await page.waitForFunction(() => window.app?.session && window.app.frames > 60);
  const bench = [0, 0.94, -0.72];
  await carry(page, bench, [0.246, 0.075, 0.036], [0.47, 0.025, 0.205]);
  await page.screenshot({ path: 'dist/shots/workbench-vr.png' });
  await carry(page, bench, [0.19, 0.075, 0.036], [0.47, 0.075, 0.205]);
  await page.waitForTimeout(1500);
  await page.screenshot({ path: 'dist/shots/workbench-vr-tower.png' });
  const best = await saved(page);
  assert.ok(best > 95 && best < 105, `two cubes stand 10 cm tall, not ${best} mm`);
  assert.deepEqual(errors, []);
});

for (const blend of ['alpha-blend', 'additive']) {
  test(`in a real room (${blend}) the bench lies on the table`, async (t) => {
    const { page, errors, close } = await visit({ headset: true });
    t.after(close);
    // A display with this blend, and a room with a floor and a table.
    await page.addInitScript({ content: `
      window.headset = new IWER.XRDevice({ ...IWER.metaQuest3, environmentBlendModes: { 'immersive-vr': 'opaque', 'immersive-ar': '${blend}' } });
      window.headset.installRuntime({ forceInstall: true });
      window.headset.position.set(0, 1.6, 0);
      const planes = new Set();
      const plane = async (session, pos, x, z, semanticLabel) => {
        const floor = await session.requestReferenceSpace('local-floor');
        const planeSpace = floor.getOffsetReferenceSpace(new XRRigidTransform({ x: pos[0], y: pos[1], z: pos[2] }));
        const polygon = [[-x, -z], [x, -z], [x, z], [-x, z]].map(([x, z]) => ({ x, y: 0, z }));
        planes.add({ planeSpace, polygon, semanticLabel, orientation: 'horizontal', lastChangedTime: 1 });
      };
      window.furnish = async (session) => {
        await plane(session, [0, 0, 0], 3, 3, 'floor');
        await plane(session, [0.1, 0.72, -1.05], 1.0, 0.55, 'table');
      };
      Object.defineProperty(XRFrame.prototype, 'detectedPlanes', { get: () => planes });` });
    await page.reload();
    await lookDown(page);
    await page.getByRole('button', { name: 'Enter AR' }).click();
    await page.waitForFunction(() => window.app?.session);
    await page.evaluate(() => window.furnish(window.app?.session));
    await page.waitForTimeout(3000);
    await page.screenshot({ path: `dist/shots/workbench-ar-${blend}.png` });
    // 72 cm up, and as near to the table's front edge as the strip with the buttons allows.
    const bench = [0, 0.752, -1.05 + 0.55 - 0.35 - 0.09];
    await carry(page, bench, [0.246, 0.075, 0.036], [0.47, 0.025, 0.205]);
    await carry(page, bench, [0.19, 0.075, 0.036], [0.47, 0.075, 0.205]);
    await page.waitForTimeout(1500);
    await page.screenshot({ path: `dist/shots/workbench-ar-${blend}-tower.png` });
    const best = await saved(page);
    assert.ok(best > 95 && best < 105, `two cubes stand 10 cm tall, not ${best} mm`);
    assert.deepEqual(errors, []);
  });
}

test('on a phone the whole bench is in view, and a finger can stack blocks', async (t) => {
  const { page, errors, close } = await visit({ viewport: { width: 390, height: 780 } });
  t.after(close);
  await page.waitForFunction(() => window.app?.frames > 5);
  const cdp = await page.context().newCDPSession(page);
  const touch = (type, p) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: p ? [p] : [] });
  await page.screenshot({ path: 'dist/shots/workbench-phone.png' });
  const wide = [await onPage(page, [-0.7, 0, 0.35]), await onPage(page, [0.7, 0, 0.35])];
  assert.ok(wide[0].x > 0 && wide[1].x < 390, `the bench reaches from ${wide[0].x} to ${wide[1].x}`);
  for (const [x, z] of [[0.19, 0.036], [0.246, 0.036]]) {
    const a = await onPage(page, [x, 0.095, z]);
    const b = await onPage(page, RING);
    await touch('touchStart', a);
    for (let i = 1; i <= 16; i++) {
      await touch('touchMove', { x: a.x + (b.x - a.x) * i / 16, y: a.y + (b.y - a.y) * i / 16 });
      await page.waitForTimeout(16);
    }
    await page.waitForTimeout(700);
    await touch('touchEnd');
    await page.waitForTimeout(300);
  }
  await page.waitForTimeout(1500);
  await page.screenshot({ path: 'dist/shots/workbench-phone-tower.png' });
  const best = await saved(page);
  assert.ok(best > 95 && best < 105, `two cubes stand 10 cm tall, not ${best} mm`);
  assert.deepEqual(errors, []);
});
