// Listen to the host's real mixer in Chrome. Nothing in the game needs a test audio path.
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import test from 'node:test';
import { wait } from './browser.mjs';
import { ask, button, enter, frames, saved, until, visit } from './play-kit.mjs';

const press = (page, name) => page.getByRole('button', { name, exact: true }).click();

async function listen(page, abi) {
  await page.evaluate((sound) => {
    const meter = window.meter = { played: [], starts: 0, songs: 0 };
    const play = app.audio.play.bind(app.audio);
    app.audio.play = (...args) => {
      const ok = play(...args);
      const url = app.x.loads.get(sound + ' ' + args[0]);
      if (ok && url?.endsWith('.ogg')) meter.played.push(url.split('/').at(-1));
      return ok;
    };
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...args) {
      if (this.buffer?.duration > 10) {
        meter.starts++;
        meter.songs++;
        this.addEventListener('ended', () => meter.songs--, { once: true });
      }
      return start.apply(this, args);
    };
    // Take a copy after the master fader and limiter without making another audible connection.
    const connect = AudioNode.prototype.connect;
    AudioNode.prototype.connect = function (to, ...args) {
      if (to === this.context.destination) {
        AudioNode.prototype.connect = connect;
        const read = new AnalyserNode(this.context, { fftSize: 4096 });
        const samples = new Float32Array(read.fftSize);
        connect.call(this, read);
        meter.peak = () => {
          read.getFloatTimeDomainData(samples);
          return samples.reduce((top, v) => Math.max(top, Math.abs(v)), 0);
        };
      }
      return connect.call(this, to, ...args);
    };
  }, abi.LOAD_SOUND);
}

test('Playground loads the published set of short sounds and Chrome decodes every cue', async (t) => {
  const { page, errors, close, abi } = await visit('playground');
  t.after(close);
  const files = readdirSync(new URL('../../demos/playground/sounds/', import.meta.url)).filter((s) => s.endsWith('.ogg')).sort();
  const requested = await page.evaluate((kind) => [...app.x.loads].filter(([k, v]) => k.startsWith(kind + ' ') && v.startsWith('sounds/')).map(([, v]) => v.slice(7)), abi.LOAD_SOUND);
  assert.equal(requested.length, 13);
  assert.deepEqual([...requested, 'mesa-claps.ogg'].sort(), files);
  const decoded = await page.evaluate(async (names) => {
    const decoder = new OfflineAudioContext(2, 1, 48000);
    const rows = [];
    for (const name of names) {
      const response = await fetch('sounds/' + name);
      const buf = await decoder.decodeAudioData(await response.arrayBuffer());
      let peak = 0;
      for (let i = 0; i < buf.numberOfChannels; i++) {
        for (const x of buf.getChannelData(i)) peak = Math.max(peak, Math.abs(x));
      }
      rows.push({ name, length: buf.duration, channels: buf.numberOfChannels, peak });
    }
    return rows;
  }, files);
  for (const { name, length, channels, peak } of decoded) {
    const music = name === 'mesa-claps.ogg';
    assert.equal(channels, music ? 2 : 1, name);
    assert.ok(music ? Math.abs(length - 46) < 0.01 : length > 0.3 && length < 1.3, name);
    assert.ok(peak > 0.15 && peak < 0.98, name);
  }
  assert.equal(await page.evaluate(() => app.audio.context), null);
  assert.deepEqual(errors, []);
});

test('Playground wakes on Race, respects the master and all three switches, and fades home', async (t) => {
  const { page, errors, close, abi } = await visit('playground');
  t.after(close);
  await listen(page, abi);
  const choose = (value) => page.evaluate(async ([id, v]) => (await import('/host/settings.js')).settings.choose(id, v), [abi.CHOICE_VOLUME, value]);
  await page.evaluate(() => {
    const wake = app.enableAudio.bind(app);
    app.enableAudio = () => { window.shelfWoke = true; wake(); };
  });
  await press(page, 'Race');
  assert.equal(await page.evaluate(() => window.shelfWoke), true);
  await page.waitForFunction(() => app.audio.running && meter.songs === 1 && meter.played.includes('go.ogg'));
  await page.waitForFunction(() => meter.peak() > 0.01 && meter.peak() < 0.99);
  await choose(0);
  await page.waitForFunction(() => meter.peak() < 0.0001);
  await press(page, 'Take something');
  for (const channel of ['Voice', 'Effects']) await press(page, channel);
  await until(async () => await saved(page, 'playground.muted') === '6', 'only music is enabled');
  await choose(1);
  await page.waitForFunction(() => meter.peak() > 0.01);
  await press(page, 'Music');
  await page.waitForFunction(() => meter.peak() < 0.0001);
  await press(page, 'Music');
  await page.waitForFunction(() => meter.peak() > 0.01);
  await press(page, 'Stop playing');
  await page.waitForFunction(() => meter.songs === 0);
  assert.deepEqual(await page.evaluate(() => [meter.starts, meter.played.filter((v) => v === 'go.ogg').length]), [1, 1]);
  await page.reload();
  await page.waitForFunction(() => window.app?.frames > 20);
  assert.equal(await page.evaluate(() => app.audio.context), null);
  await press(page, 'Take something');
  assert.deepEqual(await page.locator('#mix button').evaluateAll((buttons) => buttons.map((b) => b.ariaPressed)), ['true', 'false', 'false']);
  assert.deepEqual(errors, []);
});

