// An experience that was set up in a worker is the same, to the last byte, as one set up on the page.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import * as abi from '../../host/abi.js';
import { Experience } from '../../host/core.js';
import { moduleAt } from '../../host/modules.js';
import { firstSnapshot, startLater, startModule } from '../../host/start.js';
import { FakeWorker, openUp } from './start-kit.mjs';

globalThis.Worker = FakeWorker;

const root = fileURLToPath(new URL('../..', import.meta.url));
const built = (name) => `${root}dist/${name}.wasm`;
const worlds = readdirSync(`${root}demos`).filter((name) => existsSync(`${root}demos/${name}/package.blood`));

/** Fills in what a headset would report at frame `n`. */
function look(x, n) {
  const { input } = x;
  input[abi.IN_TIME] = n / 72;
  input[abi.IN_DT] = n ? 1 / 72 : 0;
  input[abi.IN_VIEW_COUNT] = 2;
  input[abi.IN_MODE] = abi.MODE_VR;
  input[abi.IN_BEAT] = abi.NO_BEAT;
  input.set([0.1 * Math.sin(n / 9), 1.6, 0, 0, 0, 0, 1], abi.IN_HEAD);
  for (let i = 0; i < 2; i++) {
    const v = abi.IN_VIEWS + i * abi.VIEW_STRIDE;
    input.set([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, i ? -0.03 : 0.03, -1.6, 0, 1, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, -1, -1, 0, 0, -0.2, 0], v);
    const hand = abi.IN_HANDS + i * abi.HAND_STRIDE;
    input[hand + abi.HAND_KIND] = abi.HAND_CONTROLLER;
    input[hand + abi.HAND_TRACKED] = abi.TRACKED_GRIP | abi.TRACKED_AIM;
    input.set([i ? 0.3 : -0.3, 1.2, -0.3, 0, 0, 0, 1], hand + abi.HAND_GRIP);
    input.set([i ? 0.3 : -0.3, 1.2, -0.3, 0, 0, 0, 1], hand + abi.HAND_AIM);
  }
}

const same = (a, b) => Buffer.compare(Buffer.from(a.e.memory.buffer), Buffer.from(b.e.memory.buffer)) === 0;
const kept = (x) => Object.keys(x.e).filter((name) => /^mut\d+$/.test(name)).map((name) => String(x.e[name].value));

for (const name of worlds) {
  test(`${name} starts in a worker as it does on the page`, { skip: !existsSync(built(name)) && 'it has not been built' }, async () => {
    const { wasm, globals, start: starts } = openUp(readFileSync(built(name)));
    assert.equal(starts, false, 'code that runs by itself would run twice');
    const module = await WebAssembly.compile(wasm);
    assert.deepEqual(WebAssembly.Module.imports(module), []);
    const fresh = Object.values(new WebAssembly.Instance(module, {}).exports).filter((v) => v instanceof WebAssembly.Global).map((v) => String(v.value));
    const saved = [['bxr.test', 'yes'], ['best', '12']];
    const plain = Experience.of(module);
    assert.equal(fresh.length, globals);
    assert.deepEqual(kept(plain), fresh, 'what it keeps outside its memory is as it was before');
    for (const [key, value] of saved) plain.restore(key, value);
    const first = plain.snapshot();
    const made = FakeWorker.made;
    const away = await startModule(module, { saved, snapshot: true });
    assert.equal(FakeWorker.made, made + 1);
    assert.equal(away.h, plain.h);
    assert.deepEqual(away.at, plain.at);
    assert.ok(same(away, plain), 'the same memory');
    assert.deepEqual(kept(away), kept(plain));
    assert.deepEqual(away.first, first);
    for (let n = 0; n < 12; n++) {
      for (const x of [plain, away]) { look(x, n); x.frame(); }
      assert.ok(same(away, plain), `the same after frame ${n}`);
    }
    assert.ok(away.out[abi.OUT_DRAWS] > 0);
    // The handle is as good for being let go of.
    away.free();
    plain.free();
    assert.ok(same(away, plain));
  });
}

