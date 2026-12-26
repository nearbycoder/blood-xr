// Plays demos/apothecary with the mouse, by touch, in an emulated headset and over a real room.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import test from 'node:test';
import * as abi from '../../host/abi.js';
import { aim, ask, button, enter, frames, onPage, press, saved, until as wait, visit } from './play-kit.mjs';

mkdirSync('dist/shots', { recursive: true });

// Where things stand, in the bench's space, which is the world's on a page.
const MOSS = [-0.36, 1.53, -0.97];
const FROG = [-0.43, 0.95, -0.40];
const COIN = [0.80, 1.51, -0.97];
const BELL = [-0.60, 1.06, -0.43];
const BOOK = [0.86, 1.10, -0.50];
const SOAP = [0.24, 1.27, -0.97];
const HOURGLASS = [-0.665, 0.998, -0.835];
const OVER_POT = [0, 1.36, -0.62];

/** How many things have been found. */
const found = async (page) => { const said = await ask(page, 'found'); return said.startsWith('All') ? 38 : Number.parseInt(said, 10); };

const until = (page, is, what, ms) => wait(is, what, ms);

const small = (page) => page.evaluate(() => { const { out } = window.app.x; return { draws: out[0], triangles: out[10] }; });

function light({ draws, triangles }) {
  assert.ok(draws < 150, `${draws} draw calls`);
  assert.ok(triangles < 300_000, `${triangles} triangles`);
}

test('with the mouse: things clicked into the pot, one carried there, the book, the menu and the bell', { timeout: 110_000 }, async (t) => {
  const { page, errors, close } = await visit('apothecary');
  t.after(close);
  await page.waitForFunction(() => window.app?.frames > 5);
  await page.waitForTimeout(500);
  await page.screenshot({ path: 'dist/shots/apothecary-flat.png' });
  assert.equal(await found(page), 0);
  light(await small(page));

  // Two tufts of moss overgrow the room.
  for (let i = 0; i < 2; i++) {
    const p = await onPage(page, MOSS);
    await page.mouse.move(p.x, p.y);
    await page.mouse.click(p.x, p.y);
    await page.waitForTimeout(2200);
  }
  await until(page, async () => await found(page) >= 1, 'the moss does something');
  await page.waitForTimeout(3500);
  await page.screenshot({ path: 'dist/shots/apothecary-overgrown.png' });
  light(await small(page));

  // The bell clears it all away.
  const bell = await onPage(page, BELL);
  await page.mouse.click(bell.x, bell.y);
  await page.waitForTimeout(1200);

  // Two coins, dragged this time.
  for (let i = 0; i < 2; i++) {
    const a = await onPage(page, COIN);
    const b = await onPage(page, [0, 1.12, -0.62]);
    await page.mouse.move(a.x, a.y);
    await page.waitForTimeout(80);
    await page.mouse.down();
    await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 10 });
    await page.mouse.move(b.x, b.y, { steps: 10 });
    await page.waitForTimeout(900);
    await page.mouse.up();
    await page.waitForTimeout(1600);
  }
  await until(page, async () => await found(page) >= 2, 'the coins do something');
  const known = await found(page);

  // The book comes up to be read, and goes back.
  const book = await onPage(page, BOOK);
  await page.mouse.click(book.x, book.y);
  await page.waitForTimeout(700);
  await page.screenshot({ path: 'dist/shots/apothecary-book.png' });
  await page.mouse.click(20, 20);
  await page.waitForTimeout(500);

  // The menu holds everything still.
  await page.keyboard.press('Escape');
  await page.waitForTimeout(500);
  await page.screenshot({ path: 'dist/shots/apothecary-menu.png' });
  await page.keyboard.press('Escape');

  await page.reload();
  await page.waitForFunction(() => window.app?.frames > 30);
  assert.equal(await found(page), known, 'what was found is remembered');
  assert.deepEqual(errors, []);
});

