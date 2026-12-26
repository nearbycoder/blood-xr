// Listen both to the game's requests and to what reaches the speakers in Chrome.
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import test from 'node:test';
import * as abi from '../../host/abi.js';
import { collectFiles } from '../../host/pwa/build.mjs';
import { wait } from './browser.mjs';
import { enter, fingers, frames, onPage, press, saved, until, visit } from './play-kit.mjs';

const MOSS = [-0.36, 1.53, -0.97];
const COIN = [0.80, 1.51, -0.97];
const TUNE = 'moss-and-money.mp3';
const limits = { timeout: wait(75_000) };

async function listen(page) {
  // The page places the camera on ready, which may be after frame 20 on a slow renderer.
  await page.waitForFunction(() => window.app?.frames > 20 && document.querySelector('blood-xr').shadowRoot.querySelector('[part=loading]').hidden);
  await frames(page, 2);
  await page.evaluate((a) => {
    const { audio, x } = window.app;
    const trace = window.trace = { songs: [], stops: 0, starts: [], played: [], levels: [], gains: [] };
    const connect = AudioNode.prototype.connect;
    // A passive meter after the host's master volume and limiter, even for music.
    AudioNode.prototype.connect = function (dest, ...args) {
      if (dest instanceof AudioDestinationNode && dest.context instanceof AudioContext) {
        const meter = new AnalyserNode(dest.context, { fftSize: 4096 });
        const samples = new Float32Array(meter.fftSize);
        connect.call(this, meter);
        setInterval(() => {
          meter.getFloatTimeDomainData(samples);
          let peak = 0;
          for (const v of samples) peak = Math.max(peak, Math.abs(v));
          trace.levels.push(peak);
        }, 40);
      }
      return connect.call(this, dest, ...args);
    };
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...args) {
      if (this.buffer?.duration > 40) trace.starts.push(args[1] ?? 0);
      return start.call(this, ...args);
    };
    const play = audio.play.bind(audio);
    audio.play = (id, gain, pitch, ...rest) => {
      const ok = play(id, gain, pitch, ...rest);
      const path = x.loads.get(a.LOAD_SOUND + ' ' + id);
      trace.played.push({ file: path?.endsWith('.mp3') ? path.split('/').pop() : null, at: audio.now(), gain, pitch, ok });
      return ok;
    };
    const frame = x.frame.bind(x);
    x.frame = (...args) => {
      const result = frame(...args);
      for (let n = 0; n < x.out[a.OUT_EVENTS]; n++) {
        const k = n * a.EVENT_STRIDE;
        switch (x.events[k]) {
          case a.EVENT_SONG: trace.songs.push(x.text(x.events[k + 1])); break;
          case a.EVENT_MUSIC:
            trace.stops++;
            trace.held = x.input[a.IN_BEAT];
            break;
          case a.EVENT_VOLUME: trace.gains.push(x.eventFloats[k + 1]); break;
        }
      }
      return result;
    };
  }, { ...abi });
}

async function heard(page, file) {
  try {
    await page.waitForFunction((name) => trace.played.some((p) => p.file === name && p.ok), file);
  } catch (cause) {
    const played = await page.evaluate(() => trace.played.filter((p) => p.file));
    throw new Error(`Waiting for ${file}, heard ${JSON.stringify(played)}`, { cause });
  }
}

async function ingredient(page, at) {
  const { x, y } = await onPage(page, at);
  await page.mouse.click(x, y);
  await frames(page, 4);
}

async function finger(page) {
  const touch = await fingers(page);
  return async (at) => {
    await touch('touchStart', [await onPage(page, at)]);
    // Keep the human tap short. Holding through several slow frames starts a drag.
    await page.waitForTimeout(80);
    await touch('touchEnd');
    await frames(page, 5);
  };
}

async function bench(t, options) {
  const { page, close, errors } = await visit('apothecary', options);
  t.after(close);
  await listen(page);
  return { page, errors };
}

