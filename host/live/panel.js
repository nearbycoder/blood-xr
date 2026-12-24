// The companion panel's half in the page: runs `bxr.live.panel` in an instance of its own, takes the
// hands that are on the panel away from the experience, and adds the panel to what is drawn.
//
// The experience never learns of any of it. Its instance, its counts and its snapshots stay its own,
// and when it traps for good the panel goes on over the last picture it made.
import * as abi from '../abi.js';
import { Experience, ExperienceError } from '../core.js';

// Mirrors engine/live/panel.blood.
const HAND = 1, POINTER = 4, DRAWN = 16, TALKING = 32, OPEN = 64, WORN = 128;
const PINNED = 1 << 24, FOLDED = 1 << 25, SEEN = 1 << 26, CAPTION = 1 << 27;
const ACTIONS = [null, 'undo', 'redo', 'chose', 'stop', 'allow', 'refuse', 'opened', 'closed', 'switch', 'commands', 'model', 'voice', 'older', 'more', 'open', 'back', 'jobs'];
/** Actions about one line, which come with its key. */
const ABOUT_LINE = ['more', 'open'];
// The panel's own words come after the contract's.
const MARKER = abi.IN_WORDS, TOGGLE = MARKER + 11, RIG = MARKER + 12, AGAIN = MARKER + 16;
const PLACE = abi.OUT_WORDS, PLACE_WORDS = 14, KEY = PLACE + 1 + PLACE_WORDS;
const MATERIALS = 6;
/** The texture of the picture in an opened tool call. No experience loads so many. */
const PICTURE = 4000;

const SIZE = { input: AGAIN + 1, out: KEY + 1, inst: 2048 * abi.INSTANCE_STRIDE, draws: 64 * abi.DRAW_STRIDE, events: 16 * abi.EVENT_STRIDE, env: abi.ENV_WORDS };
/** The renderer's meshes from here are the panel's, unless an experience has that many of its own. */
const FIRST_MESH = 256;
/** The rig is worked out from the head, so it trembles in its last digits while nobody moves. Changes
 * smaller than this, in metres and in halves of a turn, wait until they add up. */
const STILL = 2e-4, STILL_TURN = 5e-5;

export class Panel {
  #e; #h; #at = {}; #buffer = null; #views = {}; #meshes = []; #table; #act;
  #renderer = null; #meshBase = 0; #exposure = 0; #crowded = false; #halted = null; #last = null;
  #picture = null; #flags = 0; #toggle = false; #marker = null; #rig = { x: 0, y: 0, z: 0, sin: 0, cos: 1, half: 0, w: 1 };
  #mask = new Float32Array(4); #room = new Float32Array(7); #bitsOf = null; #bits = null;
  /** What the experience itself drew in the last frame, and what the panel added. */
  own = { draws: 0, instances: 0 };
  added = { draws: 0, instances: 0 };

  /** Null when the experience was built without the panel. `act(name, number)` hears what the person does. */
  static create(module, act) {
    if (!WebAssembly.Module.exports(module).some((x) => x.name === 'bxr_panel_frame')) return null;
    return new Panel(module, act);
  }

