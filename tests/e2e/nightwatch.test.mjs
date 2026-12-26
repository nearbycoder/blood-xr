// Plays demos/nightwatch as a person would: with a mouse, with a thumb, and with two hands in a headset.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import test from 'node:test';
import { LOAD_SOUND } from '../../host/abi.js';
import { open, wait } from './browser.mjs';
import { button, drag, enter, frames, haste, press, visit } from './play-kit.mjs';

mkdirSync('dist/shots', { recursive: true });

const ready = (page) => page.waitForFunction(() => document.querySelector('blood-xr').app?.frames > 60);

/** What the demo itself would carry through a hot reload: the hour, the score, and which lanterns burn. */
const night = (page) => page.evaluate(() => {
  const text = new TextDecoder().decode(document.querySelector('blood-xr').app.x.snapshot());
  return JSON.parse(text.match(/\{\\?"night.*?\}/)[0].replaceAll('\\', ''));
});

/** Where the middle lantern hangs in a page of this size: straight ahead and a little up. */
const lantern = ({ width, height }) => [width * 0.51, height * 0.48];

/** What the world tells an agent, so that a test needn't wait minutes for a dawn. */
const tool = (page, name, args = {}) => page.evaluate(([name, args]) =>
  JSON.parse(document.querySelector('blood-xr').app.x.command(JSON.stringify({ op: 'tool', name, args }))).result, [name, args]);

async function until(what, seconds, step) {
  const end = Date.now() + seconds * 1000;
  while (Date.now() < end) {
    await step();
    if (await what()) return;
  }
  assert.fail(`not within ${seconds} s`);
}

test('nightwatch: a mouse lights the lanterns, hits bats, and the score counts', async (t) => {
  const { page, errors, close } = await open('/demos/nightwatch/');
  t.after(close);
  await ready(page);
  await page.waitForTimeout(1200);
  await page.screenshot({ path: 'dist/shots/nightwatch-title.png' });
  assert.equal((await night(page)).night, false);

  const shoot = async (x, y) => {
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x, y + 80, { steps: 4 });
    await page.mouse.move(x, y + 160, { steps: 4 });
    await page.waitForTimeout(80);
    await page.mouse.up();
    await page.waitForTimeout(220);
  };
  await until(async () => (await night(page)).night, 15, () => shoot(...lantern(page.viewportSize())));
  await page.waitForTimeout(2600);
  assert.equal((await night(page)).lit, 31);

  // The first swarm comes for the middle of the page.
  let shots = 0;
  await until(async () => (await night(page)).score >= 20, 40, async () => {
    shots += 1;
    await shoot(640 + Math.sin(shots * 1.7) * 90, 235 + Math.cos(shots * 2.3) * 60);
  });
  await page.screenshot({ path: 'dist/shots/nightwatch-play.png' });
  assert.deepEqual(errors, []);
});

test('nightwatch: a thumb on a phone begins the night', async (t) => {
  const { page, errors, close } = await open('/demos/nightwatch/', { viewport: { width: 390, height: 844 } });
  t.after(close);
  await ready(page);
  await page.waitForTimeout(1200);
  const cdp = await page.context().newCDPSession(page);
  const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
  const [x, y] = lantern(page.viewportSize());
  await until(async () => (await night(page)).night, 15, async () => {
    await touch('touchStart', x, y);
    for (let i = 1; i <= 8; i++) {
      await touch('touchMove', x, y + i * 24);
      await page.waitForTimeout(16);
    }
    await page.waitForTimeout(80);
    await touch('touchEnd');
    await page.waitForTimeout(500);
  });
  await page.screenshot({ path: 'dist/shots/nightwatch-phone.png' });
  assert.deepEqual(errors, []);
});

test('nightwatch: cancelling a phone draw spends nothing and a fresh release lights the lantern once', async (t) => {
  const viewport = { width: 390, height: 844 };
  const { page, errors, close } = await visit('nightwatch', { viewport, frames: 80 });
  t.after(close);
  await page.waitForTimeout(1200);
  const cdp = await page.context().newCDPSession(page);
  const [x, y] = lantern(viewport);
  await page.evaluate((load) => {
    const { audio, x } = window.app;
    const play = audio.play.bind(audio);
    // Only a player's arrow sounds the cord. The idle demonstration can twang too.
    window.shots = 0;
    audio.play = (id, ...args) => {
      if (x.loads.get(load + ' ' + id)?.endsWith('nightwatch-cord.mp3')) window.shots++;
      return play(id, ...args);
    };
  }, LOAD_SOUND);
  const touch = (type, touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
  const draw = async (end) => {
    await touch('touchStart', [{ x, y }]);
    for (let i = 1; i <= 8; i++) {
      await touch('touchMove', [{ x, y: y + viewport.height * 0.21 * i / 8 }]);
      await page.waitForTimeout(24);
    }
    await page.waitForTimeout(95);
    await touch(end, []);
    await page.waitForTimeout(1050);
  };
  const before = await night(page);
  await draw('touchCancel');
  const after = await night(page);
  assert.equal(after.night, false);
  assert.equal(after.lit, 0);
  assert.equal(after.score, 0);
  assert.deepEqual([after.ember, after.silver], [before.ember, before.silver]);
  assert.equal(await page.evaluate(() => window.shots), 0);
  await draw('touchEnd');
  assert.equal((await night(page)).night, true);
  assert.equal(await page.evaluate(() => window.shots), 1);
  assert.deepEqual(errors, []);
});

test('nightwatch: the lantern respects the same lock as the button below it', async (t) => {
  const { page, errors, close } = await visit('nightwatch', { frames: 80, viewport: { width: 1280, height: 720 } });
  t.after(close);
  const [x, y] = lantern(page.viewportSize());
  for (const [arrow, which] of [[782, 1], [498, 0]]) {
    await press(page, { x: arrow, y: 527 });
    assert.equal((await night(page)).which, which);
    await drag(page, { x, y }, { x, y: y + 151 });
    await frames(page, 30);
    const state = await night(page);
    assert.equal(state.night, which === 0);
    assert.equal(Boolean(state.lit), which === 0);
  }
  assert.deepEqual(errors, []);
});

test('nightwatch: a fresh build takes over a paused wave and waits for Escape', async (t) => {
  const { page, errors, close } = await visit('nightwatch', { frames: 65 });
  t.after(close);
  await tool(page, 'begin', { night: 4 });
  await until(async () => (await night(page)).time > 3.1, wait(12), () => frames(page, 6));
  await page.keyboard.press('Escape');
  await frames(page, 5);
  const before = await night(page);
  assert.ok(before.paused && before.lit === 31);
  const carried = await page.evaluate(() => {
    const { x } = window.app;
    const fresh = x.constructor.of(x.module);
    const report = fresh.resume(fresh.snapshot(), x.snapshot());
    window.app.swap(fresh).free();
    return report.ok;
  });
  assert.equal(carried, true);
  await frames(page, 15);
  assert.deepEqual(await night(page), before);
  await page.keyboard.press('Escape');
  await until(async () => (await night(page)).time > before.time + 0.1, wait(10), () => frames(page, 5));
  assert.equal((await night(page)).paused, false);
  assert.deepEqual(errors, []);
});

test('nightwatch: Escape stops the night, and Escape again goes on with it', async (t) => {
  const { page, errors, close } = await open('/demos/nightwatch/');
  t.after(close);
  await ready(page);
  await tool(page, 'begin', { night: 1 });
  await page.waitForTimeout(1500);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(400);
  const { time, paused } = await night(page);
  assert.equal(paused, true);
  await page.waitForTimeout(900);
  await page.screenshot({ path: 'dist/shots/nightwatch-pause.png' });
  assert.equal((await night(page)).time, time, 'the night went on behind the menu');
  await page.keyboard.press('Escape');
  await until(async () => (await night(page)).time > time, 8, () => page.waitForTimeout(100));
  assert.equal((await night(page)).paused, false);
  assert.deepEqual(errors, []);
});

test('nightwatch: a night that was held is still held on the next visit', async (t) => {
  const { page, errors, close } = await open('/demos/nightwatch/');
  t.after(close);
  await ready(page);
  const before = (await night(page)).book;
  await tool(page, 'begin', { night: 1 });
  await page.waitForTimeout(500);
  await tool(page, 'hour', { share: 0.985 });
  await until(async () => !(await night(page)).night, 20, () => page.waitForTimeout(200));
  const { book } = await night(page);
  assert.notEqual(book, before);
  await page.waitForTimeout(3000);
  await page.screenshot({ path: 'dist/shots/nightwatch-dawn.png' });
  await page.reload();
  await ready(page);
  await page.waitForTimeout(500);
  assert.equal((await night(page)).book, book);
  assert.deepEqual(errors, []);
});

for (const [kind, holds] of [['controllers', 'left'], ['hands', 'left'], ['controllers', 'right'], ['hands', 'right']]) {
  test(`nightwatch: in a headset, both ${kind} draw the bow, held in the ${holds}`, async (t) => {
    const { page, errors, close } = await open('/demos/nightwatch/', { headset: true });
    t.after(close);
    await ready(page);
    await page.evaluate(([kind, holds]) => {
      const { headset } = window;
      if (kind === 'hands') headset.primaryInputMode = 'hand';
      const side = holds === 'left' ? 1 : -1;
      const draws = holds === 'left' ? 'right' : 'left';
      const bow = [-0.08 * side, 1.45, -0.5];
      const put = (which, at, pressed) => {
        const device = headset[kind][which];
        device.position.set(...at);
        if (kind === 'hands') device.updatePinchValue(pressed ? 1 : 0);
        else device.updateButtonValue('trigger', pressed ? 1 : 0);
      };
      // The string hand goes back along the line from `aim` through the bow.
      window.pull = (aim, back, pressed) => {
        const way = aim.map((v, i) => v - bow[i]);
        const long = Math.hypot(...way);
        put(draws, bow.map((v, i) => v - (way[i] / long) * back), pressed);
      };
      put(holds, bow, false);
      put(draws, [0.15 * side, 1.2, -0.25], false);
    }, [kind, holds]);
    await page.getByRole('button', { name: 'Enter VR' }).click();
    await page.waitForFunction(() => document.querySelector('blood-xr').app.session);
    await page.waitForTimeout(1500);
    if (holds === 'right') {
      // The empty hand takes the bow: a squeeze, or a fist while the other is open.
      const take = (on) => page.evaluate(([kind, on]) => {
        const { headset } = window;
        if (kind === 'controllers') return headset.controllers.right.updateButtonValue('squeeze', on ? 1 : 0);
        headset.hands.left.poseId = 'open';
        headset.hands.right.poseId = on ? 'fist' : 'default';
      }, [kind, on]);
      await take(true);
      await page.waitForTimeout(700);
      await take(false);
      await page.waitForTimeout(400);
    }
    const pull = async (back, pressed, ms) => {
      await page.evaluate((a) => window.pull([0.14, 2, -5.2], ...a), [back, pressed]);
      await page.waitForTimeout(ms);
    };
    await until(async () => (await night(page)).night, 15, async () => {
      await pull(0.2, false, 120);
      await pull(0.2, true, 120);
      for (let i = 1; i <= 8; i++) await pull(0.2 + i * 0.055, true, 30);
      await pull(0.64, true, 120);
      await pull(0.64, false, 500);
    });
    await page.screenshot({ path: `dist/shots/nightwatch-${kind}-${holds}.png` });
    assert.deepEqual(errors, []);
  });
}

test('nightwatch: a tracked silver shot breaks stone between two full swarms', async (t) => {
  const { page, errors, close } = await visit('nightwatch', { headset: true });
  t.after(close);
  await enter(page);
  await page.evaluate(() => {
    // Send it while only the middle flame is lit, so we know where to aim. Slow the
    // script clock to leave just these creatures in the sky. They fly at full speed.
    window.ask('begin', { night: 4 });
    window.ask('pace', { rate: 0.1 });
    window.ask('send', { what: 'stone' });
    const { left, right } = window.headset.controllers;
    left.position.set(-0.08, 1.45, -0.5);
    right.position.set(-0.09, 1.40, -0.30);
  });
  const reach = (second) => until(async () => (await night(page)).time >= second / 10, wait(30), () => frames(page, 2));
  await haste(page, 4);
  await reach(9);
  for (const from of ['left', 'right']) {
    assert.equal(await tool(page, 'send', { what: 'swarm', from, bats: 26 }), 'On its way.');
  }
  await haste(page, 1);
  for (let i = 0; i < 2; i++) {
    await button(page, 'controllers.right', 1, 'a-button');
    await frames(page, 3);
    await button(page, 'controllers.right', 0, 'a-button');
    await frames(page, 3);
  }
  await reach(11.5);
  await button(page, 'controllers.right', 1);
  await frames(page, 5);
  await page.evaluate(() => window.headset.controllers.right.position.set(-0.11, 1.30, 0.14));
  await reach(13.9);
  assert.equal((await night(page)).silver, 1);
  await button(page, 'controllers.right', 0);
  await until(async () => (await night(page)).score >= 60, wait(5), () => frames(page, 3));
  assert.equal((await night(page)).silver, 0);
  // Both stone slots are free again, even if bats also scored on the way through.
  for (const from of ['left', 'right']) assert.equal(await tool(page, 'send', { what: 'stone', from }), 'On its way.');
  assert.deepEqual(errors, []);
});

test('nightwatch: losing the only controller keeps the silver arrow for the next draw', async (t) => {
  const { page, errors, close } = await visit('nightwatch', { headset: true });
  t.after(close);
  await page.evaluate(() => {
    headset.controllers.left.connected = false;
    headset.controllers.right.position.set(0.12, 1.45, -0.5);
  });
  await enter(page);
  await tool(page, 'begin', { night: 2 });
  const pass = async (seconds) => {
    const end = (await night(page)).time + seconds;
    await until(async () => (await night(page)).time >= end, wait(10), () => frames(page, 3));
  };
  await pass(1);
  const press = (value, name) => button(page, 'controllers.right', value, name);
  await press(1, 'a-button');
  await frames(page, 3);
  await press(0, 'a-button');
  await press(1);
  await pass(1);
  await page.evaluate(() => { headset.controllers.right.connected = false; });
  await pass(0.6);
  assert.equal((await night(page)).silver, 1, 'no shot on tracking loss');
  await page.evaluate(() => { headset.controllers.right.connected = true; });
  await frames(page, 5);
  await press(0);
  await frames(page, 5);
  assert.equal((await night(page)).silver, 1, 'no shot on reopening the hand');
  await press(1);
  await pass(1);
  await press(0);
  await frames(page, 5);
  assert.equal((await night(page)).silver, 0, 'a fresh draw still fires');
  assert.deepEqual(errors, []);
});

/** The middle brightness, out of 255, of a square 24 pixels wide round each place in a picture of the page. */
const brightness = async (page, path, places) => {
  const picture = (await page.screenshot({ path })).toString('base64');
  return page.evaluate(async ([picture, places]) => {
    const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${picture}`)).blob());
    const c = new OffscreenCanvas(image.width, image.height).getContext('2d');
    c.drawImage(image, 0, 0);
    return places.map(([x, y]) => {
      const { data } = c.getImageData(x - 12, y - 12, 24, 24);
      const all = Array.from({ length: 576 }, (_, i) => Math.max(...data.slice(i * 4, i * 4 + 3)));
      return all.sort((a, b) => a - b)[288];
    });
  }, [picture, places]);
};

// Clear lenses see less to the sides, so there the windows are smaller and nearer to each other.
for (const [blend, windows] of [['alpha-blend', [[270, 330], [1000, 330]]], ['additive', [[650, 305], [788, 305]]]]) {
  test(`nightwatch: in a real room (${blend}) the town is seen through the windows and nowhere else`, async (t) => {
    const { page, errors, close } = await open('/demos/nightwatch/', { headset: true });
    t.after(close);
    await page.addInitScript({ content: `
      window.headset = new IWER.XRDevice({ ...IWER.metaQuest3, environmentBlendModes: { 'immersive-vr': 'opaque', 'immersive-ar': '${blend}' } });
      window.headset.installRuntime({ forceInstall: true });
      window.headset.position.set(0, 1.6, 0.3);` });
    await page.reload();
    await ready(page);
    await page.getByRole('button', { name: 'Enter AR' }).click();
    await page.waitForFunction(() => document.querySelector('blood-xr').app.session);
    await page.waitForTimeout(500);
    await tool(page, 'begin', { night: 0 });
    await page.waitForTimeout(1500);
    // What is lit in two of the windows, then the room: over the windows, in the corners, and by the floor.
    const seen = await brightness(page, `dist/shots/nightwatch-ar-${blend}.png`,
      [...windows, [640, 120], [40, 40], [1240, 40], [540, 640], [780, 640]]);
    assert.ok(seen.slice(0, 2).every((v) => v > 20), `the town is lit in both windows: ${seen}`);
    assert.ok(seen.slice(2).every((v) => v <= 2), `nothing hangs over the room: ${seen}`);
    assert.deepEqual(errors, []);
  });
}
