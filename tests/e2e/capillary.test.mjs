// Draws with a mouse, a finger, a controller and in a room, and checks what grew from the instances on
// screen and from what the page keeps for next time.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import test from 'node:test';
import * as abi from '../../host/abi.js';
import { open, wait } from './browser.mjs';

mkdirSync('dist/shots', { recursive: true });

const ready = (page) => page.waitForFunction(() => (window.app = document.querySelector('blood-xr')?.app)?.frames > 5);

async function visit(options) {
  const it = await open('/demos/capillary/', options);
  await ready(it.page);
  return it;
}

/** Every piece of vessel on screen: its place in the world and on the page, 0 to 1. */
const vessels = (page) => page.evaluate((abi) => {
  const { inst, draws, out, input, materials } = window.app.x;
  const v = input.subarray(abi.IN_VIEWS, abi.IN_VIEWS + 16);
  const p = input.subarray(abi.IN_VIEWS + 16, abi.IN_VIEWS + 32);
  const found = [];
  for (let d = 0; d < out[abi.OUT_DRAWS] * abi.DRAW_STRIDE; d += abi.DRAW_STRIDE) {
    const flags = materials[draws[d + abi.DRAW_MATERIAL] * abi.MATERIAL_STRIDE + abi.MAT_FLAGS];
    if (!(flags & abi.MATF_TUBE)) continue;
    for (let i = 0; i < draws[d + abi.DRAW_COUNT]; i++) {
      const k = (draws[d + abi.DRAW_FIRST] + i) * abi.INSTANCE_STRIDE;
      // A piece that has withered away keeps its place, with no size.
      if (inst[k + abi.INST_SCALE] === 0) continue;
      const [a, b, c] = inst.subarray(k);
      const w = -(v[2] * a + v[6] * b + v[10] * c + v[14]);
      found.push({
        x: 0.5 + 0.5 * (p[0] * (v[0] * a + v[4] * b + v[8] * c + v[12])) / w,
        y: 0.5 - 0.5 * (p[5] * (v[1] * a + v[5] * b + v[9] * c + v[13])) / w,
        at: [a, b, c],
        long: inst[k + abi.INST_SCALE + 2],
      });
    }
  }
  return found;
}, { ...abi });

/** Pieces of vessel around a place on the page. The tools have some of their own, low down. */
const near = async (page, x, y, r = 0.05) => (await vessels(page)).filter((q) => Math.hypot(q.x - x, q.y - y) < r).length;

/** The drawing as the page keeps it, all parts together. A piece of vessel takes about six letters. */
const kept = (page) => page.evaluate(() => {
  const parts = Object.keys(localStorage).filter((k) => /:drawing\d+$/.test(k));
  return parts.sort((a, b) => a.match(/\d+$/)[0] - b.match(/\d+$/)[0]).map((k) => localStorage.getItem(k)).join('');
});

