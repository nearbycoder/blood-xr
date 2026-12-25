// The conversation on the panel in the headset: scrolled by a ray, a stick, a pinch and a finger, and
// the tool calls in it opened.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import test from 'node:test';
import { wait } from './browser.mjs';
import { visit as open } from './agents-kit.mjs';
import { INSIDE, SPOTS, item, picture } from './live-panel-kit.mjs';

mkdirSync('dist/shots', { recursive: true });

/** Runs in the page once it is in the headset. */
async function prepare(bare) {
  me.watch();
  if (bare) headset.primaryInputMode = 'hand';
  await me.frames(5);
  me.put('left', [-0.4, 0.9, -0.1], [0, 0, 0, 1]);
  me.put('right', [0.25, 1.2, -0.3], [0, 0, 0, 1]);
  await me.frames(5);
  const { Companion } = await import('/host/live/companion.js'), { drawn } = Companion.prototype;
  Companion.prototype.drawn = function (...a) { window.companion = this; return drawn.apply(this, a); };
  const { Panel } = await import('/host/live/panel.js'), { tell } = Panel.prototype;
  window.told = [];
  Panel.prototype.tell = function (m) { window.told.push(m); if (m.list) window.shown = m.list; return tell.call(this, m); };
  /** The letters of the conversation, as one short number: where each is, to the millimetre. */
  window.face = () => {
    const p = me.seen(), { draws, inst, out } = app.x, back = [-p.rot[0], -p.rot[1], -p.rot[2], p.rot[3]], all = [];
    for (let d = 0; d < out[0] * 4; d += 4) {
      if (draws[d] < 256) continue;
      for (let i = draws[d + 2] * 12; i < (draws[d + 2] + draws[d + 3]) * 12; i += 12) {
        const at = me.rotate(back, [inst[i] - p.pos[0], inst[i + 1] - p.pos[1], inst[i + 2] - p.pos[2]]);
        if (inst[i + 8] < 0.03 && inst[i + 9] < 0.03 && Math.abs(at[0] + 0.03) < 0.186 && at[1] < 0.109 && at[1] > -0.076 && Math.abs(at[2] - 0.002) < 0.0004) all.push([Math.round(at[0] * 1000), Math.round(at[1] * 1000), Math.round(inst[i + 8] * 1e4)].join());
      }
    }
    return all.sort().join(' ').split('').reduce((n, c) => (Math.imul(n, 31) + c.charCodeAt(0)) >>> 0, all.length);
  };
}

async function visit(t, { hands = false } = {}) {
  const v = await open(t, ['--agent', 'codex'], { headset: true });
  const { page } = v;
  await page.waitForFunction(() => app.live.state.agent.id === 'codex');
  await page.setViewportSize({ width: 2240, height: 1260 });
  const enter = async () => {
    await page.getByRole('button', { name: 'Enter VR' }).click();
    await page.waitForFunction(() => window.app.x.input[3] > 0);
    await page.evaluate(prepare, hands);
  };

  const press = (spot) => page.evaluate(async (s) => { await me.aim('right', me.at(me.seen(), s)); await me.press('right'); await me.frames(10); }, spot);
  const shot = (name) => picture(page, `log-panel-${name}`, [0.3, 0.4, 0.27, 0.47]);
  const face = () => page.evaluate(() => face());
  /** Presses an entry of the list that is open, by its words. */
  const pick = async (words) => {
    const { items, note } = await page.evaluate(() => window.shown);
    const at = items.findIndex((it) => (it.text ?? it) === words);
    assert.ok(at >= 0, `${words} is not in ${JSON.stringify(items)}`);
    await press(item(items.length, at, note ? 1 : 0, items.flatMap((it, i) => (it.about ? [Math.floor(i / 2)] : []))));
  };
  return { ...v, enter, press, shot, face, pick };
}

