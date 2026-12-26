// Listen to the real player. The taps below don't play anything or change the mix.
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import test from 'node:test';
import { wait } from './browser.mjs';
import { aim, ask, button, enter, fingers, frames, haste, onPage, press, saved, visit } from './play-kit.mjs';

const song = 'sounds/steel-toe.ogg';
const shift = async (page) => JSON.parse(await ask(page, 'shift'));
async function roof(page) {
  const { car } = await shift(page);
  return onPage(page, [car[0], car[1] + 0.5, car[2]]);
}

async function listen(page, abi) {
  await page.evaluate(({ LOAD_SOUND, IN_BEAT }) => {
    const { audio, x } = app;
    const played = [], starts = [];
    let songs = 0;
    const play = audio.play.bind(audio);
    audio.play = (id, ...args) => {
      const ok = play(id, ...args);
      if (ok) played.push(x.loads.get(LOAD_SOUND + ' ' + id));
      return ok;
    };
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...args) {
      if (this.buffer?.duration > 40) {
        starts.push(args[1]);
        songs++;
        this.addEventListener('ended', () => songs--, { once: true });
      }
      return start.apply(this, args);
    };
    let meter;
    const connect = AudioNode.prototype.connect;
    AudioNode.prototype.connect = function (to, ...args) {
      if (to instanceof AudioDestinationNode) {
        meter = new AnalyserNode(this.context, { fftSize: 2048 });
        connect.call(this, meter);
      }
      return connect.call(this, to, ...args);
    };
    const samples = new Float32Array(2048);
    window.mix = () => {
      meter?.getFloatTimeDomainData(samples);
      let peak = 0;
      for (const v of samples) peak = Math.max(peak, Math.abs(v));
      return { played, starts, songs, peak, beat: x.input[IN_BEAT] };
    };
  }, { ...abi });
}

test('Breaker 09 decodes every mill cue and keeps dispatch level', async (t) => {
  const { page, errors, close, abi } = await visit('crusher');
  t.after(close);
  const files = await page.evaluate(async ({ sound, song }) => {
    const { RATE, loudness, peak } = await import('/host/audio/dsp.js');
    const decoder = new OfflineAudioContext(2, 1, RATE);
    const paths = [...app.x.loads].filter(([key]) => key.startsWith(sound + ' ')).map(([, path]) => path);
    const files = [];
    for (const path of [...paths, song]) {
      const response = await fetch(path);
      const bytes = await response.arrayBuffer();
      const size = bytes.byteLength;
      const buffer = await decoder.decodeAudioData(bytes);
      const first = buffer.getChannelData(0);
      files.push({ path, size, channels: buffer.numberOfChannels, length: buffer.duration, db: loudness(first),
        peak: Math.max(peak(first), peak(buffer.getChannelData(buffer.numberOfChannels - 1))) });
    }
    return files;
  }, { sound: abi.LOAD_SOUND, song });
  const shipped = readdirSync(new URL('../../demos/crusher/sounds/', import.meta.url)).map((s) => 'sounds/' + s);
  assert.deepEqual(files.map((f) => f.path).sort(), shipped.sort());
  for (const f of files) {
    assert.equal(f.channels, f.path === song ? 2 : 1, f.path);
    assert.ok(f.db > -40 && f.peak < 1, JSON.stringify(f));
    if (f.path.includes('/radio-')) {
      assert.ok(Math.abs(f.db + 17) < 1 && f.length < 1.9, JSON.stringify(f));
    } else if (f.path === song) {
      assert.ok(f.length >= 48 && f.length < 49 && f.size < 600_000, JSON.stringify(f));
    } else if (!f.path.includes('/mill-')) assert.ok(f.peak < 0.75, JSON.stringify(f));
  }
  assert.deepEqual(errors, []);
});

