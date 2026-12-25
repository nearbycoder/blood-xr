// WebGPU renderer. Implements the renderer interface in docs/ARCHITECTURE.md.
//
// Choosing it: `await createGPURenderer(canvas, { xr: true })` is null unless this browser can also
// show WebGPU in a headset. Null leaves the canvas untouched, so WebGL2 can have it. Request
// the session with `renderer.sessionFeatures` required: a session is WebGPU or WebGL for life, and a
// browser that has XRGPUBinding may still refuse a WebGPU one. Then use WebGL2 on a new canvas.
import * as abi from '../abi.js';
import { OVERLAY_DEPTH, OVERLAY_MATERIALS, SLOTS } from '../overlay.js';
import { Pool } from './pool.js';
import { goreShader, looksShader, sceneShader } from './shaders.js';
import { COMPRESSION, TextureMaker } from './textures.js';
import { NOISE_SIZE, noisePixels } from '../noise.js';
import { isZeroToOne, VIEW_BYTES, VIEW_FLOATS, writeLight, writeView } from './view.js';

const VIEWS = 2;
const MATERIAL_BYTES = 256;
const LOOKS_FLOATS = abi.MAX_MATERIALS * abi.MATERIAL_STRIDE;
const DEPTH_FORMAT = 'depth32float';
// A list that changes every frame is cheapest encoded directly. One that has held still this long is
// recorded once and replayed.
const BUNDLE_AFTER = 3;
// Reading the GPU's clock costs a buffer map, so only some frames do it.
const TIME_EVERY = 8;
const MAX_RECOVERIES = 3;
const SESSION_DEFAULTS = { scale: 1, foveation: 0.5, samples: 4 };

const TRANSPARENT = { r: 0, g: 0, b: 0, a: 0 };
const OPAQUE = { r: 0, g: 0, b: 0, a: 1 };

const DRAW_WORDS = abi.DRAW_STRIDE;
const INSTANCE_BYTES = abi.INSTANCE_STRIDE * 4;
const VERTEX_BYTES = abi.VERTEX_STRIDE * 4;

const VERTEX_BUFFERS = [
  {
    arrayStride: VERTEX_BYTES,
    attributes: [
      { shaderLocation: 0, offset: 0, format: 'float32x3' },
      { shaderLocation: 1, offset: 12, format: 'float32x3' },
      { shaderLocation: 2, offset: 24, format: 'float32x2' },
    ],
  },
  {
    arrayStride: INSTANCE_BYTES,
    stepMode: 'instance',
    attributes: [
      { shaderLocation: 3, offset: abi.INST_POS * 4, format: 'float32x3' },
      { shaderLocation: 4, offset: abi.INST_COLOR * 4, format: 'unorm8x4' },
      { shaderLocation: 5, offset: abi.INST_ROT * 4, format: 'float32x4' },
      { shaderLocation: 6, offset: abi.INST_SCALE * 4, format: 'float32x4' },
    ],
  },
];
/** With `MATF_MORPH` the vertices are bound a second time, further on, for the mesh's other shape. */
const MORPH_BUFFERS = [
  ...VERTEX_BUFFERS,
  {
    arrayStride: VERTEX_BYTES,
    attributes: [
      { shaderLocation: 7, offset: 0, format: 'float32x3' },
      { shaderLocation: 8, offset: 12, format: 'float32x3' },
    ],
  },
];

