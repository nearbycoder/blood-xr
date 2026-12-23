// Shrinks a glTF or GLB to the one mesh this engine draws from it.
//
//   node tools/assets/optimize.mjs <in.gltf|in.glb> <out.glb> [--budget <triangles>] [--textures <folder>]
//
// Merges every mesh, quantises vertices to 16 bytes, welds duplicates, orders triangles for the
// GPU's vertex cache and drops everything else. `--textures` saves the images found inside, because
// the engine loads those on their own.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadGltf, parseContainer } from '../../host/assets/gltf.js';

const FLOATS = 8;
const DEFAULT_BUDGET = 50_000;
/** Vertices the cache simulation and the ordering keep in mind. */
const CACHE = 32;

/** Snaps vertices to the output's precision, so that welding compares what will really be stored. */
function quantise(vertices) {
  const count = vertices.length / FLOATS;
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  let hasUv = false;
  let unitUv = true;
  for (let v = 0; v < vertices.length; v += FLOATS) {
    for (let c = 0; c < 3; c++) {
      min[c] = Math.min(min[c], vertices[v + c]);
      max[c] = Math.max(max[c], vertices[v + c]);
    }
    for (let c = 6; c < 8; c++) {
      if (vertices[v + c] !== 0) hasUv = true;
      if (vertices[v + c] < 0 || vertices[v + c] > 1) unitUv = false;
    }
  }
  // One scale for all three axes keeps normals untouched by the node's transform.
  const size = Math.max(max[0] - min[0], max[1] - min[1], max[2] - min[2]) || 1;
  const stride = 12 + (hasUv ? (unitUv ? 4 : 8) : 0);
  const data = new Uint8Array(count * stride);
  const view = new DataView(data.buffer);
  for (let i = 0; i < count; i++) {
    const v = i * FLOATS;
    const at = i * stride;
    for (let c = 0; c < 3; c++) {
      view.setUint16(at + c * 2, Math.round(((vertices[v + c] - min[c]) / size) * 65535), true);
      view.setInt8(at + 8 + c, Math.round(vertices[v + 3 + c] * 127));
      if (c === 2 || !hasUv) continue;
      const uv = vertices[v + 6 + c];
      if (unitUv) view.setUint16(at + 12 + c * 2, Math.round(uv * 65535), true);
      else view.setFloat32(at + 12 + c * 4, uv, true);
    }
  }
  return { data, stride, count, min, size, hasUv, unitUv };
}

/** Points every index at the first vertex with the same bytes, and drops triangles that collapse. */
function weld({ data, stride, count }, indices) {
  const words = new Uint32Array(data.buffer);
  const width = stride / 4;
  const slots = 1 << (33 - Math.clz32(count));
  const table = new Int32Array(slots).fill(-1);
  const first = new Uint32Array(count);
  for (let v = 0; v < count; v++) {
    let hash = 0;
    for (let w = 0; w < width; w++) hash = Math.imul(hash ^ words[v * width + w], 0x9e3779b1) ^ (hash >>> 15);
    let slot = (hash ^ (hash >>> 16)) & (slots - 1);
    for (; table[slot] >= 0; slot = (slot + 1) & (slots - 1)) {
      let same = true;
      for (let w = 0; same && w < width; w++) same = words[table[slot] * width + w] === words[v * width + w];
      if (same) break;
    }
    if (table[slot] < 0) table[slot] = v;
    first[v] = table[slot];
  }
  const samePlace = (a, b) => words[a * width] === words[b * width] && words[a * width + 1] === words[b * width + 1];
  const out = [];
  for (let i = 0; i < indices.length; i += 3) {
    const a = first[indices[i]];
    const b = first[indices[i + 1]];
    const c = first[indices[i + 2]];
    if (!samePlace(a, b) && !samePlace(b, c) && !samePlace(a, c)) out.push(a, b, c);
  }
  return Uint32Array.from(out);
}

/** Vertices shaded per triangle with a first-in, first-out cache of 16: 3 is the worst, 0.5 the limit. */
export function cacheMisses(indices) {
  const seen = new Map();
  let misses = 0;
  for (const v of indices) {
    if (misses - (seen.get(v) ?? -Infinity) > 16) seen.set(v, misses++);
  }
  return misses / (indices.length / 3);
}

/**
 * Tom Forsyth's linear-speed vertex cache optimisation: always draw next the triangle whose
 * vertices are most recently used, favouring vertices with few triangles left.
 */
