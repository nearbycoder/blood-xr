// Listen to the actual game through the host's mixer, including its master volume and limiter.
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import * as abi from '../../host/abi.js';
import { collectFiles } from '../../host/pwa/build.mjs';
import { wait } from './browser.mjs';
import { aim, ask, button, enter, fingers, frames, saved, visit } from './play-kit.mjs';

const round = (page, action) => ask(page, 'round', { action, mode: 'calm' });
const setting = (page, name, to) => ask(page, 'setting', { name, to });
const mine = (page) => ask(page, 'throw', { what: 'spiked mine', count: 4 });
const started = (page, n) => page.waitForFunction((n) => window.songs.length === n, n);
const played = (page, file) => page.waitForFunction((file) => window.heard.includes(file), file);

async function listen(t, options = {}) {
  const { page, close, errors } = await visit('viscera', { saves: { blood: 0 }, ...options });
  t.after(close);
  assert.equal(await page.evaluate(() => window.app.audio.context), null);
  await page.evaluate((load) => {
    const { audio, x } = app;
    const play = audio.play.bind(audio);
    window.heard = [];
    audio.play = (id, ...args) => {
      const ok = play(id, ...args);
      const src = x.loads.get(`${load} ${id}`);
      if (ok && src?.endsWith('.mp3')) window.heard.push(src.slice('sounds/'.length));
      return ok;
    };
    // Observe real starts, including the offset on resume. Menu instruments use short loops.
    window.songs = [];
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...args) {
      if (this.buffer?.duration > 63) {
        const entry = { offset: args[1], ended: false };
        window.songs.push(entry);
        this.addEventListener('ended', () => { entry.ended = true; });
      }
      return start.apply(this, args);
    };
    const connect = AudioNode.prototype.connect;
    AudioNode.prototype.connect = function (dest, ...args) {
      if (dest instanceof AudioDestinationNode && this.context instanceof AudioContext) {
        const meter = this.context.createAnalyser();
        connect.call(this, meter);
        const samples = new Float32Array(meter.fftSize);
        window.peak = () => {
          meter.getFloatTimeDomainData(samples);
          return Math.max(...samples) - Math.min(...samples);
        };
      }
      return connect.call(this, dest, ...args);
    };
  }, abi.LOAD_SOUND);
  return { page, errors };
}

test('Organ Ninja files are all cacheable and decode at their intended levels', async (t) => {
  const { page, errors } = await listen(t);
  const folder = resolve('demos/viscera');
  const cache = collectFiles(folder, resolve('.'));
  const files = readdirSync(resolve(folder, 'sounds')).sort();
  assert.equal(files.length, 10);
  for (const name of files) assert.ok(cache.includes(resolve(folder, 'sounds', name)), name);
  const decoded = await page.evaluate(async () => {
    const { loudness, peak } = await import('/host/audio/dsp.js');
    const ctx = new OfflineAudioContext(2, 1, 48000);
    const sounds = [...app.x.loads.values()].filter((src) => src.endsWith('.mp3'));
    const rows = [];
    for (const file of [...sounds, 'sounds/house-calls.mp3']) {
      const response = await fetch(file);
      if (!response.ok) throw new Error(file);
      const buffer = await ctx.decodeAudioData(await response.arrayBuffer());
      const samples = buffer.getChannelData(0);
      const channels = buffer.numberOfChannels;
      let top = peak(samples);
      // The repository's meter takes mono. Fold both sides of the band at equal power,
      // measuring their individual peaks before summing them.
      if (channels === 2) {
        const right = buffer.getChannelData(1);
        top = Math.max(top, peak(right));
        for (let i = 0; i < samples.length; i++) samples[i] = (samples[i] + right[i]) * Math.SQRT1_2;
      }
      rows.push({ name: file.slice('sounds/'.length), seconds: buffer.duration, level: loudness(samples), peak: top, channels });
    }
    return rows;
  });
  assert.deepEqual(decoded.map((v) => v.name).sort(), files);
  for (const { name, seconds, level, peak, channels } of decoded) {
    const song = name === 'house-calls.mp3';
    assert.equal(channels, song ? 2 : 1, name);
    assert.ok(song ? Math.abs(seconds - 64) < 0.05 : seconds > 0.2 && seconds < 1.2, `${name} ${seconds} s`);
    assert.ok(level > -18 && level < -12 && peak < 0.98, `${name} ${level} LUFS, peak ${peak}`);
  }
  assert.equal(await page.evaluate(() => app.audio.running), false);
  assert.deepEqual(errors, []);
});

