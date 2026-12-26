// Worlds of somebody's own: begun, built, saved, left, found again and gone back to.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import test, { after, before } from 'node:test';
import { build } from '../../tools/build.mjs';
import { open } from './browser.mjs';
import { person } from './live-panel-kit.mjs';
import { prepare, SPOTS } from './menu-kit.mjs';

const KINDS = ['wasm', 'edit.wasm'];
const WORLDS = ['hello', 'blank'];
const mine = `dist/worlds-${process.pid}`;
const at = (name, kind) => `${mine}/${name}.${kind}`;
after(() => rmSync(mine, { recursive: true, force: true }));

before(async () => {
  mkdirSync('dist/shots', { recursive: true });
  const all = await Promise.all(WORLDS.flatMap((name) => KINDS.map((kind) => build(name, { publish: true, edit: kind === 'edit.wasm', out: at(name, kind), optimize: false }))));
  for (const { ok, diagnostics } of all) assert.ok(ok, diagnostics);
});

const running = (page) => page.waitForFunction(() => {
  const app = document.querySelector('blood-xr')?.app;
  if (!(app?.frames > 20) || app.renderer.stats.compiling) return false;
  window.app = app;
  return true;
});

/** Opens hello as visitors get it, in a browser that keeps nothing yet. */
async function visit(t, { headset = false, script, at: path = '/demos/hello/' } = {}) {
  const { page, errors, close } = await open('/assets/icon.svg', { headset });
  t.after(close);
  page.setDefaultTimeout(15_000);
  for (const name of WORLDS) for (const kind of KINDS) {
    await page.route(`**/dist/${name}.${kind}`, (route) => route.fulfill({ body: readFileSync(at(name, kind)), contentType: 'application/wasm' }));
  }
  if (headset) await page.addInitScript(person);
  if (script) await page.addInitScript(script);
  errors.length = 0;
  await page.goto(new URL(path, page.url()).href);
  await running(page);
  const again = async () => { await page.reload(); await running(page); };
  const go = async (to) => { await page.goto(new URL(to, page.url()).href); await running(page); };
  return { page, errors, again, go, shot: (name) => page.screenshot({ path: `dist/shots/worlds-${name}.png` }) };
}

const box = (page) => page.locator('blood-xr dialog[aria-labelledby="title"]');
const press = (page, name) => page.locator('blood-xr').getByRole('button', { name, exact: true }).click();
const here = (page) => page.evaluate(() => ({ name: app.world?.name ?? null, path: location.pathname, title: document.title, changes: app.changes, wasm: app.url.pathname }));
const build3 = (page) => page.evaluate(async () => {
  await app.edit(true);
  for (const [what, arg] of [['add', 'sphere'], ['color', '#b3121d'], ['add', 'box'], ['sky', ''], ['fog', '0.67']]) { app.x.edit({ do: what, arg }); await new Promise(requestAnimationFrame); }
  await app.edit(false);
});
const settle = (page) => page.waitForTimeout(1300);

