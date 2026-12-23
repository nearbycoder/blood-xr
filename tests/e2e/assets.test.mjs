import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import test from 'node:test';
import { ETC1S, UASTC, base64, sphere } from '../unit/assets-files.mjs';
import { open } from './browser.mjs';

const folder = 'dist/assets-test';
mkdirSync(folder, { recursive: true });
writeFileSync(`${folder}/index.html`, '<!doctype html><link rel="icon" href="data:,"><canvas></canvas>');
writeFileSync(`${folder}/ball.glb`, sphere());
writeFileSync(`${folder}/uastc.ktx2`, base64(UASTC));
writeFileSync(`${folder}/etc1s.ktx2`, base64(ETC1S));

test('a GLB is parsed in a worker and delivered', async (t) => {
  const { page, errors, close } = await open(`/${folder}/`);
  t.after(close);
  const result = await page.evaluate(async () => {
    const calls = [];
    const answers = [];
    window.Worker = class extends Worker {
      constructor(...args) {
        super(...args);
        this.addEventListener('message', ({ data }) => answers.push(data));
      }
    };
    const { createLoader } = await import('/host/assets/index.js');
    await new Promise((done) => {
      const loader = createLoader({
        renderer: { setMesh: (id, vertices, indices) => calls.push(id, vertices.length / 8, indices.length / 3) },
        experience: { h: 1n, e: { bxr_loaded: (h, ...rest) => calls.push(...rest) } },
        onProgress: done,
      });
      loader.handle('ball.glb', 0, 5); // Relative to the page.
    });
    return { calls, fromWorker: answers.filter((a) => a.value?.radius).length };
  });
  const [id, vertices, triangles, kind, sameId, radius, sameTriangles] = result.calls;
  assert.equal(result.fromWorker, 1);
  assert.deepEqual([id, kind, sameId], [5, 0, 5]);
  assert.ok(vertices > 200 && triangles === sameTriangles && triangles > 400);
  assert.ok(Math.abs(radius - 1) < 1e-3);
  assert.deepEqual(errors, []);
});

test('images and Basis textures reach the GPU with the right colours', async (t) => {
  const { page, errors, close } = await open(`/${folder}/`);
  t.after(close);
  const read = await page.evaluate(async () => {
    const { loadTexture } = await import('/host/assets/index.js');
    const gl = document.querySelector('canvas').getContext('webgl2');
    const program = gl.createProgram();
    for (const [type, source] of [
      [gl.VERTEX_SHADER, 'void main() { gl_Position = vec4(gl_VertexID == 1 ? 3 : -1, gl_VertexID == 2 ? 3 : -1, 0, 1); }'],
      [gl.FRAGMENT_SHADER, 'precision highp float; uniform sampler2D t; out vec4 c; void main() { c = texelFetch(t, ivec2(gl_FragCoord.x < 1.0 ? 2 : 13, 8), 0); }'],
    ]) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, `#version 300 es\n${source}`);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    gl.useProgram(program);
    const show = (texture) => {
      gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
      if (texture instanceof ImageBitmap) {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.SRGB8_ALPHA8, gl.RGBA, gl.UNSIGNED_BYTE, texture);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      } else {
        const { format, width, height, levels } = texture;
        gl.texStorage2D(gl.TEXTURE_2D, levels.length, format, width, height);
        levels.forEach((data, i) => gl.compressedTexSubImage2D(gl.TEXTURE_2D, i, 0, 0, Math.max(width >> i, 1), Math.max(height >> i, 1), format, data));
      }
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      const out = new Uint8Array(8);
      gl.readPixels(0, 0, 2, 1, gl.RGBA, gl.UNSIGNED_BYTE, out);
      return { error: gl.getError(), linear: [...out], bitmap: texture instanceof ImageBitmap };
    };
    // The same picture as a PNG.
    const canvas = new OffscreenCanvas(16, 16);
    const c = canvas.getContext('2d');
    c.fillStyle = 'rgb(220 30 40)';
    c.fillRect(0, 0, 8, 16);
    c.fillStyle = 'rgb(20 60 210)';
    c.fillRect(8, 0, 8, 16);
    const png = URL.createObjectURL(await canvas.convertToBlob());
    return [
      show(await loadTexture(png, gl)),
      show(await loadTexture('uastc.ktx2', gl)),
      show(await loadTexture('etc1s.ktx2', gl)),
      show(await loadTexture('uastc.ktx2', null)),
    ];
  });
  const linear = (v) => Math.round(((v / 255 + 0.055) / 1.055) ** 2.4 * 255);
  const expected = [220, 30, 40, 255, 20, 60, 210, 255].map((v, i) => (i % 4 === 3 ? v : linear(v)));
  assert.deepEqual(read.map((r) => r.bitmap), [true, false, false, true]);
  for (const { error, linear: pixels } of read) {
    assert.equal(error, 0);
    expected.forEach((e, i) => assert.ok(Math.abs(pixels[i] - e) < 14, `${pixels} is not ${expected}`));
  }
  assert.deepEqual(errors, []);
});

test('missing files are replaced and named once', async (t) => {
  const { page, errors, close } = await open(`/${folder}/`);
  t.after(close);
  const calls = await page.evaluate(async () => {
    const { createLoader } = await import('/host/assets/index.js');
    const seen = [];
    await new Promise((done) => {
      const loader = createLoader({
        renderer: {
          setMesh: (id, vertices) => seen.push(['mesh', id, vertices.length]),
          setTexture: (id, source) => seen.push(['texture', id, source.width]),
        },
        experience: { h: 1n, e: { bxr_loaded: () => {} } },
        onProgress: (p) => p.done === 2 && done(),
      });
      loader.handle('gone.glb', 0, 1);
      loader.handle('gone.png', 1, 2);
    });
    return seen.sort();
  });
  assert.deepEqual(calls, [['mesh', 1, 192], ['texture', 2, 8]]);
  assert.equal(errors.filter((e) => e.startsWith('[blood-xr]')).length, 2);
});

test('the page does the work when the worker cannot start', async (t) => {
  const { page, close } = await open(`/${folder}/`);
  t.after(close);
  await page.route('**/host/assets/worker.js', (route) => route.abort());
  const radius = await page.evaluate(async () => {
    const { loadMesh } = await import('/host/assets/index.js');
    return (await loadMesh('ball.glb')).radius;
  });
  assert.ok(Math.abs(radius - 1) < 1e-3);
});

test('the worker starts when the engine is served from another origin', async (t) => {
  const { page, errors, close } = await open(`/${folder}/`);
  t.after(close);
  const { port } = new URL(page.url());
  await page.route('http://cdn.test/**', async (route) => {
    const response = await route.fetch({ url: route.request().url().replace('cdn.test', `localhost:${port}`) });
    await route.fulfill({ response, headers: { ...response.headers(), 'access-control-allow-origin': '*' } });
  });
  const result = await page.evaluate(async () => {
    const started = [];
    window.Worker = class extends Worker {
      constructor(...args) {
        super(...args);
        this.addEventListener('message', ({ data }) => started.push(!!data.value));
      }
    };
    const { loadMesh } = await import('http://cdn.test/host/assets/index.js');
    return { radius: (await loadMesh('ball.glb')).radius, started };
  });
  assert.ok(Math.abs(result.radius - 1) < 1e-3);
  assert.deepEqual(result.started, [false, true]);
  assert.deepEqual(errors, []);
});
