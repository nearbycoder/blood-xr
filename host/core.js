// Runs a Blood experience: loads the wasm, owns the shared buffers and steps it once per frame.
// Nothing here touches the DOM, WebXR or a GPU, so it runs in Node, a worker or a page.
import * as abi from './abi.js';

const decoder = new TextDecoder();
const encoder = new TextEncoder();

export class ExperienceError extends Error {}

export class Experience {
  static async load(source) {
    const bytes = source instanceof Response || source instanceof Promise ? null : source;
    const { instance, module } = bytes
      ? await WebAssembly.instantiate(bytes, {})
      : await WebAssembly.instantiateStreaming(source, {});
    const x = new Experience(instance.exports);
    x.module = module;
    return x;
  }

  constructor(exports) {
    this.e = exports;
    exports.__wasm_call_ctors?.();
    const cfg = this.#alloc(abi.CFG_WORDS);
    this.h = exports.bxr_boot(cfg, abi.CFG_WORDS);
    const words = new Uint32Array(exports.memory.buffer, cfg, abi.CFG_WORDS).slice();
    if (words[abi.CFG_VERSION] !== abi.VERSION) {
      throw new ExperienceError(
        `This experience uses host contract ${words[abi.CFG_VERSION]}; this host speaks ${abi.VERSION}.`,
      );
    }
    this.wants = words[abi.CFG_WANTS];
    this.targetHz = words[abi.CFG_TARGET_HZ];
    this.maxInstances = words[abi.CFG_MAX_INSTANCES];

    // One allocation per buffer, for the life of the experience.
    this.size = {
      input: abi.IN_WORDS,
      out: abi.OUT_WORDS,
      inst: words[abi.CFG_MAX_INSTANCES] * abi.INSTANCE_STRIDE,
      draws: words[abi.CFG_MAX_DRAWS] * abi.DRAW_STRIDE,
      events: words[abi.CFG_MAX_EVENTS] * abi.EVENT_STRIDE,
      env: abi.ENV_WORDS,
      materials: abi.MAX_MATERIALS * abi.MATERIAL_STRIDE,
      scratch: 1024,
    };
    this.at = Object.fromEntries(Object.entries(this.size).map(([name, n]) => [name, this.#alloc(n)]));
    // Setting up leaves freed memory behind, and a host only writes the inputs it has.
    for (const name in this.at) new Uint32Array(exports.memory.buffer, this.at[name], this.size[name]).fill(0);
    /** URLs of the files it has asked for, by `${kind} ${id}`. */
    this.loads = new Map();
    this.meshRevs = [];
    this.meshRev = 0;
    this.materialRev = 0;
    this.#view();
  }

  #alloc(words) {
    const at = this.e.blood_alloc(words * 4, 16) >>> 0;
    if (!at) throw new ExperienceError(`Out of memory allocating ${words * 4} bytes.`);
    return at;
  }

  // Growing wasm memory detaches every view, so rebuild them only when that happens.
  #view() {
    const b = this.e.memory.buffer;
    if (b === this.buffer) return;
    this.buffer = b;
    const f32 = (name) => new Float32Array(b, this.at[name], this.size[name]);
    const u32 = (name) => new Uint32Array(b, this.at[name], this.size[name]);
    this.input = f32('input');
    this.inst = f32('inst');
    this.env = f32('env');
    this.materials = f32('materials');
    this.out = u32('out');
    this.outFloats = f32('out');
    this.draws = u32('draws');
    this.events = u32('events');
    this.eventFloats = f32('events');
    this.scratch = u32('scratch');
  }

  /** Steps the experience. Fill `this.input` first; read `out`, `inst`, `draws`, `env` after. */
  frame() {
    const { at, size } = this;
    this.e.bxr_frame(
      this.h, at.input, size.input, at.out, size.out, at.inst, size.inst,
      at.draws, size.draws, at.events, size.events, at.env, size.env,
    );
    this.#view();
  }

  /** Hands new meshes and materials to a renderer. Costs two comparisons when nothing changed. */
  sync(renderer) {
    if (this.out[abi.OUT_MESH_REV] !== this.meshRev) this.#syncMeshes(renderer);
    if (this.out[abi.OUT_MATERIAL_REV] !== this.materialRev) {
      this.materialRev = this.out[abi.OUT_MATERIAL_REV];
      this.e.bxr_copy_materials(this.h, this.at.materials, this.size.materials);
      this.#view();
      renderer.setMaterials(this.materials, this.out[abi.OUT_MATERIAL_COUNT]);
    }
  }

  #syncMeshes(renderer) {
    this.meshRev = this.out[abi.OUT_MESH_REV];
    const count = this.out[abi.OUT_MESH_COUNT];
    for (let id = 0; id < count; id++) {
      this.e.bxr_mesh_info(this.h, id, this.at.scratch, abi.MESH_INFO_WORDS);
      this.#view();
      const [vertices, indices, rev] = this.scratch;
      if (this.meshRevs[id] === rev) continue;
      this.meshRevs[id] = rev;
      // Nothing draws an empty mesh, and the renderer may hold one loaded from a file under this id.
      if (!indices) continue;
      const words = vertices * abi.VERTEX_STRIDE;
      const v = this.#alloc(words);
      const i = this.#alloc(indices);
      this.e.bxr_copy_mesh(this.h, id, v, words, i, indices);
      this.#view();
      renderer.setMesh(id, new Float32Array(this.buffer, v, words), new Uint32Array(this.buffer, i, indices));
      this.e.blood_free(v, words * 4);
      this.e.blood_free(i, indices * 4);
    }
  }