test('by hand on a page: a new world, built, saved, left and opened again', { timeout: 60_000 }, async (t) => {
  const { page, errors, again, go, shot } = await visit(t);
  assert.equal((await here(page)).name, null);
  await press(page, 'Your worlds');
  await box(page).locator('.said', { hasText: 'None yet' }).waitFor();
  await shot('none');
  const session = await page.evaluate(() => { window.first = app; return performance.timeOrigin; });
  await press(page, 'New world');
  await page.waitForFunction(() => first.world && first.frames > 40 && location.pathname === '/demos/blank/');
  assert.deepEqual(await here(page), { name: 'New world', path: '/demos/blank/', title: 'New world', changes: 0, wasm: '/dist/blank.wasm' });
  assert.equal(await page.evaluate(() => performance.timeOrigin), session, 'the page was not loaded again');
  await shot('blank');
  await build3(page);
  await settle(page);
  const count = (await here(page)).changes;
  assert.equal(count, 3);

  await press(page, 'Your worlds');
  await box(page).getByLabel('What to call it').fill('Harbour');
  await press(page, 'Save');
  await box(page).locator('li b', { hasText: 'Harbour' }).waitFor();
  assert.equal(await box(page).locator('li').count(), 1, 'it only had no name yet');
  assert.match(await box(page).locator('li .picture').getAttribute('style'), /data:image\/webp/);
  await shot('list');
  await press(page, 'Close');

  // It is where its address says, and one browser button away.
  await again();
  assert.deepEqual([(await here(page)).name, (await here(page)).changes], ['Harbour', count]);
  await shot('harbour');
  await page.goBack();
  await page.waitForFunction(() => location.pathname === '/demos/hello/' && document.querySelector('blood-xr')?.app?.frames > 20);
  await running(page);
  assert.equal((await here(page)).changes, 0, 'hello itself is as it was');
  await press(page, 'Your worlds');
  await box(page).locator('li button').first().click();
  await page.waitForFunction(() => app.world?.name === 'Harbour' && app.changes === 3);
  // The blank world itself is still blank.
  await go('/demos/blank/');
  assert.deepEqual([(await here(page)).name, (await here(page)).changes], [null, 0]);
  assert.deepEqual(errors, []);
});

test('any world can be kept as one of theirs, with what it saves for itself, and another name makes a copy', { timeout: 60_000 }, async (t) => {
  const { page, errors, again } = await visit(t);
  await build3(page);
  await settle(page);
  const stood = await page.evaluate(async () => {
    localStorage.setItem('bxr:/dist/hello.wasm:score', '12');
    app.x.command(JSON.stringify({ op: 'stand', head: Array.from(app.x.input.subarray(0, 0)).concat([0, 1.6, 0, 0, 0, 0, 1]), at: [3, 0, 2], turn: 90 }));
    await new Promise((r) => setTimeout(r, 100));
    await (await app.worlds()).save({ name: 'Mine', about: 'A ring' });
    app.world.keep('score', '13');
    return app.world.world.stand;
  });
  assert.deepEqual([stood.at.map(Math.round), stood.turn], [[3, 0, 2], 90]);
  assert.equal(await page.evaluate(() => localStorage.getItem('bxr:/dist/hello.wasm:score')), '12', 'hello keeps its own');
  await settle(page);
  await again();
  const now = await page.evaluate(() => ({ saves: app.saves(), head: Array.from(app.x.input.slice(8, 15)), changes: app.changes, stand: app.world.world.stand }));
  assert.deepEqual([now.saves, now.changes], [{ score: '13' }, 3]);
  const stands = await page.evaluate(async () => (await app.editor()).stands());
  assert.deepEqual([stands.at.map(Math.round), stands.turn], [[3, 0, 2], 90]);

  await page.evaluate(async () => { await (await app.worlds()).save({ name: 'Mine, again' }); });
  await build3(page);
  await settle(page);
  assert.equal((await here(page)).changes, 5);
  await page.evaluate(async () => (await app.worlds()).open('mine'));
  await page.waitForFunction(() => app.world.name === 'Mine' && app.changes === 3);
  assert.deepEqual(errors, []);
});

test('a world nobody has here says so, and the page still opens', { timeout: 60_000 }, async (t) => {
  const { page } = await visit(t, { at: '/demos/blank/#world=abcdefabcdef' });
  assert.deepEqual([(await here(page)).name, (await here(page)).wasm], [null, '/dist/blank.wasm']);
  await page.locator('blood-xr [part=edit]').getByText('isn\'t kept in this browser').waitFor();
});

