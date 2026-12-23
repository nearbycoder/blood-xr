import assert from 'node:assert/strict';
import test from 'node:test';
import { loadGltf } from '../../host/assets/gltf.js';
import { Builder, MESHOPT, QUAD, base64, random, sphere } from './assets-files.mjs';

const vertex = (mesh, i) => [...mesh.vertices.subarray(i * 8, i * 8 + 8)];
const near = (actual, expected, tolerance = 1e-4, note = '') => {
  assert.equal(actual.length, expected.length);
  expected.forEach((e, i) => assert.ok(Math.abs(actual[i] - e) <= tolerance, `${note} [${actual}] is not [${expected}]`));
};

/** Every triangle must face the way its normals point. */
function facesOutwards(mesh) {
  for (let i = 0; i < mesh.indices.length; i += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => vertex(mesh, mesh.indices[i + k]));
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    assert.ok(n[0] * a[3] + n[1] * a[4] + n[2] * a[5] > 0, `triangle ${i / 3} is inside out`);
  }
}

function quad(options = {}) {
  const b = new Builder();
  const attributes = {
    POSITION: b.accessor(QUAD.positions, 'VEC3'), NORMAL: b.accessor(QUAD.normals, 'VEC3'), TEXCOORD_0: b.accessor(QUAD.uvs, 'VEC2'),
  };
  return b.mesh(attributes, { indices: b.accessor(QUAD.indices, 'SCALAR'), ...options });
}

test('a plain quad comes through unchanged', async () => {
  const mesh = await loadGltf(quad().glb());
  assert.deepEqual([...mesh.indices], [0, 1, 2, 0, 2, 3]);
  assert.deepEqual(vertex(mesh, 1), [1, 0, 0, 0, 0, 1, 1, 1]);
  near([mesh.radius], [Math.SQRT2]);
});

test('normalised and plain integers are converted, with padding between elements', async () => {
  const b = new Builder();
  const positions = b.accessor(Int16Array.of(0, 0, 0, 0, 32767, 0, 0, 0, 0, -32768, 0, 0), 'VEC4', { type: 'VEC3', count: 3, normalized: true });
  b.json.bufferViews[0].byteStride = 8;
  const normals = b.accessor(Int8Array.of(0, 0, 127, 0, 0, 0, 127, 0, 0, 0, 127, 0), 'VEC4', { type: 'VEC3', count: 3, normalized: true });
  b.json.bufferViews[1].byteStride = 4;
  const uvs = b.accessor(Uint8Array.of(0, 0, 255, 0, 0, 51), 'VEC2', { normalized: true });
  b.json.extensionsRequired = ['KHR_mesh_quantization'];
  const mesh = await loadGltf(b.mesh({ POSITION: positions, NORMAL: normals, TEXCOORD_0: uvs }).glb());
  near(vertex(mesh, 1), [1, 0, 0, 0, 0, 1, 1, 0]);
  near(vertex(mesh, 2), [0, -1, 0, 0, 0, 1, 0, 0.2]);
});

test('interleaved vertices are read by stride', async () => {
  const b = new Builder();
  const mixed = new Float32Array(4 * 8);
  for (let i = 0; i < 4; i++) {
    mixed.set(QUAD.positions.subarray(i * 3, i * 3 + 3), i * 8);
    mixed.set(QUAD.normals.subarray(i * 3, i * 3 + 3), i * 8 + 3);
    mixed.set(QUAD.uvs.subarray(i * 2, i * 2 + 2), i * 8 + 6);
  }
  const view = b.view(mixed, { byteStride: 32 });
  b.json.accessors.push(
    { bufferView: view, componentType: 5126, count: 4, type: 'VEC3' },
    { bufferView: view, byteOffset: 12, componentType: 5126, count: 4, type: 'VEC3' },
    { bufferView: view, byteOffset: 24, componentType: 5126, count: 4, type: 'VEC2' },
  );
  b.mesh({ POSITION: 0, NORMAL: 1, TEXCOORD_0: 2 }, { indices: b.accessor(QUAD.indices, 'SCALAR') });
  assert.deepEqual([...(await loadGltf(b.glb())).vertices], [...mixed]);
});