/** What a reload would restore now, before the delayed localStorage save. */
const drawing = (page) => page.evaluate(() => {
  const text = new TextDecoder().decode(window.app.x.snapshot());
  const data = text.match(/\{"kind":.*?"drawing":"[^"]*"\}/);
  if (!data) throw new Error('No drawing in the Capillary snapshot');
  return JSON.parse(data[0]);
});

async function drag(page, points) {
  const { width, height } = page.viewportSize();
  const to = ([x, y]) => [x * width, y * height];
  await page.mouse.move(...to(points[0]));
  await page.waitForTimeout(60);
  await page.mouse.down();
  await page.waitForTimeout(60);
  for (const p of points.slice(1)) {
    await page.mouse.move(...to(p), { steps: 12 });
    await page.waitForTimeout(60);
  }
  await page.mouse.up();
  await page.waitForTimeout(100);
}

/** Clicks a tool. The first page has all ten in one row. */
async function tool(page, name) {
  const k = ['artery', 'vein', 'coral', 'bone', 'seed', 'wither', 'undo', 'clear', 'mirror', 'wheel'].indexOf(name);
  await page.mouse.move(1280 * 0.5 + (k - 4.5) * 67.5, 660);
  await page.waitForTimeout(120);
  await page.mouse.down();
  await page.waitForTimeout(80);
  await page.mouse.up();
  await page.waitForTimeout(80);
}

const STROKE = [[0.14, 0.5], [0.16, 0.38], [0.22, 0.34], [0.27, 0.42], [0.33, 0.44], [0.37, 0.34]];

test('it draws by itself, then a drag comes alive and is still there on the next visit', async (t) => {
  const { page, errors, close } = await visit();
  t.after(close);
  await page.waitForTimeout(9000);
  await page.screenshot({ path: 'dist/shots/capillary.png' });
  const tree = await vessels(page);
  assert.ok(tree.length > 700, `only ${tree.length} pieces grew`);
  assert.equal(await kept(page), '', 'the demo keeps nothing of its own');

  await drag(page, STROKE);
  // Branches start growing before the first automatic save, 1.2 seconds after the pen lifts.
  const { drawing: line } = await drawing(page);
  await page.waitForFunction(() => Object.keys(localStorage).some((k) => /:drawing\d+$/.test(k) && localStorage.getItem(k)),
    null, { timeout: wait(5000) });
  assert.ok((await kept(page)).length >= line.length, 'the stroke is saved');
  assert.ok(line.length > 150, `the line has ${line.length} letters`);
  await page.waitForTimeout(8000);
  await page.screenshot({ path: 'dist/shots/capillary-stroke.png' });
  const grown = await kept(page);
  assert.equal(grown, (await drawing(page)).drawing, 'the finished drawing is saved');
  assert.ok(grown.length > line.length * 1.1, `it grew from ${line.length} to ${grown.length} letters by itself`);
  assert.ok(await near(page, 0.27, 0.42) > 3, 'the line is where it was drawn');
  const there = (await vessels(page)).length;

  await page.reload();
  await ready(page);
  await page.waitForTimeout(6000);
  await page.screenshot({ path: 'dist/shots/capillary-back.png' });
  const back = (await vessels(page)).length;
  assert.ok(Math.abs(back - there) < there * 0.1, `${there} pieces went and ${back} came back`);
  assert.ok(await near(page, 0.27, 0.42) > 3, 'it came back somewhere else');
  assert.equal(await kept(page), grown);
  assert.deepEqual(errors, []);
});

test('mirror, undo, wither and a seed do what they say', async (t) => {
  const { page, errors, close } = await visit();
  t.after(close);
  await tool(page, 'mirror');
  await tool(page, 'vein');
  await drag(page, STROKE);
  await page.waitForTimeout(3500);
  await page.screenshot({ path: 'dist/shots/capillary-mirror.png' });
  assert.ok(await near(page, 0.27, 0.42) > 3 && await near(page, 0.73, 0.42) > 3, 'both sides have a line');

  await tool(page, 'undo');
  const both = async () => await near(page, 0.27, 0.42) + await near(page, 0.73, 0.42);
  for (let i = 0; i < 40 && await both() > 0; i++) await page.waitForTimeout(500);
  assert.equal(await both(), 0, 'undo takes both sides back');

  await tool(page, 'mirror');
  await tool(page, 'bone');
  await drag(page, STROKE);
  await page.waitForTimeout(500);
  await tool(page, 'wither');
  await drag(page, [[0.24, 0.3], [0.27, 0.42], [0.29, 0.5]]);
  // It takes about three seconds of frames, which a busy computer draws more slowly.
  for (let i = 0; i < 40 && await near(page, 0.27, 0.42, 0.012) > 0; i++) await page.waitForTimeout(500);
  await page.screenshot({ path: 'dist/shots/capillary-wither.png' });
  assert.equal(await near(page, 0.27, 0.42, 0.012), 0, 'the middle withered');
  assert.ok(await near(page, 0.155, 0.42) > 1, 'the start stayed');

  await tool(page, 'clear');
  await tool(page, 'seed');
  await page.mouse.move(640, 500);
  await page.waitForTimeout(60);
  await page.mouse.down();
  await page.waitForTimeout(80);
  await page.mouse.up();
  await page.waitForTimeout(12000);
  await page.screenshot({ path: 'dist/shots/capillary-seed.png' });
  const tree = (await vessels(page)).length;
  assert.ok(tree > 600, `the tree has ${tree} pieces`);
  const { draws, triangles } = await page.evaluate((abi) => ({ draws: window.app.x.out[abi.OUT_DRAWS], triangles: window.app.x.out[abi.OUT_TRIANGLES] }), { ...abi });
  assert.ok(draws < 150 && triangles < 200000, `${draws} draws, ${triangles} triangles`);
  assert.deepEqual(errors, []);
});

test('a finger draws on a phone', async (t) => {
  const { page, errors, close } = await visit({ viewport: { width: 390, height: 780 } });
  t.after(close);
  const cdp = await page.context().newCDPSession(page);
  const touch = (type, p) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: p ? [p] : [] });
  await touch('touchStart', { x: 80, y: 420 });
  await page.waitForTimeout(80);
  for (let i = 1; i <= 40; i++) {
    await touch('touchMove', { x: 80 + i * 5.5, y: 420 - Math.sin(i / 6) * 90 });
    await page.waitForTimeout(16);
  }
  await touch('touchEnd');
  await page.waitForTimeout(7000);
  await page.screenshot({ path: 'dist/shots/capillary-phone.png' });
  assert.ok((await kept(page)).length > 400);
  assert.ok(await near(page, 80 / 390, 420 / 780, 0.06) > 2);
  assert.deepEqual(errors, []);
});

