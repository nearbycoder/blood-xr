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
