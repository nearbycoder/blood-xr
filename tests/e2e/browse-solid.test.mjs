// In a world with physics, a thing out of a page falls from the hand, and can be picked up and thrown.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import test, { after, before } from 'node:test';
import { findChrome } from '../../tools/live/browse/chrome.mjs';
import { startSite } from '../fakes/site.mjs';
import { spot, startWorld, until, wait } from './browse-kit.mjs';

const skip = findChrome() ? false : 'Google Chrome is not installed';
let site, w, page;
before(async () => {
  if (skip) return;
  site = await startSite();
  w = await startWorld({ site, experience: 'playground' });
  ({ page } = w);
});
after(async () => { await w?.close(); site?.close(); });

const pear = () => page.evaluate(async () => (await app.live.command({ op: 'list', name: 'pear', limit: 20 })).reply.entities.find((e) => e.mesh.includes('figure:')));

test('it falls from the hand to the ground, and is thrown', { skip }, async () => {
  await page.evaluate((u) => app.live.browse.show(u), `${site.url}/`);
  await until(() => page.evaluate((u) => app.live.browse.page.address === u && !app.live.browse.page.loading, `${site.url}/`), 'the page');
  await page.evaluate((to) => me.aim('right', to), spot(100, 100));
  await until(() => page.evaluate(() => app.live.browse.under?.kind === 'picture'), 'the picture is under it');
  await page.evaluate(async () => {
    headset.controllers.right.updateButtonValue('squeeze', 1);
    await me.frames(20);
    await me.aim('right', [0.8, 1.2, -0.8]);
    await me.frames(30);
    headset.controllers.right.updateButtonValue('squeeze', 0);
  });
  const lying = await until(async () => {
    const one = await pear(), y = one?.position[1];
    await wait(150);
    return y < 0.3 && Math.abs((await pear()).position[1] - y) < 0.001 && one;
  }, 'it lies on the ground');
  assert.ok(lying.position[1] > 0, `not in the ground: ${lying.position}`);

  await page.evaluate(() => app.live.browse.close());
  await page.evaluate((to) => me.aim('right', to), lying.position);
  const from = await page.evaluate(async () => {
    headset.controllers.right.updateButtonValue('squeeze', 1);
    await me.frames(40);
    await me.aim('right', [0.6, 1.4, -1.6]);
    await me.frames(30);
    return 1;
  });
  assert.equal(from, 1);
  const up = await pear();
  assert.ok(up.position[1] > lying.position[1] + 0.3, `lifted: ${up.position}`);
  await w.shot(join(import.meta.dirname, '../../dist/shots/browser-solid.png'));
  await page.evaluate(() => { headset.controllers.right.updateButtonValue('squeeze', 0); });
  await until(async () => (await pear()).position[1] < 0.3, 'it is down again');
  assert.deepEqual(w.errors.filter((e) => !/401|data:,/.test(e)), []);
});

test('in a world of their own it lies where it fell, also when that world is opened again', { skip }, async (t) => {
  const own = await startWorld({ experience: 'blank' }), { page } = own;
  t.after(own.close);
  const at = () => page.evaluate(async () => (await app.live.command({ op: 'list', name: 'melon', limit: 5 })).reply.entities[0]);
  await page.evaluate(async () => {
    await (await app.worlds()).make({ name: 'Yard' });
    await app.live.command({ op: 'model', name: 'melon', position: [0.3, 1.1, -1.2], parts: { it: { ball: 0.3 } } });
  });
  await until(async () => (await at())?.position, 'it is made');
  await page.waitForFunction(() => document.querySelector('blood-xr').app.xr && app.x.input[3] === 1);
  // Thrown to the side, it falls, rolls and stops.
  await page.evaluate(async () => {
    me.watch();
    me.put('right', [0.3, 1.2, -0.3]);
    await me.aim('right', [0.3, 1.1, -1.2]);
    headset.controllers.right.updateButtonValue('squeeze', 1);
    await me.frames(20);
    for (let i = 1; i <= 12; i++) { await me.aim('right', [0.3 + i * 0.05, 1.1, -1.2]); await me.frames(1); }
    headset.controllers.right.updateButtonValue('squeeze', 0);
    await me.frames(5);
  });
  let last;
  const lies = await until(async () => {
    const { position } = await at(), still = last && Math.hypot(...position.map((v, i) => v - last[i])) < 0.0005;
    last = position;
    await wait(250);
    return still && position[1] < 0.2 && position;
  }, 'it lies still');
  assert.ok(Math.abs(lies[1] - 0.15) < 0.02 && Math.abs(lies[0] - 0.3) > 0.5, `on the ground, to the side: ${lies}`);
  // A plain ball has weight there too, without anybody saying so, and a sign on a wall hasn't.
  const others = await page.evaluate(async () => {
    const run = (r) => app.live.command(r).then(({ reply }) => { if (!reply.ok) throw new Error(reply.error); return reply; });
    await run({ op: 'spawn', shape: 'sphere', position: [0.15, 0.9, -1.2], size: 0.24, color: '#e8a060', name: 'peach' });
    await run({ op: 'spawn', shape: 'box', position: [0.7, 0.9, -2.2], size: [1.4, 0.5, 0.03], color: '#3f8f88', name: 'sign', solid: 'no' });
    me.put('right', [0.15, 1.2, -0.3]);
    await me.aim('right', [0.15, 0.9, -1.2]);
    headset.controllers.right.updateButtonValue('squeeze', 1);
    await me.frames(10);
    headset.controllers.right.updateButtonValue('squeeze', 0);
    await me.frames(120);
    const where = {};
    for (const name of ['peach', 'sign']) where[name] = (await run({ op: 'list', name, limit: 5 })).entities[0].position;
    // From above and behind, where all of them are in view.
    headset.position.set(0.6, 1.5, 0.3);
    headset.quaternion.set(-0.25, 0, 0, 0.968);
    await me.frames(10);
    return where;
  });
  assert.ok(Math.abs(others.peach[1] - 0.12) < 0.02, `it fell when it was let go: ${others.peach}`);
  assert.deepEqual(others.sign, [0.7, 0.9, -2.2]);
  await own.shot(join(import.meta.dirname, '../../dist/shots/browser-blank-solid.png'));
  await wait(1500);
  await page.reload();
  await page.waitForFunction(() => window.app?.live?.state.connected && app.world?.name === 'Yard', null, { timeout: 60_000 });
  const again = await until(async () => (await at())?.position, 'it is there again');
  assert.ok(Math.hypot(...again.map((v, i) => v - lies[i])) < 0.002, `${again} is not ${lies}`);
  assert.deepEqual(own.errors.filter((e) => !/401|data:,/.test(e)), []);
});
