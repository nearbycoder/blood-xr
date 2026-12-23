// The companion panel in an emulated headset: a real MCP server, a real compiler and real Chrome, a
// person with controllers or bare hands, and a recogniser that hears what it is told.
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import test from 'node:test';
import { copyRepo, openBrowser, startAgent } from './live-kit.mjs';
import { person, SPOTS } from './live-panel-kit.mjs';

mkdirSync('dist/shots', { recursive: true });

async function visit(t, { mode = 'VR', hands = false, before } = {}) {
  const repo = copyRepo();
  t.after(repo.remove);
  const agent = await startAgent(repo.dir);
  t.after(() => agent.stop());
  const browser = await openBrowser({ headset: true });
  t.after(browser.close);
  await browser.tab.addInitScript(person);
  if (before) await browser.tab.addInitScript(before);
  const page = await browser.tab.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (/panel/.test(m.text())) errors.push(m.text()); });
  await page.goto((await agent.call('live_status')).data.to_connect.address);
  await page.waitForFunction(() => window.app?.live?.state.connected, null, { timeout: 30_000 });
  await page.getByRole('button', { name: `Enter ${mode}` }).click();
  await page.waitForFunction(() => window.app.x.input[3] > 0);
  await page.evaluate(async (bare) => {
    if (bare) headset.primaryInputMode = 'hand';
    me.watch();
    window.decisions = [];
    app.live.addEventListener('decision', (e) => decisions.push(e.detail));
    await me.frames(5);
    me.put('left', [-0.4, 0.9, -0.1], [0, 0, 0, 1]);
    me.put('right', [0.25, 1.2, -0.3], [0, 0, 0, 1]);
    await me.frames(5);
  }, hands);
  const shot = async (name) => {
    const { image } = await page.evaluate(() => app.live.screenshot(1024, { panel: true }));
    writeFileSync(`dist/shots/live-panel-${name}.jpg`, Buffer.from(image, 'base64'));
  };
  /** Points the right hand at a place on whatever panel is open, and presses. */
  const press = (spot) => page.evaluate(async (s) => {
    await me.aim('right', me.at(me.seen(), s));
    await me.press('right');
  }, spot);
  const tapY = () => page.evaluate(async () => { await me.press('left', 'y-button', 60); await me.frames(20); });
  const state = () => page.evaluate(() => app.live.state);
  const get = async (id) => (await agent.call('world_get', { entities: [id] })).data.entities[0];
  return { repo, agent, page, errors, shot, press, tapY, state, get };
}

/** The buttons of a list of `n`, whose note takes one line. */
const item = (n, i, lines = 1) => {
  const rows = Math.ceil(n / 2);
  const high = 0.032 + 0.034 + 0.0133 * lines + rows * 0.040 + 0.009 * (rows + 1);
  const wide = i === n - 1 && n % 2 ? 0 : 0.0845;
  return [i % 2 ? wide : -wide, -high / 2 + 0.036 + (rows - 1 - Math.floor(i / 2)) * 0.049];
};

