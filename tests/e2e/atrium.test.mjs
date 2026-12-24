// Plays the atrium the way a visitor does: with the mouse, a finger, controllers and bare hands. What
// the visitor achieved is read from the frame the page draws: the head's place in the building, and
// how much there is to draw.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { IN_VIEWS } from '../../host/abi.js';
import { read } from '../../host/places.js';
import { inHall } from '../../tools/site.mjs';
import { open } from './browser.mjs';

mkdirSync('dist/shots', { recursive: true });

const FLAT = { width: 1280, height: 720 };
/** Middles of the buttons along the bottom of a 1280 by 720 page. */
const BAR = { court: [465, 696], engine: [552, 696], frame: [640, 696], workshop: [727, 696], headsets: [814, 696] };

/** Where people arrive, which the racks curve about. */
const HERE = [0, 0, 4.8];
/** The first arch's small world, the button that shows somebody their own worlds, and the first place of the games. */
const ARCH = [-7.08, 1.58, -1.8];
const YOURS = [2.57, 1.0, 3.54];
const GAME = [-0.911, 1.338, 1.994];
/** The newest game this build has, which is what stands there. */
const offered = read(JSON.parse(readFileSync('site/worlds.json', 'utf8'))).map((w) => w.id);
const newest = inHall().filter((w) => w.group === 'play' && offered.includes(w.id)).at(-1).id;

/** Where a point in the building is on the page. */
const onPage = (page, at) => page.evaluate(([[x, y, z], view]) => {
  const m = (o, v) => [0, 1, 2, 3].map((r) => v.reduce((sum, n, c) => sum + app.x.input[o + c * 4 + r] * n, 0));
  const [a, b, , w] = m(view + 16, m(view, [x, y, z, 1]));
  return w > 0 ? [(a / w + 1) * innerWidth / 2, (1 - b / w) * innerHeight / 2] : null;
}, [at, IN_VIEWS]);

/** Waits for a picture, and puts the page's app where the checks below can read it. */
const ready = (page) => page.waitForFunction(() => {
  window.app = document.querySelector('blood-xr').app;
  return window.app?.frames > 30 && !app.renderer.stats.compiling;
});

/** Opens the page, and closes it however the test ends. */
async function visit(t, options = {}) {
  const it = await open('/demos/atrium/', { viewport: FLAT, ...options });
  t.after(it.close);
  await ready(it.page);
  return it;
}

/** Where the head is in the building, and the way it looks: x, y, z, then forward's x and z. */
const head = (page) => page.evaluate(() => {
  const [x, y, z, a, b, c, w] = app.x.input.subarray(8, 15);
  return [x, y, z, -2 * (a * c + w * b), -(1 - 2 * (a * a + b * b))];
});

const press = async (page, [x, y]) => {
  await page.mouse.move(x, y);
  await page.waitForTimeout(60);
  await page.mouse.down();
  await page.waitForTimeout(60);
  await page.mouse.up();
};

/** Waits until the head is within half a metre of a place on the floor. */
const arrive = (page, x, z) => page.waitForFunction(
  ([x, z]) => Math.hypot(app.x.input[8] - x, app.x.input[10] - z) < 0.5, [x, z], { timeout: 8000 },
);

const shot = (page, name) => page.screenshot({ path: `dist/shots/atrium-${name}.png` });

test('the bar walks to each room, and the floor takes a click', async (t) => {
  const { page, errors } = await visit(t);
  await shot(page, 'court');
  // A place on the floor past the racks, before the pool.
  await press(page, await onPage(page, [-0.7, 0, 1.25]));
  await arrive(page, -0.7, 1.25);
  // Each room, where one stands in it, and which way one looks.
  for (const [room, x, z, east, south] of [
    ['engine', -4.55, -16, 0, -1], ['frame', -7.4, 3.1, -1, 0], ['workshop', 4.55, -16, 0, -1], ['headsets', 7.9, 3.1, 1, 0], ['court', 0, 4.8, 0, -1],
  ]) {
    await press(page, BAR[room]);
    await arrive(page, x, z);
    await page.waitForTimeout(900);
    await shot(page, room);
    const [, , , fx, fz] = await head(page);
    assert.ok(Math.hypot(fx - east, fz - south) < 0.05, `${room} is looked at squarely`);
  }
  assert.deepEqual(errors, []);
});

