import assert from 'node:assert/strict';
import test from 'node:test';
import * as abi from '../../host/abi.js';
import { Experience } from '../../host/core.js';

test('an experience starts with empty buffers, whatever was in memory before', () => {
  const memory = new WebAssembly.Memory({ initial: 4 });
  new Uint8Array(memory.buffer).fill(0xff);
  let next = 16;
  const x = new Experience({
    memory,
    blood_alloc(bytes) {
      const at = next;
      next += Math.ceil(bytes / 16) * 16;
      return at;
    },
    bxr_boot(cfg) {
      const words = new Uint32Array(memory.buffer, cfg, abi.CFG_WORDS).fill(0);
      words[abi.CFG_VERSION] = abi.VERSION;
      words[abi.CFG_MAX_INSTANCES] = words[abi.CFG_MAX_DRAWS] = words[abi.CFG_MAX_EVENTS] = 8;
      return 1n;
    },
  });
  for (const name in x.size) assert.ok(new Uint32Array(memory.buffer, x.at[name], x.size[name]).every((word) => word === 0), name);
});

const failure = (source) => Experience.load(source).then(() => 'loaded', (e) => `${e.name} ${e.code}`);

test('what stops an experience from loading has a code', async () => {
  assert.equal(await failure(Promise.reject(new TypeError('Failed to fetch'))), 'ExperienceError network');
  assert.equal(await failure(new Response('no', { status: 404 })), 'ExperienceError missing');
  const wasm = { headers: { 'content-type': 'application/wasm' } };
  assert.equal(await failure(new Response('<!doctype html>', wasm)), 'ExperienceError broken');
  assert.equal(await failure(new Response('<!doctype html>')), 'ExperienceError broken');
  assert.equal(await failure(new Uint8Array([0, 97, 115, 109])), 'ExperienceError broken');
});

test('an experience that names no kind of session works in both', () => {
  const supports = (wants, mode) => Experience.prototype.supports.call({ wants }, mode);
  assert.ok(supports(0, 'immersive-vr') && supports(abi.WANT_HANDS, 'immersive-ar'));
  assert.ok(supports(abi.WANT_VR, 'immersive-vr') && !supports(abi.WANT_VR, 'immersive-ar'));
  assert.ok(supports(abi.WANT_AR, 'immersive-ar') && !supports(abi.WANT_AR, 'immersive-vr'));
});

test('a mesh that keeps changing is copied into the same memory, and only when it has changed', () => {
  const memory = new WebAssembly.Memory({ initial: 4 });
  let next = 16, allocated = 0, copies = 0;
  const mesh = { vertices: 3, indices: 3, rev: 5 };
  const words = (at, n) => new Uint32Array(memory.buffer, at, n);
  const x = new Experience({
    memory,
    blood_alloc(bytes) {
      allocated++;
      const at = next;
      next += Math.ceil(bytes / 16) * 16;
      return at;
    },
    blood_free() {},
    bxr_boot(cfg) {
      words(cfg, abi.CFG_WORDS)[abi.CFG_VERSION] = abi.VERSION;
      return 1n;
    },
    bxr_mesh_info(h, id, out, n) {
      assert.equal(n, abi.MESH_INFO_WORDS);
      words(out, n).set([mesh.vertices, mesh.indices, mesh.rev, 8, 12]);
    },
    bxr_copy_mesh(h, id, v, vn, i, n) {
      copies++;
      new Float32Array(memory.buffer, v, vn).fill(mesh.rev);
      words(i, n).fill(mesh.rev);
    },
  });
  const seen = [];
  const renderer = {
    setMesh() { assert.fail('a streamed mesh is not set'); },
    streamMesh(id, vertices, n, indices, count) { seen.push({ id, vertices, n, first: vertices[0], count, index: indices[count - 1] }); },
  };
  x.out[abi.OUT_MESH_COUNT] = x.out[abi.OUT_MESH_REV] = 1;
  x.sync(renderer);
  const before = allocated;
  assert.deepEqual({ ...seen[0], vertices: 0 }, { id: 0, vertices: 0, n: 24, first: 5, count: 3, index: 5 });
  assert.equal(seen[0].vertices.length, 8 * abi.VERTEX_STRIDE);
  x.sync(renderer);
  assert.equal(copies, 1);
  Object.assign(mesh, { vertices: 8, indices: 12, rev: 6 });
  x.out[abi.OUT_STREAM_REV]++;
  x.sync(renderer);
  assert.deepEqual([seen[1].n, seen[1].count, seen[1].first], [64, 12, 6]);
  assert.equal(seen[1].vertices, seen[0].vertices, 'the same view every time');
  // Wasm memory that grows takes the views with it.
  memory.grow(1);
  mesh.rev = 7;
  x.out[abi.OUT_STREAM_REV]++;
  x.sync(renderer);
  assert.equal(seen[2].first, 7);
  // A renderer that lost everything is given the mesh again, though it hasn't changed.
  x.out[abi.OUT_MESH_REV]++;
  x.sync(renderer);
  assert.equal(seen.length, 4);
  assert.equal(allocated, before);
});