test('somebody who has found a few things turns the hourglass over, and makes what is ordered', { timeout: 110_000 }, async (t) => {
  const { page, errors, close } = await visit('apothecary');
  t.after(close);
  await page.waitForFunction(() => window.app?.frames > 5);
  const press = async () => { const p = await onPage(page, HOURGLASS); await page.mouse.move(p.x, p.y); await page.waitForTimeout(80); await page.mouse.click(p.x, p.y); await page.waitForTimeout(900); };
  // To begin with there is nobody to sell to.
  await press();
  assert.match(await ask(page, 'shop'), /^Nobody orders/);
  // Six pairs that an earlier visit found: snow, feather, blood, shell, honey and moss, each twice.
  await page.evaluate(() => localStorage.setItem(`bxr:${new URL(window.app.url).pathname}:apothecary.found`, '126'));
  await page.reload();
  await page.waitForFunction(() => window.app?.frames > 30);
  assert.equal(await found(page), 6);
  await press();
  // Asking turns it over too, so it has to have run by then.
  await page.waitForTimeout(2500);
  const said = await ask(page, 'shop');
  const seconds = Number(/(\d+) seconds left, 0 served/.exec(said)?.[1]);
  assert.ok(seconds > 40 && seconds < 59, `the sand runs: ${said}`);
  await page.screenshot({ path: 'dist/shots/apothecary-orders.png' });
  const [, one, other] = /That is (\w+) \+ (\w+)\./.exec(said);
  await ask(page, 'mix', { ingredients: `${one}, ${other}` });
  await until(page, async () => / 1 served/.test(await ask(page, 'shop')), 'the order is served');
  await until(page, async () => await saved(page, 'apothecary.sold') === '1', 'the sale is kept before the shift ends');
  await page.screenshot({ path: 'dist/shots/apothecary-served.png' });
  light(await small(page));
  assert.deepEqual(errors, []);
});

test('the bell still answers a click when the player is the size of a mouse', { timeout: 60_000 }, async (t) => {
  const { page, errors, close } = await visit('apothecary');
  t.after(close);
  const height = () => page.evaluate((at) => window.app.x.input[at + 1], abi.IN_HEAD);
  const normal = await height();
  const whisker = await onPage(page, [-0.82, 1.233, -0.97]);
  await press(page, whisker);
  await press(page, whisker);
  await until(page, async () => await height() < 1.2, 'small on the bench');
  await frames(page, 25);
  await press(page, await onPage(page, BELL));
  await until(page, async () => Math.abs(await height() - normal) < 0.05, 'back to normal size');
  assert.equal(await saved(page, 'apothecary.found'), String(2 ** 13));
  assert.deepEqual(errors, []);
});

test('on a phone the whole bench is in view, and a finger tosses things in', { timeout: 110_000 }, async (t) => {
  const { page, errors, close } = await visit('apothecary', { viewport: { width: 390, height: 780 } });
  t.after(close);
  await page.waitForFunction(() => window.app?.frames > 5);
  await page.waitForTimeout(500);
  await page.screenshot({ path: 'dist/shots/apothecary-phone.png' });
  const wide = [await onPage(page, [-0.95, 1.0, -0.6]), await onPage(page, [0.95, 1.0, -0.6])];
  assert.ok(wide[0].x > -20 && wide[1].x < 410, `the bench reaches from ${wide[0].x} to ${wide[1].x}`);
  const cdp = await page.context().newCDPSession(page);
  const touch = (type, p) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: p ? [p] : [] });
  for (let i = 0; i < 2; i++) {
    await touch('touchStart', await onPage(page, MOSS));
    await page.waitForTimeout(90);
    await touch('touchEnd');
    // Tap the dish a second time before the first tuft lands.
    await frames(page, 4);
  }
  await until(page, async () => await found(page) >= 1, 'the moss does something');
  assert.equal(await saved(page, 'apothecary.found'), String(2 ** 6));
  assert.deepEqual(errors, []);
});

// What an earlier visit found: moss, coins, snow, glowcaps and shells, each twice. None of it has to be poured.
const KNOWN = 2 ** 6 + 2 ** 11 + 2 ** 1 + 2 ** 7 + 2 ** 4;
const AT = { moss: MOSS, coin: COIN, snow: [0.66, 1.25, -0.97], glowcap: [0.36, 1.53, -0.97], shell: [-0.58, 1.53, -0.97] };

async function comeBack(page) {
  await page.waitForFunction(() => window.app?.frames > 5);
  await page.evaluate((n) => localStorage.setItem(`bxr:${new URL(window.app.url).pathname}:apothecary.found`, `${n}`), KNOWN);
  await page.reload();
  await page.waitForFunction(() => window.app?.frames > 30);
  assert.equal(await found(page), 5);
}

