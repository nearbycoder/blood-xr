// Plays demos/nightwatch as a person would: with a mouse, with a thumb, and with two hands in a headset.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import test from 'node:test';
import { open } from './browser.mjs';

mkdirSync('dist/shots', { recursive: true });

const ready = (page) => page.waitForFunction(() => document.querySelector('blood-xr').app?.frames > 60);

/** What the demo itself would carry through a hot reload: the hour, the score, and which lanterns burn. */
const night = (page) => page.evaluate(() => {
  const text = new TextDecoder().decode(document.querySelector('blood-xr').app.x.snapshot());
  return JSON.parse(text.match(/\{\\?"night.*?\}/)[0].replaceAll('\\', ''));
});

/** Where the middle lantern hangs in a page of this size: straight ahead and a little up. */
const lantern = ({ width, height }) => [width * 0.51, height * 0.48];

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

for (const kind of ['controllers', 'hands']) {
  test(`nightwatch: in a headset, both ${kind} draw the bow`, async (t) => {
    const { page, errors, close } = await open('/demos/nightwatch/', { headset: true });
    t.after(close);
    await ready(page);
    await page.evaluate((kind) => {
      const { headset } = window;
      if (kind === 'hands') headset.primaryInputMode = 'hand';
      const bow = [-0.08, 1.45, -0.5];
      const put = (side, at, pressed) => {
        const device = headset[kind][side];
        device.position.set(...at);
        if (kind === 'hands') device.updatePinchValue(pressed ? 1 : 0);
        else device.updateButtonValue('trigger', pressed ? 1 : 0);
      };
      // The string hand goes back along the line from `aim` through the bow.
      window.pull = (aim, back, pressed) => {
        const way = aim.map((v, i) => v - bow[i]);
        const long = Math.hypot(...way);
        put('right', bow.map((v, i) => v - (way[i] / long) * back), pressed);
      };
      put('left', bow, false);
      put('right', [0.15, 1.2, -0.25], false);
    }, kind);
    await page.getByRole('button', { name: 'Enter VR' }).click();
    await page.waitForFunction(() => document.querySelector('blood-xr').app.session);
    await page.waitForTimeout(1500);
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
    await page.screenshot({ path: `dist/shots/nightwatch-${kind}.png` });
    assert.deepEqual(errors, []);
  });
}
