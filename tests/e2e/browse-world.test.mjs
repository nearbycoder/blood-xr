// The browser in a world, with an emulated headset: pointing at a page, pressing, scrolling, typing, and
// pulling a picture out of it.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import test, { after, before } from 'node:test';
import { findChrome } from '../../tools/live/browse/chrome.mjs';
import { ENGINES } from '../../tools/live/browse/browser.mjs';
import { startSite } from '../fakes/site.mjs';
import { spot, startWorld, until, wait } from './browse-kit.mjs';
import { wait as patience } from './browser.mjs';

const skip = findChrome() ? false : 'Google Chrome is not installed';
let site, w, page, bridge;
const title = () => page.evaluate(() => app.live.browse.page.title);
const aim = (x, y) => page.evaluate((to) => me.aim('right', to), spot(x, y));
const press = (button) => page.evaluate((b) => me.press('right', b), button);
// A port or line number in an exception's stack can also contain 401.
const unexpected = (error) => !/401|data:,/.test(error.split('\n', 1)[0]);
const go = async (path) => {
  await page.evaluate((to) => app.live.browse.show(to), site.url + path);
  await until(() => page.evaluate((to) => app.live.browse.page.address === to && !app.live.browse.page.loading, site.url + path),
    `the page at ${path}`, patience(20_000) / 1000);
};

/** In the page: where in the world the sheet with the page on it was drawn. */
const sheetFinder = () => {
  window.sheet = () => {
    const { inst, out } = app.x;
    for (let i = 0; i < out[1] * 12; i += 12) if (Math.abs(inst[i + 8] - 1.6) < 1e-3 && Math.abs(inst[i + 9] - 1) < 1e-3 && inst[i + 10] === 1) return [inst[i], inst[i + 1], inst[i + 2]];
    return null;
  };
};
/** Takes the bar under the page by a ray, and leaves it at a place in the room. */
const drag = (on, to) => on.evaluate(async (p) => {
  const from = [0, 0.905, -1.475];
  await me.aim('right', from);
  headset.controllers.right.updateButtonValue('trigger', 1);
  await me.frames(4);
  for (let i = 1; i <= 8; i++) await me.aim('right', from.map((v, k) => v + (p[k] - v) * i / 8));
  await me.frames(30);
  headset.controllers.right.updateButtonValue('trigger', 0);
  await me.frames(6);
  await me.aim('right', [1.5, 0.3, -0.5]);
}, to);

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

test('a picture with the panel in it counts as the web while the panel can show what a page said', { skip }, async () => {
  const seen = () => page.evaluate(() => app.live.screenshot(256, { panel: true }).then((r) => r.web ?? false));
  const lines = (talk, more) => page.evaluate(([id, l]) => app.live.dispatchEvent(new CustomEvent('message', { detail: { type: 'agent_lines', talk: id, start: 1, last: true, lines: l } })), [talk, more]);
  assert.equal(await seen(), false);
  await lines('one', [{ n: 1, who: 'step', title: 'Looked at the page', text: '', state: 'done', ms: 5, web: true }]);
  assert.equal(await seen(), true);
  await lines('two', []);
  assert.equal(await seen(), false, 'a new conversation shows none of it');
});