/** Which thing is ordered, twice. Asking turns the hourglass over, so it has to be running. */
async function ordered(page) {
  const said = await ask(page, 'shop');
  const seconds = Number(/(\d+) seconds left, 0 served/.exec(said)?.[1]);
  assert.ok(seconds < 59, `the sand runs already: ${said}`);
  const [, one, other] = /That is (\w+) \+ (\w+)\./.exec(said);
  assert.ok(one === other && AT[one], said);
  return AT[one];
}

const served = (page) => until(page, async () => / 1 served/.test(await ask(page, 'shop')), 'the order is served');

test('with a finger: the hourglass turned over, and what is ordered made', { timeout: 110_000 }, async (t) => {
  const { page, errors, close } = await visit('apothecary', { viewport: { width: 390, height: 780 } });
  t.after(close);
  await comeBack(page);
  const cdp = await page.context().newCDPSession(page);
  const tap = async (at) => {
    const p = await onPage(page, at);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [p] });
    await page.waitForTimeout(90);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  };
  await tap(HOURGLASS);
  await page.waitForTimeout(2500);
  const at = await ordered(page);
  await page.screenshot({ path: 'dist/shots/apothecary-phone-orders.png' });
  for (let i = 0; i < 2; i++) { await tap(at); await page.waitForTimeout(2200); }
  await served(page);
  assert.deepEqual(errors, []);
});

/** Moves a bare hand until its fingertips are round `to`, as somebody does who watches them, and closes or
 *  opens them on the way. The emulator's hand would close in one frame, and its fingertips jump aside. */
async function fingers(page, to, closed, ms = 600) {
  await page.evaluate(async ([to, closed, ms, words]) => {
    const h = window.headset.hands.right;
    const was = window.pinched ?? 0;
    const start = performance.now();
    // Joints are told in the room, and the head in the world.
    const { input } = window.app.x;
    const head = window.headset.position;
    const room = [head.x, head.y, head.z].map((v, i) => input[words.head + i] - v);
    const tip = (joint, i) => window.app.x.input[words.hand + joint * words.stride + i] + room[i];
    while (performance.now() < start + ms) {
      const k = Math.min((performance.now() - start) / 400, 1);
      window.pinched = was + ((closed ? 1 : 0) - was) * k;
      h.updatePinchValue(window.pinched);
      const by = to.map((v, i) => (v - (tip(4, i) + tip(9, i)) / 2) * 0.2);
      const far = Math.min(1, 0.03 / Math.hypot(...by));
      h.position.set(h.position.x + by[0] * far, h.position.y + by[1] * far, h.position.z + by[2] * far);
      await new Promise((done) => requestAnimationFrame(done));
    }
  }, [to, closed, ms, { hand: abi.IN_HANDS + abi.HAND_STRIDE + abi.HAND_JOINTS, stride: abi.JOINT_STRIDE, head: abi.IN_HEAD }]);
}

test('with bare hands: the hourglass turned over, what is ordered made, and a walk the size of a mouse', { timeout: 110_000 }, async (t) => {
  const { page, errors, close } = await visit('apothecary', { headset: true });
  t.after(close);
  await comeBack(page);
  await page.evaluate(() => {
    window.headset.primaryInputMode = 'hand';
    window.headset.quaternion.set(-0.2, 0, 0, 0.98);
    window.headset.hands.left.position.set(-0.3, 0.8, 0.1);
    window.headset.hands.right.position.set(0.25, 1.3, -0.25);
  });
  await page.getByRole('button', { name: 'Enter VR' }).click();
  await page.waitForFunction(() => window.app?.session && window.app.frames > 60);
  const take = async (at) => {
    await fingers(page, [at[0], at[1], at[2] + 0.14], false, 900);
    await fingers(page, at, false, 600);
    await fingers(page, at, true, 550);
  };
  await take(HOURGLASS);
  await fingers(page, [-0.4, 1.35, -0.4], false, 2800);
  const at = await ordered(page);
  await page.screenshot({ path: 'dist/shots/apothecary-hands-orders.png' });
  for (let i = 0; i < 2; i++) {
    await take(at);
    await fingers(page, [at[0] * 0.6, 1.42, -0.72], true, 600);
    await fingers(page, OVER_POT, true, 900);
    await fingers(page, OVER_POT, false, 700);
  }
  await served(page);

  // Small, and along the bench by pulling at the air.
  await ask(page, 'tidy');
  await page.waitForTimeout(1200);
  await ask(page, 'wonder', { number: 13 });
  await page.waitForTimeout(2500);
  const stands = () => page.evaluate((at) => [0, 2].map((i) => window.app.x.input[at + i]), abi.IN_HEAD);
  const reach = (z, closed) => page.evaluate(async ([z, closed]) => {
    const h = window.headset.hands.right;
    h.updatePinchValue(closed ? 1 : 0);
    const from = h.position.z;
    for (let k = 0; k < 1; k += 0.04) {
      h.position.set(0.2, 1.3, from + (z - from) * k);
      await new Promise((done) => requestAnimationFrame(done));
    }
  }, [z, closed]);
  const before = await stands();
  await reach(-0.6, false);
  await reach(-0.6, true);
  await reach(-0.15, true);
  await reach(-0.15, false);
  const after = await stands();
  assert.ok(Math.hypot(after[0] - before[0], after[1] - before[1]) > 0.05, `from ${before} to ${after}`);
  await page.screenshot({ path: 'dist/shots/apothecary-hands-mouse.png' });
  assert.deepEqual(errors, []);
});

