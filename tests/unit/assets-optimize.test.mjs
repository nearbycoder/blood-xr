import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { loadGltf } from '../../host/assets/gltf.js';
import { optimize } from '../../tools/assets/optimize.mjs';
import { Builder, QUAD, sphere } from './assets-files.mjs';

/** Signed volume and surface area: they change if a triangle is lost, moved or turned over. */
function measure({ vertices, indices }) {
  let volume = 0;
  let area = 0;
  for (let i = 0; i < indices.length; i += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => vertices.subarray(indices[i + k] * 8, indices[i + k] * 8 + 3));
    const cross = (p, q) => [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]];
    const n = cross([b[0] - a[0], b[1] - a[1], b[2] - a[2]], [c[0] - a[0], c[1] - a[1], c[2] - a[2]]);
    area += Math.hypot(...n) / 2;
    volume += (a[0] * n[0] + a[1] * n[1] + a[2] * n[2]) / 6;
  }
  return { volume, area };
}

test('a sphere keeps its shape, takes fewer bytes and suits the vertex cache better', async () => {
  const source = sphere(40, 80);
  const { glb, report } = await optimize(source);
  const [before, after] = [await loadGltf(source), await loadGltf(new Uint8Array(glb))];
  assert.equal(after.indices.length, before.indices.length);
  const [was, is] = [measure(before), measure(after)];
  assert.ok(was.volume > 4);
  assert.ok(Math.abs(was.volume - is.volume) < 1e-3);
  assert.ok(Math.abs(was.area - is.area) < 1e-3);
  assert.ok(Math.abs(before.radius - after.radius) < 1e-3);
  assert.ok(glb.length < source.length * 0.55);
  assert.ok(report.misses.after < 0.8 && report.misses.after < report.misses.before);
  for (let v = 0; v < after.vertices.length; v += 8) {
    const [x, y, z, nx, ny, nz] = after.vertices.subarray(v, v + 6);
    assert.ok(x * nx + y * ny + z * nz > 0.99);
  }
});

test('repeated vertices are welded, and uvs outside 0..1 survive', async () => {
  const b = new Builder();
  const spread = (data, width) => Float32Array.from([...QUAD.indices].flatMap((i) => [...data.subarray(i * width, i * width + width)]));
  b.mesh({
    POSITION: b.accessor(spread(QUAD.positions, 3), 'VEC3'),
    TEXCOORD_0: b.accessor(spread(QUAD.uvs, 2).map((v) => v * 4 - 1), 'VEC2'),
  });
  const { glb, report } = await optimize(b.glb());
  assert.deepEqual(report.vertices, { before: 6, after: 4 });
  const mesh = await loadGltf(new Uint8Array(glb));
  const uvs = [];
  for (let v = 0; v < mesh.vertices.length; v += 8) uvs.push([...mesh.vertices.subarray(v + 6, v + 8)].join());
  assert.deepEqual(uvs.sort(), ['-1,-1', '-1,3', '3,-1', '3,3']);
});

test('the command line writes the file, saves textures and warns over budget', () => {
  const folder = mkdtempSync(join(tmpdir(), 'blood-xr-'));
  const tool = fileURLToPath(new URL('../../tools/assets/optimize.mjs', import.meta.url));
  try {
    const b = new Builder();
    b.mesh({ POSITION: b.accessor(QUAD.positions, 'VEC3') }, { indices: b.accessor(QUAD.indices, 'SCALAR') });
    b.json.images = [{ bufferView: b.view(Uint8Array.of(1, 2, 3)), mimeType: 'image/png', name: '../../skin' }];
    const [from, to, textures] = ['in.glb', 'out.glb', 'textures'].map((name) => join(folder, name));
    writeFileSync(from, b.glb());
    const done = spawnSync('node', [tool, from, to, '--budget', '1', '--textures', textures], { encoding: 'utf8' });
    assert.equal(done.status, 0, done.stderr);
    assert.match(done.stdout, /out\.glb: 2 triangles, 4 vertices/);
    assert.match(done.stderr, /WARNING: 2 triangles is over the budget of 1/);
    assert.deepEqual(readdirSync(textures), ['0-_skin.png']);
    assert.deepEqual([...readFileSync(join(textures, '0-_skin.png'))], [1, 2, 3]);
    assert.throws(() => execFileSync('node', [tool, from, from], { stdio: 'pipe' }), /overwrite the input/);
  } finally {
    rmSync(folder, { recursive: true });
  }
});
