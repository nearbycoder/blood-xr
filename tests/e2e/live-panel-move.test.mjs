// Moving the companion panel about, in an emulated headset: by ray, by hand, pinned through teleports,
// folded away, and there again after a reload. And talking without it.
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import test from 'node:test';
import { ASKED, item, SPOTS, visit, withTravel, WRIST } from './live-panel-kit.mjs';

const MAIN = 0.48, PILL = 0.17, SMALL = 0.24;
const far = (a, b) => Math.hypot(...a.pos.map((v, i) => v - b.pos[i]));

async function moving(t, options = {}) {
  const v = await visit(t, { prepare: withTravel, ...options });
  const { page } = v;
  await page.setViewportSize({ width: 2240, height: 1260 });
  const go = (args) => page.evaluate(async (a) => {
    const { reply } = await app.live.command({ op: 'tool', name: 'go', args: a });
    if (!reply.ok) throw new Error(reply.error);
    await me.frames(4);
  }, args);
  const seen = (width = 0) => page.evaluate((w) => me.seen(undefined, w), width);
  const flags = () => page.evaluate(() => { const { panel } = window.companion; return { open: panel.open, pinned: panel.pinned, folded: panel.folded, seen: panel.seen, worn: panel.worn, captioned: panel.captioned }; });
  /** A picture with the panels large enough to read. */
  const png = async (name, [x, y, w, h] = [0.2, 0.35, 0.5, 0.5]) => {
    const data = await page.evaluate(async ([ax, ay, aw, ah]) => {
      const { image } = await app.live.screenshot(2400, { panel: true });
      const bmp = await createImageBitmap(await (await fetch(`data:image/jpeg;base64,${image}`)).blob());
      const c = new OffscreenCanvas(Math.round(bmp.width * aw), Math.round(bmp.height * ah));
      c.getContext('2d').drawImage(bmp, -bmp.width * ax, -bmp.height * ay);
      const bytes = new Uint8Array(await (await c.convertToBlob({ type: 'image/png' })).arrayBuffer());
      let s = '';
      for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192));
      return btoa(s);
    }, [x, y, w, h]);
    writeFileSync(`dist/shots/panel-${name}.png`, Buffer.from(data, 'base64'));
  };
  /** Keeps hold of the panel itself, to ask it how it stands. */
  const arrive = () => page.evaluate(async () => {
    const { Companion } = await import('/host/live/companion.js');
    const { drawn } = Companion.prototype;
    Companion.prototype.drawn = function (...a) { window.companion = this; return drawn.apply(this, a); };
    await me.frames(3);
  });
  await arrive();
  /** Takes the panel by a ray to `to`, and pushes it away with the stick for `push` frames. */
  const drag = (spot, to, push = 0) => page.evaluate(async ([s, p, n]) => {
    await me.aim('right', me.at(me.seen(undefined, 0), s), [0.25, 1.2, -0.3]);
    headset.controllers.right.updateButtonValue('trigger', 1);
    await me.frames(4);
    for (let i = 1; i <= 8; i++) { const from = me.at(me.seen(), s); await me.aim('right', from.map((v, k) => v + (p[k] - v) * i / 8)); }
    headset.controllers.right.updateAxes('thumbstick', 0, n ? -1 : 0);
    await me.frames(n);
    headset.controllers.right.updateAxes('thumbstick', 0, 0);
    await me.frames(20);
  }, [spot, to, push]);
  const drop = () => page.evaluate(async () => { headset.controllers.right.updateButtonValue('trigger', 0); await me.frames(6); await me.aim('right', [1.5, 0.3, -1]); await me.frames(4); });
  const turn = (yaw) => page.evaluate(async (a) => { headset.quaternion.set(0, Math.sin(a / 2), 0, Math.cos(a / 2)); await me.frames(10); }, yaw);
  return { ...v, go, seen, flags, png, drag, drop, turn, arrive };
}

