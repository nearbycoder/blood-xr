// An agent and a person in the same world: a real MCP server, a real compiler and real Chrome,
// on a copy of the repository.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { wait as patience } from './browser.mjs';
import { sphere } from '../unit/assets-files.mjs';
import { connected, copyRepo, openBrowser, pixels, startAgent } from './live-kit.mjs';

mkdirSync('dist/shots', { recursive: true });
const keep = (name, image) => writeFileSync(`dist/shots/${name}.jpg`, Buffer.from(image.data, 'base64'));
/** Survives everything but a page load. */
const brand = (page) => page.evaluate(() => { window.brand = Math.random(); return window.brand; });
const frames = async (page, n = 5) => {
  const from = await page.evaluate(() => window.app.frames);
  await page.waitForFunction((to) => window.app.frames >= to, from + n);
};

async function scene(t, { args, headset, port, era } = {}) {
  const repo = copyRepo();
  t.after(repo.remove);
  const agent = await startAgent(repo.dir, args, { port, era });
  t.after(() => agent.stop());
  const browser = await openBrowser({ headset });
  t.after(browser.close);
  const page = await browser.tab.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const { data } = await agent.call('live_status');
  if (!args?.includes('--wifi')) {
    await page.goto(data.to_connect.address);
    await connected(page);
  }
  return { repo, agent, page, errors, tab: browser.tab, status: data, game: join(repo.dir, 'demos/hello/game.blood') };
}

test('an agent makes a model in steps, changes a part of it, and it is there on the next visit', { timeout: patience(60_000) }, async (t) => {
  const { agent, page, errors } = await scene(t);
  const found = await agent.call('model_help', { about: ['car'], parts: 'headlight' });
  assert.equal(found.all.at(-1).parts.headlight.params.bezel, 'chrome');
  const car = JSON.parse(/```json\n([^]*?)\n```/.exec(found.text)[1]);
  const { hull, wheel, ...rest } = car.parts;
  const edit = async (request) => {
    const r = await agent.call('world_edit', { operations: [request] });
    assert.ok(!r.error, r.text);
    return r.data;
  };
  const first = await edit({ ...car, parts: { hull, wheel } });
  assert.deepEqual(first.built.parts, ['hull', 'wheel', 'door', 'bonnet']);
  for (const name of ['wheel front left', 'door right', 'bonnet']) assert.ok(first.built.moving.includes(`sports car/${name}`), name);
  const whole = (await edit({ op: 'model', name: car.name, parts: rest })).built;
  assert.ok(whole.parts.length > 8 && !whole.problems, JSON.stringify(whole));
  assert.ok(whole.triangles < 80_000 && whole.draws < 30);
  const red = await agent.call('world_screenshot');
  keep('live-model', red.image);
  await edit({ op: 'set', entity: 'sports car/hull', color: 'blue' });
  const painted = (await agent.call('world_screenshot')).image;
  keep('live-model-blue', painted);
  const [a, b] = [await pixels(page, red.image.data), await pixels(page, painted.data)];
  assert.ok(b.blue > a.blue + 2000, `blue went from ${a.blue} to ${b.blue}`);

  // The page writes down what was changed once nothing has moved for a while.
  await page.waitForFunction(() => Object.values(localStorage).some((v) => v.includes('sports car')), null, { timeout: 10_000 });
  await page.reload();
  await connected(page);
  await page.waitForFunction(() => !window.app.x.out[17], null, { timeout: 10_000 });
  const again = await agent.call('world_get', { entities: ['sports car'] });
  assert.ok(!again.error, again.text);
  assert.match(again.text, /spoiler/);
  assert.deepEqual(errors, []);
});