test('sparse accessors replace some values, with or without a base', async () => {
  const b = quad();
  const indices = b.view(Uint8Array.of(1, 2));
  const values = b.view(Float32Array.of(5, 0, 0, 5, 6, 0));
  b.json.accessors[0].sparse = { count: 2, indices: { bufferView: indices, componentType: 5121 }, values: { bufferView: values } };
  let mesh = await loadGltf(b.glb());
  near(vertex(mesh, 1).slice(0, 3), [5, 0, 0]);
  near(vertex(mesh, 2).slice(0, 3), [5, 6, 0]);
  near(vertex(mesh, 3).slice(0, 3), [0, 1, 0]);
  delete b.json.accessors[0].bufferView;
  mesh = await loadGltf(b.glb());
  near(vertex(mesh, 3).slice(0, 3), [0, 0, 0]);
  b.parts.at(-2)[1][1] = 9;
  await assert.rejects(loadGltf(b.glb()), /sparse index out of range/);
});

test('missing normals become flat ones', async () => {
  const b = new Builder();
  b.mesh({ POSITION: b.accessor(Float32Array.of(0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1), 'VEC3') }, { indices: b.accessor(Uint16Array.of(0, 1, 2, 0, 2, 3), 'SCALAR') });
  const mesh = await loadGltf(b.glb());
  assert.equal(mesh.vertices.length / 8, 6);
  near(vertex(mesh, 0).slice(3, 6), [0, 0, 1]);
  near(vertex(mesh, 3).slice(3, 6), [1, 0, 0]);
});

test('strips and fans keep their winding, and drop triangles with no area', async () => {
  for (const [mode, order] of [[5, [0, 1, 3, 2]], [6, [0, 1, 2, 3]], [5, [0, 1, 3, 2, 2]]]) {
    const b = quad({ mode });
    b.json.meshes[0].primitives[0].indices = b.accessor(Uint8Array.from(order), 'SCALAR');
    const mesh = await loadGltf(b.glb());
    assert.equal(mesh.indices.length, 6, `mode ${mode}`);
    facesOutwards(mesh);
  }
});

test('node transforms nest, and uneven scale keeps normals square to the surface', async () => {
  const b = quad({ node: { translation: [1, 0, 0] } });
  // A quarter turn about Y takes +Z to +X.
  b.json.nodes.push({ children: [0], rotation: [0, Math.SQRT1_2, 0, Math.SQRT1_2], scale: [2, 2, 2] });
  b.json.scenes = [{ nodes: [1] }];
  let mesh = await loadGltf(b.glb());
  near(vertex(mesh, 0).slice(0, 6), [0, 0, -2, 1, 0, 0]);
  near(vertex(mesh, 2).slice(0, 3), [0, 2, -4]);

  // A slope of 45 degrees, stretched three times along X.
  const s = new Builder();
  const d = Math.SQRT1_2;
  s.mesh({
    POSITION: s.accessor(Float32Array.of(0, 0, 0, 0, 0, -1, 1, -1, 0), 'VEC3'),
    NORMAL: s.accessor(Float32Array.of(d, d, 0, d, d, 0, d, d, 0), 'VEC3'),
  }, { node: { matrix: [3, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] } });
  mesh = await loadGltf(s.glb());
  const [, , , nx, ny] = vertex(mesh, 0);
  near([nx, ny], [1 / Math.sqrt(10), 3 / Math.sqrt(10)]);
});

test('a mirrored node is turned the right way out', async () => {
  for (const scale of [[-1, 1, 1], [1, -2, 1], [-1, -1, -1]]) {
    const mesh = await loadGltf(quad({ node: { scale } }).glb());
    facesOutwards(mesh);
    near(vertex(mesh, 0).slice(3, 6), [0, 0, Math.sign(scale[2])]);
  }
  const flat = quad({ node: { scale: [-1, 1, 1] } });
  delete flat.json.meshes[0].primitives[0].attributes.NORMAL;
  const mesh = await loadGltf(flat.glb());
  near(vertex(mesh, 0).slice(3, 6), [0, 0, 1]);
});