test('asked by voice, done by an agent, and taken back on the panel', { timeout: 90_000 }, async (t) => {
  const { agent, page, errors, shot, press, tapY, state, get } = await visit(t);
  const was = await get('1:2');
  const seen = await agent.call('frame_stats');
  await tapY();
  assert.ok(await page.evaluate(() => me.seen()?.size[0] > 0.3), 'Y opens it');

  const stats = await agent.call('frame_stats');
  assert.equal(stats.data.draws, seen.data.draws);
  assert.ok(stats.data.panel.instances > 100);

  // The person points at the cube in front, then goes to the button and says "this".
  await page.evaluate(async () => { await me.aim('right', [0, 1.4, -2], [0.3, 1.4, -0.4]); await me.frames(60); });
  await shot('this');
  await page.evaluate(async (s) => {
    await me.aim('right', me.at(me.seen(), s));
    headset.controllers.right.updateButtonValue('trigger', 1);
  }, SPOTS.talk);
  await page.waitForFunction(() => app.live.state.talking);
  await page.evaluate(async () => { speech.on.say('give this one'); await me.frames(10); });
  await shot('listening');
  // The ray may leave the panel while they talk.
  await page.evaluate(async () => { await me.aim('right', [1, 1, -2]); await me.frames(10); });
  assert.equal((await state()).talking, true);
  await page.evaluate(() => { speech.on.say('give this one a gold hat'); headset.controllers.right.updateButtonValue('trigger', 0); });
  const heard = await agent.call('wait_for_user', { timeout_seconds: 10 });
  assert.equal(heard.data.text, 'give this one a gold hat');
  assert.equal(heard.data.how, 'spoken');
  const { pointing, pointing_at_start: start } = heard.all[1];
  assert.equal((start ?? pointing).best, '1:2');
  assert.equal((start ?? pointing).pointed_at_just_before.id, '1:2');
  assert.equal((await state()).phase, 'thinking');
  const edit = await agent.call('world_edit', { operations: [{ op: 'set', entity: '1:2', color: 'gold', grow: 1.5 }] });
  assert.ok(!edit.error, edit.text);
  await agent.call('say', { text: 'It is gold now, and half as big again.' });
  assert.equal(await page.evaluate(() => window.spoken), 'It is gold now, and half as big again.');
  const now = await get('1:2');
  assert.notEqual(now.color, was.color);
  assert.equal((await state()).change, 'Last change: the yellow thing: colour, size');
  await page.evaluate(() => me.frames(10));
  await shot('answer');

  // Nothing of the panel is in the world the agent works in.
  assert.equal((await agent.call('world_describe')).data.entities, 14);
  await agent.call('world_screenshot').then(({ image }) => writeFileSync('dist/shots/live-panel-agent-view.jpg', Buffer.from(image.data, 'base64')));

  await press(SPOTS.undo);
  await page.waitForFunction(() => app.live.state.canRedo);
  assert.deepEqual(await get('1:2').then(({ color, scale }) => ({ color, scale })), { color: was.color, scale: was.scale });
  await shot('undone');
  await press(SPOTS.redo);
  await page.waitForFunction(() => app.live.state.canUndo);
  assert.equal((await get('1:2')).color, now.color);
  await page.evaluate(() => app.live.say('and now?'));
  assert.equal((await agent.call('wait_for_user')).all[1].pointing.person_did.length, 2);
  assert.deepEqual(errors, []);
});

test('a hand on the panel is not in the world, and a closed panel takes nothing', { timeout: 90_000 }, async (t) => {
  const { page, errors, press, tapY } = await visit(t);
  // The experience's own cube follows the right hand, so it tells what the experience is given.
  const id = await page.evaluate(() => JSON.parse(app.x.command('{"op":"list"}')).entities.at(-1).id);
  const follows = async (to) => page.evaluate(async ([e, p]) => {
    const at = () => JSON.parse(app.x.command(JSON.stringify({ op: 'get', entities: [e] }))).entities[0].position;
    const a = at();
    const { x, y, z } = headset.controllers.right.position;
    headset.controllers.right.position.set(x + p, y, z);
    await me.frames(3);
    const b = at();
    headset.controllers.right.position.set(x, y, z);
    return Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) > Math.abs(p) / 2;
  }, [id, to]);
  const at = (spot) => page.evaluate(async (s) => { await me.aim('right', me.at(me.seen(), s)); await me.frames(3); }, spot);
  assert.ok(await follows(0.02));
  await tapY();
  await at([0, 0]);
  assert.ok(!(await follows(0.02)), 'pointing at the panel');
  await page.evaluate(async () => { await me.aim('right', [1.5, 1, -2]); await me.frames(3); });
  assert.ok(await follows(0.02), 'pointing past it');
  // A trigger that went down on something of the experience's stays with the experience.
  await page.evaluate(async () => { headset.controllers.right.updateButtonValue('trigger', 1); await me.frames(5); });
  await at([0, 0]);
  assert.ok(await follows(0.02), 'holding something');
  await page.evaluate(async () => { headset.controllers.right.updateButtonValue('trigger', 0); await me.frames(5); });
  assert.ok(!(await follows(0.02)));
  await press(SPOTS.close);
  await page.evaluate(() => me.frames(5));
  assert.equal(await page.evaluate(() => me.seen()), null);
  assert.ok(await follows(0.02), 'closed');
  assert.deepEqual(errors, []);
});

