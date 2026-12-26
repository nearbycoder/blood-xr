// Listen to the real game's output, past the master gain and limiter, without playing it twice.
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { IN_BEAT, LOAD_SOUND } from '../../host/abi.js';
import { collectFiles } from '../../host/pwa/build.mjs';
import { wait } from './browser.mjs';
import { ask, enter, frames, press, saved, visit } from './play-kit.mjs';

const song = 'glass-over-the-river.ogg';
const fly = { x: 640, y: 296 };
const key = (page, name) => page.keyboard.press(name, { delay: wait(90) });
const flight = (page, action) => ask(page, 'flight', { action });
const setting = (page, name, to) => ask(page, 'setting', { name, to });

async function listen(t, options = {}) {
  const { page, close, errors } = await visit('noctule', { frames: 45, ...options });
  t.after(close);
  assert.equal(await page.evaluate(() => window.app.audio.context), null);
  await page.evaluate(({ load, beat }) => {
    const { app } = window;
    const mix = window.mix = {
      shots: [], songs: [], beat: () => app.x.input[beat],
      count: (name) => mix.shots.filter((s) => s.name === name).length,
      peak: () => {
        const samples = new Float32Array(mix.meter.fftSize);
        mix.meter.getFloatTimeDomainData(samples);
        let peak = 0;
        for (const v of samples) peak = Math.max(peak, Math.abs(v));
        return peak;
      },
    };
    const connect = AudioNode.prototype.connect;
    AudioNode.prototype.connect = function (dest, ...args) {
      if (dest === this.context.destination) {
        mix.meter = new AnalyserNode(this.context, { fftSize: 4096 });
        connect.call(this, mix.meter);
      }
      return connect.call(this, dest, ...args);
    };
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...args) {
      if (this.buffer?.duration > 50) mix.songs.push({ offset: args[1], length: this.buffer.duration });
      return start.apply(this, args);
    };
    const play = app.audio.play;
    app.audio.play = function (id, ...args) {
      const ok = play.call(this, id, ...args);
      const url = app.x.loads.get(load + ' ' + id);
      if (url && ok) mix.shots.push({ name: url.split('/').pop().slice(6, -4), args, time: this.now() });
      return ok;
    };
  }, { load: LOAD_SOUND, beat: IN_BEAT });
  return { page, errors };
}

test('Noctule ships decodable sounds and a single score that follows the listener through pause and focus', { timeout: 90_000 }, async (t) => {
  const { page, errors } = await listen(t);
  const dir = resolve('demos/noctule/sounds');
  const files = readdirSync(dir).filter((f) => f.endsWith('.ogg')).sort();
  const cache = collectFiles(resolve('demos/noctule'), process.cwd());
  for (const file of files) assert.ok(cache.includes(resolve(dir, file)), file);
  assert.ok(cache.includes(resolve('host/audio/song.js')));
  const names = await page.evaluate(async (load) => {
    const decoder = new OfflineAudioContext(1, 1, 48000);
    const names = [];
    for (const [key, url] of window.app.x.loads) {
      if (!key.startsWith(load + ' ')) continue;
      const response = await fetch(url);
      if (!response.ok) throw new Error(url);
      const data = (await decoder.decodeAudioData(await response.arrayBuffer())).getChannelData(0);
      let peak = 0;
      for (const sample of data) peak = Math.max(peak, Math.abs(sample));
      if (!(peak > 0.01 && peak < 1)) throw new Error(url + ' peak ' + peak);
      names.push(url.split('/').pop());
    }
    return names.sort();
  }, LOAD_SOUND);
  assert.deepEqual(names, files.filter((name) => name !== song));
  assert.deepEqual(await page.evaluate(() => [window.app.audio.running, window.mix.songs.length, window.mix.shots.length]), [false, 0, 0]);
  await press(page, fly);
  await page.waitForFunction(() => window.mix.count('moths') === 1 && window.mix.peak() > 0.01);
  await page.waitForFunction(() => window.mix.count('fly') === 1 && window.mix.beat() > 1);
  assert.deepEqual(await page.evaluate(() => window.mix.songs), [{ offset: 0, length: 60 }]);
  await key(page, 'Space');
  await page.waitForFunction(() => window.mix.count('stroke') && window.mix.count('ping'));
  assert.ok(await page.evaluate(() => window.mix.shots.some(({ name, args }) => name === 'ping' && Number.isFinite(args[2]) && args[5] === 6)));
  await key(page, 'Escape');
  await page.waitForFunction(() => window.mix.beat() < -900 && window.app.audio.voices === 0 && window.mix.peak() < 0.0001);
  assert.match(await flight(page, 'status'), /^Paused/);
  await key(page, 'Escape');
  await page.waitForFunction(() => window.mix.songs.length === 2 && window.mix.beat() > 1);
  assert.ok(await page.evaluate(() => window.mix.songs[1].offset > 0.5));
  const hide = (hidden) => page.evaluate((value) => {
    Object.defineProperty(document, 'hidden', { value, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  }, hidden);
  await hide(true);
  await page.waitForFunction(() => !window.app.audio.running);
  await hide(false);
  await page.waitForFunction(() => window.app.audio.running && window.mix.peak() > 0.001);
  await page.evaluate(() => window.app.audio.setVolume(0));
  await page.waitForTimeout(wait(450));
  assert.ok(await page.evaluate(() => window.mix.peak() < 0.0001));
  await page.evaluate(() => window.app.audio.setVolume(1));
  await page.waitForFunction(() => window.mix.peak() > 0.001);
  await flight(page, 'start');
  await frames(page, 15);
  assert.deepEqual(await page.evaluate(() => [window.mix.songs.length, window.mix.count('moths'), window.mix.count('fly')]), [2, 1, 1]);
  assert.deepEqual(errors, []);
});

test('Noctule cuts off the invitation mid-phrase and never speaks its second half after unmuting', async (t) => {
  const { page, errors } = await listen(t, { saves: { sounds: '0', music: '0', voice: '1' } });
  await press(page, fly);
  await page.waitForFunction(() => window.mix.count('moths') === 1 && window.mix.peak() > 0.01);
  await setting(page, 'voice', 'off');
  await frames(page, 3);
  await page.waitForTimeout(wait(300));
  assert.ok(await page.evaluate(() => window.mix.peak() < 0.001));
  await setting(page, 'voice', 'on');
  await page.waitForTimeout(wait(2000));
  assert.deepEqual(await page.evaluate(() => window.mix.shots.map((s) => s.name)), ['moths']);
  assert.deepEqual(errors, []);
});

test('Noctule keeps earlier mute choices through a touch launch and can enable each channel alone', { timeout: 60_000 }, async (t) => {
  const { page, errors } = await listen(t, { saves: { sounds: '0', music: '0' } });
  const finger = await page.context().newCDPSession(page);
  const tap = async ({ x, y }) => {
    await finger.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y, id: 0 }] });
    // A tap is under a quarter of a second to the game, so a slow machine's patience must not stretch it.
    await page.waitForTimeout(100);
    await finger.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  };
  await tap(fly);
  await page.waitForFunction(() => window.app.audio.running && window.ask('flight', { action: 'status' }).startsWith('Perched'));
  await page.waitForTimeout(wait(550));
  await tap({ x: 680, y: 410 });
  await page.waitForFunction(() => window.ask('flight', { action: 'status' }).startsWith('Flying'));
  await frames(page, 20);
  assert.deepEqual(await page.evaluate(() => [window.mix.shots.length, window.mix.songs.length]), [0, 0]);
  await setting(page, 'music', 'on');
  await page.waitForFunction(() => window.mix.beat() > 1 && window.mix.peak() > 0.001);
  assert.equal(await saved(page, 'voice'), '0');
  assert.equal(await page.evaluate(() => window.mix.shots.length), 0);
  await setting(page, 'music', 'off');
  await setting(page, 'sounds', 'on');
  await page.waitForFunction(() => window.mix.beat() < -900 && window.mix.count('air') > 0);
  await setting(page, 'voice', 'on');
  await page.waitForFunction(() => Object.entries(localStorage).some(([k, v]) => k.endsWith(':voice') && v === '1'));
  assert.equal(await saved(page, 'music'), '0');
  assert.deepEqual(errors, []);
});