test('at the end of the racks the page shows somebody their own worlds', async (t) => {
  const { page, errors } = await visit(t);
  // It is beside the last rack, a little to the right of what one sees at first.
  await page.mouse.move(640, 300);
  await page.mouse.down();
  await page.mouse.move(240, 300, { steps: 10 });
  await page.mouse.up();
  await page.waitForTimeout(300);
  await shot(page, 'yours-stand');
  await press(page, await onPage(page, YOURS));
  const list = page.locator('blood-xr dialog[aria-labelledby="title"]');
  await list.locator('.said', { hasText: 'None yet' }).waitFor();
  assert.ok((await head(page))[2] > 4.7, 'and nobody went anywhere');
  await shot(page, 'yours');
  await list.getByRole('button', { name: 'Close' }).click();
  // The same for a keyboard and a screen reader.
  await page.getByRole('link', { name: 'Your worlds' }).focus();
  await page.keyboard.press('Enter');
  await list.waitFor();
  assert.equal(new URL(page.url()).hash, '');
  assert.deepEqual(errors, []);
});

test('W walks, a drag turns, and walls hold', async (t) => {
  const { page, errors } = await visit(t);
  const [, , , fx] = await head(page);
  await page.mouse.move(300, 250);
  await page.mouse.down();
  // Aim past both southern gates, at the wall beside them.
  await page.mouse.move(1050, 250, { steps: 12 });
  await page.mouse.up();
  await page.waitForTimeout(80);
  assert.ok(Math.abs((await head(page))[3] - fx) > 0.3, 'the view followed the drag');
  await page.keyboard.down('KeyS');
  await page.waitForTimeout(4000);
  await page.keyboard.up('KeyS');
  const [x, , z] = await head(page);
  assert.ok(Math.abs(x) < 6.5 && z < 6.4, `still inside, at ${x} ${z}`);
  assert.deepEqual(errors, []);
});

test('walking through the second southern gate opens Breaker 09', async (t) => {
  const { page } = await visit(t);
  await page.mouse.move(700, 250);
  await page.mouse.down();
  await page.mouse.move(300, 250, { steps: 12 });
  await page.mouse.up();
  await page.keyboard.down('KeyS');
  await page.waitForURL('**/demos/crusher/', { timeout: 10000 });
  await page.keyboard.up('KeyS');
  await ready(page);
});

test('a slider and a colour change the vase, and the browser keeps it', async (t) => {
  const { page, errors } = await visit(t);
  await press(page, BAR.workshop);
  await arrive(page, 4.55, -16);
  await page.waitForTimeout(1200);
  await shot(page, 'vase-before');
  const saved = () => page.evaluate(() => Object.entries(localStorage).find(([k]) => k.endsWith('vase'))?.[1]);
  assert.equal(await saved(), undefined);
  // The end of the Height slider, dragged to the far right, then the blue button.
  await page.mouse.move(448, 376);
  await page.waitForTimeout(60);
  await page.mouse.down();
  await page.mouse.move(600, 376, { steps: 8 });
  await page.waitForTimeout(80);
  await page.mouse.up();
  await page.waitForFunction(() => Object.keys(localStorage).some((k) => k.endsWith('vase')));
  assert.equal((await saved()).split(' ')[0], '100');
  await press(page, [443, 584]);
  await page.waitForTimeout(300);
  await shot(page, 'vase-after');
  assert.equal((await saved()).split(' ')[6], '3');
  await page.reload();
  await ready(page);
  await press(page, BAR.workshop);
  await arrive(page, 4.55, -16);
  await page.waitForTimeout(600);
  await shot(page, 'vase-again');
  assert.equal((await saved()).split(' ')[0], '100');
  assert.deepEqual(errors, []);
});

test('the frame room switches skipping of rooms off and on', async (t) => {
  const { page, errors } = await visit(t);
  await press(page, BAR.frame);
  await arrive(page, -7.4, 3.1);
  await page.waitForTimeout(1200);
  // Things that were considered and found to be out of view. Those in skipped rooms aren't even that.
  const culled = () => page.evaluate(() => app.x.out[9]);
  const few = await culled();
  await press(page, [1106, 525]);
  await page.waitForTimeout(300);
  await shot(page, 'no-skipping');
  assert.ok((await culled()) > few + 1000, 'the other rooms are considered too');
  await press(page, [1106, 525]);
  await page.waitForTimeout(300);
  assert.ok((await culled()) < few + 200);
  assert.deepEqual(errors, []);
});

test('pressing a small world opens it', async (t) => {
  const { page } = await visit(t);
  const left = page.waitForURL('**/demos/hello/', { waitUntil: 'commit' });
  await press(page, await onPage(page, ARCH));
  await left;
});

