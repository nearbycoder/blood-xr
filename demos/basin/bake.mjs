// Lights the stone: node tools/build.mjs basin && node demos/basin/bake.mjs
//
// Takes the meshes straight from the wasm, follows light from the pane and the opening in the dome
// around them, bounces included, and writes two pictures beside this file: stone.webp, which the
// meshes wear, and around.webp, which is what the liquid mirrors. Run it again after changing
// stone.blood. It takes some minutes on a laptop.
import { readFileSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';

/** `--draft` is rough and quick, for trying things out. */
const DRAFT = (isMainThread ? process.argv : workerData.argv).includes('--draft');
const W = DRAFT ? 1024 : 2048;
const H = W;
const AROUND = DRAFT ? 512 : 1024;
/** Where the liquid's surroundings are seen from. look.blood has the same place. */
const EYE = [0, 0.12, 0];
/** Meshes in the order stone.blood makes them. */
const [BASIN, ARCH, PANE, FONT, FOOT, PLINTH, WALL, FLOOR, DOME, POOL] = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
/** The foot and the plinth hang from here. The same numbers are in stone.blood. */
const HANGS = { [FOOT]: -0.15, [PLINTH]: 0.06 };
/** What white in each picture stands for: the pane, the stones and the room. In what is mirrored it is light that comes out half white. */
const WHITE = { pane: 3.2, stone: 1.6, room: 0.5, around: 2 };

const BONE = [0.60, 0.50, 0.385];
const PAINTS = [BONE, BONE, [0.8, 0.7, 0.6], BONE, BONE, BONE, [0.066, 0.025, 0.018], [0.062, 0.036, 0.028], [0.19, 0.095, 0.066], [0.03, 0.001, 0.001]];
/** Light given off, before the alabaster's own pattern. */
const PANE_LIGHT = [3.1, 1.12, 0.26];
/** The alabaster lights the stones by more than it shows, or it would burn out to white. */
const PANE_GAIN = 2.6;
/** A round opening in the dome, behind and to the left. */
const SKY_LIGHT = [46, 38, 31];
const SKY_AT = [-0.75, 3.07, -0.55];
const SKY_WIDE = 0.30;
/** As the liquid mirrors it: dimmer, so that eight bits can hold it, and with a haze around it. */
const SKY_MIRRORED = [15, 12.6, 10.4];
/** Candle flames. candles.blood has the same places. */
const CANDLES = [
  [-1.15, -0.55, -0.95], [-1.36, -0.67, -0.72], [-0.93, -0.69, -1.22], [1.06, -0.62, -1.02], [1.30, -0.52, -0.84], [1.20, -0.70, -1.30],
  [-0.52, -0.66, -1.66], [0.60, -0.58, -1.70], [-1.66, -0.60, 0.22], [1.70, -0.66, 0.12], [0.90, -0.62, 2.00], [-0.80, -0.56, 2.10],
];
const CANDLE_LIGHT = [0.20, 0.076, 0.020];
const POOL_Y = 0.080;

// ── The scene ──────────────────────────────────────────────────────────────────────────────────

/** Triangles as 24 floats: three corners of position, normal and place in the picture. */
async function gather() {
  const abi = await import('../../host/abi.js');
  const { Experience } = await import('../../host/core.js');
  const x = await Experience.load(readFileSync(new URL('../../dist/basin.wasm', import.meta.url)));
  x.input[abi.IN_HEAD + 6] = 1;
  x.frame();
  const meshes = [];
  x.sync({ setMesh: (id, v, i) => { meshes[id] = { v: v.slice(), i: i.slice() }; }, streamMesh() {}, setMaterials() {} });
  const tris = [];
  const tones = [];
  for (let id = 0; id <= DOME; id++) {
    const { v, i } = meshes[id];
    for (let t = 0; t < i.length; t += 3) {
      for (let k = 0; k < 3; k++) {
        const from = tris.length;
        tris.push(...v.subarray(i[t + k] * abi.VERTEX_STRIDE, (i[t + k] + 1) * abi.VERTEX_STRIDE));
        tris[from + 1] += HANGS[id] ?? 0;
      }
      tones.push(id);
    }
  }
  // The liquid's level, so that light doesn't bounce off the bottom of the basin.
  const n = 48;
  const rim = (k) => [Math.sin((k / n) * 2 * Math.PI) * 0.284, POOL_Y, Math.cos((k / n) * 2 * Math.PI) * 0.284, 0, 1, 0, -1, -1];
  for (let k = 0; k < n; k++) {
    tris.push(0, POOL_Y, 0, 0, 1, 0, -1, -1, ...rim(k), ...rim(k + 1));
    tones.push(POOL);
  }
  console.log(`${tones.length} triangles`);
  return { tris: shared(Float32Array, tris), tones: shared(Uint8Array, tones), walls: tones.length - n };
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

/** Finds where each texel is, which way it faces and what it is made of. */
function coverTexels({ tris, tones, walls }) {
  const spots = shared(Float32Array, W * H * 3);
  const normals = shared(Float32Array, W * H * 3);
  const paint = shared(Uint8Array, W * H).fill(255);
  for (let t = 0; t < walls; t++) {
    const v = (k, c) => tris[t * 24 + k * 8 + c];
    const x = [0, 1, 2].map((k) => v(k, 6) * W);
    const y = [0, 1, 2].map((k) => v(k, 7) * H);
    const area = (x[1] - x[0]) * (y[2] - y[0]) - (x[2] - x[0]) * (y[1] - y[0]);
    if (Math.abs(area) < 1e-9) continue;
    for (let j = Math.floor(Math.min(...y)); j <= Math.max(...y); j++) {
      for (let i = Math.floor(Math.min(...x)); i <= Math.max(...x); i++) {
        const b = ((i + 0.5 - x[0]) * (y[2] - y[0]) - (x[2] - x[0]) * (j + 0.5 - y[0])) / area;
        const c = ((x[1] - x[0]) * (j + 0.5 - y[0]) - (i + 0.5 - x[0]) * (y[1] - y[0])) / area;
        if (b < -0.001 || c < -0.001 || b + c > 1.001) continue;
        const at = j * W + i;
        for (let k = 0; k < 3; k++) {
          spots[at * 3 + k] = v(0, k) * (1 - b - c) + v(1, k) * b + v(2, k) * c;
          normals[at * 3 + k] = v(0, 3 + k) * (1 - b - c) + v(1, 3 + k) * b + v(2, 3 + k) * c;
        }
        paint[at] = tones[t];
      }
    }
  }
  return { spots, normals, paint };
}

// ── Rays ───────────────────────────────────────────────────────────────────────────────────────

const stack = new Uint32Array(64);
const hit = { t: 0, tri: -1, u: 0, v: 0 };

/** The nearest triangle along a ray, or any at all when `any` is set. */
function trace(s, ox, oy, oz, dx, dy, dz, any, most = 1e9) {
  const { tris, order, boxes, links } = s;
  const ix = 1 / dx;
  const iy = 1 / dy;
  const iz = 1 / dz;
  let best = most;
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

// ── Stone ──────────────────────────────────────────────────────────────────────────────────────

const mix = (a, b, t) => a + (b - a) * t;
const step = (a, b, x) => {
  const t = Math.min(Math.max((x - a) / (b - a), 0), 1);
  return t * t * (3 - 2 * t);
};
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
const cloud = (x, y, z, n) => {
  let sum = 0;
  for (let i = 0, k = 1, f = 1; i < n; i++, k *= 0.5, f *= 2.03) sum += noise(x * f, y * f, z * f) * k;
  return sum;
};

/** How far the surface stands out: pits, chisel marks and old wear, in metres. */
function relief(tone, x, y, z) {
  if (tone === WALL || tone === DOME) return cloud(x * 4, y * 4, z * 4, 5) * 0.012;
  if (tone === FLOOR) return cloud(x * 3, y, z * 3, 3) * 0.002;
  const pit = Math.max(0, noise(x * 95, y * 130, z * 95) - 0.42) * Math.max(0, cloud(x * 9, y * 9, z * 9, 2) + 0.35);
  let cut = 0;
  if (tone === BASIN && y > 0.095) {
    // Carved round the rim: a bead between two channels, and leaves that lean one way.
    const r = Math.hypot(x, z);
    const channel = (at, wide) => Math.max(0, 1 - ((r - at) / wide) ** 2);
    cut -= (channel(0.326, 0.0042) + channel(0.4215, 0.0042)) ** 0.5 * 0.0022;
    const t = (r - 0.374) / 0.036;
    if (Math.abs(t) < 1) {
      const turn = (Math.atan2(x, z) / (2 * Math.PI)) * 44 + t * 0.75;
      const leaf = Math.abs(turn - Math.floor(turn) - 0.5) * 2;
      const shape = 1 - leaf - t * t * 0.95;
      cut += Math.min(Math.max(shape, 0), 0.5) * 0.0065 - (shape < 0 ? 0.0008 : 0) - Math.max(0, 0.12 - leaf) * 0.012 * Math.max(shape, 0);
    }
  }
  if (tone === ARCH && z > -0.4895 && z < -0.4) {
    // Berries along the arch's face.
    const over = y > 0.36;
    const r = over ? Math.hypot(x, y - 0.36) : Math.abs(x);
    const long = over ? (0.36 + Math.atan2(y - 0.36, Math.abs(x)) * 0.284) : y;
    const step = 0.0231;
    const d = Math.hypot(r - 0.284, long - (Math.floor(long / step) + 0.5) * step) / 0.0095;
    if (d < 1) cut += Math.sqrt(1 - d * d) * 0.0065;
    cut -= Math.max(0, 1 - ((Math.abs(r - 0.284) - 0.0155) / 0.0026) ** 2) * 0.0012;
  }
  return cloud(x * 30, y * 34, z * 30, 4) * 0.00085 + cloud(x * 7, y * 7, z * 7, 3) * 0.0011 - pit * 0.0035 + cut;
}

/** What a place gives back of the light on it. */
function albedo(tone, x, y, z, out) {
  const base = PAINTS[tone];
  if (tone === WALL || tone === DOME || tone === FLOOR) {
    let k = 1 + cloud(x * 1.7, y * 1.7, z * 1.7, 5) * 0.55;
    if (tone === FLOOR) {
      // Rings of slabs around the basin.
      const r = Math.hypot(x, z);
      const ring = r / 0.42;
      const slabs = 6 * Math.max(1, Math.floor(ring));
      const a = (Math.atan2(x, z) / (2 * Math.PI)) * slabs + (Math.floor(ring) & 1) * 0.5;
      const edge = Math.min((0.5 - Math.abs(ring - Math.floor(ring) - 0.5)) * 0.42, ((0.5 - Math.abs(a - Math.floor(a) - 0.5)) / slabs) * 2 * Math.PI * r);
      k *= mix(0.35, 1, step(0.003, 0.012, edge)) * (0.75 + 0.5 * hash(Math.floor(ring), Math.floor(a), 3));
    } else if (tone === WALL) {
      // Courses of stone.
      const row = Math.floor((y + 0.8) / 0.21);
      const a = (Math.atan2(x, z - 0.42) / (2 * Math.PI)) * 60 + (row & 1) * 0.5;
      const edge = Math.min((0.5 - Math.abs((y + 0.8) / 0.21 - row - 0.5)) * 0.84, 0.5 - Math.abs(a - Math.floor(a) - 0.5));
      k *= mix(0.72, 1, step(0.0, 0.05, edge)) * (0.88 + 0.24 * hash(row, Math.floor(a), 5));
    }
    for (let c = 0; c < 3; c++) out[c] = base[c] * Math.max(k, 0.2);
    return out;
  }
  const warp = cloud(x * 4, y * 4, z * 4, 4);
  // Beds in the limestone, a few rust-coloured veins, and shells.
  const bed = cloud(x * 2 + warp * 0.4, y * 22 + warp * 2.2, z * 2, 3) * 0.10;
  const vein = 1 - step(0.0, 0.055, Math.abs(cloud(x * 3.1 + warp, y * 6.5 + x, z * 3.1 - warp, 4)));
  const shell = step(0.52, 0.66, noise(x * 60, y * 75, z * 60)) * 0.12;
  const wear = cloud(x * 14, y * 14, z * 14, 4) * 0.10;
  const k = 1 + bed * 1.4 + wear * 1.6 + shell - vein * 0.09;
  out[0] = base[0] * k; out[1] = base[1] * (k - vein * 0.05 + bed * 0.2); out[2] = base[2] * (k - vein * 0.09 - bed * 0.5);
  // Dirt stays in what is cut deep.
  const deep = step(-0.0004, -0.0028, relief(tone, x, y, z));
  for (let c = 0; c < 3; c++) out[c] *= 1 - deep * (0.35 + c * 0.06);
  if (tone === FOOT || tone === PLINTH) {
    const low = step(-0.45, -0.80, y + warp * 0.08);
    for (let c = 0; c < 3; c++) out[c] *= mix(1, 0.62, low);
  }
  // Stained by what it has held: below the level, in runs over the rim, and down from the font's lip.
  let stain = 0;
  const r = Math.hypot(x, z);
  if (tone === BASIN && r < 0.31 && y > -0.03) stain = 1 - step(0.082, 0.098, y + warp * 0.008);
  if (tone === FONT && z > -0.36) stain = step(0.030, 0.014, Math.abs(x) - 0.030 + warp * 0.016) * step(-0.340, -0.322, z);
  if (tone === FONT && y > 0.34 && Math.hypot(x, z + 0.44) < 0.115) stain = Math.max(stain, step(0.404, 0.398, y));
  if (stain) {
    out[0] = mix(out[0], out[0] * 0.40, stain); out[1] = mix(out[1], out[1] * 0.045, stain); out[2] = mix(out[2], out[2] * 0.04, stain);
  }
  return out;
}

/** Light given off at a place, or none. */
function gives(tone, x, y, z, out) {
  out[0] = out[1] = out[2] = 0;
  if (tone === PANE) {
    const warp = cloud(x * 5, y * 5, 3, 4);
    const bands = cloud(x * 3 + warp * 0.9, y * 9 + warp * 2.5, 1.7, 4);
    const vein = 1 - step(0, 0.07, Math.abs(cloud(x * 7 + warp, y * 5 - warp, 8, 4)));
    // Brightest low in the middle, as if a fire stood behind.
    const near = Math.exp(-((x / 0.20) ** 2) - ((y - 0.27) / 0.30) ** 2);
    const k = (0.16 + 0.95 * near) * (1 + bands * 0.6 - vein * 0.5);
    for (let c = 0; c < 3; c++) out[c] = PANE_LIGHT[c] * Math.max(k, 0.03) ** (1 + c * 0.24);
  } else if (tone === DOME && Math.hypot(x - SKY_AT[0], y - SKY_AT[1], z - SKY_AT[2]) < SKY_WIDE) {
    out.splice(0, 3, ...SKY_LIGHT);
  }
  return out;
}

/** Turns normals by the relief, so that light picks out the pits. */
function roughen(s, from, to) {
  const { spots, normals, paint } = s;
  const e = 0.0012;
  for (let at = from * W * 3; at < to * W * 3; at += 3) {
    const tone = paint[at / 3];
    if (tone > DOME || tone === PANE) continue;
    const [x, y, z] = spots.subarray(at, at + 3);
    const h = relief(tone, x, y, z);
    const g = [relief(tone, x + e, y, z) - h, relief(tone, x, y + e, z) - h, relief(tone, x, y, z + e) - h];
    const n = normals.subarray(at, at + 3);
    const out = (g[0] * n[0] + g[1] * n[1] + g[2] * n[2]) / e;
    for (let k = 0; k < 3; k++) n[k] -= (g[k] / e - out * n[k]) * 0.9;
    const size = Math.hypot(...n) || 1;
    for (let k = 0; k < 3; k++) n[k] /= size;
  }
}

// ── Light ──────────────────────────────────────────────────────────────────────────────────────

/** Places on everything that shines: position, normal, light and the area each stands for. */
function lampPoints({ tris, tones, walls }) {
  const lamps = [];
  const seed = [0.5, 0.5];
  for (const [tone, many] of [[PANE, 512], [DOME, 192]]) {
    const parts = [];
    let total = 0;
    for (let t = 0; t < walls; t++) {
      if (tones[t] !== tone) continue;
      const p = tris.subarray(t * 24, t * 24 + 24);
      if (tone === DOME && Math.hypot(...SKY_AT.map((v, k) => v - (p[k] + p[8 + k] + p[16 + k]) / 3)) > SKY_WIDE + 0.12) continue;
      const e = [8, 9, 10].map((k) => p[k] - p[k - 8]);
      const f = [16, 17, 18].map((k) => p[k] - p[k - 16]);
      const c = [e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]];
      const area = Math.hypot(...c) / 2;
      total += area;
      parts.push({ p, e, f, n: c.map((v) => v / (2 * area || 1)), upTo: total });
    }
    for (let i = 0; i < many; i++) {
      const part = parts.find((q) => q.upTo >= ((i + 0.5) / many) * total);
      seed[0] = fract(seed[0] + 0.7548776662);
      seed[1] = fract(seed[1] + 0.5698402910);
      let [u, v] = seed;
      if (u + v > 1) { u = 1 - u; v = 1 - v; }
      const at = [0, 1, 2].map((k) => part.p[k] + part.e[k] * u + part.f[k] * v);
      lamps.push(...at, ...part.n, ...gives(tone, ...at, [0, 0, 0]).map((v) => v * (tone === PANE ? PANE_GAIN : 1)), total / many);
    }
  }
  return shared(Float32Array, lamps);
}

/** Light straight from the lamps, before paint. */
function lampPass(s, from, to) {
  const { spots, normals, paint, lamps, straight } = s;
  const n = lamps.length / 10;
  for (let at = from * W; at < to * W; at++) {
    if (paint[at] > DOME || paint[at] === PANE) continue;
    const p = spots.subarray(at * 3, at * 3 + 3);
    const m = normals.subarray(at * 3, at * 3 + 3);
    const each = paint[at] >= WALL ? 6 : DRAFT ? 8 : 2;
    const first = Math.floor(hash(at, at >> 11, 9) * each);
    let red = 0, green = 0, blue = 0;
    for (let i = 0; i < CANDLES.length * 4; i++) {
      // Four places in each flame, for a softer shadow.
      const [cx, cy, cz] = CANDLES[i >> 2];
      const dx = cx + (hash(at, i, 5) - 0.5) * 0.05 - p[0], dy = cy + (hash(at, i, 6) - 0.5) * 0.05 - p[1], dz = cz + (hash(at, i, 7) - 0.5) * 0.05 - p[2];
      const far2 = dx * dx + dy * dy + dz * dz;
      const cos = (dx * m[0] + dy * m[1] + dz * m[2]) / Math.sqrt(far2);
      if (cos <= 0 || trace(s, p[0] + m[0] * 0.0015, p[1] + m[1] * 0.0015, p[2] + m[2] * 0.0015, dx, dy, dz, true, 0.98)) continue;
      const k = cos / (4 * Math.max(far2, 0.01));
      red += CANDLE_LIGHT[0] * k; green += CANDLE_LIGHT[1] * k; blue += CANDLE_LIGHT[2] * k;
    }
    for (let i = first; i < n; i += each) {
      const l = i * 10;
      const dx = lamps[l] - p[0], dy = lamps[l + 1] - p[1], dz = lamps[l + 2] - p[2];
      const far2 = dx * dx + dy * dy + dz * dz;
      const far = Math.sqrt(far2);
      const cos = (dx * m[0] + dy * m[1] + dz * m[2]) / far;
      const off = -(dx * lamps[l + 3] + dy * lamps[l + 4] + dz * lamps[l + 5]) / far;
      if (cos <= 0 || off <= 0) continue;
      // Stops short of the lamp, or it would shade itself.
      if (trace(s, p[0] + m[0] * 0.0015, p[1] + m[1] * 0.0015, p[2] + m[2] * 0.0015, dx * 0.985, dy * 0.985, dz * 0.985, true, 1)) continue;
      const k = (cos * off * lamps[l + 9] * each) / (Math.PI * Math.max(far2, 0.0012));
      red += lamps[l + 6] * k; green += lamps[l + 7] * k; blue += lamps[l + 8] * k;
    }
    straight[at * 3] = red; straight[at * 3 + 1] = green; straight[at * 3 + 2] = blue;
  }
}

/** The texel that a ray hit. */
function texelHit(s) {
  const { tris } = s;
  const t = hit.tri * 24;
  const m = 1 - hit.u - hit.v;
  const x = Math.min(Math.floor((tris[t + 6] * m + tris[t + 14] * hit.u + tris[t + 22] * hit.v) * W), W - 1);
  const y = Math.min(Math.floor((tris[t + 7] * m + tris[t + 15] * hit.u + tris[t + 23] * hit.v) * H), H - 1);
  return y * W + x;
}

/** Light from other stones, as they were lit last time. */
function bouncePass(s, from, to, rays) {
  const { tones, spots, normals, paint, glow, sent } = s;
  const a = [0, 0, 0];
  const b = [0, 0, 0];
  for (let at = from * W; at < to * W; at++) {
    if (paint[at] > DOME || paint[at] === PANE) continue;
    const n = normals.subarray(at * 3, at * 3 + 3);
    const p = spots.subarray(at * 3, at * 3 + 3);
    across(n, a, b);
    const spinA = hash(at, 1, 2);
    const spinB = hash(at, 3, 4);
    let red = 0, green = 0, blue = 0;
    for (let i = 0; i < rays; i++) {
      const u = fract(i * 0.7548776662 + spinA);
      const w = fract(i * 0.5698402910 + spinB) * 6.283185;
      const r = Math.sqrt(u);
      const up = Math.sqrt(1 - u);
      const x = Math.cos(w) * r;
      const y = Math.sin(w) * r;
      if (!trace(s, p[0] + n[0] * 0.0015, p[1] + n[1] * 0.0015, p[2] + n[2] * 0.0015,
        a[0] * x + b[0] * y + n[0] * up, a[1] * x + b[1] * y + n[1] * up, a[2] * x + b[2] * y + n[2] * up, false)) continue;
      if (hit.back || tones[hit.tri] === POOL || tones[hit.tri] === PANE) continue;
      const o = texelHit(s) * 3;
      red += sent[o]; green += sent[o + 1]; blue += sent[o + 2];
    }
    glow[at * 3] = red / rays; glow[at * 3 + 1] = green / rays; glow[at * 3 + 2] = blue / rays;
  }
}

/** What there is to see all round from EYE, folded from an octahedron onto a square. */
function lookPass(s, from, to) {
  const { tris, tones, sent, around } = s;
  const c = [0, 0, 0];
  for (let j = from; j < to; j++) {
    for (let i = 0; i < AROUND; i++) {
      const sum = [0, 0, 0];
      for (let k = 0; k < 16; k++) {
        let x = ((i + ((k & 3) + 0.5) / 4) / AROUND) * 2 - 1;
        let z = ((j + ((k >> 2) + 0.5) / 4) / AROUND) * 2 - 1;
        const y = 1 - Math.abs(x) - Math.abs(z);
        if (y < 0) [x, z] = [(1 - Math.abs(z)) * Math.sign(x), (1 - Math.abs(x)) * Math.sign(z)];
        const n = Math.hypot(x, y, z);
        if (!trace(s, ...EYE, x / n, y / n, z / n, false)) continue;
        const tone = tones[hit.tri];
        if (tone === POOL) { sum[0] += 0.02; continue; }
        const t = hit.tri * 24;
        const m = 1 - hit.u - hit.v;
        const at = [0, 1, 2].map((q) => tris[t + q] * m + tris[t + 8 + q] * hit.u + tris[t + 16 + q] * hit.v);
        gives(tone, ...at, c);
        if (tone === DOME) {
          const off = Math.hypot(...SKY_AT.map((v, q) => v - at[q])) / SKY_WIDE;
          const k = 1 - step(0.86, 1.06, off) + 0.03 * Math.exp(-((off - 1) ** 2) * 1.6);
          for (let q = 0; q < 3; q++) sum[q] += SKY_MIRRORED[q] * k + (off > 1 ? sent[texelHit(s) * 3 + q] : 0);
          continue;
        }
        const o = texelHit(s) * 3;
        for (let q = 0; q < 3; q++) sum[q] += c[q] + (tone === PANE ? 0 : sent[o + q]);
      }
      for (let q = 0; q < 3; q++) around[(j * AROUND + i) * 3 + q] = sum[q] / 16;
    }
  }
}

const PASSES = { roughen, lamp: lampPass, bounce: bouncePass, look: lookPass };

if (!isMainThread) {
  parentPort.on('message', ({ pass, from, to, rays }) => {
    PASSES[pass](workerData, from, to, rays);
    parentPort.postMessage(0);
  });
}

/** Averages neighbours on the same stone, which hides the last of the noise. */
function smooth({ normals, spots, paint }, values, wide) {
  const reach = Math.ceil(wide);
  const out = new Float32Array(values.length);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const at = y * W + x;
      if (paint[at] > DOME) continue;
      let sum = 0;
      for (let j = Math.max(y - reach, 0); j <= Math.min(y + reach, H - 1); j++) {
        for (let i = Math.max(x - reach, 0); i <= Math.min(x + reach, W - 1); i++) {
          const o = j * W + i;
          if (paint[o] !== paint[at]) continue;
          if (normals[at * 3] * normals[o * 3] + normals[at * 3 + 1] * normals[o * 3 + 1] + normals[at * 3 + 2] * normals[o * 3 + 2] < 0.8) continue;
          sum++;
          for (let c = 0; c < 3; c++) out[at * 3 + c] += values[o * 3 + c];
        }
      }
      for (let c = 0; c < 3; c++) out[at * 3 + c] /= sum || 1;
    }
  }
  values.set(out);
}

