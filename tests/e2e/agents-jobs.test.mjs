// Long work beside a running world: the real server, compiler and page, and a fake agent app.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { wait } from './browser.mjs';
import { visit } from './agents-kit.mjs';

mkdirSync('dist/shots', { recursive: true });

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
    job: (id, state) => v.page.waitForFunction(([i, s]) => window.jobs.find((j) => j.id === i)?.state === s, [id, state], { timeout: wait(40_000) }),
    heard: (words) => v.page.waitForFunction((w) => window.lines.some((l) => l.includes(w)), words, { timeout: wait(40_000) }),
    /** How fast the ring turns, which only its code knows, and how far it has: neither survives a new start of the world. */
    spin: () => v.page.evaluate(() => /\d+\.\d+/.exec(JSON.parse(app.x.command('{"op":"tool","name":"spin","args":{}}')).result.split('turns at')[1])[0]),
  };
}

test('someone who speaks during a long turn is answered, and its change arrives in the world as it is then', { timeout: wait(110_000) }, async (t) => {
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
  const material = (text) => JSON.parse(text).entities[0].material;
  assert.equal(material(await v.page.evaluate(() => app.x.command('{"op":"get","entity":"1:2"}'))), material(painted), 'and what was painted meanwhile is still so');
  assert.deepEqual(v.errors, []);
});

test('what a job has so far is shown, and it goes on', { timeout: wait(110_000) }, async (t) => {
  const v = await open(t);
  await v.page.evaluate(() => app.x.command('{"op":"tool","name":"spin","args":{"speed":0.25}}'));
  const material = () => v.page.evaluate(() => JSON.parse(app.x.command('{"op":"get","entity":"1:2"}')).entities[0].material), was = await material();
  await v.page.evaluate(() => app.live.command({ op: 'set', entity: '1:2', color: '#2463eb' }));
  const blue = await material();
  assert.notEqual(blue, was);
  await v.say('hand A new colour: grow game.blood color: math.Vec3.new(0.65, 0.03, 0.05) => color: math.Vec3.new(0.03, 0.05, 0.65) => color: math.Vec3.new(0.02, 0.5, 0.06)');
  await v.heard('The first of it is there.');
  assert.match(v.code(), /0\.03, 0\.05, 0\.65/);
  assert.equal(await v.spin(), '0.25', 'the world went on');
  assert.equal(await v.page.evaluate(() => window.jobs[0].state), 'working');
  v.go();
  await v.job('job1', 'done');
  await v.heard('All of it is there.');
  assert.match(v.code(), /0\.02, 0\.5, 0\.06/);
  assert.equal(await v.spin(), '0.25');
  // Two builds came since they changed something themselves, and that can still be taken back and done again.
  assert.equal(await material(), blue);
  const undo = async (redo) => { await v.page.evaluate((redo) => app.live.undo(redo), redo); return v.page.evaluate(() => { const { change, canUndo, canRedo } = app.live.state; return { change, canUndo, canRedo }; }); };
  assert.deepEqual(await undo(), { change: 'Took back: the blue thing: colour', canUndo: false, canRedo: true });
  assert.equal(await material(), was);
  assert.deepEqual(await undo(true), { change: 'Put back: the blue thing: colour', canUndo: true, canRedo: false });
  assert.equal(await material(), blue);
  await v.page.evaluate(() => app.live.jobs.undo('job1'));
  await v.job('job1', 'undone');
  assert.match(v.code(), /0\.65, 0\.03, 0\.05/);
  assert.equal(await v.spin(), '0.25');
  assert.deepEqual(v.errors, []);
});

test('two jobs and a hand in the same file, and one that is stopped', { timeout: wait(110_000) }, async (t) => {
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

const ONCE = 'g.turned += f.dt * g.spin';

test('the page lists what goes on, shows its steps, and stops it', { timeout: wait(110_000) }, async (t) => {
  const v = await open(t), { page } = v;
  await v.say(`hand Blue: ${COLOR}`);
  await v.job('job1', 'working');
  const list = page.getByRole('list', { name: 'In the background' });
  await list.getByText('Blue').waitFor();
  await list.getByRole('button', { name: 'Steps' }).click();
  const steps = page.getByRole('list', { name: 'What it did' });
  await steps.getByText('Changed the code').click();
  await steps.getByText('0.03, 0.05, 0.65').first().waitFor();
  await page.screenshot({ path: 'dist/shots/jobs-page.png' });
  await page.getByRole('button', { name: 'Back to the conversation' }).click();
  await page.getByRole('list', { name: 'Conversation' }).getByText('I am on it.', { exact: true }).waitFor();
  await list.getByRole('button', { name: 'Stop' }).click();
  await v.job('job1', 'stopped');
  await list.getByText('Stopped').waitFor();
  assert.match(v.code(), /0\.65, 0\.03, 0\.05/);
  assert.deepEqual(v.errors, []);
});

test('a line that was changed by hand meanwhile is kept, and the job makes its own fit', { timeout: wait(110_000) }, async (t) => {
  const v = await open(t);
  await v.say(`hand Faster: long game.blood ${ONCE} => ${ONCE} * 2.0`);
  await v.page.waitForFunction(() => window.jobs[0]?.state === 'working');
  await v.until(() => v.fakes.log.some((l) => l.cwd?.includes('/jobs/')));
  await v.until(() => { try { return readFileSync(join(v.dir, `home/jobs/${readdirSync(join(v.dir, 'home/jobs'))[0]}/job1/work/demos/hello/game.blood`), 'utf8').includes('* 2.0'); } catch { return false; } });
  writeFileSync(v.file, v.code().replace(ONCE, `${ONCE} * 0.5`));
  v.go();
  await v.job('job1', 'done');
  assert.match(v.code(), /g\.spin \* 0\.5\n/, 'theirs');
  assert.match(v.code(), /g\.spin \* 2\.0\n/, 'its own');
  assert.doesNotMatch(v.code(), /<<<<|>>>>/);
  await v.heard('It fits now.');
  // And all of it is taken back again, but not what they did.
  await v.page.getByRole('button', { name: 'Take back' }).click();
  await v.job('job1', 'undone');
  assert.match(v.code(), /g\.spin \* 0\.5\n/);
  assert.doesNotMatch(v.code(), /g\.spin \* 2\.0/);
  assert.deepEqual(v.errors, []);
});

test('work goes on after the server was started again, and the page that stayed hears of its end', { timeout: wait(110_000) }, async (t) => {
  const v = await open(t);
  await v.page.evaluate(() => app.x.command('{"op":"tool","name":"spin","args":{"speed":0.25}}'));
  await v.say(`hand Blue: ${COLOR}`);
  await v.until(() => v.fakes.log.some((l) => l.cwd?.includes('/jobs/')));
  await v.job('job1', 'working');
  await v.restart();
  // This server asks which app to use each time it starts, and until then nothing of one runs.
  await v.page.getByText('It goes on when you choose Claude Code').waitFor();
  await v.choose('claude');
  await v.job('job1', 'working');
  v.go();
  await v.job('job1', 'done');
  await v.heard('The long one is ready.');
  assert.match(v.code(), /0\.03, 0\.05, 0\.65/);
  assert.equal(await v.spin(), '0.25', 'the world went on through all of it');
  assert.deepEqual(v.errors, []);
});