/** Moves both emulated controllers. */
const hold = (page, left, right) => page.evaluate(([left, right]) => {
  window.headset.controllers.left.position.set(...left);
  window.headset.controllers.right.position.set(...right);
}, [left, right]);

const press = (page, side, button, value) => page.evaluate(
  ([side, button, value]) => window.headset.controllers[side].updateButtonValue(button, value), [side, button, value],
);

/** Wait for both grips to reach the game before moving either hand. */
async function squeezed(page, held) {
  await page.waitForFunction(({ start, stride, held }) => [start, start + stride].every((i) =>
    (window.app.x.input[i] > 0.5) === held), { start: abi.IN_HANDS + abi.HAND_SQUEEZE, stride: abi.HAND_STRIDE, held });
}

test('in a headset a trigger draws, and two hands turn and scale the drawing', async (t) => {
  const { page, errors, close } = await visit({ headset: true });
  t.after(close);
  await page.getByRole('button', { name: 'Enter VR' }).click();
  await page.waitForFunction(() => window.app.session && window.app.frames > 60);
  // The left hand, and the tools with it, stay out of the way.
  await hold(page, [-0.9, 0.8, 0.3], [0.2, 1.4, -0.5]);
  await page.waitForTimeout(2500);
  await press(page, 'right', 'trigger', 1);
  await page.waitForTimeout(60);
  for (let i = 1; i <= 40; i++) {
    await hold(page, [-0.9, 0.8, 0.3], [0.2 - i * 0.012, 1.4 + Math.sin(i / 8) * 0.12, -0.5]);
    await page.waitForTimeout(16);
  }
  await press(page, 'right', 'trigger', 0);
  await page.waitForTimeout(6000);
  await page.screenshot({ path: 'dist/shots/capillary-vr.png' });
  const mine = async () => (await vessels(page)).filter((q) => q.at[2] < -0.2);
  const before = await mine();
  const start = await drawing(page);
  assert.ok(before.length > 80, `${before.length} pieces`);
  assert.equal(await page.evaluate((i) => window.app.x.input[i], abi.IN_VIEW_COUNT), 2);

  // Take hold with both hands and pull.
  await hold(page, [-0.2, 1.4, -0.5], [0.2, 1.4, -0.5]);
  await page.waitForTimeout(200);
  await press(page, 'left', 'squeeze', 1);
  await press(page, 'right', 'squeeze', 1);
  await squeezed(page, true);
  for (let i = 1; i <= 20; i++) {
    await hold(page, [-0.2 - i * 0.005, 1.4, -0.5], [0.2 + i * 0.005, 1.4, -0.5]);
    await page.waitForTimeout(16);
  }
  await page.waitForTimeout(150);
  await press(page, 'left', 'squeeze', 0);
  await press(page, 'right', 'squeeze', 0);
  await squeezed(page, false);
  await hold(page, [-0.9, 0.8, 0.3], [0.9, 0.8, 0.3]);
  await page.waitForTimeout(300);
  await page.screenshot({ path: 'dist/shots/capillary-vr-scaled.png' });
  const after = await mine();
  // Growing branches and tubes on the tools can shift the median. Check the scale, then the
  // length and X position of the original pieces as the hands spread symmetrically around X = 0.
  const grew = (await drawing(page)).scale / start.scale;
  const matched = before.filter((v) => after.some((q) =>
    Math.abs(q.long / v.long - grew) < 0.01 && Math.abs(q.at[0] - v.at[0] * grew) < 0.003));
  assert.ok(matched.length > before.length * 0.9, `only ${matched.length}/${before.length} rendered pieces scaled around the hands`);
  assert.ok(grew > 1.4 && grew < 1.6, `the hands went half as far apart again, and the drawing grew ${grew} times`);
  assert.equal(await page.evaluate(() => window.app.error), null);
  assert.deepEqual(errors, []);
});