test('with bare hands: a palm to the face, and a fingertip', { timeout: 90_000 }, async (t) => {
  const { page, errors, shot, state } = await visit(t, { hands: true, mode: 'AR' });
  await page.evaluate(async () => {
    headset.hands.left.poseId = 'open';
    headset.hands.right.poseId = 'point';
    // Fingers up, palm to the face.
    me.put('left', [-0.12, 1.42, -0.42], [0, Math.SQRT1_2, -Math.SQRT1_2, 0]);
    await me.frames(60);
  });
  const wrist = await page.evaluate(() => me.seen());
  assert.ok(wrist && wrist.size[0] < 0.2, 'the small panel is out');
  await shot('palm');
  const poke = (spot, deep = -0.002) => page.evaluate(async ([s, z]) => {
    const p = me.seen();
    await me.touch('right', me.at(p, s, 0.04));
    await me.touch('right', me.at(p, s, z), 6);
    await me.frames(2);
  }, [spot, deep]);
  const back = () => page.evaluate(async () => { const { x, y, z } = headset.hands.right.position; headset.hands.right.position.set(x, y, z + 0.12); await me.frames(6); });

  // Talking straight from the wrist.
  await poke([-0.03, -0.018]);
  assert.equal((await state()).talking, true);
  await page.evaluate(() => speech.on.say('hello'));
  await back();
  assert.equal((await state()).talking, false);

  await poke([0.0475, -0.018]);
  await back();
  await page.evaluate(async () => { me.put('left', [-0.4, 0.9, -0.1], [0, 0, 0, 1]); await me.frames(20); });
  assert.ok(await page.evaluate(() => me.seen()?.size[0] > 0.3), 'the large one is open');
  await poke(SPOTS.talk);
  assert.equal((await state()).talking, true);
  await shot('poke');
  await back();
  assert.equal((await state()).talking, false);

  // From farther off, a pinch does it.
  await page.evaluate(async (s) => {
    headset.hands.right.poseId = 'default';
    await me.aim('right', me.at(me.seen(), s), [0.2, 1.2, -0.2]);
    headset.hands.right.updatePinchValue(1);
    await me.frames(10);
  }, SPOTS.talk);
  assert.equal((await state()).talking, true);
  await page.evaluate(async () => { headset.hands.right.updatePinchValue(0); await me.frames(10); });
  assert.equal((await state()).talking, false);
  assert.deepEqual(errors, []);
});

test('without speech recognition there are commands, and the experience\'s own tools', { timeout: 90_000 }, async (t) => {
  const { agent, page, errors, shot, press, tapY, state, get } = await visit(t, {
    before: () => { for (const k of ['SpeechRecognition', 'webkitSpeechRecognition']) Object.defineProperty(window, k, { value: undefined }); },
  });
  await tapY();
  await shot('no-speech');
  const was = await get('1:2');
  await page.evaluate(async () => { await me.aim('right', [0, 1.4, -2], [0.3, 1.4, -0.4]); await me.frames(60); });
  await press(item(8, 0, 2));
  await page.waitForFunction(() => app.live.state.canUndo);
  assert.ok(Math.abs((await get('1:2')).scale[0] / was.scale[0] - 1.25) < 0.01, 'Bigger');
  assert.match((await state()).change, /size/);

  await page.evaluate(() => me.frames(10));
  await press(item(8, 6, 2));
  await page.evaluate(() => me.frames(10));
  await shot('tool');
  const turned = (await get('2:3')).rotation;
  await page.evaluate(() => me.frames(10));
  assert.deepEqual((await get('2:3')).rotation, turned, 'the first press stops the ring');
  await press(item(8, 3));
  assert.equal((await agent.call('wait_for_user', { timeout_seconds: 10 })).data.text, 'What is this?');
  assert.deepEqual(errors, []);
});

test('which agent, stopping it, and what it may do', { timeout: 90_000 }, async (t) => {
  const { page, errors, shot, press, tapY } = await visit(t);
  const refuse = [-0.095, -0.1425], allow = [0.045, -0.1425], more = [0.128, -0.1425];
  const decisions = () => page.evaluate(() => decisions.splice(0).map((d) => [d.id, d.allow]));
  const ask = (q) => page.evaluate(async (it) => { app.live.ask(it); await me.frames(5); }, q);
  await page.evaluate(() => {
    window.heard = [];
    for (const kind of ['choose', 'stop']) app.live.addEventListener(kind, (e) => heard.push([kind, e.detail]));
    app.live.setAgent({ id: 'one', name: 'Robin', working: true, agents: [{ id: 'one', name: 'Robin' }, { id: 'two', name: 'Sam' }] });
  });
  await tapY();
  await press(SPOTS.stop);
  await press(SPOTS.switch);
  await page.evaluate(() => me.frames(10));
  // Without a note there is one line and one gap less.
  await press([0.0845, -0.0375]);
  assert.deepEqual(await page.evaluate(() => heard), [['stop', { agent: 'one' }], ['choose', { id: 'two' }]]);

  await ask({ id: 1, title: 'Robin wants to run a command', text: 'npm test' });
  await press(allow);
  assert.deepEqual(await decisions(), [], 'a press that was already on its way allows nothing');
  await page.evaluate(() => new Promise((r) => setTimeout(r, 900)));
  await shot('ask');
  await press(allow);
  assert.deepEqual(await decisions(), [[1, true]]);
  await ask({ id: 2, text: 'npm test' });
  await press(refuse);
  assert.deepEqual(await decisions(), [[2, false]]);

  await ask({ id: 3, text: Array.from({ length: 20 }, (_, i) => `step ${i}: a line of what it is going to do`).join('\n') });
  await page.evaluate(() => new Promise((r) => setTimeout(r, 900)));
  await press(allow);
  assert.deepEqual(await decisions(), [], 'not before the last page');
  await press(more);
  await page.evaluate(() => new Promise((r) => setTimeout(r, 900)));
  await shot('ask-last');
  await press(allow);
  assert.deepEqual(await decisions(), [[3, true]]);

  await ask({ id: 4, text: 'npm test' });
  await tapY();
  assert.deepEqual(await decisions(), [[4, false]], 'closing it is no');
  await ask({ id: 5, text: 'npm test', seconds: 0.3 });
  await page.waitForFunction(() => decisions.length === 1);
  assert.deepEqual(await decisions(), [[5, false]], 'so is silence');
  assert.deepEqual(errors, []);
});