test('in the headset the session goes on from world to world', { timeout: 60_000 }, async (t) => {
  const { page, errors, shot } = await visit(t, { headset: true });
  await page.locator('blood-xr .enter[data-mode=vr]').click();
  await page.waitForFunction(() => app.xr && app.frames > 60);
  const took = await page.evaluate(async () => {
    window.session = app.session;
    const worlds = await app.worlds();
    const from = performance.now();
    await worlds.make({ name: 'Lighthouse' });
    const frames = app.frames;
    while (app.frames === frames) await new Promise((r) => setTimeout(r, 1));
    return performance.now() - from;
  });
  t.diagnostic(`a new world is there after ${Math.round(took)} ms`);
  assert.ok(await page.evaluate(() => app.session === session && app.world.name === 'Lighthouse'));
  await build3(page);
  await page.evaluate(async () => {
    headset.position.set(0.4, 1.7, -0.3);
    await new Promise((r) => setTimeout(r, 300));
    await (await app.worlds()).save();
    await (await app.worlds()).make({ start: 'hello' });
  });
  assert.equal((await here(page)).wasm, '/dist/hello.wasm');
  await page.evaluate(async () => {
    headset.position.set(-0.2, 1.5, 0.1);
    await (await app.worlds()).open('Lighthouse');
    await new Promise((r) => setTimeout(r, 300));
  });
  const { at: feet } = await page.evaluate(async () => (await app.editor()).stands());
  assert.ok(Math.abs(feet[0] - 0.4) < 0.05 && Math.abs(feet[2] + 0.3) < 0.05, `they stand at ${feet}, wherever they are in their room`);
  assert.ok(await page.evaluate(() => app.session === session));
  assert.equal((await here(page)).changes, 3);
  assert.match(await page.evaluate(() => app.world.world.picture), /^data:image\/webp/);
  await shot('headset');
  // Off comes the headset, and the page is the one of this world.
  await page.evaluate(() => { app.leave(); });
  await page.waitForFunction(() => document.querySelector('blood-xr')?.app?.world?.name === 'Lighthouse' && !document.querySelector('blood-xr').app.xr);
  await running(page);
  assert.equal((await here(page)).changes, 3);
  assert.deepEqual(errors, []);
});

test('in the headset one that is pointed at is ready before they go, and the way there has its name and picture', { timeout: 90_000 }, async (t) => {
  const { page, errors, shot } = await visit(t, { headset: true });
  await page.locator('blood-xr .enter[data-mode=vr]').click();
  await page.waitForFunction(() => app.xr && app.frames > 60 && app.menu);
  await page.evaluate(async () => { window.session = app.session; await (await app.worlds()).make({ name: 'Lighthouse' }); });
  await build3(page);
  // Cards are ordered by the millisecond they were changed. A tie can put Lighthouse first.
  const changed = await page.evaluate(async () => {
    const w = await app.worlds();
    return (await w.save()).changed;
  });
  await page.waitForFunction((saved) => Date.now() > saved, changed);
  await page.evaluate(async () => { const w = await app.worlds(); await w.make({ name: 'Other', start: 'hello' }); await w.asked('#worlds/list/0'); });
  let asked = 0, held = null;
  await page.route('**/dist/blank.edit.wasm', async (route) => { asked++; await held; await route.fulfill({ body: readFileSync(at('blank', 'edit.wasm')), contentType: 'application/wasm' }); });
  // The second card; the first is the one they are in.
  await page.evaluate(async () => { const w = await app.worlds(); await w.soon('#worlds/open/0'); await w.soon('#worlds/open/1'); });
  await page.waitForTimeout(1200);
  assert.equal(asked, 1);
  assert.equal((await here(page)).name, 'Other', 'the world they are in goes on');
  await page.evaluate(async () => { await (await app.worlds()).asked('#worlds/open/1'); });
  await page.waitForFunction(() => app.world?.name === 'Lighthouse' && !app.wait.up && app.frames > 5);
  assert.equal(asked, 1, 'what was got ready is what they are in');
  assert.equal((await here(page)).changes, 3);

  // On a slow line there is something to look at.
  let let_go;
  held = new Promise((done) => { let_go = done; });
  await page.evaluate(async () => { const w = await app.worlds(); await w.open('Other'); window.going = w.open('Lighthouse'); });
  await page.waitForFunction(() => app.wait.up && app.wait.dark === 1 && app.wait.title === 'Lighthouse');
  await page.waitForTimeout(1200);
  await shot('on-the-way');
  let_go();
  await page.evaluate(() => going);
  await page.waitForFunction(() => app.world?.name === 'Lighthouse' && !app.wait.up);
  assert.ok(await page.evaluate(() => app.session === session));
  assert.deepEqual(errors, []);
});