function orderForCache(indices, vertexCount) {
  const triangles = indices.length / 3;
  const left = new Uint32Array(vertexCount);
  for (const v of indices) left[v]++;
  const start = new Uint32Array(vertexCount + 1);
  for (let v = 0; v < vertexCount; v++) start[v + 1] = start[v] + left[v];
  const uses = new Uint32Array(indices.length);
  const fill = start.slice();
  for (let i = 0; i < indices.length; i++) uses[fill[indices[i]]++] = i / 3 | 0;

  const place = new Int32Array(vertexCount).fill(-1);
  const score = (v) => {
    if (!left[v]) return -1;
    const p = place[v];
    const recent = p < 0 ? 0 : p < 3 ? 0.75 : ((CACHE - p) / (CACHE - 3)) ** 1.5;
    return recent + 2 / Math.sqrt(left[v]);
  };
  const scores = Float32Array.from(left, (_, v) => score(v));
  const drawn = new Uint8Array(triangles);
  const out = new Uint32Array(indices.length);
  let cache = [];
  let best = -1;
  let scan = 0;
  for (let n = 0; n < triangles; n++) {
    if (best < 0) {
      while (drawn[scan]) scan++;
      best = scan;
    }
    drawn[best] = 1;
    const corners = indices.subarray(best * 3, best * 3 + 3);
    out.set(corners, n * 3);
    for (const v of corners) {
      // Forget this triangle: swap it with the last one the vertex still has.
      const end = start[v] + --left[v];
      uses[uses.indexOf(best, start[v])] = uses[end];
      uses[end] = best;
    }
    const next = [...corners, ...cache.filter((v) => !corners.includes(v))];
    for (let i = 0; i < next.length; i++) place[next[i]] = i < CACHE ? i : -1;
    for (const v of next) scores[v] = score(v);
    cache = next.slice(0, CACHE);
    best = -1;
    let most = -1;
    for (const v of cache) {
      for (let u = start[v]; u < start[v] + left[v]; u++) {
        const t = uses[u] * 3;
        const total = scores[indices[t]] + scores[indices[t + 1]] + scores[indices[t + 2]];
        if (total > most) {
          most = total;
          best = uses[u];
        }
      }
    }
  }
  return out;
}

/** Renumbers vertices in the order they are first drawn, which also drops the unused ones. */
function orderForFetch({ data, stride, count }, indices) {
  const slot = new Int32Array(count).fill(-1);
  const out = new Uint8Array(data.length);
  let used = 0;
  const renumbered = indices.map((v) => {
    if (slot[v] < 0) {
      out.set(data.subarray(v * stride, (v + 1) * stride), used * stride);
      slot[v] = used++;
    }
    return slot[v];
  });
  return { data: out.slice(0, used * stride), count: used, indices: renumbered };
}

function writeGlb({ data, stride, count, min, size, hasUv, unitUv }, indices) {
  // The largest index of a type is reserved, so 65535 vertices is the most 16 bits can address.
  const short = count <= 65535;
  const indexBytes = new Uint8Array((short ? Uint16Array.from(indices) : indices).buffer);
  const view = new DataView(data.buffer);
  const low = [65535, 65535, 65535];
  const high = [0, 0, 0];
  for (let v = 0; v < count; v++) {
    for (let c = 0; c < 3; c++) {
      const value = view.getUint16(v * stride + c * 2, true);
      low[c] = Math.min(low[c], value);
      high[c] = Math.max(high[c], value);
    }
  }
  const attributes = { POSITION: 0, NORMAL: 1, ...(hasUv ? { TEXCOORD_0: 2 } : {}) };
  const accessors = [
    { bufferView: 0, componentType: 5123, normalized: true, count, type: 'VEC3', min: low, max: high },
    { bufferView: 0, byteOffset: 8, componentType: 5120, normalized: true, count, type: 'VEC3' },
  ];
  if (hasUv) {
    accessors.push({ bufferView: 0, byteOffset: 12, componentType: unitUv ? 5123 : 5126, normalized: unitUv, count, type: 'VEC2' });
  }
  accessors.push({ bufferView: 1, componentType: short ? 5123 : 5125, count: indices.length, type: 'SCALAR' });
  const json = JSON.stringify({
    asset: { version: '2.0', generator: 'Blood XR optimize' },
    extensionsUsed: ['KHR_mesh_quantization'],
    extensionsRequired: ['KHR_mesh_quantization'],
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0, translation: min, scale: [size, size, size] }],
    meshes: [{ primitives: [{ attributes, indices: accessors.length - 1 }] }],
    accessors,
    bufferViews: [
      { buffer: 0, byteLength: data.length, byteStride: stride, target: 34962 },
      { buffer: 0, byteOffset: data.length, byteLength: indexBytes.length, target: 34963 },
    ],
    buffers: [{ byteLength: data.length + indexBytes.length }],
  });
  const text = Buffer.from(json.padEnd(Math.ceil(json.length / 4) * 4));
  const body = Buffer.alloc((data.length + indexBytes.length + 3) & ~3);
  body.set(data);
  body.set(indexBytes, data.length);
  const header = (...words) => Buffer.from(Uint32Array.from(words).buffer);
  return Buffer.concat([
    header(0x46546c67, 2, 28 + text.length + body.length, text.length, 0x4e4f534a), text,
    header(body.length, 0x004e4942), body,
  ]);
}

