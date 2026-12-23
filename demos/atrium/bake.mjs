// Paints the building's light map: node tools/build.mjs atrium && node demos/atrium/bake.mjs
//
// Loads the experience, takes its walls straight from the wasm, and follows sunlight and sky light
// around them for every texel, bounces included. Then it writes light.webp beside this file. Run it
// again after changing plan.blood, shell.blood or the tree. It takes about half a minute on a laptop.
import { readFileSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';

const W = 1024;
const H = 1024;
/** What the brightest texel stands for. The material in game.blood multiplies by the same number. */
const BRIGHTEST = 5;
/** Meshes in the order game.blood makes them: walls, then trunk, leaf and fruit. */
const SHELLS = 6;
const SHADERS = 3;

const SUN = normal([0.42, 0.76, 0.5]);
const SUNLIGHT = [15, 11.6, 8.1];
/** Half the width of the sun, in radians. Wider than the real one, for softer edges. */
const SUN_WIDE = 0.026;

// By the numbers in shell.blood. Linear.
const PAINTS = [
  [0.78, 0.69, 0.57], // plaster
  [0.21, 0.145, 0.105], // floor
  [0.50, 0.40, 0.31], // stone
  [0.78, 0.72, 0.64], // ceiling
  [0.50, 0.085, 0.045], // engine: oxblood
  [0.80, 0.42, 0.07], // frame: ochre
  [0.05, 0.17, 0.36], // workshop: ink blue
  [0.16, 0.30, 0.17], // headsets: sage
  [0.80, 0.70, 0.60], // hello
  [0.66, 0.40, 0.12], // workbench
  [0.045, 0.14, 0.11], // slicer
  [0.035, 0.055, 0.15], // murmuration
  [0.10, 0.06, 0.04], // earth
  [0.17, 0.25, 0.07], // anything that isn't a wall
  [0.40, 0.022, 0.014], // the wall of arches
];
const LEAFY = 13;
/** Rooms are painted brighter than they would be, the way eyes adjust on walking in. */
const INDOORS = 2.5;
/** Where the court ends, across. */
const COURT_X = 6.7;

function normal(v) {
  const n = Math.hypot(...v);
  return v.map((x) => x / n);
}

/** Sky light from a direction: deep blue overhead, pale and warm lower down. */
function sky(y, out) {
  const up = Math.max(y, 0);
  const k = (1 - up) ** 3;
  out[0] = 0.75 + (2.3 - 0.75) * k;
  out[1] = 1.25 + (2.4 - 1.25) * k;
  out[2] = 2.5 + (2.7 - 2.5) * k;
}

// ── The scene ──────────────────────────────────────────────────────────────────────────────────

/** Triangles as 24 floats: three corners of position, normal and map place. */
async function gather() {
  const abi = await import('../../host/abi.js');
  const { Experience } = await import('../../host/core.js');
  const x = await Experience.load(readFileSync(new URL('../../dist/atrium.wasm', import.meta.url)));
  const { input } = x;
  // Stand far back with a narrow view, so that the whole tree is in it.
  input[abi.IN_VIEW_COUNT] = 1;
  input.set([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, -3, -4, 1], abi.IN_VIEWS);
  input.set([0.6, 0, 0, 0, 0, 0.6, 0, 0, 0, 0, -1.0005, -1, 0, 0, -0.1, 0], abi.IN_VIEWS + 16);
  input[abi.IN_HEAD + 6] = 1;
  x.frame();
  const meshes = [];
  const materials = [];
  x.sync({
    setMesh: (id, v, i) => { meshes[id] = { v: v.slice(), i: i.slice() }; },
    setMaterials: (m) => materials.push(m),
  });
  const tris = [];
  const tones = [];
  const add = (mesh, place, tone) => {
    for (let t = 0; t < mesh.i.length; t += 3) {
      for (let k = 0; k < 3; k++) {
        const at = mesh.i[t + k] * abi.VERTEX_STRIDE;
        const p = place(mesh.v[at], mesh.v[at + 1], mesh.v[at + 2]);
        const u = mesh.v[at + 6];
        tris.push(...p, mesh.v[at + 3], mesh.v[at + 4], mesh.v[at + 5], u - Math.floor(u), mesh.v[at + 7]);
      }
      tones.push(tone ?? Math.floor(mesh.v[mesh.i[t] * abi.VERTEX_STRIDE + 6]));
    }
  };
  for (let id = 0; id < SHELLS; id++) add(meshes[id], (...p) => p);
  const walls = tones.length;
  for (let d = 0; d < x.out[abi.OUT_DRAWS]; d++) {
    const [mesh, , first, count] = x.draws.subarray(d * abi.DRAW_STRIDE);
    if (mesh < SHELLS || mesh >= SHELLS + SHADERS) continue;
    for (let n = first; n < first + count; n++) {
      const [px, py, pz, , qx, qy, qz, qw, sx, sy, sz] = x.inst.subarray(n * abi.INSTANCE_STRIDE);
      add(meshes[mesh], (a, b, c) => {
        a *= sx; b *= sy; c *= sz;
        const tx = 2 * (qy * c - qz * b);
        const ty = 2 * (qz * a - qx * c);
        const tz = 2 * (qx * b - qy * a);
        return [px + a + qw * tx + qy * tz - qz * ty, py + b + qw * ty + qz * tx - qx * tz, pz + c + qw * tz + qx * ty - qy * tx];
      }, LEAFY);
    }
  }
  console.log(`${walls} triangles of wall, ${tones.length - walls} of tree`);
  return { tris: shared(Float32Array, tris), tones: shared(Uint8Array, tones), walls };
}

function shared(Type, from) {
  const n = typeof from === 'number' ? from : from.length;
  const out = new Type(new SharedArrayBuffer(n * Type.BYTES_PER_ELEMENT));
  if (typeof from !== 'number') out.set(from);
  return out;
}

/** A tree of boxes: per node its bounds, then either the first child or the first triangle and a count. */
function buildTree(tris) {
  const n = tris.length / 24;
  const order = shared(Uint32Array, Array.from({ length: n }, (_, i) => i));
  const mids = new Float32Array(n * 3);
  for (let t = 0; t < n; t++) for (let c = 0; c < 3; c++) mids[t * 3 + c] = (tris[t * 24 + c] + tris[t * 24 + 8 + c] + tris[t * 24 + 16 + c]) / 3;
  const boxes = [];
  const links = [];
  const split = (from, to) => {
    const id = links.length / 2;
    const box = [1e9, 1e9, 1e9, -1e9, -1e9, -1e9];
    const span = [1e9, 1e9, 1e9, -1e9, -1e9, -1e9];
    for (let i = from; i < to; i++) {
      for (let c = 0; c < 3; c++) {
        for (let k = 0; k < 3; k++) {
          const v = tris[order[i] * 24 + k * 8 + c];
          box[c] = Math.min(box[c], v);
          box[c + 3] = Math.max(box[c + 3], v);
        }
        const m = mids[order[i] * 3 + c];
        span[c] = Math.min(span[c], m);
        span[c + 3] = Math.max(span[c + 3], m);
      }
    }
    boxes.push(...box);
    links.push(from, to - from);
    if (to - from <= 3) return id;
    const wide = [0, 1, 2].map((c) => span[c + 3] - span[c]);
    const axis = wide.indexOf(Math.max(...wide));
    const part = order.subarray(from, to);
    part.set(Array.from(part).sort((a, b) => mids[a * 3 + axis] - mids[b * 3 + axis]));
    const mid = (from + to) >> 1;
    links[id * 2 + 1] = 0;
    split(from, mid);
    links[id * 2] = split(mid, to);
    return id;
  };
  split(0, n);
  return { order, boxes: shared(Float32Array, boxes), links: shared(Uint32Array, links) };
}

/** Gives texels the places on walls that they cover: up to four each, and a normal. */
function coverTexels({ tris, tones, walls }) {
  const spots = shared(Float32Array, W * H * 12);
  const normals = shared(Float32Array, W * H * 3);
  const counts = shared(Uint8Array, W * H);
  const paint = shared(Uint8Array, W * H);
  for (let t = 0; t < walls; t++) {
    const v = (k, c) => tris[t * 24 + k * 8 + c];
    const x = [0, 1, 2].map((k) => v(k, 6) * W);
    const y = [0, 1, 2].map((k) => v(k, 7) * H);
    const area = (x[1] - x[0]) * (y[2] - y[0]) - (x[2] - x[0]) * (y[1] - y[0]);
    if (Math.abs(area) < 1e-9) continue;
    for (let j = Math.floor(Math.min(...y)); j <= Math.max(...y); j++) {
      for (let i = Math.floor(Math.min(...x)); i <= Math.max(...x); i++) {
        const at = j * W + i;
        for (let s = 0; s < 16; s++) {
          const px = i + ((s & 3) + 0.5) / 4;
          const py = j + ((s >> 2) + 0.5) / 4;
          const b = ((px - x[0]) * (y[2] - y[0]) - (x[2] - x[0]) * (py - y[0])) / area;
          const c = ((x[1] - x[0]) * (py - y[0]) - (px - x[0]) * (y[1] - y[0])) / area;
          if (b < 0 || c < 0 || b + c > 1) continue;
          const slot = counts[at] < 4 ? counts[at]++ : (s * 7 + i) % 11;
          if (slot > 3) continue;
          for (let k = 0; k < 3; k++) {
            spots[at * 12 + slot * 3 + k] = v(0, k) * (1 - b - c) + v(1, k) * b + v(2, k) * c;
            normals[at * 3 + k] = v(0, 3 + k) * (1 - b - c) + v(1, 3 + k) * b + v(2, 3 + k) * c;
          }
          paint[at] = tones[t];
        }
      }
    }
  }
  return { spots, normals, counts, paint };
}

// ── Rays ───────────────────────────────────────────────────────────────────────────────────────

const stack = new Uint32Array(64);
const hit = { t: 0, tri: -1, u: 0, v: 0 };

/** The nearest triangle along a ray, or any at all when `any` is set. */
function trace(s, ox, oy, oz, dx, dy, dz, any) {
  const { tris, order, boxes, links } = s;
  const ix = 1 / dx;
  const iy = 1 / dy;
  const iz = 1 / dz;
  let best = 1e9;
  hit.tri = -1;
  let top = 1;
  stack[0] = 0;
  while (top) {
    let id = stack[--top];
    for (;;) {
      const b = id * 6;
      const x0 = (boxes[b] - ox) * ix;
      const x1 = (boxes[b + 3] - ox) * ix;
      const y0 = (boxes[b + 1] - oy) * iy;
      const y1 = (boxes[b + 4] - oy) * iy;
      const z0 = (boxes[b + 2] - oz) * iz;
      const z1 = (boxes[b + 5] - oz) * iz;
      const near = Math.max(Math.min(x0, x1), Math.min(y0, y1), Math.min(z0, z1), 0);
      const far = Math.min(Math.max(x0, x1), Math.max(y0, y1), Math.max(z0, z1), best);
      if (near > far * 1.00001) break;
      const count = links[id * 2 + 1];
      if (!count) {
        stack[top++] = links[id * 2];
        id++;
        continue;
      }
      for (let i = links[id * 2]; i < links[id * 2] + count; i++) {
        const t = order[i] * 24;
        const ax = tris[t]; const ay = tris[t + 1]; const az = tris[t + 2];
        const e1x = tris[t + 8] - ax; const e1y = tris[t + 9] - ay; const e1z = tris[t + 10] - az;
        const e2x = tris[t + 16] - ax; const e2y = tris[t + 17] - ay; const e2z = tris[t + 18] - az;
        const px = dy * e2z - dz * e2y; const py = dz * e2x - dx * e2z; const pz = dx * e2y - dy * e2x;
        const det = e1x * px + e1y * py + e1z * pz;
        if (det > -1e-12 && det < 1e-12) continue;
        const inv = 1 / det;
        const tx = ox - ax; const ty = oy - ay; const tz = oz - az;
        const u = (tx * px + ty * py + tz * pz) * inv;
        if (u < 0 || u > 1) continue;
        const qx = ty * e1z - tz * e1y; const qy = tz * e1x - tx * e1z; const qz = tx * e1y - ty * e1x;
        const v = (dx * qx + dy * qy + dz * qz) * inv;
        if (v < 0 || u + v > 1) continue;
        const d = (e2x * qx + e2y * qy + e2z * qz) * inv;
        if (d < 1e-4 || d >= best) continue;
        if (any) return true;
        best = d;
        hit.tri = order[i]; hit.u = u; hit.v = v; hit.t = d;
        // From behind, a wall is just dark.
        hit.back = det < 0;
      }
      break;
    }
  }
  return hit.tri >= 0;
}

const fract = (x) => x - Math.floor(x);

/** Two axes across a direction. */
function across(n, a, b) {
  const s = n[2] >= 0 ? 1 : -1;
  const k = -1 / (s + n[2]);
  const m = n[0] * n[1] * k;
  a[0] = 1 + s * n[0] * n[0] * k; a[1] = s * m; a[2] = -s * n[0];
  b[0] = m; b[1] = s + n[1] * n[1] * k; b[2] = -n[1];
}

/** Sunlight on each texel of some rows, before paint. */
function sunPass(s, from, to) {
  const { spots, normals, counts, sun } = s;
  const a = [0, 0, 0];
  const b = [0, 0, 0];
  across(SUN, a, b);
  const rays = 24;
  for (let at = from * W; at < to * W; at++) {
    if (!counts[at]) continue;
    const n = normals.subarray(at * 3, at * 3 + 3);
    const facing = n[0] * SUN[0] + n[1] * SUN[1] + n[2] * SUN[2];
    if (facing <= 0) continue;
    const spin = fract(at * 0.754877 + (at >> 10) * 0.569840);
    let lit = 0;
    for (let i = 0; i < rays; i++) {
      const r = SUN_WIDE * Math.sqrt((i + 0.5) / rays);
      const w = (i * 0.618034 + spin) * 6.283185;
      const c = Math.cos(w) * r;
      const d = Math.sin(w) * r;
      const p = at * 12 + (i % counts[at]) * 3;
      if (!trace(s, spots[p] + n[0] * 0.002, spots[p + 1] + n[1] * 0.002, spots[p + 2] + n[2] * 0.002,
        SUN[0] + a[0] * c + b[0] * d, SUN[1] + a[1] * c + b[1] * d, SUN[2] + a[2] * c + b[2] * d, true)) lit++;
    }
    sun[at] = (facing * lit) / rays;
  }
}

/** Light arriving from the sky and from other walls, as they were lit last time. */
function skyPass(s, from, to, rays) {
  const { tris, tones, walls, spots, normals, counts, glow, sent } = s;
  const a = [0, 0, 0];
  const b = [0, 0, 0];
  const c = [0, 0, 0];
  for (let at = from * W; at < to * W; at++) {
    if (!counts[at]) continue;
    const n = normals.subarray(at * 3, at * 3 + 3);
    across(n, a, b);
    const spinA = fract(at * 0.754877 + (at >> 10) * 0.569840);
    const spinB = fract(at * 0.569840 + (at >> 10) * 0.754877 + 0.37);
    let red = 0;
    let green = 0;
    let blue = 0;
    for (let i = 0; i < rays; i++) {
      const u = fract(i * 0.7548776662 + spinA);
      const w = fract(i * 0.5698402910 + spinB) * 6.283185;
      const r = Math.sqrt(u);
      const up = Math.sqrt(1 - u);
      const p = Math.cos(w) * r;
      const q = Math.sin(w) * r;
      const dx = a[0] * p + b[0] * q + n[0] * up;
      const dy = a[1] * p + b[1] * q + n[1] * up;
      const dz = a[2] * p + b[2] * q + n[2] * up;
      const o = at * 12 + (i % counts[at]) * 3;
      if (!trace(s, spots[o] + n[0] * 0.002, spots[o + 1] + n[1] * 0.002, spots[o + 2] + n[2] * 0.002, dx, dy, dz, false)) {
        sky(dy, c);
        red += c[0]; green += c[1]; blue += c[2];
        continue;
      }
      if (hit.tri >= walls) {
        // Leaves let some sun through, so they are never dark.
        const k = 0.9;
        red += PAINTS[LEAFY][0] * k * 2; green += PAINTS[LEAFY][1] * k * 2; blue += PAINTS[LEAFY][2] * k * 2;
        continue;
      }
      if (hit.back) continue;
      const t = hit.tri * 24;
      const m = 1 - hit.u - hit.v;
      const x = Math.floor((tris[t + 6] * m + tris[t + 14] * hit.u + tris[t + 22] * hit.v) * W);
      const y = Math.floor((tris[t + 7] * m + tris[t + 15] * hit.u + tris[t + 23] * hit.v) * H);
      const from3 = (y * W + x) * 3;
      red += sent[from3]; green += sent[from3 + 1]; blue += sent[from3 + 2];
    }
    glow[at * 3] = red / rays; glow[at * 3 + 1] = green / rays; glow[at * 3 + 2] = blue / rays;
  }
}

if (!isMainThread) {
  const s = workerData;
  parentPort.on('message', ({ pass, from, to, rays }) => {
    if (pass === 'sun') sunPass(s, from, to);
    else skyPass(s, from, to, rays);
    parentPort.postMessage(0);
  });
}

// ── Painting ───────────────────────────────────────────────────────────────────────────────────

const mix = (a, b, t) => a + (b - a) * t;
const hash = (x, y, z) => {
  let h = Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(z | 0, 2147483647 - 1640531527);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};
function noise(x, y, z) {
  const i = Math.floor(x); const j = Math.floor(y); const k = Math.floor(z);
  const s = (v) => v * v * (3 - 2 * v);
  const u = s(x - i); const v = s(y - j); const w = s(z - k);
  const at = (a, b, c) => hash(i + a, j + b, k + c);
  return mix(
    mix(mix(at(0, 0, 0), at(1, 0, 0), u), mix(at(0, 1, 0), at(1, 1, 0), u), v),
    mix(mix(at(0, 0, 1), at(1, 0, 1), u), mix(at(0, 1, 1), at(1, 1, 1), u), v), w,
  ) * 2 - 1;
}

/** How a surface's colour varies from place to place: flagstones on the floor, a trowel on the walls. */
function grain(tone, x, y, z) {
  const soft = noise(x * 1.3, y * 1.3, z * 1.3) * 0.6 + noise(x * 4.1, y * 4.1, z * 4.1) * 0.4;
  if (tone !== 1) return 1 + soft * (tone === 2 ? 0.06 : 0.035);
  const row = Math.floor(z / 0.9);
  const shift = (row & 1) * 0.6;
  const gx = Math.abs(fract((x + shift) / 1.2) - 0.5) * 1.2;
  const gz = Math.abs(fract(z / 0.9) - 0.5) * 0.9;
  const joint = Math.max(gx - 0.6, gz - 0.45) > -0.012 ? 0.62 : 1;
  const flag = hash(Math.floor((x + shift) / 1.2), row, 7) - 0.5;
  return joint * (1 + flag * 0.34 + soft * 0.06);
}

/** Averages light with neighbours on the same surface, which hides the last of the noise. */
/** Averages neighbours on the same wall. `values` holds `n` numbers a texel. */
function smooth({ glow, normals, spots, counts }, wide, values = glow, n = 3) {
  const reach = Math.ceil(wide);
  const out = new Float32Array(values.length);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const at = y * W + x;
      if (!counts[at]) continue;
      let sum = 0;
      for (let j = Math.max(y - reach, 0); j <= Math.min(y + reach, H - 1); j++) {
        for (let i = Math.max(x - reach, 0); i <= Math.min(x + reach, W - 1); i++) {
          const o = j * W + i;
          if (!counts[o]) continue;
          const d = Math.hypot(spots[at * 12] - spots[o * 12], spots[at * 12 + 1] - spots[o * 12 + 1], spots[at * 12 + 2] - spots[o * 12 + 2]);
          const turn = normals[at * 3] * normals[o * 3] + normals[at * 3 + 1] * normals[o * 3 + 1] + normals[at * 3 + 2] * normals[o * 3 + 2];
          if (d > 0.4 || turn < 0.9) continue;
          const k = Math.exp(-((i - x) ** 2 + (j - y) ** 2) / (wide * wide * 0.6));
          sum += k;
          for (let c = 0; c < n; c++) out[at * n + c] += values[o * n + c] * k;
        }
      }
      for (let c = 0; c < n; c++) out[at * n + c] /= sum;
    }
  }
  values.set(out);
}