test('primitives merge, and only the vertices they use are kept', async () => {
  const b = quad();
  const { primitives } = b.json.meshes[0];
  primitives[0].indices = b.accessor(Uint16Array.of(0, 1, 2), 'SCALAR');
  primitives.push({ ...primitives[0], indices: b.accessor(Uint32Array.of(0, 2, 3), 'SCALAR') });
  primitives.push({ ...primitives[0], mode: 1 });
  const mesh = await loadGltf(b.glb());
  assert.equal(mesh.vertices.length / 8, 6);
  assert.deepEqual([...mesh.indices], [0, 1, 2, 3, 4, 5]);
  assert.match(mesh.warnings[0], /lines were skipped/);
});

test('the texture transform is baked into the uvs', async () => {
  const b = quad({ material: 0 });
  const transform = { offset: [0.5, 0], scale: [2, 3], rotation: Math.PI / 2 };
  b.json.materials = [{ pbrMetallicRoughness: { baseColorTexture: { index: 0, extensions: { KHR_texture_transform: transform } } } }];
  const mesh = await loadGltf(b.glb());
  // (1, 0) scales to (2, 0), turns a quarter to (0, -2) because v points down, then moves.
  near(vertex(mesh, 2).slice(6), [0.5, -2]);
  near(vertex(mesh, 0).slice(6), [3.5, 0]);
});

test('a skinned mesh is posed by its joints, not its node', async () => {
  const b = quad({ node: { translation: [100, 0, 0], skin: 0 } });
  const { attributes } = b.json.meshes[0].primitives[0];
  attributes.JOINTS_0 = b.accessor(new Uint8Array(16), 'VEC4');
  attributes.WEIGHTS_0 = b.accessor(Float32Array.from({ length: 16 }, (_, i) => (i % 4 ? 0 : 1)), 'VEC4');
  b.json.nodes.push({ translation: [0, 5, 0] });
  b.json.skins = [{ joints: [1], inverseBindMatrices: b.accessor(Float32Array.of(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, -3, 0, 1), 'MAT4') }];
  near(vertex(await loadGltf(b.glb()), 1).slice(0, 6), [1, 2, 0, 0, 0, 1]);
});

function meshoptGrid() {
  const b = new Builder();
  const packed = (text, count, byteStride, extra) => {
    const data = base64(text);
    b.view(data);
    const at = b.json.bufferViews.length - 1;
    b.json.bufferViews[at] = {
      buffer: 1, byteLength: count * byteStride, byteStride,
      extensions: { EXT_meshopt_compression: { buffer: 0, byteOffset: b.json.bufferViews[at].byteOffset, byteLength: data.length, byteStride, count, ...extra } },
    };
    return at;
  };
  const { count, indexCount } = MESHOPT;
  b.json.accessors = [
    { bufferView: packed(MESHOPT.positions, count, 8, { mode: 'ATTRIBUTES' }), componentType: 5123, count, type: 'VEC3' },
    { bufferView: packed(MESHOPT.normals, count, 4, { mode: 'ATTRIBUTES', filter: 'OCTAHEDRAL' }), componentType: 5120, normalized: true, count, type: 'VEC3' },
    { bufferView: packed(MESHOPT.indices, indexCount, 2, { mode: 'TRIANGLES' }), componentType: 5123, count: indexCount, type: 'SCALAR' },
  ];
  b.json.buffers = [{ byteLength: b.size }, { byteLength: 1e6, extensions: { EXT_meshopt_compression: { fallback: true } } }];
  b.json.extensionsRequired = ['EXT_meshopt_compression', 'KHR_mesh_quantization'];
  return b.mesh({ POSITION: 0, NORMAL: 1 }, { indices: 2, node: { scale: [0.001, 0.001, 0.001] } });
}