/** Moves a controller so that its fingers go to `to`, in `ms`, squeezing or not. */
async function reach(page, to, grip, ms = 350, side = 'right') {
  await page.evaluate(async ([to, grip, ms, side]) => {
    const c = window.headset.controllers[side];
    c.quaternion.set(0, 0, 0, 1);
    c.updateButtonValue('squeeze', grip ? 1 : 0);
    const from = [c.position.x, c.position.y, c.position.z];
    const start = performance.now();
    for (let k = 0; k < 1;) {
      await new Promise((done) => setTimeout(done, 8));
      k = Math.min((performance.now() - start) / ms, 1);
      c.position.set(...from.map((v, i) => v + (to[i] - v) * k));
    }
  }, [to, grip, ms, side]);
}

/** From the bench's space to the seated or standing player's room. */
async function toRoom(page) {
  const offset = await page.evaluate((IN) => {
    // The camera's place in the world, less the headset's in the room, is where the room is.
    const { input } = window.app.x;
    const head = window.headset.position;
    const eyes = [0, 1, 2].map((i) => input[IN + i]);
    return [head.x - eyes[0], head.y - eyes[1], head.z - eyes[2]];
  }, abi.IN_HEAD);
  return (at) => at.map((v, i) => v + offset[i]);
}

/** Where the emulated controller must be for its fingers to be at a point of the bench. */
async function handAt(page, [x, y, z]) {
  const room = await toRoom(page);
  return room([x, y + 0.044, z + 0.052]);
}

async function toss(page, from, side = 'right', over = OVER_POT) {
  const go = async (at, grip, ms) => reach(page, await handAt(page, at), grip, ms, side);
  await go([from[0], from[1], from[2] + 0.12], false, 400);
  await go(from, false, 500);
  await go(from, true, 200);
  await go([from[0], Math.max(from[1], 1.36), Math.max(from[2], -0.72)], true, 400);
  await go(over, true, 500);
  await go(over, true, 350);
  await go(over, false, 300);
}

test('both controllers drop moss and a coin into the same brew', { timeout: 110_000 }, async (t) => {
  const { page, errors, close } = await visit('apothecary', { headset: true });
  t.after(close);
  await page.evaluate(() => window.headset.quaternion.set(-0.2, 0, 0, 0.98));
  await page.getByRole('button', { name: 'Enter VR' }).click();
  await page.waitForFunction(() => window.app?.session && window.app.frames > 60);
  await frames(page, 12);
  await Promise.all([
    toss(page, MOSS, 'left', [-0.052, 1.36, -0.62]),
    toss(page, COIN, 'right', [0.052, 1.36, -0.62]),
  ]);
  await until(page, async () => await saved(page, 'apothecary.found') === String(2 ** 27), 'the money shrub');
  light(await small(page));
  assert.deepEqual(errors, []);
});

