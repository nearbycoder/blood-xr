// glTF 2.0 and GLB to one mesh in the engine's vertex layout: position, normal, uv, u32 indices.
// Everything in the scene is merged. Materials, textures, animation and morph targets are ignored,
// apart from the base colour texture's uv set and transform, which are baked into the uvs.
//
// Files come from the network, so every count and offset is checked before it is used or allocated.
import { AssetError, MAX_BYTES } from './fetch.js';

const FLOATS = 8;
const MAX_VERTICES = 4_000_000;
const MAX_INDICES = 24_000_000;
/** Placements of a primitive in the scene. */
const MAX_PLACEMENTS = 200_000;

const COMPONENTS = {
  5120: { array: Int8Array, size: 1, scale: 1 / 127 },
  5121: { array: Uint8Array, size: 1, scale: 1 / 255 },
  5122: { array: Int16Array, size: 2, scale: 1 / 32767 },
  5123: { array: Uint16Array, size: 2, scale: 1 / 65535 },
  5125: { array: Uint32Array, size: 4, scale: 0 },
  5126: { array: Float32Array, size: 4, scale: 0 },
};
// Columns, then rows. Matrix columns start on 4-byte boundaries.
const TYPES = { SCALAR: [1, 1], VEC2: [1, 2], VEC3: [1, 3], VEC4: [1, 4], MAT2: [2, 2], MAT3: [3, 3], MAT4: [4, 4] };

const MESHOPT = ['EXT_meshopt_compression', 'KHR_meshopt_compression'];
const SUPPORTED = new Set(['KHR_mesh_quantization', 'KHR_texture_transform', ...MESHOPT]);
// Required by a file, but with no effect on its triangles.
const HARMLESS = /^(KHR_materials_|KHR_lights_|KHR_animation_|KHR_xmp|KHR_texture_basisu$|EXT_texture_|EXT_lights_|MSFT_texture_dds$)/;

const fail = (message) => {
  throw new AssetError(message);
};

const DRACO = 'KHR_draco_mesh_compression';
const refuseDraco = () =>
  fail('it uses Draco compression, which this engine does not decode. Export without Draco, or use meshopt');

const isIndex = (v) => Number.isInteger(v) && v >= 0;

/** An entry of one of the file's top-level lists. */
function item(json, list, index, from) {
  const found = isIndex(index) && Array.isArray(json[list]) ? json[list][index] : undefined;
  if (!found || typeof found !== 'object') fail(`${from} points at ${list}[${index}], which doesn't exist`);
  return found;
}

function whole(value, fallback, what) {
  if (value === undefined) return fallback;
  if (!Number.isSafeInteger(value) || value < 0) fail(`${what} is not a whole number`);
  return value;
}

function numbers(value, length, fallback, what) {
  if (value === undefined) return fallback;
  if (!Array.isArray(value) || value.length !== length || !value.every(Number.isFinite)) {
    fail(`${what} is not ${length} numbers`);
  }
  return value;
}

/** Splits a GLB, or accepts bare JSON. Returns `{ json, bin }`. */
export function parseContainer(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let text = bytes;
  let bin = null;
  if (bytes.length >= 4 && view.getUint32(0, true) === 0x46546c67) {
    if (bytes.length < 20) fail('the GLB header is cut short');
    const version = view.getUint32(4, true);
    if (version !== 2) fail(`this is GLB version ${version}; only version 2 is supported`);
    const end = view.getUint32(8, true);
    if (end > bytes.length) fail(`the GLB is cut short: ${bytes.length} of ${end} bytes`);
    text = null;
    for (let at = 12; at + 8 <= end; ) {
      const length = view.getUint32(at, true);
      const type = view.getUint32(at + 4, true);
      if (length > end - at - 8) fail('a GLB chunk runs past the end of the file');
      const chunk = bytes.subarray(at + 8, at + 8 + length);
      if (type === 0x4e4f534a && !text) text = chunk;
      else if (type === 0x004e4942 && !bin) bin = chunk;
      at += 8 + ((length + 3) & ~3);
    }
    if (!text) fail('the GLB has no JSON chunk');
  }
  const source = new TextDecoder().decode(text);
  let json;
  try {
    json = JSON.parse(source);
  } catch (e) {
    fail(/^\s*</.test(source) ? 'this is a web page or XML, not a glTF file' : `its JSON is broken (${e.message})`);
  }
  if (!json || typeof json !== 'object' || !json.asset) fail('this is not a glTF file');
  if (!String(json.asset.version).startsWith('2.')) fail(`this is glTF ${json.asset.version}; only 2.0 is supported`);
  return { json, bin };
}