async function bake() {
  const began = performance.now();
  const say = (what) => console.log(`${((performance.now() - began) / 1000).toFixed(1).padStart(5)} s  ${what}`);
  const scene = await gather();
  const tree = buildTree(scene.tris);
  const texels = coverTexels(scene);
  const sun = shared(Float32Array, W * H);
  const glow = shared(Float32Array, W * H * 3);
  const sent = shared(Float32Array, W * H * 3);
  const s = { ...scene, ...tree, ...texels, sun, glow, sent };
  const workers = Array.from({ length: availableParallelism() }, () => new Worker(fileURLToPath(import.meta.url), { workerData: s }));
  const all = (pass, rays) => {
    let next = 0;
    return Promise.all(workers.map((w) => new Promise((done) => {
      const more = () => {
        if (next >= H) {
          w.off('message', more);
          return done();
        }
        w.postMessage({ pass, rays, from: next, to: Math.min(next += 8, H) });
      };
      w.on('message', more);
      more();
    })));
  };
  const reflect = () => {
    for (let at = 0; at < W * H; at++) {
      if (!s.counts[at]) continue;
      // Averaged over the texel, or a joint narrower than one breaks up into dashes.
      let g = 0;
      for (let k = 0; k < s.counts[at]; k++) g += grain(s.paint[at], ...s.spots.subarray(at * 12 + k * 3, at * 12 + k * 3 + 3));
      g /= s.counts[at];
      for (let c = 0; c < 3; c++) {
        sent[at * 3 + c] = PAINTS[s.paint[at]][c] * g * ((SUNLIGHT[c] * sun[at]) / Math.PI + glow[at * 3 + c]);
      }
    }
  };
  await all('sun');
  // A shadow's edge narrower than two texels would show as steps.
  smooth(s, 1.5, sun, 1);
  say('sun');
  reflect();
  for (let bounce = 0; bounce < 4; bounce++) {
    await all('sky', bounce < 3 ? 48 : 600);
    if (bounce < 3) smooth(s, 2);
    say(`bounce ${bounce + 1}`);
    if (bounce < 3) reflect();
  }
  smooth(s, 2);
  reflect();
  await Promise.all(workers.map((w) => w.terminate()));

  const pixels = new Uint8ClampedArray(W * H * 4);
  const filled = new Uint8Array(W * H);
  for (let at = 0; at < W * H; at++) {
    if (!s.counts[at]) continue;
    filled[at] = 1;
    const gain = Math.abs(s.spots[at * 12]) > COURT_X ? INDOORS : 1;
    for (let c = 0; c < 3; c++) {
      const v = shoulder((sent[at * 3 + c] * gain) / BRIGHTEST);
      pixels[at * 4 + c] = (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055) * 255;
    }
    pixels[at * 4 + 3] = 255;
  }
  spread(pixels, filled);
  await save(pixels);
  say('saved');
}

