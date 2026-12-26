// Playback through the real host. Observe starts and sample the speaker feed without replacing the mixer.
import assert from 'node:assert/strict';
import { readdirSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import * as abi from '../../host/abi.js';
import { collectFiles } from '../../host/pwa/build.mjs';
import { wait } from './browser.mjs';
import { ask, enter, fingers, frames, saved, visit } from './play-kit.mjs';

const song = 'one-pint-at-a-time.mp3';
const clips = ['tee-1', 'tee-2', 'teeth-1', 'teeth-2', 'ace-1', 'ace-2', 'coffee-1', 'coffee-2', 'tap', 'drive', 'felt', 'cup'].map((name) => name + '.mp3');

function listen(abi) {
  const ears = window.ears = { plays: [], records: [], peak: 0, active: 0 };
  const { audio, x } = window.app;
  const play = audio.play;
  audio.play = function (id, gain, pitch, ...at) {
    const ok = play.call(this, id, gain, pitch, ...at);
    const url = x.loads.get(abi.LOAD_SOUND + ' ' + id);
    if (url?.startsWith('audio/') && gain > 0) ears.plays.push({ file: url.slice(6), at, gain, ok });
    return ok;
  };
  const start = AudioBufferSourceNode.prototype.start;
  AudioBufferSourceNode.prototype.start = function (when, offset, ...rest) {
    if (this.buffer?.duration > 10) {
      ears.records.push({ offset, duration: this.buffer.duration, channels: this.buffer.numberOfChannels });
      ears.active++;
      this.addEventListener('ended', () => ears.active--);
    }
    return start.call(this, when, offset, ...rest);
  };
  const connect = AudioNode.prototype.connect;
  AudioNode.prototype.connect = function (to, ...args) {
    if (to instanceof AudioDestinationNode && this instanceof WaveShaperNode) {
      const meter = this.context.createAnalyser();
      connect.call(this, meter);
      const samples = new Float32Array(meter.fftSize);
      const read = () => {
        meter.getFloatTimeDomainData(samples);
        for (const v of samples) ears.peak = Math.max(ears.peak, Math.abs(v));
        requestAnimationFrame(read);
      };
      read();
    }
    return connect.call(this, to, ...args);
  };
}

async function open(t, options = {}) {
  const { page, close, errors } = await visit('nine-pints', options);
  t.after(close);
  await page.evaluate(listen, { ...abi });
  assert.deepEqual(await page.evaluate(() => [app.audio.context, app.audio.voices, ears.active]), [null, 0, 0]);
  return { page, errors };
}

async function key(page, name) {
  await page.keyboard.down(name);
  await frames(page, 3);
  await page.keyboard.up(name);
  await frames(page, 3);
}

const heard = (page, file) => page.waitForFunction((name) => ears.plays.some((p) => p.file === name && p.ok), file);
const setting = (page, name, to) => ask(page, 'setting', { name, to });

test('Nine Pints ships every recording in its offline files and Chrome decodes the complete bank', async (t) => {
  const { page, errors } = await open(t);
  const base = resolve('demos/nine-pints');
  const kept = new Set(collectFiles(base, resolve('.')));
  const all = [...clips, song].sort();
  assert.deepEqual(readdirSync(base + '/audio').sort(), all);
  for (const file of all) assert.ok(kept.has(base + '/audio/' + file), file);
  const size = all.reduce((n, f) => n + statSync(base + '/audio/' + f).size, 0);
  assert.ok(size < 850 * 1024, size + ' bytes of recordings');
  const files = await page.evaluate(async (song) => {
    const urls = Array.from(app.x.loads.values()).filter((s) => s.startsWith('audio/'));
    urls.push('audio/' + song);
    const decoder = new OfflineAudioContext(2, 1, 48000);
    const result = [];
    for (const path of urls) {
      const response = await fetch(path);
      const b = await decoder.decodeAudioData(await response.arrayBuffer());
      let peak = 0;
      for (let i = 0; i < b.numberOfChannels; i++) for (const a of b.getChannelData(i)) peak = Math.max(peak, Math.abs(a));
      result.push({ file: path.slice(6), channels: b.numberOfChannels, seconds: b.duration, peak });
    }
    return result;
  }, song);
  assert.deepEqual(files.map((f) => f.file).sort(), all);
  for (const f of files) {
    assert.ok(f.peak > 0.1 && f.peak < 1, JSON.stringify(f));
    assert.equal(f.channels, f.file === song ? 2 : 1);
    assert.ok(f.file === song ? Math.abs(f.seconds - 60) < 0.1 : f.seconds > 0.18 && f.seconds < 1.55, f.file);
  }
  assert.deepEqual(errors, []);
});

test('Nine Pints unlocks on Enter, taps on the green, and keeps one track through restarts, mute and pause', { timeout: wait(60_000) }, async (t) => {
  const { page, errors } = await open(t);
  await key(page, 'Enter');
  await heard(page, 'tee-2.mp3');
  await page.waitForFunction(() => ears.active === 1 && ears.peak > 0.05);
  await key(page, 'r');
  await ask(page, 'round', { action: 'new' });
  await frames(page, 5);
  await page.mouse.move(640, 350);
  await page.mouse.down();
  await frames(page, 4);
  await page.mouse.move(640, 425, { steps: 6 });
  await frames(page, 4);
  await page.mouse.up();
  await heard(page, 'felt.mp3');
  const start = await page.evaluate(() => ears);
  assert.equal(start.records.length, 1);
  assert.equal(start.records[0].offset, 0);
  assert.equal(start.records[0].channels, 2);
  assert.ok(start.peak < 1);
  assert.ok(start.plays.every((p) => p.ok));
  assert.deepEqual(start.plays.filter((p) => p.at.length === 0).map((p) => p.file), ['tee-1.mp3', 'tee-2.mp3']);
  const taps = start.plays.filter((p) => p.file === 'tap.mp3');
  assert.equal(taps.length, 1);
  assert.equal(taps[0].at.length, 4);
  await key(page, 'Escape');
  await page.waitForFunction(() => ears.active === 0);
  await key(page, 'Escape');
  await page.waitForFunction(() => ears.active === 1 && ears.records.length === 2);
  assert.ok(await page.evaluate(() => ears.records[1].offset > 0.2));
  await setting(page, 'music', 'off');
  await page.waitForFunction(() => ears.active === 0);
  await setting(page, 'commentary', 'off');
  await setting(page, 'sounds', 'off');
  await ask(page, 'hole', { number: 6 });
  await frames(page, 8);
  await ask(page, 'putt', { speed: 3.2 });
  await page.waitForTimeout(1200);
  assert.equal(await saved(page, 'music'), '0');
  assert.equal(await saved(page, 'commentary'), '0');
  assert.equal(await saved(page, 'sounds'), '0');
  assert.equal(await page.evaluate(() => ears.plays.filter((p) => p.file.startsWith('teeth') || p.file === 'drive.mp3').length), 0);
  await page.evaluate(() => { ears.peak = 0; });
  await page.waitForTimeout(300);
  assert.ok(await page.evaluate(() => ears.peak < 0.001));
  assert.deepEqual(errors, []);
});

test('Nine Pints keeps the beat across headset changes and obeys the host volume in VR', { timeout: wait(70_000) }, async (t) => {
  const { page, errors } = await open(t, { headset: true, saves: { 'best round': '22' } });
  await enter(page);
  await ask(page, 'round', { action: 'midnight' });
  await heard(page, 'coffee-2.mp3');
  await page.waitForFunction(() => ears.active === 1);
  const first = await page.evaluate((beat) => app.x.input[beat], abi.IN_BEAT);
  await page.evaluate(async (choice) => {
    const { settings } = await import('/host/settings.js');
    settings.choose(choice, 0);
  }, abi.CHOICE_VOLUME);
  await page.waitForTimeout(450);
  await page.evaluate(() => { ears.peak = 0; });
  await ask(page, 'hole', { number: 6 });
  await frames(page, 5);
  await ask(page, 'putt', { speed: 3.8 });
  // The game still strikes the ball, but a muted mixer must discard the hit before unmute.
  await page.waitForFunction(() => ears.plays.some((p) => p.file === 'drive.mp3'));
  assert.deepEqual(await page.evaluate(() => ears.plays.filter((p) => p.file === 'drive.mp3').map((p) => p.ok)), [false]);
  await page.waitForTimeout(650);
  assert.ok(await page.evaluate(() => ears.peak < 0.001));
  await page.evaluate(async (choice) => {
    const { settings } = await import('/host/settings.js');
    settings.choose(choice, 0.65);
  }, abi.CHOICE_VOLUME);
  await page.waitForFunction(() => ears.peak > 0.005);
  await page.evaluate(() => app.leave());
  await page.waitForFunction(() => !app.session);
  await frames(page, 4);
  await enter(page, 'ar');
  await ask(page, 'round', { action: 'restart hole' });
  await frames(page, 5);
  await ask(page, 'putt', { speed: 1.4 });
  await heard(page, 'tap.mp3');
  const result = await page.evaluate((beat) => ({ beat: app.x.input[beat], ...ears }), abi.IN_BEAT);
  assert.ok(result.beat > first && first > 0);
  assert.equal(result.active, 1);
  assert.equal(result.records.length, 1);
  assert.deepEqual(result.plays.filter((p) => !p.at.length).map((p) => p.file), ['coffee-1.mp3', 'coffee-2.mp3']);
  assert.deepEqual(errors, []);
});

test('Nine Pints withdraws a late song before the fairground organ takes over', { timeout: wait(40_000) }, async (t) => {
  const { page, errors } = await open(t);
  // A connection slow enough to miss the start. Let it finish only after the fallback is playing.
  let release;
  const ready = new Promise((resolve) => { release = resolve; });
  const url = '**/audio/' + song;
  const fetched = page.waitForResponse((r) => r.url().endsWith(song));
  await page.route(url, async (route) => { await ready; await route.continue(); });
  await page.evaluate((kind) => {
    const play = app.audio.play;
    window.notes = 0;
    app.audio.play = function (id, gain, pitch, ...at) {
      const ok = play.call(this, id, gain, pitch, ...at);
      if (ok && !at.length && app.x.loads.get(kind + ' ' + id)?.startsWith('data:') && gain < 0.2) notes++;
      return ok;
    };
  }, abi.LOAD_SOUND);
  try {
    await key(page, 'Enter');
    await heard(page, 'tee-2.mp3');
    await page.waitForFunction(() => notes >= 4);
  } finally { release(); }
  assert.equal((await fetched).status(), 200);
  await page.waitForTimeout(1200);
  assert.equal(await page.evaluate(() => ears.records.length), 0);
  assert.deepEqual(errors, []);
});

test('Nine Pints drops a pending phrase on window blur and resumes just the music', { timeout: wait(45_000) }, async (t) => {
  const { page, errors } = await open(t);
  await key(page, 'Enter');
  await heard(page, 'tee-1.mp3');
  await page.waitForFunction(() => ears.active === 1);
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  await page.waitForFunction(() => ears.active === 0);
  await page.waitForTimeout(1500);
  await page.evaluate(() => { ears.peak = 0; });
  await page.waitForTimeout(330);
  assert.ok(await page.evaluate(() => ears.peak < 0.001));
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await page.waitForFunction(() => ears.active === 1 && ears.peak > 0.006);
  await page.waitForTimeout(750);
  const log = await page.evaluate(() => ears);
  assert.equal(log.records.length, 2);
  assert.equal(log.plays.filter((e) => e.file === 'tee-2.mp3').length, 0);
  assert.deepEqual(errors, []);
});

test('Nine Pints keeps a muted phone visit quiet through menu touches and lets just the club back in', { timeout: wait(45_000) }, async (t) => {
  const { page, errors } = await open(t, { viewport: { width: 390, height: 844 }, saves: { sounds: '0', music: '0' } });
  const touch = await fingers(page);
  const tap = async (x, y) => {
    await touch('touchStart', [{ x, y }]);
    await frames(page, 8);
    await touch('touchEnd');
    await frames(page, 8);
  };
  await tap(195, 375);
  await page.waitForFunction(() => app.audio.running && ask('round', { action: 'score' }).includes('On hole 1'));
  await page.waitForTimeout(680);
  await tap(56, 113);
  await page.waitForTimeout(400);
  const silent = await page.evaluate(() => ears);
  assert.equal(silent.records.length, 0);
  assert.deepEqual(silent.plays, []);
  assert.ok(silent.peak < 0.001);
  await setting(page, 'sounds', 'on');
  await touch('touchStart', [{ x: 195, y: 490 }]);
  await frames(page, 8);
  await touch('touchMove', [{ x: 195, y: 552 }]);
  await frames(page, 8);
  await touch('touchEnd');
  await heard(page, 'drive.mp3');
  await heard(page, 'felt.mp3');
  assert.equal(await saved(page, 'commentary'), '0');
  assert.ok(await page.evaluate(() => ears.peak > 0.01 && ears.active === 0));
  assert.deepEqual(errors, []);
});