  constructor(module, act) {
    this.#act = act;
    const e = (this.#e = new WebAssembly.Instance(module, {}).exports);
    e.__wasm_call_ctors?.();
    const table = this.#alloc(MATERIALS * abi.MATERIAL_STRIDE);
    this.#h = e.bxr_panel_boot(table, MATERIALS * abi.MATERIAL_STRIDE);
    this.#table = new Float32Array(e.memory.buffer, table, MATERIALS * abi.MATERIAL_STRIDE).slice();
    for (const [name, words] of Object.entries(SIZE)) this.#at[name] = this.#alloc(words);
    this.#readMeshes();
    // Setting up leaves freed memory behind. `AGAIN` is only written when a rig moves, so a number left there
    // would keep the panel shut for good.
    for (const name in SIZE) new Uint32Array(e.memory.buffer, this.#at[name], SIZE[name]).fill(0);
    this.#view();
  }

  #alloc(words) {
    const at = this.#e.blood_alloc(words * 4, 16) >>> 0;
    if (!at) throw new ExperienceError('memory', `Out of memory allocating ${words * 4} bytes.`);
    return at;
  }

  #readMeshes() {
    const { memory } = this.#e;
    const info = this.#alloc(abi.MESH_INFO_WORDS);
    const read = (id, v, words, i, count) => {
      this.#e.bxr_panel_mesh(this.#h, id, info, abi.MESH_INFO_WORDS, v, words, i, count);
      return new Uint32Array(memory.buffer, info, 2).slice();
    };
    for (let id = 0; ; id++) {
      const [vertices, count] = read(id, 0, 0, 0, 0);
      if (!count) break;
      const words = vertices * abi.VERTEX_STRIDE;
      const v = this.#alloc(words), i = this.#alloc(count);
      read(id, v, words, i, count);
      this.#meshes.push([new Float32Array(memory.buffer, v, words).slice(), new Uint32Array(memory.buffer, i, count).slice()]);
      this.#e.blood_free(v, words * 4);
      this.#e.blood_free(i, count * 4);
    }
    this.#e.blood_free(info, abi.MESH_INFO_WORDS * 4);
  }

