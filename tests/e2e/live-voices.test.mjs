// Answers read aloud while they are made, and choosing whose voice reads them, with a stand-in for the
// model that hums a tone of its own for each voice.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { install } from '../fakes/kit.mjs';
import { copyRepo, openBrowser, startAgent } from './live-kit.mjs';
import { person, SPOTS } from './live-panel-kit.mjs';

const skip = process.platform === 'win32' && 'the stand-ins are shell scripts';

/** Lets a test look into the console, and hear what speech is sent to the ears. */
const ears = () => {
  const attach = Element.prototype.attachShadow;
  Element.prototype.attachShadow = function (options) { return attach.call(this, { ...options, mode: 'open' }); };
  const connect = AudioNode.prototype.connect;
  AudioNode.prototype.connect = function (to, ...rest) {
    if (to instanceof AudioDestinationNode && to.context.sampleRate === 24_000 && to.context instanceof AudioContext) {
      const ear = (window.ear = to.context.createAnalyser());
      ear.fftSize = 1024;
      connect.call(this, ear);
    }
    return connect.call(this, to, ...rest);
  };
  /** The loudest of the last 40 milliseconds, and the pitch of the hum. */
  window.hear = () => {
    if (!window.ear) return { loud: 0, pitch: 0 };
    const wave = new Float32Array(1024);
    window.ear.getFloatTimeDomainData(wave);
    let ups = 0;
    for (let i = 1; i < 1024; i++) if (wave[i - 1] < 0 && wave[i] >= 0) ups++;
    return { loud: Math.max(...wave.map(Math.abs)), pitch: Math.round((ups * 24_000) / 1024 / 100) * 100 };
  };
};
const PITCH = { scarlet: 200, graves: 300, countess: 400, marrow: 500, droplet: 600 };

async function visit(t, { headset = false } = {}) {
  const repo = copyRepo();
  t.after(repo.remove);
  const fakes = install(t, ['uv']);
  const agent = await startAgent(repo.dir, [], { voice: true, env: { PATH: `${fakes.bin}:${join(process.execPath, '..')}:${join(process.env.HOME ?? '', '.blood/bin')}:/usr/bin:/bin`, FAKE_FOLDER: fakes.folder } });
  t.after(() => agent.stop());
  const browser = await openBrowser({ headset });
  t.after(browser.close);
  await browser.tab.addInitScript(ears);
  if (headset) await browser.tab.addInitScript(person);
  const page = await browser.tab.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto((await agent.call('live_status')).data.to_connect.address);
  await page.waitForFunction(() => window.app?.live?.state.voices.length === 5, null, { timeout: 30_000 });
  // Until then a Mac answers in its own voice.
  for (let i = 0; i < 400 && !/voices are ready/.test(agent.errors); i++) await new Promise((on) => setTimeout(on, 20));
  const pitch = (voice) => page.waitForFunction((p) => { const { loud, pitch: now } = window.hear(); return loud > 0.2 && now === p; }, PITCH[voice], { timeout: 10_000, polling: 10 });
  return { agent, page, errors, fakes, pitch };
}

test('pieces are played as one, to the very sample', { skip, timeout: 60_000 }, async (t) => {
  const { page } = await visit(t);
  const { off, length, start, clean } = await page.evaluate(async () => {
    const { Player } = await import('/host/live/player.js');
    const whole = Int16Array.from({ length: 48_000 }, (_, i) => Math.round(9000 * Math.sin(i * 0.05) + 4000 * Math.sin(i * 0.31)));
    const bytes = new Uint8Array(whole.buffer);
    const context = new OfflineAudioContext(1, 60_000, 24_000);
    let fed;
    const all = new Promise((done) => { fed = done; });
    const player = new Player(() => context);
    // Odd sizes, so that samples are cut in half too.
    player.play(new ReadableStream({ start(c) { for (let i = 0, k = 0; i < bytes.length; k++) { const n = [1, 333, 7777, 4096][k % 4]; c.enqueue(bytes.slice(i, i + n)); i += n; } c.close(); } }), () => {});
    setTimeout(fed, 200);
    await all;
    const heard = (await context.startRendering()).getChannelData(0);
    const first = heard.findIndex((v) => v !== 0) - 1;
    let worst = 0;
    for (let i = 0; i < whole.length; i++) worst = Math.max(worst, Math.abs(heard[first + i] - whole[i] / 32768));
    return { off: worst, length: heard.length, start: first, clean: heard.slice(first + whole.length).every((v) => v === 0) };
  });
  assert.ok(start >= 0 && start < 2000, `it begins at ${start} of ${length}`);
  assert.ok(off < 1e-6, `off by ${off}`);
  assert.ok(clean);
});