function dataUri(uri) {
  const comma = uri.indexOf(',');
  if (comma < 0) fail('a data URI is broken');
  const body = uri.slice(comma + 1);
  try {
    const text = /;base64$/i.test(uri.slice(0, comma)) ? atob(decodeURIComponent(body)) : unescape(body);
    return Uint8Array.from(text, (c) => c.charCodeAt(0));
  } catch {
    return fail('a data URI is broken');
  }
}

const meshoptOf = (view) => view.extensions?.[MESHOPT[0]] ?? view.extensions?.[MESHOPT[1]];

/** A parsed file with its buffers in memory. */
class Document {
  constructor(json, bin) {
    this.json = json;
    this.bin = bin;
    this.buffers = [];
    this.views = [];
    this.accessors = new Map();
    this.decoded = 0;
    this.meshopt = null;
  }

  /** Fetches the buffers its buffer views use, and the meshopt decoder if any view needs it. */
  async open(resolve) {
    const { json } = this;
    const needed = new Set();
    for (const view of json.bufferViews ?? []) {
      const packed = view && meshoptOf(view);
      needed.add((packed ?? view)?.buffer);
      if (packed && !this.meshopt) {
        const { MeshoptDecoder } = await import('./vendor/meshopt_decoder.js');
        await MeshoptDecoder.ready;
        this.meshopt = MeshoptDecoder;
      }
    }
    await Promise.all([...needed].map(async (index) => {
      const buffer = item(json, 'buffers', index, 'a buffer view');
      const size = whole(buffer.byteLength, 0, `buffers[${index}].byteLength`);
      let bytes = this.bin;
      if (typeof buffer.uri === 'string') {
        bytes = /^data:/i.test(buffer.uri) ? dataUri(buffer.uri) : await resolve(buffer.uri);
      } else if (index !== 0 || !bytes) {
        fail(`buffers[${index}] has no data`);
      }
      if (bytes.length < size) fail(`buffers[${index}] is cut short: ${bytes.length} of ${size} bytes`);
      this.buffers[index] = bytes.subarray(0, size);
    }));
  }

