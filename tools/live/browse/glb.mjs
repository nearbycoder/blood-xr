// A model that a page offers as a .glb file, taken as it is: one mesh with one picture, like everything else
// that comes from a page. The files are strangers', so a thread of its own reads them, with the loader that the
// engine uses for models, which trusts nothing in them.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { deflateSync, crc32 } from 'node:zlib';
import { loadGltf, parseContainer } from '../../../host/assets/gltf.js';
import { BrowserFault } from './chrome.mjs';
import { apart, figureOf, serve } from './sculpt.mjs';

/** What engine/live/figures.blood takes, and the widest a picture for several materials gets. */
const MOST = 200_000, SHEET = 2048;
const KINDS = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };

/**
 * Writes `next.figure` into `folder`, and what it wears if that is plain. Resolves to `{ shape, triangles, sheet }`:
 * how wide it is for its height, and for several pictures what `Cutter.sheet` still has to join.
 */
export async function unpack(file, folder) {
  const got = await apart(import.meta.url, { file, folder }).catch((e) => { throw new BrowserFault("That model can't be read here. It may be broken, or packed in a way of its own.", { cause: e }); });
  if (got.refused) throw new BrowserFault(got.refused);
  return got;
}

/** For what the person may read. An error of the loader can quote the file, so its words stay behind. */
class Refused extends Error {}

const srgb = (v) => { const x = Math.min(Math.max(Number(v) || 0, 0), 1); return x <= 0.0031308 ? x * 12.92 : 1.055 * x ** (1 / 2.4) - 0.055; };

/** Which picture and colour each material is, the picture as a place in the file's list. */
function looks(json) {
  return (json.materials ?? []).map((m) => {
    const p = m?.pbrMetallicRoughness ?? {}, texture = json.textures?.[p.baseColorTexture?.index];
    const source = texture?.source ?? texture?.extensions?.EXT_texture_webp?.source;
    const image = KINDS[json.images?.[source]?.mimeType] && Number.isInteger(json.images[source].bufferView) ? source : null;
    return { image, color: [0, 1, 2].map((k) => Math.round(srgb(p.baseColorFactor?.[k] ?? 1) * 255) / 255) };
  });
}

async function work({ file, folder }) {
  const bytes = readFileSync(file);
  const { json, bin } = parseContainer(bytes);
  let { vertices, indices, parts } = await loadGltf(bytes);
  if (indices.length / 3 > MOST) throw new Refused(`That model has ${Math.round(indices.length / 3000)},000 triangles, and a headset can take ${MOST / 1000},000.`);
  const all = looks(json), plain = { image: null, color: [1, 1, 1] };
  const tiles = [], where = new Map();
  for (const part of parts) {
    const look = all[part.material] ?? plain, key = JSON.stringify(look);
    if (!where.has(key)) { where.set(key, tiles.length); tiles.push(look); }
    part.tile = where.get(key);
  }
  const names = new Map();
  for (const { image } of tiles) {
    if (image === null || names.has(image)) continue;
    const view = json.bufferViews?.[json.images[image].bufferView], from = view?.byteOffset ?? 0;
    if (!bin || view?.buffer !== 0 || !(from >= 0 && view.byteLength > 0 && from + view.byteLength <= bin.length)) throw new Refused('A picture of that model is broken.');
    const name = `wears-${image}.${KINDS[json.images[image].mimeType]}`;
    writeFileSync(join(folder, name), bin.subarray(from, from + view.byteLength), { mode: 0o600 });
    names.set(image, name);
  }

  let look, sheet = null;
  const white = (t) => t.color.every((c) => c === 1);
  if (tiles.length === 1 && tiles[0].image !== null && white(tiles[0])) look = names.get(tiles[0].image);
  else {
    const across = Math.ceil(Math.sqrt(tiles.length)), pictures = tiles.some((t) => t.image !== null), side = pictures ? Math.floor(SHEET / across) : 8;
    if (side < 8) throw new Refused('That model wears too many pictures.');
    ({ vertices, indices } = arrange(vertices, indices, parts, across, side));
    if (pictures) {
      look = 'wears.jpg';
      sheet = { name: look, across, size: side * across, tiles: tiles.map((t) => ({ file: t.image === null ? null : names.get(t.image), color: t.color })) };
    } else writeFileSync(join(folder, (look = 'wears.png')), plainSheet(tiles.map((t) => t.color), across, side), { mode: 0o600 });
  }
  if (vertices.length / 8 > MOST) throw new Refused('That model has too many corners for a headset.');
  const shape = centre(vertices);
  writeFileSync(join(folder, 'next.figure'), figureOf(look, vertices, indices), { mode: 0o600 });
  return { shape, triangles: indices.length / 3, sheet };
}