test('a seated player can point past the other arm to open shop and pull from both shelves', { timeout: 110_000 }, async (t) => {
  const { page, errors, close } = await visit('apothecary', { headset: true, saves: { 'apothecary.found': String(KNOWN), 'apothecary.wishes': '110' } });
  t.after(close);
  await page.evaluate(() => {
    const h = window.headset;
    h.position.set(0, 1.17, 0);
    h.quaternion.set(-0.155, 0, 0, 0.9879);
    h.controllers.left.position.set(-0.23, 0.95, -0.23);
    h.controllers.right.position.set(0.23, 0.95, -0.23);
  });
  await enter(page);
  const room = await toRoom(page);
  const point = (side, from, at) => aim(page, 'controllers.' + side, room(from), room(at));
  const grip = (side, value) => button(page, 'controllers.' + side, value, 'squeeze');
  await point('left', [-0.15, 1.18, -0.28], [-0.05, 1.18, -0.65]);
  await point('right', [0.18, 1.27, -0.21], HOURGLASS);
  await frames(page, 18);
  await grip('right', 1);
  await frames(page, 18);
  await grip('right', 0);
  await point('left', [-0.2, 1.3, -0.25], MOSS);
  await point('right', [0.2, 1.3, -0.27], COIN);
  await frames(page, 22);
  await Promise.all([grip('left', 1), grip('right', 1)]);
  await frames(page, 45);
  await Promise.all(['left', 'right'].map(async (side, i) => {
    const over = await handAt(page, [i ? 0.052 : -0.052, 1.36, -0.62]);
    await reach(page, over, true, 590, side);
  }));
  await frames(page, 16);
  await Promise.all([grip('left', 0), grip('right', 0)]);
  await until(page, async () => await saved(page, 'apothecary.found') === String(KNOWN + 2 ** 27), 'the money shrub while seated');
  // Asking opens a closed shop. The sand must already have been running.
  const order = await ask(page, 'shop');
  const seconds = Number(/(\d+) seconds left, 0 served/.exec(order)?.[1]);
  assert.ok(seconds > 0 && seconds < 60, order);
  light(await small(page));
  assert.deepEqual(errors, []);
});

test('in VR a controller drops two frogs in, and a bottle that is thrown breaks', { timeout: 110_000 }, async (t) => {
  const { page, errors, close } = await visit('apothecary', { headset: true });
  t.after(close);
  await page.evaluate(() => window.headset.quaternion.set(-0.2, 0, 0, 0.98));
  await page.getByRole('button', { name: 'Enter VR' }).click();
  await page.waitForFunction(() => window.app?.session && window.app.frames > 60);
  await page.waitForTimeout(500);
  await page.screenshot({ path: 'dist/shots/apothecary-vr.png' });
  for (let i = 0; i < 2; i++) { await toss(page, FROG); await page.waitForTimeout(900); }
  await until(page, async () => await found(page) >= 1, 'the frogs do something');
  await page.screenshot({ path: 'dist/shots/apothecary-vr-hop.png' });
  // Everything stands still again, and where it belongs.
  await ask(page, 'tidy');
  await page.waitForTimeout(1200);

  await reach(page, await handAt(page, [SOAP[0], SOAP[1], SOAP[2] + 0.12]), false, 400);
  await reach(page, await handAt(page, SOAP), false, 400);
  await reach(page, await handAt(page, SOAP), true, 200);
  await reach(page, await handAt(page, [0.3, 1.5, -0.3]), true, 500);
  await reach(page, await handAt(page, [0.7, 1.6, 0.2]), true, 120);
  await reach(page, await handAt(page, [0.9, 1.6, 0.4]), false, 100);
  await page.waitForTimeout(1500);
  assert.match(await ask(page, 'broken'), /^[1-9]/);

  // As small as a mouse, and back.
  await ask(page, 'wonder', { number: 13 });
  await page.waitForTimeout(2500);
  await page.screenshot({ path: 'dist/shots/apothecary-vr-mouse.png' });
  await ask(page, 'tidy');
  await page.waitForTimeout(1500);
  light(await small(page));
  assert.deepEqual(errors, []);
});

test('in a real room the bench stands on its own floor', { timeout: 110_000 }, async (t) => {
  const { page, errors, close } = await visit('apothecary', { headset: true });
  t.after(close);
  await page.evaluate(() => window.headset.quaternion.set(-0.2, 0, 0, 0.98));
  await page.getByRole('button', { name: 'Enter AR' }).click();
  await page.waitForFunction(() => window.app?.session && window.app.frames > 60);
  await page.waitForTimeout(500);
  await page.screenshot({ path: 'dist/shots/apothecary-ar.png' });
  await ask(page, 'mix', { ingredients: 'soap, soap' });
  await until(page, async () => await found(page) >= 1, 'the soap does something');
  await page.waitForTimeout(2500);
  await page.screenshot({ path: 'dist/shots/apothecary-ar-bubbles.png' });
  assert.deepEqual(errors, []);
});
