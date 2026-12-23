// Long work beside a running world: the real server, compiler and page, and a fake agent app.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { visit } from './agents-kit.mjs';

const COLOR = 'long game.blood color: math.Vec3.new(0.65, 0.03, 0.05) => color: math.Vec3.new(0.03, 0.05, 0.65)';
const TURN = 'long game.blood g.turned \\* 0.7 => g.turned * 0.5'.replace('\\', '');

async function open(t) {
  const v = await visit(t, ['--agent', 'ask', '--allow-all']);
  await v.choose('claude');
  await v.page.evaluate(() => { window.jobs = []; app.live.addEventListener('message', (e) => { if (e.detail.type === 'agent_jobs') window.jobs = e.detail.jobs; }); });
  const file = join(v.dir, 'demos/hello/game.blood');
  return {
    ...v, file,
    async until(is) { for (let i = 0; i < 800; i++) { if (is()) return; await new Promise((done) => { setTimeout(done, 50); }); } throw new Error(`Never: ${is}`); },
    code: () => readFileSync(file, 'utf8'), go: () => writeFileSync(join(v.fakes.folder, 'go'), ''),
    speak: (words) => v.page.evaluate((w) => { app.live.say(w); }, words),
    job: (id, state) => v.page.waitForFunction(([i, s]) => window.jobs.find((j) => j.id === i)?.state === s, [id, state], { timeout: 40_000 }),
    heard: (words) => v.page.waitForFunction((w) => window.lines.some((l) => l.includes(w)), words, { timeout: 40_000 }),
    /** How fast the ring turns, which only its code knows, and how far it has: neither survives a new start of the world. */
    spin: () => v.page.evaluate(() => /\d+\.\d+/.exec(JSON.parse(app.x.command('{"op":"tool","name":"spin","args":{}}')).result.split('turns at')[1])[0]),
  };
}

test('someone who speaks during a long turn is answered, and its change arrives in the world as it is then', { timeout: 110_000 }, async (t) => {
  const v = await open(t);
  await v.page.evaluate(() => app.x.command('{"op":"tool","name":"spin","args":{"speed":0.25}}'));
  await v.speak(COLOR);
  await v.page.waitForFunction(() => app.live.log.lines.some((l) => l.title === 'Changed the code'));
  const asked = Date.now();
  assert.equal(await v.say('paint two of these blue'), 'It is blue now.');
  t.diagnostic(`answered after ${Date.now() - asked} ms, the first time, with a second session that had to start`);
  const painted = await v.page.evaluate(() => app.x.command('{"op":"get","entity":"1:2"}'));
  v.go();
  await v.job('job1', 'done');
  await v.heard('The long one is ready.');
  assert.match(v.code(), /0\.03, 0\.05, 0\.65/);
  assert.equal(await v.spin(), '0.25', 'the world went on');
  const spoken = await v.page.evaluate(() => app.live.log.lines.filter((l) => l.who === 'you').map((l) => l.text));
  assert.deepEqual(spoken, [COLOR, 'paint two of these blue'], 'the conversation is still there, and the job\'s own lines are not in it');
  const material = (text) => JSON.parse(text).material;
  assert.equal(material(await v.page.evaluate(() => app.x.command('{"op":"get","entity":"1:2"}'))), material(painted), 'and what was painted meanwhile is still so');
  assert.deepEqual(v.errors, []);
});

test('two jobs and a hand in the same file, and one that is stopped', { timeout: 110_000 }, async (t) => {
  const v = await open(t);
  assert.equal(await v.say(`hand Blue: ${COLOR}`), 'I am on it.');
  assert.equal(await v.say(`hand Turning: ${TURN}`), 'I am on it.');
  await v.job('job2', 'working');
  // Saved in an editor: this one is built and shown at once, as always.
  writeFileSync(v.file, v.code().replace('w.set_scale(hand, math.Vec3.splat(0.2))', 'w.set_scale(hand, math.Vec3.splat(0.3))'));
  await v.until(() => /hello rebuilt/.test(v.terminal.text));
  v.go();
  await v.job('job1', 'done');
  await v.job('job2', 'done');
  assert.match(v.code(), /0\.03, 0\.05, 0\.65/);
  assert.match(v.code(), /g\.turned \* 0\.5/);
  assert.match(v.code(), /splat\(0\.3\)\)\n +Game/);
  assert.deepEqual(v.errors, []);
});