test('the bytes that arrive are counted, and so is what they are for', async () => {
  const wasm = readFileSync(built('hello'));
  const heard = [];
  const on = { arrived: (have, of) => heard.push([have, of]), compiled: () => heard.push('compiled') };
  const url = 'https://here/hello.wasm';
  const { module, build } = await moduleAt(url, { asked: Promise.resolve(new Response(wasm, { headers: { 'content-type': 'application/wasm', 'content-length': wasm.length } })), on });
  assert.ok((await startModule(module)).supports('immersive-vr'));
  assert.equal(build, null);
  assert.deepEqual(heard[0], [0, wasm.length]);
  assert.deepEqual(heard.slice(-2), [[wasm.length, wasm.length], 'compiled']);
  heard.length = 0;
  await moduleAt(url, { asked: new Response(wasm, { headers: { 'content-encoding': 'gzip', 'content-length': 99 } }), on });
  assert.deepEqual(heard[0], [0, 0], 'the packed length is no measure');
});

test('code that is still the same is not compiled again', async () => {
  const wasm = readFileSync(built('hello'));
  const answer = (headers) => new Response(wasm, { headers });
  const get = async (url, headers) => (await moduleAt(url, { asked: answer(headers) })).module;
  const first = await get('https://here/a.wasm', { etag: '"1"' });
  assert.equal(await get('https://here/a.wasm', { etag: '"1"' }), first);
  assert.notEqual(await get('https://here/a.wasm', { etag: '"2"' }), first);
  assert.notEqual(await get('https://here/b.wasm', { etag: '"1"' }), first, 'each address has its own');
  assert.notEqual(await get('https://here/a.wasm', {}), await get('https://here/a.wasm', {}), 'nothing says that it is the same');
  // A developer's server names the code, whatever else is in the file.
  const live = await get('https://here/c.wasm', { etag: '"1"', 'x-bxr-build': 'abc' });
  assert.equal(await get('https://here/c.wasm', { etag: '"2"', 'x-bxr-build': 'abc' }), live);
  await assert.rejects(moduleAt('https://here/c.wasm', { asked: Promise.reject(new TypeError('no')) }), { code: 'network' });
  await assert.rejects(moduleAt('https://here/c.wasm', { asked: new Response('', { status: 404 }) }), { code: 'missing' });
});

test('one that is set up ahead waits in its worker, and is the same once it is wanted', async () => {
  const module = await WebAssembly.compile(readFileSync(built('hello')));
  const plain = Experience.of(module);
  for (const early of [true, false]) {
    const later = startLater(module);
    if (!early) await new Promise((done) => setTimeout(done, 300));
    const x = await later.start();
    assert.ok(same(x, plain));
    for (let n = 0; n < 3; n++) { look(x, n); x.frame(); }
    x.free();
  }
  const unwanted = startLater(module);
  const { running } = FakeWorker;
  unwanted.drop();
  for (let i = 0; i < 100 && FakeWorker.running >= running; i++) await new Promise((done) => setTimeout(done, 20));
  assert.ok(FakeWorker.running < running, 'its memory is given back');
});

test('one that cannot start says so, and is not tried twice', async () => {
  // Magic, version, and a memory and a boot that stops at once: (func (export "bxr_boot") unreachable).
  const bad = new WebAssembly.Module(new Uint8Array([
    0, 97, 115, 109, 1, 0, 0, 0, 1, 13, 2, 96, 2, 127, 127, 1, 126, 96, 2, 127, 127, 1, 127, 3, 3, 2, 0, 1, 5, 3, 1, 0, 1,
    7, 35, 3, 6, 109, 101, 109, 111, 114, 121, 2, 0, 8, 98, 120, 114, 95, 98, 111, 111, 116, 0, 0, 11, 98, 108, 111, 111, 100, 95, 97, 108, 108, 111, 99, 0, 1,
    10, 10, 2, 3, 0, 0, 11, 4, 0, 65, 16, 11,
  ]));
  await assert.rejects(startModule(bad), { name: 'ExperienceError', code: 'broken' });
});

test('without workers it starts all the same, and says what its world was', async () => {
  const module = await WebAssembly.compile(readFileSync(built('hello')));
  const away = await firstSnapshot(module, [['best', '3']]);
  globalThis.Worker = class { constructor() { throw new Error('not here'); } };
  try {
    const x = await startModule(module, { saved: [['best', '3']], snapshot: true });
    assert.deepEqual(x.first, away);
    assert.deepEqual(await firstSnapshot(module, [['best', '3']]), away);
    assert.equal(await startLater(module).start(), null, 'never on the page while a world runs there');
  } finally {
    globalThis.Worker = FakeWorker;
  }
});
