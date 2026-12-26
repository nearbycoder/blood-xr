import assert from 'node:assert/strict';
import test from 'node:test';
import { wait } from './browser.mjs';
import { ask, haste, onPage, press, saved, until, visit } from './play-kit.mjs';

test('the saved plain and a jump medal survive a chain reaction and a change of vehicle', async (t) => {
  const { page, errors, close } = await visit('playground');
  t.after(close);
  const click = (name) => page.getByRole('button', { name, exact: true }).click();
  const things = () => ask(page, 'things');
  const reload = async () => {
    await page.reload();
    await page.waitForFunction(() => window.app?.frames > 20);
    await until(async () => {
      const list = await things();
      const shapes = Number(list.match(/(\d+) of 900 solid shapes/)?.[1]);
      return (list.match(/powder barrel/g) ?? []).length === 80 && shapes > 160;
    }, 'both groups of barrels have grown');
  };
  await ask(page, 'world', { remove: 'all', blaster: true });
  await ask(page, 'build', { from: 'crane', name: 'Beacon', at: [20, -24], turn: 0 });
  await ask(page, 'build', { from: 'kart', name: 'Clover', at: [-6, 1], turn: -30 });
  await ask(page, 'build', { from: 'helicopter', name: 'Skipper', at: [9, 3], turn: 35 });
  for (const z of [-15, -31]) await ask(page, 'build', { from: 'powder barrel', count: 40, at: [0, z] });
  await until(async () => (await saved(page, '@playground'))?.includes('powder barrel'), 'the plain is saved');
  const plain = await saved(page, '@playground');
  const barrels = JSON.parse(plain).things.filter((q) => q.b.name === 'powder barrel');
  assert.equal(barrels.length, 80);

  await haste(page, 1.5);
  await click('Take something');
  await click('Big jump');
  await until(async () => /comet hopper .*they ride it/.test(await things()), 'in the roadster');
  await page.keyboard.down('w');
  await until(async () => (await saved(page, 'playground.medals'))?.includes('Big jump'), 'a medal is earned');
  await page.keyboard.up('w');
  const medal = await saved(page, 'playground.medals');
  await click('Take something');
  await click('Stop playing');
  await until(async () => /Beacon/.test(await things()), 'back on the custom plain');
  await reload();
  assert.equal(await saved(page, '@playground'), plain);
  assert.ok(Number((await things()).match(/(\d+) of 900 solid shapes/)[1]) <= 900);
  const [x, , z] = barrels.reduce((a, b) => a.at[2] > b.at[2] ? a : b).at;
  await press(page, await onPage(page, [x, 0.52, z]));
  await until(async () => ((await things()).match(/powder barrel/g) ?? []).length < 80, 'the front barrel explodes');
  await ask(page, 'world', { ride: 'Clover' });
  await until(async () => /Clover [^;]+they ride it/.test(await things()), 'in the kart');
  await click('View');
  await ask(page, 'world', { ride: 'Skipper' });
  await until(async () => /Skipper [^;]+they ride it/.test(await things()), 'in the helicopter');
  await until(async () => !(await things()).includes('powder barrel'), 'the chain reaches the second group');
  assert.equal((await things()).match(/they ride it/g).length, 1);
  // Allow a mistakenly scheduled save to reach storage.
  await page.waitForTimeout(wait(1800));
  await reload();
  assert.equal(await saved(page, '@playground'), plain);
  assert.equal((await things()).match(/powder barrel/g).length, 80);
  assert.equal(await saved(page, 'playground.medals'), medal);
  assert.match(await ask(page, 'play'), /Big jump: [\d.]+ m, (Bronze|Silver|Gold)/);
  assert.deepEqual(errors, []);
});
