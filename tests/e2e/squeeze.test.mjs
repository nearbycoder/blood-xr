// Pictures compressed on the device, read back through the GPU that has to understand them.
import assert from 'node:assert/strict';
import test from 'node:test';
import { open } from './browser.mjs';

test('a GPU reads what squeeze wrote, in every format it knows', async (t) => {
  const { page, errors, close } = await open('/tests/e2e/gl-scene.html');
  t.after(close);
  await page.waitForFunction(() => window.loaded);
  const found = await page.evaluate(async () => {
    const { squeeze } = await import('/host/assets/squeeze.js');
    const { textureSupport } = await import('/host/assets/ktx2.js');
    const gl = new OffscreenCanvas(4, 4).getContext('webgl2');
    const has = textureSupport(gl);
    const size = 256;
    // Slopes, hard edges, a little noise and flat ground, which is what a baked picture is made of.
    const pixels = new Uint8Array(size * size * 4);
    let seed = 7;
    const noise = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296 - 0.5) * 8;
    for (let y = 0, at = 0; y < size; y++) for (let x = 0; x < size; x++, at += 4) {
      const stripe = x > 128 && (x + y) % 50 < 9 ? 90 : 0;
      const grain = y > 128 ? noise() : 0;
      pixels.set([x * 0.7 + stripe + grain, y * 0.6 + grain + 20, 200 - x * 0.5 - stripe + grain, 255].map((v) => Math.max(0, Math.min(255, v))), at);
    }
    const compile = (type, text) => { const s = gl.createShader(type); gl.shaderSource(s, text); gl.compileShader(s); return s; };
    const program = gl.createProgram();
    gl.attachShader(program, compile(gl.VERTEX_SHADER, '#version 300 es\nvoid main() { gl_Position = vec4(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0, 0.0, 1.0); }'));
    gl.attachShader(program, compile(gl.FRAGMENT_SHADER, '#version 300 es\nprecision highp float; uniform highp sampler2D t; out vec4 c; void main() { c = texelFetch(t, ivec2(gl_FragCoord.xy), 0); }'));
    gl.linkProgram(program);
    gl.useProgram(program);
    gl.bindFramebuffer(gl.FRAMEBUFFER, gl.createFramebuffer());
    const target = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, target);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, size, size);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, target, 0);
    gl.viewport(0, 0, size, size);
    const out = {};
    for (const family of ['astc', 'bptc', 'none']) {
      if (family !== 'none' && !has[family]) continue;
      for (const kind of ['plain', 'shape']) {
        const start = performance.now();
        const { format, levels } = squeeze(pixels, size, size, kind, { api: 'webgl', [family]: true });
        const ms = performance.now() - start;
        gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
        gl.texStorage2D(gl.TEXTURE_2D, levels.length, format, size, size);
        levels.forEach((data, i) => {
          if (family === 'none') gl.texSubImage2D(gl.TEXTURE_2D, i, 0, 0, size >> i, size >> i, gl.RGBA, gl.UNSIGNED_BYTE, data);
          else gl.compressedTexSubImage2D(gl.TEXTURE_2D, i, 0, 0, size >> i, size >> i, format, data);
        });
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        const got = new Uint8Array(size * size * 4);
        gl.readPixels(0, 0, size, size, gl.RGBA, gl.UNSIGNED_BYTE, got);
        let sum = 0, worst = 0;
        for (let i = 0; i < got.length; i += 4) {
          const pairs = kind === 'shape' ? [[i, i], [i + 3, i + 1]] : [[i, i], [i + 1, i + 1], [i + 2, i + 2]];
          for (const [a, b] of pairs) {
            const d = Math.abs(got[a] - pixels[b]);
            sum += (d * d) / pairs.length;
            worst = Math.max(worst, d);
          }
        }
        out[`${family} ${kind}`] = { rms: Math.sqrt(sum / (size * size)), worst, ms, levels: levels.length, bytes: levels[0].length, error: gl.getError() };
      }
    }
    return out;
  });
  t.diagnostic(JSON.stringify(found));
  for (const [name, { rms, levels, bytes, error }] of Object.entries(found)) {
    const limit = name.startsWith('none') ? 0 : name.endsWith('shape') ? 5 : 3;
    assert.equal(error, 0, name);
    assert.ok(rms <= limit, `${name} is off by ${rms}`);
    assert.equal(levels, 9);
    assert.equal(bytes, name.startsWith('none') ? 256 * 256 * 4 : 256 * 256);
  }
  assert.deepEqual(errors, []);
});
