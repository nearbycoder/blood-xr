// What a person chooses for themselves, and what each choice of picture asks of a headset.
import assert from 'node:assert/strict';
import test from 'node:test';
import * as abi from '../../host/abi.js';
import { createQuality, LEVELS } from '../../host/xr/adapt.js';
import { PROFILES } from '../../host/xr/profiles.js';

/** A page's storage, and a fresh copy of the settings that uses it. */
async function visit(kept = {}) {
  const store = new Map(Object.entries(kept));
  globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)) };
  const { settings, USUAL } = await import(`../../host/settings.js?${Math.random()}`);
  return { settings, store, USUAL };
}

test('choices are kept, and read again by the next page', async () => {
  const { settings, store } = await visit();
  let told = 0;
  settings.addEventListener('change', () => { told++; });
  assert.equal(settings.values[abi.CHOICE_MOVED], 0);
  settings.choose(abi.CHOICE_QUALITY, abi.QUALITY_SMOOTH);
  assert.equal(settings.values[abi.CHOICE_MOVED], 0, 'the picture has nothing to do with moving');
  settings.choose(abi.CHOICE_VOLUME, 0.35);
  settings.choose(abi.CHOICE_TURNING, 2);
  assert.equal(settings.values[abi.CHOICE_MOVED], 1, 'asking for what is usual counts');
  settings.choose(abi.CHOICE_TURNING, 2);
  assert.equal(told, 3);
  const next = await visit(Object.fromEntries(store));
  assert.deepEqual(next.settings.values, settings.values);
  next.settings.reset();
  assert.deepEqual([...next.settings.values], [...new Float32Array(next.USUAL)]);
});

test('turning is smooth until someone chooses otherwise', async () => {
  assert.equal((await visit()).settings.values[abi.CHOICE_TURNING], 2);
});

test('nonsense in a choice or in storage is left out', async () => {
  const { settings, USUAL } = await visit({ 'bxr.choices': '{"volume":"loud","quality":9,"walkSpeed":3,"turning":null}' });
  const expected = new Float32Array(USUAL);
  expected[abi.CHOICE_WALK_SPEED] = 3;
  assert.deepEqual(settings.values, expected);
  settings.choose(99, 1);
  settings.choose(abi.CHOICE_VOLUME, NaN);
  settings.choose(abi.CHOICE_VOLUME, 7);
  assert.deepEqual(settings.values, expected);
  assert.deepEqual((await visit({ 'bxr.choices': 'not JSON' })).settings.values, new Float32Array(USUAL));
});

function headset(profile, rates = [72, 80, 90, 120]) {
  const asked = [];
  const session = { renderState: {}, supportedFrameRates: rates, frameRate: 90, updateTargetFrameRate: async (hz) => { session.frameRate = hz; asked.push(hz); } };
  const renderer = { capabilities: { foveation: true }, foveation: 0, made: [], adjust(to) { this.made.push(to); this.foveation = to.foveation; } };
  return { session, renderer, asked, quality: createQuality({ session, profile, visible: true, refreshHz: 90 }, renderer) };
}

test('a level sets the resolution, samples, foveation and rate, once, and Auto brings back the profile', () => {
  const { renderer, asked, quality } = headset(PROFILES.quest3);
  quality.use(abi.QUALITY_SHARP);
  quality.use(abi.QUALITY_SHARP);
  const { hz, ...sharp } = PROFILES.quest3.levels.sharp;
  assert.deepEqual(renderer.made, [sharp]);
  assert.deepEqual(asked, [hz]);
  // However late the frames are, what the person chose stays.
  const view = { asked: null, recommendedViewportScale: 0.5, requestViewportScale(s) { this.asked = s; } };
  for (let i = 1; i < 400; i++) quality.update(i * 40, { views: [view] });
  assert.equal(view.asked, 1);
  assert.equal(quality.foveation, sharp.foveation);
  assert.ok(Math.abs(quality.fps - 25) < 2, `${quality.fps}`);
  quality.use(abi.QUALITY_AUTO, 80);
  const { scale, foveation, samples } = PROFILES.quest3;
  assert.deepEqual(renderer.made.at(-1), { scale, foveation, samples });
  assert.equal(asked.at(-1), 80, 'and the rate the experience was made for');
});

test('while someone reads, a chosen level keeps the edges sharp enough, and gets them back', () => {
  const { quest2 } = PROFILES;
  const { renderer, quality } = headset(quest2);
  quality.use(abi.QUALITY_SMOOTH);
  assert.equal(renderer.foveation, quest2.levels.smooth.foveation);
  quality.reading = true;
  assert.equal(renderer.foveation, 1 / 3);
  // Another level, chosen with the menu open.
  quality.use(abi.QUALITY_BALANCED);
  assert.equal(renderer.foveation, 1 / 3);
  quality.reading = false;
  assert.equal(renderer.foveation, quest2.levels.balanced.foveation);
  // One that is sharper than reading needs stays as it is.
  const better = headset(PROFILES.quest3);
  better.quality.use(abi.QUALITY_SHARP);
  better.quality.reading = true;
  assert.equal(better.renderer.foveation, 0);
});

test('no headset is given a level it cannot carry', () => {
  const { renderer, quality } = headset(PROFILES.quest2);
  quality.use(abi.QUALITY_SHARP);
  assert.equal(quality.chosen, abi.QUALITY_AUTO);
  assert.deepEqual(renderer.made, []);
  for (const [name, profile] of Object.entries(PROFILES)) {
    for (const level of LEVELS.slice(1)) {
      const it = profile.levels[level];
      if (!it) continue;
      assert.ok(it.hz <= profile.maxHz, `${name} ${level}`);
      assert.ok(it.samples <= profile.samples || level === 'sharp', `${name} ${level}`);
    }
    assert.ok(profile.levels.smooth.scale < 1 || profile.scale < 1, name);
  }
});