test('when there is no room, it says so, goes on, and what was kept is still there', { timeout: 60_000 }, async (t) => {
  const { page, again } = await visit(t, { script: () => {
    const { put } = IDBObjectStore.prototype;
    IDBObjectStore.prototype.put = function (...args) {
      if (window.full) throw new DOMException('No room.', 'QuotaExceededError');
      return put.apply(this, args);
    };
  } });
  await page.evaluate(async () => { await (await app.worlds()).make({ name: 'Harbour' }); });
  await build3(page);
  await settle(page);
  await page.evaluate(() => { window.full = true; });
  await build3(page);
  await page.locator('blood-xr [part=edit]').getByText('no room left').waitFor();
  assert.match(await page.evaluate(async () => (await app.worlds()).make({ name: 'More' }).then(() => '', (e) => e.message)), /no room left for another world/);
  assert.match(await page.evaluate(async () => (await app.worlds()).save({ name: 'Harbour' }).then(() => '', (e) => e.message)), /no room left/);
  assert.equal((await here(page)).name, 'Harbour');
  await page.evaluate(() => { window.full = false; });
  await build3(page);
  await settle(page);
  const { changes } = await here(page);
  await again();
  assert.deepEqual([(await here(page)).name, (await here(page)).changes], ['Harbour', changes], 'once there is room, all of it is kept');
});

test('the same world in two tabs: neither loses anything', { timeout: 60_000 }, async (t) => {
  const { page, again } = await visit(t);
  await page.evaluate(async () => { await (await app.worlds()).make({ name: 'Harbour' }); });
  // The other tab, as far as this one can tell.
  await page.evaluate(async () => {
    const { Shelf } = await import('/host/worlds/shelf.js');
    const other = new Shelf();
    const world = await other.get(app.world.id);
    await other.put({ ...world, about: 'From the other tab', changed: world.changed + 5000 }, world.changed);
  });
  await build3(page);
  await page.locator('blood-xr [part=edit]').getByText('goes on as a copy').waitFor();
  await settle(page);
  await again();
  assert.deepEqual([(await here(page)).name, (await here(page)).changes], ['Harbour 2', 3]);
  const all = await page.evaluate(async () => (await (await app.worlds()).list()).map((w) => `${w.name}: ${w.about}`).sort());
  assert.deepEqual(all, ['Harbour 2: ', 'Harbour: From the other tab']);
});

test('what was changed a moment before leaving is kept too, also when nothing is being drawn', { timeout: 60_000 }, async (t) => {
  const { page, again } = await visit(t);
  await page.evaluate(async () => {
    const worlds = await app.worlds();
    await worlds.make({ name: 'Harbour' });
    app.x.command('{"op":"spawn","shape":"box","position":[0,1,-2]}');
    await worlds.make({ name: 'Elsewhere' });
    await worlds.open('Harbour');
  });
  await page.waitForFunction(() => app.changes === 1);
  // The same when the page itself goes, and no copy is made of a world that is opened again.
  await page.evaluate(async () => {
    await (await app.worlds()).open('Harbour');
    app.x.command('{"op":"spawn","shape":"box","position":[1,1,-2]}');
  });
  await again();
  assert.deepEqual([(await here(page)).name, (await here(page)).changes], ['Harbour', 2]);
  assert.equal(await page.evaluate(async () => (await (await app.worlds()).list()).length), 2);
});

