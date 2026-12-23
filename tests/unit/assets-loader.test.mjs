import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import test from 'node:test';
import { LOAD_MESH, LOAD_SOUND, LOAD_TEXTURE } from '../../host/abi.js';
import { createLoader, loadMesh, loadSound } from '../../host/assets/index.js';
import { ktx2, sphere } from './assets-files.mjs';

// Node has no module workers of the browser's kind, so this also covers decoding on the page.
const hits = [];
const server = createServer((req, res) => {
  hits.push(req.url);
  const seen = hits.filter((h) => h === req.url).length;
  if (req.url === '/ball.glb') return res.end(sphere());
  if (req.url === '/flaky.glb') return seen === 1 ? res.writeHead(503).end() : res.end(sphere());
  if (req.url === '/skin.ktx2') return res.end(ktx2({ vkFormat: 158, width: 4, height: 4, levels: [{ data: new Uint8Array(16) }] }));
  if (req.url === '/bell.ogg') return res.end(Buffer.from('bell'));
  return res.writeHead(404).end();
});
await new Promise((done) => server.listen(0, '127.0.0.1', done));
server.unref();
const base = `http://127.0.0.1:${server.address().port}/demos/`;

/** A loader whose renderer, sound and experience only write down what they are told. */
function setup(options = {}) {
  hits.length = 0;
  const calls = [];
  const messages = [];
  const { error } = console;
  console.error = (m) => messages.push(m);
  let loader;
  const finished = new Promise((done) => {
    loader = createLoader({
      renderer: {
        device: { features: new Set(['texture-compression-astc']) },
        setMesh: (id, vertices, indices) => calls.push(['mesh', id, vertices.length / 8, indices.length / 3]),
        setTexture: (id, source) => calls.push(['texture', id, source.format]),
      },
      audio: { load: async (id, bytes) => calls.push(['sound', id, Buffer.from(bytes).toString()]) },
      experience: { loaded: (kind, id, radius, triangles) => calls.push(['loaded', kind, id, radius, triangles]) },
      base,
      onProgress: (p) => p.done === p.total && done(),
      ...options,
    });
  });
  return { loader, calls, messages, finished: finished.finally(() => { console.error = error; }) };
}

test('a mesh asked for twice is fetched once and delivered to both ids', async () => {
  const { loader, calls, finished } = setup();
  loader.handle('/ball.glb', LOAD_MESH, 3);
  loader.handle('../ball.glb', LOAD_MESH, 4);
  await finished;
  assert.deepEqual(hits, ['/ball.glb']);
  const mesh = await loadMesh(new URL('/ball.glb', base));
  const [vertices, triangles] = [mesh.vertices.length / 8, mesh.indices.length / 3];
  assert.deepEqual(calls, [
    ['mesh', 3, vertices, triangles], ['loaded', LOAD_MESH, 3, mesh.radius, triangles],
    ['mesh', 4, vertices, triangles], ['loaded', LOAD_MESH, 4, mesh.radius, triangles],
  ]);
  assert.deepEqual({ ...loader.progress }, { total: 1, done: 1, failed: 0 });
});

test('meshes go before textures and textures before sounds, within the limit', async () => {
  const { loader, calls, finished } = setup({ concurrency: 1 });
  loader.handle('/bell.ogg', LOAD_SOUND, 64); // Starts at once, because nothing else is waiting.
  loader.handle('/bell.ogg?2', LOAD_SOUND, 65);
  loader.handle('/skin.ktx2', LOAD_TEXTURE, 2);
  loader.handle('/ball.glb', LOAD_MESH, 1);
  await finished;
  assert.deepEqual(hits, ['/bell.ogg', '/ball.glb', '/skin.ktx2', '/bell.ogg?2']);
  assert.deepEqual(calls[0], ['sound', 64, 'bell']);
  assert.ok(calls.some((c) => c[0] === 'texture' && c[2] === 'astc-4x4-unorm-srgb'));
});

test('a server error is tried once more', async () => {
  const { loader, messages, finished } = setup();
  loader.handle('/flaky.glb', LOAD_MESH, 1);
  await finished;
  assert.deepEqual(hits, ['/flaky.glb', '/flaky.glb']);
  assert.deepEqual(messages, []);
});

test('a missing file leaves a placeholder and one message', async () => {
  const { loader, calls, messages, finished } = setup();
  loader.handle('/gone.glb', LOAD_MESH, 1);
  loader.handle('http://', LOAD_SOUND, 64);
  await finished;
  assert.deepEqual(hits, ['/gone.glb']);
  assert.deepEqual(calls.filter((c) => c[2] !== 64), [['mesh', 1, 24, 8], ['loaded', LOAD_MESH, 1, 0.1, 8]]);
  assert.equal(messages.length, 2);
  assert.match(messages.join(), /Could not load the mesh http:.*gone\.glb: the server answered 404\. A placeholder/);
  assert.equal(loader.progress.failed, 2);
});

test('nothing arrives after dispose', async () => {
  const { loader, calls, finished } = setup();
  loader.handle('/ball.glb', LOAD_MESH, 1);
  loader.dispose();
  loader.handle('/ball.glb', LOAD_MESH, 2);
  await Promise.race([finished, new Promise((done) => setTimeout(done, 200))]);
  assert.deepEqual(calls, []);
});

test('a placeholder made after dispose is not delivered', async (t) => {
  const { loader, calls } = setup();
  const drawn = new Promise((done) => {
    globalThis.ImageData = class {};
    globalThis.createImageBitmap = async () => {
      loader.dispose();
      setTimeout(done, 20);
      return {};
    };
  });
  t.after(() => { delete globalThis.ImageData; delete globalThis.createImageBitmap; });
  loader.handle('/gone.png', LOAD_TEXTURE, 2);
  await drawn;
  assert.deepEqual(calls, []);
});

test('loadSound returns an ArrayBuffer of the file', async () => {
  const sound = await loadSound(new URL('/bell.ogg', base));
  assert.ok(sound instanceof ArrayBuffer);
  assert.equal(sound.byteLength, 4);
});