test('Breaker 09 unlocks on contact, follows volume and focus, pauses in XR and plays one song on a cached restart', async (t) => {
  const { page, errors, close, abi } = await visit('crusher', { headset: true, frames: 55 });
  t.after(close);
  assert.equal(await page.evaluate(() => app.audio.context), null);
  const requests = [];
  page.on('request', (r) => { if (r.url().endsWith(song)) requests.push(r.url()); });
  await listen(page, abi);
  await press(page, await roof(page));
  await page.waitForFunction(() => mix().beat > 0.5 && mix().peak > 0.005);
  const first = await page.evaluate(() => mix());
  assert.equal(first.played.filter((s) => s === 'sounds/radio-door.ogg').length, 1);
  assert.ok(first.played.includes('sounds/mill-blow.ogg'));
  assert.deepEqual(first.starts, [0]);
  const volume = (v) => page.evaluate(async ([key, v]) => (await import('/host/settings.js')).settings.choose(key, v), [abi.CHOICE_VOLUME, v]);
  await volume(0);
  await page.waitForFunction(() => mix().peak < 0.00001);
  await volume(0.5);
  await page.waitForFunction(() => mix().peak > 0.005);
  const hide = (value) => page.evaluate((value) => {
    Object.defineProperty(document, 'hidden', { value, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  }, value);
  await hide(true);
  await page.waitForFunction(() => !app.audio.running);
  await hide(false);
  await page.waitForFunction(() => app.audio.running && mix().peak > 0.005);
  await enter(page);
  await page.waitForFunction(() => app.menu);
  await button(page, 'controllers.left', 1, 'menu');
  await page.waitForFunction(() => app.menu.open);
  await button(page, 'controllers.left', 0, 'menu');
  await frames(page, 8);
  await page.waitForFunction(() => mix().songs === 0);
  const stopped = await page.evaluate(() => mix().beat);
  assert.ok(stopped > 0);
  await frames(page, 24);
  assert.equal(await page.evaluate(() => mix().beat), stopped);
  await button(page, 'controllers.left', 1, 'menu');
  await page.waitForFunction(() => !app.menu.open);
  await button(page, 'controllers.left', 0, 'menu');
  await page.waitForFunction((beat) => mix().beat > beat + 0.2, stopped);
  await page.evaluate(() => app.session.end());
  await page.waitForFunction(() => !app.session && mix().peak > 0.005);
  const resumed = await page.evaluate(() => mix());
  assert.equal(resumed.songs, 1);
  assert.equal(resumed.starts.length, 2);
  assert.ok(Math.abs(resumed.starts[1] - stopped * 0.6) < 0.01);
  await page.context().setOffline(true);
  await haste(page, 6);
  await page.waitForFunction(() => JSON.parse(ask('shift')).stage === 'over', null, { timeout: wait(45_000) });
  await page.waitForFunction(() => JSON.parse(ask('shift')).standing && !mix().songs && mix().peak < 0.00001);
  // The first car can already be down during the results countdown.
  await frames(page, 30);
  await haste(page, 1);
  await press(page, await roof(page));
  await page.waitForFunction(() => mix().beat > 0.2 && mix().peak > 0.005);
  const again = await page.evaluate(() => mix());
  assert.equal(again.songs, 1);
  assert.equal(again.starts.length, 3);
  assert.equal(again.starts[2], 0);
  assert.equal(requests.length, 1);
  assert.equal(again.played.filter((s) => s === 'sounds/radio-door.ogg').length, 2);
  assert.deepEqual(errors, []);
});

test('Breaker 09 saves three separate switches on a phone, leaves the car alone and stays silent after reload', async (t) => {
  const { page, errors, close, abi } = await visit('crusher', { viewport: { width: 430, height: 860 } });
  t.after(close);
  const touch = await fingers(page);
  const tap = async (at) => {
    await touch('touchStart', [at]);
    await frames(page, 5);
    await touch('touchEnd');
    await frames(page, 9);
  };
  for (const [index, mask] of [[0, '1'], [1, '3'], [2, '7']]) {
    await tap(await onPage(page, [(index - 1) * 0.435, 1.39, -2.2]));
    assert.equal(await saved(page, 'mix'), mask);
    assert.equal((await shift(page)).stage, 'waiting');
  }
  await page.reload();
  await page.waitForFunction(() => app?.frames > 40);
  await listen(page, abi);
  await tap(await roof(page));
  await page.waitForFunction(() => JSON.parse(ask('shift')).stage === 'on');
  await frames(page, 40);
  const mix = await page.evaluate(() => window.mix());
  assert.equal(mix.peak, 0);
  assert.deepEqual(mix.played, []);
  assert.deepEqual(mix.starts, []);
  assert.equal((await shift(page)).blows, 1);
  assert.deepEqual(errors, []);
});

test('Breaker 09 keeps an XR switch press out of the claws even if it slips off the plate', async (t) => {
  const { page, errors, close } = await visit('crusher', { headset: true });
  t.after(close);
  await enter(page);
  const hand = 'controllers.right';
  const from = [0.218, 1.32, -0.23];
  await aim(page, hand, from, [0, 1.985, -2.2]);
  await frames(page, 12);
  await button(page, hand, 1);
  await frames(page, 5);
  await aim(page, hand, from, [0.435, 1.985, -2.2]);
  await frames(page, 8);
  await aim(page, hand, from, [0, 0.4, -4.6]);
  await frames(page, 14);
  await button(page, hand, 0);
  await frames(page, 15);
  assert.equal(await saved(page, 'mix'), '2');
  assert.equal((await shift(page)).stage, 'waiting');
  assert.deepEqual(errors, []);
});

test('Breaker 09 still feeds and calls the next order with a damaged song, line and effect', async (t) => {
  const { page, errors, close, abi } = await visit('crusher');
  t.after(close);
  const failed = [];
  // Count requests from just the damaged visit, even on a slow initial load.
  await page.waitForLoadState('networkidle');
  await page.route(/\/(steel-toe|radio-door|mill-blow)\.ogg$/, (route) => {
    failed.push(route.request().url().split('/').pop());
    return route.fulfill({ contentType: 'audio/ogg', body: 'damaged' });
  });
  await page.reload();
  await page.waitForFunction(() => app?.frames > 55);
  await listen(page, abi);
  await press(page, await roof(page));
  await page.waitForFunction(() => JSON.parse(ask('shift')).stage === 'on');
  await ask(page, 'feed');
  await haste(page, 4);
  await page.waitForFunction(() => mix().played.includes('sounds/radio-wheel.ogg'));
  const result = await page.evaluate(() => mix());
  assert.equal((await shift(page)).cars, 1);
  assert.ok(result.played.includes('sounds/fold.ogg'));
  assert.deepEqual(result.starts, []);
  assert.deepEqual(failed.sort(), ['mill-blow.ogg', 'radio-door.ogg', 'steel-toe.ogg']);
  assert.equal(errors.length, 3, errors.join('\n'));
  for (const line of errors) assert.match(line, /decode audio data/i);
  assert.equal(await page.evaluate(() => app.error), null);
});