for (const blend of ['alpha-blend', 'additive']) {
  test(`in a real room (${blend}) it grows from the table and the wall`, async (t) => {
    const { page, errors, close } = await visit({ headset: true });
    t.after(close);
    await page.addInitScript({ content: `
      window.headset = new IWER.XRDevice({ ...IWER.metaQuest3, environmentBlendModes: { 'immersive-vr': 'opaque', 'immersive-ar': '${blend}' } });
      window.headset.installRuntime({ forceInstall: true });
      window.headset.position.set(0, 1.6, 0);
      const planes = new Set();
      window.furnish = async (session) => {
        const floor = await session.requestReferenceSpace('local-floor');
        const plane = (position, turn, x, z, semanticLabel) => planes.add({
          planeSpace: floor.getOffsetReferenceSpace(new XRRigidTransform(position, turn)), semanticLabel, lastChangedTime: 1,
          polygon: [[-x, -z], [x, -z], [x, z], [-x, z]].map(([x, z]) => ({ x, y: 0, z })),
          orientation: semanticLabel === 'wall' ? 'vertical' : 'horizontal',
        });
        plane({ x: 0, y: 0, z: 0 }, undefined, 3, 3, 'floor');
        plane({ x: 0.3, y: 0.74, z: -1.3 }, undefined, 0.6, 0.4, 'table');
        plane({ x: 0, y: 1.3, z: -2.4 }, { x: Math.SQRT1_2, y: 0, z: 0, w: Math.SQRT1_2 }, 2, 1.3, 'wall');
      };
      Object.defineProperty(XRFrame.prototype, 'detectedPlanes', { get: () => planes });` });
    await page.reload();
    await ready(page);
    await page.getByRole('button', { name: 'Enter AR' }).click();
    await page.waitForFunction(() => window.app?.session);
    await page.evaluate(() => window.furnish(window.app.session));
    await page.waitForTimeout(12000);
    await page.screenshot({ path: `dist/shots/capillary-ar-${blend}.png` });
    const all = (await vessels(page)).map((q) => q.at);
    const wall = all.filter((p) => p[2] < -2.2);
    const table = all.filter((p) => p[2] > -1.75 && p[2] < -0.9);
    assert.ok(wall.length > 200 && wall.every((p) => p[2] > -2.42), `${wall.length} pieces on the wall`);
    const low = Math.min(...table.map((p) => p[1]));
    assert.ok(table.length > 200 && Math.abs(low - 0.74) < 0.03, `${table.length} pieces over the table, from ${low} m`);
    assert.deepEqual(errors, []);
  });
}

