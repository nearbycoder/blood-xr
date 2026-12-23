// "Change things": anybody, in any world, by hand. What they change is theirs alone and is there next time.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import test, { after, before } from 'node:test';
import { Experience } from '../../host/core.js';
import { build } from '../../tools/build.mjs';
import { open } from './browser.mjs';
import { person } from './live-panel-kit.mjs';

const KINDS = ['wasm', 'edit.wasm'];
// Parts of this file run side by side, so each has builds of its own.
const mine = `dist/changing-${process.pid}`;
const at = (name, kind) => `${mine}/${name}.${kind}`;
after(() => rmSync(mine, { recursive: true, force: true }));

before(async () => {
  mkdirSync('dist/shots', { recursive: true });
  const all = await Promise.all(KINDS.map((kind) => build('hello', { publish: true, edit: kind === 'edit.wasm', out: at('hello', kind), optimize: false })));
  for (const { ok, diagnostics } of all) assert.ok(ok, diagnostics);
});

const running = (page) => page.setDefaultTimeout(15_000) ?? page.waitForFunction(() => {
  const app = document.querySelector('blood-xr')?.app;
  if (!(app?.frames > 30) || app.renderer.stats.compiling) return false;
  window.app = app;
  return true;
});

/** Opens hello as visitors get it. `asked` lists the builds it fetched. */
async function visit(t, { headset = false, missing = false, script, viewport } = {}) {
  const { page, errors, close } = await open('/assets/icon.svg', { headset, viewport });
  t.after(close);
  const asked = [];
  for (const kind of KINDS) {
    await page.route(`**/dist/hello.${kind}`, (route) => {
      asked.push(kind);
      return missing && kind === 'edit.wasm' ? route.fulfill({ status: 404 }) : route.fulfill({ body: readFileSync(at('hello', kind)), contentType: 'application/wasm' });
    });
  }
  if (headset) await page.addInitScript(person);
  if (script) await page.addInitScript(script);
  errors.length = 0;
  await page.goto(new URL('/demos/hello/index.html', page.url()).href);
  await running(page);
  const again = async () => { await page.reload(); await running(page); };
  return { page, errors, asked, again, shot: (name) => page.screenshot({ path: `dist/shots/edit-${name}.png` }) };
}

const state = (page) => page.evaluate(() => ({ ...app.edit && app.x.changeable ? app.x.edit({}) : {}, editing: app.editing, changes: app.changes }));
const cube = (page, id = '1:2') => page.evaluate((id) => JSON.parse(app.x.command(JSON.stringify({ op: 'get', entity: id }))).entities[0], id);
const kept = (page) => page.evaluate(() => localStorage.getItem('bxr-changes:/dist/hello.wasm'));
const change = async (page) => {
  await page.locator('blood-xr .change').click();
  await page.waitForFunction(() => app.editing);
  // The world runs on for half a second, to put away what it draws in the hands.
  await page.waitForTimeout(700);
};
const press = async (page, x, y) => { await page.mouse.move(x, y); await page.waitForTimeout(60); await page.mouse.down(); await page.waitForTimeout(80); await page.mouse.up(); await page.waitForTimeout(80); };
/** Long enough for a change to count as harmless and be kept. */
const settle = (page) => page.waitForTimeout(900);