async function bake() {
  const began = performance.now();
  const say = (what) => console.log(`${((performance.now() - began) / 1000).toFixed(1).padStart(6)} s  ${what}`);
  const scene = await gather();
  const s = { argv: process.argv, ...scene, ...buildTree(scene.tris), ...coverTexels(scene), lamps: lampPoints(scene) };
  for (const name of ['straight', 'glow', 'sent']) s[name] = shared(Float32Array, W * H * 3);
  s.around = shared(Float32Array, AROUND * AROUND * 3);
  const workers = Array.from({ length: Math.max(2, availableParallelism() >> 1) }, () => new Worker(fileURLToPath(import.meta.url), { workerData: s }));
  const all = (pass, rays, rows = H) => {
    let next = 0;
    return Promise.all(workers.map((w) => new Promise((done) => {
      const more = () => {
        if (next >= rows) {
          w.off('message', more);
          return done();
        }
        w.postMessage({ pass, rays, from: next, to: Math.min(next += 8, rows) });
      };
      w.on('message', more);
      more();
    })));
  };
  const colours = new Float32Array(W * H * 3);
  const one = [0, 0, 0];
  for (let at = 0; at < W * H; at++) if (s.paint[at] <= DOME) colours.set(albedo(s.paint[at], ...s.spots.subarray(at * 3, at * 3 + 3), one), at * 3);
  say('stone');
  await all('roughen');
  await all('lamp');
  say('lamps');
  const reflect = () => { for (let i = 0; i < W * H * 3; i++) s.sent[i] = colours[i] * (s.straight[i] + s.glow[i]); };
  reflect();
  for (let bounce = 0; bounce < 3; bounce++) {
    await all('bounce', bounce < 2 ? 24 : DRAFT ? 32 : 128);
    smooth(s, s.glow, bounce < 2 ? 2 : 3);
    reflect();
    say(`bounce ${bounce + 1}`);
  }
  await all('look', 0, AROUND);
  await Promise.all(workers.map((w) => w.terminate()));

  const pixels = new Uint8ClampedArray(W * H * 4);
  for (let at = 0; at < W * H; at++) {
    const tone = s.paint[at];
    if (tone > DOME) continue;
    const light = tone === PANE ? gives(PANE, ...s.spots.subarray(at * 3, at * 3 + 3), one) : s.sent.subarray(at * 3, at * 3 + 3);
    const white = tone === PANE ? WHITE.pane : tone >= WALL ? WHITE.room : WHITE.stone;
    write(pixels, at, light, white);
    // The room's only bright place is the sky, which shines whatever white is.
    if (tone === DOME && gives(DOME, ...s.spots.subarray(at * 3, at * 3 + 3), one)[0]) write(pixels, at, SKY_LIGHT, 48);
  }
  spread(pixels);
  const mirror = new Uint8ClampedArray(AROUND * AROUND * 4);
  for (let at = 0; at < AROUND * AROUND; at++) write(mirror, at, s.around.subarray(at * 3, at * 3 + 3).map((v) => (v / (v + WHITE.around)) * 0.999), 1, true);
  await save({ stone: [pixels, W, 0.82], around: [mirror, AROUND, 0.92] });
  say('saved');
}

