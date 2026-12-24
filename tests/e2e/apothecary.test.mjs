// Plays demos/apothecary with the mouse, by touch, in an emulated headset and over a real room.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import test from 'node:test';
import * as abi from '../../host/abi.js';
import { open } from './browser.mjs';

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

async function visit(options) {
  const it = await open('/demos/apothecary/', options);
  const app = () => Object.defineProperty(window, 'app', { get: () => document.querySelector('blood-xr')?.app, configurable: true });
  await it.page.addInitScript(app);
  await it.page.evaluate(app);
  return it;
}

const onPage = (page, at) => page.evaluate(([p, views]) => {
  const { input } = window.app.x;
  const through = (at, v) => [0, 1, 2, 3].map((r) => [0, 1, 2, 3].reduce((n, c) => n + input[at + c * 4 + r] * v[c], 0));
  const clip = through(views + 16, through(views, [...p, 1]));
  return { x: (clip[0] / clip[3] * 0.5 + 0.5) * innerWidth, y: (0.5 - clip[1] / clip[3] * 0.5) * innerHeight };
}, [at, abi.IN_VIEWS]);

/** Uses one of the experience's own verbs. */
const verb = (page, name, args = {}) => page.evaluate((c) => JSON.parse(window.app.x.command(c)).result, JSON.stringify({ op: 'tool', name, args }));

/** How many things have been found. */
const found = async (page) => { const said = await verb(page, 'found'); return said.startsWith('All') ? 38 : Number.parseInt(said, 10); };

async function until(page, is, what, ms = 25_000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await is()) return;
    await page.waitForTimeout(150);
  }
  assert.fail(`never: ${what}`);
}

const small = (page) => page.evaluate(() => { const { out } = window.app.x; return { draws: out[0], triangles: out[10] }; });

function light({ draws, triangles }) {
  assert.ok(draws < 150, `${draws} draw calls`);
  assert.ok(triangles < 300_000, `${triangles} triangles`);
}

test('with the mouse: things clicked into the pot, one carried there, the book, the menu and the bell', { timeout: 110_000 }, async (t) => {
  const { page, errors, close } = await visit();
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
  const { page, errors, close } = await visit();
  t.after(close);
  await page.waitForFunction(() => window.app?.frames > 5);
  const press = async () => { const p = await onPage(page, HOURGLASS); await page.mouse.move(p.x, p.y); await page.waitForTimeout(80); await page.mouse.click(p.x, p.y); await page.waitForTimeout(900); };
  // To begin with there is nobody to sell to.
  await press();
  assert.match(await verb(page, 'shop'), /^Nobody orders/);
  // Six pairs that an earlier visit found: snow, feather, blood, shell, honey and moss, each twice.
  await page.evaluate(() => localStorage.setItem(`bxr:${new URL(window.app.url).pathname}:apothecary.found`, '126'));
  await page.reload();
  await page.waitForFunction(() => window.app?.frames > 30);
  assert.equal(await found(page), 6);
  await press();
  // Asking turns it over too, so it has to have run by then.
  await page.waitForTimeout(2500);
  const said = await verb(page, 'shop');
  const seconds = Number(/(\d+) seconds left, 0 served/.exec(said)?.[1]);
  assert.ok(seconds > 40 && seconds < 59, `the sand runs: ${said}`);
  await page.screenshot({ path: 'dist/shots/apothecary-orders.png' });
  const [, one, other] = /That is (\w+) \+ (\w+)\./.exec(said);
  await verb(page, 'mix', { ingredients: `${one}, ${other}` });
  await until(page, async () => / 1 served/.test(await verb(page, 'shop')), 'the order is served');
  await page.screenshot({ path: 'dist/shots/apothecary-served.png' });
  light(await small(page));
  assert.deepEqual(errors, []);
});

test('on a phone the whole bench is in view, and a finger tosses things in', { timeout: 110_000 }, async (t) => {
  const { page, errors, close } = await visit({ viewport: { width: 390, height: 780 } });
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
    await page.waitForTimeout(2400);
  }
  await until(page, async () => await found(page) >= 1, 'the moss does something');
  assert.deepEqual(errors, []);
});

