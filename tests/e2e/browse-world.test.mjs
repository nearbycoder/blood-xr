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
  // Both are above the agent's greeting, which stands in front for the first seconds.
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
  }, [spot(500, 260), spot(900, 150)]);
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

const things = () => page.evaluate(async () => (await app.live.command({ op: 'list', name: 'pear', limit: 20 })).reply.entities.filter((e) => e.mesh.includes('figure:')));
const underPicture = () => until(() => page.evaluate(() => app.live.browse.under?.kind === 'picture'), 'the picture is under it');
const extent = (e) => page.evaluate((id) => { const box = JSON.parse(app.x.command(JSON.stringify({ op: 'outline', entity: id }))); return box.half ?? box.size ?? box; }, e.id);

test('squeezing a picture pulls it out, and letting go stands it in the world', { skip }, async () => {
  await go('/');
  await aim(100, 100);
  await underPicture();
  const loads = site.asked.length;
  await page.evaluate(() => headset.controllers.right.updateButtonValue('squeeze', 1));
  await page.evaluate(() => me.frames(20));
  await page.evaluate(() => me.aim('right', [0.8, 1.2, -0.8]));
  await page.evaluate(() => me.frames(30));
  assert.equal((await things()).length, 0, 'it hangs in the hand until it is let go');
  await page.evaluate(() => headset.controllers.right.updateButtonValue('squeeze', 0));
  const [pear] = await until(async () => { const all = await things(); return all.length && await page.evaluate(() => app.live.browse.idle) ? all : null; }, 'it stands in the world');
  assert.ok(pear.position[0] > 0.3 && pear.position[1] < 1.5, JSON.stringify(pear));
  assert.ok(Math.abs(pear.scale[0] - 0.21) < 0.01, 'the subject is half of a picture 42 cm high');
  assert.equal(pear.name, 'pear');
  assert.ok(site.asked.slice(loads).includes('/large.png'), 'the largest copy');
  assert.equal(bridge.browse.plucker.cutter.cuts.length, 1);
  assert.equal(await page.evaluate(async () => (await app.live.screenshot(256)).image.length > 0), true);
});

test('it is a thing like any other: undone, put back, painted, and there after new code', { skip }, async () => {
  const run = (request) => page.evaluate((r) => app.live.command(r).then((x) => x.reply), request);
  assert.ok((await run({ op: 'undo' })).ok);
  assert.equal((await things()).length, 0);
  assert.ok((await run({ op: 'redo' })).ok);
  assert.ok((await run({ op: 'set', entity: 'pear', color: 'red', grow: 2 })).ok);
  assert.ok((await run({ op: 'spawn', shape: (await things())[0].mesh.slice(6), material: (await things())[0].material, position: [0, 1, -3], name: 'pear 2' })).ok, 'a copy');
  await page.evaluate(() => { window.old = app.x; });
  // The same code is new enough: the page starts a second one and carries this world into it.
  const [peer] = bridge.peers;
  const r = await bridge.ask(peer, 'reload', { build: 'again', url: `/dist/hello.wasm?build=${peer.build}` }, 30_000);
  assert.ok(r.ok, JSON.stringify(r));
  await until(() => page.evaluate(() => app.x !== window.old), 'the new code runs');
  await wait(600);
  const all = await things();
  assert.equal(all.length, 2, 'they were carried into the new code');
  const size = await extent(all[0]);
  assert.ok([].concat(size.flat?.() ?? size).some((v) => v > 0.05), 'and have their triangles again');
});

test('the agent takes out what is pointed at in one call, and is told nothing the page says', { skip }, async () => {
  await go('/');
  await aim(400, 100);
  await underPicture();
  const [peer] = bridge.peers;
  const said = await page.evaluate(() => app.live.pointing());
  assert.equal(said.browser, true);
  const told = bridge.browse.told(peer, { pointing: said });
  assert.deepEqual(told.pointing.browser, { open: true, pointing_at: { kind: 'picture', size_on_page: [200, 200] } });
  assert.equal(told.pointing.best, 'browser');
  assert.doesNotMatch(JSON.stringify(told), /red pear|Pictures|127\.0/);
  const n = (await things()).length;
  assert.equal((await bridge.browse.pluck(peer)).kind, 'picture');
  await until(async () => (await things()).length === n + 1 && page.evaluate(() => app.live.browse.idle), 'it came out by itself');
  assert.equal((await page.evaluate(() => app.live.screenshot(256))).web, true);
  await aim(500, 580);
  await wait(4200);
  await assert.rejects(bridge.browse.pluck(peer), /not pointing at a picture/);
});

test('it closes, gives the hands back, and has left no error behind', { skip }, async () => {
  await page.evaluate(() => app.live.browse.close());
  await until(() => !bridge.browse.open && page.evaluate(() => !app.live.browse.shown), 'it is gone');
  assert.deepEqual(w.errors.filter((e) => !/401|data:,/.test(e)), []);
});
