// Listen at the end of the real mixer, including the player's volume and the limiter.
import assert from 'node:assert/strict';
import { statSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import test from 'node:test';
import { CHOICE_VOLUME, IN_BEAT, LOAD_SOUND } from '../../host/abi.js';
import { collectFiles } from '../../host/pwa/build.mjs';
import { wait } from './browser.mjs';
import { ask, button, drag, enter, fingers, frames, press, saved, visit } from './play-kit.mjs';

const file = (name) => `sounds/nightwatch-${name}.mp3`;
const short = ['castle', 'cord', 'every', 'gargoyle', 'middle', 'quick', 'stone', 'wick'];

// A successful sound event and an audible signal are different things. Also count the real song
// sources, so a still-playing track underneath a replay can't pass by just sounding louder.
async function listen(page) {
  await page.evaluate(({ load, beat }) => {
    const { audio, x } = app;
    const played = window.played = [];
    const scores = window.scores = [];
    window.beat = () => x.input[beat];
    const play = audio.play.bind(audio);
    audio.play = (id, ...args) => {
      const ok = play(id, ...args);
      const name = x.loads.get(load + ' ' + id)?.match(/nightwatch-(\w+)\.mp3$/)?.[1];
      if (name && ok) played.push({ name, at: args.slice(2) });
      return ok;
    };
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...args) {
      if (this.buffer?.duration > 6) {
        const score = { from: args[1] ?? 0, night: this.buffer.duration > 30, ended: false };
        this.addEventListener('ended', () => { score.ended = true; });
        scores.push(score);
      }
      return start.apply(this, args);
    };
    const connect = AudioNode.prototype.connect;
    let meter;
    const samples = new Float32Array(2048);
    AudioNode.prototype.connect = function (...args) {
      if (args[0] === this.context.destination && this.context instanceof AudioContext) {
        meter = this.context.createAnalyser();
        connect.call(this, meter);
      }
      return connect.apply(this, args);
    };
    window.level = () => {
      if (!meter) return -1;
      meter.getFloatTimeDomainData(samples);
      return samples.reduce((high, sample) => Math.max(high, Math.abs(sample)), 0);
    };
  }, { load: LOAD_SOUND, beat: IN_BEAT });
}

const volume = (page, value) => page.evaluate(async ([choice, v]) => {
  const { settings } = await import('/host/settings.js');
  settings.choose(choice, v);
}, [CHOICE_VOLUME, value]);

test('nightwatch: all ten recordings travel offline and decode with headroom', async (t) => {
  const folder = resolve('demos/nightwatch');
  const files = collectFiles(folder, resolve('.')).filter((f) => f.endsWith('.mp3'));
  const sounds = short.map(file);
  assert.deepEqual(files.map((f) => relative(folder, f)), [...sounds, file('watch'), file('dawn')].sort());
  assert.ok(files.reduce((n, f) => n + statSync(f).size, 0) < 600 * 1024);
  const { page, errors, close } = await visit('nightwatch');
  t.after(close);
  assert.deepEqual(await page.evaluate(() => [...app.x.loads.values()].filter((f) => f.endsWith('.mp3')).sort()), sounds);
  const recordings = await page.evaluate(async (paths) => {
    const { loudness, peak, RATE } = await import('/host/audio/dsp.js');
    const decoder = new OfflineAudioContext(2, 1, RATE);
    const out = [];
    for (const path of paths) {
      const response = await fetch(path);
      const buffer = await decoder.decodeAudioData(await response.arrayBuffer());
      const channels = Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i));
      out.push({ path, length: buffer.duration, levels: channels.map(loudness), peaks: channels.map(peak) });
    }
    return out;
  }, files.map((f) => relative(folder, f)));
  for (const { path, length, levels, peaks } of recordings) {
    assert.equal(levels.length, sounds.includes(path) ? 1 : 2, path);
    assert.ok(levels.every((v) => v > -30 && v < -9), path);
    assert.ok(peaks.every((v) => v < 0.89), path);
    if (path === file('watch')) assert.ok(length >= 40 && length < 40.2);
    else if (path === file('dawn')) assert.ok(length > 7 && length < 8);
    else assert.ok(length > 0.3 && length < 3.1, path);
  }
  assert.deepEqual(errors, []);
});

test('nightwatch: a bow wakes the mixer, five lamps catch, pause holds the bar and dawn replaces it', async (t) => {
  const { page, errors, close } = await visit('nightwatch', { frames: 80 });
  t.after(close);
  await listen(page);
  assert.equal(await page.evaluate(() => app.audio.context), null);
  await drag(page, { x: 654, y: 346 }, { x: 654, y: 513 });
  await page.waitForFunction(() => beat() > 2 && level() > 0.01 && played.filter((p) => p.name === 'wick').length === 5);
  const calls = await page.evaluate(() => played);
  assert.deepEqual(calls.map((p) => p.name), ['middle', 'cord', ...Array(5).fill('wick')]);
  assert.equal(calls[0].at.length, 0);
  assert.equal(new Set(calls.slice(2).map((p) => p.at[0])).size, 5);
  await volume(page, 0);
  await page.waitForTimeout(wait(400));
  assert.ok(await page.evaluate(() => level() >= 0 && level() < 0.0001));
  await volume(page, 1);
  await page.waitForFunction(() => level() > 0.01);
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await page.waitForFunction(() => !app.audio.running);
  await page.evaluate(() => {
    delete document.hidden;
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await page.waitForFunction(() => app.audio.running && level() > 0.01);
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => scores[0].ended);
  assert.equal(await page.evaluate(() => scores.length), 1);
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => scores.length >= 2 && beat() > 2);
  assert.ok(await page.evaluate(() => scores[1].night && scores[1].from > 1.9));
  await ask(page, 'hour', { share: 1 });
  await page.waitForFunction(() => scores[1].ended && played.some((p) => p.name === 'every'));
  assert.deepEqual(await page.evaluate(() => scores.filter((s) => !s.ended)), [{ from: 0, night: false, ended: false }]);
  assert.deepEqual(errors, []);
});