test('a model is kept in the code of the world, and in the library for another', { timeout: patience(90_000) }, async (t) => {
  const { agent, page, errors, repo } = await scene(t);
  const call = async (name, args) => { const r = await agent.call(name, args); assert.ok(!r.error, r.text); return r.data; };
  const parts = { bed: { box: [1, 0.3, 2], at: [0, 0.6, 0], look: 'wood' }, wheel: { use: 'classic wheel', axis: 'x', at: [0.6, 0.34, 0.6], mirror: true, moves: 'spin' } };
  await call('world_edit', { operations: [{ op: 'model', name: 'cart', position: [1, 0, -3], rotation: [0, 40, 0], looks: { wood: 'oak' }, parts }] });
  const found = () => page.evaluate(() => app.live.command({ op: 'list', name: 'cart/wheel left' }).then((r) => r.reply.entities.map((e) => [e.position, e.name])));
  const before = await found();
  await call('model_keep', { model: 'cart', in: 'library', as: 'hay cart' });
  await call('model_keep', { model: 'cart', in: 'source' });
  assert.deepEqual(await found(), before, 'it stands where it stood, once');
  assert.match(readFileSync(join(repo.dir, 'demos/hello/models.blood'), 'utf8'), /"use":"classic wheel"/);
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await connected(page);
  assert.deepEqual(await found(), before, 'and for somebody who changed nothing');
  const again = await call('world_edit', { operations: [{ op: 'model', name: 'second', position: [-1, 0, -3], like: 'hay cart' }] });
  assert.deepEqual(again.built.parts, ['bed', 'wheel']);
  assert.ok((await agent.call('world_edit', { operations: [{ op: 'model', name: 'cart', looks: { wood: 'pine' } }] })).text.includes('models.blood'));
  assert.deepEqual(errors, []);
});

test('an agent describes, edits, sees and undoes', { timeout: patience(60_000) }, async (t) => {
  const { agent, page, errors } = await scene(t, { era: '2025-06-18' });
  const world = await agent.call('world_describe');
  assert.equal(world.data.entities, 14);
  assert.match(world.text, /^<from-world/);
  assert.ok(world.text.length < 3000);

  const before = await agent.call('world_screenshot');
  keep('live-before', before.image);
  const edit = await agent.call('world_edit', { operations: [
    { op: 'spawn', shape: 'sphere', position: [0, 1.6, -1.6], size: 0.7, color: 'green', name: 'ball' },
    { op: 'set', entities: ['1:2', '2:3'], color: 'blue' },
  ] });
  assert.ok(!edit.error, edit.text);
  const after = await agent.call('world_screenshot');
  keep('live-after', after.image);
  const [a, b] = [await pixels(page, before.image.data), await pixels(page, after.image.data)];
  assert.ok(a.green < 50 && b.green > 5000, `green went from ${a.green} to ${b.green}`);
  assert.ok(a.blue < 50 && b.blue > 500, `blue went from ${a.blue} to ${b.blue}`);

  assert.deepEqual((await agent.call('world_undo')).data.undone, ['batch of 2']);
  const undone = await agent.call('world_screenshot');
  const c = await pixels(page, undone.image.data);
  assert.ok(c.green < 50 && c.blue < 50);
  assert.equal((await agent.call('world_describe')).data.entities, 14);

  const wrong = await agent.call('world_edit', { operations: [{ op: 'set', entity: 'bal', scale: 2 }] });
  assert.ok(wrong.error);
  assert.match(wrong.text, /Nothing is named/);
  // The code turns the ring every frame. The agent is told so, and that its turn is added to that.
  const fought = await agent.call('world_edit', { operations: [{ op: 'set', entity: '1:2', rotation: [0, 0, 0] }] });
  const [{ note, ...said }] = fought.data.overwritten;
  assert.deepEqual(said, { id: '1:2', fields: ['rotation'] });
  assert.match(note, /stays on top/);
  assert.deepEqual((await agent.call('experience_tools')).data.tools.map((x) => x.name), ['spin']);
  assert.match((await agent.call('experience_call', { name: 'spin', args: { speed: 0 } })).data.result, /turns at 0/);
  assert.ok((await agent.call('frame_stats')).data.frame_ms.typical > 0);
  assert.deepEqual(errors, []);
});