test('moved by a ray, let go, and there it stays through teleports, turns and a moving floor', { timeout: 90_000 }, async (t) => {
  const { page, errors, tapY, go, seen, flags, png, drag, drop, press } = await moving(t);
  await tapY();
  await page.evaluate(() => { app.live.setAgent({ id: 'claude', name: 'Claude Code', model: 'Opus 5.6', asks: false, working: false, agents: [{ id: 'claude', name: 'Claude Code' }, { id: 'x', name: 'Codex' }] }); });
  await page.evaluate(async () => { app.live.say('Please put a small lantern by the door, and make it flicker.'); app.live.dispatchEvent(new CustomEvent('reply', { detail: { text: 'There is a lantern by the door now. It flickers slowly, and its light is warm. Say "brighter" if you want more of it.' } })); await me.frames(20); });
  await png('open');
  const before = await seen(MAIN);
  await drag(SPOTS.grip, [0.5, 1.25, -1.1]);
  await png('dragging', [0.35, 0.35, 0.5, 0.5]);
  await drop();
  const at = await seen(MAIN);
  assert.ok(far(before, at) > 0.3, 'it moved');
  assert.deepEqual(await flags(), { open: true, pinned: true, folded: false, seen: true, worn: false, captioned: false });

  for (const to of [{ x: 0.6, z: 0.8, yaw: 0.3 }, { x: -1.5, z: 2.5, yaw: -0.4 }, { x: 3, z: 1, yaw: 0.9 }]) {
    await go(to);
    const now = await page.evaluate(() => me.seen());
    assert.ok(far(now, at) < 0.002, `after ${JSON.stringify(to)} it is ${far(now, at)} m away`);
    if (to.yaw === -0.4) await png('pinned-afar', [0.3, 0.35, 0.45, 0.45]);
  }
  // With the floor moving under them, every single picture has it in its place.
  await go({ x: 0, z: 1, yaw: 0, drift: 0.4 });
  const drift = await page.evaluate(async () => { const all = []; for (let i = 0; i < 30; i++) { await me.frame(); all.push(me.seen().pos); } return all; });
  const worst = Math.max(...drift.map((p) => far({ pos: p }, at)));
  assert.ok(worst < 0.0015, `it shook by ${worst} m`);
  await go({});
  assert.equal((await flags()).seen, true);
  // The button lets it follow again.
  await press(SPOTS.pin);
  assert.equal((await flags()).pinned, false);
  assert.deepEqual(errors, []);
});

test('moved by hand: a pinch on the bar, and both hands for its size', { timeout: 90_000 }, async (t) => {
  const { page, errors, tapY, seen, flags, png } = await moving(t, { hands: true });
  // Y is on a controller, so it opens there first.
  await page.evaluate(() => { headset.primaryInputMode = 'controller'; return me.frames(5); });
  await tapY();
  await page.evaluate(async () => { headset.primaryInputMode = 'hand'; headset.hands.right.poseId = 'default'; headset.hands.left.poseId = 'default'; await me.frames(10); });
  const before = await seen(MAIN);
  await page.evaluate(async (s) => {
    me.put('right', [0.2, 1.1, -0.2], [0, 0, 0, 1]);
    await me.frames(3);
    await me.touch('right', me.at(me.seen(), s, 0.012));
  }, SPOTS.grip);
  await png('bare-hands');
  await page.evaluate(async (s) => {
    const { right } = headset.hands;
    await me.pinch('right', me.at(me.seen(), s, 0.012));
    const { x, y, z } = right.position;
    for (let i = 1; i <= 20; i++) { right.position.set(x + 0.012 * i, y + 0.004 * i, z + 0.004 * i); await me.frame(); }
    await me.frames(20);
  }, SPOTS.grip);
  const held = await seen(MAIN);
  const d = held.pos.map((v, i) => v - before.pos[i]);
  assert.ok(Math.abs(d[0] - 0.24) < 0.06 && Math.abs(d[1] - 0.08) < 0.05, `it went along with the hand: ${d}`);
  await page.evaluate(async () => { headset.hands.right.updatePinchValue(0); await me.frames(8); });
  assert.equal((await flags()).pinned, true);
  assert.ok(far(await seen(MAIN), held) < 0.03, 'letting go leaves it there');

  // A hand at each end, drawn apart.
  await page.evaluate(async (s) => {
    const p = me.seen();
    await me.pinch('right', me.at(p, [0.06, s[1]], 0.012));
    await me.pinch('left', me.at(me.seen(), [-0.1, s[1]], 0.012));
    const { right, left } = headset.hands;
    const r = right.position.x, l = left.position.x;
    for (let i = 1; i <= 20; i++) { right.position.x = r + 0.004 * i; left.position.x = l - 0.004 * i; await me.frame(); }
    await me.frames(30);
    right.updatePinchValue(0); left.updatePinchValue(0);
    await me.frames(8);
  }, SPOTS.grip);
  const large = await seen();
  assert.ok(large.size[0] > MAIN * 1.4 && large.size[0] <= MAIN * 2.001, `it is ${large.size[0]} wide`);
  assert.deepEqual(errors, []);
});

