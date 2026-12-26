// Audio ids belong to one experience, even when the headset keeps its AudioContext across pages.
import assert from 'node:assert/strict';
import test from 'node:test';
import { open } from './browser.mjs';
import { buildPortal } from './portal.mjs';

buildPortal();

test('an in-place build swap cannot play the previous clip if its replacement fails', async (t) => {
  const { page, close } = await open('/assets/icon.svg');
  t.after(close);
  const result = await page.evaluate(async () => {
    const { createAudio } = await import('/host/audio/audio.js');
    const { createLoader } = await import('/host/assets/index.js');
    const { LOAD_SOUND } = await import('/host/abi.js');
    const audio = createAudio();
    await audio.resume();
    const ctx = audio.context;
    const buffer = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    ctx.decodeAudioData = async () => buffer;
    await audio.load(68, new ArrayBuffer(1));
    await audio.load(69, new ArrayBuffer(1));
    const before = audio.play(68);
    let finish;
    ctx.decodeAudioData = () => new Promise((resolve) => { finish = () => resolve(buffer); });
    const pending = audio.load(70, new ArrayBuffer(1));
    let done;
    const ready = new Promise((resolve) => { done = resolve; });
    const loader = createLoader({
      audio, renderer: {}, experience: { loaded() {} },
      onProgress: (p) => { if (p.done === p.total) done(p.failed); },
    });
    // The same missing file under two ids. A failed fetch never reaches the decoder.
    loader.handle('missing-voice.ogg', LOAD_SOUND, 68);
    loader.handle('missing-voice.ogg', LOAD_SOUND, 70);
    const during = audio.play(68);
    finish();
    await pending;
    const failures = await ready;
    const report = { before, during, failures, lost: audio.play(68), late: audio.play(70), kept: audio.play(69) };
    loader.dispose();
    audio.dispose();
    return report;
  });
  assert.deepEqual(result, { before: true, during: false, failures: 1, lost: false, late: false, kept: true });
});

test('headset travel fades old voices and forgets their files, including late decodes', async (t) => {
  const { page, errors, close } = await open('/fixtures/portal/', { headset: true });
  t.after(close);
  await page.waitForFunction(() => document.querySelector('blood-xr').app?.frames > 5);
  await page.getByRole('button', { name: 'Enter VR' }).click();
  await page.waitForFunction(() => (window.app = document.querySelector('blood-xr').app)?.session && app.audio.running);
  const first = await page.evaluate(async () => {
    const audio = app.audio;
    const ctx = audio.context;
    // Load a long silent voice and hold the last two decodes across the move.
    const decode = ctx.decodeAudioData.bind(ctx);
    window.readyLater = [];
    ctx.decodeAudioData = ({ seconds, late }) => {
      const buffer = ctx.createBuffer(1, seconds * ctx.sampleRate, ctx.sampleRate);
      return late ? new Promise((resolve) => readyLater.push(() => resolve(buffer))) : Promise.resolve(buffer);
    };
    const sample = (seconds, late) => Object.assign(new ArrayBuffer(1), { seconds, late });
    await audio.load(600, sample(40, false));
    window.later = [audio.load(601, sample(32, true)), audio.load(602, sample(24, true))];
    window.reuse = async () => {
      await audio.load(601, sample(1, false));
      ctx.decodeAudioData = decode;
      for (const resolve of readyLater) resolve();
      await Promise.all(later);
    };
    return audio.play(600);
  });
  assert.equal(first, true);
  await page.evaluate(() => headset.controllers.right.updateButtonValue('trigger', 1));
  await page.waitForURL('**/fixtures/portal/next/');
  await page.waitForFunction(() => document.querySelector('blood-xr').app?.frames > 20);
  await page.waitForTimeout(500);
  const result = await page.evaluate(async () => {
    const audio = app.audio;
    const voices = audio.voices;
    const old = audio.play(600);
    await reuse();
    const late = audio.play(602);
    const start = AudioBufferSourceNode.prototype.start;
    let duration = 0;
    AudioBufferSourceNode.prototype.start = function (...args) {
      duration = this.buffer.duration;
      return start.apply(this, args);
    };
    const fresh = audio.play(601);
    AudioBufferSourceNode.prototype.start = start;
    return { same: document.querySelector('blood-xr').app === app, voices, old, late, fresh, duration, click: audio.play(1) };
  });
  assert.deepEqual(result, { same: true, voices: 0, old: false, late: false, fresh: true, duration: 1, click: true });
  assert.deepEqual(errors, []);
});
