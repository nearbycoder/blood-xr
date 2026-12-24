// Worlds with code of their own: what their folders are called, what is kept of their code and what is thrown
// away, and how they are built apart. Nothing is compiled here; tests/e2e/own.test.mjs does that.
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { ABOUT, aboutOf, exportsFor, mirror, stage, standardOf } from '../../tools/apart.mjs';
import { folderOf, ownWorlds } from '../../tools/build.mjs';
import { Own, OwnFault, isOwn } from '../../tools/live/own.mjs';
import { refused } from '../../tools/new.mjs';

const repo = fileURLToPath(new URL('../..', import.meta.url));

function project(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'bxr-own-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const part of ['demos/hello', 'workspace.blood', 'package.lock']) cpSync(join(repo, part), join(root, part), { recursive: true });
  mkdirSync(join(root, 'engine/tiny'), { recursive: true });
  writeFileSync(join(root, 'engine/tiny/a.blood'), 'one\n');
  const own = new Own(root, join(root, 'kept'));
  const file = (name, path = 'game.blood') => join(root, 'worlds', name, path);
  let builds = 0;
  /** Writes something else into it, and has it kept as if it had been compiled and had run. */
  const ran = (name, text) => {
    if (text !== undefined) writeFileSync(file(name), text);
    const id = `build${++builds}`, wasm = join(root, 'a.wasm');
    writeFileSync(wasm, id);
    own.keep(name, join(root, 'worlds', name), id, wasm);
    return id;
  };
  return { root, own, file, ran, read: (...at) => readFileSync(file(...at), 'utf8') };
}

test('a world gets a folder that begins as what it started from, under its own name', (t) => {
  const { root, own, file, read } = project(t);
  mkdirSync(join(root, 'demos/hello/plans'));
  writeFileSync(join(root, 'demos/hello/plans/a.txt'), 'dist/hello.wasm');
  symlinkSync('/etc/passwd', join(root, 'demos/hello/link.txt'));
  assert.equal(own.of('w1'), null);
  const name = own.begin({ id: 'w1', name: 'Nébuleuse 2: the harbour!', start: 'hello' });
  assert.equal(name, 'nebuleuse-2-the-harbour');
  assert.equal(own.of('w1'), name);
  assert.ok(isOwn(root, name) && !isOwn(root, 'hello'));
  assert.match(read(name, 'package.blood'), /name: "nebuleuse_2_the_harbour"/);
  assert.match(read(name, 'game.blood'), /^namespace nebuleuse_2_the_harbour$/m);
  assert.match(read(name, 'index.html'), /dist\/nebuleuse-2-the-harbour\.wasm/);
  assert.equal(read(name, 'plans/a.txt'), 'dist/hello.wasm', 'only code and pages are changed');
  assert.deepEqual([own.from(name), own.whose(name), own.pristine(name)], ['hello', 'w1', true]);
  writeFileSync(file(name), 'other');
  assert.equal(own.pristine(name), false);
  // A copy of that begins from its code, and says what both began from.
  const copy = own.begin({ id: 'w2', name: 'Copy', start: name });
  assert.deepEqual([own.from(copy), read(copy)], ['hello', 'other']);
  assert.throws(() => own.begin({ id: 'w3', name: 'x', start: 'nowhere' }), OwnFault);
});

test('a name is never one that is taken', (t) => {
  const { root, own } = project(t);
  const begin = (id, name) => own.begin({ id, name, start: 'hello' });
  assert.equal(begin('w1', 'Hello'), 'hello-2');
  assert.equal(begin('w2', 'HELLO!'), 'hello-3');
  assert.equal(begin('w3', '灯台'), 'world');
  assert.equal(begin('w4', '../../etc'), 'etc');
  assert.equal(begin('w5', '2001'), 'world-2');
  assert.ok(refused('math'), 'the engine has that name');
  assert.equal(begin('w6', 'Math'), 'math-2');
  // Its folder has gone, but what was kept under that name is still somebody's.
  assert.equal(begin('w7', 'Harbour'), 'harbour');
  rmSync(join(root, 'worlds/harbour'), { recursive: true });
  assert.equal(begin('w8', 'Harbour'), 'harbour-2');
  assert.equal(begin('w7', 'Harbour'), 'harbour', 'it is that of w7');
  // Nor may a new demo take the name of a world.
  assert.deepEqual(ownWorlds(root).includes('harbour'), true);
  assert.equal(folderOf('harbour', root), 'worlds/harbour');
});