test('pinned out of sight, a question is told at the wrist and brought from there', { timeout: 90_000 }, async (t) => {
  const { page, errors, tapY, flags, png, drag, drop, press, turn, seen } = await moving(t);
  await tapY();
  await drag(SPOTS.grip, [0.4, 1.3, -1.1]);
  await drop();
  await turn(2.4);
  assert.deepEqual(await flags(), { open: true, pinned: true, folded: false, seen: false, worn: false, captioned: false });
  await page.evaluate(async () => { app.live.ask({ id: 7, title: 'Claude Code asks: Run a command', text: 'npm test' }); await me.frames(20); });
  assert.equal((await flags()).worn, true);
  await png('asked-out-of-sight', [0.25, 0.3, 0.5, 0.5]);
  await page.evaluate(async ([s, w]) => { await me.aim('right', me.at(me.seen(undefined, w), s)); await me.press('right'); await me.frames(10); }, [WRIST.more, SMALL]);
  assert.deepEqual(await flags(), { open: true, pinned: false, folded: false, seen: true, worn: false, captioned: false });
  await page.evaluate(() => new Promise((r) => { setTimeout(r, 900); }));
  await png('question');
  assert.ok(await seen(MAIN));
  await press(ASKED.allow);
  assert.deepEqual(await page.evaluate(() => decisions.map((d) => [d.id, d.allow])), [[7, true]]);
  // Y brings one that is out of sight, too.
  await press(SPOTS.pin);
  await turn(0);
  assert.equal((await flags()).seen, false);
  await tapY();
  assert.deepEqual(await flags(), { open: true, pinned: false, folded: false, seen: true, worn: false, captioned: false });
  assert.deepEqual(errors, []);
});

test('folded it still tells, and it is there again after a reload', { timeout: 90_000 }, async (t) => {
  const { page, errors, tapY, flags, png, drag, drop, press, seen, enter, arrive } = await moving(t);
  await tapY();
  await drag(SPOTS.grip, [0.35, 1.35, -1.1], 40);
  await drop();
  const at = await seen(MAIN);
  assert.ok(Math.hypot(at.pos[0], at.pos[2]) > 1.3, `the stick sent it ${Math.hypot(at.pos[0], at.pos[2])} m away`);
  await page.reload();
  await enter();
  await arrive();
  await page.evaluate(() => me.frames(10));
  assert.deepEqual(await flags(), { open: true, pinned: true, folded: false, seen: true, worn: false, captioned: false });
  assert.ok(far(await seen(MAIN), at) < 0.005, 'in the same place');

  // Following and folded, it comes back folded.
  await press(SPOTS.pin);
  await press(SPOTS.fold);
  await page.evaluate(async () => { app.live.setAgent({ id: 'claude', name: 'Claude Code', working: true, agents: [] }); await me.frames(20); });
  assert.deepEqual(await flags(), { open: false, pinned: false, folded: true, seen: true, worn: false, captioned: false });
  await png('folded', [0.2, 0.45, 0.4, 0.4]);
  await page.reload();
  await enter();
  await arrive();
  await page.evaluate(() => me.frames(10));
  assert.equal((await flags()).folded, true);
  await page.evaluate(async (w) => { await me.aim('right', me.at(me.seen(undefined, w), [0, 0.005])); await me.press('right'); await me.frames(10); }, PILL);
  assert.equal((await flags()).open, true);

  // Closed is closed.
  await press(SPOTS.close);
  await page.reload();
  await enter();
  await arrive();
  await page.evaluate(() => me.frames(10));
  assert.deepEqual(await flags().then(({ open, folded }) => ({ open, folded })), { open: false, folded: false });
  assert.deepEqual(errors, []);
});