test('the newest game is the first on the left, a press away', async (t) => {
  const { page } = await visit(t);
  const left = page.waitForURL(`**/demos/${newest}/`, { waitUntil: 'commit' });
  await press(page, await onPage(page, GAME));
  await left;
});

test('a world that this site doesn\'t have has no door here', async (t) => {
  const { page, errors } = await visit(t);
  const links = () => page.evaluate(() => [...document.querySelectorAll('nav a:not([hidden])')].map((a) => a.pathname.split('/').at(-2)).filter((id) => id !== 'atrium'));
  assert.deepEqual((await links()).sort(), offered.toSorted());
  // The same hall on a site with three of them, and no game.
  await page.route('**/site/worlds.json', (route) => route.fulfill({ json: ['hello', 'heart', 'capillary'].map((id) => ({ id, name: id })) }));
  await page.reload();
  await ready(page);
  await page.waitForTimeout(400);
  await shot(page, 'three');
  assert.deepEqual((await links()).sort(), ['capillary', 'heart', 'hello']);
  const before = page.url();
  await press(page, await onPage(page, GAME));
  await page.waitForTimeout(700);
  assert.equal(page.url(), before);
  assert.deepEqual(errors, []);
});

test('a phone held upright gets the panel as a sheet, and a finger works it', async (t) => {
  const { page, errors } = await visit(t, { viewport: { width: 390, height: 780 } });
  const finger = await page.context().newCDPSession(page);
  const touch = (type, x, y) => finger.send('Input.dispatchTouchEvent', { type, touchPoints: x === undefined ? [] : [{ x, y }] });
  const tap = async (x, y) => {
    await touch('touchStart', x, y);
    await page.waitForTimeout(90);
    await touch('touchEnd');
    await page.waitForTimeout(90);
  };
  await tap(268, 763);
  await arrive(page, 4.55, -16);
  await page.waitForTimeout(1500);
  await touch('touchStart', 270, 450);
  for (let x = 270; x >= 120; x -= 15) await touch('touchMove', x, 450);
  await page.waitForTimeout(90);
  await touch('touchEnd');
  await page.waitForTimeout(300);
  await shot(page, 'phone');
  const saved = await page.evaluate(() => Object.entries(localStorage).find(([k]) => k.endsWith('vase'))?.[1]);
  assert.ok(Number(saved?.split(' ')[0]) < 10, `height went down: ${saved}`);
  assert.deepEqual(errors, []);
});

/** In the page: points a controller or a hand from one place at another, in the headset's own space. */
const aim = (page, what, from, to) => page.evaluate(([what, a, b]) => {
  const [group, side] = what.split('.');
  const d = b.map((v, i) => v - a[i]);
  const yaw = Math.atan2(-d[0], -d[2]) / 2;
  const pitch = Math.atan2(d[1], Math.hypot(d[0], d[2])) / 2;
  const it = headset[group][side];
  it.position.set(...a);
  it.quaternion.set(Math.cos(yaw) * Math.sin(pitch), Math.sin(yaw) * Math.cos(pitch), -Math.sin(yaw) * Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch));
}, [what, from, to]);

async function wear(t, mode, additive = false) {
  const it = await visit(t, { headset: true, viewport: { width: 1400, height: 750 } });
  await it.page.evaluate(async ([mode, additive]) => {
    headset.stereoEnabled = true;
    if (additive) Object.defineProperty(XRSession.prototype, 'environmentBlendMode', { get: () => 'additive', configurable: true });
    headset.controllers.left.position.set(-0.3, 0.9, 0);
    headset.controllers.right.position.set(0.3, 0.9, 0);
    await app.enter(mode);
  }, [mode, additive]);
  await it.page.waitForTimeout(900);
  return it;
}

const button = async (page, side, id) => {
  await page.evaluate(([side, id]) => headset.controllers[side].updateButtonValue(id, 1), [side, id]);
  await page.waitForTimeout(120);
  await page.evaluate(([side, id]) => headset.controllers[side].updateButtonValue(id, 0), [side, id]);
  await page.waitForTimeout(120);
};