// The shader premultiplies. Added light leaves alpha alone, so in AR it brightens the room instead of
// hiding it.
const over = { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' };
const BLENDS = {
  [abi.MATF_BLEND]: { color: over, alpha: over },
  [abi.MATF_ADDITIVE]: {
    color: { srcFactor: 'one', dstFactor: 'one' }, alpha: { srcFactor: 'zero', dstFactor: 'one' },
  },
};

/** Whether this browser can put WebGPU in a headset at all. */
export function supportsWebGPUXR() {
  return Boolean(globalThis.navigator?.gpu && globalThis.navigator.xr && globalThis.XRGPUBinding);
}

/**
 * Options: `xr` (null unless WebGPU works in a headset too), `samples` (4, or 0 for no antialiasing),
 * `font` (the atlas's URL), `f16` (false forces 32-bit colour maths), `timing` (false never reads the
 * GPU's clock), `onerror(error)` and `onlost({ message, recovered })`.
 */
export async function createGPURenderer(canvas, options = {}) {
  if (!globalThis.navigator?.gpu || (options.xr && !supportsWebGPUXR())) return null;
  const renderer = new GPURenderer(canvas, options);
  return (await renderer.start()) ? renderer : null;
}

class GPURenderer {
  #canvas;
  #options;
  #disposed = false;
  #recoveries = 0;
  #sources = [];
  #staleExperience = false;
  #sessionOptions = { ...SESSION_DEFAULTS };
  #viewportScale = 1;
  #oldLayer = null;
  #layerTurn = 0;
  #pending = new Set();

  constructor(canvas, options) {
    this.kind = 'webgpu';
    this.#canvas = canvas;
    this.#options = options;
    this.sessionFeatures = ['webgpu'];
    this.capabilities = { multiview: false, msaa: 4, foveation: false, xr: false, textures: [], f16: false };
    /** Of one view of the last frame. `gpuMs` covers every view, and is 0 where it can't be measured. */
    this.stats = { draws: 0, instances: 0, triangles: 0, gpuMs: 0, compiling: 0, bundled: false };
    this.lost = false;
    this.device = null;
    this.session = null;
    // Views and materials are staged here, then uploaded with one write each.
    this.viewData = new Float32Array(VIEWS * VIEW_FLOATS);
    this.materialData = new Float32Array((SLOTS * MATERIAL_BYTES) / 4);
    this.materials = [];
    this.timers = [];
    /** What the host draws over the experience, and whether it must give its meshes and materials again. As in WebGL2. */
    this.overlay = null;
    this.overlayWanted = true;
  }

  // ── Device ───────────────────────────────────────────────────────────────────────────────────

  /** Gets a device and builds everything that lives on it. False if WebGPU isn't usable here. */
  async start() {
    const { gpu } = navigator;
    const want = { powerPreference: 'high-performance' };
    let adapter = null;
    if (supportsWebGPUXR()) {
      adapter = await gpu.requestAdapter({ ...want, xrCompatible: true });
      this.capabilities.xr = Boolean(adapter);
      if (!adapter && this.#options.xr) return false;
    }
    adapter ??= await gpu.requestAdapter(want);
    if (!adapter) return false;
    const has = (feature) => adapter.features.has(feature);
    const f16 = has('shader-f16') && this.#options.f16 !== false;
    const timing = has('timestamp-query') && this.#options.timing !== false;
    const textures = COMPRESSION.filter(has);
    const requiredFeatures = [...textures, ...(f16 ? ['shader-f16'] : []), ...(timing ? ['timestamp-query'] : [])];
    let device;
    try {
      device = await adapter.requestDevice({ label: 'Blood XR', requiredFeatures });
    } catch {
      return false;
    }
    Object.assign(this.capabilities, { textures: textures.map((name) => name.slice(20)), f16 });
    this.device = device;
    device.onuncapturederror = (event) => this.#report(event.error);
    device.lost.then((info) => this.#onLost(device, info));
    await this.#build(f16, timing);
    // The canvas comes last, so that wherever WebGPU turns out not to work it is still free for WebGL2.
    const works = this.flat.pipelines.skyPipeline && this.flat.pipelines.ready.size > 0;
    this.context ??= works ? this.#canvas.getContext('webgpu') : null;
    if (!works || !this.context) {
      this.device = null;
      device.destroy();
      return false;
    }
    this.context.configure({ device, format: this.flat.pipelines.format, alphaMode: 'opaque' });
    this.lost = false;
    this.#sources.forEach((source, id) => this.#makeTexture(id, source));
    return true;
  }

  async #build(f16, timing) {
    const { device } = this;
    const { UNIFORM, COPY_DST, COPY_SRC, VERTEX, INDEX, QUERY_RESOLVE, MAP_READ } = GPUBufferUsage;
    const buffer = (label, size, usage) => device.createBuffer({ label, size, usage });

    this.#pending.clear();
    // Goes up whenever recorded commands would no longer be right.
    this.epoch = 0;
    this.lastDraws = null;
    this.drawCount = 0;
    this.meshes = [];
    this.overlayMeshes = [];
    this.overlayWanted = true;
    this.overlayVertices = new Pool(device, 'overlay vertices', VERTEX, 1 << 16);
    this.overlayIndices = new Pool(device, 'overlay indices', INDEX, 1 << 14);
    this.overlayInstances = null;
    this.textures = [];
    this.materials = [];
    this.instances = null;
    this.blend = abi.BLEND_OPAQUE;
    this.fontAsked = false;
    this.vertexPool = new Pool(device, 'vertices', VERTEX, 1 << 20);
    this.indexPool = new Pool(device, 'indices', INDEX, 1 << 18);
    this.viewBuffer = buffer('views', this.viewData.byteLength, UNIFORM | COPY_DST);
    this.materialBuffer = buffer('materials', this.materialData.byteLength, UNIFORM | COPY_DST);
    this.looksBuffer = buffer('looks', LOOKS_FLOATS * 4, UNIFORM | COPY_DST);

    const { VERTEX: VS, FRAGMENT: FS } = GPUShaderStage;
    this.viewLayout = device.createBindGroupLayout({
      label: 'view',
      entries: [{ binding: 0, visibility: VS | FS, buffer: { minBindingSize: VIEW_BYTES } }],
    });
    // The second kind holds every material, for meshes whose vertices choose among them.
    [this.materialLayout, this.looksLayout] = [abi.MATERIAL_STRIDE * 4, LOOKS_FLOATS * 4].map((minBindingSize) => device.createBindGroupLayout({
      label: 'material',
      entries: [
        { binding: 0, visibility: VS | FS, buffer: { minBindingSize } },
        { binding: 1, visibility: FS, sampler: {} },
        { binding: 2, visibility: FS, texture: {} },
        ...[3, 4, 5, 6].map((binding) => ({ binding, visibility: FS, texture: {} })),
      ],
    }));
    [this.layout, this.looksPipelineLayout] = [this.materialLayout, this.looksLayout].map((layout) => (
      device.createPipelineLayout({ bindGroupLayouts: [this.viewLayout, layout] })));
    this.viewGroups = [];
    for (let i = 0; i < VIEWS; i++) {
      this.viewGroups[i] = device.createBindGroup({
        label: `view ${i}`,
        layout: this.viewLayout,
        entries: [{
          binding: 0, resource: { buffer: this.viewBuffer, offset: i * VIEW_FLOATS * 4, size: VIEW_FLOATS * 4 },
        }],
      });
    }
    const linear = { minFilter: 'linear', magFilter: 'linear', mipmapFilter: 'linear' };
    const repeat = { addressModeU: 'repeat', addressModeV: 'repeat' };
    this.imageSampler = device.createSampler({ label: 'image', ...linear, ...repeat, maxAnisotropy: 4 });
    this.fontSampler = device.createSampler({ label: 'font', ...linear });
    this.maker = new TextureMaker(device);
    this.white = this.maker.solid('white', 255, 255, 255, 255);
    this.blank = this.maker.solid('no font', 0, 0, 0, 0);
    this.noise = null;
    this.module = device.createShaderModule({ label: 'scene', code: sceneShader(f16) });
    this.goreModule = null;
    this.looksModule = null;
    this.f16 = f16;

    this.timers = [];
    if (timing) {
      this.querySet = device.createQuerySet({ label: 'frame time', type: 'timestamp', count: 2 });
      this.queryBuffer = buffer('frame time', 16, QUERY_RESOLVE | COPY_SRC);
      const reader = () => new Timer(buffer('frame time read', 16, COPY_DST | MAP_READ), this.stats);
      this.timers.push(reader(), reader());
    }
    this.untilTiming = 0;

    const format = navigator.gpu.getPreferredCanvasFormat();
    this.xr = this.layer = this.binding = this.#oldLayer = null;
    this.pipelineSets = [];
    this.flat = new Target(this.#pipelines(format, sampleCount(this.#options.samples)));
    // Waiting for these means a shader that doesn't compile is known now, not on some later frame.
    await Promise.all([
      this.flat.pipelines.sky,
      this.#pipeline(this.flat.pipelines, pipelineKey(abi.SHADE_LIT, 0, false)),
      this.maker.prepare(),
    ]);
  }

  #report(error) {
    if (this.#options.onerror) this.#options.onerror(error);
    else console.error(`WebGPU: ${error.message}`);
  }

  // Meshes and materials come back from the experience on the next frame, so nothing keeps a second
  // copy of them. Textures come back from their sources, if the page hasn't closed them.
  async #onLost(device, { message }) {
    if (this.#disposed || device !== this.device) return;
    this.lost = true;
    let recovered = false;
    let reason = message || 'The GPU device was lost.';
    if (this.#recoveries++ < MAX_RECOVERIES) {
      try {
        recovered = await this.start();
        this.#staleExperience = recovered;
        // A session that has ended meanwhile can't be drawn to, but the page still can.
        if (recovered && this.session) await this.#makeLayer().catch((error) => this.#report(error));
      } catch (error) {
        recovered = false;
        reason += ` Recovery failed: ${error.message}`;
      }
    }
    this.lost = !recovered;
    if (this.#options.onlost) this.#options.onlost({ message: reason, recovered });
    else console[recovered ? 'warn' : 'error'](`WebGPU: ${reason}`);
  }

  /** Gets ready to draw `x`, whose materials it has been given. Returns how many things are still on their way. */
  prepare() { return this.#pending.size; }

  /** Resolves once everything the current materials need has compiled and loaded. */
  async ready() {
    while (this.#pending.size) await Promise.all(this.#pending);
  }

  dispose() {
    this.#disposed = true;
    this.unbindSession();
    this.context?.unconfigure();
    this.device?.destroy();
    this.lost = true;
  }

  // ── Resources ────────────────────────────────────────────────────────────────────────────────

  /** Frees every mesh, material and texture, for the next experience. Pipelines, the font and the overlay stay. */
  reset() {
    this.vertexPool.reset();
    this.indexPool.reset();
    this.meshes = [];
    // The overlay's come after the experience's, so these leave a gap.
    for (let i = 0; i < abi.MAX_MATERIALS; i++) {
      this.materials[i] = undefined;
      for (const set of this.pipelineSets) set.byMaterial[i] = null;
    }
    const shared = (id) => id === abi.TEX_FONT || id >= abi.TEX_OVERLAY;
    this.textures.forEach((texture, id) => shared(id) || texture.destroy());
    for (const list of [this.textures, this.#sources]) list.forEach((_, id) => { if (!shared(id)) delete list[id]; });
    this.drawCount = 0;
    this.epoch++;
  }

  setMesh(id, vertices, indices) {
    this.#putMesh(this.meshes, this.vertexPool, this.indexPool, id, vertices, indices);
  }

  setOverlayMesh(id, vertices, indices) {
    this.#putMesh(this.overlayMeshes, this.overlayVertices, this.overlayIndices, id, vertices, indices);
  }

  #putMesh(meshes, vertexPool, indexPool, id, vertices, indices) {
    const { queue } = this.device;
    let mesh = meshes[id];
    if (!mesh || mesh.vertexRoom < vertices.byteLength || mesh.indexRoom < indices.byteLength) {
      // A mesh that has outgrown its place will probably grow again. Its old place is not reused.
      const room = (bytes, stride) => (mesh ? Math.ceil((bytes * 1.5) / stride) * stride : bytes);
      const vertexRoom = room(vertices.byteLength, VERTEX_BYTES);
      const indexRoom = room(indices.byteLength, 4);
      mesh = {
        vertexRoom,
        indexRoom,
        baseVertex: vertexPool.reserve(vertexRoom) / VERTEX_BYTES,
        firstIndex: indexPool.reserve(indexRoom) / 4,
        count: -1,
        half: 0,
      };
      meshes[id] = mesh;
    }
    const half = vertices.byteLength / 2;
    if (mesh.half !== half) {
      mesh.half = half;
      this.epoch++;
    }
    queue.writeBuffer(vertexPool.buffer, mesh.baseVertex * VERTEX_BYTES, vertices);
    queue.writeBuffer(indexPool.buffer, mesh.firstIndex * 4, indices);
    if (mesh.count !== indices.length) {
      mesh.count = indices.length;
      this.epoch++;
    }
  }

  /**
   * Sets a mesh that changes all the time: the first `words` floats of `vertices` and the first
   * `count` of `indices`. The arrays keep their size from call to call, so its place is made once.
   */
  streamMesh(id, vertices, words, indices, count) {
    const { queue } = this.device;
    let mesh = this.meshes[id];
    if (!mesh || mesh.vertexRoom < vertices.byteLength || mesh.indexRoom < indices.byteLength) {
      mesh = this.meshes[id] = {
        vertexRoom: vertices.byteLength,
        indexRoom: indices.byteLength,
        baseVertex: this.vertexPool.reserve(vertices.byteLength) / VERTEX_BYTES,
        firstIndex: this.indexPool.reserve(indices.byteLength) / 4,
        count: -1,
      };
      this.epoch++;
    }
    if (words) queue.writeBuffer(this.vertexPool.buffer, mesh.baseVertex * VERTEX_BYTES, vertices, 0, words);
    if (count) queue.writeBuffer(this.indexPool.buffer, mesh.firstIndex * 4, indices, 0, count);
    if (mesh.count !== count) {
      mesh.count = count;
      this.epoch++;
    }
  }

  setMaterials(table, total) {
    this.#putMaterials(table, Math.min(total, abi.MAX_MATERIALS), 0);
  }

  setOverlayMaterials(table, total) {
    this.#putMaterials(table, Math.min(total, OVERLAY_MATERIALS), abi.MAX_MATERIALS);
  }

  #putMaterials(table, count, base) {
    const { materialData: data } = this;
    for (let i = base; i < base + count; i++) {
      const from = (i - base) * abi.MATERIAL_STRIDE;
      const to = (i * MATERIAL_BYTES) / 4;
      for (let k = 0; k < abi.MATERIAL_STRIDE; k++) data[to + k] = table[from + k];
      const shade = table[from + abi.MAT_SHADE];
      this.#fillDefaults(shade, to);
      const letters = shade === abi.SHADE_TEXT || shade === abi.SHADE_INLAY;
      const texture = letters ? abi.TEX_FONT : table[from + abi.MAT_TEXTURE];
      if (shade === abi.SHADE_WORN || shade === abi.SHADE_TOWN || shade === abi.SHADE_FINE || shade >= abi.SHADE_STONE && shade <= abi.SHADE_INLAY) this.#needNoise();
      const material = (this.materials[i] ??= { key: -1, texture: -1, room: -1, transparent: false, morph: false, group: null });
      const flags = table[from + abi.MAT_FLAGS];
      const key = pipelineKey(shade, flags, texture > 0, table[from + abi.MAT_PARAMS + 1]) | (flags & abi.MATF_ROUND ? ROUND : 0)
        | (flags & abi.MATF_LAMP && (shade === abi.SHADE_LIT || shade === abi.SHADE_WET || shade === abi.SHADE_MADE) ? LAMPLIT : 0)
        | (flags & abi.MATF_SOFT && shade === abi.SHADE_GLOW ? SOFT : 0)
        | (flags & abi.MATF_CARD && shade !== abi.SHADE_BEAM && !(flags & (abi.MATF_TUBE | abi.MATF_ROUND)) ? CARD : 0)
        | (flags & abi.MATF_LOOKS && takesLooks(shade, texture) ? LOOKS : 0);
      if (material.key !== key) {
        // Which buffer it reads its numbers from.
        if ((material.key ^ key) & LOOKS) material.texture = -1;
        material.key = key;
        material.morph = ((key >> 3) & abi.MATF_MORPH) !== 0;
        material.transparent = ((key >> 3) & (abi.MATF_BLEND | abi.MATF_ADDITIVE)) !== 0;
        for (const set of this.pipelineSets) {
          this.#pipeline(set, key);
          this.#usePipelines(set);
        }
      }
      // The other two pictures of a fine thing come after its texture, and a parameter names the room's.
      const room = shade === abi.SHADE_FINE ? table[from + abi.MAT_PARAMS] : -1;
      if (material.texture !== texture || material.room !== room) {
        material.texture = texture;
        material.room = room;
        this.#bindMaterial(i);
      }
      if (texture === abi.TEX_FONT) this.#loadFont();
    }
    if (base === 0) this.#gatherLooks(count);
    const at = base * MATERIAL_BYTES;
    this.device.queue.writeBuffer(this.materialBuffer, at, data, at / 4, (count * MATERIAL_BYTES) / 4);
  }

  /** The world's materials without the gaps, for meshes whose vertices choose among them. */
  #gatherLooks(count) {
    if (!this.materials.slice(0, count).some((m) => m.key & LOOKS)) return;
    const { materialData: data } = this;
    this.looks ??= new Float32Array(LOOKS_FLOATS);
    for (let i = 0; i < count; i++) {
      const from = (i * MATERIAL_BYTES) / 4;
      for (let k = 0; k < abi.MATERIAL_STRIDE; k++) this.looks[i * abi.MATERIAL_STRIDE + k] = data[from + k];
    }
    this.device.queue.writeBuffer(this.looksBuffer, 0, this.looks);
  }

  /** Makes what any world may turn out to need, at a moment when no frame waits for it. */
  stock() { this.#needNoise(); }

  /** Makes the pattern that surfaces share, the first time a material asks for it. */
  #needNoise() {
    if (this.noise) return;
    const size = NOISE_SIZE;
    this.noise = this.maker.pattern('noise', size, noisePixels());
    for (let i = 0; i < this.materials.length; i++) if (this.materials[i]?.group) this.#bindMaterial(i);
  }

  /** The numbers a material may leave at zero, the same as in WebGL2. */
  #fillDefaults(shade, at) {
    const { materialData: data } = this;
    const p = at + abi.MAT_PARAMS;
    // Smoother than this and the highlight's peak leaves the range of a 16-bit float.
    data[at + abi.MAT_ROUGHNESS] = Math.max(data[at + abi.MAT_ROUGHNESS], 0.1);
    if (shade === abi.SHADE_GLOW && data[at + abi.MAT_FLAGS] & abi.MATF_SOFT) data[p + 2] ||= 1;
    else if (shade === abi.SHADE_GLOW) {
      data[p] ||= 1.8;
      data[p + 1] ||= 2.5;
    } else if (shade === abi.SHADE_GRID) {
      data[p] ||= 1;
      data[p + 1] ||= 0.02;
      if (data[p + 3] <= data[p + 2]) data[p + 3] = data[p + 2] + 40;
    }
  }

  #bindMaterial(i) {
    const material = this.materials[i];
    const font = material.texture === abi.TEX_FONT;
    const texture = this.textures[material.texture] ?? (font ? this.blank : this.white);
    material.group = this.device.createBindGroup({
      label: `material ${i}`,
      layout: material.key & LOOKS ? this.looksLayout : this.materialLayout,
      entries: [
        {
          binding: 0,
          resource: material.key & LOOKS ? { buffer: this.looksBuffer }
            : { buffer: this.materialBuffer, offset: i * MATERIAL_BYTES, size: abi.MATERIAL_STRIDE * 4 },
        },
        { binding: 1, resource: font ? this.fontSampler : this.imageSampler },
        { binding: 2, resource: texture.createView() },
        { binding: 3, resource: (this.noise ?? this.white).createView() },
        ...[material.texture + 1, material.texture + 2, material.room].map((id, k) => (
          { binding: 4 + k, resource: ((material.room >= 0 && this.textures[id]) || this.white).createView() })),
      ],
    });
    this.epoch++;
  }

  /** The source is kept, not copied: it refills the texture if the GPU device is lost. */
  setTexture(id, source) {
    this.#sources[id] = source;
    this.#makeTexture(id, source);
  }

  #makeTexture(id, source) {
    // Recovery makes every texture again.
    if (this.lost) return;
    const old = this.textures[id];
    let texture;
    try {
      texture = this.maker.make(`texture ${id}`, source, id === abi.TEX_FONT, old);
    } catch (error) {
      this.#report(error);
      return;
    }
    if (texture === old) return;
    this.textures[id] = texture;
    for (let i = 0; i < this.materials.length; i++) {
      const { texture: of = -1, room = -1 } = this.materials[i] ?? {};
      if (of === id || (room >= 0 && (room === id || of + 1 === id || of + 2 === id))) this.#bindMaterial(i);
    }
    old?.destroy();
  }

  // Text is invisible until the atlas arrives, and stays so if there isn't one.
  #loadFont() {
    if (this.fontAsked || this.textures[abi.TEX_FONT]) return;
    this.fontAsked = true;
    const url = this.#options.font ?? new URL('../../assets/font/atlas.png', import.meta.url);
    this.#track(
      fetch(url)
        .then((response) => (response.ok ? response.blob() : Promise.reject(new Error(`HTTP ${response.status}`))))
        .then((blob) => createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' }))
        .then((image) => this.#sources[abi.TEX_FONT] || this.setTexture(abi.TEX_FONT, image))
        .catch((error) => console.warn(`No font atlas at ${url}, so text won't show: ${error.message}`)),
    );
  }

  #track(promise) {
    this.#pending.add(promise);
    promise.finally(() => this.#pending.delete(promise)).catch(() => {});
    return promise;
  }

  // ── Pipelines ────────────────────────────────────────────────────────────────────────────────

  /** The pipelines for one kind of target. The canvas and the headset usually share a set. */
  #pipelines(format, samples) {
    let set = this.pipelineSets.find((s) => s.format === format && s.samples === samples);
    if (set) return set;
    set = { format, samples, compiling: new Map(), ready: new Map(), byMaterial: [], sky: null, skyPipeline: null };
    this.pipelineSets.push(set);
    set.sky = this.#compile(set, {
      label: 'sky',
      layout: this.device.createPipelineLayout({ bindGroupLayouts: [this.viewLayout] }),
      vertex: { module: this.module, entryPoint: 'sky_vertex' },
      fragment: { module: this.module, entryPoint: 'sky_fragment', targets: [{ format }] },
      depthStencil: { format: DEPTH_FORMAT, depthCompare: 'greater-equal', depthWriteEnabled: false },
    }).then((pipeline) => {
      set.skyPipeline = pipeline;
      this.epoch++;
    });
    for (const material of this.materials) if (material) this.#pipeline(set, material.key);
    this.#usePipelines(set);
    return set;
  }

  /** Starts compiling a pipeline unless it exists. Its draws are skipped until it is ready. */
  #pipeline(set, key) {
    const known = set.compiling.get(key);
    if (known) return known;
    const shade = (key & 7) | (((key >> HIGH_SHIFT) & 15) << 3);
    const more = shade >= abi.SHADE_FLESH && shade <= abi.SHADE_BLOOD;
    const flags = (key >> 3) & FLAGS;
    const additive = (flags & abi.MATF_ADDITIVE) !== 0;
    const blend = BLENDS[additive ? abi.MATF_ADDITIVE : flags & abi.MATF_BLEND];
    const twoSided = (flags & abi.MATF_TWO_SIDED) !== 0;
    const cut = (flags & abi.MATF_CUT) !== 0;
    const made = (key & MADE) !== 0;
    const morph = (flags & abi.MATF_MORPH) !== 0;
    if (more) this.goreModule ??= this.device.createShaderModule({ label: 'gore', code: goreShader(this.f16) });
    const looks = (key & LOOKS) !== 0;
    if (looks) this.looksModule ??= this.device.createShaderModule({ label: 'looks', code: looksShader(this.f16) });
    const module = more ? this.goreModule : looks ? this.looksModule : this.module;
    const promise = this.#compile(set, {
      label: `shade ${shade}, flags ${flags}`,
      layout: looks ? this.looksPipelineLayout : this.layout,
      vertex: {
        module,
        entryPoint: more ? 'vertex_gore' : morph ? 'vertex_morph' : 'vertex',
        buffers: morph && !more ? MORPH_BUFFERS : VERTEX_BUFFERS,
        constants: { SHADE: shade, CUT: +cut, TUBE: +((flags & abi.MATF_TUBE) !== 0), ...(more ? {} : { ROUND: +((key & ROUND) !== 0), MADE: +made, CARD: +((key & CARD) !== 0) }) },
      },
      fragment: {
        module,
        entryPoint: more ? 'fragment_gore' : 'fragment',
        constants: {
          SHADE: shade, BLEND: +(blend !== undefined), ADDITIVE: +additive, TWO_SIDED: +(twoSided && !cut),
          TEXTURED: +((key & TEXTURED) !== 0), CUT: +cut,
          MADE: +made, PATTERN: made ? (key >> PATTERN_SHIFT) & PATTERNS : 0,
          ...(more ? {} : { LAMPLIT: +((key & LAMPLIT) !== 0), SOFT: +((key & SOFT) !== 0) }),
        },
        targets: [{ format: set.format, blend }],
      },
      primitive: { cullMode: twoSided || cut ? 'none' : 'back' },
      depthStencil: {
        format: DEPTH_FORMAT, depthCompare: 'greater-equal', depthWriteEnabled: (flags & abi.MATF_NO_DEPTH_WRITE) === 0,
      },
    }).then((pipeline) => {
      set.ready.set(key, pipeline);
      this.#usePipelines(set);
    });
    set.compiling.set(key, promise);
    return promise;
  }

  /** Reports a failure and resolves to null, so one bad pipeline costs its own draws and no others. */
  #compile(set, descriptor) {
    const { device } = this;
    descriptor.multisample = { count: set.samples };
    return this.#track(device.createRenderPipelineAsync(descriptor).catch((error) => {
      if (device === this.device && !this.lost) this.#report(error);
      return null;
    }));
  }

  /** Keeps one array of pipelines by material, so drawing never looks one up by key. */
  #usePipelines(set) {
    for (let i = 0; i < this.materials.length; i++) {
      const key = this.materials[i]?.key;
      if (key === undefined) { set.byMaterial[i] = null; continue; }
      // Until its own is there, one without the pattern shows a surface that is being made plain,
      // which is better than a car with no body.
      const plain = key & ~(abi.MATF_TWO_SIDED << 3 | PATTERNS << PATTERN_SHIFT);
      set.byMaterial[i] = set.ready.get(key) ?? (key & (MADE | abi.MATF_TWO_SIDED << 3) ? set.ready.get(plain) ?? set.ready.get(plain & ~MADE) : null) ?? null;
    }
    this.epoch++;
  }

  // ── Frames ───────────────────────────────────────────────────────────────────────────────────

  /** Uploads this frame's instances once, however many views follow. */
  begin(x) {
    if (this.lost) return;
    if (this.#staleExperience && !x.blank) {
      this.#staleExperience = false;
      x.meshRev = -1;
      x.materialRev = -1;
      x.meshRevs.length = 0;
      x.sync(this);
    }
    const { queue } = this.device;
    if (!this.instances || this.instances.size < x.inst.byteLength) {
      this.instances?.destroy();
      this.instances = this.device.createBuffer({
        label: 'instances', size: x.inst.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
      });
      this.epoch++;
    }
    const used = Math.min(x.out[abi.OUT_INSTANCES] * abi.INSTANCE_STRIDE, x.inst.length);
    if (used) queue.writeBuffer(this.instances, 0, x.inst, 0, used);
    this.#compareDraws(x);
    const { overlay } = this;
    if (!overlay) return;
    this.overlayInstances ??= this.device.createBuffer({
      label: 'overlay instances', size: overlay.inst.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
    });
    if (overlay.instanceCount) queue.writeBuffer(this.overlayInstances, 0, overlay.inst, 0, overlay.instanceCount * abi.INSTANCE_STRIDE);
  }

  #compareDraws(x) {
    const count = x.out[abi.OUT_DRAWS];
    const words = count * DRAW_WORDS;
    if (!this.lastDraws || this.lastDraws.length < x.draws.length) {
      this.lastDraws = new Uint32Array(x.draws.length);
      this.drawCount = -1;
    }
    const last = this.lastDraws;
    let same = count === this.drawCount;
    for (let i = 0; i < words; i++) {
      if (last[i] !== x.draws[i]) {
        last[i] = x.draws[i];
        same = false;
      }
    }
    this.drawCount = count;
    const blend = x.input[abi.IN_BLEND];
    if (blend !== this.blend) {
      this.blend = blend;
      same = false;
    }
    if (!same) this.epoch++;
  }

  /** Draws view 0 to the canvas. */
  drawFlat(x) {
    const canvas = this.#canvas;
    if (this.lost || !canvas.width || !canvas.height) return;
    const target = this.flat;
    writeLight(this.viewData, 0, x.env, this.blend, x.input[abi.IN_TIME]);
    writeView(this.viewData, 0, x.input, 0, false);
    this.device.queue.writeBuffer(this.viewBuffer, 0, this.viewData, 0, VIEW_FLOATS);
    this.#attach(target, canvas.width, canvas.height);
    const encoder = this.device.createCommandEncoder();
    const timer = this.#timer();
    this.#prepare(target);
    this.#pass(encoder, target, 0, this.context.getCurrentTexture().createView(), null, timer?.whole);
    this.#submit(encoder, timer);
  }

  /**
   * Takes over an immersive session's output. `scale` multiplies the recommended resolution,
   * `foveation` runs 0 to 1 and `samples` is 4, or 0 for no antialiasing.
   */
  async bindSession(session, options = {}) {
    if (session.enabledFeatures && !session.enabledFeatures.includes('webgpu')) {
      throw new Error("This session wasn't granted the 'webgpu' feature, so it needs the WebGL2 renderer.");
    }
    for (const name in SESSION_DEFAULTS) this.#sessionOptions[name] = options[name] ?? SESSION_DEFAULTS[name];
    this.#viewportScale = 1;
    this.session = session;
    try {
      await this.#makeLayer();
    } catch (error) {
      this.unbindSession();
      throw error;
    }
    return this.capabilities;
  }

  async #makeLayer() {
    const { session, device } = this;
    const turn = ++this.#layerTurn;
    const { scale, foveation, samples } = this.#sessionOptions;
    const binding = new XRGPUBinding(session, device);
    // The shader applies the sRGB curve itself, so it needs an 8-bit target; a float one is linear.
    const preferred = binding.getPreferredColorFormat();
    const colorFormat = preferred.endsWith('8unorm') ? preferred : 'rgba8unorm';
    const target = new Target(this.#pipelines(colorFormat, sampleCount(samples)));
    await Promise.all([target.pipelines.sky, ...target.pipelines.compiling.values()]);
    // Overtaken while compiling: by a newer setting, the session's end or a lost device.
    if (turn !== this.#layerTurn || this.session !== session || this.device !== device) return;
    // No depth format: asking for one promises the compositor real depth, and WebGPU can't resolve a
    // multisampled depth buffer into it.
    const layer = binding.createProjectionLayer({ colorFormat, scaleFactor: scale });
    if (typeof layer.fixedFoveation === 'number') layer.fixedFoveation = foveation;
    session.updateRenderState({ layers: [layer] });
    this.xr?.release();
    // If the last replacement hasn't been taken up yet, it never will be.
    if (this.#oldLayer) this.layer.destroy?.();
    else this.#oldLayer = this.layer;
    this.binding = binding;
    this.layer = layer;
    this.xr = target;
    this.capabilities.foveation = typeof layer.fixedFoveation === 'number';
    this.capabilities.msaa = target.pipelines.samples;
  }

  #remakeLayer() {
    if (this.session && !this.lost) this.#track(this.#makeLayer().catch((error) => this.#report(error)));
  }

  /** 0 for none, 1 for the most. Takes effect next frame, for free. */
  get foveation() {
    return this.#sessionOptions.foveation;
  }

  set foveation(value) {
    this.#sessionOptions.foveation = Math.max(0, Math.min(1, value));
    if (this.capabilities.foveation && this.layer) this.layer.fixedFoveation = this.#sessionOptions.foveation;
  }

  /** Multiplies the recommended resolution. Allocates new textures, so expect a dropped frame. */
  get scale() {
    return this.#sessionOptions.scale;
  }

  set scale(value) {
    if (value === this.scale) return;
    this.#sessionOptions.scale = value;
    this.#remakeLayer();
  }

  /** Several of `foveation`, `scale` and `samples` at once, so that new textures are made only once. */
  adjust({ foveation = this.foveation, scale = this.scale, samples = this.samples }) {
    this.foveation = foveation;
    if (scale === this.scale && samples === this.samples) return;
    this.#sessionOptions.scale = scale;
    this.#sessionOptions.samples = samples;
    this.#remakeLayer();
  }

  /** MSAA samples per pixel, 4 or 0. Allocates, like `scale`. */
  get samples() {
    return this.#sessionOptions.samples;
  }

  set samples(value) {
    if (value === this.samples) return;
    this.#sessionOptions.samples = value;
    this.#remakeLayer();
  }

  /** Draws into part of the texture, 0 to 1. Free to change every frame, where the browser allows it. */
  get viewportScale() {
    return this.#viewportScale;
  }

  set viewportScale(value) {
    this.#viewportScale = Math.max(0.1, Math.min(1, value));
  }

  drawXR(x, frame, pose) {
    if (this.lost || !this.xr) return;
    const { views } = pose;
    const count = Math.min(views.length, VIEWS);
    const { renderState } = this.session;
    // A replaced layer stays on show until the browser takes up the new one.
    if (this.#oldLayer && renderState.layers?.[0] === this.layer) {
      this.#oldLayer.destroy?.();
      this.#oldLayer = null;
    }
    if (this.#viewportScale !== 1) {
      for (let i = 0; i < count; i++) views[i].requestViewportScale?.(this.#viewportScale);
    }
    const near = renderState.depthNear;
    for (let i = 0; i < count; i++) {
      const projection = abi.IN_VIEWS + i * abi.VIEW_STRIDE + 16;
      writeLight(this.viewData, i * VIEW_FLOATS, x.env, this.blend, x.input[abi.IN_TIME]);
      writeView(this.viewData, i * VIEW_FLOATS, x.input, i, isZeroToOne(x.input, projection, near));
    }
    this.device.queue.writeBuffer(this.viewBuffer, 0, this.viewData, 0, count * VIEW_FLOATS);
    const encoder = this.device.createCommandEncoder();
    const timer = this.#timer();
    for (let i = 0; i < count; i++) {
      const image = this.binding.getViewSubImage(this.layer, views[i]);
      const { colorTexture } = image;
      if (i === 0) {
        this.#attach(this.xr, colorTexture.width, colorTexture.height);
        this.#prepare(this.xr);
      }
      const last = i === count - 1;
      const time = i === 0 ? (last ? timer?.whole : timer?.first) : last ? timer?.last : undefined;
      this.#pass(encoder, this.xr, i, colorTexture.createView(image.getViewDescriptor()), image.viewport, time);
    }
    this.#submit(encoder, timer);
  }

  unbindSession() {
    this.xr?.release();
    this.xr = null;
    this.layer = null;
    this.binding = null;
    this.session = null;
    this.#oldLayer = null;
    this.capabilities.foveation = false;
    this.capabilities.msaa = this.flat?.pipelines.samples ?? 0;
  }

  /** Multisampled colour and depth live only inside a pass, so tiled GPUs need never write them out. */
  #attach(target, width, height) {
    if (target.width === width && target.height === height) return;
    const { format: colorFormat, samples } = target.pipelines;
    target.release();
    target.width = width;
    target.height = height;
    const usage = GPUTextureUsage.RENDER_ATTACHMENT | (GPUTextureUsage.TRANSIENT_ATTACHMENT ?? 0);
    const attachment = (label, format) =>
      this.device.createTexture({ label, size: [width, height], format, sampleCount: samples, usage });
    target.depth = attachment('depth', DEPTH_FORMAT);
    target.descriptor.depthStencilAttachment.view = target.depth.createView();
    if (samples > 1) {
      target.color = attachment('multisampled colour', colorFormat);
      target.colorView = target.color.createView();
    }
  }

  /** Decides once per frame, for all views, whether to replay recorded commands. */
  #prepare(target) {
    if (target.epoch !== this.epoch) {
      target.epoch = this.epoch;
      target.stable = 0;
      target.bundles[0] = target.bundles[1] = null;
      this.#count(target);
    } else {
      target.stable++;
    }
    this.stats.compiling = this.#pending.size;
    this.stats.bundled = target.stable >= BUNDLE_AFTER;
  }

  #pass(encoder, target, view, output, viewport, timestampWrites) {
    const { descriptor } = target;
    const color = descriptor.colorAttachments[0];
    color.view = target.colorView ?? output;
    color.resolveTarget = target.colorView ? output : undefined;
    color.clearValue = this.blend === abi.BLEND_OPAQUE ? OPAQUE : TRANSPARENT;
    descriptor.timestampWrites = timestampWrites;
    const pass = encoder.beginRenderPass(descriptor);
    if (viewport) pass.setViewport(viewport.x, viewport.y, viewport.width, viewport.height, 0, 1);
    if (this.stats.bundled) {
      pass.executeBundles((target.bundles[view] ??= this.#record(target, view)));
    } else {
      this.#encode(pass, target, view);
    }
    if (this.overlay?.drawCount) this.#encodeOverlay(pass, target, view, viewport);
    pass.end();
  }

  /** Nearer than anything of the experience's, so that no wall of the world can hide it. */
  #encodeOverlay(pass, target, view, viewport) {
    const { draws, drawCount } = this.overlay;
    const near = 1 - OVERLAY_DEPTH;
    if (viewport) pass.setViewport(viewport.x, viewport.y, viewport.width, viewport.height, near, 1);
    else pass.setViewport(0, 0, target.width, target.height, near, 1);
    pass.setBindGroup(0, this.viewGroups[view]);
    pass.setVertexBuffer(0, this.overlayVertices.buffer);
    pass.setVertexBuffer(1, this.overlayInstances);
    pass.setIndexBuffer(this.overlayIndices.buffer, 'uint32');
    if (this.#encodeDraws(pass, target, false, draws, drawCount, abi.MAX_MATERIALS)) {
      this.#encodeDraws(pass, target, true, draws, drawCount, abi.MAX_MATERIALS);
    }
  }

  /** An array, because that is what executeBundles takes. */
  #record(target, view) {
    const encoder = this.device.createRenderBundleEncoder({
      label: `view ${view}`,
      colorFormats: [target.pipelines.format], depthStencilFormat: DEPTH_FORMAT,
      sampleCount: target.pipelines.samples,
    });
    this.#encode(encoder, target, view);
    return [encoder.finish()];
  }

  /** Writes one view's commands to a render pass or a bundle. */
  #encode(pass, target, view) {
    pass.setBindGroup(0, this.viewGroups[view]);
    pass.setVertexBuffer(0, this.vertexPool.buffer);
    pass.setVertexBuffer(1, this.instances);
    pass.setIndexBuffer(this.indexPool.buffer, 'uint32');
    const blended = this.#encodeDraws(pass, target, false);
    // At the far plane, behind everything solid, so covered sky is never shaded.
    // Where the room shows there is no sky, and an empty pixel stays exactly zero.
    if (this.blend === abi.BLEND_OPAQUE && target.pipelines.skyPipeline) {
      pass.setPipeline(target.pipelines.skyPipeline);
      pass.draw(3);
    }
    if (blended) this.#encodeDraws(pass, target, true);
  }

  /** The solid or the see-through half of the draw list. True if it left some for the other half. */
  #encodeDraws(pass, target, transparent, draws = this.lastDraws, drawCount = this.drawCount, base = 0) {
    const { materials } = this;
    const meshes = base ? this.overlayMeshes : this.meshes;
    const { byMaterial } = target.pipelines;
    let pipeline = null;
    let bound = -1;
    let skipped = false;
    for (let i = 0; i < drawCount; i++) {
      const d = i * DRAW_WORDS;
      const mesh = meshes[draws[d + abi.DRAW_MESH]];
      const m = draws[d + abi.DRAW_MATERIAL] + base;
      const next = byMaterial[m];
      if (!mesh || !next) continue;
      if (materials[m].transparent !== transparent) {
        skipped = true;
        continue;
      }
      if (next !== pipeline) pass.setPipeline((pipeline = next));
      if (m !== bound) {
        bound = m;
        pass.setBindGroup(1, materials[m].group);
      }
      if (materials[m].morph) {
        pass.setVertexBuffer(2, this.vertexPool.buffer, mesh.half);
      }
      pass.drawIndexed(mesh.count, draws[d + abi.DRAW_COUNT], mesh.firstIndex, mesh.baseVertex, draws[d + abi.DRAW_FIRST]);
    }
    return skipped;
  }

  #count(target) {
    const { stats, meshes, lastDraws: draws } = this;
    stats.draws = stats.instances = stats.triangles = 0;
    for (let i = 0; i < this.drawCount; i++) {
      const d = i * DRAW_WORDS;
      const mesh = meshes[draws[d + abi.DRAW_MESH]];
      if (!mesh || !target.pipelines.byMaterial[draws[d + abi.DRAW_MATERIAL]]) continue;
      stats.draws++;
      stats.instances += draws[d + abi.DRAW_COUNT];
      stats.triangles += (mesh.count / 3) * draws[d + abi.DRAW_COUNT];
    }
  }

  #timer() {
    if (!this.timers.length || this.untilTiming-- > 0) return null;
    const timer = this.timers[0].busy ? this.timers[1] : this.timers[0];
    if (timer.busy) return null;
    this.untilTiming = TIME_EVERY - 1;
    timer.arm(this.querySet);
    return timer;
  }

  #submit(encoder, timer) {
    if (timer) {
      encoder.resolveQuerySet(this.querySet, 0, 2, this.queryBuffer, 0);
      encoder.copyBufferToBuffer(this.queryBuffer, 0, timer.buffer, 0, 16);
    }
    this.device.queue.submit([encoder.finish()]);
    timer?.read();
  }
}