test('with a mouse: choose, colour, drag, undo, and find it so next time', { timeout: 60_000 }, async (t) => {
  const { page, errors, asked, again, shot } = await visit(t);
  assert.deepEqual(asked, ['wasm'], 'a visitor who changes nothing fetches nothing more');
  const before = await page.evaluate(() => app.frames);
  await change(page);
  assert.deepEqual(asked, ['wasm', 'edit.wasm']);
  assert.ok(await page.evaluate(() => app.frames) > before, 'the same app goes on');

  await press(page, 640, 420);
  assert.equal((await state(page)).chosen.id, '1:2');
  await shot('chosen');
  await page.locator('blood-xr button[title=Blue]').click();
  const blue = (await cube(page)).color;
  assert.match(blue, /^#[0-4]...[c-f]/);

  await page.mouse.move(640, 420);
  await page.mouse.down();
  await page.mouse.move(790, 440, { steps: 8 });
  await page.waitForTimeout(80);
  await page.mouse.up();
  const moved = (await cube(page)).position;
  assert.ok(moved[0] > 0.3, `it went to ${moved}`);
  // Keys do what buttons do.
  await page.keyboard.press('=');
  assert.ok((await cube(page)).scale[0] > 1.2);
  await page.keyboard.press('ControlOrMeta+z');
  assert.equal((await cube(page)).scale[0], 1);
  await settle(page);
  await shot('moved');
  assert.equal((await state(page)).changes, 1);

  await again();
  assert.deepEqual(asked, ['wasm', 'edit.wasm', 'edit.wasm'], 'next time it opens as the build that holds them');
  assert.deepEqual([(await cube(page)).color, (await cube(page)).position], [blue, moved]);
  assert.equal(await page.evaluate(() => app.editing), false);
  await shot('next-time');

  // Everything back takes two presses, and then this browser remembers nothing.
  await change(page);
  const everything = page.locator('blood-xr button', { hasText: 'Put everything back' });
  await everything.click();
  assert.equal((await state(page)).count, 1);
  await everything.click();
  assert.deepEqual((await cube(page)).position, [0, 1.4, -2]);
  await settle(page);
  assert.equal(await kept(page), null);
  await page.keyboard.press('Escape');
  assert.equal(await page.evaluate(() => app.editing), false);
  await again();
  assert.equal(asked.at(-1), 'wasm');
  assert.deepEqual(errors, []);
});

test('the bar has everything: finishes, copies, new things, the sky, and deleting', { timeout: 60_000 }, async (t) => {
  const { page, errors, again, shot } = await visit(t);
  await change(page);
  await shot('nothing-chosen');
  const button = (name) => page.locator('blood-xr').getByRole('button', { name, exact: true });
  await button('Ball').click();
  await button('Gold').click();
  await button('Metal').click();
  await button('Bigger').click();
  await shot('added');
  await button('Copy').click();
  await button('Glowing').click();
  await button('Back to things').click();
  await press(page, 990, 440);
  assert.ok((await state(page)).chosen);
  await button('Delete').click();
  assert.equal((await state(page)).chosen, undefined);
  await button('Sky and light').click();
  await button('Purple').click();
  await button('More fog').click();
  await shot('sky');
  await button('Done').click();
  await settle(page);
  assert.equal((await state(page)).changes, 4, 'two new things, one gone, and the sky');
  await again();
  assert.equal((await state(page)).changes, 4);
  await shot('all-next-time');
  assert.deepEqual(errors, []);
});

test('on a phone the tools are at the bottom, and a finger does it', { timeout: 60_000 }, async (t) => {
  const { page, errors, shot } = await visit(t, { viewport: { width: 390, height: 780 } });
  await change(page);
  await press(page, 195, 415);
  assert.ok((await state(page)).chosen);
  await shot('phone');
  const { bottom, left, right } = await page.evaluate(() => document.querySelector('blood-xr').shadowRoot.querySelector('[part=edit]').getBoundingClientRect().toJSON());
  assert.ok(left >= 0 && right <= 390 && bottom <= 780);
  assert.deepEqual(errors, []);
});

/** Goes into the headset with a controller, or a bare hand, on each side. */
async function inside(page, input) {
  await page.evaluate((input) => { headset.primaryInputMode = input; }, input);
  await page.locator('blood-xr .enter[data-mode=vr]').click();
  await page.waitForFunction(() => app.xr);
  await page.evaluate(async () => {
    me.watch();
    await me.frames(5);
    me.put('left', [-0.12, 1.0, -0.45]);
    me.put('right', [0.22, 1.15, -0.3]);
    await app.edit(true);
    await new Promise((r) => setTimeout(r, 700));
  });
}

/** Where a colour of the palette is, from its twelve drops as they are drawn. */
const drop = (page, n) => page.evaluate((n) => {
  const { out, draws, inst } = app.x;
  for (let d = 0; d < out[0] * 4; d += 4) {
    const i = draws[d + 2] * 12;
    if (draws[d + 3] === 12 && Math.abs(inst[i + 8] - 0.0115) < 0.004) {
      const v = Array.from(inst.subarray(i + n * 12, i + n * 12 + 8));
      return { pos: v.slice(0, 3), rot: v.slice(4, 8) };
    }
  }
  return null;
}, n);

test('with controllers: point, pull, both hands, and the palette', { timeout: 60_000 }, async (t) => {
  const { page, errors, shot } = await visit(t, { headset: true });
  await inside(page, 'controller');
  await page.evaluate(() => me.aim('right', [0, 1.4, -2]));
  await shot('vr-pointing');
  await page.evaluate(() => me.press('right'));
  assert.equal((await state(page)).chosen.id, '1:2', 'and not the cube that hello draws in the hand');
  await shot('vr-chosen');

  // Hold it, swing the arm, let go.
  await page.evaluate(async () => {
    headset.controllers.right.updateButtonValue('trigger', 1);
    await me.frames(6);
    for (let i = 1; i <= 10; i++) { const p = headset.controllers.right.position; p.set(0.22 + i * 0.03, 1.15, -0.3); await me.frame(); }
    await me.frames(20);
  });
  const pulled = (await cube(page)).position;
  assert.ok(pulled[0] > 0.2 && pulled[0] < 0.4, `it went to ${pulled}`);
  await page.evaluate(async () => {
    headset.controllers.left.updateButtonValue('trigger', 1);
    await me.frames(6);
    for (let i = 1; i <= 10; i++) { headset.controllers.left.position.set(-0.12 - i * 0.05, 1.0, -0.45); await me.frame(); }
    await me.frames(20);
    headset.controllers.left.updateButtonValue('trigger', 0);
    headset.controllers.right.updateButtonValue('trigger', 0);
    await me.frames(6);
  });
  assert.ok((await cube(page)).scale[0] > 1.4);

  await page.evaluate(async () => { me.put('left', [-0.12, 1.0, -0.45]); await me.frames(60); });
  const blue = await drop(page, 6);
  assert.ok(blue, 'the palette is drawn');
  await page.evaluate(async (blue) => { await me.aim('right', blue.pos, [0.15, 1.2, -0.1]); await me.frames(4); }, blue);
  await shot('vr-palette');
  await page.evaluate(() => me.press('right'));
  assert.match((await cube(page)).color, /^#[0-4]...[c-f]/);
  await page.evaluate(() => app.edit(false));
  await page.waitForTimeout(900);
  assert.equal(await page.evaluate(() => app.changes), 1);
  assert.ok(await page.evaluate(() => app.xr !== null), 'the session went on through all of it');
  assert.deepEqual(errors.filter((e) => !/webxr_runtime/.test(e)), []);
});

test('with bare hands: pinch to choose, a fingertip on the palette', { timeout: 60_000 }, async (t) => {
  const { page, errors, shot } = await visit(t, { headset: true });
  await inside(page, 'hand');
  await page.evaluate(() => me.aim('right', [0, 1.4, -2]));
  await page.evaluate(() => me.press('right'));
  assert.equal((await state(page)).chosen?.id, '1:2');
  await page.evaluate(() => me.frames(40));
  await shot('hands-chosen');
  const green = await drop(page, 4);
  assert.ok(green, 'the palette is drawn');
  // In from the front, through the button, and out again.
  await page.evaluate(async (drop) => {
    await me.touch('right', me.at(drop, [0, 0], 0.09));
    await me.touch('right', me.at(drop, [0, 0], -0.006));
    await me.frames(4);
  }, green);
  await shot('hands-palette');
  await page.evaluate(async (drop) => { await me.touch('right', me.at(drop, [0, 0], 0.1)); await me.frames(6); }, green);
  assert.match((await cube(page)).color, /^#[2-6].[7-9a-f]/);
  assert.deepEqual(errors.filter((e) => !/webxr_runtime/.test(e)), []);
});

test('nothing in storage, or missing from the server, stops a world from opening', { timeout: 60_000 }, async (t) => {
  const { page, asked, again } = await visit(t);
  const key = 'bxr-changes:/dist/hello.wasm';
  const notes = () => page.evaluate(() => document.querySelector('blood-xr').shadowRoot.querySelector('[part=edit]')?.shadowRoot.querySelector('p').textContent ?? '');
  for (const text of [
    '', '{', 'null', '{"v":1,"code":"","changes":{"version":1,"things":[7,null,{"thing":{"name":3},"set":"x"},{"thing":{"slot":1e99}}],"added":[{"shape":"<img src=x onerror=alert(1)>"}],"env":{"exposure":{"is":1e300,"was":-1}}}}',
    JSON.stringify({ v: 1, code: '', changes: { version: 99, things: [] } }), 'x'.repeat(600_000),
  ]) {
    await page.evaluate(([key, text]) => localStorage.setItem(key, text), [key, text]);
    await again();
    assert.deepEqual((await cube(page)).position, [0, 1.4, -2], text.slice(0, 60));
  }
  // Twice in a row the page went away while changes were being tried.
  const other = await Experience.load(readFileSync(at('hello', 'edit.wasm')));
  other.command(JSON.stringify({ op: 'set', entity: '1:2', position: [0, 2, -2] }));
  const good = JSON.parse(other.command('{"op":"changes"}')).changes;
  await page.evaluate(([key, text]) => { localStorage.setItem(key, text); localStorage.setItem(`${key}#tries`, '1'); }, [key, JSON.stringify({ v: 1, code: '', changes: good })]);
  await again();
  assert.deepEqual((await cube(page)).position, [0, 2, -2]);
  await page.evaluate((key) => localStorage.setItem(`${key}#tries`, '2'), key);
  // Set again on the way out, as leaving a page in good order clears it.
  await page.evaluate((key) => addEventListener('pagehide', () => localStorage.setItem(`${key}#tries`, '2')), key);
  await again();
  assert.deepEqual((await cube(page)).position, [0, 1.4, -2]);
  assert.match(await notes(), /stopped this world/);
  assert.ok(await kept(page), 'left out, and not thrown away');
  await page.evaluate(() => app.resetChanges());
  assert.equal(await kept(page), null);
  assert.ok(asked.includes('edit.wasm'));
});

test('without the second build, or without storage, a person is told', { timeout: 60_000 }, async (t) => {
  const { page, again } = await visit(t, { missing: true });
  const note = () => page.evaluate(() => document.querySelector('blood-xr').shadowRoot.querySelector('[part=edit]').shadowRoot.querySelector('p').textContent);
  await page.locator('blood-xr .change').click();
  await page.waitForFunction(() => document.querySelector('blood-xr').shadowRoot.querySelector('[part=edit]')?.shadowRoot.querySelector('p').textContent.includes('right now'));
  assert.equal(await page.evaluate(() => app.editing), false);
  const saved = JSON.stringify({ v: 1, code: '', changes: { version: 1, things: [] } });
  await page.evaluate((text) => localStorage.setItem('bxr-changes:/dist/hello.wasm', text), saved);
  await again();
  await page.waitForFunction(() => document.querySelector('blood-xr').shadowRoot.querySelector('[part=edit]'));
  assert.match(await note(), /couldn't be loaded.*still kept/);
  assert.equal(await kept(page), saved);

  const blocked = await visit(t, { script: () => Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('denied', 'SecurityError'); } }) });
  await change(blocked.page);
  await press(blocked.page, 640, 420);
  await blocked.page.locator('blood-xr button[title=Blue]').click();
  await settle(blocked.page);
  assert.match((await blocked.page.evaluate(() => document.querySelector('blood-xr').shadowRoot.querySelector('[part=edit]').shadowRoot.querySelector('p').textContent)), /isn't letting the page keep/);
  assert.match((await cube(blocked.page)).color, /^#[0-4]...[c-f]/);
  assert.deepEqual(blocked.errors, []);
});

test('a world that stops comes back, without the change that stopped it', { timeout: 60_000 }, async (t) => {
  const { page, again } = await visit(t);
  const stop = () => page.evaluate(async () => {
    const { x } = app;
    x.frame = () => { throw new WebAssembly.RuntimeError('unreachable'); };
    while (app.x === x) await new Promise((r) => setTimeout(r, 5));
  });
  await change(page);
  await press(page, 640, 420);
  await page.locator('blood-xr button[title=Blue]').click();
  await page.waitForTimeout(2500);
  const blue = (await cube(page)).color;
  await page.locator('blood-xr button[title=Gold]').click();
  await stop();
  assert.equal((await cube(page)).color, blue, 'gold hadn\'t proved harmless');
  assert.equal(await page.evaluate(() => app.error), null);
  await again();
  assert.equal((await cube(page)).color, blue);
  // Now it stops soon after its changes went in, so they are what is left out.
  await stop();
  assert.notEqual((await cube(page)).color, blue);
});

for (const name of readdirSync('demos').filter((d) => existsSync(`demos/${d}/package.blood`))) {
  test(`${name}: things in it can be changed, and are when it opens again`, { timeout: 60_000 }, async (t) => {
    // The bench measures, on a page of its own without tools. As a world it is like any other.
    const bench = name === 'bench-world';
    const { page, errors, close } = await open(`/demos/${bench ? 'hello' : name}/index.html`);
    t.after(close);
    if (bench) await page.evaluate(() => { document.querySelector('blood-xr').src = '../../dist/bench-world.wasm'; });
    await running(page);
    await page.evaluate(() => { document.activeElement?.blur(); });
    await change(page);
    await page.screenshot({ path: `dist/shots/edit-world-${name}.png` });
    // Whatever is in the middle, then something of one's own.
    await press(page, 700, 400);
    const button = (label) => page.locator('blood-xr').getByRole('button', { name: label, exact: true });
    if ((await state(page)).chosen || (await state(page)).sky) await button('Teal').click();
    const middle = (await state(page)).count;
    // Writing, for one, can't be chosen.
    if ((await state(page)).chosen || (await state(page)).sky) await page.keyboard.press('Escape');
    await button('Ball').click();
    await button('Purple').click();
    await button('Bigger').click();
    await page.screenshot({ path: `dist/shots/edit-world-${name}-changed.png` });
    await button('Done').click();
    await settle(page);
    const { changes } = await state(page);
    assert.ok(changes > middle && changes <= 3, `${changes} changes`);
    await page.reload();
    if (bench) await page.evaluate(() => { document.querySelector('blood-xr').src = '../../dist/bench-world.wasm'; });
    await page.waitForFunction((name) => document.querySelector('blood-xr').app?.url.pathname.includes(name), name);
    await running(page);
    await page.waitForTimeout(500);
    assert.equal((await state(page)).changes, changes);
    assert.equal(await page.evaluate(() => app.error), null);
    await page.screenshot({ path: `dist/shots/edit-world-${name}-again.png` });
    // A developer's build has no second one beside it, and asking is how the page finds out.
    assert.deepEqual(errors.filter((e) => !/404/.test(e)), []);
  });
}
