import assert from 'node:assert/strict';
import { readdirSync, statSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { collectFiles } from '../../host/pwa/build.mjs';
import { wait } from './browser.mjs';
import { ask, button, enter, fingers, frames, onPage, press, saved, visit } from './play-kit.mjs';

const timeout = wait(60_000);
const ready = (page) => page.waitForFunction(() => window.app?.frames > 12 && JSON.parse(ask('where')).guns[0].here);
const drill = (page, which) => ask(page, 'drill', { which });
const untilRun = (page) => page.waitForFunction(() => JSON.parse(ask('where')).drill === 'Phase.Run');

// Observe the host's real decoded voices, song offsets and final output. No test sound is played.
async function listen(page) {
  await page.evaluate(async () => {
    const { LOAD_SOUND } = await import('/host/abi.js');
    const audio = app.audio;
    const heard = window.heard = [];
    const songs = window.songs = [];
    const { play } = audio;
    const file = (id) => app.x.loads.get(LOAD_SOUND + ' ' + id)?.split('/').pop();
    audio.play = function (id, gain, pitch, ...rest) {
      const played = play.call(this, id, gain, pitch, ...rest);
      if (played && file(id)) heard.push({ name: file(id), at: this.now(), gain, carry: rest[3] });
      return played;
    };
    const { start } = AudioBufferSourceNode.prototype;
    AudioBufferSourceNode.prototype.start = function (when, offset, ...rest) {
      if (this.buffer?.duration > 40) {
        const song = { when, offset };
        songs.push(song);
        this.addEventListener('ended', () => { song.end = audio.now(); });
      }
      return start.call(this, when, offset, ...rest);
    };
    // Read both the music bus and what reaches the speakers after master gain and limiting.
    const { connect } = WaveShaperNode.prototype;
    WaveShaperNode.prototype.connect = function (to, ...rest) {
      const result = connect.call(this, to, ...rest);
      if (to instanceof AudioDestinationNode) {
        const meter = new AnalyserNode(this.context, { fftSize: 4096 });
        connect.call(this, meter);
        const samples = new Float32Array(meter.fftSize);
        const peak = (node) => {
          node.getFloatTimeDomainData(samples);
          let top = 0;
          for (const s of samples) top = Math.max(top, Math.abs(s));
          return top;
        };
        window.mix = { peak: 0, music: 0, now: 0 };
        requestAnimationFrame(() => {
          const music = new AnalyserNode(meter.context, { fftSize: meter.fftSize });
          audio.musicInput.connect(music);
          const read = () => {
            mix.now = peak(meter);
            mix.peak = Math.max(mix.peak, mix.now);
            mix.music = Math.max(mix.music, peak(music));
            requestAnimationFrame(read);
          };
          read();
        });
      }
      return result;
    };
  });
}

test('the first plate run starts quietly, sounds six distinct hits and calls the earned result once', { timeout }, async (t) => {
  const { page, errors, close } = await visit('dry-fire');
  t.after(close);
  await listen(page);
  await ready(page);
  assert.equal(await page.evaluate(() => app.audio.running || app.audio.voices || heard.length || songs.length), 0);
  const game = JSON.parse(await ask(page, 'where'));
  await press(page, await onPage(page, game.guns[0].mid));
  await press(page, { x: 203, y: 487 }); // Six plates
  await untilRun(page);
  for (const i of [1, 4, 0, 5, 2, 3]) {
    await press(page, await onPage(page, [-3.35 + i * 0.32, 1.075, -12]));
    await page.waitForTimeout(wait(120));
  }
  await page.waitForFunction(() => JSON.parse(ask('where')).drill === 'Phase.Done');
  const result = JSON.parse(await ask(page, 'where'));
  assert.equal(result.down, 6);
  const medal = result.platesBest <= 5.5 ? 'gold' : result.platesBest <= 10 ? 'silver' : result.platesBest <= 20 ? 'bronze' : 'complete';
  await page.waitForFunction((file) => heard.some((e) => e.name === file), 'call-' + medal + '.ogg');
  const audio = await page.evaluate(() => ({ heard, songs, mix }));
  assert.equal(audio.songs.length, 1);
  assert.equal(audio.songs[0].offset, 0);
  assert.ok(audio.mix.music > 0.001 && audio.mix.peak > 0.04 && audio.mix.peak < 0.99, JSON.stringify(audio.mix));
  const cues = (prefix) => audio.heard.filter((e) => e.name.startsWith(prefix));
  assert.equal(cues('dry-buzz').length, 1);
  assert.equal(cues('dry-pistol').length, 6);
  assert.equal(cues('range-ting').length, 6);
  assert.ok(cues('range-ting').every((e) => e.carry === 8));
  const calls = cues('call-');
  assert.deepEqual(calls.map((e) => e.name), ['call-wait.ogg', 'call-' + medal + '.ogg']);
  assert.ok(calls[0].at + 1.27 < cues('dry-buzz')[0].at);
  // Let the last word land, then choose rapidly while the score is still up.
  await page.waitForFunction((at) => app.audio.now() > at + 1.3, calls[1].at);
  await page.evaluate(() => { for (const which of ['rush', 'table', 'plates']) ask('drill', { which }); });
  await untilRun(page);
  const replay = await page.evaluate(() => ({ songs, calls: heard.filter((e) => e.name.startsWith('call-')) }));
  assert.equal(replay.songs.length, 2);
  assert.equal(replay.songs[1].offset, 0);
  assert.ok(replay.songs[0].end <= replay.songs[1].when + 0.1);
  assert.deepEqual(replay.calls.slice(2).map((e) => e.name), ['call-six.ogg']);
  await drill(page, 'free');
  await page.waitForFunction(() => songs[1].end);
  assert.deepEqual(errors, []);
});

test('the mix set on the bench survives a phone visit, master mute and tab suspension', { timeout }, async (t) => {
  const { page, errors, close } = await visit('dry-fire');
  t.after(close);
  await ready(page);
  for (const [x, y] of [[297, 523], [201, 540], [280, 435], [216, 463], [216, 486]]) await press(page, { x, y });
  assert.equal(await saved(page, 'voice'), '0');
  assert.equal(await saved(page, 'effects'), '0');
  assert.equal(await saved(page, 'music'), '5');
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await ready(page);
  await listen(page);
  const finger = await fingers(page);
  await finger('touchStart', [{ x: 53, y: 296 }]);
  await page.waitForTimeout(wait(60));
  await finger('touchEnd');
  await untilRun(page);
  await page.waitForFunction(() => window.mix?.music > 0.001 && mix.peak > 0.001);
  assert.deepEqual(await page.evaluate(() => heard), []);
  const volume = (gain) => page.evaluate(async (gain) => {
    const { settings } = await import('/host/settings.js');
    settings.choose((await import('/host/abi.js')).CHOICE_VOLUME, gain);
  }, gain);
  await volume(0);
  await page.waitForTimeout(wait(350));
  assert.ok(await page.evaluate(() => mix.now < 0.0001));
  const hide = (value) => page.evaluate((hidden) => {
    Object.defineProperty(document, 'hidden', { value: hidden, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  }, value);
  await hide(true);
  await page.waitForFunction(() => !app.audio.running);
  await hide(false);
  await page.waitForFunction(() => app.audio.running);
  await volume(0.6);
  await page.waitForFunction(() => mix.now > 0.001);
  assert.equal(await page.evaluate(() => songs.length), 1);
  assert.deepEqual(errors, []);
});

test('the headset menu and two lost controllers each pause one song and resume at the same beat', { timeout }, async (t) => {
  const { page, errors, close } = await visit('dry-fire', { headset: true });
  t.after(close);
  // The standalone player has no hall for the menu to preload.
  await page.evaluate(() => document.querySelector('blood-xr').setAttribute('home', ''));
  await ready(page);
  await listen(page);
  await enter(page);
  await drill(page, 'rush');
  await untilRun(page);
  await page.waitForFunction(() => songs.length === 1);
  const menu = async (open) => {
    await button(page, 'controllers.left', 1, 'menu');
    await page.waitForTimeout(wait(90));
    await button(page, 'controllers.left', 0, 'menu');
    await page.waitForFunction((open) => app.menu.open === open, open);
  };
  await menu(true);
  await page.waitForFunction(() => songs[0].end);
  const stopped = JSON.parse(await ask(page, 'where'));
  await frames(page, 14);
  assert.equal(JSON.parse(await ask(page, 'where')).elapsed, stopped.elapsed);
  await menu(false);
  await page.waitForFunction(() => songs.length === 2);
  const connect = (value) => page.evaluate((connected) => {
    for (const hand of Object.values(headset.controllers)) hand.connected = connected;
  }, value);
  await frames(page, 30);
  await connect(false);
  await page.waitForFunction(() => JSON.parse(ask('where')).paused && songs[1].end);
  await connect(true);
  await page.waitForFunction(() => songs.length === 3 && !JSON.parse(ask('where')).paused);
  await page.evaluate(() => app.session.end());
  await page.waitForFunction(() => !app.session);
  await frames(page, 35);
  const audio = await page.evaluate(() => ({ songs, heard }));
  assert.equal(audio.songs.length, 3);
  for (let i = 1; i < 3; i++) {
    const prev = audio.songs[i - 1];
    const resumed = audio.songs[i];
    const at = prev.offset + prev.end - prev.when;
    assert.ok(resumed.offset > 0 && Math.abs(at - resumed.offset) < 0.65, JSON.stringify(audio.songs));
  }
  assert.equal(audio.heard.filter((e) => e.name === 'call-wait.ogg').length, 1);
  assert.deepEqual(errors, []);
});

test('a late song is dropped and a new drill can play it from the beginning', { timeout }, async (t) => {
  const { page, errors, close } = await visit('dry-fire');
  t.after(close);
  await ready(page);
  await listen(page);
  let request;
  await page.route('**/sounds/last-light.ogg', (r) => { request = r; }, { times: 1 });
  await press(page, { x: 203, y: 487 });
  await untilRun(page);
  await frames(page, 16);
  const response = page.waitForResponse('**/sounds/last-light.ogg');
  await request.continue();
  await (await response).finished();
  await frames(page, 40);
  assert.deepEqual(await page.evaluate(() => songs), []);
  await drill(page, 'table');
  await page.waitForFunction(() => songs.length === 1 && mix.music > 0.001);
  assert.equal(await page.evaluate(() => songs[0].offset), 0);
  assert.deepEqual(errors, []);
});

test('every shipped sound is referenced, cached and decodes with headroom on the range', { timeout }, async (t) => {
  const { page, errors, close, abi } = await visit('dry-fire');
  t.after(close);
  await ready(page);
  const folder = new URL('../../demos/dry-fire/sounds/', import.meta.url);
  const files = readdirSync(folder).filter((s) => s.endsWith('.ogg')).sort();
  const cached = new Set(collectFiles(fileURLToPath(new URL('../', folder)), fileURLToPath(new URL('../../', import.meta.url))));
  for (const f of files) assert.ok(cached.has(fileURLToPath(new URL(f, folder))), f);
  assert.ok(cached.has(fileURLToPath(new URL('../../host/audio/song.js', import.meta.url))));
  const requested = await page.evaluate((kind) => [...app.x.loads].filter(([k]) => k.startsWith(kind + ' ')).map(([, name]) => name.split('/').pop()), abi.LOAD_SOUND);
  assert.deepEqual([...requested, 'last-light.ogg'].sort(), files);
  const added = files.filter((s) => !s.startsWith('dry-'));
  assert.equal(added.length, 18);
  assert.ok(added.reduce((sum, name) => sum + statSync(new URL(name, folder)).size, 0) < 450 * 1024);
  const stats = await page.evaluate(async (names) => {
    const { loudness, peak, RATE } = await import('/host/audio/dsp.js');
    const decoder = new OfflineAudioContext(2, 1, RATE);
    const stats = [];
    for (const name of names) {
      const res = await fetch('sounds/' + name);
      if (!res.ok) throw new Error(name + ' ' + res.status);
      const b = await decoder.decodeAudioData(await res.arrayBuffer());
      const data = Array.from({ length: b.numberOfChannels }, (_, i) => b.getChannelData(i));
      stats.push({ name, seconds: b.duration, channels: data.length, peak: Math.max(...data.map(peak)), loud: Math.max(...data.map(loudness)) });
    }
    return stats;
  }, files);
  for (const s of stats) {
    assert.ok(s.peak <= 1 && s.peak > 0.001 && s.seconds > 0, JSON.stringify(s));
    if (!added.includes(s.name)) continue;
    const song = s.name === 'last-light.ogg';
    assert.equal(s.channels, song ? 2 : 1);
    assert.ok(s.peak < 0.8 && s.loud > -22 && s.loud < -9, JSON.stringify(s));
    if (song) assert.equal(s.seconds, 42);
    if (s.name.startsWith('call-')) assert.ok(s.seconds < 1.8 && Math.abs(s.loud + 16.5) < 0.5, JSON.stringify(s));
  }
  assert.deepEqual(errors, []);
});