/** Leaves most light alone and bends the brightest, so it keeps its colour. */
const shoulder = (v) => (v < 0.6 ? v : 0.6 + 0.4 * (1 - Math.exp((0.6 - v) / 0.4)));

function write(pixels, at, light, white, exact) {
  for (let c = 0; c < 3; c++) {
    const v = exact ? light[c] : shoulder(light[c] / white);
    pixels[at * 4 + c] = (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055) * 255 + hash(at, c, 1) * 0.99 - 0.495;
  }
  pixels[at * 4 + 3] = 255;
}

/** Grows every rectangle into the gaps, so that filtering at an edge finds its own colour. */
function spread(pixels) {
  for (let round = 0; round < 6; round++) {
    const was = pixels.slice();
    for (let at = W; at < W * (H - 1); at++) {
      if (was[at * 4 + 3]) continue;
      for (const o of [at - 1, at + 1, at - W, at + W]) {
        if (!was[o * 4 + 3]) continue;
        for (let c = 0; c < 4; c++) pixels[at * 4 + c] = was[o * 4 + c];
        break;
      }
    }
  }
  for (let at = 0; at < W * H; at++) pixels[at * 4 + 3] = 255;
}

/** Chrome turns pixels into files. */
async function save(pictures) {
  const { chromium } = await import('playwright-core');
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const page = await browser.newPage();
  for (const [name, [pixels, side, quality]] of Object.entries(pictures)) {
    const url = await page.evaluate(async ([data, side, quality]) => {
      const bytes = await (await fetch(`data:application/octet-stream;base64,${data}`)).arrayBuffer();
      const canvas = new OffscreenCanvas(side, side);
      canvas.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(bytes), side), 0, 0);
      const blob = await canvas.convertToBlob({ type: 'image/webp', quality });
      return new Promise((done) => {
        const reader = new FileReader();
        reader.onload = () => done(reader.result);
        reader.readAsDataURL(blob);
      });
    }, [Buffer.from(pixels.buffer).toString('base64'), side, quality]);
    const file = Buffer.from(url.slice(url.indexOf(',') + 1), 'base64');
    writeFileSync(new URL(`./${name}.webp`, import.meta.url), file);
    console.log(`${name}.webp: ${(file.length / 1024).toFixed(0)} KB`);
  }
  await browser.close();
}

if (isMainThread) await bake();