test('it opens in front of the person, sharp, and in its own colours', { skip }, async () => {
  await go('/');
  await until(() => page.evaluate(() => app.live.browse.pictures > 0), 'a picture');
  assert.equal(await page.evaluate(() => app.renderer.textures.sources[1002].width), 1536);
  await until(() => page.evaluate(() => app.reading), 'the edges of the view stay sharp for it');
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

/** In place of a microphone: what they say is given to whoever is made to listen. */
const ear = () => page.evaluate(() => {
  const { live } = app;
  window.agentHeard = [];
  live.say = (text) => window.agentHeard.push(text);
  live.voice = Object.defineProperties({
    start(to = live) { this.to = to; to.hearing(true); },
    hears(text) { this.to.heardSoFar(text, false); this.text = text; },
    stop() { const { to, text } = this; this.to = null; to.hearing(false); if (text) to.say(text, 'spoken'); this.text = ''; },
  }, Object.getOwnPropertyDescriptors({ supported: true, canSpeak: false, quiet() {}, speak() {}, microphone: async () => 'granted', where: '' }));
});
const hears = (text) => page.evaluate((t) => app.live.voice.hears(t), text);
const hold = (hand, button, on) => page.evaluate(async ([h, b, v]) => { headset.controllers[h].updateButtonValue(b, v); await me.frames(4); }, [hand, button, on ? 1 : 0]);
const listening = () => page.evaluate(() => [app.live.browse.listening, app.live.state.talking]);

test('held, the button on the bar takes a search by voice, and the agent hears none of it', { skip }, async () => {
  const { google } = ENGINES, was = google.find;
  google.find = `${site.url}/found?q=`;
  try {
    await ear();
    await go('/');
    // Beside the search engine, at the right end of the bar above the page.
    await page.evaluate((to) => me.aim('right', to), [0.8 - 0.016 - 0.24 - 0.014 - 0.085, 1.54 + 0.5 + 0.018 + 0.052, -1.5]);
    await hold('right', 'trigger', true);
    await until(async () => (await listening())[0], 'the browser listens');
    assert.deepEqual(await listening(), [true, false], 'and the agent does not');
    await hears('Red dragons.');
    // The ray may slip off the button.
    await aim(500, 200);
    assert.deepEqual(await listening(), [true, false]);
    await hold('right', 'trigger', false);
    await until(() => page.evaluate((to) => app.live.browse.page.address === to, `${site.url}/found?q=Red+dragons`), 'the search');
    assert.deepEqual(await listening(), [false, false]);
    assert.deepEqual(await page.evaluate(() => window.agentHeard), []);
  } finally { google.find = was; }
});

test('the talk button writes in a field they point at, and is the agent\'s everywhere else', { skip }, async () => {
  await go('/form');
  const say = async (text) => {
    await hold('left', 'y-button', true);
    await until(async () => (await listening()).includes(true), 'someone listens');
    const who = await listening();
    await hears(text);
    await hold('left', 'y-button', false);
    return who;
  };
  const over = async (x, y, field) => { await aim(x, y); await until(() => page.evaluate((f) => app.live.browse.takesWords === f, field), `a field: ${field}`); };
  await over(150, 250, true);
  assert.deepEqual(await say('one'), [true, false]);
  await until(async () => (await title()) === 'Wrote one', 'the word');
  await say('two');
  await until(async () => (await title()) === 'Wrote one two', 'the next goes behind it');
  // Where one searches, new words take the place of the old, and it begins.
  await over(150, 80, true);
  await say('green chairs');
  await until(async () => (await title()) === 'Sought green chairs', 'the search');
  await over(150, 380, true);
  await say('my secret');
  await wait(300);
  assert.equal(await bridge.browse.look(bridge.peers[0]).then(() => true), true);
  await go('/');
  await over(900, 600, false);
  assert.deepEqual(await say('make it blue'), [false, true]);
  assert.deepEqual(await page.evaluate(() => window.agentHeard), ['make it blue']);
});

const things = (name = 'pear') => page.evaluate(async (n) => (await app.live.command({ op: 'list', name: n, limit: 20 })).reply.entities.filter((e) => e.mesh.includes('figure:')), name);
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

for (const [from, how] of [['/', 'links to'], ['/code', 'has a page about']]) test(`a model that a page ${how} comes as it is, in its own colours`, { skip }, async () => {
  const run = (request) => page.evaluate((r) => app.live.command(r).then((x) => x.reply), request);
  await go(from);
  await aim(150, 430);
  await until(() => page.evaluate(() => app.live.browse.under?.kind === 'model'), 'the model is under it');
  await page.evaluate(async () => {
    headset.controllers.right.updateButtonValue('squeeze', 1);
    await me.frames(20);
    await me.aim('right', [0.8, 1.2, -0.8]);
    await me.frames(30);
    headset.controllers.right.updateButtonValue('squeeze', 0);
  });
  const [toy] = await until(async () => { const now = await things('toy'); return now.length && await page.evaluate(() => app.live.browse.idle) ? now : null; }, 'it stands in the world');
  assert.ok(Math.abs(toy.scale[0] - 0.8) < 0.01, `twice as wide as its 40 cm of height: ${toy.scale}`);
  await w.shot(join(import.meta.dirname, '../../dist/shots/browser-model.png'));
  assert.ok((await run({ op: 'undo' })).ok);
  assert.equal((await things('toy')).length, 0);
  await go('/');
  await aim(100, 100);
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

test('when the page moves under the pointer, what was there is no longer marked', { skip }, async () => {
  await page.evaluate((to) => app.live.browse.show(to), `${site.url}/tall`);
  await until(async () => (await title()) === 'Tall', 'the page');
  await aim(100, 100);
  await underPicture();
  await bridge.browse.act('scroll', { screens: 1 });
  await until(() => page.evaluate(() => app.live.browse.under === null), 'nothing is marked');
  await wait(700);
  assert.equal(await page.evaluate(() => app.live.browse.under), null);
});

test('of two pictures on their way, the older never ends on top', { skip }, async () => {
  await go('/');
  await wait(300);
  const wide = await page.evaluate(async () => {
    const jpeg = async (size) => {
      const c = new OffscreenCanvas(size, size), g = c.getContext('2d');
      for (let i = 0; i < 400; i++) { g.fillStyle = `hsl(${i * 37} 80% 50%)`; g.fillRect((i * 97) % size, (i * 61) % size, size / 9, size / 9); }
      const bytes = new Uint8Array(await (await c.convertToBlob({ type: 'image/jpeg' })).arrayBuffer()), all = new Uint8Array(5 + bytes.length);
      all[0] = 1;
      all.set(bytes, 5);
      return all.buffer;
    };
    const [old, young] = [await jpeg(4000), await jpeg(16)];
    await Promise.all([app.live.browse.picture(old), app.live.browse.picture(young)]);
    return app.renderer.textures.sources[1002].width;
  });
  assert.equal(wide, 16);
  await page.evaluate(() => app.live.send({ type: 'browse', do: 'again' }));
  await until(() => page.evaluate(() => app.renderer.textures.sources[1002].width === 1536), 'the page itself again');
});

test('its bar moves it, and letting go pins it', { skip }, async () => {
  const place = () => page.evaluate(() => window.sheet());
  await page.evaluate(sheetFinder);
  await go('/');
  const was = await place();
  assert.ok(Math.abs(was[2] + 1.5) < 0.02 && !(await page.evaluate(() => app.live.browse.pinned)), JSON.stringify(was));
  await drag(page, [0.7, 1.1, -1.4]);
  assert.equal(await page.evaluate(() => app.live.browse.pinned), true);
  const at = await place();
  assert.ok(Math.hypot(...at.map((v, i) => v - was[i])) > 0.3, JSON.stringify([was, at]));
  await page.evaluate(() => app.live.browse.show(''));
  await until(() => page.evaluate(() => !app.live.browse.pinned), 'asked for again, it comes');
});

test('where a search engine asks if they are a person, the search goes to another, unless they chose it', { skip }, async () => {
  const { google, bing } = ENGINES, was = [google.find, google.refuses, bing.find, bing.home], { home } = google;
  Object.assign(google, { find: `${site.url}/sorry/index?q=`, refuses: /\/sorry\// });
  Object.assign(bing, { find: `${site.url}/found?q=` });
  try {
    await page.evaluate(() => { const { live } = app; window.told = []; live.addEventListener('message', ({ detail: m }) => { if (m.type === 'browse' && m.note) window.told.push(m.note); if (m.type === 'browse' && 'asks' in m) window.asked = m.asks ? `${m.asks.who} asks if you are a person` : ''; }); live.browse.show('red dragons'); });
    await until(() => page.evaluate((to) => app.live.browse.page.address === to, `${site.url}/found?q=red+dragons`), 'the other one');
    assert.match(await page.evaluate(() => window.told.join()), /^Google wants to know if you are a person, so this went to Bing/);
    // Round to Google again by the button, which is a choice.
    bing.find = google.find;
    await bridge.browse.act('engine').catch(() => {});
    ENGINES.wikimedia.find = `${site.url}/found?q=`;
    await bridge.browse.act('engine');
    await until(async () => (await title()) === 'Sorry', 'the question itself');
    await wait(300);
    assert.equal(await title(), 'Sorry');
    assert.match(await page.evaluate(() => window.asked), /^Google asks if you are a person/);
    // They answer, and the engine takes them where it begins: the search goes on by itself.
    google.find = `${site.url}/found?q=`;
    google.home = `${site.url}/`;
    await aim(150, 90);
    await press();
    await until(() => page.evaluate((to) => app.live.browse.page.address === to, `${site.url}/found?q=red+dragons`), 'back to the search');
    assert.equal(await page.evaluate(() => window.asked), '');
  } finally {
    google.home = home;
    [google.find, google.refuses, bing.find, bing.home] = was;
  }
});

test('the agent has something found, chosen and stood where they said, and changed for the next, without the browser in front', { skip }, async () => {
  const { google } = ENGINES, was = google.find;
  const s = bridge.browse, peer = bridge.peers[0], shown = [];
  const chooser = () => ({ pick: async (wanted, list) => { shown.push([wanted, list.map((p) => p.bytes.readUInt32BE(16))]); return [3, 1]; }, close() {} });
  const named = async (name) => (await page.evaluate((n) => app.live.command({ op: 'list', name: n, limit: 20 }).then((r) => r.reply.entities), name)).filter((e) => e.name === name);
  const near = (a, b, by = 0.03) => assert.ok(a.every((v, i) => Math.abs(v - b[i]) < by), `${a} is not ${b}`);
  try {
    await page.evaluate(() => app.live.browse.close());
    await until(() => !s.open);
    google.find = `${site.url}/shelf?q=`;
    await page.evaluate(() => { window.told = []; app.live.addEventListener('state', () => window.told.push(app.live.state.more)); });
    const got = await s.find(peer, { find: 'one red pear', name: 'red pear', at: [0.5, 0.75, -1.2], height: 0.4 }, chooser);
    assert.deepEqual(shown, [['one red pear', [121, 122, 123, 124, 125, 126]]], 'the small copies, in their order, and no signs');
    assert.deepEqual([got.name, got.foot, got.height, got.more], ['red pear', [0.5, 0.75, -1.2], 0.4, 1]);
    assert.ok(site.asked.includes('/full-4.png'), 'the original of the fourth');
    assert.equal(await page.evaluate(() => app.live.browse.shown), false);
    const [one] = await named('red pear');
    near(one.position, [0.5, 0.95, -1.2]);
    // It faces the person, who stands in the middle.
    assert.ok(Math.abs(one.rotation[1] - Math.atan2(-0.5, 1.2) * 180 / Math.PI) < 2, `${one.rotation}`);
    await until(() => page.evaluate(() => window.told.at(-1) === 1), 'the page knows that there is another');
    // They move it and make it twice as big, and the next one stands as this one did.
    await page.evaluate(() => app.live.command({ op: 'set', entity: 'red pear', position: [-0.5, 1, -1.5], grow: 2 }));
    await page.evaluate(() => app.live.send({ type: 'browse', do: 'another' }));
    let two;
    await until(async () => { two = (await named('red pear')).filter((e) => e.shown); return two.length === 1 && two[0].mesh !== one.mesh; }, 'the next one');
    near(two[0].position, [-0.5, 1, -1.5]);
    near(two[0].scale, one.scale.map((v) => v * 2));
    await page.evaluate(() => app.live.undo());
    assert.equal((await named('red pear')).filter((e) => e.shown)[0].mesh, one.mesh, 'one step back is the one before');
    await page.evaluate(() => app.live.undo(true));
    // Round again to one that has stood here before.
    assert.equal((await s.another(peer)).name, 'red pear');
    assert.equal((await named('red pear')).filter((e) => e.shown)[0].mesh, one.mesh);
    // Without a place it goes where they point, or in front of them.
    const free = await s.find(peer, { find: 'red pear', name: 'free pear' }, chooser);
    assert.ok(Math.hypot(free.foot[0], free.foot[2]) > 0.3 && Math.hypot(free.foot[0], free.foot[2]) < 6, `${free.foot}`);
  } finally { google.find = was; }
});

test('where a search shows only small copies, the chosen one is opened to get the large one', { skip }, async () => {
  const { google } = ENGINES, was = google.find;
  google.find = `${site.url}/closed?q=`;
  try {
    const before = site.asked.length;
    await bridge.browse.find(bridge.peers[0], { find: 'pear', name: 'opened pear', at: [0, 0, -2] }, () => ({ pick: async () => [2], close() {} }));
    assert.ok(site.asked.slice(before).includes('/full-3.png'));
  } finally { google.find = was; }
});

test('if the search asks whether they are a person, they are shown it, and it goes on once they have answered', { skip }, async () => {
  const { google } = ENGINES, was = { ...google }, s = bridge.browse;
  // They have chosen Google before, so the question stays with them.
  Object.assign(google, { home: `${site.url}/`, find: `${site.url}/sorry/index?q=`, refuses: /\/sorry\// });
  try {
    await s.act('close').catch(() => {});
    const got = await s.find(bridge.peers[0], { find: 'pear', name: 'late pear', at: [0, 0, -2] }, () => ({ pick: async () => [0], close() {} }));
    assert.match(got.waiting, /^Google asks if they are a person/);
    await until(() => page.evaluate(() => app.live.browse.shown), 'it stands in front of them');
    google.find = `${site.url}/shelf?q=`;
    await aim(150, 90);
    await press();
    await until(() => page.evaluate(() => app.live.command({ op: 'list', name: 'late pear' }).then((r) => r.reply.entities.length === 1)), 'the thing');
    assert.equal(await page.evaluate(() => app.live.browse.page.address), `${site.url}/shelf?q=pear`);
  } finally { Object.assign(google, was); }
});

test('closed and wanted again at once, it opens every time', { skip }, async () => {
  const s = bridge.browse, [peer] = bridge.peers;
  await s.show(peer, `${site.url}/`);
  for (let i = 0; i < 6; i++) {
    const over = s.act('close');
    await s.show(peer, `${site.url}/`);
    assert.ok(s.open);
    await over;
  }
  await until(() => page.evaluate((to) => app.live.browse.page.address === to, `${site.url}/`), 'the page');
});

// The window itself is for browse-window.test.mjs, so here it is chosen while the browser is closed.
test('a window on the computer is a choice that is kept', { skip }, async () => {
  assert.equal(bridge.browse.window, false, 'there is none until someone wants it');
  await page.evaluate(() => app.live.browse.close());
  await until(() => !bridge.browse.open);
  await page.evaluate(() => app.live.browse.inWindow(true));
  await until(() => page.evaluate(() => app.live.state.browserWindow), 'the page knows');
  assert.equal(statSync(join(w.home, 'browse.json')).mode & 0o777, 0o600);
  assert.deepEqual(JSON.parse(readFileSync(join(w.home, 'browse.json'), 'utf8')), { window: true });
  await page.evaluate(() => app.live.browse.inWindow(false));
  await until(() => page.evaluate(() => !app.live.state.browserWindow), 'and back');
});

test('forgetting takes its cookies and history, and nothing that was plucked', { skip }, async () => {
  await go('/');
  const plucked = readdirSync(join(w.home, 'plucked'));
  assert.ok(plucked.length > 0 && existsSync(join(w.home, 'browser')));
  await page.evaluate(() => app.live.browse.forget());
  await until(() => !bridge.browse.open && !existsSync(join(w.home, 'browser')), 'it is gone');
  assert.deepEqual(readdirSync(join(w.home, 'plucked')), plucked);
  await go('/');
});

test('it closes, gives the hands back, and has left no error behind', { skip }, async () => {
  await page.evaluate(() => app.live.browse.close());
  await until(() => !bridge.browse.open && page.evaluate(() => !app.live.browse.shown), 'it is gone');
  assert.equal(await page.evaluate(() => app.reading), false);
  assert.deepEqual(w.errors.filter(unexpected), []);
});

test('pinned, it keeps its place in every picture while the person walks and turns', { skip }, async () => {
  const other = await startWorld({ site, experience: 'workbench' });
  try {
    const p = other.page;
    await p.evaluate(sheetFinder);
    await p.evaluate((to) => app.live.browse.show(to), `${site.url}/`);
    await until(() => p.evaluate(() => app.live.browse.pictures > 0 && window.sheet()), 'the page');
    await drag(p, [0.5, 1.1, -1.4]);
    assert.equal(await p.evaluate(() => app.live.browse.pinned), true);
    const far = await p.evaluate(async () => {
      const at = window.sheet(), rig = app.live.browse.rig, from = [rig.x, rig.z, rig.half];
      let worst = 0;
      headset.controllers.left.updateAxes('thumbstick', 0.3, -1);
      // A small push, so that the page stays in view the whole time.
      headset.controllers.right.updateAxes('thumbstick', 0.4, 0);
      for (let i = 0; i < 60; i++) { await me.frames(1); worst = Math.max(worst, Math.hypot(...window.sheet().map((v, k) => v - at[k]))); }
      const to = app.live.browse.rig;
      headset.controllers.left.updateAxes('thumbstick', 0, 0);
      headset.controllers.right.updateAxes('thumbstick', 0, 0);
      return { worst, walked: Math.hypot(to.x - from[0], to.z - from[1]), turned: Math.abs(to.half - from[2]) };
    });
    assert.ok(far.walked > 0.3 && far.turned > 0.03, JSON.stringify(far));
    assert.ok(far.worst < 0.002, JSON.stringify(far));
    assert.deepEqual(other.errors.filter(unexpected), []);
  } finally { await other.close(); }
});
