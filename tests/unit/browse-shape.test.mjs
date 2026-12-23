// Whole things from pictures: when it may be fetched, what is made of a picture, and what is left of it if that fails.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { build } from '../../tools/build.mjs';
import { BrowseService } from '../../tools/live/browse/service.mjs';
import { MOST, OFFER, Shaper, profile } from '../../tools/live/browse/shaper.mjs';

const FAKE = fileURLToPath(new URL('../fakes/shape.mjs', import.meta.url));
let code;
const compiled = () => (code ??= (async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bxr-sculpt-'));
  const r = await build('sculpt', { out: join(dir, 'sculpt.wasm') });
  assert.ok(r.ok, r.diagnostics);
  const bytes = readFileSync(r.out);
  rmSync(dir, { recursive: true });
  return bytes;
})());

function setUp(t, { allowed = true } = {}) {
  const home = mkdtempSync(join(tmpdir(), 'bxr-shape-')), folder = join(home, 'plucked'), states = [], trouble = [];
  const s = new Shaper(home, folder, { allowed, possible: true, run: { exe: [process.execPath, FAKE, home] }, code: compiled });
  t.after(() => { s.close(); rmSync(home, { recursive: true, force: true, maxRetries: 5 }); });
  s.on('state', (state) => states.push(state));
  s.on('trouble', (text) => trouble.push(text));
  const job = (id) => {
    const at = join(folder, id);
    mkdirSync(at, { recursive: true });
    writeFileSync(join(at, 'cut.png'), 'a picture');
    writeFileSync(join(at, 'now.figure'), 'the first shape');
    return { id, folder: at, name: `the ${id}` };
  };
  const make = (id) => new Promise((done) => { const j = job(id); s.make(j, (m) => done({ ...m, folder: j.folder })); });
  return { s, home, states, trouble, job, make };
}
const until = async (what) => { for (let i = 0; i < 500; i++) { if (await what()) return; await new Promise((r) => setTimeout(r, 20)); } assert.fail(`Never: ${what}`); };

test('a picture becomes a closed thing of few triangles with one picture round it, and nothing else is left', async (t) => {
  const { make } = setUp(t), m = await make('egg');
  assert.equal(m.stage, 'whole');
  assert.ok(m.triangles > 5000 && m.triangles <= MOST, `${m.triangles}`);
  assert.deepEqual(readdirSync(m.folder).sort(), ['2.figure', '2.jpg', 'cut.png', 'now.figure']);
  const f = readFileSync(join(m.folder, 'now.figure')), verts = f.readUInt32LE(20), indices = f.readUInt32LE(24);
  assert.deepEqual([f.readUInt32LE(0), f.readUInt32LE(4), f.toString('utf8', 12, 17), indices / 3], [0x46525842, 2, '2.jpg', m.triangles]);
  assert.equal(f.length, 28 + verts * 32 + indices * 4);
  // A metre high, and as wide as it should be for that.
  const lo = [9, 9, 9], hi = [-9, -9, -9];
  for (let i = 0; i < verts; i++) for (let k = 0; k < 3; k++) { const v = f.readFloatLE(28 + i * 32 + k * 4); lo[k] = Math.min(lo[k], v); hi[k] = Math.max(hi[k], v); }
  [2 / 3, 1, 2 / 3].forEach((size, k) => assert.ok(Math.abs(hi[k] - lo[k] - size) < 0.02 && Math.abs(hi[k] + lo[k]) < 0.01, `${lo} ${hi}`));
});

test('nothing is fetched before the person agrees, and what waits for that is made then', async (t) => {
  const { s, states, make, home } = setUp(t, { allowed: false });
  assert.equal(s.state, 'ask');
  const waits = make('chair');
  s.prepare();
  await new Promise((r) => setTimeout(r, 100));
  assert.deepEqual([states, readdirSync(home)], [[], ['plucked']]);
  await s.allow();
  assert.equal((await waits).stage, 'whole');
  assert.deepEqual(states, ['getting', 'ready']);
  assert.match(OFFER, /1\.7 GB/);
});

