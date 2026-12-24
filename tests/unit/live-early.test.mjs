// What the live server compiles before anybody asks, and how it sends it. The compiler here is a script
// that writes down what it was given.
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { after, before, test } from 'node:test';
import { brotliDecompressSync, gunzipSync } from 'node:zlib';
import { Builder } from '../../tools/live/builder.mjs';
import { Early } from '../../tools/live/early.mjs';
import { send } from '../../tools/live/pack.mjs';

const EMPTY = '\\0asm\\001\\0\\0\\0';
let root, path;

before(() => {
  root = mkdtempSync(join(tmpdir(), 'bxr-early-'));
  for (const folder of ['bin', 'engine/menu', 'demos/atrium', 'demos/one', 'demos/two']) mkdirSync(join(root, folder), { recursive: true });
  for (const file of ['workspace.blood', 'engine/menu/a.blood', 'demos/atrium/a.blood', 'demos/one/a.blood', 'demos/two/a.blood']) writeFileSync(join(root, file), '');
  // Its last argument is where the wasm goes. A folder with a `wrong` in it doesn't compile.
  writeFileSync(join(root, 'bin/blood'), `#!/bin/sh
echo "$2" >> built
[ -e "$2/slow" ] && sleep 0.4
[ -e "$2/wrong" ] && exit 1
for last; do :; done
printf '${EMPTY}' > "$last"
`);
  chmodSync(join(root, 'bin/blood'), 0o755);
  path = process.env.PATH;
});
after(() => { process.env.PATH = path; rmSync(root, { recursive: true, force: true }); });

const fresh = () => {
  process.env.PATH = `${join(root, 'bin')}${delimiter}${path}`;
  for (const what of ['built', 'dist', 'demos/one/slow', 'demos/one/wrong']) rmSync(join(root, what), { recursive: true, force: true });
  return new Builder(root);
};
const built = () => (existsSync(join(root, 'built')) ? readFileSync(join(root, 'built'), 'utf8').trim().split('\n').map((line) => line.replace(/^(demos|engine)\//, '')) : []);
const until = async (is) => { for (let i = 0; i < 400 && !is(); i++) await new Promise((done) => setTimeout(done, 10)); assert.ok(is()); };
const names = () => ['one', 'atrium', 'two'];

test('everything is compiled ahead, the hall first, and nothing twice', async () => {
  const builder = fresh();
  const early = new Early(builder, names);
  await until(() => builder.ready('two'));
  assert.deepEqual(built(), ['menu', 'atrium', 'one', 'two']);
  await builder.current('one');
  assert.equal(built().length, 4);
  // Whatever was compiled before is still right after the server starts again.
  const again = new Builder(root);
  for (const name of names()) await again.current(name);
  assert.equal(built().length, 4);
  early.stop();
});

test('what was saved since is compiled again, and the last good one stands in for what is wrong', async () => {
  const builder = fresh();
  for (const name of names()) await builder.current(name);
  builder.changed('one');
  assert.equal(builder.ready('one'), false);
  assert.equal(builder.ready('two'), true);
  await builder.current('one');
  assert.deepEqual(built().slice(3), ['one']);
  builder.changed();
  assert.ok(names().every((name) => !builder.ready(name)));
  writeFileSync(join(root, 'demos/one/wrong'), '');
  assert.ok(await builder.current('one'));
  // A save that this server hasn't seen shows in the time of the file.
  utimesSync(join(root, 'demos/two/a.blood'), new Date(), new Date(Date.now() + 5000));
  const again = new Builder(root);
  await again.current('two');
  assert.equal(built().at(-1), 'two');
  utimesSync(join(root, 'demos/two/a.blood'), new Date(0), new Date(0));
});

test('somebody who asks for what is being compiled ahead waits for that, unless it is out of date', async () => {
  const builder = fresh();
  writeFileSync(join(root, 'demos/one/slow'), '');
  let ahead = builder.early('one');
  await until(() => built().length === 1);
  assert.ok(await builder.current('one'));
  await ahead;
  assert.deepEqual(built(), ['one']);
  builder.changed('one');
  ahead = builder.early('one');
  await until(() => built().length === 2);
  // Another isn't kept waiting by it, and never runs beside it.
  await builder.current('two');
  assert.equal(await ahead, true, 'it gave way');
  assert.equal(builder.ready('one'), false);
  ahead = builder.early('one');
  await until(() => built().length === 4);
  const asked = builder.current('one');
  builder.changed('one');
  assert.ok(await asked);
  await ahead;
  assert.equal(builder.ready('one'), true);
  assert.deepEqual(built(), ['one', 'one', 'two', 'one', 'one']);
});

test('a compiler that somebody else took the source from is run again', async () => {
  const builder = fresh();
  const file = join(root, 'bin/blood'), was = readFileSync(file, 'utf8');
  writeFileSync(file, was.replace('for last', '[ "$(wc -l < built)" -lt 3 ] && echo "error: source was superseded by a newer owner (pid 1, build)" && exit 2\nfor last'));
  try { assert.ok(await builder.current('one')); } finally { writeFileSync(file, was); }
  assert.deepEqual(built(), ['one', 'one', 'one']);
});

/** What `send` answers to a request with those headers. */
async function answer(body, headers = {}, how = { path: 'a.wasm', type: 'application/wasm' }) {
  const got = {};
  const res = { writeHead(status, sent) { got.status = status; got.headers = sent; return res; }, end(bytes) { got.body = bytes; } };
  await send({ method: 'GET', headers }, res, body, how);
  return got;
}

test('files go out packed, with their real size, and not at all to whoever has them', async () => {
  const body = Buffer.alloc(9000, 'blood ');
  for (const [accept, way, unpack] of [['gzip, deflate, br, zstd', 'br', brotliDecompressSync], ['gzip', 'gzip', gunzipSync]]) {
    const got = await answer(body, { 'accept-encoding': accept });
    assert.equal(got.headers['content-encoding'], way);
    assert.equal(got.headers['x-bxr-bytes'], 9000);
    assert.equal(got.headers['content-length'], got.body.length);
    assert.ok(got.body.length < 200);
    assert.deepEqual(unpack(got.body), body);
    const again = await answer(body, { 'accept-encoding': accept, 'if-none-match': `W/${got.headers.etag}` });
    assert.equal(again.status, 304);
    assert.equal(again.body, undefined);
  }
  const plain = await answer(body);
  assert.equal(plain.headers['content-encoding'], undefined);
  assert.deepEqual(plain.body, body);
  assert.equal((await answer(body, { 'accept-encoding': 'br' }, { path: 'a.png', type: 'image/png' })).headers['content-encoding'], undefined);
  assert.equal((await answer(body, {}, { path: 'a.wasm', type: 'application/wasm', tag: 'abc' })).headers.etag, '"abc"');
});
