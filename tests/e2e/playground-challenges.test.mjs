import assert from 'node:assert/strict';
import test from 'node:test';
import { ask, button, enter, haste, saved, until, visit } from './play-kit.mjs';

test('Race borrows a custom circuit, and Stop playing gives the builder the same plain', async (t) => {
  const { page, errors, close } = await visit('playground');
  t.after(close);
  const click = (name) => page.getByRole('button', { name, exact: true }).click();
  const track = await ask(page, 'track', { shape: 'oval' });
  const length = track.match(/track of (\d+ m)/)[1];
  await ask(page, 'build', { from: 'crane', at: [30, -20] });
  await until(async () => (await saved(page, '@playground'))?.includes('crane'), 'the custom plain is saved');
  const before = JSON.parse(await saved(page, '@playground'));
  await click('Race');
  await until(async () => /a race of 6 over 3 laps .*they are 6th/.test(await ask(page, 'things')), 'all six cars line up');
  const lineup = await ask(page, 'things');
  assert.ok(lineup.includes(length));
  assert.doesNotMatch(lineup, /crane/);
  assert.match(await ask(page, 'world', { ride: 'rival 1' }), /own vehicle/);
  await until(async () => /laps is on/.test(await ask(page, 'things')), 'the lights turn green');
  assert.deepEqual(JSON.parse(await saved(page, '@playground')), before);
  await click('Take something');
  await click('Stop playing');
  await until(async () => /crane .*a track/.test(await ask(page, 'things')), 'the crane is back');
  assert.doesNotMatch(await ask(page, 'things'), /they ride it|rival|race of/);
  assert.deepEqual(errors, []);
});

test('in a headset a full throttle jump earns a medal, and a fresh attempt keeps it', async (t) => {
  const { page, errors, close } = await visit('playground', { headset: true });
  t.after(close);
  await page.evaluate(() => { headset.stereoEnabled = false; });
  await enter(page);
  await haste(page, 1.5);
  const jump = () => ask(page, 'play', { name: 'Big jump' });
  await jump();
  await until(async () => /comet hopper .*they ride it/.test(await ask(page, 'things')), 'seated on the runway');
  await button(page, 'controllers.right', 1);
  await until(async () => (await saved(page, 'playground.medals'))?.includes('Big jump'), 'the jump lands');
  await button(page, 'controllers.right', 0);
  const result = await saved(page, 'playground.medals');
  assert.ok(JSON.parse(result)['Big jump'] >= 60);
  assert.match(await ask(page, 'play'), /Big jump: [\d.]+ m, (Bronze|Silver|Gold)/);
  await jump();
  await until(async () => /comet hopper \(\d+\) at \[-?0\.0,-?0\.0,-?0\.0\], they ride it/.test(await ask(page, 'things')), 'back at the start');
  assert.equal(await saved(page, 'playground.medals'), result);
  assert.deepEqual(errors, []);
});