  /** Counts what is unpacked, so a tiny file can't ask for gigabytes. */
  #spend(bytes) {
    this.decoded += bytes;
    if (this.decoded > MAX_BYTES * 2) fail('it unpacks to too much data');
  }

  #slice(source, what) {
    const buffer = this.buffers[source.buffer] ?? fail(`${what} has no buffer`);
    const at = whole(source.byteOffset, 0, `${what}.byteOffset`);
    const length = whole(source.byteLength, 0, `${what}.byteLength`);
    if (at + length > buffer.length) fail(`${what} runs past the end of its buffer`);
    return buffer.subarray(at, at + length);
  }

  /** `{ bytes, stride }`; stride 0 means tightly packed. */
  #view(index) {
    if (this.views[index]) return this.views[index];
    const what = `bufferViews[${index}]`;
    const view = item(this.json, 'bufferViews', index, 'an accessor');
    const packed = meshoptOf(view);
    let result;
    if (packed) {
      const { mode, filter = 'NONE' } = packed;
      const count = whole(packed.count, 0, `${what}.count`);
      const stride = whole(packed.byteStride, 0, `${what}.byteStride`);
      const fits = mode === 'ATTRIBUTES' ? stride > 0 && stride <= 256 && stride % 4 === 0
        : (mode === 'TRIANGLES' && count % 3 === 0 || mode === 'INDICES') && (stride === 2 || stride === 4);
      const filtered = filter === 'NONE' || mode === 'ATTRIBUTES'
        && (filter === 'OCTAHEDRAL' && (stride === 4 || stride === 8) || filter === 'QUATERNION' && stride === 8
          || filter === 'EXPONENTIAL' || filter === 'COLOR' && (stride === 4 || stride === 8));
      if (!fits || !filtered) fail(`${what} has meshopt settings that aren't valid`);
      this.#spend(count * stride);
      const bytes = new Uint8Array(count * stride);
      try {
        this.meshopt.decodeGltfBuffer(bytes, count, stride, this.#slice(packed, what), mode, filter);
      } catch {
        fail(`${what} has broken meshopt data`);
      }
      result = { bytes, stride: mode === 'ATTRIBUTES' ? stride : 0 };
    } else {
      result = { bytes: this.#slice(view, what), stride: whole(view.byteStride, 0, `${what}.byteStride`) };
    }
    return (this.views[index] = result);
  }

  /** Copies `count` elements out of a buffer view into `out`, at `slots[i]` if given. */
  #copy(out, source, component, type, count, normalized, what, slots) {
    const [columns, rows] = type;
    const { array: Typed, size } = component;
    const columnBytes = columns > 1 ? (rows * size + 3) & ~3 : rows * size;
    const element = columns * columnBytes;
    const { bytes, stride: given } = this.#view(source.bufferView);
    const stride = given || element;
    const at = whole(source.byteOffset, 0, `${what}.byteOffset`);
    if (stride < element || stride % size) fail(`${what} has a stride of ${stride} for ${element}-byte elements`);
    const span = count ? (count - 1) * stride + element : 0;
    if (at + span > bytes.length) fail(`${what} runs past the end of its buffer view`);

    // Typed arrays need alignment, which a well-formed file has already.
    const start = bytes.byteOffset + at;
    const typed = start % size
      ? new Typed(bytes.slice(at, at + span).buffer)
      : new Typed(bytes.buffer, start, span / size | 0);
    const step = stride / size;
    const columnStep = columnBytes / size;
    const width = columns * rows;
    const scale = normalized ? component.scale : 1;
    for (let i = 0; i < count; i++) {
      const to = (slots ? slots[i] : i) * width;
      const from = i * step;
      for (let c = 0; c < width; c++) {
        const v = typed[from + (columns > 1 ? (c / rows | 0) * columnStep + c % rows : c)];
        // The most negative integer sits just below -1.
        out[to + c] = normalized ? Math.max(v * scale, -1) : v;
      }
    }
  }

  count(index, what) {
    const count = whole(item(this.json, 'accessors', index, what).count, 0, `accessors[${index}].count`);
    if (count > MAX_INDICES) fail(`accessors[${index}] has ${count} elements, which is too many`);
    return count;
  }

  /** Reads an accessor whole, as floats, or as whole numbers when `integers`. */
  read(index, types, what, integers = false) {
    const cached = this.accessors.get(index);
    if (cached && cached.integers === integers && types.includes(cached.type)) return cached.data;
    const accessor = item(this.json, 'accessors', index, what);
    const name = `accessors[${index}]`;
    const count = this.count(index, what);
    if (!types.includes(accessor.type)) fail(`${what} is ${accessor.type}, not ${types.join(' or ')}`);
    const type = TYPES[accessor.type];
    const component = COMPONENTS[accessor.componentType] ?? fail(`${name} has no valid component type`);
    const normalized = accessor.normalized === true;
    if (normalized && !component.scale) fail(`${name} can't be normalised`);
    if (integers && (normalized || component.array === Float32Array)) fail(`${what} is not whole numbers`);

    const width = type[0] * type[1];
    this.#spend(count * width * 4);
    const data = new (integers ? Uint32Array : Float32Array)(count * width);
    if (accessor.bufferView !== undefined) {
      this.#copy(data, accessor, component, type, count, normalized, name);
    }
    const { sparse } = accessor;
    if (sparse) {
      const changed = whole(sparse.count, 0, `${name}.sparse.count`);
      if (changed > count || !sparse.indices || !sparse.values) fail(`${name} has broken sparse data`);
      const places = COMPONENTS[sparse.indices.componentType];
      if (!places || !/^Uint/.test(places.array.name)) fail(`${name} has broken sparse data`);
      this.#spend(changed * 4);
      const slots = new Uint32Array(changed);
      this.#copy(slots, sparse.indices, places, TYPES.SCALAR, changed, false, `${name}.sparse.indices`);
      for (let i = 0; i < changed; i++) if (slots[i] >= count) fail(`${name} has a sparse index out of range`);
      this.#copy(data, sparse.values, component, type, changed, normalized, `${name}.sparse.values`, slots);
    }
    this.accessors.set(index, { integers, type: accessor.type, data });
    return data;
  }
}