test('a touch starts audible play, master mute reaches the speakers and three game switches persist', async (t) => {
  const { page, errors } = await listen(t, { viewport: { width: 390, height: 844 } });
  const touch = await fingers(page);
  await touch('touchStart', [{ x: 30, y: 245 }]);
  await touch('touchEnd');
  await page.waitForFunction(() => app.audio.running);
  await round(page, 'start');
  await started(page, 1);
  await played(page, 'blades-up.mp3');
  await page.waitForFunction(() => window.peak() > 0.02);
  const volume = (v) => page.evaluate(async ([choice, v]) => {
    const { settings } = await import('/host/settings.js');
    settings.choose(choice, v);
  }, [abi.CHOICE_VOLUME, v]);
  await volume(0);
  await page.waitForTimeout(wait(450));
  assert.ok(await page.evaluate(() => window.peak() < 0.0001));
  await volume(1);
  await page.waitForFunction(() => window.peak() > 0.01);
  await setting(page, 'voice', 'off');
  await mine(page);
  await played(page, 'mine.mp3');
  await setting(page, 'music', 'off');
  await setting(page, 'sounds', 'off');
  await page.waitForFunction(() => window.songs[0].ended);
  await page.waitForTimeout(wait(900));
  await mine(page);
  await frames(page, 6);
  const clips = await page.evaluate(() => window.heard);
  assert.equal(clips.filter((s) => s === 'mine.mp3').length, 1);
  assert.ok(!clips.includes('mind-the-mine.mp3'));
  assert.ok(await page.evaluate(() => window.peak() < 0.001));
  for (const key of ['music', 'sounds', 'voice']) assert.equal(await saved(page, key), '0');
  assert.deepEqual(errors, []);
});

test('VR entry, controller pause, restart and exit leave only the current music playing', async (t) => {
  const { page, errors } = await listen(t, { headset: true });
  await enter(page);
  await round(page, 'start');
  await started(page, 1);
  await played(page, 'blades-up.mp3');
  await aim(page, 'controllers.right', [0.25, 1.25, -0.3], [-0.5, 1.4, -1.3]);
  await frames(page, 8);
  await aim(page, 'controllers.right', [0.25, 1.25, -0.3], [0.6, 1.4, -1.3]);
  await played(page, 'swish-right.mp3');
  await button(page, 'controllers.right', 1, 'b-button');
  await page.waitForFunction(() => window.songs[0].ended);
  await button(page, 'controllers.right', 0, 'b-button');
  assert.match(await round(page, 'score'), /Paused/);
  await round(page, 'resume');
  await started(page, 2);
  assert.ok(await page.evaluate(() => window.songs[1].offset > 0));
  await round(page, 'start');
  await started(page, 3);
  await page.waitForFunction(() => window.songs[1].ended);
  assert.deepEqual(await page.evaluate(() => window.songs.filter((s) => !s.ended).map((s) => s.offset)), [0]);
  await page.evaluate(() => app.session.end());
  await page.waitForFunction(() => !app.session && window.songs[2].ended);
  assert.equal(await page.evaluate(() => performance.getEntriesByType('resource').filter((r) => r.name.endsWith('/house-calls.mp3')).length), 1);
  assert.deepEqual(errors, []);
});

test('a failed music download brings back the built-in tune, even across a visibility change', async (t) => {
  const { page, errors } = await listen(t, { saves: { voice: 0, sounds: 0, music: 1 } });
  let attempts = 0;
  await page.route('**/sounds/house-calls.mp3', (route) => {
    attempts++;
    return route.fulfill({ status: 200, contentType: 'audio/mpeg', body: 'damaged' });
  });
  await page.mouse.click(8, 8);
  await round(page, 'start');
  await page.waitForFunction((beat) => app.x.input[beat] > 0.2, abi.IN_BEAT);
  await page.waitForFunction(() => window.peak() > 0.01);
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await page.waitForFunction(() => !app.audio.running);
  await page.evaluate(() => {
    delete document.hidden;
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await page.waitForFunction(() => app.audio.running && window.peak() > 0.01);
  assert.equal(attempts, 1);
  assert.deepEqual(await page.evaluate(() => [window.songs, window.heard]), [[], []]);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /decod/i);
});