test('Noctule hears the XR wings, pauses on exit and resumes inside the same score', { timeout: 90_000 }, async (t) => {
  const { page, errors } = await listen(t, { headset: true });
  await page.evaluate(() => {
    window.spread = (drop) => {
      const { left, right } = window.headset.controllers;
      left.position.set(-0.62, 1.38 - drop, -0.28);
      right.position.set(0.62, 1.38 - drop, -0.28);
    };
    window.spread(0);
  });
  await enter(page);
  const beat = () => page.evaluate(() => new Promise((done) => {
    const start = performance.now();
    const step = () => {
      const ms = performance.now() - start;
      window.spread(0.17 * Math.max(0, Math.min(ms / 220, (620 - ms) / 400)));
      if (ms < 680) requestAnimationFrame(step); else done();
    };
    step();
  }));
  await beat();
  assert.deepEqual(await page.evaluate(() => [window.mix.count('stroke'), window.mix.songs.length]), [1, 0]);
  await beat();
  await page.waitForFunction(() => window.mix.count('sweep') && window.mix.beat() > 1 && window.mix.peak() > 0.001);
  assert.match(await flight(page, 'status'), /^Flying/);
  await page.evaluate(() => window.app.session.end());
  await page.waitForFunction(() => !window.app.session && window.mix.beat() < -900);
  assert.match(await flight(page, 'status'), /^Paused/);
  await key(page, 'Escape');
  await page.waitForFunction(() => window.mix.beat() > 1 && window.mix.songs.length === 2);
  assert.ok(await page.evaluate(() => window.mix.songs[1].offset > 0.5 && !window.mix.count('moths')));
  assert.deepEqual(errors, []);
});

test('Noctule unlocks on Space alone and drops a late nocturne after the local fallback has started', { timeout: 60_000 }, async (t) => {
  const { page, errors } = await listen(t, { saves: { sounds: '0', voice: '0' } });
  assert.ok(await page.evaluate(() => document.activeElement === document.body));
  let late;
  await page.route('**/' + song, (route) => { late = route; });
  await key(page, 'Space');
  await page.waitForFunction(() => window.app.audio.running);
  assert.match(await flight(page, 'status'), /^Flying/);
  await page.waitForFunction(() => window.mix.beat() > 1 && window.mix.peak() > 0.001);
  assert.ok(late);
  await late.continue();
  await page.waitForTimeout(wait(1000));
  assert.deepEqual(await page.evaluate(() => [window.mix.songs.length, window.mix.shots.length]), [0, 0]);
  assert.deepEqual(errors, []);
});
