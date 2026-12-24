// Simple behaviour without code, on a published page: given, kept, and there again on the next visit.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import test, { after, before } from 'node:test';
import { build } from '../../tools/build.mjs';
import { open } from './browser.mjs';

const KINDS = ['wasm', 'edit.wasm'];
const mine = `dist/rules-${process.pid}`;
const at = (kind) => `${mine}/hello.${kind}`;
after(() => rmSync(mine, { recursive: true, force: true }));
before(async () => {
  mkdirSync('dist/shots', { recursive: true });
  for (const { ok, diagnostics } of await Promise.all(KINDS.map((kind) => build('hello', { publish: true, edit: kind === 'edit.wasm', out: at(kind), optimize: false })))) assert.ok(ok, diagnostics);
});

const running = (page) => page.waitForFunction(() => {
  const app = document.querySelector('blood-xr')?.app;
  if (!(app?.frames > 20) || app.renderer.stats.compiling) return false;
  window.app = app;
  window.ask = (request) => JSON.parse(app.x.command(JSON.stringify(request)));
  return true;
});
/** Where a thing is drawn this moment, which is not where it rests. */
const drawn = (page, entity) => page.evaluate((entity) => ask({ op: 'outline', entity }).center, entity);
const row = (page, entity) => page.evaluate((entity) => ask({ op: 'get', entity }).entities[0], entity);

test('a gate that opens when it is clicked, on the next visit too, and nothing of that is kept', { timeout: 60_000 }, async (t) => {
  const { page, errors, close } = await open('/assets/icon.svg', {});
  t.after(close);
  page.setDefaultTimeout(15_000);
  for (const kind of KINDS) await page.route(`**/dist/hello.${kind}`, (route) => route.fulfill({ body: readFileSync(at(kind)), contentType: 'application/wasm' }));
  await page.goto(new URL('/demos/hello/', page.url()).href);
  await running(page);
  errors.length = 0;
  const said = await page.evaluate(async () => {
    await app.edit(true);
    const reply = ask([
      { op: 'spawn', shape: 'box', name: 'gate', position: [0, 1.6, -2.2], size: 0.5, color: '#b3121d' },
      { op: 'does', entity: 'gate', rules: [
        { when: 'touched', then: [{ open: { move: [0, 0.4, 0] }, seconds: 0.3 }, { count: 'pushed' }, { sound: 'chime' }, { say: 'Opened {pushed} times', seconds: 0 }] },
        { when: { every: 0.5 }, then: { count: 'ticks' } },
      ] },
    ]);
    await app.edit(false);
    return reply;
  });
  assert.equal(said.ok, true, JSON.stringify(said));
  await page.waitForTimeout(1300);
  await page.reload();
  await running(page);
  await page.waitForFunction(() => ask({ op: 'list', name: 'gate' }).entities.length === 1);

  assert.equal((await drawn(page, 'gate'))[1], 1.6);
  const { x, y, width, height } = await page.locator('blood-xr canvas').first().boundingBox();
  await page.mouse.click(x + width / 2, y + height / 2);
  await page.waitForFunction(() => Math.abs(ask({ op: 'outline', entity: 'gate' }).center[1] - 2) < 0.001);
  await page.waitForFunction(() => ask({ op: 'describe' }).counters.ticks > 0);
  assert.equal(await page.evaluate(() => ask({ op: 'describe' }).counters.pushed), 1);
  // Who asks where it is gets where it rests, and the rules with it.
  const now = await row(page, 'gate');
  assert.deepEqual([now.position[1], now.does.length], [1.6, 2]);
  await page.screenshot({ path: 'dist/shots/rules-open.png' });

  // Played and left: the next visit begins where the first one did.
  await page.waitForTimeout(1300);
  await page.reload();
  await running(page);
  await page.waitForFunction(() => ask({ op: 'list', name: 'gate' }).entities.length === 1);
  assert.equal((await drawn(page, 'gate'))[1], 1.6);
  assert.deepEqual(errors, []);
});
