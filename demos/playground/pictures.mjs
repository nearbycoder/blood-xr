// Paints the pictures that lie beside the Playground, and so not in its download: the ground, the road, the
// grass and the clouds. Run it again after a change: node demos/playground/pictures.mjs (needs Chrome)
import { writeFileSync } from 'node:fs';
import { chromium } from 'playwright-core';

const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await browser.newPage();
const urls = await page.evaluate(() => {
  const hash = (x, y, seed) => {
    let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1274126177)) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  };
  const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
  const step = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
  const wrap = (i, n) => ((i % n) + n) % n;
  // Value noise that repeats after `n` cells, so the pictures tile.
  const noise = (u, v, n, seed) => {
    const x = u * n; const y = v * n;
    const ix = Math.floor(x); const iy = Math.floor(y);
    const fx = step(0, 1, x - ix); const fy = step(0, 1, y - iy);
    const at = (i, j) => hash(wrap(i, n), wrap(j, n), seed);
    return (at(ix, iy) * (1 - fx) + at(ix + 1, iy) * fx) * (1 - fy) + (at(ix, iy + 1) * (1 - fx) + at(ix + 1, iy + 1) * fx) * fy;
  };
  // Cells round scattered points: how far the nearest edge is, in cells, and a number for the cell.
  const cells = (u, v, n, seed, loose = 0.9) => {
    const x = u * n; const y = v * n;
    const ix = Math.floor(x); const iy = Math.floor(y);
    let best = 9; let bx = 0; let by = 0; let id = 0;
    const near = [];
    for (let j = -2; j <= 2; j++) for (let i = -2; i <= 2; i++) {
      const cx = wrap(ix + i, n); const cy = wrap(iy + j, n);
      const px = ix + i + 0.5 + loose * (hash(cx, cy, seed) - 0.5) - x;
      const py = iy + j + 0.5 + loose * (hash(cx, cy, seed + 1) - 0.5) - y;
      const d = px * px + py * py;
      near.push([px, py]);
      if (d < best) { best = d; bx = px; by = py; id = hash(cx, cy, seed + 2); }
    }
    let edge = 9;
    for (const [px, py] of near) {
      const dx = px - bx; const dy = py - by; const l = Math.hypot(dx, dy);
      if (l > 1e-6) edge = Math.min(edge, ((px + bx) * dx + (py + by) * dy) / (2 * l));
    }
    return { edge, id, far: Math.sqrt(best), x: -bx, y: -by };
  };
  const paint = (size, quality, pixel) => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    const ctx = canvas.getContext('2d');
    const image = ctx.createImageData(size, size);
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const [r, g, b] = pixel((x + 0.5) / size, (y + 0.5) / size);
      image.data.set([255 * clamp(r), 255 * clamp(g), 255 * clamp(b), 255], (y * size + x) * 4);
    }
    ctx.putImageData(image, 0, 0);
    return canvas.toDataURL('image/webp', quality);
  };

  // Dry earth, six metres across: plates that shrank apart, finer cracks in some of them, dust and grit.
  // No plate stands out, or one would see from the air how often it repeats.
  const earth = paint(1024, 0.62, (u, v) => {
    const wu = u + 0.010 * (noise(u, v, 24, 1) - 0.5) + 0.004 * (noise(u, v, 70, 2) - 0.5);
    const wv = v + 0.010 * (noise(u, v, 24, 3) - 0.5) + 0.004 * (noise(u, v, 70, 4) - 0.5);
    const plate = cells(wu, wv, 13, 10);
    const small = cells(wu, wv, 34, 20);
    // Sand has filled some of the cracks.
    const open = step(0.22, 0.62, 0.65 * noise(u, v, 8, 5) + 0.35 * noise(u, v, 21, 12));
    const wide = 0.012 + 0.034 * open;
    const crack = (1 - step(wide * 0.35, wide * 1.2, plate.edge)) * (0.22 + 0.78 * open);
    const fine = (1 - step(0.02, 0.075, small.edge)) * step(0.45, 0.75, noise(u, v, 11, 6));
    // Plates curl up at the edge, where the sand has blown off them.
    const curl = step(0.02, 0.10, plate.edge) * (1 - step(0.10, 0.26, plate.edge));
    const grain = 0.10 * (noise(u, v, 512, 7) - 0.5) + 0.10 * (noise(u, v, 210, 8) - 0.5) + 0.07 * (noise(u, v, 60, 9) - 0.5);
    const pebble = cells(u, v, 90, 40);
    const stone = pebble.id > 0.93 ? 1 - step(0.18, 0.30, pebble.far) : 0;
    let l = 0.80 + 0.030 * (plate.id - 0.5) + 0.05 * curl * (0.3 + 0.7 * open) + 0.05 * (noise(u, v, 13, 13) - 0.5) + grain;
    l = l * (1 - stone) + stone * (0.62 + 0.5 * (pebble.id - 0.93) / 0.07 * 0.5 - 0.5 * pebble.y);
    l *= (1 - 0.62 * crack) * (1 - 0.30 * fine);
    const warm = 0.02 + 0.06 * crack + 0.012 * (plate.id - 0.5);
    return [l * (1 + warm), l, l * (1 - warm)];
  });

  // Tarmac, two and a half metres across: stones of every grey pressed into the black.
  const tar = paint(512, 0.6, (u, v) => {
    const a = cells(u, v, 110, 50); const b = cells(u, v, 230, 60);
    const big = step(0.10, 0.26, a.edge) * (0.25 + 0.75 * a.id * a.id);
    const fine = step(0.05, 0.3, b.edge) * b.id;
    const l = 0.44 + 0.50 * big + 0.16 * fine + 0.06 * (noise(u, v, 14, 11) - 0.5);
    return [l * 1.01, l, l * 0.98];
  });

  // Grass, two and a half metres across: blades laid over each other, each lighter toward its tip.
  const turf = (() => {
    const size = 512;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = 'rgb(104,114,80)';
    ctx.fillRect(0, 0, size, size);
    ctx.lineCap = 'round';
    for (let i = 0; i < 9000; i++) {
      const x = hash(i, 1, 70) * size; const y = hash(i, 2, 70) * size;
      const a = hash(i, 3, 70) * Math.PI * 2; const long = 9 + 15 * hash(i, 4, 70);
      const l = 0.45 + 0.50 * (i / 9000) * (0.55 + 0.45 * hash(i, 5, 70)); const dry = hash(i, 6, 70) > 0.88 ? 1 : 0;
      ctx.strokeStyle = `rgb(${Math.round(255 * l * (0.86 + 0.14 * dry))},${Math.round(255 * l)},${Math.round(255 * l * (0.62 + 0.1 * dry))})`;
      ctx.lineWidth = 1.3 + 0.9 * hash(i, 7, 70);
      const dx = Math.cos(a) * long; const dy = Math.sin(a) * long; const bend = (hash(i, 8, 70) - 0.5) * 0.7;
      for (const ox of [-size, 0, size]) for (const oy of [-size, 0, size]) {
        if (x + ox < -30 || x + ox > size + 30 || y + oy < -30 || y + oy > size + 30) continue;
        ctx.beginPath();
        ctx.moveTo(x + ox, y + oy);
        ctx.quadraticCurveTo(x + ox + dx * 0.5 - dy * bend, y + oy + dy * 0.5 + dx * bend, x + ox + dx, y + oy + dy);
        ctx.stroke();
      }
    }
    return canvas.toDataURL('image/webp', 0.6);
  })();

  // Eight heaped clouds, two across and four down, white with an alpha: looked at from the side, with the
  // sun above and behind whoever looks.
  const clouds = (() => {
    const [wide, high] = [1536, 1024];
    const canvas = document.createElement('canvas');
    canvas.width = wide; canvas.height = high;
    const gl = canvas.getContext('webgl2', { premultipliedAlpha: false, preserveDrawingBuffer: true });
    const compile = (type, text) => {
      const s = gl.createShader(type);
      gl.shaderSource(s, text); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
      return s;
    };
    const program = gl.createProgram();
    gl.attachShader(program, compile(gl.VERTEX_SHADER, `#version 300 es
      void main() { gl_Position = vec4(vec2(gl_VertexID % 2, gl_VertexID / 2) * 4.0 - 1.0, 0.0, 1.0); }`));
    gl.attachShader(program, compile(gl.FRAGMENT_SHADER, `#version 300 es
      precision highp float; precision highp int;
      out vec4 color;
      uniform vec2 u_size; uniform vec2 u_corner; uniform int u_which;
      uint mixed(uvec3 p) { uint h = p.x * 374761393u + p.y * 668265263u + p.z * 2147483647u; h = (h ^ (h >> 13)) * 1274126177u; return h ^ (h >> 16); }
      float luck(ivec3 p) { return float(mixed(uvec3(p + 4096)) & 0xffffffu) / 16777215.0; }
      float noise(vec3 p) {
        ivec3 i = ivec3(floor(p)); vec3 f = fract(p); f = f * f * (3.0 - 2.0 * f);
        vec4 a = vec4(luck(i), luck(i + ivec3(1,0,0)), luck(i + ivec3(0,1,0)), luck(i + ivec3(1,1,0)));
        vec4 b = vec4(luck(i + ivec3(0,0,1)), luck(i + ivec3(1,0,1)), luck(i + ivec3(0,1,1)), luck(i + ivec3(1,1,1)));
        vec4 c = mix(a, b, f.z); vec2 d = mix(c.xy, c.zw, f.y); return mix(d.x, d.y, f.x);
      }
      const mat3 turn = mat3(0.00, 0.80, 0.60, -0.80, 0.36, -0.48, -0.60, -0.48, 0.64);
      float rough(vec3 p) { float s = 0.0, k = 0.5; for (int i = 0; i < 5; i++) { s += k * abs(noise(p) * 2.0 - 1.0); p = turn * p * 2.03 + 7.1; k *= 0.52; } return s; }
      // How far into the cloud a point is. Heaps stand on one flat floor.
      float inside(vec3 p) {
        float tall = 0.55 + 0.45 * luck(ivec3(u_which, 1, 0));
        float d = -1.0;
        for (int i = 0; i < 16; i++) {
          float t = float(i) / 15.0 * 2.0 - 1.0;
          float r = (0.13 + 0.26 * luck(ivec3(u_which, i, 2))) * (1.0 - 0.62 * t * t);
          vec3 at = vec3(t * 1.12 + 0.1 * (luck(ivec3(u_which, i, 3)) - 0.5), 0.10 + tall * 0.42 * luck(ivec3(u_which, i, 4)) * (1.0 - t * t), 0.5 * (luck(ivec3(u_which, i, 5)) - 0.5));
          d = max(d, 1.0 - length((p - at) / vec3(1.25, 1.0, 1.0)) / r);
        }
        float bumps = rough(turn * p * 3.4 + float(u_which) * 9.0);
        return (d + 0.52 - 1.35 * bumps) * smoothstep(-0.04, 0.10, p.y + 0.05 * bumps);
      }
      void main() {
        vec2 q = (gl_FragCoord.xy - u_corner) / u_size;
        vec3 p = vec3((q.x * 2.0 - 1.0) * 1.5, q.y * 1.0 - 0.10, 0.75);
        vec3 sun = normalize(vec3(-0.45, 0.80, 0.42));
        float through = 1.0, light = 0.0;
        for (int i = 0; i < 90; i++) {
          float d = inside(p);
          if (d > 0.0) {
            float dense = min(d * 26.0, 14.0) * (1.5 / 90.0);
            float shade = 0.0; vec3 s = p;
            for (int k = 0; k < 9; k++) { s += sun * 0.035; shade += max(inside(s), 0.0) * 0.035; }
            float lit = 0.72 * exp(-shade * 20.0) + 0.28 * exp(-shade * 3.5);
            float up = clamp(p.y * 1.5 + 0.25, 0.0, 1.0);
            float here = 0.30 + 0.16 * up + 0.58 * lit;
            float stop = exp(-dense * 4.0);
            light += through * (1.0 - stop) * here;
            through *= stop;
            if (through < 0.01) break;
          }
          p.z -= 1.5 / 90.0;
        }
        float alpha = 1.0 - through;
        vec2 rim = min(q, 1.0 - q) * vec2(3.0, 1.0);
        alpha *= smoothstep(0.0, 0.06, min(rim.x, rim.y));
        float l = alpha > 0.002 ? light / max(1.0 - through, 0.002) : 0.85;
        color = vec4(mix(vec3(0.80, 0.90, 1.06), vec3(1.0), smoothstep(0.45, 0.95, l)) * l, alpha);
      }`));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
    gl.useProgram(program);
    gl.enable(gl.SCISSOR_TEST);
    for (let i = 0; i < 8; i++) {
      const [w, h] = [wide / 2, high / 4]; const [x, y] = [(i % 2) * w, high - h - Math.floor(i / 2) * h];
      gl.viewport(x, y, w, h); gl.scissor(x, y, w, h);
      gl.uniform2f(gl.getUniformLocation(program, 'u_size'), w, h);
      gl.uniform2f(gl.getUniformLocation(program, 'u_corner'), x, y);
      gl.uniform1i(gl.getUniformLocation(program, 'u_which'), i);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.finish();
    }
    return canvas.toDataURL('image/webp', 0.75);
  })();
  return { earth, tarmac: tar, turf, clouds };
});
await browser.close();
for (const [name, url] of Object.entries(urls)) {
  const data = Buffer.from(url.slice(url.indexOf(',') + 1), 'base64');
  writeFileSync(new URL(`./${name}.webp`, import.meta.url), data);
  console.log(`${name}.webp ${(data.length / 1024).toFixed(0)} KB`);
}