/** Where frames go: the canvas or the headset, with the attachments and recorded commands that fit it. */
class Target {
  constructor(pipelines) {
    this.pipelines = pipelines;
    this.bundles = [null, null];
    this.epoch = -1;
    this.stable = 0;
    this.width = 0;
    this.height = 0;
    this.color = null;
    this.colorView = null;
    this.depth = null;
    // One descriptor, changed in place for each pass.
    this.descriptor = {
      colorAttachments: [{
        view: null,
        resolveTarget: undefined,
        clearValue: OPAQUE,
        loadOp: 'clear',
        storeOp: pipelines.samples > 1 ? 'discard' : 'store',
      }],
      depthStencilAttachment: { view: null, depthClearValue: 0, depthLoadOp: 'clear', depthStoreOp: 'discard' },
      timestampWrites: undefined,
    };
  }

  release() {
    this.color?.destroy();
    this.depth?.destroy();
    this.color = this.colorView = this.depth = null;
    this.width = this.height = 0;
  }
}

/** One GPU clock reading in flight. */
class Timer {
  constructor(buffer, stats) {
    this.buffer = buffer;
    this.stats = stats;
    this.busy = false;
    this.done = () => {
      const times = new BigUint64Array(this.buffer.getMappedRange());
      const start = times[0];
      const end = times[1];
      this.buffer.unmap();
      this.busy = false;
      // Clocks may be reset between passes, which would read as a negative time.
      if (end > start) this.stats.gpuMs = Number(end - start) / 1e6;
    };
    this.failed = () => {};
  }

