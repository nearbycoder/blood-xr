// The copy that long work is done in, and what happens to everybody's files on the way back.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { Copy, CopyFault } from '../../tools/live/copy.mjs';

const LINES = Array.from({ length: 20 }, (_, i) => `line ${i}`);
const text = (change = {}) => `${LINES.map((l, i) => change[i] ?? l).join('\n')}\n`;

async function project(t) {
  const at = mkdtempSync(join(tmpdir(), 'bxr-copy-')), root = join(at, 'project');
  t.after(() => rmSync(at, { recursive: true, force: true }));
  const files = (r) => ({
    write(path, what) { mkdirSync(dirname(join(r, path)), { recursive: true }); writeFileSync(join(r, path), what); },
    read: (path) => (existsSync(join(r, path)) ? readFileSync(join(r, path), 'utf8') : null),
    remove: (path) => rmSync(join(r, path)),
  });
  const live = files(root);
  live.write('demos/car/game.blood', text());
  live.write('demos/car/wheel.blood', 'round\n');
  live.write('demos/car/paint.png', Buffer.from([0, 1, 2]));
  live.write('dist/car.wasm', 'built');
  live.write('.git/HEAD', 'ref');
  const copy = await new Copy(root, join(at, 'job')).make();
  return { at, root, live, copy, work: files(copy.root) };
}

test('the copy has what is on disk, without what tools made', async (t) => {
  const { work, copy } = await project(t);
  assert.equal(work.read('demos/car/game.blood'), text());
  assert.equal(work.read('dist/car.wasm'), null);
  assert.equal(work.read('.git/HEAD'), null);
  assert.deepEqual(copy.changes(), []);
});

test('work comes back without what others did meanwhile being lost', async (t) => {
  const { live, work, copy } = await project(t);
  work.write('demos/car/game.blood', text({ 2: 'better 2' }));
  work.write('demos/car/doors.blood', 'open\n');
  work.remove('demos/car/wheel.blood');
  live.write('demos/car/game.blood', text({ 15: 'by hand' }));
  live.write('demos/other/game.blood', 'new\n');
  assert.equal(copy.put(), null, 'a file that changed stops it');
  assert.equal(live.read('demos/car/doors.blood'), null, 'and then nothing is touched');
  assert.deepEqual(await copy.catchUp(), []);
  assert.equal(work.read('demos/other/game.blood'), 'new\n');
  const heard = [];
  assert.deepEqual(copy.put((path) => heard.push(path)), ['demos/car/doors.blood', 'demos/car/game.blood', 'demos/car/wheel.blood']);
  assert.equal(heard.length, 3);
  assert.equal(live.read('demos/car/game.blood'), text({ 2: 'better 2', 15: 'by hand' }));
  assert.equal(live.read('demos/car/wheel.blood'), null);
  assert.equal(live.read('demos/other/game.blood'), 'new\n');
});

test('two changes to the same line are left to somebody who can choose', async (t) => {
  const { live, work, copy } = await project(t);
  work.write('demos/car/game.blood', text({ 5: 'mine' }));
  work.write('demos/car/paint.png', Buffer.from([0, 9]));
  live.write('demos/car/game.blood', text({ 5: 'theirs' }));
  live.write('demos/car/paint.png', Buffer.from([0, 7]));
  const torn = await copy.catchUp();
  assert.deepEqual(torn.map((c) => c.path), ['demos/car/game.blood', 'demos/car/paint.png']);
  assert.match(work.read('demos/car/game.blood'), /<<<<<<< your change\nmine\n[^]*theirs\n>>>>>>> as it is in the project now/);
  assert.deepEqual(copy.marked(copy.changes()), ['demos/car/game.blood']);
  assert.equal(live.read('demos/car/game.blood'), text({ 5: 'theirs' }), 'theirs stays as it is');
  work.write('demos/car/game.blood', text({ 5: 'both' }));
  assert.deepEqual(await copy.catchUp(), []);
  assert.ok(copy.put());
  assert.equal(live.read('demos/car/game.blood'), text({ 5: 'both' }));
});

test('it can be taken back, and later changes stay', async (t) => {
  const { live, work, copy } = await project(t);
  work.write('demos/car/game.blood', text({ 2: 'better 2' }));
  work.write('demos/car/doors.blood', 'open\n');
  copy.put();
  copy.tidy();
  live.write('demos/car/game.blood', text({ 2: 'better 2', 15: 'later' }));
  assert.deepEqual(await copy.takeBack(), ['demos/car/doors.blood', 'demos/car/game.blood']);
  assert.equal(live.read('demos/car/game.blood'), text({ 15: 'later' }));
  assert.equal(live.read('demos/car/doors.blood'), null);
  await assert.rejects(copy.takeBack(), CopyFault, 'once');
});

