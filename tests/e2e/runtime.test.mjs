// Every request an experience can make of host/run.js, made by fixtures/asks and seen to happen.
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import test from 'node:test';
import * as abi from '../../host/abi.js';
import { sphere } from '../unit/assets-files.mjs';
import { open } from './browser.mjs';

const folder = 'dist/runtime-test';
mkdirSync(folder, { recursive: true });
writeFileSync(`${folder}/ball.glb`, sphere());
writeFileSync(`${folder}/chime.wav`, chime());
// Four pixels of pure green.
writeFileSync(`${folder}/green.png`, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAD0lEQVR4nGNg+M8AQhAKABvyA/1tVLjHAAAAAElFTkSuQmCC', 'base64'));
writeFileSync(`${folder}/next.html`, '<!doctype html><link rel="icon" href="data:,"><title>next</title>');
writeFileSync(`${folder}/index.html`, `<!doctype html>
  <link rel="icon" href="data:,">
  <style>html, body { margin: 0; height: 100% } canvas { width: 100%; height: 100%; display: block } button { position: fixed; top: 0; left: 0 }</style>
  <canvas></canvas><button>Enter</button>
  <script type="module">
    import { run } from '../../host/run.js';
    window.seen = { errors: [], left: 0, links: [] };
    const watch = location.search !== '?plain';
    window.app = await run(document.querySelector('canvas'), '../fixtures/asks.wasm', {
      onError: (error) => seen.errors.push(error.message),
      onLeave: () => seen.left++,
      ...(watch && { onNavigate: (url) => seen.links.push(url.href) }),
    });
    document.querySelector('button').onclick = async () => { seen.entered = false; await app.enter(); seen.entered = true; };
  </script>`);

/** Two seconds of a quiet 440 Hz tone: long enough to still be sounding when a test looks. */
function chime() {
  const n = 48000 * 2;
  const wav = Buffer.alloc(44 + n * 2);
  wav.write('RIFF', 0); wav.writeUInt32LE(36 + n * 2, 4); wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(48000, 24); wav.writeUInt32LE(96000, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34);
  wav.write('data', 36); wav.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) wav.writeInt16LE(Math.round(3000 * Math.sin(i * 0.0576)), 44 + i * 2);
  return wav;
}

async function start(t, { query = '', ...setup } = {}) {
  const it = await open('/host/abi.js', setup);
  t.after(it.close);
  const { page } = it;
  it.said = [];
  page.on('console', (m) => m.type() === 'log' && it.said.push(m.text()));
  /** Waits for a line the experience logs. */
  it.hears = async (line, ms = 10000) => {
    const until = Date.now() + ms;
    while (!it.said.includes(line)) {
      if (Date.now() > until) assert.fail(`never logged "${line}", only ${JSON.stringify(it.said)}`);
      await new Promise((done) => setTimeout(done, 20));
    }
  };
  /** Holds a key or a mouse button long enough for a frame to see it. */
  it.press = async (key) => {
    await page.keyboard.down(key);
    await frames(page, 3);
    await page.keyboard.up(key);
    await frames(page, 3);
  };
  await page.goto(new URL(`/${folder}/${query}`, page.url()).href);
  await page.waitForFunction(() => window.app?.frames > 2);
  it.errors.length = 0;
  return it;
}

const frames = (page, n) => page.evaluate(async (count) => {
  const goal = app.frames + count;
  while (app.frames < goal) await new Promise((done) => setTimeout(done, 5));
}, n);

/** What the middle of the page looks like, as [r, g, b]. */
async function middle(page) {
  const png = await page.screenshot();
  return page.evaluate(async (url) => {
    const image = await createImageBitmap(await (await fetch(url)).blob());
    const ctx = new OffscreenCanvas(image.width, image.height).getContext('2d');
    ctx.drawImage(image, 0, 0);
    return [...ctx.getImageData(image.width / 2, image.height / 2, 1, 1).data.slice(0, 3)];
  }, `data:image/png;base64,${png.toString('base64')}`);
}

/** The click in the middle also gives the canvas the keyboard. */
const click = async (page) => {
  await page.mouse.move(640, 360);
  await page.mouse.down();
  await frames(page, 3);
  await page.mouse.up();
  await frames(page, 3);
};

test('a mesh, a texture and a sound load, and are drawn and heard', async (t) => {
  const { page, errors } = await start(t);
  await page.waitForFunction((at) => app.x.out[at] > 400, abi.OUT_TRIANGLES);
  await page.waitForFunction(() => app.renderer.stats?.draws !== 0);
  let rgb;
  for (let i = 0; i < 100; i++) {
    rgb = await middle(page);
    if (rgb[1] > 120 && rgb[0] < 60 && rgb[2] < 60) break;
    await page.waitForTimeout(50);
  }
  assert.ok(rgb[1] > 120 && rgb[0] < 60 && rgb[2] < 60, `the ball should be green, not ${rgb}`);

  assert.equal(await page.evaluate(() => app.audio.voices), 0);
  // The sound's file may still be decoding at the first click.
  let voices = 0;
  for (let i = 0; i < 20 && !voices; i++) {
    await click(page);
    voices = await page.evaluate(() => app.audio.voices);
  }
  assert.equal(voices, 1, 'only the loaded sound was asked for');
  assert.deepEqual(errors, []);
});