test('nightwatch: XR warns once, places stone on the left and leaves one score on replay', async (t) => {
  const { page, errors, close } = await visit('nightwatch', { headset: true, frames: 70 });
  t.after(close);
  // Use a standalone menu. A build of just Nightwatch has no atrium to preload.
  await page.evaluate(() => { app.home = ''; });
  await listen(page);
  await enter(page);
  await page.waitForFunction(() => played.some((p) => p.name === 'middle'));
  await page.waitForTimeout(wait(1900));
  await ask(page, 'begin', { night: 4 });
  await ask(page, 'send', { what: 'stone', from: 'left' });
  await page.waitForFunction(() => played.some((p) => p.name === 'gargoyle') && beat() > 0);
  await ask(page, 'send', { what: 'stone', from: 'right' });
  await page.waitForFunction(() => beat() > 2 && played.some((p) => p.name === 'stone' && p.at[0] > 1));
  // The headset stops its own clock first, then leaves the game's pause menu behind.
  const menu = async () => {
    await button(page, 'controllers.left', 1, 'menu');
    await frames(page, 8);
    await button(page, 'controllers.left', 0, 'menu');
    await frames(page, 10);
  };
  await menu();
  await page.waitForFunction(() => app.menu.open && scores[0].ended);
  const held = await page.evaluate(() => beat());
  await menu();
  await page.waitForFunction(() => !app.menu.open && beat() < 0);
  await ask(page, 'pause', { on: false });
  await page.waitForFunction(() => scores.length > 1 && beat() > 2);
  assert.ok(Math.abs(await page.evaluate(() => scores[1].from) - held) < 0.05);
  await page.evaluate(() => app.session.end());
  await page.waitForFunction(() => !app.session && beat() > 2 && level() > 0.01);
  assert.ok(await page.evaluate(() => played.some((p) => p.name === 'stone' && p.at[0] < -1 && p.at[3] > 3)));
  assert.equal(await page.evaluate(() => played.filter((p) => p.name === 'gargoyle').length), 1);
  const before = await page.evaluate(() => scores.length);
  await ask(page, 'begin', { night: 1 });
  await page.waitForFunction((n) => scores.length > n && scores[n - 1].ended && beat() > 0.4, before);
  assert.deepEqual(await page.evaluate(() => scores.filter((s) => !s.ended)), [{ from: 0, night: true, ended: false }]);
  assert.deepEqual(errors, []);
});

test('nightwatch: settings remember three switches independently on a five-choice save', async (t) => {
  const { page, errors, close } = await visit('nightwatch', { frames: 80, saves: { settings: '1,1,0,0,0' } });
  t.after(close);
  await press(page, { x: 716, y: 676 });
  await frames(page, 18);
  for (const [y, switches] of [[451, '0,1,1'], [497, '0,0,1'], [544, '0,0,0']]) {
    await press(page, { x: 760, y });
    assert.equal(await saved(page, 'settings'), '1,1,0,0,0,' + switches);
  }
  await page.reload();
  await page.waitForFunction(() => window.app?.frames > 70);
  await listen(page);
  await drag(page, { x: 654, y: 346 }, { x: 654, y: 513 });
  await page.waitForFunction(() => app.audio.running && ask('@busy') === 'the night');
  assert.equal(await ask(page, 'send', { what: 'stone' }), 'On its way.');
  await frames(page, 80);
  assert.deepEqual(await page.evaluate(() => [played, scores, level()]), [[], [], 0]);
  assert.deepEqual(errors, []);
});

test('nightwatch: touch unlocks on lift and a stalled song cannot start after a pause', async (t) => {
  const { page, errors, close } = await visit('nightwatch', { frames: 80, viewport: { width: 390, height: 844 } });
  t.after(close);
  await listen(page);
  const touch = await fingers(page);
  await touch('touchStart', [{ x: 199, y: 405 }]);
  await frames(page, 6);
  assert.equal(await page.evaluate(() => played.length), 0);
  await touch('touchEnd');
  await page.waitForFunction(() => played.some((p) => p.name === 'middle') && level() > 0.01);
  const url = '**/' + file('watch');
  const pending = Promise.withResolvers();
  await page.route(url, pending.resolve, { times: 1 });
  await touch('touchStart', [{ x: 199, y: 405 }]);
  for (let i = 1; i <= 8; i++) {
    await touch('touchMove', [{ x: 199, y: 405 + i * 24 }]);
    await page.waitForTimeout(20);
  }
  await touch('touchEnd');
  await page.waitForFunction(() => played.some((p) => p.name === 'wick'));
  const delayed = await pending.promise;
  await ask(page, 'pause', { on: true });
  await frames(page, 8);
  const response = page.waitForResponse(url);
  await delayed.continue();
  await (await response).finished();
  await page.waitForTimeout(wait(400));
  assert.deepEqual(await page.evaluate(() => scores), []);
  await ask(page, 'pause', { on: false });
  await page.waitForFunction(() => beat() > 0.5 && level() > 0.01);
  assert.equal(await page.evaluate(() => scores.length), 1);
  assert.deepEqual(errors, []);
});