/** Leaves most light alone and bends the brightest, so a sunlit patch keeps its colour. */
const shoulder = (v) => (v < 0.5 ? v : 0.5 + 0.5 * (1 - Math.exp((0.5 - v) / 0.5)));

/** Grows every rectangle into the gaps, so that filtering at an edge finds its own colour. */
function spread(pixels, filled) {
  for (let round = 0; round < 24; round++) {
    const was = filled.slice();
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const at = y * W + x;
        if (was[at]) continue;
        let n = 0;
        const sum = [0, 0, 0];
        for (const [i, j] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
          const o = (y + j) * W + x + i;
          if (x + i < 0 || x + i >= W || y + j < 0 || y + j >= H || !was[o]) continue;
          n++;
          for (let c = 0; c < 3; c++) sum[c] += pixels[o * 4 + c];
        }
        if (!n) continue;
        filled[at] = 1;
        for (let c = 0; c < 3; c++) pixels[at * 4 + c] = sum[c] / n;
        pixels[at * 4 + 3] = 255;
      }
    }
  }
  for (let at = 3; at < pixels.length; at += 4) pixels[at] = 255;
}

/** Chrome is already needed for the tests, and at full quality it writes WebP without loss. */
async function save(pixels) {
  const { chromium } = await import('playwright-core');
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const page = await browser.newPage();
  const url = await page.evaluate(async ({ data, w, h }) => {
    const bytes = Uint8ClampedArray.from(atob(data), (c) => c.charCodeAt(0));
    const canvas = Object.assign(document.createElement('canvas'), { width: w, height: h });
    canvas.getContext('2d').putImageData(new ImageData(bytes, w, h), 0, 0);
    return canvas.toDataURL('image/webp', 1);
  }, { data: Buffer.from(pixels.buffer).toString('base64'), w: W, h: H });
  await browser.close();
  const file = Buffer.from(url.slice(url.indexOf(',') + 1), 'base64');
  writeFileSync(new URL('./light.webp', import.meta.url), file);
  console.log(`light.webp: ${(file.length / 1024).toFixed(0)} KB`);
}

if (isMainThread) await bake();
