// Paints the building's pictures: node tools/build.mjs atrium && node demos/atrium/bake.mjs [--quick]
//
// Loads the experience, takes its walls, window, lamps and tree straight from the wasm, and follows
// light around them for every texel, bounces included. Then it looks round from the middle of the court
// and of a room, for polished stone to mirror. Run it again after changing plan.blood, shell.blood,
// light.blood or the tree. It takes about a minute on a laptop.
//
// court.webp and rooms.webp hold light on the left and the view on the right. Both are coded so that
// bright light keeps its colour: see SHADE_STONE in engine/abi/abi.blood.
import { readFileSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { NOISE_SIZE, noisePixels } from '../../host/noise.js';

const QUICK = process.argv.includes('--quick');
const W = 1024;
/** The court's map, then the rooms' map below it. */
const SIDE = 1024;
const H = SIDE * 2;

// Meshes in the order game.blood makes them: seven stones for the court and each room, then for the
// ceiling of each.
const TONES = 7;
const ZONES = 5;
const SHELLS = TONES * ZONES * 2;
const [PANE, BOWL, TRUNK, SPRIG] = [SHELLS, SHELLS + 1, SHELLS + 2, SHELLS + 3];

/** Towards the sun, low in the north-west. light.blood has the way back. */
const SUN = normal([-0.855, 0.375, -0.358]);
const SUNLIGHT = [46, 21, 8.6];
/** Half the width of the sun, in radians. Wider than the real one, for softer edges. */
const SUN_WIDE = 0.022;
/** What comes out of the window and the lamps. */
const WINDOW = [4.4, 1.35, 0.24];
/** The room takes more light from it than it seems to give, as a photographer would arrange. */
const WINDOW_GAIN = 2.7;
const LAMP = [64, 29, 11];
/** The lamp over a small world, beside those. */
const NICHE_LAMP = 1.6;
const LAMP_R = 0.13;
const INDOORS = 9;

// Stone by the numbers in shell.blood, with the colours in stone.blood: ground, veins, metres to a
// repeat, a slab's size, how polished, metal.
const STONES = [
  { ground: [0.185, 0.012, 0.013], vein: [0.48, 0.20, 0.14], repeat: 2.6, slab: [1.4, 1.81], rough: 0.34 },
  { ground: [0.013, 0.009, 0.010], vein: [0.055, 0.032, 0.022], repeat: 3.1, slab: [1.2, 1.2], rough: 0.07 },
  { ground: [0.68, 0.55, 0.41], vein: [0.42, 0.28, 0.18], repeat: 2.9, rough: 0.38 },
  { ground: [0.135, 0.030, 0.022], vein: [0.17, 0.045, 0.030], repeat: 4.6, rough: 0.8 },
  { ground: [0.45, 0.27, 0.10], vein: [0.4, 0.22, 0.08], repeat: 1.1, rough: 0.26 },
  { ground: [0.075, 0.011, 0.012], vein: [0.10, 0.018, 0.016], repeat: 2.6, slab: [900, 900], rough: 0.55 },
  { ground: [0.68, 0.55, 0.41], vein: [0.42, 0.28, 0.18], repeat: 2.9, rough: 0.38 },
];
/** Averages, for light that bounces. */
const PAINTS = STONES.map(({ ground, vein }) => ground.map((g, c) => g * 0.86 + (vein[c] - g * 0.86) * 0.13));
/** What isn't a wall. */
const [LEAFY, GLOW_PANE, GLOW_BOWL, WATER] = [10, 11, 12, 13];
const LEAF_LIGHT = [0.30, 0.024, 0.016];

/** The boxes that mirrors follow rays to, as in stone.blood: the court, and the room that is painted. */
const ROOMS = [
  { mid: [0, 4.9, -4.1] },
  { mid: [-6.9 - 2.8, 1.8, 3.1] },
];
const POOL = { half: 2.05, end: -1.5, north: -14.6, y: 0.07 };

function normal(v) {
  const n = Math.hypot(...v);
  return v.map((x) => x / n);
}

/** Dusk, as in game.blood. */
function sky(y, out) {
  const up = 1 - Math.max(y, 0);
  const k = up * up * up;
  out[0] = 0.05 + (0.52 - 0.05) * k;
  out[1] = 0.07 + (0.44 - 0.07) * k;
  out[2] = 0.22 + (0.66 - 0.22) * k;
}

// ── The scene ──────────────────────────────────────────────────────────────────────────────────

/** Triangles as 24 floats: three corners of position, normal and map place in texels. */
async function gather() {
  const abi = await import('../../host/abi.js');
  const { Experience } = await import('../../host/core.js');
  const x = await Experience.load(readFileSync(new URL('../../dist/atrium.wasm', import.meta.url)));
  const { input } = x;
  // Stand far back with a narrow view, so that the whole hall is in it.
  input[abi.IN_VIEW_COUNT] = 1;
  input.set([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, -3, -4, 1], abi.IN_VIEWS);
  input.set([0.6, 0, 0, 0, 0, 0.6, 0, 0, 0, 0, -1.0005, -1, 0, 0, -0.1, 0], abi.IN_VIEWS + 16);
  input[abi.IN_HEAD + 6] = 1;
  x.frame();
  const meshes = [];
  x.sync({ setMesh: (id, v, i) => { meshes[id] = { v: v.slice(), i: i.slice() }; }, setMaterials() {} });
  const tris = [];
  const tones = [];
  const add = (mesh, place, tone, down = 0) => {
    for (let t = 0; t < mesh.i.length; t += 3) {
      for (let k = 0; k < 3; k++) {
        const at = mesh.i[t + k] * abi.VERTEX_STRIDE;
        const p = place(mesh.v[at], mesh.v[at + 1], mesh.v[at + 2]);
        tris.push(...p, mesh.v[at + 3], mesh.v[at + 4], mesh.v[at + 5], mesh.v[at + 6] * W * 2, mesh.v[at + 7] * SIDE + down);
      }
      tones.push(tone);
    }
  };
  for (let id = 0; id < SHELLS; id++) {
    if (!meshes[id]?.i.length) continue;
    add(meshes[id], (...p) => p, id % TONES, Math.floor(id / TONES) % ZONES === 0 ? 0 : SIDE);
  }
  const walls = tones.length;
  const panes = [];
  const bowls = [];
  for (let d = 0; d < x.out[abi.OUT_DRAWS]; d++) {
    const [mesh, , first, count] = x.draws.subarray(d * abi.DRAW_STRIDE);
    if (mesh < SHELLS || mesh > SPRIG) continue;
    for (let n = first; n < first + count; n++) {
      const [px, py, pz, , qx, qy, qz, qw, sx, sy, sz] = x.inst.subarray(n * abi.INSTANCE_STRIDE);
      // What stands on its head is a reflection.
      if (sy < 0) continue;
      if (mesh === PANE) panes.push({ at: [px, py, pz], w: sx, h: sy });
      if (mesh === BOWL) bowls.push([px, py + 0.03, pz, sx < 0.9 ? NICHE_LAMP : 1]);
      add(meshes[mesh], (a, b, c) => {
        a *= sx; b *= sy; c *= sz;
        const tx = 2 * (qy * c - qz * b);
        const ty = 2 * (qz * a - qx * c);
        const tz = 2 * (qx * b - qy * a);
        return [px + a + qw * tx + qy * tz - qz * ty, py + b + qw * ty + qz * tx - qx * tz, pz + c + qw * tz + qx * ty - qy * tx];
      }, mesh === PANE ? GLOW_PANE : mesh === BOWL ? GLOW_BOWL : LEAFY);
    }
  }
  // The water, so that light doesn't fall through the floor.
  const { half, end, north, y } = POOL;
  const flat = (...p) => { tris.push(...p.flatMap(([a, c]) => [a, y, c, 0, 1, 0, 0, 0])); tones.push(WATER); };
  flat([-half, north], [-half, end], [half, end]);
  flat([-half, north], [half, end], [half, north]);
  for (let i = 0; i < 16; i++) {
    const at = (k) => [Math.cos((k * Math.PI) / 16) * half, end + Math.sin((k * Math.PI) / 16) * half];
    flat([0, end], at(i + 1), at(i));
  }
  console.log(`${walls} triangles of wall, ${tones.length - walls} of the rest, ${panes.length} panes, ${bowls.length} lamps`);
  return { tris: shared(Float32Array, tris), tones: shared(Uint8Array, tones), walls, panes, bowls };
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
    const x = [0, 1, 2].map((k) => v(k, 6));
    const y = [0, 1, 2].map((k) => v(k, 7));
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

/** The nearest triangle along a ray, or with `within`, whether there is any closer than that. */
function trace(s, ox, oy, oz, dx, dy, dz, within) {
  const { tris, order, boxes, links } = s;
  const ix = 1 / dx;
  const iy = 1 / dy;
  const iz = 1 / dz;
  let best = within || 1e9;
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
        if (within) return true;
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

/** Light that comes straight from the sun, the window and the lamps. */
function directPass(s, from, to) {
  const { spots, normals, counts, sun, direct, panes, bowls } = s;
  const a = [0, 0, 0];
  const b = [0, 0, 0];
  across(SUN, a, b);
  const rays = QUICK ? 8 : 24;
  const each = QUICK ? 1 : 2;
  const area = panes.length ? panes[0].w * panes[0].h : 0;
  for (let at = from * W; at < to * W; at++) {
    if (!counts[at]) continue;
    const n = normals.subarray(at * 3, at * 3 + 3);
    const spin = fract(at * 0.754877 + (at >> 10) * 0.569840);
    const turn = fract(at * 0.569840 + (at >> 10) * 0.754877);
    const facing = n[0] * SUN[0] + n[1] * SUN[1] + n[2] * SUN[2];
    if (facing > 0) {
      let lit = 0;
      for (let i = 0; i < rays; i++) {
        const r = SUN_WIDE * Math.sqrt((i + 0.5) / rays);
        const w = (i * 0.618034 + spin) * 6.283185;
        const c = Math.cos(w) * r;
        const d = Math.sin(w) * r;
        const p = at * 12 + (i % counts[at]) * 3;
        if (!trace(s, spots[p] + n[0] * 0.002, spots[p + 1] + n[1] * 0.002, spots[p + 2] + n[2] * 0.002,
          SUN[0] + a[0] * c + b[0] * d, SUN[1] + a[1] * c + b[1] * d, SUN[2] + a[2] * c + b[2] * d, 1e9)) lit++;
      }
      sun[at] = (facing * lit) / rays;
    }
    let red = 0;
    let green = 0;
    let blue = 0;
    const p = at * 12;
    const x = spots[p] + n[0] * 0.004;
    const y = spots[p + 1] + n[1] * 0.004;
    const z = spots[p + 2] + n[2] * 0.004;
    if (Math.abs(x) < 7 || z < -14) {
      for (let i = QUICK ? at % 5 : 0; i < panes.length * each; i += QUICK ? 5 : 1) {
        const pane = panes[i % panes.length];
        const dx = pane.at[0] + (fract(spin + i * 0.7548777) - 0.5) * pane.w - x;
        const dy = pane.at[1] + (fract(turn + i * 0.5698403) - 0.5) * pane.h - y;
        const dz = pane.at[2] - z;
        const d2 = dx * dx + dy * dy + dz * dz;
        const up = n[0] * dx + n[1] * dy + n[2] * dz;
        if (up <= 0 || dz >= 0) continue;
        const share = (up * -dz * area) / (d2 * d2 * Math.PI * each) * (QUICK ? 5 : 1);
        if (share < 1e-6 || trace(s, x, y, z, dx, dy, dz, 0.995)) continue;
        red += WINDOW[0] * share * WINDOW_GAIN; green += WINDOW[1] * share * WINDOW_GAIN; blue += WINDOW[2] * share * WINDOW_GAIN;
      }
    }
    for (let i = 0; i < bowls.length; i++) {
      const o = bowls[i];
      if ((o[0] - x) ** 2 + (o[1] - y) ** 2 + (o[2] - z) ** 2 > 90) continue;
      for (let k = 0; k < each * 2; k++) {
        const w = (k / (each * 2) + spin) * 6.283185;
        const dx = o[0] + Math.cos(w) * LAMP_R * 0.7 - x;
        const dy = o[1] + (turn - 0.3) * LAMP_R * 0.8 - y;
        const dz = o[2] + Math.sin(w) * LAMP_R * 0.7 - z;
        const d2 = dx * dx + dy * dy + dz * dz;
        const d = Math.sqrt(d2);
        const up = (n[0] * dx + n[1] * dy + n[2] * dz) / d;
        // A little gets round a corner, because a lamp isn't a point.
        if (up <= -0.1) continue;
        if (trace(s, x, y, z, dx, dy, dz, 1 - Math.min(LAMP_R * 1.8 / d, 0.9))) continue;
        const share = o[3] * (Math.max(up + 0.1, 0) / 1.1) * (LAMP_R * LAMP_R) / (d2 + LAMP_R * LAMP_R) / (each * 2);
        red += LAMP[0] * share; green += LAMP[1] * share; blue += LAMP[2] * share;
      }
    }
    direct[at * 3] = red; direct[at * 3 + 1] = green; direct[at * 3 + 2] = blue;
  }
}

/** Light arriving from the sky and from other walls, as they were lit last time. */
function skyPass(s, from, to, rays) {
  const { spots, normals, counts, glow } = s;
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
      if (!trace(s, spots[o] + n[0] * 0.002, spots[o + 1] + n[1] * 0.002, spots[o + 2] + n[2] * 0.002, dx, dy, dz, 0)) {
        sky(dy, c);
        // The rooms have only a slot for it, and eyes adjust when one walks in.
        if (at >= W * SIDE) for (let q = 0; q < 3; q++) c[q] *= INDOORS;
      } else {
        sent(s, c);
      }
      red += c[0]; green += c[1]; blue += c[2];
    }
    glow[at * 3] = red / rays; glow[at * 3 + 1] = green / rays; glow[at * 3 + 2] = blue / rays;
  }
}

/** What the thing that was hit gives off towards a wall. Window and lamps are counted elsewhere. */
function sent(s, out) {
  const tone = s.tones[hit.tri];
  out[0] = out[1] = out[2] = 0;
  if (tone === LEAFY) {
    for (let c = 0; c < 3; c++) out[c] = LEAF_LIGHT[c];
  } else if (tone === WATER) {
    out[0] = 0.02;
  } else if (hit.tri < s.walls && !hit.back) {
    lightAt(s, out);
    for (let c = 0; c < 3; c++) out[c] *= PAINTS[tone][c];
  }
}

/** The light on the place that was hit. */
function lightAt({ tris, light }, out) {
  const t = hit.tri * 24;
  const m = 1 - hit.u - hit.v;
  const x = Math.floor(tris[t + 6] * m + tris[t + 14] * hit.u + tris[t + 22] * hit.v);
  const y = Math.floor(tris[t + 7] * m + tris[t + 15] * hit.u + tris[t + 23] * hit.v);
  const from = (y * W + x) * 3;
  for (let c = 0; c < 3; c++) out[c] = light[from + c];
}

// ── What a mirror sees ─────────────────────────────────────────────────────────────────────────

const pattern = isMainThread ? null : noisePixels();

/** One channel of the pattern at a place, blended between texels. */
function grain(x, y, channel) {
  x = fract(x) * NOISE_SIZE - 0.5;
  y = fract(y) * NOISE_SIZE - 0.5;
  const i = Math.floor(x);
  const j = Math.floor(y);
  const u = x - i;
  const v = y - j;
  const at = (a, b) => pattern[(((j + b) & (NOISE_SIZE - 1)) * NOISE_SIZE + ((i + a) & (NOISE_SIZE - 1))) * 4 + channel] / 255;
  return (at(0, 0) * (1 - u) + at(1, 0) * u) * (1 - v) + (at(0, 1) * (1 - u) + at(1, 1) * u) * v;
}

const step = (a, b, x) => {
  const t = Math.min(Math.max((x - a) / (b - a), 0), 1);
  return t * t * (3 - 2 * t);
};

/** The colour of a stone at a place, as `stone` in host/gl/surfaces.js works it out. */
function stoneAt(tone, x, y, z, n, out) {
  const { ground, vein, repeat, slab } = STONES[tone];
  let sx = 0;
  let sy = 0;
  let joint = 0;
  let flat = [x + 0.5 * y - 0.5 * z, 0.866 * (y + z)];
  if (slab) {
    const [px, py] = Math.abs(n[1]) > Math.max(Math.abs(n[0]), Math.abs(n[2])) ? [x, z] : Math.abs(n[0]) > Math.abs(n[2]) ? [z, y] : [x, y];
    flat = [px, py];
    const ix = Math.floor(px / slab[0]);
    const iy = Math.floor(py / slab[1]);
    joint = Math.min(0.5 - Math.abs(px / slab[0] - ix - 0.5), 1) * slab[0] < 0.006 || (0.5 - Math.abs(py / slab[1] - iy - 0.5)) * slab[1] < 0.006 ? 0.5 : 0;
    sx = fract(ix * 0.618 + iy * 0.137);
    sy = fract(iy * 0.325 + ix * 0.719);
  }
  const qx = flat[0] / repeat + sx;
  const qy = flat[1] / repeat + sy;
  const fineX = qy * 2.63 + 0.31;
  const fineY = qx * 2.63 + 0.31;
  const wideG = grain(qx, qy, 1);
  const fineG = grain(fineX, fineY, 1);
  const cloud = wideG * 0.7 + fineG * 0.3;
  const crack = 1 - step(0, 0.075, grain(qx, qy, 0) * (0.55 + 0.9 * fineG));
  const hair = 1 - step(0, 0.08, grain(fineX, fineY, 0));
  const stain = 1 - step(0, 0.42, grain(qx, qy, 0));
  const v = Math.min(crack * (0.12 + 0.88 * step(0.38, 0.66, fineG)) + stain * stain * 0.22 + hair * 0.3 * step(0.5, 0.75, wideG), 1);
  const k = 1.35 + (0.42 - 1.35) * step(0.25, 0.78, cloud);
  for (let c = 0; c < 3; c++) out[c] = (ground[c] * k + (vein[c] - ground[c] * k) * v) * (1 - 0.8 * joint);
}

/** What comes along a ray. Polished things mirror once more, so that the floor isn't a black hole. */
function radiance(s, ox, oy, oz, dx, dy, dz, again, out) {
  if (!trace(s, ox, oy, oz, dx, dy, dz, 0)) return sky(dy, out);
  const { tri, u, v, t } = hit;
  const tone = s.tones[tri];
  if (tone === GLOW_PANE || tone === GLOW_BOWL) {
    // Panes differ, as they do in light.blood.
    const k = tone === GLOW_PANE ? 0.7 + 0.6 * fract(Math.sin(Math.floor(tri / 2) * 12.9898) * 43758.5453) : 1;
    const from = tone === GLOW_PANE ? WINDOW : [5, 2.2, 0.8];
    for (let c = 0; c < 3; c++) out[c] = from[c] * k;
    return undefined;
  }
  // The tree is too near the middle: on a box it would be painted across the walls behind it.
  if (tone === LEAFY) return radiance(s, ox + dx * (t + 0.001), oy + dy * (t + 0.001), oz + dz * (t + 0.001), dx, dy, dz, again, out);
  if (tone !== WATER && hit.back) {
    out[0] = out[1] = out[2] = 0;
    return undefined;
  }
  const x = ox + dx * t;
  const y = oy + dy * t;
  const z = oz + dz * t;
  const at = tri * 24;
  const m = 1 - u - v;
  const n = [0, 1, 2].map((c) => s.tris[at + 3 + c] * m + s.tris[at + 11 + c] * u + s.tris[at + 19 + c] * v);
  const facing = Math.abs(n[0] * dx + n[1] * dy + n[2] * dz);
  let gloss = 0.03;
  if (tone === WATER) {
    out[0] = 0.05; out[1] = 0.002; out[2] = 0.002;
    gloss = 0.05 + 0.8 * (1 - facing) ** 3;
  } else {
    const light = [0, 0, 0];
    lightAt(s, light);
    stoneAt(tone, x, y, z, n, out);
    for (let c = 0; c < 3; c++) out[c] *= light[c];
    gloss = (0.045 + 0.955 * (1 - facing) ** 5) * (1 - STONES[tone].rough) ** 2;
  }
  if (!again || gloss < 0.02) return undefined;
  const back = 2 * (n[0] * dx + n[1] * dy + n[2] * dz);
  const seen = [0, 0, 0];
  radiance(s, x + n[0] * 0.003, y + n[1] * 0.003, z + n[2] * 0.003, dx - back * n[0], dy - back * n[1], dz - back * n[2], false, seen);
  for (let c = 0; c < 3; c++) out[c] += seen[c] * gloss;
  return undefined;
}

/** The view from the middle of a room, in every direction, folded into a square. */
function viewPass(s, from, to, rays) {
  const c = [0, 0, 0];
  for (let row = from; row < to; row++) {
    const { mid } = ROOMS[Math.floor(row / SIDE)];
    for (let i = 0; i < W; i++) {
      const at = (row * W + i) * 3;
      const sum = [0, 0, 0];
      for (let k = 0; k < rays; k++) {
        let x = ((i + fract(0.5 + k * 0.7548777)) / W) * 2 - 1;
        let z = (((row % SIDE) + fract(0.5 + k * 0.5698403)) / SIDE) * 2 - 1;
        const y = 1 - Math.abs(x) - Math.abs(z);
        if (y < 0) {
          const was = x;
          x = (1 - Math.abs(z)) * (x < 0 ? -1 : 1);
          z = (1 - Math.abs(was)) * (z < 0 ? -1 : 1);
        }
        const long = Math.hypot(x, y, z);
        radiance(s, ...mid, x / long, y / long, z / long, true, c);
        // One bright lamp in one ray of a texel mustn't win over all the others.
        for (let q = 0; q < 3; q++) sum[q] += Math.min(c[q], 12);
      }
      for (let q = 0; q < 3; q++) s.view[at + q] = sum[q] / rays;
    }
  }
}

if (!isMainThread) {
  const s = workerData;
  const passes = { direct: directPass, sky: skyPass, view: viewPass };
  parentPort.on('message', ({ pass, from, to, rays }) => {
    passes[pass](s, from, to, rays);
    parentPort.postMessage(0);
  });
}

// ── Painting ───────────────────────────────────────────────────────────────────────────────────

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
  const [glow, light, direct, view] = [1, 2, 3, 4].map(() => shared(Float32Array, W * H * 3));
  const sun = shared(Float32Array, W * H);
  const s = { ...scene, ...tree, ...texels, sun, glow, light, direct, view };
  const workers = Array.from({ length: Math.max(availableParallelism() - 2, 1) }, () => new Worker(fileURLToPath(import.meta.url), { workerData: s, argv: process.argv.slice(2) }));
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
  const add = () => {
    for (let at = 0; at < W * H; at++) {
      for (let c = 0; c < 3; c++) light[at * 3 + c] = (SUNLIGHT[c] * sun[at]) / Math.PI + direct[at * 3 + c] + glow[at * 3 + c];
    }
  };
  await all('direct');
  // A shadow's edge narrower than two texels would show as steps.
  smooth(s, 1.5, sun, 1);
  smooth(s, 2, direct);
  say('sun, window and lamps');
  add();
  const bounces = QUICK ? 2 : 4;
  for (let bounce = 0; bounce < bounces; bounce++) {
    const last = bounce === bounces - 1;
    await all('sky', last ? (QUICK ? 48 : 700) : QUICK ? 24 : 40);
    smooth(s, last && !QUICK ? 2 : 3);
    say(`bounce ${bounce + 1}`);
    add();
  }
  await all('view', QUICK ? 1 : 6);
  say('views');
  await Promise.all(workers.map((w) => w.terminate()));

  for (const [i, name] of ['court', 'rooms'].entries()) {
    const pixels = new Uint8ClampedArray(W * SIDE * 8);
    const left = new Uint8ClampedArray(W * SIDE * 4);
    const filled = new Uint8Array(W * SIDE);
    for (let at = 0; at < W * SIDE; at++) {
      const from = at + i * W * SIDE;
      filled[at] = s.counts[from] ? 1 : 0;
      for (let c = 0; c < 3; c++) left[at * 4 + c] = code(light[from * 3 + c]);
    }
    spread(left, filled);
    keepCorner(left);
    for (let y = 0; y < SIDE; y++) {
      pixels.set(left.subarray(y * W * 4, (y + 1) * W * 4), y * W * 8);
      for (let x = 0; x < W; x++) {
        const at = (y * W * 2 + W + x) * 4;
        for (let c = 0; c < 3; c++) pixels[at + c] = code(view[((i * SIDE + y) * W + x) * 3 + c]);
        pixels[at + 3] = 255;
      }
    }
    await save(pixels, W * 2, SIDE, name);
  }
  say('saved');
}

