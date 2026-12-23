// One person, two devices and their own server: a headset and a page, in real Chrome, with the same worlds.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { Bridge } from '../../tools/live/bridge.mjs';
import { openBrowser } from './live-kit.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));
mkdirSync('dist/shots', { recursive: true });

test('what is built in the headset is there on the laptop, and the other way round', { timeout: 180_000 }, async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'bxr-devices-'));
  const start = (port) => Bridge.start({ root, home, port, watch: false, experience: 'hello', voice: 'off' });
  let bridge = await start(0);
  t.after(() => { bridge.close(); rmSync(home, { recursive: true, force: true }); });
  const errors = [];
  const running = (page) => page.waitForFunction(() => window.app?.frames > 20 && !app.renderer.stats.compiling, null, { timeout: 60_000 });
  const device = async (headset) => {
    const browser = await openBrowser({ headset });
    t.after(browser.close);
    const page = await browser.tab.newPage();
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`${bridge.addresses[0]}/demos/hello/#pair=${bridge.pairing.link()}`);
    await running(page);
    return page;
  };
  const [quest, laptop] = [await device(true), await device(false)];
  const add = (page, what) => page.evaluate(async (what) => {
    await app.edit(true);
    for (const arg of what) { app.x.edit({ do: 'add', arg }); await new Promise(requestAnimationFrame); }
    await app.edit(false);
  }, what);
  const here = (page) => page.evaluate(() => ({ name: app.world?.name ?? null, changes: app.changes }));
  const names = (page) => page.evaluate(async () => { const w = await app.worlds(); await w.shelf.sync(true); return (await w.list()).map((w) => w.name).sort(); });
  const comesBack = (page) => page.evaluate(() => { document.dispatchEvent(new Event('visibilitychange')); });
  // What happens by itself in the seconds after a change, and at once when a page is put away.
  const pushed = (page) => page.evaluate(async () => { (await app.editor()).settle(); await app.world.flush(); await (await app.worlds()).shelf.sync(true); });
  const has = (page, name, changes) => page.waitForFunction(([name, changes]) => window.app?.world?.name === name && app.changes === changes && app.frames > 5, [name, changes], { timeout: 15_000 }).catch(async (error) => {
    throw new Error(`It isn't "${name}" with ${changes}, but ${JSON.stringify([await here(page), await names(page), errors])}.`, { cause: error });
  });

  await quest.locator('blood-xr .enter[data-mode=vr]').click();
  await quest.waitForFunction(() => app.xr);
  await quest.evaluate(async () => { window.session = app.session; await (await app.worlds()).make({ name: 'Harbour' }); });
  await add(quest, ['sphere', 'box', 'cone']);
  await has(quest, 'Harbour', 3);
  // By itself, without anybody saving.
  for (let n = 0; n < 60 && !readdirSync(join(home, 'worlds')).length; n++) await quest.waitForTimeout(100);
  await pushed(quest);

  await laptop.locator('blood-xr').getByRole('button', { name: 'Your worlds', exact: true }).click();
  await laptop.locator('blood-xr .open', { hasText: 'Harbour' }).click();
  await has(laptop, 'Harbour', 3);

  // Somebody takes the headset off and looks at the laptop: it is as they left it.
  await add(quest, ['sphere']);
  await has(quest, 'Harbour', 4);
  await pushed(quest);
  await comesBack(laptop);
  await has(laptop, 'Harbour', 4);
  // And back. In the headset nothing jumps: it is told, and opened again when they ask for it.
  await add(laptop, ['box']);
  await pushed(laptop);
  const note = quest.evaluate(() => new Promise((ok) => { app.addEventListener('world', (e) => { if (e.detail.note) ok(e.detail.note); }); }));
  await comesBack(quest);
  assert.match(await note, /Another of your devices/);
  assert.equal((await here(quest)).changes, 4);
  await quest.evaluate(async () => { await (await app.worlds()).open('Harbour'); });
  await has(quest, 'Harbour', 5);
  assert.ok(await quest.evaluate(() => app.session === window.session), 'the session went on');

  // Both at once: the second goes on as a copy.
  await add(quest, ['cone']);
  await pushed(quest);
  await add(laptop, ['sphere', 'sphere']);
  await pushed(laptop);
  await has(laptop, 'Harbour 2', 7);
  assert.equal(await laptop.title(), 'Harbour 2');
  assert.deepEqual([await names(laptop), await names(quest)], [['Harbour', 'Harbour 2'], ['Harbour', 'Harbour 2']]);
  assert.deepEqual(await here(quest), { name: 'Harbour', changes: 6 });

  // The server goes away in the middle of it, and comes back.
  const { port } = bridge;
  bridge.close();
  await add(laptop, ['box']);
  await laptop.evaluate(async () => { (await app.editor()).settle(); await app.world.flush(); });
  assert.deepEqual(await names(laptop), ['Harbour', 'Harbour 2']);
  bridge = await start(port);
  await pushed(laptop);
  // Nobody is that quick, and what was asked half a second ago isn't asked again.
  await quest.waitForTimeout(600);
  await quest.evaluate(async () => { await (await app.worlds()).open('Harbour 2'); });
  await has(quest, 'Harbour 2', 8);

  // A browser that has forgotten everything, opened at the address of a world.
  const address = laptop.url();
  await laptop.goto(`${bridge.addresses[0]}/demos/hello/`);
  await running(laptop);
  await laptop.evaluate(() => new Promise((ok, no) => { const r = indexedDB.deleteDatabase('blood-xr'); r.onsuccess = ok; r.onerror = no; r.onblocked = no; }));
  await laptop.goto(address);
  await has(laptop, 'Harbour 2', 8);

  // Thrown away on one is out of both lists.
  await laptop.evaluate(async () => { const w = await app.worlds(); await w.shelf.remove((await w.find('Harbour')).id); });
  assert.deepEqual(await names(quest), ['Harbour 2']);
  await laptop.screenshot({ path: 'dist/shots/worlds-devices.png' });
  assert.deepEqual(errors, []);
});