test('what is saved comes back before the first frame of the next visit', async (t) => {
  const { page, hears, press, said, errors } = await start(t);
  await hears('visits: none');
  await click(page);
  await press('KeyE');
  await press('KeyE');
  assert.deepEqual(await page.evaluate(() => Object.entries(localStorage)), [['bxr:/dist/fixtures/asks.wasm:visits', 'éé']]);
  said.length = 0;
  await page.reload();
  await hears('visits: éé');
  // Another experience's values, and a page's own, are not handed over.
  await page.evaluate(() => {
    localStorage.clear();
    localStorage.setItem('visits', 'page');
    localStorage.setItem('bxr:/elsewhere.wasm:visits', 'other');
  });
  said.length = 0;
  await page.reload();
  await hears('visits: none');
  assert.deepEqual(errors, []);
});

test('music plays, Frame.beat counts with it, and stops', async (t) => {
  const { page, hears, press, said, errors } = await start(t);
  await click(page);
  assert.equal(await page.evaluate((at) => app.x.input[at], abi.IN_BEAT), abi.NO_BEAT);
  await press('KeyR');
  await hears('beat 0', 20000);
  await hears('beat 3');
  assert.deepEqual(said.filter((line) => line.startsWith('beat')).slice(0, 4), ['beat 0', 'beat 1', 'beat 2', 'beat 3']);
  // 120 beats a minute, by the page's clock.
  const [a, b] = await page.evaluate(async (at) => {
    const read = () => [performance.now() / 500, app.x.input[at]];
    const first = read();
    await new Promise((done) => setTimeout(done, 1000));
    const last = read();
    return [last[0] - first[0], last[1] - first[1]];
  }, abi.IN_BEAT);
  assert.ok(Math.abs(a - b) < 0.2, `${b} beats in ${a}`);
  await press('KeyR');
  await hears('beat -1');
  assert.equal(await page.evaluate((at) => app.x.input[at], abi.IN_BEAT), abi.NO_BEAT);
  assert.deepEqual(errors, []);
});

test('links go to the page, or open by themselves', async (t) => {
  const { page, press, errors } = await start(t);
  await click(page);
  await press('KeyQ');
  const here = await page.evaluate(() => new URL('next.html?from=asks', location).href);
  assert.deepEqual(await page.evaluate(() => seen.links), [here]);

  await page.goto(page.url() + '?plain');
  await page.waitForFunction(() => window.app?.frames > 2);
  await click(page);
  await page.keyboard.down('q');
  await page.waitForURL(here);
  assert.equal(await page.title(), 'next');
  assert.deepEqual(errors, []);
});

/** Enters the headset with a real click and records what its controllers are told. */
async function enter(page) {
  await page.click('button');
  await page.waitForFunction(() => app.session && seen.entered);
  await frames(page, 5);
  await page.evaluate(() => {
    window.buzzes = [];
    for (const source of app.session.inputSources) {
      const [actuator] = source.gamepad.hapticActuators;
      actuator.pulse = (strength, ms) => { buzzes.push([source.handedness, strength, ms]); return Promise.resolve(true); };
    }
  });
}

/** Presses a button on the right controller and lets it go. */
const push = async (page, id, wait = true) => {
  await page.evaluate((name) => headset.controllers.right.updateButtonValue(name, 1), id);
  if (!wait) return;
  await frames(page, 4);
  await page.evaluate((name) => headset.controllers.right.updateButtonValue(name, 0), id);
  await frames(page, 4);
};

test('in a headset: buzzes, sound and leaving, then in again', async (t) => {
  const { page, errors, said } = await start(t, { headset: true });
  for (let visit = 1; visit <= 2; visit++) {
    await enter(page);
    assert.equal(await page.evaluate((at) => app.x.input[at], abi.IN_VIEW_COUNT), 2);
    await push(page, 'trigger');
    assert.deepEqual(await page.evaluate(() => buzzes), [['left', 0.25, 40], ['right', 0.75, 60]]);
    assert.ok(await page.evaluate(() => app.audio.voices) >= 1);

    await push(page, 'a-button', false);
    await page.waitForFunction((n) => seen.left === n && !app.session, visit);
    await page.evaluate(() => headset.controllers.right.updateButtonValue('a-button', 0));
    // The page carries on where the headset stopped, with the same state.
    await frames(page, 10);
    assert.equal(await page.evaluate((at) => app.x.input[at], abi.IN_VIEW_COUNT), 1);
  }
  assert.equal(said.filter((line) => line.startsWith('visits')).length, 1, 'the experience was never restarted');
  // The page can end it too.
  await enter(page);
  await page.evaluate(() => app.leave());
  await page.waitForFunction(() => seen.left === 3 && !app.session);
  await frames(page, 5);
  assert.deepEqual(errors, []);
});

test('a trap stops the experience, tells the page and leaves the headset', async (t) => {
  const { page, errors } = await start(t, { headset: true });
  await enter(page);
  await push(page, 'thumbstick', false);
  await page.waitForFunction(() => seen.errors.length && !app.session);
  await page.evaluate(() => headset.controllers.right.updateButtonValue('thumbstick', 0));
  const stopped = await page.evaluate(async () => {
    const at = app.frames;
    await new Promise((done) => setTimeout(done, 300));
    return { more: app.frames - at, errors: seen.errors.length, left: seen.left, kind: app.error.constructor.name };
  });
  assert.deepEqual(stopped, { more: 0, errors: 1, left: 1, kind: 'RuntimeError' });
  // The page isn't lost: it can open an experience again, and that one runs.
  await page.evaluate(() => app.open('../fixtures/asks.wasm'));
  await frames(page, 10);
  assert.equal(await page.evaluate(() => app.error), null);
  await enter(page);
  assert.deepEqual(errors, []);
});

test('the same trap on a flat page', async (t) => {
  const { page, errors } = await start(t);
  await click(page);
  await page.keyboard.down('Escape');
  await page.waitForFunction(() => seen.errors.length === 1);
  await page.keyboard.up('Escape');
  assert.deepEqual(errors, []);
});