test('talking with Y shows a caption and never the panel', { timeout: 90_000 }, async (t) => {
  const { page, errors, flags, png, seen, press } = await moving(t);
  await page.evaluate(() => app.live.setAgent({ id: 'claude', name: 'Claude Code', working: false, agents: [] }));
  await page.evaluate(() => {
    /** Collects the captions the panel is told, until the function it returns is called. */
    window.panelTold = () => {
      const { panel } = companion, { tell } = panel, all = [];
      panel.tell = function (m) { if (m.caption) all.push(m.caption.text); return tell.call(this, m); };
      return () => { panel.tell = tell; return all; };
    };
  });
  await page.evaluate(() => { headset.controllers.left.updateButtonValue('y-button', 1); });
  await page.waitForFunction(() => app.live.state.talking);
  await page.evaluate(async () => { speech.on.say('put a small lantern by the door'); await me.frames(20); });
  assert.deepEqual(await flags().then(({ open, folded, captioned }) => ({ open, folded, captioned })), { open: false, folded: false, captioned: true });
  await png('caption', [0.2, 0.4, 0.6, 0.55]);
  await page.evaluate(async () => { headset.controllers.left.updateButtonValue('y-button', 0); await me.frames(20); });
  assert.equal((await flags()).captioned, true, 'what was said stays while it is worked on');
  // Its first words are shown as they come.
  await page.evaluate(async () => {
    const tell = panelTold();
    for (const text of ['There is ', 'a lantern']) app.live.dispatchEvent(new CustomEvent('message', { detail: { type: 'agent_progress', turn: 1, text } }));
    window.first = tell();
    await me.frames(10);
  });
  assert.deepEqual(await page.evaluate(() => first), ['There is', 'There is a lantern']);
  await png('working', [0.2, 0.4, 0.6, 0.55]);
  const long = 'There is a lantern by the door now. It flickers slowly, and its light is warm. I put it on the left, because the right side is where the door opens. If you want it brighter, say so, and if it is in the way I can hang it from the ceiling instead. I also made the wood around it a little darker so that it stands out at night.';
  await page.evaluate(async (text) => { app.live.dispatchEvent(new CustomEvent('reply', { detail: { text } })); await me.frames(20); }, long);
  await png('answer', [0.2, 0.4, 0.6, 0.55]);
  assert.ok((await seen()).size[0] > 0.4, 'the answer is there');
  await press([0.184, 0]);
  await page.evaluate(() => me.frames(10));
  await png('answer-more', [0.2, 0.4, 0.6, 0.55]);
  await page.evaluate(async () => { app.live.dispatchEvent(new CustomEvent('reply', { detail: { text: 'Done.' } })); await me.frames(10); await me.aim('right', [1.5, 0.3, -1]); });
  assert.deepEqual(await flags().then(({ open, folded }) => ({ open, folded })), { open: false, folded: false });
  await page.evaluate(() => new Promise((r) => { setTimeout(r, 4500); }));
  assert.equal((await flags()).captioned, false, 'and it goes by itself');
  assert.deepEqual(errors, []);
});

test('a list with a chosen one and small print, and approving everything', { timeout: 90_000 }, async (t) => {
  const { page, errors, tapY, png, press } = await moving(t);
  await page.evaluate(() => {
    window.used = [];
    app.live.addEventListener('model', (e) => used.push(e.detail.model));
    app.live.addEventListener('asking', (e) => { used.push(e.detail.on); app.live.setAgent({ asks: e.detail.on }); });
    const list = [['opus', 'Opus 5.6', 'For the hardest work'], ['sonnet', 'Sonnet 5.6', 'Quick and able'], ['haiku', 'Haiku 5.5', 'The quickest']].map(([id, name, about]) => ({ id, name, about, efforts: ['low', 'high'] }));
    app.live.setAgent({ id: 'claude', name: 'Claude Code', model: 'Opus 5.6', asks: true, agents: [], models: { list, model: 'opus', effort: 'high' } });
  });
  await tapY();
  await press(SPOTS.model);
  await page.evaluate(() => me.frames(10));
  await png('list');
  await press(item(4, 1, 0, [0, 1]));
  await page.evaluate(() => me.frames(10));
  await press(SPOTS.commands);
  await page.evaluate(() => me.frames(10));
  const n = 10;
  await png('commands');
  await press(item(n, 7, 1, [3]));
  await page.evaluate(() => me.frames(10));
  await png('approves');
  assert.deepEqual(await page.evaluate(() => used), ['sonnet', false]);
  await press(item(n, 7, 1, [3]));
  assert.deepEqual(await page.evaluate(() => used), ['sonnet', false, true]);
  assert.deepEqual(errors, []);
});