test('what is kept brings a world back whole, and going back loses nothing', (t) => {
  const { root, own, ran, read, file } = project(t);
  const name = own.begin({ id: 'w1', name: 'Harbour', start: 'hello' });
  const was = read(name);
  mkdirSync(file(name, 'deep/er'), { recursive: true });
  writeFileSync(file(name, 'deep/er/more.blood'), 'more');
  const first = ran(name, 'first'), second = ran(name, 'second');
  rmSync(file(name, 'deep'), { recursive: true });
  writeFileSync(file(name), 'never compiled');
  const wrote = [];
  own.restore(name, own.find(name, first), (path) => wrote.push(path));
  assert.deepEqual([read(name), read(name, 'deep/er/more.blood')], ['first', 'more']);
  assert.ok(wrote.includes('deep/er/more.blood'));
  assert.ok(own.kept(name).some((k) => !k.good && readFileSync(join(own.source(name, k), 'game.blood'), 'utf8') === 'never compiled'));
  own.restore(name, own.find(name, ''));
  assert.equal(read(name), was, 'as it was before it had any of its own');
  assert.equal(own.find(name, second).good, true);
  assert.equal(own.find(name, 'nothing'), null);
  // The folder has gone. The last that ran comes back, not the last that was written.
  ran(name, 'third');
  writeFileSync(file(name), 'broken');
  own.restore(name, own.find(name, first));
  rmSync(join(root, 'worlds'), { recursive: true });
  assert.equal(own.of('w1'), null);
  assert.equal(own.revive(name), true);
  assert.deepEqual([own.of('w1'), read(name)], [name, 'third']);
  assert.equal(own.revive(name), false, 'it is there');
  assert.equal(own.revive('hello'), false);
  for (const bad of ['../kept', '', 'nobody', 'Harbour']) assert.equal(own.revive(bad), false);
});

test('one that stopped later isn\'t good any more', (t) => {
  const { own, ran } = project(t);
  const name = own.begin({ id: 'w1', name: 'Harbour', start: 'hello' });
  const good = ran(name, 'good'), bad = ran(name, 'bad');
  own.bad(name, bad);
  assert.deepEqual(own.good(name).flatMap((k) => k.builds), [good]);
});

test('old code makes room, but never what is needed', (t) => {
  const { own, ran } = project(t);
  const name = own.begin({ id: 'w1', name: 'Harbour', start: 'hello' });
  const good = ran(name, 'the last good one'), named = ran(name, 'with a version'), plain = ran(name, 'without');
  own.bad(name, named);
  own.bad(name, plain);
  own.needed = () => [named];
  for (let i = 0; i < 45; i++) own.bad(name, ran(name, `bad ${i}`));
  ran(name, 'bad 44');
  own.bad(name, own.kept(name)[0].builds.at(-1));
  own.keep(name, join(own.source(name, own.find(name, named))), 'again', own.compiled(name, own.find(name, named)) ?? import.meta.filename);
  const all = own.kept(name);
  assert.ok(all.length <= 34, `${all.length} are kept`);
  assert.ok(own.find(name, named), 'a version of the world goes back to it');
  assert.ok(own.find(name, ''), 'as it began');
  assert.equal(own.find(name, plain), null);
  assert.ok(own.find(name, good) || own.good(name).length, 'there is always one that ran');
});

test('the last that ran stays, however many came after it that didn\'t', (t) => {
  const { own, ran, root } = project(t);
  const name = own.begin({ id: 'w1', name: 'Harbour', start: 'hello' });
  const good = ran(name, 'good');
  for (let i = 0; i < 40; i++) own.bad(name, ran(name, `bad ${i}`));
  assert.ok(own.find(name, good));
  assert.ok(own.compiled(name, own.find(name, good)), 'compiled too');
  assert.ok(readdirSync(join(root, 'kept', name)).filter((k) => existsSync(join(root, 'kept', name, k, 'build.wasm'))).length <= 3);
});