test('in a headset a stick walks round the drawing, and a bare hand teleports without holding or drawing', async (t) => {
  const { page, errors, close } = await visit({ headset: true });
  t.after(close);
  await page.getByRole('button', { name: 'Enter VR' }).click();
  await page.waitForFunction(() => window.app.session && window.app.frames > 60);
  const stick = (side, x, y) => page.evaluate(([side, x, y]) => window.headset.controllers[side].updateAxes('thumbstick', x, y), [side, x, y]);
  const eye = () => page.evaluate((i) => [...window.app.x.input.slice(i, i + 3)], abi.IN_HEAD);
  await stick('left', 1, 0);
  await page.waitForTimeout(900);
  await stick('left', 0, -1);
  await page.waitForTimeout(1700);
  await stick('left', 0, 0);
  // A third of a turn to the left looks back at it. The stick turns smoothly, so hold it until then.
  await stick('right', -1, 0);
  await page.waitForFunction(([at, turn]) => {
    const [x, y, z, w] = window.app.x.input.slice(at + 3, at + 7);
    return Math.atan2(2 * (w * y + x * z), 1 - 2 * (x * x + y * y)) > turn;
  }, [abi.IN_HEAD, 1.9]);
  await stick('right', 0, 0);
  await page.waitForTimeout(6000);
  await page.screenshot({ path: 'dist/shots/capillary-vr-round.png' });
  const there = await eye();
  assert.ok(there[2] < -1.8, `walked to ${there}`);
  /** The foot of the tree, looking all round for it, because only what is in view is drawn. */
  const root = async () => {
    let low = [0, 9, 0];
    for (let i = 5; i >= 0; i--) {
      await page.evaluate((a) => window.headset.quaternion.set(0, Math.sin(a / 2), 0, Math.cos(a / 2)), (i * Math.PI) / 3);
      await page.waitForTimeout(120);
      for (const v of await vessels(page)) if (v.at[1] < low[1]) low = v.at;
    }
    assert.ok(low[1] < 9, 'no tree');
    return low;
  };
  await page.evaluate(() => {
    const { headset } = window;
    headset.primaryInputMode = 'hand';
    headset.hands.left.position.set(-0.3, 0.8, 0);
    headset.hands.right.position.set(0.25, 1.15, -0.25);
    // Down, and well to the right of what stands in the middle.
    const [down, aside] = [0.35, -0.5];
    headset.hands.right.quaternion.set(-Math.sin(down) * Math.cos(aside), Math.sin(aside) * Math.cos(down), Math.sin(down) * Math.sin(aside), Math.cos(down) * Math.cos(aside));
    headset.hands.right.poseId = 'default';
  });
  await page.waitForTimeout(1200);
  const before = await root();
  const pose = (id) => page.evaluate((id) => { window.headset.hands.right.poseId = id; }, id);
  await pose('finger-gun');
  await page.waitForTimeout(700);
  await page.screenshot({ path: 'dist/shots/capillary-vr-arc.png' });
  await pose('fist');
  await page.waitForTimeout(300);
  await pose('default');
  await page.waitForTimeout(400);
  const landed = await eye();
  assert.ok(Math.hypot(landed[0] - there[0], landed[2] - there[2]) > 0.4, `from ${there} to ${landed}`);
  const after = await root();
  assert.ok(Math.hypot(...before.map((v, i) => v - after[i])) < 0.02, `the drawing went from ${before} to ${after}`);
  assert.equal(await kept(page), '', 'closing the hand drew something');
  assert.equal(await page.evaluate(() => window.app.error), null);
  assert.deepEqual(errors, []);
});