test('controllers teleport, open the list of rooms and choose one', async (t) => {
  const { page, errors } = await wear(t, 'immersive-vr');
  await shot(page, 'vr');
  assert.ok(Math.abs((await head(page))[2] - 4.8) < 0.05);
  // Over the hint, which must not get in the way of the arc, and down between the racks.
  await aim(page, 'controllers.right', [0.1, 1.3, -0.3], [0.06, 1.1, -1.3]);
  await page.evaluate(() => headset.controllers.right.updateAxes('thumbstick', 0, -1));
  await page.waitForTimeout(500);
  await shot(page, 'vr-arc');
  await page.evaluate(() => headset.controllers.right.updateAxes('thumbstick', 0, 0));
  await page.waitForFunction(() => app.x.input[10] < 4.2, null, { timeout: 5000 });
  // Y belongs to the agent, so only B opens the list.
  const draws = () => page.evaluate(() => app.renderer.stats.triangles);
  const shut = await draws();
  await button(page, 'left', 'y-button');
  await page.waitForTimeout(200);
  assert.ok(Math.abs((await draws()) - shut) < 6000);
  await button(page, 'right', 'b-button');
  await page.waitForTimeout(700);
  await shot(page, 'vr-rooms');
  // The fourth of the five buttons: the workshop.
  await aim(page, 'controllers.right', [0.2, 1.3, -0.1], [0, 1.41, -0.6]);
  await page.waitForTimeout(200);
  await shot(page, 'vr-rooms-aim');
  await button(page, 'right', 'trigger');
  await arrive(page, 4.55, -16);
  await page.waitForTimeout(700);
  await shot(page, 'vr-workshop');
  assert.deepEqual(errors, []);
});

test('at the end of the racks the headset\'s menu shows somebody their own worlds', async (t) => {
  const { page, errors } = await wear(t, 'immersive-vr');
  await page.waitForFunction(() => app.menu);
  await aim(page, 'controllers.right', [0.2, 1.3, -0.2], YOURS.map((v, i) => v - HERE[i]));
  await page.waitForTimeout(400);
  await shot(page, 'vr-yours-aim');
  assert.ok(!(await page.evaluate(() => app.menu.open)));
  await button(page, 'right', 'trigger');
  await page.waitForFunction(() => app.menu.open);
  await page.waitForTimeout(700);
  await shot(page, 'vr-yours');
  assert.ok(await page.evaluate(() => Boolean(app.xr) && location.hash === ''));
  assert.deepEqual(errors, []);
});

test('a bare hand points at the map and pinches to go there', async (t) => {
  const { page, errors } = await wear(t, 'immersive-vr');
  await page.evaluate(() => {
    headset.primaryInputMode = 'hand';
    headset.hands.left.position.set(3, 0.9, -3.6);
    // Beside the pool, looking down at the map from a step away.
    headset.position.set(3.6, 1.6, -3.6);
    headset.quaternion.set(-0.24, -0.33, -0.09, 0.91);
  });
  // The headsets' room on the map.
  await aim(page, 'hands.right', [3.8, 1.4, -3.9], [4.62, 0.9, -4.9]);
  await page.waitForTimeout(500);
  await shot(page, 'hand');
  await page.evaluate(() => headset.hands.right.updatePinchValue(1));
  await page.waitForTimeout(120);
  await page.evaluate(() => headset.hands.right.updatePinchValue(0));
  await arrive(page, 7.9, 3.1);
  await page.waitForTimeout(600);
  await shot(page, 'hand-there');
  assert.deepEqual(errors, []);
});

test('a small world opens in the headset, and the session goes on', async (t) => {
  const { page, errors } = await wear(t, 'immersive-vr');
  await aim(page, 'controllers.right', [0.2, 1.5, -0.3], GAME.map((v, i) => v - HERE[i]));
  await page.waitForTimeout(300);
  await shot(page, 'vr-game-aim');
  await button(page, 'right', 'trigger');
  await page.waitForFunction((id) => location.pathname.endsWith(`/demos/${id}/`) && app.x && app.base.endsWith(`/demos/${id}/`), newest);
  await page.waitForTimeout(500);
  // Still in the headset, once the new page's own code has loaded.
  await page.waitForFunction(() => document.querySelector('blood-xr').app?.session, null, { timeout: 8000 });
  assert.deepEqual(errors, []);
});

for (const [name, additive] of [['ar', false], ['glass', true]]) {
  test(`the building is a model on a table in a real room (${name})`, async (t) => {
    const { page, errors } = await wear(t, 'immersive-ar', additive);
    await aim(page, 'controllers.right', [0.3, 1.6, -0.6], [0.3, 1.1, -1.16]);
    await page.waitForTimeout(400);
    await button(page, 'right', 'trigger');
    await page.waitForTimeout(400);
    await shot(page, name);
    const [x, , z] = await head(page);
    assert.ok(Math.hypot(x, z) < 0.01, 'the visitor was not moved');
    assert.ok((await page.evaluate(() => app.renderer.stats.draws)) > 10);
    assert.deepEqual(errors, []);
  });
}