test('meshopt compression is decoded', async () => {
  const mesh = await loadGltf(meshoptGrid().glb());
  assert.equal(mesh.indices.length, 384);
  assert.equal(mesh.vertices.length / 8, 81);
  near([mesh.radius], [Math.hypot(8, 8)], 1e-3);
  near(vertex(mesh, 40).slice(3, 6), [0, 0, 1], 0.02);
  facesOutwards(mesh);
  const broken = meshoptGrid();
  broken.json.bufferViews[0].extensions.EXT_meshopt_compression.byteLength -= 20;
  await assert.rejects(loadGltf(broken.glb()), /broken meshopt data/);
});

test('buffers can be data URIs or separate files', async () => {
  const b = quad();
  const text = (uri) => Buffer.from(JSON.stringify({ ...b.json, buffers: [{ byteLength: b.size, uri }] }));
  const data = await loadGltf(text(`data:application/octet-stream;base64,${Buffer.from(b.buffer()).toString('base64')}`));
  const file = await loadGltf(text('quad.bin'), async (uri) => {
    assert.equal(uri, 'quad.bin');
    return b.buffer();
  });
  assert.deepEqual(data.vertices, file.vertices);
  assert.equal(data.indices.length, 6);
});

test('what cannot be loaded says why', async () => {
  const change = (edit) => {
    const b = quad();
    edit(b.json);
    return loadGltf(b.glb());
  };
  await assert.rejects(change((j) => { j.extensionsRequired = ['KHR_draco_mesh_compression']; }), /Draco/);
  await assert.rejects(change((j) => { j.extensionsRequired = ['EXT_mesh_gpu_instancing']; }), /EXT_mesh_gpu_instancing/);
  await assert.rejects(change((j) => { j.asset.version = '1.0'; }), /glTF 1.0/);
  await assert.rejects(change((j) => { j.accessors[0].count = 4e9; }), /too many/);
  await assert.rejects(change((j) => { j.accessors[0].count = 5; }), /past the end/);
  await assert.rejects(change((j) => { j.accessors[0].count = 3; }), /different lengths/);
  await assert.rejects(change((j) => { j.accessors[3].count = 1e7; delete j.accessors[3].bufferView; j.nodes = Array(500).fill({ mesh: 0 }); }), /over 4000000 vertices/);
  await assert.rejects(change((j) => { j.nodes[0].children = [0]; j.scenes = [{ nodes: [0] }]; }), /twice/);
  await assert.rejects(change((j) => { j.scenes = [{ nodes: [5] }]; }), /doesn't exist/);
  await assert.rejects(change((j) => { j.meshes[0].primitives[0].mode = 0; }), /no triangles/);
  await assert.rejects(loadGltf(Buffer.from('<!doctype html>')), /web page/);
  await assert.rejects(loadGltf(new Uint8Array(0)), /JSON is broken/);
  await assert.rejects(loadGltf(sphere().subarray(0, 900)), /cut short/);
});

test('an index past the last vertex is refused', async () => {
  const b = quad();
  b.json.meshes[0].primitives[0].indices = b.accessor(Uint16Array.of(0, 1, 65535), 'SCALAR');
  await assert.rejects(loadGltf(b.glb()), /past the last of 4/);
});

test('damaged files load or throw, quickly', async () => {
  const next = random(20260101);
  const sources = [quad({ node: { rotation: [0, 0, 0, 1] } }).glb(), meshoptGrid().glb(), sphere(4, 6)];
  let slowest = 0;
  let refused = 0;
  for (let i = 0; i < 12000; i++) {
    let bytes = sources[i % sources.length].slice();
    if (i % 4 === 0) bytes = bytes.subarray(0, Math.floor(next() * bytes.length));
    else for (let flips = 1 + Math.floor(next() * 6); flips; flips--) bytes[Math.floor(next() * bytes.length)] = Math.floor(next() * 256);
    const began = performance.now();
    try {
      const mesh = await loadGltf(bytes);
      assert.ok(mesh.indices.every((v) => v < mesh.vertices.length / 8));
      assert.ok(mesh.vertices.every(Number.isFinite));
    } catch (e) {
      assert.equal(e.name, 'AssetError', `case ${i}: ${e.stack}`);
      refused++;
    }
    slowest = Math.max(slowest, performance.now() - began);
  }
  assert.ok(refused > 4000);
  assert.ok(slowest < 1500, `one took ${slowest} ms`);
});