  #view() {
    const b = this.#e.memory.buffer;
    if (b === this.#buffer) return;
    this.#buffer = b;
    const f = (name) => new Float32Array(b, this.#at[name], SIZE[name]);
    const u = (name) => new Uint32Array(b, this.#at[name], SIZE[name]);
    this.#views = { input: f('input'), inst: f('inst'), instBits: u('inst'), out: u('out'), outFloats: f('out'), draws: u('draws'), events: u('events') };
  }

  get open() { return (this.#flags & OPEN) !== 0; }
  get worn() { return (this.#flags & WORN) !== 0; }
  get shown() { return (this.#flags & DRAWN) !== 0; }
  /** Whether the talk button on the panel is held. */
  get talking() { return (this.#flags & TALKING) !== 0; }
  /** Whether hand 0 or 1 is on the panel, and so isn't pointing at the world. */
  caught(hand) { return (this.#flags & (HAND << hand)) !== 0; }
  /** Whether it stays at a place in the world, instead of following. */
  get pinned() { return (this.#flags & PINNED) !== 0; }
  /** Whether it is folded away to something small. It isn't `open` then. */
  get folded() { return (this.#flags & FOLDED) !== 0; }
  /** Whether what there is of it, open or folded, can be seen from where the person is and looks. */
  get seen() { return (this.#flags & SEEN) !== 0; }
  get captioned() { return (this.#flags & CAPTION) !== 0; }
  /** Changes when where the panel is has changed for good, and is worth keeping with `place`. */
  get placed() { return this.#views.out[PLACE]; }
  /** Where the panel is, as numbers for a later `tell({ place })`. */
  get place() { return Array.from(this.#views.outFloats.subarray(PLACE + 1, PLACE + 1 + PLACE_WORDS)); }
  /** Whether the experience has stopped for good, and only its last picture is left. */
  get halted() { return this.#halted !== null; }

  /** At the next frame, opens the panel, folds it away, or brings it when it is out of sight. */
  toggle() { this.#toggle = true; }

  /**
   * Changes what the panel says. All fields are optional:
   *   name, status, about, change   one line each: the agent, the connection, what "this" is, the last edit
   *   model, voice                  words for two buttons beside the name; '' hides one. The actions are 'model' and 'voice'
   *   mark                          a few words that stand out beside the status, '' for none
   *   ready                         what the folded panel says while nothing goes on
   *   wrist                         two lines at the wrist
   *   chat { drop, before, keep, lines, more }   changes to the conversation: so many of the oldest lines go, `before` comes
   *                                 in front of the rest, only `keep` of those stay, and `lines` come after them, or in place
   *                                 of the one with the same key. With `more` the action 'older' asks for what is above
   *                                 A line is { key, who, text }, with `who` 0 the person, 1 the agent, 2 news, 3 what it said on
   *                                 the way, 4 a tool call with title, time, state (0 running, 1 done, 2 failed) and peek,
   *                                 5 a heading, 6 text, 7 a difference, 8 an error, 9 what is still to be fetched, which the
   *                                 action 'more' asks for, 10 the `picture`, with its height over its width as `aspect`.
   *                                 `joined` lines have no gap under them. { key, time } alone changes only the time
   *   detail { title, about, fresh, ... } | null   what is inside the tool call that the action 'open' was about, with lines
   *                                 as in `chat`. `fresh` opens it. The action 'back' closes it
   *   phase                         0 idle, 1 listening, 2 thinking, 3 answering
   *   button, speech                the talk button's words, and whether it can be used
   *   undo, redo, stop, switch      whether each button can be used
   *   jobs                          words for the button of what goes on in the background, whose action is 'jobs'. Empty takes it away
   *   notice                        seconds to show the wrist panel for, while the large one is closed
   *   caption { text, note, seconds } | null   words low in view with a quiet line under them, for whoever doesn't have
   *                                 the panel in front of them. Without `seconds` they stay as long as they take to read
   *   ask { title, text, yes, no } | null   a question; the actions 'allow' and 'refuse' answer it. The last two
   *                                 are what those buttons say, if not "Allow once" and "Refuse"
   *   list { title, note, items }   a list; the action 'chose' answers it with a number. Null closes it. An item is its
   *                                 words, or { text, about, chosen }: with a small second line, or marked as the one in use.
   *                                 With `again` it only takes the place of a list that is still open
   *   place, travel                 someone has come into a world: what `place` gave on the last visit or null, and
   *                                 whether they came from another world without leaving the headset
   */
  tell(change) {
    const bytes = new TextEncoder().encode(JSON.stringify(change));
    const at = this.#e.blood_alloc(bytes.length, 16) >>> 0;
    if (!at) return;
    new Uint8Array(this.#e.memory.buffer, at, bytes.length).set(bytes);
    this.#e.bxr_panel_tell(this.#h, at, bytes.length);
    this.#e.blood_free(at, bytes.length);
    this.#view();
  }

  /** The picture that a line of `detail` shows. */
  picture(image) {
    this.#picture = image;
    this.#renderer?.setTexture(PICTURE, image);
  }

  /** Puts the marker on something in the world, `{ center, half, rotation }`, or takes it away. */
  mark(box) { this.#marker = box; }

  // ── Joining the experience ──

  /** Adds the panel to an experience's frames. It is safe to do twice. */
  wrap(x) {
    if (Object.hasOwn(x, 'frame')) return;
    x.frame = () => this.#frame(x);
    x.sync = (renderer) => this.#sync(x, renderer);
  }

  /** Keeps drawing the last picture of an experience that can't go on. False if there never was one. */
  halt(x) {
    const last = this.#last;
    if (!last) return false;
    // One that was started again and fell at once has drawn nothing, and can't be asked for its
    // meshes. The renderer still has those of the one before, which ran the same code.
    if (last !== x) {
      for (const part of ['out', 'inst', 'draws', 'env']) x[part].set(last[part]);
      x.meshRev = x.out[abi.OUT_MESH_REV];
      x.materialRev = x.out[abi.OUT_MATERIAL_REV];
      x.materials.set(last.materials);
      this.#last = x;
    }
    this.#halted = x;
    return true;
  }

  /** Another instance runs from now on. The renderer may have been emptied for it. */
  resume() {
    this.#halted = this.#last = null;
    this.#renderer = null;
  }

  #frame(x) {
    for (let i = 0; i < 7; i++) this.#room[i] = x.input[abi.IN_HEAD + i];
    const inside = x.input[abi.IN_MODE] !== abi.MODE_FLAT && !this.#crowded && this.#e !== null;
    if (inside) this.#before(x);
    else this.#flags = 0;
    if (this.#halted === x) this.#still(x);
    else {
      if (this.#flags & 15) this.#hide(x.input);
      try {
        Experience.prototype.frame.call(x);
      } finally {
        if (this.#flags & 15) this.#unhide(x.input);
      }
      this.#last = x;
      this.own.draws = x.out[abi.OUT_DRAWS];
      this.own.instances = x.out[abi.OUT_INSTANCES];
      if (this.#readRig(x.input) && this.#flags & PINNED && this.#flags & (OPEN | FOLDED)) this.#again();
    }
    this.added.draws = this.added.instances = 0;
    if (this.#flags & DRAWN) this.#append(x);
  }

  #before(x) {
    const { input } = this.#views;
    input.set(x.input);
    input[TOGGLE] = this.#toggle ? 1 : 0;
    this.#toggle = false;
    this.#place(input);
    const flags = this.#run();
    this.#flags = flags;
    const action = (flags >>> 8) & 255;
    const name = ACTIONS[action];
    if (name) this.#act(name, ABOUT_LINE.includes(name) ? this.#views.out[KEY] : (flags >>> 16) & 255);
  }

  #run() {
    const at = this.#at, { input } = this.#views, r = this.#rig;
    input[RIG] = r.x;
    input[RIG + 1] = r.y;
    input[RIG + 2] = r.z;
    input[RIG + 3] = 2 * Math.atan2(r.half, r.w);
    try {
      const flags = this.#e.bxr_panel_frame(
        this.#h, at.input, SIZE.input, at.out, SIZE.out, at.inst, SIZE.inst, at.draws, SIZE.draws, at.events, SIZE.events, at.env, SIZE.env,
      ) >>> 0;
      this.#view();
      return flags;
    } catch (error) {
      // The experience must not suffer for a fault in here.
      this.#e = null;
      this.tell = () => {};
      console.error('The in-headset panel stopped:', error);
      return 0;
    }
  }

  /** The experience moved the person in this frame, so what is pinned has moved in the room. */
  #again() {
    this.#views.input[AGAIN] = 1;
    if (!this.#run()) this.#flags = 0;
    this.#views.input[AGAIN] = 0;
  }

  /** The marker, from the world to the room by last frame's rig. */
  #place(input) {
    const m = this.#marker;
    input[MARKER] = m ? 1 : 0;
    if (!m) return;
    const { x, y, z, sin, cos, half, w } = this.#rig;
    const [cx, cy, cz] = m.center;
    const dx = cx - x, dz = cz - z;
    input[MARKER + 1] = cos * dx - sin * dz;
    input[MARKER + 2] = cy - y;
    input[MARKER + 3] = sin * dx + cos * dz;
    for (let i = 0; i < 3; i++) input[MARKER + 4 + i] = m.half[i];
    // A turn about y undone: (0, -half, 0, w) times the rotation.
    const [qx, qy, qz, qw] = m.rotation;
    input[MARKER + 7] = w * qx - half * qz;
    input[MARKER + 8] = w * qy - half * qw;
    input[MARKER + 9] = w * qz + half * qx;
    input[MARKER + 10] = w * qw + half * qy;
  }

  /** To the experience, a hand on the panel is a hand put away: it lets go, and presses nothing. */
  #hide(input) {
    for (let i = 0; i < 2; i++) {
      const hand = abi.IN_HANDS + i * abi.HAND_STRIDE, pointer = abi.IN_POINTERS + i * abi.POINTER_STRIDE;
      this.#mask[i] = input[hand];
      this.#mask[2 + i] = input[pointer];
      if (this.#flags & (HAND << i)) input[hand] = abi.HAND_NONE;
      if (this.#flags & (POINTER << i)) input[pointer] = abi.POINTER_NONE;
    }
  }

  #unhide(input) {
    for (let i = 0; i < 2; i++) {
      input[abi.IN_HANDS + i * abi.HAND_STRIDE] = this.#mask[i];
      input[abi.IN_POINTERS + i * abi.POINTER_STRIDE] = this.#mask[2 + i];
    }
  }

  /** The rig, from where the experience put the head. True if it has changed. */
  #readRig(world) {
    const h = abi.IN_HEAD, room = this.#room, r = this.#rig;
    // The turn is about y alone: q_world = turn * q_room.
    const ax = world[h + 3], ay = world[h + 4], az = world[h + 5], aw = world[h + 6];
    const bx = room[3], by = room[4], bz = room[5], bw = room[6];
    let half = ay * bw - aw * by + ax * bz - az * bx, w = aw * bw + ax * bx + ay * by + az * bz;
    const n = Math.hypot(half, w) || 1;
    // The same turn has two signs.
    if (w < 0) { half = -half; w = -w; }
    half /= n; w /= n;
    const sin = 2 * half * w, cos = 1 - 2 * half * half;
    const px = room[0], pz = room[2];
    const x = world[h] - (cos * px + sin * pz), y = world[h + 1] - room[1], z = world[h + 2] - (-sin * px + cos * pz);
    if (Math.abs(x - r.x) < STILL && Math.abs(y - r.y) < STILL && Math.abs(z - r.z) < STILL && Math.abs(half - r.half) < STILL_TURN) return false;
    r.half = half; r.w = w; r.sin = sin; r.cos = cos;
    r.x = x; r.y = y; r.z = z;
    return true;
  }

  /** Draws the last picture from where the head is now, which is the experience's work otherwise. */
  #still(x) {
    const { x: tx, y: ty, z: tz, sin, cos, half, w } = this.#rig;
    const { input, out } = x;
    out[abi.OUT_DRAWS] = this.own.draws;
    out[abi.OUT_INSTANCES] = this.own.instances;
    out[abi.OUT_EVENTS] = 0;
    const h = abi.IN_HEAD;
    const px = input[h], pz = input[h + 2];
    input[h] = tx + cos * px + sin * pz;
    input[h + 1] += ty;
    input[h + 2] = tz - sin * px + cos * pz;
    const qx = input[h + 3], qy = input[h + 4], qz = input[h + 5], qw = input[h + 6];
    input[h + 3] = w * qx + half * qz;
    input[h + 4] = w * qy + half * qw;
    input[h + 5] = w * qz - half * qx;
    input[h + 6] = w * qw - half * qy;
    for (let v = 0; v < 2; v++) {
      const at = abi.IN_VIEWS + v * abi.VIEW_STRIDE;
      for (let r = 0; r < 3; r++) {
        const a = input[at + r], b = input[at + 4 + r], c = input[at + 8 + r];
        const na = cos * a + sin * c, nc = -sin * a + cos * c;
        input[at + r] = na;
        input[at + 8 + r] = nc;
        input[at + 12 + r] -= na * tx + b * ty + nc * tz;
      }
    }
  }

  // ── Drawing ──

  /** Puts the panel's draws after the experience's, moved from the room into the world. */
  #append(x) {
    const from = this.#views;
    const more = from.out[abi.OUT_INSTANCES], calls = from.out[abi.OUT_DRAWS];
    const { inst, draws, out } = x;
    // Over a full world the panel wins: the last things drawn make room.
    const base = Math.min(this.own.instances, inst.length / abi.INSTANCE_STRIDE - more);
    const first = Math.min(this.own.draws, draws.length / abi.DRAW_STRIDE - calls);
    if (base < this.own.instances) {
      for (let d = 0; d < first * abi.DRAW_STRIDE; d += abi.DRAW_STRIDE) {
        draws[d + abi.DRAW_COUNT] = Math.max(0, Math.min(draws[d + abi.DRAW_COUNT], base - draws[d + abi.DRAW_FIRST]));
      }
    }
    const { x: tx, y: ty, z: tz, sin, cos, half, w } = this.#rig;
    const src = from.inst;
    let to = base * abi.INSTANCE_STRIDE;
    // Some tints are a NaN when read as a float, and copying one as a float may change its bytes.
    const srcBits = from.instBits;
    if (this.#bitsOf !== inst) {
      this.#bitsOf = inst;
      this.#bits = new Uint32Array(inst.buffer, inst.byteOffset, inst.length);
    }
    const bits = this.#bits;
    for (let i = 0; i < more * abi.INSTANCE_STRIDE; i += abi.INSTANCE_STRIDE, to += abi.INSTANCE_STRIDE) {
      const px = src[i], pz = src[i + 2];
      inst[to] = tx + cos * px + sin * pz;
      inst[to + 1] = ty + src[i + 1];
      inst[to + 2] = tz - sin * px + cos * pz;
      bits[to + 3] = srcBits[i + 3];
      const qx = src[i + 4], qy = src[i + 5], qz = src[i + 6], qw = src[i + 7];
      inst[to + 4] = w * qx + half * qz;
      inst[to + 5] = w * qy + half * qw;
      inst[to + 6] = w * qz - half * qx;
      inst[to + 7] = w * qw - half * qy;
      inst[to + 8] = src[i + 8];
      inst[to + 9] = src[i + 9];
      inst[to + 10] = src[i + 10];
      inst[to + 11] = src[i + 11];
    }
    const slot = abi.MAX_MATERIALS - MATERIALS;
    for (let i = 0; i < calls * abi.DRAW_STRIDE; i += abi.DRAW_STRIDE) {
      const d = first * abi.DRAW_STRIDE + i;
      draws[d + abi.DRAW_MESH] = from.draws[i + abi.DRAW_MESH] + this.#meshBase;
      draws[d + abi.DRAW_MATERIAL] = from.draws[i + abi.DRAW_MATERIAL] + slot;
      draws[d + abi.DRAW_FIRST] = from.draws[i + abi.DRAW_FIRST] + base;
      draws[d + abi.DRAW_COUNT] = from.draws[i + abi.DRAW_COUNT];
    }
    out[abi.OUT_DRAWS] = first + calls;
    out[abi.OUT_INSTANCES] = base + more;
    this.added.draws = calls;
    this.added.instances = more;
    if (from.out[abi.OUT_EVENTS]) this.#sounds(x);
  }

  /** Clicks and buzzes. The panel sends no event that carries text. */
  #sounds(x) {
    const { events } = this.#views;
    const { x: tx, y: ty, z: tz, sin, cos } = this.#rig;
    let n = x.out[abi.OUT_EVENTS];
    for (let i = 0; i < this.#views.out[abi.OUT_EVENTS] && (n + 1) * abi.EVENT_STRIDE <= x.events.length; i++, n++) {
      const to = n * abi.EVENT_STRIDE;
      for (let k = 0; k < abi.EVENT_STRIDE; k++) x.events[to + k] = events[i * abi.EVENT_STRIDE + k];
      if (x.events[to] !== abi.EVENT_SOUND) continue;
      const f = x.eventFloats;
      const px = f[to + 4], pz = f[to + 6];
      f[to + 4] = tx + cos * px + sin * pz;
      f[to + 5] += ty;
      f[to + 6] = tz - sin * px + cos * pz;
    }
    x.out[abi.OUT_EVENTS] = n;
  }

  /** The panel's meshes and materials, in ids the experience doesn't use. */
  #sync(x, renderer) {
    const before = x.materialRev;
    Experience.prototype.sync.call(x, renderer);
    const { out } = x;
    if (renderer !== this.#renderer || out[abi.OUT_MESH_COUNT] > this.#meshBase) {
      this.#renderer = renderer;
      this.#meshBase = Math.max(FIRST_MESH, out[abi.OUT_MESH_COUNT] + 64);
      this.#meshes.forEach(([vertices, indices], i) => renderer.setMesh(this.#meshBase + i, vertices, indices));
      if (this.#picture) renderer.setTexture(PICTURE, this.#picture);
    }
    const exposure = Math.max(x.env[abi.ENV_EXPOSURE], 0.001);
    const changed = x.materialRev !== before;
    // An experience that fades its light every frame shouldn't cost a table every frame.
    if (!changed && (!this.shown || Math.abs(exposure - this.#exposure) < this.#exposure * 0.01)) return;
    const count = out[abi.OUT_MATERIAL_COUNT];
    const crowded = count > abi.MAX_MATERIALS - MATERIALS;
    if (crowded && !this.#crowded) console.warn(`The in-headset panel needs ${MATERIALS} of the ${abi.MAX_MATERIALS} materials, and this experience uses ${count}. It stays hidden.`);
    this.#crowded = crowded;
    if (crowded) return;
    this.#exposure = exposure;
    const table = x.materials;
    const to = (abi.MAX_MATERIALS - MATERIALS) * abi.MATERIAL_STRIDE;
    table.fill(0, count * abi.MATERIAL_STRIDE, to);
    table.set(this.#table, to);
    for (let m = to; m < table.length; m += abi.MATERIAL_STRIDE) for (let k = 0; k < 3; k++) table[m + abi.MAT_COLOR + k] /= exposure;
    renderer.setMaterials(table, abi.MAX_MATERIALS);
  }
}