  arm(querySet) {
    this.whole ??= { querySet, beginningOfPassWriteIndex: 0, endOfPassWriteIndex: 1 };
    this.first ??= { querySet, beginningOfPassWriteIndex: 0 };
    this.last ??= { querySet, endOfPassWriteIndex: 1 };
  }

  read() {
    this.busy = true;
    this.buffer.mapAsync(GPUMapMode.READ).then(this.done, this.failed);
  }
}

// Where a pipeline's key keeps the material's flags, whether it has a texture, and the rest of a shade past 7.
const FLAGS = 127;
const TEXTURED = 1 << 10;
const HIGH_SHIFT = 12;
/** Edges rounded in metres. The bits below hold the rest of a shade. */
const ROUND = 1 << 16;
const LAMPLIT = 1 << 17;
/** Every vertex names its material: a module of its own, see `looksShader`. */
const LOOKS = 1 << 18;
const SOFT = 1 << 25;
const CARD = 1 << 26;
// SHADE_MADE, and above it the pattern it draws.
const MADE = 1 << 19;
const PATTERN_SHIFT = 20;
const PATTERNS = 31;

/** Everything a pipeline depends on besides its target, in one small integer. */
function pipelineKey(shade, flags, textured, pattern = 0) {
  // Glyphs and grid lines are mostly holes.
  if (shade === abi.SHADE_TEXT || shade === abi.SHADE_GRID || shade === abi.SHADE_INLAY) flags |= abi.MATF_BLEND | abi.MATF_NO_DEPTH_WRITE;
  if (shade !== abi.SHADE_LIT) flags &= ~abi.MATF_CUT;
  // It is lit as SHADE_LIT is, with more to it.
  if (shade === abi.SHADE_MADE) return abi.SHADE_LIT | ((flags & FLAGS) << 3) | MADE | (pattern & PATTERNS) << PATTERN_SHIFT;
  return (shade & 7) | ((shade >> 3) << HIGH_SHIFT) | ((flags & FLAGS) << 3) | (textured ? TEXTURED : 0);
}

/** Whether a shade can take its numbers from a vertex. Where v is a place on a picture there is no room for it. */
function takesLooks(shade, texture) {
  return shade === abi.SHADE_WORN || shade === abi.SHADE_MADE
    || !texture && (shade === abi.SHADE_LIT || shade === abi.SHADE_GLOW || shade === abi.SHADE_UNLIT);
}

/** WebGPU multisamples by 4 or not at all. */
function sampleCount(samples = 4) {
  return samples > 1 ? 4 : 1;
}
