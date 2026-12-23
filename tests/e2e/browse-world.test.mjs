// The browser in a world, with an emulated headset: pointing at a page, pressing, scrolling, typing, and
// pulling a picture out of it.
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { findChrome } from '../../tools/live/browse/chrome.mjs';
import { startSite } from '../fakes/site.mjs';
import { spot, startWorld, until, wait } from './browse-kit.mjs';

const skip = findChrome() ? false : 'Google Chrome is not installed';
let site, w, page, bridge;
const title = () => page.evaluate(() => app.live.browse.page.title);
const aim = (x, y) => page.evaluate((to) => me.aim('right', to), spot(x, y));
const press = (button) => page.evaluate((b) => me.press('right', b), button);
const go = async (path) => {
  await page.evaluate((to) => app.live.browse.show(to), site.url + path);
  await until(() => page.evaluate((to) => app.live.browse.page.address === to && !app.live.browse.page.loading, site.url + path), `the page at ${path}`);
};

before(async () => {
  if (skip) return;
  site = await startSite();
  w = await startWorld({ site });
  ({ page, bridge } = w);
});
after(async () => { await w?.close(); site?.close(); });

test('nothing of it is there until it is asked for', { skip }, async () => {
  assert.equal(bridge.browse.open, false);
  assert.equal(await page.evaluate(() => app.x.beside === undefined && !app.live.browse.shown), true);
});

test('it opens in front of the person, sharp, and in its own colours', { skip }, async () => {
  await go('/');
  await until(() => page.evaluate(() => app.live.browse.pictures > 0), 'a picture');
  assert.equal(await page.evaluate(() => app.renderer.textures.sources[1002].width), 1536);
  await wait(300);
  const [white, blue] = await page.evaluate(async (at) => {
    const { image } = await app.live.screenshot(1024, { panel: true });
    const bmp = await createImageBitmap(await (await fetch(`data:image/jpeg;base64,${image}`)).blob());
    const c = new OffscreenCanvas(bmp.width, bmp.height).getContext('2d');
    c.drawImage(bmp, 0, 0);
    const i = app.x.input, v = 16;
    return at.map(([x, y, z]) => {
      const e = [x, y, z, 1], row = (m, r) => m[r] * e[0] + m[4 + r] * e[1] + m[8 + r] * e[2] + m[12 + r];
      const view = i.subarray(v, v + 16), p = i.subarray(v + 16, v + 32);
      const [a, b, d] = [0, 1, 2].map((r) => row(view, r));
      const u = (p[0] * a + p[8] * d) / -d, t = (p[5] * b + p[9] * d) / -d;
      return Array.from(c.getImageData(Math.round((u * 0.5 + 0.5) * bmp.width), Math.round((0.5 - t * 0.5) * bmp.height), 1, 1).data.slice(0, 3));
    });
  }, [spot(500, 560), spot(900, 150)]);
  assert.ok(Math.min(...white) > 245, `white is ${white}`);
  assert.ok(Math.abs(blue[1] - 0x66) < 14 && Math.abs(blue[2] - 0xcc) < 14 && blue[0] < 20, `#0066cc is ${blue}`);
});

test('a ray points and presses, and the experience has that hand no more', { skip }, async () => {
  await aim(100, 100);
  await until(() => page.evaluate(() => app.live.browse.caught(1)), 'the hand is on the page');
  await until(() => page.evaluate(() => app.live.browse.under?.kind === 'picture'), 'the picture is under it');
  assert.equal(await page.evaluate(() => app.live.browse.caught(0)), false);
  await aim(150, 330);
  await press();
  await until(async () => (await title()) === 'Long', 'the link was followed');
});

test('the stick and a drag scroll', { skip }, async () => {
  await go('/long');
  await aim(500, 300);
  await page.evaluate(() => { headset.controllers.right.updateAxes('thumbstick', 0, 1); });
  await until(async () => Number(/At (\d+)/.exec(await title())?.[1]) > 300, 'it scrolled by the stick');
  await page.evaluate(() => { headset.controllers.right.updateAxes('thumbstick', 0, 0); });
  await go('/');
  await go('/long');
  await aim(500, 500);
  await page.evaluate(() => headset.controllers.right.updateButtonValue('trigger', 1));
  await page.evaluate(() => me.frames(3));
  for (let y = 480; y > 100; y -= 40) await aim(500, y);
  await page.evaluate(() => headset.controllers.right.updateButtonValue('trigger', 0));
  await until(async () => Number(/At (\d+)/.exec(await title())?.[1]) > 200, 'it scrolled by dragging');
});

test('typing in a field and an address', { skip }, async () => {
  await go('/');
  await aim(650, 330);
  await press();
  await until(() => page.evaluate(() => app.live.browse.page.typing && app.live.browse.keysShown), 'a keyboard');
  // The row of q begins at the left of the keyboard, which stands low in front.
  const key = async (label) => page.evaluate(async (l) => {
    const rows = ['1234567890', 'qwertyuiop', "asdfghjkl'", 'zxcvbnm,.-'];
    const r = rows.findIndex((x) => x.includes(l)), c = rows[r].indexOf(l);
    // From its top: padding, the line of text, then rows of 38 mm with 5 mm between.
    const pose = app.live.browse.keysPose;
    const to = me.at(pose, [(c - 4.5) * 0.045, pose.high / 2 - 0.012 - pose.line - 0.005 - r * 0.043 - 0.019]);
    await me.aim('right', to);
    await me.press('right');
  }, label);
  await key('h');
  await key('i');
  await until(async () => (await title()) === 'Typed hi', 'it was typed');
});

test('squeezing a picture pulls it out, and letting go puts it down', { skip }, async () => {
  await go('/');
  await aim(100, 100);
  await until(() => page.evaluate(() => app.live.browse.under?.kind === 'picture'), 'the picture is under it');
  await page.evaluate(() => { window.took = null; app.live.figures.stand = async (figure, place) => { window.took = { figure, place }; }; headset.controllers.right.updateButtonValue('squeeze', 1); });
  await page.evaluate(() => me.frames(20));
  await page.evaluate(() => me.aim('right', [0.8, 1.2, -0.8]));
  await page.evaluate(() => me.frames(30));
  await page.evaluate(() => headset.controllers.right.updateButtonValue('squeeze', 0));
  const { place } = await until(() => page.evaluate(() => window.took), 'it stands somewhere');
  assert.ok(place.pose[0] > 0.3 && place.pose[1] < 1.4, JSON.stringify(place));
  assert.ok(Math.abs(place.height - 0.42) < 0.01);
});

test('it closes, gives the hands back, and has left no error behind', { skip }, async () => {
  await page.evaluate(() => app.live.browse.close());
  await until(() => !bridge.browse.open && page.evaluate(() => !app.live.browse.shown), 'it is gone');
  assert.deepEqual(w.errors.filter((e) => !/401|data:,/.test(e)), []);
});