test('"give this one a hat" means the thing the person clicked', { timeout: patience(60_000) }, async (t) => {
  const { agent, page } = await scene(t);
  const wait = agent.call('wait_for_user', { timeout_seconds: 20 });
  await page.waitForFunction(() => window.app.live.state.agentListening);
  // The cube to the right of the middle.
  await page.mouse.click(985, 435);
  await page.locator('bxr-live-console').waitFor();
  await page.mouse.click(120, 675);
  await page.keyboard.type('give this one a hat');
  await page.screenshot({ path: 'dist/shots/live-console-typing.png' });
  await page.keyboard.press('Enter');
  const heard = await wait;
  assert.equal(heard.data.text, 'give this one a hat');
  assert.equal(heard.data.how, 'typed');
  const { pointing } = heard.all[1];
  assert.deepEqual(pointing.person.facing, [0, 0, -1]);
  assert.ok(pointing.clicked.position[0] > 0.5, 'it is on the right');
  const id = pointing.best;
  const grown = await agent.call('world_edit', { operations: [{ op: 'set', entity: id, grow: 2 }] });
  assert.deepEqual(grown.data.results[0].entities[0].scale, [2, 2, 2]);
  await agent.call('say', { text: 'Done. It is twice the size.' });
  await frames(page);
  await page.screenshot({ path: 'dist/shots/live-console.png' });
});

test('an agent paints the one surface of a large thing, and undo takes it off', { timeout: patience(60_000) }, async (t) => {
  const { agent, page, errors } = await scene(t);
  const blue = async () => (await pixels(page, (await agent.call('world_screenshot')).image.data)).blue;
  const before = await blue();
  await page.mouse.move(640, 700);
  await frames(page);
  const { id: entity, point } = await page.evaluate(() => app.live.pointing().cursor);
  assert.ok(point[1] < 0.05, 'the cursor is on the floor');
  await page.evaluate(() => { app.live.addEventListener('reply', (e) => { window.heard = e.detail.text; }); });
  await agent.call('world_edit', { operations: [{ op: 'paint', entity, point, color: 'blue' }], say: 'The floor is blue now.' });
  assert.equal(await page.evaluate(() => window.heard), 'The floor is blue now.', 'told with the change');
  await frames(page);
  assert.ok(await blue() > before + 5000, 'the floor is blue');
  await agent.call('world_undo', {});
  await frames(page);
  assert.ok(Math.abs(await blue() - before) < 500, 'and is as it was');
  assert.deepEqual(errors, []);
});

test('what an agent or a hand changes is on this device next time, through a rebuild too', { timeout: patience(120_000) }, async (t) => {
  const { agent, page, errors, game } = await scene(t);
  const look = async (id) => (await agent.call('world_get', { entities: [id] })).data.entities[0];
  const settled = () => page.waitForTimeout(900);
  assert.equal((await agent.call('world_describe')).data.changed, undefined);
  const edit = await agent.call('world_edit', { operations: [
    { op: 'spawn', shape: 'cone', position: [0, 1.6, -1.2], size: 0.3, color: 'gold', name: 'hat' }, { op: 'set', entity: '2:3', color: 'blue' },
  ] });
  assert.ok(!edit.error, edit.text);
  const { color } = await look('2:3');
  // By hand, in the same page: the same history, and the same place to be kept.
  await page.locator('blood-xr .change').click();
  await page.waitForFunction(() => app.editing);
  await page.evaluate(() => { const { x } = app; x.edit({ do: 'sky' }); x.edit({ do: 'color', arg: '#7a4fd0' }); });
  await settled();
  assert.deepEqual(await page.evaluate(() => [app.changes, app.live.state.canUndo, app.live.state.change]), [3, true, 'Last change: by hand']);
  const { changed } = (await agent.call('world_describe')).data;
  assert.equal(changed.count, 3);
  assert.deepEqual(changed.things.map((x) => x.how).sort(), ['added', 'changed']);
  assert.equal(changed.env, true);

  // New code takes over: the changes and the mode go on.
  writeFileSync(game, readFileSync(game, 'utf8').replace('math.Vec3.new(0.0, 1.4, -2.0)', 'math.Vec3.new(0.0, 1.5, -2.0)'));
  await page.waitForFunction(() => app.x.command('{"op":"get","entity":"3:4"}').includes('1.5,'), null, { timeout: 60_000 });
  assert.deepEqual([(await look('2:3')).color, (await look('hat')).position], [color, [0, 1.6, -1.2]]);
  await page.waitForFunction(() => app.editing);
  await page.evaluate(() => app.edit(false));
  await settled();
  await page.waitForTimeout(1500);

  await page.reload();
  await connected(page);
  await frames(page, 10);
  assert.deepEqual([(await look('2:3')).color, (await look('hat')).position], [color, [0, 1.6, -1.2]]);
  assert.equal((await look('2:3')).position[1], 1.5, 'what nobody changed is as the new code has it');
  assert.equal(await page.evaluate(() => app.changes), 3);

  const back = await agent.call('world_edit', { operations: [{ op: 'reset', entity: '2:3' }] });
  assert.ok(!back.error, back.text);
  assert.notEqual((await look('2:3')).color, color);
  await page.evaluate(() => app.resetChanges());
  assert.equal((await agent.call('world_describe')).data.changed, undefined);
  assert.equal(await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('bxr-changes')).length), 0);
  assert.deepEqual(errors, []);
});

