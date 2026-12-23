// KTX2 textures. ASTC, ETC2 and BC levels go to the GPU as they are; Basis Universal files are
// transcoded to whichever of those the device has, by a decoder fetched only when one turns up.
import { AssetError, MAX_BYTES, fetchBytes } from './fetch.js';

const MAGIC = [0xab, 0x4b, 0x54, 0x58, 0x20, 0x32, 0x30, 0xbb, 0x0d, 0x0a, 0x1a, 0x0a];
const MAX_SIZE = 16384;

const SCHEME_NONE = 0;
const SCHEME_BASIS_LZ = 1;
const SCHEME_ZSTD = 2;
const SCHEME_ZLIB = 3;

const MODEL_ETC1S = 163;
const MODEL_UASTC = 166;
const TRANSFER_SRGB = 2;

const fail = (message) => {
  throw new AssetError(message);
};

// Keyed by Vulkan format. Names are WebGPU's; `gl` is the WebGL2 enum; `family` is the feature a
// device must have.
const FORMATS = new Map();
const define = (vk, family, name, gl, block, bytes) => FORMATS.set(vk, { family, name, gl, block, bytes });
const pair = (vk, family, name, gl, glSrgb, block, bytes) => {
  define(vk, family, name, gl, block, bytes);
  define(vk + 1, family, `${name}-srgb`, glSrgb, block, bytes);
};
pair(131, 'bc', 'bc1-rgba-unorm', 0x83f0, 0x8c4c, [4, 4], 8);
pair(133, 'bc', 'bc1-rgba-unorm', 0x83f1, 0x8c4d, [4, 4], 8);
pair(137, 'bc', 'bc3-rgba-unorm', 0x83f3, 0x8c4f, [4, 4], 16);
pair(145, 'bptc', 'bc7-rgba-unorm', 0x8e8c, 0x8e8d, [4, 4], 16);
pair(147, 'etc2', 'etc2-rgb8unorm', 0x9274, 0x9275, [4, 4], 8);
pair(149, 'etc2', 'etc2-rgb8a1unorm', 0x9276, 0x9277, [4, 4], 8);
pair(151, 'etc2', 'etc2-rgba8unorm', 0x9278, 0x9279, [4, 4], 16);
[[4, 4], [5, 4], [5, 5], [6, 5], [6, 6], [8, 5], [8, 6], [8, 8], [10, 5], [10, 6], [10, 8], [10, 10], [12, 10], [12, 12]]
  .forEach((block, i) => pair(157 + i * 2, 'astc', `astc-${block.join('x')}-unorm`, 0x93b0 + i, 0x93d0 + i, block, 16));
for (const [vk, bytes] of [[23, 3], [29, 3], [37, 4], [43, 4]]) define(vk, 'plain', 'rgba8', 0, [1, 1], bytes);

/**
 * What a WebGL2 context or a GPUDevice can sample, as plain data a worker can receive. Asking also
 * turns the WebGL extensions on. With no target, every texture is unpacked to RGBA.
 */
export function textureSupport(target) {
  const none = { api: 'none', astc: false, etc2: false, bc: false, bptc: false, maxSize: MAX_SIZE };
  if (!target) return none;
  if (target.features) {
    const has = (name) => target.features.has(`texture-compression-${name}`);
    return {
      api: 'webgpu', astc: has('astc'), etc2: has('etc2'), bc: has('bc'), bptc: has('bc'),
      maxSize: Math.min(target.limits?.maxTextureDimension2D ?? 8192, MAX_SIZE),
    };
  }
  const has = (name) => !!target.getExtension(name);
  const bc = has('WEBGL_compressed_texture_s3tc');
  return {
    api: 'webgl',
    astc: has('WEBGL_compressed_texture_astc'),
    etc2: has('WEBGL_compressed_texture_etc'),
    bc: has('WEBGL_compressed_texture_s3tc_srgb') && bc,
    bptc: has('EXT_texture_compression_bptc'),
    maxSize: Math.min(target.getParameter(target.MAX_TEXTURE_SIZE), MAX_SIZE),
  };
}

export const isKtx2 = (bytes) => MAGIC.every((b, i) => bytes[i] === b);