test('a new folder goes again when it is taken back, and one with more in it stays', async (t) => {
  const { root, live, work, copy } = await project(t);
  work.write('worlds/mine/src/game.blood', 'x\n');
  work.write('demos/car/doors.blood', 'open\n');
  assert.deepEqual(copy.put(), ['demos/car/doors.blood', 'worlds/mine/src/game.blood'], 'whatever git thinks of it');
  await copy.takeBack();
  assert.equal(existsSync(join(root, 'worlds')), false);
  assert.equal(live.read('demos/car/wheel.blood'), 'round\n');
});

test('it is not taken back from under a later change to the same line', async (t) => {
  const { live, work, copy } = await project(t);
  work.write('demos/car/game.blood', text({ 2: 'better 2' }));
  work.write('demos/car/doors.blood', 'open\n');
  copy.put();
  live.write('demos/car/game.blood', text({ 2: 'better still' }));
  await assert.rejects(copy.takeBack(), /Later changes.*game\.blood/);
  assert.equal(live.read('demos/car/doors.blood'), 'open\n', 'nothing was touched');
});

test('a link is no way out of the project', async (t) => {
  const { at, root, live, work, copy } = await project(t);
  mkdirSync(join(at, 'outside'));
  work.write('demos/away/x.blood', 'x\n');
  work.write('demos/a/first.blood', 'x\n');
  symlinkSync(join(at, 'outside'), join(root, 'demos/away'));
  assert.throws(() => copy.put(), CopyFault);
  assert.equal(existsSync(join(at, 'outside/x.blood')), false);
  assert.equal(live.read('demos/a/first.blood'), null, 'what was written before it is put back');
});

test('copies that are kept inside the project are no part of it', async (t) => {
  const { root, live } = await project(t);
  const copy = await new Copy(root, join(root, 'home/jobs/job1')).make();
  live.write('home/jobs/other.json', '{}');
  assert.deepEqual(copy.changes(), []);
  assert.deepEqual(await copy.catchUp(), []);
  assert.equal(existsSync(join(copy.root, 'home')), false);
});

test('work that is put in step by step is taken back whole, or only its last step', async (t) => {
  const { live, work, copy } = await project(t);
  work.write('demos/car/game.blood', text({ 2: 'better 2' }));
  assert.deepEqual(copy.put(), ['demos/car/game.blood']);
  assert.deepEqual(copy.changes(), [], 'what is in is no longer a change');
  live.write('demos/car/game.blood', text({ 2: 'better 2', 15: 'by hand' }));
  work.write('demos/car/game.blood', text({ 2: 'best 2' }));
  work.write('demos/car/doors.blood', 'open\n');
  assert.deepEqual(await copy.catchUp(), []);
  assert.deepEqual(copy.put(), ['demos/car/doors.blood', 'demos/car/game.blood']);
  assert.equal(live.read('demos/car/game.blood'), text({ 2: 'best 2', 15: 'by hand' }));
  assert.deepEqual(copy.files, ['demos/car/doors.blood', 'demos/car/game.blood']);

  await copy.takeBack(undefined, { last: true });
  assert.equal(live.read('demos/car/game.blood'), text({ 2: 'better 2', 15: 'by hand' }));
  assert.equal(live.read('demos/car/doors.blood'), null);
  assert.deepEqual(copy.changes(), ['demos/car/doors.blood', 'demos/car/game.blood'], 'the work is still in the copy');
  assert.ok(copy.put());
  // A new copy, to go on with, keeps the way back.
  await copy.make();
  assert.deepEqual(copy.changes(), []);
  assert.equal(copy.files.length, 2);
  assert.deepEqual(await copy.takeBack(), ['demos/car/doors.blood', 'demos/car/game.blood']);
  assert.equal(live.read('demos/car/game.blood'), text({ 15: 'by hand' }));
  assert.equal(live.read('demos/car/doors.blood'), null);
  assert.deepEqual(copy.files, []);
});

test('all of the steps stay when one of them can\'t be taken back', async (t) => {
  const { live, work, copy } = await project(t);
  work.write('demos/car/doors.blood', 'open\n');
  copy.put();
  work.write('demos/car/game.blood', text({ 2: 'better 2' }));
  copy.put();
  live.write('demos/car/doors.blood', 'shut\n');
  await assert.rejects(copy.takeBack(), /Later changes.*doors\.blood/);
  assert.equal(live.read('demos/car/game.blood'), text({ 2: 'better 2' }), 'nothing was touched');
});

test('what was put in before there were steps can still be taken back', async (t) => {
  const { at, root, live } = await project(t), old = join(at, 'old');
  for (const [path, what] of [['put.json', '["demos/car/wheel.blood"]'], ['before/demos/car/wheel.blood', 'round\n'], ['after/demos/car/wheel.blood', 'square\n']]) { mkdirSync(dirname(join(old, path)), { recursive: true }); writeFileSync(join(old, path), what); }
  live.write('demos/car/wheel.blood', 'square\n');
  assert.deepEqual(await new Copy(root, old).takeBack(), ['demos/car/wheel.blood']);
  assert.equal(live.read('demos/car/wheel.blood'), 'round\n');
});