test('with controllers: scrolled, a tool call opened, and shown in more or less detail', { timeout: wait(110_000) }, async (t) => {
  const { page, say, errors, press, shot, face, pick, enter } = await visit(t);
  await enter();
  await say('tour');
  assert.equal(await page.evaluate(() => told.some((m) => m.chat)), false, 'nothing of it is laid out while the panel is closed');
  await page.evaluate(async () => { await me.press('left', 'y-button', 60); await me.frames(30); });
  await shot('steps');
  const end = await face();

  // By a ray: up to the beginning, with a hand's breadth at a time.
  const drag = (from, to) => page.evaluate(async ([a, b]) => {
    const p = me.seen(), d = headset.controllers.right;
    await me.aim('right', me.at(p, a));
    d.updateButtonValue('trigger', 1);
    for (let k = 0; k <= 8; k++) await me.aim('right', me.at(p, [a[0] + (b[0] - a[0]) * k / 8, a[1] + (b[1] - a[1]) * k / 8]));
    await me.frames(20);
    d.updateButtonValue('trigger', 0);
    await me.frames(10);
  }, [from, to]);
  await drag(SPOTS.high, SPOTS.low);
  const up = await face();
  assert.notEqual(up, end);
  await shot('scrolled');
  await say('hello');
  await page.evaluate(() => me.frames(10));
  assert.equal(await page.evaluate(() => told.some((m) => m.detail)), false, 'a drag opens nothing');
  assert.equal(await page.evaluate(() => app.live.log.lines.length), 9);
  await shot('unseen');
  await press(SPOTS.latest);
  const now = await face();
  assert.notEqual(now, up);

  // The stick of the hand that points at it, and the bar.
  await page.evaluate(async (s) => {
    await me.aim('right', me.at(me.seen(), s));
    headset.controllers.right.updateAxes('thumbstick', 0, -1);
    await new Promise((r) => { setTimeout(r, 1200); });
    headset.controllers.right.updateAxes('thumbstick', 0, 0);
    await me.frames(5);
  }, SPOTS.high);
  const top = await face();
  assert.notEqual(top, now);
  await press(SPOTS.latest);
  assert.equal(await face(), now);
  await press(SPOTS.bar);
  assert.equal(await face(), top, 'the top of the bar is the beginning');

  // The first tool call is the picture: under two lines of a row each.
  const line = 0.0110 * 1.9 + 0.0065, card = 0.0495;
  const step = (n) => [SPOTS.high[0], SPOTS.top - line * 2 - card * n - 0.02];
  await press(step(0));
  await page.waitForFunction(() => told.some((m) => m.detail?.lines?.some((l) => l.who === 10)));
  await page.evaluate(() => me.frames(20));
  await shot('picture');
  await press(INSIDE.back);
  assert.equal(await face(), top, 'back where it was');

  await press(step(1));
  await page.waitForFunction(() => told.some((m) => m.detail?.lines?.some((l) => l.who === 9)));
  await page.evaluate(() => me.frames(20));
  await shot('diff');
  await page.evaluate(async (s) => {
    await me.aim('right', me.at(me.seen(), s));
    headset.controllers.right.updateAxes('thumbstick', 0, 1);
  }, INSIDE.high);
  await page.waitForFunction(() => app.live.log.lines.some((l) => l.parts?.[0].text.length > 12_000));
  await page.evaluate(async () => { headset.controllers.right.updateAxes('thumbstick', 0, 0); await me.frames(10); });
  await shot('further');
  await press(INSIDE.back);

  await press(SPOTS.commands);
  await pick('Show');
  await shot('levels');
  await pick('Everything');
  await page.evaluate(() => me.frames(10));
  await press(SPOTS.latest);
  await shot('everything');
  await press(SPOTS.commands);
  await pick('Show');
  await pick('Only answers');
  assert.equal(await page.evaluate(() => app.live.log.shown.length), 4);
  await press(SPOTS.commands);
  await pick('New conversation');
  await page.waitForFunction(() => app.live.log.lines.length === 0);
  await page.evaluate(() => me.frames(10));
  await shot('empty');
  assert.deepEqual(errors, []);
});