test('saving a file swaps the code under the running world', { timeout: patience(120_000) }, async (t) => {
  const { agent, page, errors, game } = await scene(t);
  const mark = await brand(page);
  await agent.call('experience_call', { name: 'spin', args: { speed: 0.25 } });
  await agent.call('world_edit', { operations: [
    { op: 'set', entity: '3:4', position: [0.6, 1.9, -1.5], name: 'mine' },
    { op: 'spawn', shape: 'torus', position: [-0.6, 1.9, -1.5], size: 0.5, color: 'gold', name: 'ring' },
  ] });
  await frames(page);
  const turned = await page.evaluate(() => { window.sessionTurned = window.app.x.command('{"op":"get","entity":"1:2"}'); return window.sessionTurned; });

  // A person saves in their editor. Nobody calls rebuild.
  await page.evaluate(() => { window.first = window.app.x; });
  const source = readFileSync(game, 'utf8');
  const times = [];
  for (const colour of ['0.05, 0.1, 0.7', '0.5, 0.4, 0.05', '0.03, 0.5, 0.05']) {
    const seen = page.evaluate(() => new Promise((done) => {
      const was = window.app.x;
      const look = () => (window.app.x !== was && window.app.x.out[0] ? done() : requestAnimationFrame(look));
      look();
    }));
    const saved = performance.now();
    writeFileSync(game, source.replace('0.65, 0.03, 0.05', colour));
    await seen;
    times.push(Math.round(performance.now() - saved));
  }
  assert.ok(Math.min(...times) > 60, `each save was swapped in once: ${times}`);
  t.diagnostic(`from save to a drawn frame of the new code: ${times.join(', ')} ms`);

  assert.equal(await page.evaluate(() => window.brand), mark, 'the page never reloaded');
  assert.equal(await page.evaluate(() => window.app.x !== window.first), true);
  const kept = (await agent.call('world_get', { entities: ['mine', 'ring'] })).data.entities;
  assert.deepEqual(kept.map((e) => e.position), [[0.6, 1.9, -1.5], [-0.6, 1.9, -1.5]]);
  const shot = await agent.call('world_screenshot');
  keep('live-hot-swap', shot.image);
  const p = await pixels(page, shot.image.data);
  assert.ok(p.green > 3000 && p.red < 1500, JSON.stringify(p));
  // `keep` and @load carried the game's own numbers.
  assert.match(await page.evaluate(() => window.app.x.command('{"op":"tool","name":"spin","args":{}}')), /0\.25/);
  assert.notEqual(turned, '');

  // Code that doesn't compile changes nothing, and the message reaches the agent and the page.
  const broken = await agent.call('source_write', { path: 'game.blood', edits: [{ find: 'w.set_scale(hand', replace: 'w.set_scael(hand' }], rebuild: true });
  assert.ok(broken.error);
  assert.match(broken.text, /set_scael/);
  assert.match(broken.text, /game\.blood:\d+/);
  await frames(page);

  // Code that compiles and then traps is put aside.
  await agent.call('source_write', { path: 'game.blood', edits: [{ find: 'w.set_scael(hand', replace: 'w.set_scale(hand' }] });
  const trap = await agent.call('source_write', { path: 'game.blood', edits: [{ find: 'g.turned += f.dt * g.spin', replace: 'let gone: Vec<u32> = []\n    let _ = gone[g.ring.len()]\n    g.turned += f.dt * g.spin' }], rebuild: true });
  assert.ok(trap.error, trap.text);
  assert.match(trap.text, /index out of bounds/);
  assert.match(trap.text, /hello\.update|bxr_frame/);
  await frames(page);
  assert.equal((await agent.call('world_get', { entities: ['ring'] })).data.entities.length, 1, 'the earlier code still runs, with its world');
  assert.equal(await page.evaluate(() => window.brand), mark);

  const fixed = await agent.call('source_write', { path: 'game.blood', edits: [{ find: 'let gone: Vec<u32> = []\n    let _ = gone[g.ring.len()]\n    ', replace: '' }], rebuild: true });
  assert.ok(!fixed.error, fixed.text);
  t.diagnostic(`rebuild asked for by an agent: ${JSON.stringify({ compile_ms: fixed.all[1].ms, page: fixed.all[1].devices[0].ms })}`);
  assert.deepEqual(errors, []);
});