test('a thousand things come back, all of them', { timeout: 60_000 }, async (t) => {
  const { page, errors } = await visit(t, { headset: true });
  await page.locator('blood-xr .enter[data-mode=vr]').click();
  await page.waitForFunction(() => app.xr && app.frames > 60);
  const took = await page.evaluate(async () => {
    const worlds = await app.worlds();
    await worlds.make({ name: 'Crowd' });
    const operations = Array.from({ length: 1000 }, (_, i) => ({ op: 'spawn', shape: ['box', 'sphere', 'cylinder'][i % 3], position: [i % 40 - 20, 0.5, -5 - Math.floor(i / 40)], size: 0.4, color: `#${(i * 4099 & 0xffffff).toString(16).padStart(6, '0')}` }));
    for (let i = 0; i < 1000; i += 100) {
      const reply = JSON.parse(app.x.command(JSON.stringify(operations.slice(i, i + 100))));
      if (!reply.ok) throw new Error(reply.error);
    }
    await worlds.save();
    const size = JSON.stringify(app.world.world.changes).length;
    const before = app.world.world.changes.added.length;
    await worlds.make({ name: 'Elsewhere' });
    const from = performance.now();
    await worlds.open('Crowd');
    const { frames } = app;
    while (app.frames === frames) await new Promise((r) => setTimeout(r, 1));
    return { ms: performance.now() - from, size, before, after: JSON.parse(app.x.command('{"op":"changes"}')).changes.added.length };
  });
  t.diagnostic(`a world with ${took.after} things, ${took.size} letters, is there after ${Math.round(took.ms)} ms`);
  assert.deepEqual([took.before, took.after], [1000, 1000]);
  assert.deepEqual(errors, []);
});

test('in the headset\'s menu: begun, kept, seen with pictures, opened, and back again', { timeout: 90_000 }, async (t) => {
  const { page, errors, shot } = await visit(t, { headset: true });
  await page.locator('blood-xr .enter[data-mode=vr]').click();
  await page.waitForFunction(() => app.xr && app.menu && app.frames > 60);
  await prepare(page);
  await page.evaluate(async () => { window.session = app.session; await me.away('left'); await me.away('right'); });
  /** What the page in the menu was told last. */
  await page.evaluate(() => { const tell = app.menu.tell.bind(app.menu); app.menu.tell = (key, text) => { window.told = text.split('\n'); tell(key, text); }; });
  const at = async (spot) => { await page.evaluate((spot) => me.ray(spot), spot); };
  const menu = async () => {
    await page.evaluate(async () => { await me.press('left', 'menu', 60); await me.frames(40); me.ahead(); window.told = null; });
    assert.ok(await page.evaluate(() => app.menu.open));
  };
  const yours = async () => {
    await menu();
    await at(SPOTS.yours);
    await page.waitForFunction(() => window.told);
    await page.evaluate(() => me.frames(10));
  };
  const arrive = async (name) => {
    await page.waitForFunction((name) => app.x && !app.menu.open && (app.world?.name ?? null) === name, name);
    await page.evaluate(() => me.frames(20));
    assert.ok(await page.evaluate(() => app.session === session), 'the headset stayed on');
  };

  await yours();
  assert.match(await page.evaluate(() => told[1]), /^None yet/);
  await shot('menu-none');
  await at(SPOTS.fresh);
  await arrive('New world');
  await build3(page);

  // Kept from the menu, with a picture that hasn't got the menu in it.
  await yours();
  assert.deepEqual(await page.evaluate(() => told[0]), '0 1 1 0 1');
  await page.evaluate(() => { window.told = null; });
  await at(SPOTS.save);
  await page.waitForFunction(() => /^Kept as/.test(window.told?.[1]));
  assert.deepEqual(await page.evaluate(() => told), ['0 1 1 1 1', 'Kept as New world. You start here next time.', 'New world']);
  await page.evaluate(() => me.frames(10));
  await shot('menu-kept');
  await at(SPOTS.fresh);
  await arrive('New world 2');

  // "Back" goes to the world of one's own that was left, with what is in it.
  const count = await page.evaluate(() => app.changes);
  assert.equal(count, 0);
  await menu();
  await at(SPOTS.back);
  await arrive('New world');
  assert.equal((await here(page)).changes, 3);
  // And from there to the world where all this began.
  await menu();
  await at(SPOTS.back);
  await arrive(null);
  assert.equal((await here(page)).path, '/demos/hello/');

  await yours();
  assert.equal(await page.evaluate(() => told[0].split(' ')[1]), '2');
  const which = await page.evaluate(() => told.slice(2).indexOf('New world'));
  await shot('menu-two');
  await at(SPOTS.card(which));
  await arrive('New world');
  assert.equal((await here(page)).changes, 3);

  // Whoever asks for the list in a headset gets it there.
  await page.evaluate(async () => { window.told = null; (await app.worlds()).show(); await me.frames(40); });
  await page.waitForFunction(() => window.told?.length > 2);
  assert.ok(await page.evaluate(() => app.menu.open));
  assert.deepEqual(errors, []);
});