test('Apothecary is silent until touched, then the master helps with a real recipe over a quieter song', limits, async (t) => {
  const { page, errors } = await bench(t);
  await frames(page, 10);
  assert.ok(await page.evaluate(() => app.audio.context === null && !trace.played.length && !trace.songs.length));
  const first = await page.evaluate((kind) => [...app.x.loads].filter(([k]) => k.startsWith(kind + ' '))
    .slice(0, 4).map(([, url]) => url.startsWith('data:') ? 'inline sound' : url.split('/').pop()), abi.LOAD_SOUND);
  assert.deepEqual(first, ['come-closer.mp3', 'plunk.mp3', 'plink.mp3', 'simmer.mp3']);
  await ingredient(page, MOSS);
  await heard(page, 'pinch-of-moss.mp3');
  await ingredient(page, COIN);
  await heard(page, 'money.mp3');
  assert.equal(await saved(page, 'apothecary.found'), String(2 ** 27));
  const { songs, starts, played, levels, gains } = await page.evaluate(() => trace);
  assert.equal(songs.length, 1);
  assert.equal(basename(songs[0]), TUNE);
  assert.deepEqual(starts, [0]);
  const takes = played.filter((p) => p.file);
  assert.deepEqual(takes.map((p) => p.file), ['come-closer.mp3', 'plunk.mp3', 'pinch-of-moss.mp3', 'plink.mp3', 'simmer.mp3', 'fizz.mp3', 'money.mp3']);
  for (const p of takes) assert.ok(p.ok && p.gain > 0 && p.gain <= 1, JSON.stringify(p));
  assert.ok(takes[2].at - takes[0].at > 2.87 && takes[6].at - takes[2].at > 3.49);
  assert.ok(gains.some((v) => v < 0.20) && gains.some((v) => v > 0.4));
  assert.ok(Math.max(...levels) > 0.05 && Math.max(...levels) < 0.97);

  // Every URL requested by the player is included by the offline packer and decodes to real samples.
  const files = await page.evaluate(async () => {
    const { x, base } = app;
    const files = [...x.loads.values()].filter((u) => u.endsWith('.mp3')).concat(trace.songs);
    const ctx = new OfflineAudioContext(2, 1, 48000);
    const results = [];
    for (const f of files) {
      const response = await fetch(new URL(f, base));
      const bytes = await response.arrayBuffer();
      const size = bytes.byteLength;
      const b = await ctx.decodeAudioData(bytes);
      let peak = 0;
      for (let c = 0; c < b.numberOfChannels; c++) {
        for (const v of b.getChannelData(c)) peak = Math.max(peak, Math.abs(v));
      }
      results.push({ file: f.split('/').pop(), size, peak, duration: b.duration });
    }
    return results;
  });
  const names = files.map((s) => s.file).sort();
  assert.deepEqual(names, readdirSync('demos/apothecary/audio').sort());
  const cached = collectFiles(resolve('demos/apothecary'), resolve('.'));
  assert.deepEqual(cached.filter((f) => f.endsWith('.mp3')).map((f) => basename(f)).sort(), names);
  for (const file of files) {
    assert.ok(file.peak > 0.12 && file.peak < 0.8, JSON.stringify(file));
    assert.ok(file.file === TUNE ? file.duration > 48 && file.duration <= 50 : file.duration > 0.3 && file.duration < 3.6);
  }
  const bytes = files.reduce((n, f) => n + f.size, 0);
  assert.ok(bytes < 800_000);
  t.diagnostic(`${files.length} files, ${bytes} bytes. Peak after the mixer ${Math.max(...levels).toFixed(3)}`);

  // The shared volume reaches both the continuing song and an already started line.
  await page.evaluate(async (volume) => (await import('/host/settings.js')).settings.choose(volume, 0), abi.CHOICE_VOLUME);
  await page.waitForFunction(() => trace.stops === 1 && trace.levels.slice(-6).every((v) => v < 0.0001));
  assert.deepEqual(errors, []);
});

async function escape(page) {
  await page.keyboard.down('Escape');
  await frames(page, 3);
  await page.keyboard.up('Escape');
  await frames(page, 3);
}

test('Apothecary holds the beat behind its menu and remembers four switches on a muted phone', limits, async (t) => {
  const { page, errors } = await bench(t, { saves: { 'apothecary.wishes': '110' } });
  await press(page, { x: 760, y: 190 });
  await page.waitForFunction((at) => app.x.input[at] > 1, abi.IN_BEAT);
  await escape(page);
  await page.waitForFunction(() => trace.stops === 1);
  // A slow frame can pass between sending Escape and the game actually receiving it.
  const beat = await page.evaluate(() => trace.held);
  assert.ok(beat > 1);
  await escape(page);
  await page.waitForFunction(() => trace.starts.length === 2);
  const offset = await page.evaluate(() => trace.starts[1]);
  assert.ok(Math.abs(offset - beat * 60 / 80) < 0.01, `${offset}s after beat ${beat}`);
  await escape(page);
  const choose = async (y) => {
    await Promise.all([frames(page, 4), page.waitForTimeout(wait(430))]);
    await press(page, { x: 640, y });
  };
  // The pause screen on a 1280 by 720 page, Settings, then Sound and captions.
  await choose(497);
  await choose(433);
  for (const [row, state] of [[220, '0111'], [309, '0011'], [398, '0001'], [487, '0000'], [487, '0001']]) {
    await choose(row);
    await until(async () => await saved(page, 'apothecary.audio') === state, 'sound settings ' + state, wait(4000));
  }
  assert.equal(await saved(page, 'apothecary.wishes'), '110');
  await page.setViewportSize({ width: 390, height: 780 });
  await page.reload();
  await listen(page);
  const tap = await finger(page);
  await tap(MOSS);
  await tap(COIN);
  await until(async () => await saved(page, 'apothecary.found') === String(2 ** 27), 'a silent touch brew');
  await frames(page, 10);
  assert.ok(await page.evaluate(() => !trace.starts.length && !trace.played.length && !trace.songs.length));
  assert.deepEqual(errors, []);
});