/**
 * Reads a glTF or GLB into `{ vertices, indices, radius, warnings, parts }`, where `parts` says which vertices
 * wear which of the file's materials, as `{ material, from, to }`. `resolve(uri)` fetches an
 * external buffer and resolves to a Uint8Array.
 */
export async function loadGltf(bytes, resolve = () => fail('it needs external buffers')) {
  try {
    const { json, bin } = parseContainer(bytes);
    for (const name of json.extensionsRequired ?? []) {
      if (name === DRACO) refuseDraco();
      if (!SUPPORTED.has(name) && !HARMLESS.test(name)) fail(`it needs the glTF extension ${name}, which is not supported`);
    }
    const doc = new Document(json, bin);
    await doc.open(resolve);
    return buildMesh(doc);
  } catch (e) {
    // Anything else means the file's structure surprised us, such as an object where a list belongs.
    throw e instanceof AssetError ? e : new AssetError(`the file is broken (${e.message})`);
  }
}

// ── Scene ───────────────────────────────────────────────────────────────────────────────────────

const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

function multiply(a, b) {
  const out = new Array(16);
  for (let c = 0; c < 16; c += 4) {
    for (let r = 0; r < 4; r++) {
      out[c + r] = a[r] * b[c] + a[r + 4] * b[c + 1] + a[r + 8] * b[c + 2] + a[r + 12] * b[c + 3];
    }
  }
  return out;
}

function localMatrix(node, what) {
  if (node.matrix) return numbers(node.matrix, 16, IDENTITY, `${what}.matrix`);
  const t = numbers(node.translation, 3, [0, 0, 0], `${what}.translation`);
  const s = numbers(node.scale, 3, [1, 1, 1], `${what}.scale`);
  const q = numbers(node.rotation, 4, [0, 0, 0, 1], `${what}.rotation`);
  const n = Math.hypot(...q);
  const [x, y, z, w] = n ? q.map((v) => v / n) : [0, 0, 0, 1];
  return [
    (1 - 2 * (y * y + z * z)) * s[0], 2 * (x * y + z * w) * s[0], 2 * (x * z - y * w) * s[0], 0,
    2 * (x * y - z * w) * s[1], (1 - 2 * (x * x + z * z)) * s[1], 2 * (y * z + x * w) * s[1], 0,
    2 * (x * z + y * w) * s[2], 2 * (y * z - x * w) * s[2], (1 - 2 * (x * x + y * y)) * s[2], 0,
    t[0], t[1], t[2], 1,
  ];
}

/** Maps each node in the scene to its world matrix. */
function placeNodes(json) {
  const world = new Map();
  const nodes = json.nodes ?? [];
  let roots;
  if (json.scenes?.length) {
    roots = item(json, 'scenes', json.scene ?? 0, 'the file').nodes ?? [];
  } else {
    const children = new Set(nodes.flatMap((n) => n?.children ?? []));
    roots = nodes.map((_, i) => i).filter((i) => !children.has(i));
  }
  if (!Array.isArray(roots)) fail('its scene is broken');
  const stack = roots.map((index) => ({ index, parent: null }));
  while (stack.length) {
    const { index, parent } = stack.pop();
    const node = item(json, 'nodes', index, 'the scene');
    if (world.has(index)) fail(`nodes[${index}] appears twice in the scene`);
    const local = localMatrix(node, `nodes[${index}]`);
    const matrix = parent ? multiply(parent, local) : local;
    world.set(index, matrix);
    if (node.children !== undefined && !Array.isArray(node.children)) fail(`nodes[${index}].children is broken`);
    for (const child of node.children ?? []) stack.push({ index: child, parent: matrix });
  }
  return world;
}