test('files the world loaded stay on screen through a rebuild, and come back after a failed one', { timeout: patience(60_000) }, async (t) => {
  const { agent, page, repo, game } = await scene(t);
  writeFileSync(join(repo.dir, 'demos/hello/ball.glb'), sphere());
  let fetched = 0;
  page.context().on('request', (r) => { if (r.url().endsWith('ball.glb')) fetched++; });
  const source = readFileSync(game, 'utf8').replace('    let hand = w.spawn(', `    let green = w.material(bxr.Material { color: math.Vec3.new(0.03, 0.5, 0.05) })
    let ball = w.load_mesh("ball.glb")
    w.set_name(w.spawn(ball, green, math.Vec3.new(0.0, 1.6, -5.0)), "ball")
    let hand = w.spawn(`);
  const build = async (content) => (await agent.call('source_write', { path: 'game.blood', content, rebuild: true }));
  // Turning cubes hide up to a tenth of it, more or less from shot to shot. Gone would be none at all.
  const green = async () => (await pixels(page, (await agent.call('world_screenshot')).image.data)).green;
  assert.ok(!(await build(source)).error);
  await page.waitForFunction(() => window.app.x.command('{"op":"describe"}').includes('"size":[2.0,2.0,2.0]'));
  await frames(page);
  const first = await green();
  assert.ok(first > 5000, `the ball is there: ${first}`);
  assert.equal(fetched, 1);

  assert.ok(!(await build(source.replace('0.65, 0.03, 0.05', '0.05, 0.1, 0.7'))).error);
  assert.ok(Math.abs((await green()) - first) < first * 0.25, 'it never left');
  assert.equal(fetched, 1);

  // This one takes the ball's place among the meshes before it traps.
  const bad = source.replace('w.load_mesh("ball.glb")', 'w.mesh(bxr.geo.cuboid(math.Vec3.splat(0.01)))').replace('g.turned += f.dt * g.spin', 'assert g.turned > 1000.0');
  assert.match((await build(bad)).text, /assertion failed/);
  await page.waitForTimeout(500);
  assert.ok(Math.abs((await green()) - first) < first * 0.25, 'it is back');
});

test('holding the talk button in a headset sends what was said, and what it was about', { timeout: patience(60_000) }, async (t) => {
  const { agent, page, tab } = await scene(t, { headset: true });
  // Chrome's own recogniser needs a microphone and a server, so this stands in for it.
  await tab.addInitScript(() => {
    window.webkitSpeechRecognition = window.SpeechRecognition = class {
      start() { window.recogniser = this; }
      stop() {
        this.onresult({ results: [Object.assign([{ transcript: 'give that one a gold hat' }], { isFinal: true })] });
        this.onend();
      }
    };
  });
  await page.reload();
  await connected(page);
  await page.getByRole('button', { name: 'Enter VR' }).click();
  await page.waitForFunction(() => window.app.x.input[3] === 1);
  const aim = (yaw) => page.evaluate((y) => {
    const c = window.headset.controllers.right;
    c.position.set(0, 1.4, -0.2);
    c.quaternion.set(0, Math.sin(y / 2), 0, Math.cos(y / 2));
  }, yaw);
  assert.equal(await page.evaluate(() => window.app.live.state.talking), false);
  await aim(0);
  await frames(page, 10);
  await page.evaluate(() => window.headset.controllers.left.updateButtonValue('y-button', 1));
  await page.waitForFunction(() => window.app.live.state.talking);
  await aim(Math.PI);
  await frames(page, 10);
  const wait = agent.call('wait_for_user', { timeout_seconds: 20 });
  await page.evaluate(() => window.headset.controllers.left.updateButtonValue('y-button', 0));
  const heard = await wait;
  assert.equal(heard.data.text, 'give that one a gold hat');
  assert.equal(heard.data.how, 'spoken');
  assert.equal(await page.evaluate(() => window.app.live.state.talking), false);
  // They pointed at the cube in front as they began, and had turned away by the end.
  const about = heard.all[1];
  assert.equal(about.pointing_at_start.best, '1:2');
  assert.notEqual(about.pointing.best, '1:2');
});