  text(id) {
    const bytes = this.size.scratch * 4;
    const n = this.e.bxr_copy_text(this.h, id, this.at.scratch, bytes) >>> 0;
    this.#view();
    return decoder.decode(new Uint8Array(this.buffer, this.at.scratch, Math.min(n, bytes)));
  }

  /** Tells the experience that something it asked for has arrived. */
  loaded(kind, id, radius = 0, triangles = 0) {
    this.e.bxr_loaded(this.h, kind, id, radius, triangles);
    this.#view();
  }

  /** Gives back a value the experience saved on an earlier visit. */
  restore(key, value) {
    const k = encoder.encode(key);
    const v = encoder.encode(value);
    if (k.length + v.length > this.size.scratch * 4) return false;
    const at = this.at.scratch;
    const bytes = new Uint8Array(this.buffer, at, k.length + v.length);
    bytes.set(k);
    bytes.set(v, k.length);
    this.e.bxr_restore(this.h, at, k.length, at + k.length, v.length);
    this.#view();
    return true;
  }

  // ── Live editing. Published builds lack these exports; see engine/live. ──

  /** Calls a live export with byte arguments and returns the bytes of its reply. */
  #live(name, ...args) {
    const { e } = this;
    const at = args.map((bytes) => {
      if (!bytes.length) return 0;
      const p = e.blood_alloc(bytes.length, 16) >>> 0;
      if (!p) throw new ExperienceError(`Out of memory allocating ${bytes.length} bytes.`);
      new Uint8Array(e.memory.buffer, p, bytes.length).set(bytes);
      return p;
    });
    const n = e[name](this.h, ...args.flatMap((bytes, i) => [at[i], bytes.length])) >>> 0;
    args.forEach((bytes, i) => at[i] && e.blood_free(at[i], bytes.length));
    const p = e.blood_alloc(n, 16) >>> 0;
    if (!p) throw new ExperienceError(`Out of memory allocating ${n} bytes.`);
    e.bxr_reply(this.h, p, n);
    const reply = new Uint8Array(e.memory.buffer, p, n).slice();
    e.blood_free(p, n);
    this.#view();
    return reply;
  }

  /** One live-editing request, JSON in and JSON out. Call between frames. */
  command(request) {
    return decoder.decode(this.#live('bxr_command', encoder.encode(request)));
  }

  /** The running world as bytes, for `resume` on a rebuilt module. */
  snapshot() {
    return this.#live('bxr_snapshot');
  }

  /** Brings a running world into this fresh one. `base` is how the old module starts. */
  resume(base, now) {
    return JSON.parse(decoder.decode(this.#live('bxr_resume', base, now)));
  }

  free() {
    this.e.bxr_free(this.h);
  }
}