/** The joint matrices of a skin in its rest pose, or null if a joint isn't in the scene. */
function restPose(doc, index, world) {
  const skin = item(doc.json, 'skins', index, 'a node');
  if (!Array.isArray(skin.joints) || !skin.joints.every((j) => world.has(j))) return null;
  const inverse = skin.inverseBindMatrices === undefined ? null
    : doc.read(skin.inverseBindMatrices, ['MAT4'], 'inverseBindMatrices');
  if (inverse && inverse.length < skin.joints.length * 16) fail(`skins[${index}] has too few matrices`);
  return skin.joints.map((joint, i) => {
    const m = world.get(joint);
    return inverse ? multiply(m, inverse.subarray(i * 16, i * 16 + 16)) : m;
  });
}

// ── Primitives ──────────────────────────────────────────────────────────────────────────────────

const TRIANGLES = 4;
const STRIP = 5;
const FAN = 6;

function triangleCount(mode, points) {
  if (mode === TRIANGLES) return Math.floor(points / 3);
  return Math.max(points - 2, 0);
}

/** Which uv set the base colour texture reads, and `[a, b, c, d, tx, ty]` to apply to it. */
function uvMapping(json, primitive) {
  if (primitive.material === undefined) return { set: 0, transform: null };
  const info = item(json, 'materials', primitive.material, 'a primitive').pbrMetallicRoughness?.baseColorTexture;
  const change = info?.extensions?.KHR_texture_transform;
  const set = whole(change?.texCoord ?? info?.texCoord, 0, 'texCoord');
  if (!change) return { set, transform: null };
  const [ox, oy] = numbers(change.offset, 2, [0, 0], 'KHR_texture_transform.offset');
  const [sx, sy] = numbers(change.scale, 2, [1, 1], 'KHR_texture_transform.scale');
  const r = change.rotation ?? 0;
  if (!Number.isFinite(r)) fail('KHR_texture_transform.rotation is not a number');
  const cos = Math.cos(r);
  const sin = Math.sin(r);
  // Counter-clockwise as seen on the image, whose v axis points down. Khronos's own renderer does
  // this; the GLSL in the extension's text has the opposite sign.
  return { set, transform: [cos * sx, -sin * sx, sin * sy, cos * sy, ox, oy] };
}

function vertexJobs(doc) {
  const { json } = doc;
  const jobs = [];
  const warnings = [];
  let vertices = 0;
  let indices = 0;
  let placements = 0;
  let lines = 0;
  let morphs = 0;
  const world = json.nodes?.length ? placeNodes(json) : null;
  const placed = world
    ? [...world].map(([index, matrix]) => ({ node: json.nodes[index], matrix })).filter(({ node }) => node.mesh !== undefined)
    : (json.meshes ?? []).map((_, mesh) => ({ node: { mesh }, matrix: IDENTITY }));

  for (const { node, matrix } of placed) {
    const mesh = item(json, 'meshes', node.mesh, 'a node');
    if (!Array.isArray(mesh.primitives)) fail(`meshes[${node.mesh}] has no primitives`);
    const joints = node.skin === undefined ? null : restPose(doc, node.skin, world);
    for (const primitive of mesh.primitives) {
      if (++placements > MAX_PLACEMENTS) fail(`it places over ${MAX_PLACEMENTS} meshes`);
      const mode = primitive?.mode ?? TRIANGLES;
      const attributes = primitive?.attributes;
      if (!attributes || typeof attributes !== 'object') fail(`meshes[${node.mesh}] has a primitive with no attributes`);
      if (primitive.extensions?.[DRACO] && attributes.POSITION !== undefined
        && json.accessors?.[attributes.POSITION]?.bufferView === undefined) {
        refuseDraco();
      }
      if (mode !== TRIANGLES && mode !== STRIP && mode !== FAN) {
        lines++;
        continue;
      }
      if (attributes.POSITION === undefined) continue;
      if (primitive.targets?.length) morphs++;
      const count = doc.count(attributes.POSITION, 'POSITION');
      const points = primitive.indices === undefined ? count : doc.count(primitive.indices, 'indices');
      const triangles = triangleCount(mode, points);
      if (!triangles) continue;
      const flat = attributes.NORMAL === undefined;
      vertices += flat ? triangles * 3 : Math.min(count, triangles * 3);
      indices += triangles * 3;
      if (vertices > MAX_VERTICES || indices > MAX_INDICES) {
        fail(`it has over ${MAX_VERTICES} vertices or ${MAX_INDICES / 3} triangles`);
      }
      jobs.push({ primitive, mode, count, triangles, flat, matrix, joints });
    }
  }
  if (lines) warnings.push(`${lines} primitives of points or lines were skipped`);
  if (morphs) warnings.push('morph targets are ignored');
  if (!jobs.length) fail('it has no triangles');
  return { jobs, vertices, indices, warnings };
}

