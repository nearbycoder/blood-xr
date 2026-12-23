// A thing from a page becomes a whole one where it stands, once the person has agreed to what that needs.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test, { after, before } from 'node:test';
import { findChrome } from '../../tools/live/browse/chrome.mjs';
import { startSite } from '../fakes/site.mjs';
import { spot, startWorld, until, wait } from './browse-kit.mjs';

const skip = findChrome() ? false : 'Google Chrome is not installed';
let site, w, page, bridge;
before(async () => {
  if (skip) return;
  site = await startSite();
  w = await startWorld({ site, shapes: { allowed: false } });
  ({ page, bridge } = w);
});
after(async () => { await w?.close(); site?.close(); });

const things = () => page.evaluate(async () => (await app.live.command({ op: 'list', name: '', limit: 100 })).reply.entities.filter((e) => e.mesh?.includes('figure:') && e.shown));
const size = (e) => page.evaluate((id) => JSON.parse(app.x.command(JSON.stringify({ op: 'outline', entity: id }))), e.id);
const pull = async (to) => {
  const before = (await things()).length;
  await page.evaluate((u) => app.live.browse.show(u), `${site.url}/`);
  await until(() => page.evaluate((u) => app.live.browse.page.address === u && !app.live.browse.page.loading, `${site.url}/`), 'the page');
  await page.evaluate((at) => me.aim('right', at), spot(100, 100));
  await until(() => page.evaluate(() => app.live.browse.under?.kind === 'picture'), 'the picture is under it');
  await page.evaluate(async (at) => {
    headset.controllers.right.updateButtonValue('squeeze', 1);
    await me.frames(20);
    await me.aim('right', at);
    await me.frames(30);
    headset.controllers.right.updateButtonValue('squeeze', 0);
  }, to);
  return until(async () => { const all = await things(); return all.length > before && await page.evaluate(() => app.live.browse.idle) ? all.at(-1) : null; }, 'it stands');
};

test('the first thing brings the question, and nothing changes until it is answered', { skip }, async () => {
  assert.equal(await page.evaluate(() => app.live.state.shapes.state), 'ask');
  const pear = await pull([0.8, 1.2, -0.8]);
  const ask = await until(() => page.evaluate(() => app.live.state.ask), 'the question');
  assert.match(ask.text, /1\.7 GB/);
  await wait(300);
  assert.equal(await page.evaluate(() => app.live.log?.lines?.length >= 0 && app.live.state.shapes.state), 'ask');
  await page.evaluate(() => { app.live.browse.close(); });
  await w.shot(join(import.meta.dirname, '../../dist/shots/browser-whole-question.png'));
  const flat = await size(pear);
  // An agent's own answers are to its own questions: this one is not the agent's.
  await page.evaluate(() => app.live.decide(true));
  await until(() => page.evaluate(() => app.live.state.shapes.state === 'ready'), 'it is ready');
  const whole = await until(async () => { const now = await size(pear); return JSON.stringify(now) !== JSON.stringify(flat) ? now : null; }, 'it changed where it stands');
  const [same] = await things();
  assert.deepEqual([same.id, same.position, same.scale, same.name], [pear.id, pear.position, pear.scale, pear.name]);
  assert.ok(JSON.stringify(whole) !== JSON.stringify(flat));
  assert.equal(JSON.parse(readFileSync(join(w.home, 'browse.json'), 'utf8')).shapes, true);
});

test('from then on it happens by itself, and one step back takes the whole thing away', { skip }, async () => {
  const folder = (e) => join(w.home, 'plucked', /figure:([\w-]+)/.exec(e.mesh)[1], 'now.figure');
  const pear = await pull([-0.8, 1.2, -0.8]);
  await until(() => readFileSync(folder(pear)).readUInt32LE(4) === 2, 'the file is of triangles');
  assert.equal(await page.evaluate(() => app.live.state.ask), null);
  const count = (await things()).length;
  await page.evaluate(() => app.live.undo());
  assert.equal((await things()).length, count - 1);
  await page.evaluate(() => app.live.undo(true));
  // New code asks for them again, and gets them as they are now.
  const [peer] = bridge.peers;
  await page.evaluate(() => { window.old = app.x; });
  assert.ok((await bridge.ask(peer, 'reload', { build: 'again', url: `/dist/hello.wasm?build=${peer.build}` }, 30_000)).ok);
  await until(() => page.evaluate(() => app.x !== window.old), 'the new code runs');
  await wait(500);
  assert.equal((await things()).length, count);
  await page.evaluate(() => app.live.browse.close());
  await w.shot(join(import.meta.dirname, '../../dist/shots/browser-whole-egg.png'));
  assert.deepEqual(w.errors.filter((e) => !/401|data:,/.test(e)), []);
});