/** Moves the right controller so that its fingers go to `to`, in `ms`, squeezing or not. */
async function reach(page, to, grip, ms = 350) {
  await page.evaluate(async ([to, grip, ms]) => {
    const c = window.headset.controllers.right;
    c.quaternion.set(0, 0, 0, 1);
    c.updateButtonValue('squeeze', grip ? 1 : 0);
    const from = [c.position.x, c.position.y, c.position.z];
    const start = performance.now();
    for (let k = 0; k < 1;) {
      await new Promise((done) => setTimeout(done, 8));
      k = Math.min((performance.now() - start) / ms, 1);
      c.position.set(...from.map((v, i) => v + (to[i] - v) * k));
    }
  }, [to, grip, ms]);
}

/** Where the emulated controller must be for its fingers to be at a point of the bench. */
async function handAt(page, at) {
  return page.evaluate(([at, IN]) => {
    // The camera's place in the world, less the headset's in the room, is where the room is.
    const { input } = window.app.x;
    const head = window.headset.position;
    const eyes = [0, 1, 2].map((i) => input[IN + i]);
    return [at[0] - eyes[0] + head.x, at[1] - eyes[1] + head.y + 0.044, at[2] - eyes[2] + head.z + 0.052];
  }, [at, abi.IN_HEAD]);
}

async function toss(page, from) {
  const up = (p, y) => [p[0], y, p[2]];
  const near = await handAt(page, [from[0], from[1], from[2] + 0.12]);
  await reach(page, near, false, 400);
  await reach(page, await handAt(page, from), false, 500);
  await reach(page, await handAt(page, from), true, 200);
  await reach(page, await handAt(page, up(from, 1.36)), true, 400);
  await reach(page, await handAt(page, OVER_POT), true, 500);
  await reach(page, await handAt(page, OVER_POT), true, 350);
  await reach(page, await handAt(page, OVER_POT), false, 300);
}

test('in VR a controller drops two frogs in, and a bottle that is thrown breaks', { timeout: 110_000 }, async (t) => {
  const { page, errors, close } = await visit({ headset: true });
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
  await verb(page, 'tidy');
  await page.waitForTimeout(1200);

  await reach(page, await handAt(page, [SOAP[0], SOAP[1], SOAP[2] + 0.12]), false, 400);
  await reach(page, await handAt(page, SOAP), false, 400);
  await reach(page, await handAt(page, SOAP), true, 200);
  await reach(page, await handAt(page, [0.3, 1.5, -0.3]), true, 500);
  await reach(page, await handAt(page, [0.7, 1.6, 0.2]), true, 120);
  await reach(page, await handAt(page, [0.9, 1.6, 0.4]), false, 100);
  await page.waitForTimeout(1500);
  assert.match(await verb(page, 'broken'), /^[1-9]/);

  // As small as a mouse, and back.
  await verb(page, 'wonder', { number: 13 });
  await page.waitForTimeout(2500);
  await page.screenshot({ path: 'dist/shots/apothecary-vr-mouse.png' });
  await verb(page, 'tidy');
  await page.waitForTimeout(1500);
  light(await small(page));
  assert.deepEqual(errors, []);
});

test('in a real room the bench stands on its own floor', { timeout: 110_000 }, async (t) => {
  const { page, errors, close } = await visit({ headset: true });
  t.after(close);
  await page.evaluate(() => window.headset.quaternion.set(-0.2, 0, 0, 0.98));
  await page.getByRole('button', { name: 'Enter AR' }).click();
  await page.waitForFunction(() => window.app?.session && window.app.frames > 60);
  await page.waitForTimeout(500);
  await page.screenshot({ path: 'dist/shots/apothecary-ar.png' });
  await verb(page, 'mix', { ingredients: 'soap, soap' });
  await until(page, async () => await found(page) >= 1, 'the soap does something');
  await page.waitForTimeout(2500);
  await page.screenshot({ path: 'dist/shots/apothecary-ar-bubbles.png' });
  assert.deepEqual(errors, []);
});