test('an edit that breaks the code is survived', { timeout: patience(60_000) }, async (t) => {
  const { agent, page } = await scene(t);
  await agent.call('world_edit', { operations: [{ op: 'spawn', shape: 'box', position: [0, 2, -2], name: 'keep' }] });
  const soft = await agent.call('world_edit', { operations: [{ op: 'despawn', entity: '1:2' }] });
  assert.deepEqual(soft.data.results[0].hidden, ['1:2']);
  await frames(page, 130);
  // The code still turns this cube, so really removing it makes the next frame trap.
  await agent.call('world_edit', { operations: [{ op: 'despawn', entity: '2:3', force: true }] });
  await frames(page);
  const next = await agent.call('world_describe');
  assert.equal(next.data.entities, 15);
  assert.equal(next.data.named[0].name, 'keep');
});

test('in a headset, a rebuild and a lost connection leave the session running', { timeout: patience(120_000) }, async (t) => {
  const port = 20_000 + Math.floor(Math.random() * 20_000);
  const { repo, agent, page, errors } = await scene(t, { headset: true, port });
  await page.getByRole('button', { name: 'Enter VR' }).click();
  await page.waitForFunction(() => window.app.session && window.app.x.input[3] === 1);
  await page.evaluate(() => { window.session = window.app.session; window.ended = 0; window.session.addEventListener('end', () => window.ended++); });
  await frames(page, 10);
  assert.equal((await agent.call('live_status')).data.connected[0].mode, 'vr');

  // Point the right controller at the middle cube of the ring.
  // The left one is out of sight, or the line over it that says what ☰ does would be in the picture.
  await page.evaluate(() => window.headset.controllers.left.position.set(-0.3, 0.6, 0.4));
  await page.evaluate(() => { const c = window.headset.controllers.right; c.position.set(0.3, 1.4, -0.4); c.quaternion.set(0, 0.0924, 0, 0.9957); });
  await agent.call('world_edit', { operations: [{ op: 'set', entity: '1:2', name: 'middle', color: 'blue' }] });
  await frames(page, 10);
  await page.evaluate(() => window.app.live.say('give this one a scarf', 'spoken'));
  const heard = await agent.call('wait_for_user');
  assert.equal(heard.data.how, 'spoken');
  assert.equal(heard.all[1].pointing.right_hand.name, 'middle');
  assert.equal(heard.all[1].pointing.mode, 'vr');
  await agent.call('world_edit', { operations: [{ op: 'set', entity: heard.all[1].pointing.best, color: 'green' }] });

  const built = await agent.call('source_write', { path: 'game.blood', edits: [{ find: '0.65, 0.03, 0.05', replace: '0.05, 0.1, 0.7' }], rebuild: true });
  assert.ok(!built.error, built.text);
  const shot = await agent.call('world_screenshot');
  keep('live-headset', shot.image);
  assert.equal(shot.data.mode, 'vr');
  const p = await pixels(page, shot.image.data);
  assert.ok(p.blue > 300 && p.green > 300 && p.red < 300, JSON.stringify(p));

  // The computer goes away in the middle of it all.
  await agent.stop();
  await page.waitForFunction(() => !window.app.live.state.connected);
  await frames(page, 30);
  await page.evaluate(() => window.app.live.say('are you there?'));
  const again = await startAgent(repo.dir, [], { port });
  t.after(() => again.stop());
  await connected(page);
  assert.equal((await again.call('wait_for_user', { timeout_seconds: 10 })).data.text, 'are you there?');
  assert.equal((await again.call('world_get', { entities: ['middle'] })).data.entities[0].name, 'middle');
  assert.equal(await page.evaluate(() => window.app.session === window.session && window.ended === 0), true);
  assert.deepEqual(errors, []);
});