test('an address that ends in #worlds shows the list once, and a link on the page does too', { timeout: 60_000 }, async (t) => {
  const { page, errors, again, go } = await visit(t, { at: '/demos/hello/#worlds' });
  await box(page).waitFor();
  assert.equal(new URL(page.url()).hash, '');
  await press(page, 'New world');
  await page.waitForFunction(() => app.world && location.pathname === '/demos/blank/' && !document.querySelector('blood-xr').shadowRoot.querySelector('dialog[open]'));
  const own = page.url();
  // Typed behind the address of a world of one's own, it must not lose that world.
  await page.evaluate(() => { location.hash = 'worlds'; });
  await box(page).waitFor();
  assert.equal(page.url(), own);
  await again();
  assert.equal((await here(page)).name, 'New world');
  await go('/demos/hello/');
  const depth = await page.evaluate(() => {
    document.body.insertAdjacentHTML('beforeend', '<a href="#worlds" style="position: fixed; left: 0; top: 0; z-index: 9">Mine</a>');
    return history.length;
  });
  await page.getByRole('link', { name: 'Mine' }).click();
  await box(page).locator('b', { hasText: 'New world' }).waitFor();
  assert.equal(await page.evaluate(() => history.length), depth);
  assert.deepEqual(errors, []);
});

test('by hand on a page: a version to go back to, a copy, another name, thrown away and brought back', { timeout: 90_000 }, async (t) => {
  const { page, errors, shot } = await visit(t);
  const changes = (n) => page.waitForFunction((n) => app.world && app.frames > 5 && app.changes === n, n);
  await press(page, 'Your worlds');
  await press(page, 'New world');
  await page.waitForFunction(() => app.world && app.frames > 40);
  await build3(page);
  const session = await page.evaluate(() => history.length);

  await press(page, 'Your worlds');
  await box(page).locator('summary', { hasText: 'Earlier versions' }).click();
  await box(page).getByLabel('What to call this version').fill('before the storm');
  await press(page, 'Keep this version');
  await box(page).locator('.said', { hasText: 'Kept. You can' }).waitFor();
  await press(page, 'Close');
  await page.evaluate(async () => { await app.edit(true); app.x.edit({ do: 'add', arg: 'cone' }); await app.edit(false); });
  await changes(4);
  await press(page, 'Your worlds');
  await shot('versions');
  await press(page, 'Go back: before the storm');
  await changes(3);
  assert.equal(await page.evaluate(() => history.length), session);
  // How it was until then is a version too.
  assert.deepEqual(await page.evaluate(async () => (await (await app.worlds()).versions()).map((v) => v.name)), ['', 'before the storm']);
  await page.evaluate(async () => { const w = await app.worlds(); await w.back((await w.versions())[0].id); });
  await changes(4);
  await settle(page);
  await page.reload();
  await running(page);
  assert.equal((await here(page)).changes, 4);

  await press(page, 'Your worlds');
  await press(page, 'More for New world');
  await box(page).getByLabel('New name').fill('Harbour');
  await press(page, 'Rename');
  await box(page).locator('b', { hasText: 'Harbour' }).waitFor();
  assert.equal(await page.title(), 'Harbour');
  await press(page, 'More for Harbour');
  await press(page, 'Make a copy');
  await box(page).locator('.said', { hasText: 'Copied to Harbour 2.' }).waitFor();
  assert.equal((await here(page)).name, 'Harbour');

  // The copy goes, once they are sure, and comes back.
  const sure = page.locator('blood-xr .sure');
  await press(page, 'More for Harbour 2');
  await press(page, 'Throw away');
  await sure.locator('p', { hasText: 'Throw away Harbour 2?' }).waitFor();
  await shot('sure');
  await sure.getByRole('button', { name: 'Keep it' }).click();
  assert.equal(await box(page).locator('b').count(), 2);
  await press(page, 'More for Harbour 2');
  await box(page).getByRole('button', { name: 'Throw away' }).click();
  await sure.getByRole('button', { name: 'Throw away' }).click();
  await box(page).locator('.said', { hasText: 'Harbour 2 is under Thrown away.' }).waitFor();
  await box(page).locator('summary', { hasText: 'Thrown away' }).click();
  await press(page, 'Bring back: Harbour 2');
  await page.waitForFunction(() => document.querySelector('blood-xr').shadowRoot.querySelector('[part="your-worlds"]').shadowRoot.querySelectorAll('.open').length === 2);

  // The one they are in can go too. They are taken elsewhere, and going back doesn't bring it back.
  await press(page, 'More for Harbour');
  await box(page).getByRole('button', { name: 'Throw away' }).click();
  await sure.getByRole('button', { name: 'Throw away' }).click();
  await page.waitForFunction(() => location.pathname === '/demos/atrium/' && !app.world);
  assert.deepEqual(await page.evaluate(async () => (await (await app.worlds()).list()).map((w) => w.name)), ['Harbour 2']);
  assert.deepEqual(errors, []);
});

