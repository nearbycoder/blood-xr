// The same kart with a pair of controllers, a single hand, and the controls on a phone.
import assert from 'node:assert/strict';
import test from 'node:test';
import { wait } from './browser.mjs';
import { ask, button, enter, frames, until, visit } from './play-kit.mjs';

test('a controller boards the starter kart and a closed hand must move before it drives', async (t) => {
  const { page, close, errors } = await visit('playground', { headset: true });
  t.after(close);
  await page.evaluate(() => {
    headset.stereoEnabled = false;
    for (const side of ['left', 'right']) {
      const x = side === 'left' ? -0.2 : 0.2;
      headset.controllers[side].position.set(x, 1.1, -0.35);
      headset.hands[side].position.set(x, 1.1, -0.35);
      headset.hands[side].poseId = 'default';
    }
  });
  await enter(page);
  const seat = async (sit) => {
    await button(page, 'controllers.right', 1, 'b-button');
    await frames(page, 5);
    await button(page, 'controllers.right', 0, 'b-button');
    await frames(page, 5);
    await until(async () => /kart \(\d+\) at \[[^\]]+\], they ride it/.test(await ask(page, 'things')) === sit, sit ? 'in the kart' : 'out of the kart');
  };
  const position = async () => (await ask(page, 'things')).match(/kart \(\d+\) at \[([-\d.]+),[-\d.]+,([-\d.]+)\]/).slice(1).map(Number);
  await seat(true);
  await seat(false);
  await seat(true);
  await page.evaluate(() => { headset.primaryInputMode = 'hand'; });
  await frames(page, 12);
  const [x, z] = await position();
  const distance = async () => { const [a, b] = await position(); return Math.hypot(a - x, b - z); };
  await page.evaluate(() => { headset.hands.right.poseId = 'fist'; });
  await page.waitForTimeout(wait(700));
  assert.ok(await distance() < 0.3, 'one fist at rest');
  await page.evaluate(() => { headset.hands.right.connected = false; });
  await page.waitForTimeout(wait(300));
  await page.evaluate(() => {
    headset.hands.right.position.z = -0.55;
    headset.hands.right.connected = true;
  });
  await page.waitForTimeout(wait(700));
  assert.ok(await distance() < 0.3, 'a new grip after losing tracking starts at rest');
  await page.evaluate(() => { headset.hands.right.position.z -= 0.14; });
  await until(async () => await distance() > 2, 'one hand pushes the wheel');
  await page.evaluate(() => { headset.primaryInputMode = 'controller'; });
  await frames(page, 6);
  await seat(false);
  assert.deepEqual(errors, []);
});

test('a narrow phone can steer, rise and descend after switching from a race', async (t) => {
  const viewport = { width: 360, height: 780 };
  const { page, close, errors } = await visit('playground', { viewport });
  t.after(close);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  await cdp.send('Emulation.setDeviceMetricsOverride', { ...viewport, deviceScaleFactor: 1, mobile: true });
  await page.reload();
  await page.waitForFunction(() => window.app?.frames > 20);
  const byName = (name) => page.getByRole('button', { name, exact: true });
  const covered = () => page.evaluate(() => [...document.querySelectorAll('#bar button, .pedal')].filter((b) => {
    const { x, y, width, height } = b.getBoundingClientRect();
    return width && (x < 0 || x + width > innerWidth || document.elementFromPoint(x + width / 2, y + height / 2) !== b);
  }).map((b) => b.textContent));
  assert.deepEqual(await covered(), []);
  await byName('Race').click();
  await until(async () => /race of 6/.test(await ask(page, 'things')), 'race starts');
  assert.deepEqual(await covered(), []);
  await byName('Take something').click();
  await byName('Ring flight').click();
  await until(async () => /helicopter .*they ride it/.test(await ask(page, 'things')), 'in a helicopter');
  assert.deepEqual(await covered(), []);
  assert.equal(await byName('Fire').isVisible(), false);
  const height = async () => Number((await ask(page, 'things')).match(/helicopter \(\d+\) at \[[-\d.]+,([-\d.]+)/)[1]);
  const hold = async (name) => {
    const { x, y, width, height } = await byName(name).boundingBox();
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x + width / 2, y: y + height / 2 }] });
  };
  const release = () => cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await hold('Up');
  await until(async () => await height() > 5, 'lift off');
  await release();
  await hold('Down');
  await until(async () => await height() < 3, 'descend');
  await release();
  assert.deepEqual(errors, []);
});