test('a no is a no for what was waiting, and it can still be asked for', async (t) => {
  const { s, make, trouble } = setUp(t, { allowed: false });
  let made = false;
  make('chair').then(() => { made = true; });
  s.refuse();
  await s.allow();
  assert.equal((await make('table')).stage, 'whole');
  assert.deepEqual([made, trouble], [false, []]);
});

test('if it falls over, or sees something else, the first shape stays', async (t) => {
  const { home, s, job, make, trouble } = setUp(t);
  for (const [mood, why] of [['dies', /the vase keeps its first shape: out of memory/], ['odd', /something else/]]) {
    writeFileSync(join(home, 'mood'), mood);
    const j = job('vase');
    s.make(j, () => assert.fail('it was not made'));
    await until(() => trouble.length);
    assert.match(trouble.pop(), why);
    assert.equal(readFileSync(join(j.folder, 'now.figure'), 'utf8'), 'the first shape');
    assert.ok(!existsSync(join(j.folder, 'block')) && !existsSync(join(j.folder, 'places')));
  }
  rmSync(join(home, 'mood'));
  assert.equal((await make('vase')).stage, 'whole', 'and it starts again by itself');
});

test('one that nobody wants any more is left out', async (t) => {
  const { s, job, make, trouble } = setUp(t);
  const j = job('gone');
  rmSync(j.folder, { recursive: true });
  s.make(j, () => assert.fail('it was made'));
  await make('kept');
  assert.deepEqual([trouble, existsSync(j.folder)], [[], false]);
});

test('the question comes once, with the first thing, and the answer is kept with what else they chose', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'bxr-shape-')), told = [], events = [];
  const s = new Shaper(home, join(home, 'plucked'), { possible: true, run: { exe: [process.execPath, FAKE, home] }, code: compiled });
  const plucker = { folder: home, async make(id, got, say) { say({ stage: 'solid', name: 'pear' }); }, close() { s.close(); } };
  const bridge = { on() {}, once() {}, tell: (m) => told.push(m), emit: (...e) => events.push(e), builder: {} };
  const service = new BrowseService(bridge, home, { exe: 'chrome', plucker, shaper: s, window: true });
  t.after(async () => { await service.close(); rmSync(home, { recursive: true, force: true, maxRetries: 5 }); });
  assert.deepEqual(service.shapes, { state: 'ask', part: 0, why: '', offer: OFFER });
  const sent = [], peer = { ws: { send: (m) => sent.push(JSON.parse(m)) } };
  service.heard({ do: 'offer' }, peer);
  assert.deepEqual(sent, [{ type: 'browse', offer: true }]);
  // Only a plain yes is one.
  for (const yes of [undefined, 1, 'yes', false]) service.heard({ do: 'shapes', yes }, peer);
  assert.equal(service.shapes.state, 'ask');
  service.heard({ do: 'shapes', yes: true }, peer);
  await until(() => service.shapes.state === 'ready');
  assert.deepEqual(told.map((m) => m.shapes.state), ['getting', 'ready']);
  assert.deepEqual(events.map(([name]) => name), ['shapes', 'shapes']);
  assert.equal(JSON.parse(readFileSync(join(home, 'browse.json'), 'utf8')).shapes, true);
});

test('what reads the pictures has no network and can not read what the person keeps', { skip: process.platform !== 'darwin' && 'macOS has the sandbox' }, async () => {
  const home = mkdtempSync(join(tmpdir(), 'bxr-shape-'));
  const rules = profile({ env: '/usr', python: '/bin', model: '/dev/null', folder: home }), run = (...cmd) => promisify(execFile)('/usr/bin/sandbox-exec', ['-p', rules, ...cmd]);
  try {
    assert.match((await run('/bin/echo', 'here')).stdout, /here/);
    await assert.rejects(run('/bin/cat', fileURLToPath(new URL('../../package.json', import.meta.url))), /not permitted/);
    await assert.rejects(run('/usr/bin/curl', '-s', '-m', '3', 'http://127.0.0.1:9'), (e) => e.code !== 28);
    await assert.rejects(run('/usr/bin/touch', join(fileURLToPath(new URL('.', import.meta.url)), 'owned')), /not permitted/);
    await run('/usr/bin/touch', join(home, 'mine'));
  } finally { rmSync(home, { recursive: true, force: true }); }
});