test('with bare hands: a pinch pulls it, and so does a finger, and older lines come as they are needed', { timeout: wait(110_000) }, async (t) => {
  const { page, say, errors, shot, face, enter } = await visit(t, { hands: true });
  for (let i = 0; i < 25; i++) await say('paint this blue');
  await page.reload();
  await page.waitForFunction(() => app?.live?.log.lines.length === 40);
  await enter();
  await page.evaluate(async () => { await me.frames(3); companion.toggle(); await me.frames(30); });
  const end = await face();
  const pull = (from, to) => page.evaluate(async ([a, b]) => {
    const p = me.seen(), hand = headset.hands.right;
    await me.aim('right', me.at(p, a), [0.2, 1.15, -0.25]);
    // A bare hand's ray is smoothed, and it follows a jump that no hand makes only slowly.
    await me.frames(25);
    hand.updatePinchValue(1);
    for (let k = 0; k <= 8; k++) await me.aim('right', me.at(p, [a[0] + (b[0] - a[0]) * k / 8, a[1] + (b[1] - a[1]) * k / 8]));
    await me.frames(20);
    hand.updatePinchValue(0);
    await me.frames(12);
  }, [from, to]);
  await pull(SPOTS.high, SPOTS.low);
  const once = await face();
  assert.notEqual(once, end, 'a pinch pulls it');
  await shot('pinched');

  await page.evaluate(async ([a, b]) => {
    const p = me.seen();
    await me.touch('right', me.at(p, a, 0.03));
    await me.touch('right', me.at(p, a, -0.004));
    await me.touch('right', me.at(p, b, -0.004), 20);
    await me.frames(20);
    await me.touch('right', me.at(p, b, 0.1));
    await me.frames(10);
  }, [SPOTS.high, SPOTS.low]);
  const twice = await face();
  assert.notEqual(twice, once, 'a finger does too');
  await shot('touched');
  assert.equal(await page.evaluate(() => told.some((m) => m.detail)), false);

  for (let i = 0; i < 12 && await page.evaluate(() => app.live.log.lines.length) < 75; i++) await pull(SPOTS.high, SPOTS.low);
  assert.equal(await page.evaluate(() => app.live.log.lines.length), 75, 'all of it');
  assert.deepEqual(errors, []);
});

test('what goes on in the background: its button, the list, its steps, and stopping it', { timeout: wait(110_000) }, async (t) => {
  const { page, say, errors, press, pick, enter, choose } = await visit(t);
  await choose('claude');
  await enter();
  await page.evaluate(async () => { await me.press('left', 'y-button', 60); await me.frames(30); });
  await say('hand A real car: long');
  await page.waitForFunction(() => app.live.jobs.sign === '1 going on');
  await page.evaluate(() => me.frames(20));
  const shot = (name) => picture(page, `jobs-panel-${name}`, [0.3, 0.4, 0.27, 0.47]);
  await shot('sign');
  await press(SPOTS.jobs);
  assert.deepEqual(await page.evaluate(() => [shown.title, shown.items[0].text]), ['In the background', 'A real car']);
  await shot('list');
  await pick('A real car');
  await page.evaluate(() => me.frames(10));
  await shot('one');
  await pick('See its steps');
  await page.waitForFunction(() => told.some((m) => m.name === 'A real car') && told.some((m) => m.chat?.lines?.some((l) => /Read the code/.test(l.title))));
  await page.evaluate(() => me.frames(20));
  await shot('steps');
  await page.waitForFunction(() => told.findLast((m) => 'jobs' in m)?.jobs === 'Back');
  await press(SPOTS.jobs);
  assert.equal(await page.evaluate(() => told.findLast((m) => m.name)?.name), 'Claude Code');
  await press(SPOTS.jobs);
  await pick('A real car');
  await page.evaluate(() => me.frames(10));
  await pick('Stop it');
  await page.waitForFunction(() => app.live.jobs.list[0].state === 'stopped');
  assert.deepEqual(errors, []);
});