/** Reads and checks the header. Levels are `{ offset, length, unpacked, width, height }`, largest first. */
export function parseKtx2(bytes) {
  if (!isKtx2(bytes)) fail('this is not a KTX2 file');
  if (bytes.length < 80) fail('the KTX2 header is cut short');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u32 = (at) => view.getUint32(at, true);
  const u64 = (at) => {
    if (u32(at + 4)) fail('the KTX2 file has a size or offset out of range');
    return u32(at);
  };
  const width = u32(20);
  const height = u32(24);
  if (!width || !height || width > MAX_SIZE || height > MAX_SIZE) fail(`the texture is ${width} by ${height}, which is not usable`);
  if (u32(28) || u32(32) > 1 || u32(36) !== 1) fail('it is a 3D, array or cube texture; only plain 2D ones are supported');
  const count = Math.max(u32(40), 1);
  if (count > 32 - Math.clz32(Math.max(width, height))) fail('the KTX2 file has too many mip levels');
  if (bytes.length < 80 + count * 24) fail('the KTX2 level index is cut short');

  const dfd = u32(48);
  const dfdLength = u32(52);
  if (dfdLength < 28 || dfd + dfdLength > bytes.length) fail('the KTX2 format descriptor is broken');
  const levels = [];
  let total = 0;
  for (let i = 0; i < count; i++) {
    const at = 80 + i * 24;
    const level = {
      offset: u64(at), length: u64(at + 8), unpacked: u64(at + 16),
      width: Math.max(width >> i, 1), height: Math.max(height >> i, 1),
    };
    if (!level.length || level.offset + level.length > bytes.length) fail(`KTX2 level ${i} runs past the end of the file`);
    total += level.unpacked;
    levels.push(level);
  }
  if (total > MAX_BYTES) fail('the texture unpacks to too much data');
  return {
    vkFormat: u32(12), width, height, scheme: u32(44), levels,
    model: bytes[dfd + 12], srgb: bytes[dfd + 14] === TRANSFER_SRGB,
  };
}

// WebGPU, and WebGL for BC, only take a base level made of whole blocks.
const fitsBlocks = (support, { family, block }, { width, height }) =>
  !(support.api === 'webgpu' || family === 'bc' || family === 'bptc')
  || (width % block[0] === 0 && height % block[1] === 0);

const describe = (support, format, base, levels) => ({
  format: support.api === 'webgpu' ? format.name : format.gl,
  width: base.width,
  height: base.height,
  levels,
});

/**
 * Resolves to `{ format, width, height, levels }`, where `format` is a WebGL2 enum or a WebGPU
 * format name, or to `{ pixels, width, height }` in RGBA when the GPU can't take it compressed.
 */
export async function decodeKtx2(bytes, support) {
  const file = parseKtx2(bytes);
  // Levels too large for the device are left out, if a smaller one is there to stand in.
  let first = 0;
  while (first < file.levels.length && Math.max(file.levels[first].width, file.levels[first].height) > support.maxSize) first++;
  if (first === file.levels.length) fail(`the texture is ${file.width} by ${file.height}; this device allows ${support.maxSize}`);

  if (file.vkFormat === 0) {
    if (file.model !== MODEL_ETC1S && file.model !== MODEL_UASTC) {
      fail(`it holds a Basis format this engine does not read (model ${file.model}); use ETC1S or UASTC LDR 4x4`);
    }
    if (file.scheme > SCHEME_ZSTD) fail(`its supercompression (${file.scheme}) is not supported for Basis textures`);
    return transcode(bytes, file, first, support);
  }

  const format = FORMATS.get(file.vkFormat) ?? fail(`its texture format (Vulkan ${file.vkFormat}) is not supported`);
  const base = file.levels[first];
  if (format.family !== 'plain') {
    if (!support[format.family]) {
      fail(`this device can't read ${format.name} textures. A Basis Universal KTX2 works on every device`);
    }
    if (!fitsBlocks(support, format, base)) fail(`${format.name} needs a size in whole blocks, not ${base.width} by ${base.height}`);
  }
  const wanted = format.family === 'plain' ? [base] : file.levels.slice(first);
  const levels = [];
  for (const level of wanted) levels.push(await unpack(bytes, file.scheme, level, format));
  return format.family === 'plain'
    ? { pixels: toRgba(levels[0], format.bytes), width: base.width, height: base.height }
    : describe(support, format, base, levels);
}