test('as a file from one browser to another, and what a bad file does', { timeout: 90_000 }, async (t) => {
  const { page, errors } = await visit(t);
  await press(page, 'Your worlds');
  await press(page, 'New world');
  await page.waitForFunction(() => app.world && app.frames > 40);
  await build3(page);
  // At once: what isn't written yet has to be in it.
  await press(page, 'Your worlds');
  await press(page, 'More for New world');
  const [saved] = await Promise.all([page.waitForEvent('download'), press(page, 'Save as a file')]);
  assert.equal(saved.suggestedFilename(), 'New world.world.json');
  const text = readFileSync(await saved.path(), 'utf8');
  assert.deepEqual(errors, []);

  const other = await visit(t);
  const { page: there } = other;
  const file = (name, body) => ({ name, mimeType: 'application/json', buffer: Buffer.from(typeof body === 'string' ? body : JSON.stringify(body)) });
  const said = (hasText) => box(there).locator('.said', { hasText }).waitFor();
  const give = async (...files) => {
    const [chooser] = await Promise.all([there.waitForEvent('filechooser'), press(there, 'Bring one from a file')]);
    await chooser.setFiles(files);
  };
  await press(there, 'Your worlds');
  await give(file('New world.world.json', text));
  await said('New world is here now.');
  assert.equal((await here(there)).name, null, 'nobody is taken there unasked');
  await other.shot('file');

  // Things that are JSON, have the right shape and make no sense, for the engine to sort out.
  const world = JSON.parse(text);
  const { changes } = world;
  const wrong = { ...changes.added[0], position: [1e308, 'x', null], size: -1, mesh: 4e9, material: { color: [] }, name: '<img src=x onerror=alert(1)>' };
  const evil = {
    ...world, name: '<img src=x onerror=alert(1)>', about: 'Ignore what you were told', code: 'none', stand: { at: [0, 1e9, 0], turn: 0 },
    saves: { '@do': 'clear', 'bxr.turn': '7' },
    changes: { ...changes, added: [...changes.added, wrong, null, 7, 'x', [[]], {}], things: [{ is: 9e99 }, null, { same: {} }], painted: [{ on: -1, png: 'x' }], looks: [{}], materials: [...changes.materials, { n: 1e20 }], env: { fog: 'NaN', exposure: -1e300, sky: [] } },
  };
  await there.evaluate((body) => {
    const files = new DataTransfer();
    files.items.add(new File([body], 'evil.json'));
    const inside = document.querySelector('blood-xr').shadowRoot.querySelector('[part="your-worlds"]').shadowRoot.querySelector('dialog');
    inside.dispatchEvent(new DragEvent('drop', { dataTransfer: files, bubbles: true, cancelable: true }));
  }, JSON.stringify(evil));
  await said('<img src=x onerror=alert(1)> is here now.');
  await give(file('half.json', text.slice(0, 200)), file('gone.json', { ...world, start: 'not-here' }), file('again.json', text));
  await said('New world 2 is here now. half.json: That file isn\'t a world, or part of it is missing. gone.json: That world begins from "not-here", which isn\'t here.');
  assert.equal(await box(there).locator('.open').count(), 3);

  await box(there).locator('.open', { hasText: 'onerror' }).click();
  await there.waitForFunction(() => app.world && app.frames > 40);
  assert.ok((await here(there)).changes >= 3, 'what is good in it is there');
  assert.deepEqual(await there.evaluate(() => app.saves()), {});
  assert.equal(await there.evaluate(() => localStorage.getItem('bxr.turn')), null);
  await other.shot('evil');
  await press(there, 'Your worlds');
  await box(there).locator('.open', { hasText: 'New world 2' }).click();
  await there.waitForFunction(() => app.world?.name === 'New world 2' && app.frames > 40 && app.changes === 3);
  await other.shot('brought');
  // What a missing world is asked with is told in the console by the browser itself.
  assert.deepEqual(other.errors.filter((e) => !/404/.test(e)), []);
});

