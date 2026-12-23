// Runs a Blood experience: loads the wasm, owns the shared buffers and steps it once per frame.
// Nothing here touches the DOM, WebXR or a GPU, so it runs in Node, a worker or a page.
import * as abi from './abi.js';

const decoder = new TextDecoder();
const encoder = new TextEncoder();

/** Why an experience didn't start. `message` is fit to show; `code` is for branching. */
export class ExperienceError extends Error {
  /** @param {'network'|'missing'|'broken'|'version'|'memory'|'mode'|'graphics'} code */
  constructor(code, message, cause) {
    super(message, { cause });
    this.name = 'ExperienceError';
    this.code = code;
  }
}

/** The module from a `Response`, a promise of one, or its bytes. */
async function instantiate(source) {
  if (!(source instanceof Response || source instanceof Promise)) return WebAssembly.instantiate(source, {});
  let response;
  try {
    response = await source;
  } catch (error) {
    throw new ExperienceError('network', 'The experience could not be downloaded. Check the connection.', error);
  }
  if (!response.ok) {
    throw new ExperienceError('missing', `The experience is not on the server (it answered ${response.status}).`);
  }
  // Compiling while it downloads only works when the server names the type, and many don't.
  if (response.headers.get('content-type')?.startsWith('application/wasm')) {
    return WebAssembly.instantiateStreaming(response, {});
  }
  return WebAssembly.instantiate(await response.arrayBuffer(), {});
}

export class Experience {
  /** Rejects with an `ExperienceError`. */
  static async load(source) {
    try {
      const { instance } = await instantiate(source);
      return new Experience(instance.exports);
    } catch (error) {
      if (error instanceof ExperienceError) throw error;
      // A download that breaks off half way fails as a TypeError or an AbortError.
      if (error instanceof WebAssembly.CompileError || error instanceof WebAssembly.LinkError
        || error instanceof WebAssembly.RuntimeError) {
        throw new ExperienceError('broken', 'The experience is damaged, or could not start.', error);
      }
      throw new ExperienceError('network', 'The experience could not be downloaded. Check the connection.', error);
    }
  }

  constructor(exports) {
    this.e = exports;
    exports.__wasm_call_ctors?.();
    const cfg = this.#alloc(abi.CFG_WORDS);
    this.h = exports.bxr_boot(cfg, abi.CFG_WORDS);
    const words = new Uint32Array(exports.memory.buffer, cfg, abi.CFG_WORDS).slice();
    if (words[abi.CFG_VERSION] !== abi.VERSION) {
      throw new ExperienceError(
        'version', `This experience uses host contract ${words[abi.CFG_VERSION]}; this host speaks ${abi.VERSION}.`,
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
    this.meshRevs = [];
    this.meshRev = 0;
    this.materialRev = 0;
    this.#view();
  }

  #alloc(words) {
    const at = this.e.blood_alloc(words * 4, 16) >>> 0;
    if (!at) throw new ExperienceError('memory', `Out of memory allocating ${words * 4} bytes.`);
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

  /** Whether it was made for a kind of session. One that doesn't say is taken to work in any. */
  supports(mode) {
    const wanted = this.wants & (abi.WANT_VR | abi.WANT_AR);
    return wanted === 0 || (wanted & (mode === 'immersive-ar' ? abi.WANT_AR : abi.WANT_VR)) !== 0;
  }

  /** Lets go of its state. One that has trapped can't be freed; its memory goes with this object. */
  free() {
    try {
      this.e.bxr_free(this.h);
    } catch { /* see above */ }
  }
}