async function unpack(bytes, scheme, level, format) {
  const size = Math.ceil(level.width / format.block[0]) * Math.ceil(level.height / format.block[1]) * format.bytes;
  const data = bytes.subarray(level.offset, level.offset + level.length);
  if ((scheme === SCHEME_NONE ? data.length : level.unpacked) !== size) {
    fail(`a ${level.width} by ${level.height} mip level is not ${size} bytes`);
  }
  if (scheme === SCHEME_NONE) return data;
  let out;
  try {
    if (scheme === SCHEME_ZSTD) {
      const { decompress } = await import('./vendor/fzstd.js');
      out = decompress(data, new Uint8Array(size));
    } else if (scheme === SCHEME_ZLIB) {
      out = await inflate(data, size);
    }
  } catch {
    fail('its supercompressed data is broken');
  }
  if (!out) fail(`its supercompression (${scheme}) is not supported`);
  if (out.length !== size) fail('its supercompressed data is broken');
  return out;
}

async function inflate(data, size) {
  const reader = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate')).getReader();
  const out = new Uint8Array(size);
  let at = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return out.subarray(0, at);
    // Throws once the data outgrows the level, which stops a decompression bomb.
    out.set(value, at);
    at += value.length;
  }
}

function toRgba(data, bytes) {
  const pixels = new Uint8ClampedArray((data.length / bytes) * 4);
  if (bytes === 4) pixels.set(data);
  else {
    for (let from = 0, to = 0; from < data.length; from += 3, to += 4) {
      pixels[to] = data[from];
      pixels[to + 1] = data[from + 1];
      pixels[to + 2] = data[from + 2];
      pixels[to + 3] = 255;
    }
  }
  return pixels;
}

// ── Basis Universal ─────────────────────────────────────────────────────────────────────────────

// The transcoder's own numbers for its output formats.
const TO = {
  etc1: 0, etc2: 1, bc1: 2, bc3: 3, bc7: 6, astc: 10, rgba: 13,
};

let transcoder = null;

/** Starts the Basis transcoder once. Node has to pass the wasm's bytes; a browser fetches them. */
export function loadTranscoder(wasmBinary) {
  transcoder ??= (async () => {
    const [{ default: create }, wasm] = await Promise.all([
      import('./vendor/basis_transcoder.js'),
      wasmBinary ?? fetchBytes(new URL('./vendor/basis_transcoder.wasm', import.meta.url).href),
    ]);
    const basis = await create({ wasmBinary: wasm });
    basis.initializeBasis();
    return basis;
  })().catch((e) => {
    transcoder = null;
    throw new AssetError(`the Basis decoder did not start: ${e.message}`, true);
  });
  return transcoder;
}

/** The best format the device has. UASTC is closest to ASTC and BC7; ETC1S is a subset of ETC2. */
function pickTarget(support, { srgb, model }, alpha, base) {
  const etc2 = alpha ? [TO.etc2, 151] : [TO.etc1, 147];
  const bc = alpha ? [TO.bc3, 137] : [TO.bc1, 131];
  const astc = [TO.astc, 157];
  const bc7 = [TO.bc7, 145];
  for (const [to, vk] of model === MODEL_UASTC ? [astc, bc7, etc2, bc] : [etc2, astc, bc, bc7]) {
    const format = FORMATS.get(vk + (srgb ? 1 : 0));
    if (support[format.family] && fitsBlocks(support, format, base)) return { to, format };
  }
  return { to: TO.rgba, format: null };
}

async function transcode(bytes, file, first, support) {
  const basis = await loadTranscoder();
  const base = file.levels[first];
  let source = null;
  try {
    source = new basis.KTX2File(bytes);
    if (!source.isValid() || !source.startTranscoding()) fail('its Basis data is broken');
    const { to, format } = pickTarget(support, file, source.getHasAlpha(), base);
    const levels = [];
    const last = format ? file.levels.length : first + 1;
    for (let i = first; i < last; i++) {
      const out = new Uint8Array(source.getImageTranscodedSizeInBytes(i, 0, 0, to));
      if (!source.transcodeImage(out, i, 0, 0, to, 0, -1, -1)) fail(`its Basis data is broken at mip level ${i}`);
      levels.push(out);
    }
    if (format) return describe(support, format, base, levels);
    return { pixels: new Uint8ClampedArray(levels[0].buffer), width: base.width, height: base.height };
  } catch (e) {
    if (e instanceof AssetError) throw e;
    // The wasm trapped, so its memory can't be trusted for the next file.
    transcoder = null;
    source = null;
    return fail('its Basis data is broken');
  } finally {
    source?.close();
    source?.delete();
  }
}