function buildMesh(doc) {
  const { jobs, vertices: maxVertices, indices: maxIndices, warnings } = vertexJobs(doc);
  const out = new Float32Array(maxVertices * FLOATS);
  const outIndices = new Uint32Array(maxIndices);
  let used = 0;
  let usedIndices = 0;
  let furthest = 0;
  const parts = [];

  // `slot[v]` is where source vertex `v` went, if `stamp[v]` belongs to this primitive. Files often
  // share one large buffer between primitives, and only the vertices a primitive uses are kept.
  const most = jobs.reduce((n, job) => Math.max(n, job.count), 0);
  const slot = new Uint32Array(most);
  const stamp = new Uint32Array(most);
  const blend = new Float64Array(16);

  for (let j = 0; j < jobs.length; j++) {
    const { primitive, mode, count, triangles, flat, joints } = jobs[j];
    const { attributes } = primitive;
    const from = used;
    const attribute = (name, types) => {
      if (attributes[name] === undefined) return null;
      if (doc.count(attributes[name], name) !== count) fail(`${name} and POSITION have different lengths`);
      return doc.read(attributes[name], types, name);
    };
    const positions = doc.read(attributes.POSITION, ['VEC3'], 'POSITION');
    const normals = attribute('NORMAL', ['VEC3']);
    const { set, transform } = uvMapping(doc.json, primitive);
    const uvs = attribute(`TEXCOORD_${set}`, ['VEC2']);
    const indices = primitive.indices === undefined ? null : doc.read(primitive.indices, ['SCALAR'], 'indices', true);
    const skin = [];
    for (let i = 0; joints && attributes[`JOINTS_${i}`] !== undefined; i++) {
      skin.push({
        joints: attribute(`JOINTS_${i}`, ['VEC4']),
        weights: attribute(`WEIGHTS_${i}`, ['VEC4']) ?? fail('a skin has joints but no weights'),
      });
    }
    let m = jobs[j].matrix;
    if (skin.length) m = joints[skin[0].joints[0]] ?? fail('a skin uses a joint that does not exist');
    // A mirrored transform turns triangles inside out, so their winding is reversed.
    const mirrored = m[0] * (m[5] * m[10] - m[6] * m[9]) - m[4] * (m[1] * m[10] - m[2] * m[9])
      + m[8] * (m[1] * m[6] - m[2] * m[5]) < 0;

    const write = (v) => {
      if (skin.length) {
        blend.fill(0);
        for (const { joints: which, weights } of skin) {
          for (let k = v * 4; k < v * 4 + 4; k++) {
            if (!weights[k]) continue;
            const joint = joints[which[k]] ?? fail('a skin uses a joint that does not exist');
            for (let c = 0; c < 16; c++) blend[c] += joint[c] * weights[k];
          }
        }
        m = blend;
      }
      const at = used * FLOATS;
      const x = positions[v * 3];
      const y = positions[v * 3 + 1];
      const z = positions[v * 3 + 2];
      const px = m[0] * x + m[4] * y + m[8] * z + m[12];
      const py = m[1] * x + m[5] * y + m[9] * z + m[13];
      const pz = m[2] * x + m[6] * y + m[10] * z + m[14];
      const distance = px * px + py * py + pz * pz;
      if (!(distance < 1e30)) fail('it has a vertex that is not at a finite position');
      if (distance > furthest) furthest = distance;
      out[at] = px;
      out[at + 1] = py;
      out[at + 2] = pz;
      if (normals) {
        const nx = normals[v * 3];
        const ny = normals[v * 3 + 1];
        const nz = normals[v * 3 + 2];
        // Normals go through the cofactor matrix, which stays right under uneven scale.
        const side = mirrored ? -1 : 1;
        setNormal(
          at + 3,
          side * ((m[5] * m[10] - m[6] * m[9]) * nx + (m[2] * m[9] - m[1] * m[10]) * ny + (m[1] * m[6] - m[2] * m[5]) * nz),
          side * ((m[6] * m[8] - m[4] * m[10]) * nx + (m[0] * m[10] - m[2] * m[8]) * ny + (m[2] * m[4] - m[0] * m[6]) * nz),
          side * ((m[4] * m[9] - m[5] * m[8]) * nx + (m[1] * m[8] - m[0] * m[9]) * ny + (m[0] * m[5] - m[1] * m[4]) * nz),
        );
      }
      if (uvs) {
        const u = uvs[v * 2];
        const w = uvs[v * 2 + 1];
        const tu = transform ? transform[0] * u + transform[2] * w + transform[4] : u;
        const tv = transform ? transform[1] * u + transform[3] * w + transform[5] : w;
        out[at + 6] = Number.isFinite(tu) ? tu : 0;
        out[at + 7] = Number.isFinite(tv) ? tv : 0;
      }
      return used++;
    };

    const vertex = (v) => {
      if (flat) return write(v);
      if (stamp[v] !== j + 1) {
        stamp[v] = j + 1;
        slot[v] = write(v);
      }
      return slot[v];
    };

    for (let t = 0; t < triangles; t++) {
      let a = mode === TRIANGLES ? t * 3 : mode === STRIP ? t : t + 1;
      let b = mode === TRIANGLES ? a + 1 : mode === STRIP ? t + 1 + (t & 1) : t + 2;
      let c = mode === TRIANGLES ? a + 2 : mode === STRIP ? t + 2 - (t & 1) : 0;
      if (indices) {
        a = indices[a];
        b = indices[b];
        c = indices[c];
        if (a >= count || b >= count || c >= count) fail(`an index is past the last of ${count} vertices`);
      }
      // Strips use repeated indices to jump; such a triangle has no area.
      if (a === b || b === c || a === c) continue;
      const first = vertex(a);
      const second = vertex(mirrored ? c : b);
      const third = vertex(mirrored ? b : c);
      if (flat) faceNormal(first * FLOATS);
      outIndices[usedIndices++] = first;
      outIndices[usedIndices++] = second;
      outIndices[usedIndices++] = third;
    }
    parts.push({ material: primitive.material, from, to: used });
  }
  if (!usedIndices) fail('it has no triangles');

  function setNormal(at, x, y, z) {
    const length = Math.hypot(x, y, z);
    const usable = length > 0 && length < Infinity;
    out[at] = usable ? x / length : 0;
    out[at + 1] = usable ? y / length : 1;
    out[at + 2] = usable ? z / length : 0;
  }

  function faceNormal(p) {
    const q = p + FLOATS;
    const r = q + FLOATS;
    const ax = out[q] - out[p];
    const ay = out[q + 1] - out[p + 1];
    const az = out[q + 2] - out[p + 2];
    const bx = out[r] - out[p];
    const by = out[r + 1] - out[p + 1];
    const bz = out[r + 2] - out[p + 2];
    for (let at = p + 3; at <= r + 3; at += FLOATS) {
      setNormal(at, ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx);
    }
  }

  return {
    vertices: used === maxVertices ? out : out.slice(0, used * FLOATS),
    indices: usedIndices === maxIndices ? outIndices : outIndices.slice(0, usedIndices),
    radius: Math.sqrt(furthest),
    warnings,
    parts,
  };
}
