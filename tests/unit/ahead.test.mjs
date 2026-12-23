// Getting the next world ready: once, only while it is likely, and never in the way of going there.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { Ahead } from '../../host/ahead.js';
import { FakeWorker } from './start-kit.mjs';

globalThis.Worker = FakeWorker;
const file = fileURLToPath(new URL('../../dist/hello.wasm', import.meta.url));
const skip = !existsSync(file) && 'it has not been built';

/** A site with a world at each address, which counts what it is asked for. */
function site() {
  const wasm = readFileSync(file), asked = [];
  let tag = '"1"', up = true;
  globalThis.fetch = async (url) => {
    asked.push(new URL(url).pathname);
    return up ? new Response(wasm, { headers: { etag: tag } }) : new Response('', { status: 404 });
  };
  return { asked, change() { tag = '"2"'; }, close() { up = false; } };
}
const at = (name) => new URL(`https://here/${name}/`);
const look = (name) => async () => ({ src: `https://here/${name}.wasm`, name });
const yes = (found) => ({ key: found.src });
const settled = async (is) => { for (let i = 0; i < 300 && !is(); i++) await new Promise((done) => setTimeout(done, 10)); assert.ok(is()); };

test('a world that was expected is there, and was asked for once', { skip }, async () => {
  const { asked } = site();
  const ahead = new Ahead();
  ahead.expect(at('one'), look('one'), yes);
  ahead.expect(at('one'), look('one'), yes);
  assert.equal((await ahead.page(at('one'))).name, 'one');
  assert.equal(ahead.page(at('two')), null);
  const heard = [];
  const { x } = await ahead.take('https://here/one.wasm', { compiled: () => heard.push('compiled') });
  assert.ok(x.supports('immersive-vr'));
  assert.deepEqual(heard, ['compiled']);
  assert.deepEqual(asked, ['/one.wasm']);
  assert.equal(await ahead.take('https://here/one.wasm'), null, 'it goes to one taker');
});

test('only the last one is kept, and nobody else gets it', { skip }, async () => {
  site();
  const ahead = new Ahead();
  const { made } = FakeWorker;
  ahead.expect(at('one'), look('one'), yes);
  await settled(() => FakeWorker.made > made);
  ahead.expect(at('two'), look('two'), yes);
  assert.equal(ahead.page(at('one')), null);
  assert.equal(await ahead.take('https://here/three.wasm'), null);
  await settled(() => FakeWorker.running === 0);
});

test('what may not be set up as it is, or is not there, is left to the ordinary way', { skip }, async () => {
  const { asked, close } = site();
  const ahead = new Ahead();
  ahead.expect(at('one'), look('one'), () => false);
  await ahead.page(at('one'));
  assert.deepEqual(asked, []);
  assert.equal(await ahead.take('https://here/one.wasm'), null);
  close();
  ahead.expect(at('gone'), look('gone'), yes);
  await ahead.page(at('gone'));
  assert.equal(await ahead.take('https://here/gone.wasm'), null);
  ahead.expect(at('off'), async () => { throw new Error('no connection'); }, yes);
  await settled(() => ahead.page(at('off')) === null);
});