test('over Wi-Fi: accept the warning, type the code, and stay paired', { timeout: patience(120_000) }, async (t) => {
  const port = 20_000 + Math.floor(Math.random() * 20_000);
  // No emulated headset here: `navigator.xr` has to be the browser's own.
  const { repo, agent, page, status } = await scene(t, { args: ['--wifi'], port });
  const address = status.to_connect.address[0];
  if (!/^https:\/\/\d/.test(address)) return t.skip('this computer is on no local network');
  await page.goto(address).catch((e) => assert.match(e.message, /ERR_CERT_AUTHORITY_INVALID/));
  await page.click('#details-button');
  await page.screenshot({ path: 'dist/shots/live-certificate.png' });
  await page.click('#proceed-link');
  await page.waitForSelector('.keys');
  const type = async (digits) => { for (const d of digits.replace(' ', '')) await page.click(`.keys button:text-is("${d}")`); };
  const { code } = status.to_connect;
  await type(String((Number(code.replace(' ', '')) + 1) % 1e6).padStart(6, '0'));
  await page.waitForFunction(() => document.querySelector('#problem').textContent.includes('wrong'));
  await page.screenshot({ path: 'dist/shots/live-pairing.png' });
  await type(code);
  await page.click('a[href="/demos/hello/"]');
  await connected(page);
  const facts = await page.evaluate(() => ({ secure: isSecureContext, xr: 'xr' in navigator && !!navigator.xr, origin: location.origin, cookie: document.cookie }));
  assert.deepEqual(facts, { secure: true, xr: true, origin: address, cookie: '' });

  // A second device, by the code of its own, and one rebuild for both.
  const other = await openBrowser({ userAgent: 'Mozilla/5.0 (X11; Linux x86_64; Quest 2) AppleWebKit/537.36 OculusBrowser/40.0 Chrome/140 VR Safari/537.36' });
  t.after(other.close);
  const second = await other.tab.newPage();
  await second.goto(address).catch(() => {});
  await second.click('#details-button');
  await second.click('#proceed-link');
  await second.waitForSelector('.keys');
  await second.keyboard.type((await agent.call('live_status')).data.to_connect.code.replace(' ', ''));
  await second.click('a[href="/demos/hello/"]');
  await connected(second);
  const names = (await agent.call('live_status')).data.connected.map((d) => d.device).sort();
  assert.equal(names.length, 2);
  assert.ok(names.includes('Quest 2'), names.join());
  await agent.call('world_edit', { device: 'Quest 2', operations: [{ op: 'spawn', shape: 'cone', position: [0, 2, -2], name: 'only here' }] });
  const both = await agent.call('world_edit', { device: 'all', operations: [{ op: 'env', exposure: 1.5 }] });
  assert.equal(both.data.devices.length, 2);
  assert.ok(both.data.devices.every((d) => d.ok));
  const counts = (await agent.call('world_describe', { device: 'all' })).data.devices.map((d) => d.entities).sort();
  assert.deepEqual(counts, [14, 15]);
  const built = await agent.call('source_write', { path: 'game.blood', edits: [{ find: '0.65, 0.03, 0.05', replace: '0.03, 0.5, 0.05' }], rebuild: true });
  assert.deepEqual(built.all[1].devices.map((d) => d.ok), [true, true]);

  // Restarted, the bridge knows both, with no code and no new warning.
  await agent.stop();
  const again = await startAgent(repo.dir, ['--wifi'], { port });
  await connected(page);
  await connected(second);
  assert.equal((await again.call('world_describe', { device: 'Quest 2' })).data.entities, 15);
  await page.reload();
  await connected(page);
  await again.stop();

  // Restarted with --forget, neither is let in, and the world on the page carries on.
  const strict = await startAgent(repo.dir, ['--wifi', '--forget'], { port });
  t.after(() => strict.stop());
  await second.waitForFunction(() => new Promise((done) => { fetch('/live/me').then((r) => done(r.status === 401), () => done(false)); }));
  await frames(second, 10);
  assert.deepEqual((await strict.call('live_status')).data.connected, []);
  await page.reload();
  await page.waitForSelector('.keys');
});