test('an answer is heard while the rest is made, whole, and silenced at once', { skip, timeout: 90_000 }, async (t) => {
  const { agent, page, errors, fakes, pitch } = await visit(t);
  const box = page.locator('bxr-live-console');
  await box.getByRole('button', { name: 'Voice' }).click();
  await page.evaluate(() => {
    window.log = [];
    app.live.addEventListener('spoken', (e) => log.push(['spoken', e.detail.at]));
    app.live.addEventListener('state', (e) => { if (log.at(-1)?.[0] !== e.detail.phase) log.push([e.detail.phase, performance.now()]); });
    app.live.spoke = true;
  });
  const made = () => fakes.log.filter((l) => l.got?.id).map((l) => l.got);
  await agent.call('say', { text: 'I made `demos/pony/game.blood` **bigger**.' });
  await pitch('scarlet');
  assert.deepEqual(made().at(-1).sentences, ["I made the pony's code bigger."]);
  await page.waitForFunction(() => app.live.state.phase !== 'answering', null, { timeout: 10_000 });
  const [begin, end] = await page.evaluate(() => [log.find((l) => l[0] === 'spoken')[1], log.at(-1)[1]]);
  assert.ok(end - begin > 550 && end - begin < 1200, `30 letters are 600 ms: ${end - begin}`);
  assert.equal(await page.evaluate(() => app.live.voice.gaps), 0);
  // An agent that said it on the way has nothing to add.
  await page.evaluate(() => { window.replies = 0; app.live.addEventListener('reply', () => { replies++; }); });
  await agent.call('say', { text: ' ' });
  assert.deepEqual([await page.evaluate(() => replies), made().length], [0, 1]);

  // A second answer waits for the first. Talking ends both.
  await agent.call('say', { text: 'This is a rather long answer, and it goes on for quite some time, so there is plenty to interrupt. '.repeat(3) });
  await pitch('scarlet');
  await agent.call('say', { text: 'And another thing.' });
  const loud = await page.evaluate(async () => {
    app.live.stop();
    await new Promise((on) => setTimeout(on, 120));
    return [hear().loud, app.live.state.phase];
  });
  assert.deepEqual(loud, [0, 'idle']);
  await page.waitForTimeout(300);
  assert.equal(await page.evaluate(() => hear().loud), 0);
  assert.equal(made().filter((m) => /another/.test(m.sentences[0])).length, 0);
  assert.ok(fakes.log.some((l) => l.got?.stop), 'the making stopped too');

  // On the page: each choice is heard, and kept.
  await box.getByLabel('Voice', { exact: true }).selectOption('marrow');
  await pitch('marrow');
  assert.match(made().at(-1).sentences.join(' '), /I am Marrow/);
  await box.getByLabel('How fast').selectOption('1.25');
  await page.waitForFunction(() => app.live.state.speed === 1.25);
  await box.getByLabel('Read answers aloud').uncheck();
  assert.equal(await page.evaluate(() => app.live.state.phase), 'idle');
  const n = made().length;
  await agent.call('say', { text: 'Quietly.' });
  await page.waitForTimeout(200);
  assert.equal(made().length, n);
  await page.reload();
  await page.waitForFunction(() => window.app?.live?.state.voice === 'marrow', null, { timeout: 30_000 });
  assert.deepEqual(await page.evaluate(() => [app.live.state.speed, app.live.muted]), [1.25, true]);
  // By the agent, and that is heard even so.
  await agent.call('voice', { voice: 'droplet', say: 'Do you like this one better? I am very small.' });
  await pitch('droplet');
  assert.deepEqual(await page.evaluate(() => [app.live.state.voice, app.live.muted, app.live.state.phase]), ['droplet', false, 'answering']);
  assert.deepEqual(errors, []);
});

test('a voice is chosen on the panel in the headset', { skip, timeout: 90_000 }, async (t) => {
  const { agent, page, errors, pitch } = await visit(t, { headset: true });
  await page.getByRole('button', { name: 'Enter VR' }).click();
  await page.waitForFunction(() => window.app.x.input[3] > 0);
  const press = (spot) => page.evaluate(async (s) => {
    await me.aim('right', me.at(me.seen(), s));
    await me.press('right');
  }, spot);
  await page.evaluate(async () => {
    me.watch();
    await me.frames(5);
    me.put('left', [-0.4, 0.9, -0.1], [0, 0, 0, 1]);
    me.put('right', [0.25, 1.2, -0.3], [0, 0, 0, 1]);
    await me.frames(5);
    await me.press('left', 'y-button', 60);
    await me.frames(20);
  });
  await press(SPOTS.commands);
  await page.evaluate(() => me.frames(20));
  const item = (n, i) => {
    const rows = Math.ceil(n / 2), high = 0.032 + 0.034 + 0.0133 + rows * 0.040 + 0.009 * (rows + 1);
    return [i === n - 1 && n % 2 ? 0 : i % 2 ? 0.0845 : -0.0845, -high / 2 + 0.036 + (rows - 1 - Math.floor(i / 2)) * 0.049];
  };
  // Bigger, Smaller, Take it away, What is this?, Yes, No, spin, Voice.
  await press(item(8, 7));
  await page.evaluate(() => me.frames(20));
  // Scarlet, Graves, Countess, Marrow, Droplet, the pace, Don't speak.
  await press(item(7, 3));
  await pitch('marrow');
  assert.equal(await page.evaluate(() => app.live.state.voice), 'marrow');
  await page.evaluate(() => me.frames(20));
  await press(item(7, 5));
  await page.waitForFunction(() => app.live.state.speed === 1.25);
  await page.evaluate(() => me.frames(20));
  await press(item(7, 6));
  await page.waitForFunction(() => app.live.muted === true);
  await page.evaluate(() => me.frames(20));
  await press(item(7, 6));
  await page.waitForFunction(() => app.live.muted === false);
  // In a headset every answer is read, however the question came.
  await agent.call('say', { text: 'This is read to you.' });
  await pitch('marrow');
  assert.deepEqual(errors, []);
});