/** Moves every part's uvs into its own tile. One that repeats its picture gets corners of its own for each triangle. */
function arrange(vertices, indices, parts, across, side) {
  const more = [], out = Uint32Array.from(indices), of = new Uint32Array(vertices.length / 8);
  parts.forEach((p, k) => of.fill(k, p.from, p.to));
  const inset = 0.5 / side, put = (list, at, t, u, v) => {
    list[at + 6] = (t % across + inset + Math.min(Math.max(u, 0), 1) * (1 - 2 * inset)) / across;
    list[at + 7] = (Math.floor(t / across) + inset + Math.min(Math.max(v, 0), 1) * (1 - 2 * inset)) / across;
  };
  const old = vertices, next = vertices.slice(), inside = (x) => x >= -0.001 && x <= 1.001;
  const wild = parts.map((p) => { for (let v = p.from; v < p.to; v++) if (!inside(old[v * 8 + 6]) || !inside(old[v * 8 + 7])) return true; return false; });
  parts.forEach((p, k) => { if (!wild[k]) for (let v = p.from; v < p.to; v++) put(next, v * 8, p.tile, old[v * 8 + 6], old[v * 8 + 7]); });
  for (let i = 0; i < out.length; i += 3) {
    const p = parts[of[out[i]]];
    if (!wild[of[out[i]]]) continue;
    const three = [0, 1, 2].map((k) => out[i + k] * 8), du = Math.floor(Math.min(...three.map((a) => old[a + 6])) + 0.001), dv = Math.floor(Math.min(...three.map((a) => old[a + 7])) + 0.001);
    three.forEach((a, k) => {
      const v = old.slice(a, a + 8);
      put(v, 0, p.tile, v[6] - du, v[7] - dv);
      out[i + k] = next.length / 8 + more.length;
      more.push(v);
    });
  }
  const whole = new Float32Array(next.length + more.length * 8);
  whole.set(next);
  more.forEach((v, k) => whole.set(v, next.length + k * 8));
  return { vertices: whole, indices: out };
}

/** A metre along the longer side of its front, with its middle in the middle. */
function centre(v) {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < v.length; i += 8) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], v[i + k]); hi[k] = Math.max(hi[k], v[i + k]); }
  const [w, h] = [hi[0] - lo[0], hi[1] - lo[1]], size = Math.max(w, h, (hi[2] - lo[2]) / 4);
  if (!(size > 0)) throw new Refused('There is nothing to see of that model.');
  for (let i = 0; i < v.length; i += 8) for (let k = 0; k < 3; k++) v[i + k] = (v[i + k] - (lo[k] + hi[k]) / 2) / size;
  return Math.max(w, size / 50) / Math.max(h, size / 50);
}

/** A PNG of squares of one colour each. */
function plainSheet(colors, across, side) {
  const n = across * side, raw = Buffer.alloc(n * (n * 3 + 1), 255);
  for (let y = 0; y < n; y++) {
    raw[y * (n * 3 + 1)] = 0;
    for (let x = 0; x < n; x++) (colors[Math.floor(y / side) * across + Math.floor(x / side)] ?? [1, 1, 1]).forEach((c, k) => { raw[y * (n * 3 + 1) + 1 + x * 3 + k] = Math.round(c * 255); });
  }
  const chunk = (type, data) => {
    const b = Buffer.alloc(12 + data.length);
    b.writeUInt32BE(data.length); b.write(type, 4); data.copy(b, 8);
    b.writeUInt32BE(crc32(b.subarray(4, 8 + data.length)), 8 + data.length);
    return b;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(n); head.writeUInt32BE(n, 4); head[8] = 8; head[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

serve(import.meta.url, (job) => work(job).catch((e) => {
  if (e instanceof Refused) return { refused: e.message };
  throw e;
}));