test('Apothecary lets a finger fill a flask and pop its cork at the same spot', limits, async (t) => {
  const { page, errors } = await bench(t, { viewport: { width: 390, height: 780 } });
  const tap = await finger(page);
  // The empty flask flies to the pot and back. Only a full one will take the cork.
  await tap([0.52, 1.006, -0.45]);
  await Promise.all([frames(page, 60), page.waitForTimeout(wait(3200))]);
  await tap([0.60, 0.936, -0.335]);
  // Leave it on the bench long enough to catch a flask pushed along by its stopper.
  await Promise.all([frames(page, 50), page.waitForTimeout(wait(2500))]);
  await tap([0.52, 1.095, -0.45]);
  await heard(page, 'uncork.mp3');
  await frames(page, 12);
  assert.equal(await page.evaluate(() => trace.played.filter((p) => p.file === 'uncork.mp3').length), 1);
  assert.deepEqual(errors, []);
});

test('Apothecary keeps one welcome and song through XR, the headset menu, a hidden page and return', limits, async (t) => {
  const { page, errors } = await bench(t, { headset: true });
  await enter(page);
  await heard(page, 'come-closer.mp3');
  await page.waitForFunction((at) => app.x.input[at] > 1, abi.IN_BEAT);
  await page.evaluate(() => app.menu.show());
  await page.waitForFunction(() => app.menu.open);
  await frames(page, 20);
  const held = await page.evaluate((at) => app.x.input[at], abi.IN_BEAT);
  await frames(page, 12);
  assert.equal(await page.evaluate((at) => app.x.input[at], abi.IN_BEAT), held);
  await page.evaluate(() => app.menu.show(false));
  await page.waitForFunction(() => !app.menu.open && trace.starts.length === 2);
  await page.evaluate(() => app.session.end());
  await page.waitForFunction(() => !app.session);
  await page.evaluate(() => { document.querySelector('blood-xr').style.transform = 'translateY(200vh)'; });
  await page.waitForFunction(() => app.audio.context.state === 'suspended');
  await page.evaluate(() => { document.querySelector('blood-xr').style.transform = ''; });
  await page.waitForFunction(() => app.audio.running);
  await frames(page, 12);
  const { songs, starts, played } = await page.evaluate(() => trace);
  assert.equal(songs.length, 1);
  assert.equal(starts.length, 2);
  assert.ok(starts[1] > 0, 'the host resumed at the held beat');
  assert.equal(played.filter((p) => p.file === 'come-closer.mp3').length, 1);
  assert.deepEqual(errors, []);
});

test('Apothecary drops an unavailable greeting and late music while the brew still works', limits, async (t) => {
  const { page, errors } = await bench(t);
  let release;
  const ready = new Promise((done) => { release = done; });
  t.after(release);
  // Hold these two files past their cue. The other nine arrive as usual.
  await page.route(/\/(come-closer|moss-and-money)\.mp3$/, async (route) => { await ready; await route.continue(); });
  await page.reload();
  await listen(page);
  await ingredient(page, MOSS);
  await ingredient(page, COIN);
  await page.waitForFunction(() => trace.stops > 0);
  release();
  await page.waitForFunction(() => performance.getEntriesByType('resource').filter((r) => /\/(come-closer|moss-and-money)\.mp3$/.test(r.name)).length === 2);
  await frames(page, 20);
  const { played, starts } = await page.evaluate(() => trace);
  assert.deepEqual(played.filter((p) => p.file === 'come-closer.mp3').map((p) => p.ok), [false]);
  assert.ok(played.some((p) => p.file === 'fizz.mp3' && p.ok));
  assert.deepEqual(starts, []);
  assert.equal(await saved(page, 'apothecary.found'), String(2 ** 27));
  assert.deepEqual(errors, []);
});