/** Resolves to `{ glb, report }`. `resolveUri` loads the external buffers of a .gltf. */
export async function optimize(bytes, resolveUri) {
  const mesh = await loadGltf(bytes, resolveUri);
  const quantised = quantise(mesh.vertices);
  const welded = weld(quantised, mesh.indices);
  if (!welded.length) throw new Error('every triangle is smaller than the precision of the output');
  const ordered = orderForFetch(quantised, orderForCache(welded, quantised.count));
  const glb = writeGlb({ ...quantised, ...ordered }, ordered.indices);
  return {
    glb,
    report: {
      triangles: { before: mesh.indices.length / 3, after: ordered.indices.length / 3 },
      vertices: { before: mesh.vertices.length / FLOATS, after: ordered.count },
      bytes: { before: bytes.length, after: glb.length },
      misses: { before: cacheMisses(mesh.indices), after: cacheMisses(ordered.indices) },
      precision: quantised.size / 65535,
      warnings: mesh.warnings,
    },
  };
}

const IMAGE_TYPES = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/ktx2': 'ktx2', 'image/avif': 'avif' };

/** Images stored inside the file, as `{ name, bytes }`. */
function embeddedImages(bytes) {
  const { json, bin } = parseContainer(bytes);
  const found = [];
  for (const [i, image] of (json.images ?? []).entries()) {
    const view = json.bufferViews?.[image.bufferView];
    const inline = /^data:([^;,]+);base64,(.*)$/s.exec(image.uri ?? '');
    const type = IMAGE_TYPES[inline?.[1] ?? image.mimeType] ?? 'bin';
    // Names come from the file, so nothing in them may reach outside the folder.
    const name = `${i}-${(image.name ?? 'image').replace(/[^\w-]+/g, '_').slice(0, 60)}.${type}`;
    if (inline) found.push({ name, bytes: Buffer.from(inline[2], 'base64') });
    else if (view && view.buffer === 0 && bin) {
      const at = view.byteOffset ?? 0;
      found.push({ name, bytes: bin.subarray(at, at + view.byteLength) });
    }
  }
  return found;
}

const kb = (n) => `${(n / 1024).toFixed(1)} KB`;

async function main(args) {
  const files = [];
  const options = { budget: DEFAULT_BUDGET, textures: null };
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--budget') options.budget = Number(args[++i]);
    else if (args[i] === '--textures') options.textures = args[++i];
    else if (args[i].startsWith('--')) throw new Error(`unknown option ${args[i]}`);
    else files.push(args[i]);
  }
  if (files.length !== 2 || !(options.budget > 0) || options.textures === undefined) {
    throw new Error('usage: optimize.mjs <in.gltf|in.glb> <out.glb> [--budget <triangles>] [--textures <folder>]');
  }
  const [from, to] = files;
  if (resolve(from) === resolve(to)) throw new Error('the output would overwrite the input');
  const bytes = new Uint8Array(readFileSync(from));
  const { glb, report } = await optimize(bytes, (uri) =>
    new Uint8Array(readFileSync(join(dirname(from), decodeURIComponent(uri)))));
  writeFileSync(to, glb);

  const { triangles, vertices, misses } = report;
  console.log(`${basename(to)}: ${triangles.after} triangles, ${vertices.after} vertices, ${kb(glb.length)}`);
  console.log(`  was ${triangles.before} triangles, ${vertices.before} vertices, ${kb(bytes.length)} (without external files)`);
  console.log(`  vertices shaded per triangle: ${misses.before.toFixed(2)} -> ${misses.after.toFixed(2)}`);
  console.log(`  positions are exact to ${(report.precision * 1000).toFixed(3)} mm`);
  for (const warning of report.warnings) console.warn(`  note: ${warning}`);

  if (options.textures) {
    mkdirSync(options.textures, { recursive: true });
    for (const image of embeddedImages(bytes)) {
      writeFileSync(join(options.textures, image.name), image.bytes);
      console.log(`  saved ${join(options.textures, image.name)} (${kb(image.bytes.length)})`);
    }
  }
  if (triangles.after > options.budget) {
    console.warn(`  WARNING: ${triangles.after} triangles is over the budget of ${options.budget}`);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((e) => {
    console.error(`optimize: ${e.message}`);
    process.exitCode = 1;
  });
}