test('the boundary follows the engine\'s, unless somebody has changed it', (t) => {
  const { root, own, file, read } = project(t);
  const name = own.begin({ id: 'w1', name: 'Harbour', start: 'hello' }), folder = join(root, 'worlds', name);
  const plain = join(root, 'demos/hello/exports.blood');
  assert.equal(exportsFor(root, folder), read(name, 'exports.blood'));
  writeFileSync(plain, `${readFileSync(plain, 'utf8')}\n/// New in the contract.\npub fn more() {}\n`);
  assert.match(exportsFor(root, folder), /^namespace harbour$/m);
  assert.match(exportsFor(root, folder), /New in the contract/);
  // Models kept from the running world are made by a line of their own, which stays.
  const kept = read(name, 'exports.blood').replace(/^( *)let game = setup\(mut world\)\n/m, (line, space) => `${line}${space}kept_models(mut world)\n`);
  assert.match(kept, /kept_models/);
  writeFileSync(file(name, 'exports.blood'), kept);
  assert.match(exportsFor(root, folder), /kept_models\(mut world\)\n[^]*New in the contract/);
  const mine = `${kept}\n/// Mine.\npub fn mine() {}\n`;
  writeFileSync(file(name, 'exports.blood'), mine);
  assert.equal(exportsFor(root, folder), mine);
});

test('each is built in a workspace of its own, beside a copy of the engine that follows it', async (t) => {
  const { root, own, file } = project(t);
  const [a, b] = ['A', 'B'].map((n) => own.begin({ id: n, name: `World ${n}`, start: 'hello' }));
  writeFileSync(file(b), 'this is no code at all');
  let on = await stage(root, a);
  assert.deepEqual(/members: \[(.*)\]/.exec(readFileSync(join(on.cwd, 'workspace.blood'), 'utf8'))[1], '"engine/*", "worlds/world-a"');
  assert.equal(readFileSync(join(on.cwd, 'engine/tiny/a.blood'), 'utf8'), 'one\n');
  // The next one waits for its turn.
  let came = false;
  const next = stage(root, b).then((n) => { came = true; return n; });
  await new Promise((done) => { setTimeout(done, 150); });
  assert.equal(came, false);
  on.done();
  (await next).done();
  writeFileSync(join(root, 'engine/tiny/a.blood'), 'two!\n');
  writeFileSync(join(root, 'engine/tiny/b.blood'), 'new\n');
  rmSync(join(root, 'worlds', b), { recursive: true });
  on = await stage(root, a);
  assert.deepEqual(readdirSync(join(on.cwd, 'engine/tiny')), ['a.blood', 'b.blood']);
  assert.equal(readFileSync(join(on.cwd, 'engine/tiny/a.blood'), 'utf8'), 'two!\n');
  assert.deepEqual(readdirSync(join(on.cwd, 'worlds')), ['world-a']);
  on.done();
  // Whoever held it has ended without letting go.
  writeFileSync(join(on.cwd, 'lock'), '99999999');
  (await stage(root, a)).done();
  // A newer contract reaches the world's folder too, and that isn't a change of somebody's.
  const plain = join(root, 'demos/hello/exports.blood');
  writeFileSync(plain, `${readFileSync(plain, 'utf8')}\n/// Newer.\npub fn newer() {}\n`);
  (await stage(root, a)).done();
  assert.match(readFileSync(file(a, 'exports.blood'), 'utf8'), /Newer/);
  assert.equal(aboutOf(join(root, 'worlds', a)).exports, standardOf(file(a, 'exports.blood')));
  assert.equal(own.pristine(a), true);
});

test('a copy of a folder leaves alone what is the same, and links out', (t) => {
  const { root } = project(t);
  const [from, to] = [join(root, 'from'), join(root, 'to')];
  mkdirSync(join(from, 'a'), { recursive: true });
  writeFileSync(join(from, 'a/one'), '1');
  writeFileSync(join(from, 'two'), '2');
  symlinkSync('/etc/passwd', join(from, 'link'));
  mkdirSync(join(to, 'two'), { recursive: true });
  writeFileSync(join(to, 'gone'), '');
  writeFileSync(join(to, ABOUT), 'stays');
  mirror(from, to, { but: [ABOUT] });
  assert.deepEqual(readdirSync(to, { recursive: true }).sort(), ['a', 'a/one', ABOUT, 'two'].sort());
  assert.equal(readFileSync(join(to, 'two'), 'utf8'), '2');
});