/** Light as a byte: folded so that anything fits, then sRGB. */
function code(l) {
  const v = l / (1 + 0.98 * l);
  return (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055) * 255;
}

/** Grows every rectangle into the gaps, so that filtering at an edge finds its own colour. */
function spread(pixels, filled) {
  for (let round = 0; round < 24; round++) {
    const was = filled.slice();
    for (let y = 0; y < SIDE; y++) {
      for (let x = 0; x < W; x++) {
        const at = y * W + x;
        if (was[at]) continue;
        let n = 0;
        const sum = [0, 0, 0];
        for (const [i, j] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
          const o = (y + j) * W + x + i;
          if (x + i < 0 || x + i >= W || y + j < 0 || y + j >= SIDE || !was[o]) continue;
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

/** The light on loose things, which have no place of their own on the map, from facing down to facing up: see `loose` in casts.blood. */
const LOOSE = [2.6, 1.5, 0.95];
function keepCorner(pixels) {
  for (let y = SIDE - 8; y < SIDE; y++) {
    for (let x = 0; x < 64; x++) {
      const up = Math.min(Math.max((x - 1.5) / 60, 0), 1);
      for (let c = 0; c < 3; c++) pixels[(y * W + x) * 4 + c] = code(LOOSE[c] * (0.03 + 0.97 * up ** 2.4));
    }
  }
}

/** Chrome is already needed for the tests, and writes WebP. */
async function save(pixels, w, h, name) {
  const { chromium } = await import('playwright-core');
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const page = await browser.newPage();
  const url = await page.evaluate(async ({ data, w, h }) => {
    const bytes = Uint8ClampedArray.from(atob(data), (c) => c.charCodeAt(0));
    const canvas = Object.assign(document.createElement('canvas'), { width: w, height: h });
    canvas.getContext('2d').putImageData(new ImageData(bytes, w, h), 0, 0);
    return canvas.toDataURL('image/webp', 0.92);
  }, { data: Buffer.from(pixels.buffer).toString('base64'), w, h });
  await browser.close();
  const file = Buffer.from(url.slice(url.indexOf(',') + 1), 'base64');
  writeFileSync(new URL(`./${name}.webp`, import.meta.url), file);
  console.log(`${name}.webp: ${(file.length / 1024).toFixed(0)} KB`);
}

if (isMainThread) await bake();