test('it rides with the player, and outlives a rebuild and code that keeps stopping', { timeout: 120_000 }, async (t) => {
  const { agent, page, errors, shot, tapY, state } = await visit(t);
  await tapY();
  const from = await page.evaluate(() => me.panel());
  // The player is moved and turned in the new code. In the room, the panel stays where it was.
  const built = await agent.call('source_write', { path: 'game.blood', rebuild: true, edits: [{
    find: '    Game { ring, hand, spin: 1.0, turned: 0.0 }',
    replace: '    w.rig.pos = math.Vec3.new(0.4, 0.2, 0.5)\n    w.rig.yaw = 0.6\n    Game { ring, hand, spin: 1.0, turned: 0.0 }' }] });
  assert.ok(!built.error, built.text);
  await page.evaluate(() => me.frames(10));
  const rig = { pos: [0.4, 0.2, 0.5], yaw: 0.6 };
  const now = await page.evaluate((r) => me.seen(r).pos, rig);
  assert.ok(Math.hypot(...now.map((v, i) => v - from.pos[i])) < 0.02, `${now} is not ${from.pos}`);
  await shot('moved');

  const broken = await agent.call('source_write', { path: 'game.blood', rebuild: true, edits: [{ find: 'g.turned += f.dt * g.spin', replace: 'g.turned = = 1.0' }] });
  assert.ok(broken.error);
  await page.evaluate(() => me.frames(10));
  await shot('build-error');

  // From a moment on, every frame traps, so starting again doesn't help.
  const when = await page.evaluate(() => performance.now() / 1000 + 9);
  const bad = await agent.call('source_write', { path: 'game.blood', rebuild: true, edits: [{ find: 'g.turned = = 1.0', replace: `g.turned += f.dt * g.spin\n    assert f.time < ${when.toFixed(1)}` }] });
  assert.ok(!bad.error, bad.text);
  await page.waitForFunction(() => app.live.state.stopped, null, { timeout: 20_000 });
  await page.evaluate(async () => { headset.position.set(0.1, 1.6, 0); await new Promise((r) => setTimeout(r, 300)); });
  await shot('trap');
  assert.equal(await page.evaluate(() => app.session !== null && me.seen()?.size[0] > 0.3), true);
  await page.evaluate(async ([s, r]) => { await me.aim('right', me.at(me.seen(r), s)); headset.controllers.right.updateButtonValue('trigger', 1); }, [SPOTS.talk, rig]);
  await page.waitForFunction(() => app.live.state.talking);
  await page.evaluate(() => { speech.on.say('it stopped, please fix it'); headset.controllers.right.updateButtonValue('trigger', 0); });
  assert.equal((await agent.call('wait_for_user', { timeout_seconds: 10 })).data.text, 'it stopped, please fix it');
  const fixed = await agent.call('source_write', { path: 'game.blood', rebuild: true, edits: [{ find: `assert f.time < ${when.toFixed(1)}`, replace: '' }] });
  assert.ok(!fixed.error, fixed.text);
  assert.equal((await state()).stopped, null);
  await page.evaluate(() => me.frames(10));
  assert.ok(await page.evaluate(() => me.seen()?.size[0] > 0.3));
  await shot('fixed');
  assert.deepEqual(errors, []);
});