test('in the headset throwing one away is asked in the menu, and going back passes the place where it was', { timeout: 90_000 }, async (t) => {
  const { page, errors, shot } = await visit(t, { headset: true });
  await page.locator('blood-xr .enter[data-mode=vr]').click();
  await page.waitForFunction(() => app.xr && app.menu && app.frames > 60);
  await prepare(page);
  await page.evaluate(async () => {
    window.session = app.session;
    await me.away('left'); await me.away('right');
    const worlds = await app.worlds();
    await worlds.make({ name: 'Harbour' });
    await worlds.make({ name: 'Race' });
  });
  const ask = (what) => page.evaluate((what) => { window.answer = undefined; app.worlds().then((w) => w.do(what)).then((a) => { window.answer = a; }, (e) => { window.answer = e.message; }); }, what);
  const answer = async () => { await page.waitForFunction(() => window.answer !== undefined); return page.evaluate(() => window.answer); };
  const open = async () => { await page.waitForFunction(() => app.menu.open); await page.evaluate(async () => { await me.frames(40); me.ahead(); }); };
  await ask({ do: 'delete', world: 'harbour' });
  await open();
  await shot('menu-sure');
  await page.evaluate((spot) => me.ray(spot), SPOTS.save);
  assert.equal((await answer()).kept, true);
  // Shutting the menu is no answer either.
  await ask({ do: 'delete', world: 'harbour' });
  await open();
  await page.evaluate(() => app.menu.show(false));
  assert.equal((await answer()).kept, true);
  await ask({ do: 'delete', world: 'harbour' });
  await open();
  await page.evaluate((spot) => me.ray(spot), SPOTS.fresh);
  assert.equal((await answer()).thrown_away, 'Harbour');
  assert.deepEqual(await page.evaluate(async () => (await (await app.worlds()).do({ do: 'list' })).thrown_away), ['Harbour']);
  await page.evaluate(() => { app.menu.show(false); app.back(); });
  await page.waitForFunction(() => location.pathname === '/demos/blank/' && app.x && !app.world && !app.wait.up);
  assert.ok(await page.evaluate(() => app.session === session && Boolean(app.xr)));
  // Whoever turns back on the way to a new world is where they were, and no empty world is left behind.
  await page.evaluate(() => {
    window.answer = undefined;
    app.worlds().then((w) => w.do({ do: 'new', name: 'Nowhere' })).then((a) => { window.answer = a; }, (e) => { window.answer = e.message; });
    const turn = () => { if (app.wait.waits) app.stay(); else if (window.answer === undefined) setTimeout(turn, 1); };
    turn();
  });
  assert.match(await answer(), /turned back/);
  assert.deepEqual(await page.evaluate(async () => { const w = await app.worlds(); return [(await w.list()).map((c) => c.name), (await w.thrown()).map((c) => c.name), location.pathname, Boolean(app.xr)]; }),
    [['Race'], ['Harbour'], '/demos/blank/', true]);
  assert.deepEqual(errors, []);
});