test('Playground pauses its driving cue with the headset, lands once, and clears it for a retry', async (t) => {
  const { page, errors, close, abi } = await visit('playground', { headset: true });
  t.after(close);
  await listen(page, abi);
  // A standalone player has no hall to prefetch when the headset menu opens.
  await page.evaluate(() => { app.home = ''; headset.stereoEnabled = false; });
  await enter(page);
  const jump = () => ask(page, 'play', { name: 'Big jump' });
  await jump();
  await until(async () => /comet hopper .*they ride it/.test(await ask(page, 'things')), 'at the start');
  const menu = async () => {
    await button(page, 'controllers.left', 1, 'menu');
    await frames(page, 5);
    await button(page, 'controllers.left', 0, 'menu');
    await frames(page, 5);
  };
  await button(page, 'controllers.right', 1);
  await page.waitForFunction(() => meter.songs === 1 && meter.played.includes('tread.ogg'));
  await menu();
  await page.waitForFunction(() => app.menu.open && meter.songs === 0);
  await page.waitForTimeout(wait(300));
  await menu();
  await page.waitForFunction(() => !app.menu.open && meter.songs === 1);
  await button(page, 'controllers.right', 0);
  await frames(page, 3);
  await button(page, 'controllers.right', 1);
  await page.waitForFunction(() => meter.played.some((s) => /^(bronze|silver|gold)\.ogg$/.test(s)));
  await button(page, 'controllers.right', 0);
  const result = JSON.parse(await saved(page, 'playground.medals'))['Big jump'];
  const medal = result >= 120 ? 'gold' : result >= 90 ? 'silver' : 'bronze';
  const played = await page.evaluate(() => meter.played);
  assert.ok(result >= 60 && played.includes('slipstream.ogg'));
  assert.deepEqual(played.filter((s) => !['tread.ogg', 'slipstream.ogg'].includes(s)),
    ['compress.ogg', 'release.ogg', 'airborne.ogg', 'touchdown.ogg', 'finish.ogg', medal + '.ogg']);
  await jump();
  await frames(page, 40);
  assert.deepEqual(await page.evaluate(() => [meter.songs, meter.starts]), [0, 2]);
  await page.evaluate(() => app.session.end());
  await page.waitForFunction(() => !app.session);
  await frames(page, 10);
  assert.equal(await page.evaluate(() => meter.starts), 2);
  assert.deepEqual(errors, []);
});

test('a Playground pedal wakes sound on a phone and a late song cannot follow the driver home', async (t) => {
  const viewport = { width: 360, height: 780 };
  const { page, errors, close, abi } = await visit('playground', { viewport });
  t.after(close);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  await cdp.send('Emulation.setDeviceMetricsOverride', { ...viewport, deviceScaleFactor: 1, mobile: true });
  await page.reload();
  await page.waitForFunction(() => window.app?.frames > 20);
  await listen(page, abi);
  const song = '**/sounds/mesa-claps.ogg';
  const { promise: request, resolve } = Promise.withResolvers();
  await page.route(song, resolve);
  await ask(page, 'play', { name: 'Big jump' });
  await until(async () => /comet hopper .*they ride it/.test(await ask(page, 'things')), 'seated on the runway');
  assert.equal(await page.evaluate(() => app.audio.context), null);
  const { x, y, width, height } = await page.getByRole('button', { name: 'Go', exact: true }).boundingBox();
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x + width / 2, y: y + height / 2 }] });
  await page.waitForFunction(() => meter.peak?.() > 0.01 && meter.played.includes('tread.ogg'));
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  const held = await request;
  await press(page, 'Take something');
  await press(page, 'Stop playing');
  await until(async () => !/they ride it/.test(await ask(page, 'things')), 'back on the plain');
  const done = page.waitForResponse(song);
  await held.continue();
  await (await done).finished();
  await page.waitForTimeout(wait(500));
  assert.deepEqual(await page.evaluate(() => [meter.starts, app.audio.running]), [0, true]);
  assert.deepEqual(errors, []);
});
