// Runs a second instance beside an experience and draws it into the same frame. It is given the room's
// poses, it may take hands away from the experience, and what it draws is moved into the world.
//
// The experience never learns of it. While the instance has nothing to show, `busy` is false and this
// costs a comparison a frame.
import * as abi from '../abi.js';
import { Experience } from '../core.js';

/** Materials it may use, below the last few, which belong to the agent's panel. */
const MATERIALS = 16, ABOVE = 8;
const SLOT = abi.MAX_MATERIALS - ABOVE - MATERIALS;
/** The renderer's meshes and textures from here are its own. The panel's meshes begin at 256. */
const FIRST_MESH = 512;
const FIRST_TEXTURE = 1000;
/** The room's place is worked out from the head, so it trembles in its last digits while nobody moves.
 * Changes smaller than this, in metres and in halves of a turn, wait until they add up. */
const STILL = 2e-4, STILL_TURN = 5e-5;

/** The renderer's name for a texture that the instance calls `id`. */
export const textureOf = (id) => FIRST_TEXTURE + id;

export class Beside {
  #me; #hooks; #renderer = null; #meshBase = 0; #exposure = 0; #table = null; #warned = false; #taken = 0;
  #room = new Float32Array(7); #mask = new Float32Array(4); #floats = null; #bits = null;
  /** Where the room is in the world: a place, and a turn about y. */
  rig = { x: 0, y: 0, z: 0, sin: 0, cos: 1, half: 0, w: 1 };
  /** Whether it is to be run and drawn. */
  busy = false;
  /** What was drawn before it, to leave it out of a picture. */
  own = { draws: 0 };
  shown = false;

  /**
   * `me` is an `Experience`. `hooks.before(rig, again)` runs before each of its frames, with where the
   * room is. A frame that comes `again` is the same one after the experience moved the room, and is only
   * made while `hooks.fixed()`, when something of it stands still in the world. `hooks.after()` runs when
   * it is done, and `hooks.failed(error)` when it has stopped.
   */
  constructor(me, hooks) {
    this.#me = me;
    this.#hooks = hooks;
  }

  get instance() { return this.#me; }
  caught(hand) { return this.shown && (this.#taken & (1 << hand)) !== 0; }

  /** Adds it to an experience's frames, around whatever is there already. Safe to do twice. */
  wrap(x) {
    if (x.beside === this) return;
    x.beside = this;
    const frame = Object.hasOwn(x, 'frame') ? x.frame : () => Experience.prototype.frame.call(x);
    const sync = Object.hasOwn(x, 'sync') ? x.sync : (renderer) => Experience.prototype.sync.call(x, renderer);
    x.frame = () => (this.busy ? this.#frame(x, frame) : (this.shown = false, frame()));
    x.sync = (renderer) => { sync(renderer); if (this.shown) this.#sync(x, renderer); };
  }

  #frame(x, inner) {
    const me = this.#me, h = abi.IN_HEAD;
    for (let i = 0; i < 7; i++) this.#room[i] = x.input[h + i];
    me.input.set(x.input);
    if (!this.#run(false)) return inner();
    this.#taken = me.out[28];
    this.shown = true;
    this.#hide(x.input);
    try { inner(); } finally { this.#unhide(x.input); }
    if (this.#readRig(x.input) && this.#hooks.fixed() && !this.#run(true)) return;
    this.own.draws = x.out[abi.OUT_DRAWS];
    // The mouse's ray stays on what it has.
    if (this.#taken & 2 && me.outFloats[abi.OUT_POINTED] > 0) x.outFloats[abi.OUT_POINTED] = me.outFloats[abi.OUT_POINTED];
    this.#append(x);
    this.#hooks.after();
  }

  #run(again) {
    try {
      this.#hooks.before(this.rig, again);
      this.#me.frame();
      return true;
    } catch (error) {
      this.busy = this.shown = false;
      this.#hooks.failed(error);
      return false;
    }
  }

  /** To the experience, a hand on it is a hand put away: it lets go, and presses nothing. */
  #hide(input) {
    for (let i = 0; i < 2; i++) {
      const hand = abi.IN_HANDS + i * abi.HAND_STRIDE, pointer = abi.IN_POINTERS + i * abi.POINTER_STRIDE;
      this.#mask[i] = input[hand];
      this.#mask[2 + i] = input[pointer];
      if (this.#taken & (1 << i)) input[hand] = abi.HAND_NONE;
      if (this.#taken & (4 << i)) input[pointer] = abi.POINTER_NONE;
    }
  }

  #unhide(input) {
    for (let i = 0; i < 2; i++) {
      input[abi.IN_HANDS + i * abi.HAND_STRIDE] = this.#mask[i];
      input[abi.IN_POINTERS + i * abi.POINTER_STRIDE] = this.#mask[2 + i];
    }
  }

  /** From where the experience put the head. The turn is about y alone. Says whether it changed. */
  #readRig(world) {
    const h = abi.IN_HEAD, room = this.#room, r = this.rig;
    const ax = world[h + 3], ay = world[h + 4], az = world[h + 5], aw = world[h + 6];
    const bx = room[3], by = room[4], bz = room[5], bw = room[6];
    let half = ay * bw - aw * by + ax * bz - az * bx, w = aw * bw + ax * bx + ay * by + az * bz;
    const n = Math.hypot(half, w) || 1;
    // The same turn has two signs.
    if (w < 0) { half = -half; w = -w; }
    half /= n; w /= n;
    const sin = 2 * half * w, cos = 1 - 2 * half * half;
    const x = world[h] - (cos * room[0] + sin * room[2]), y = world[h + 1] - room[1], z = world[h + 2] - (-sin * room[0] + cos * room[2]);
    if (Math.abs(x - r.x) < STILL && Math.abs(y - r.y) < STILL && Math.abs(z - r.z) < STILL && Math.abs(half - r.half) < STILL_TURN) return false;
    r.half = half; r.w = w; r.sin = sin; r.cos = cos;
    r.x = x; r.y = y; r.z = z;
    return true;
  }

  /** A pose of the room, `[x, y, z, qx, qy, qz, qw]`, in the world. */
  toWorld([px, py, pz, qx, qy, qz, qw]) {
    const { x, y, z, sin, cos, half, w } = this.rig;
    return [x + cos * px + sin * pz, y + py, z - sin * px + cos * pz, w * qx + half * qz, w * qy + half * qw, w * qz - half * qx, w * qw - half * qy];
  }

  /** Puts its draws after the rest, moved from the room into the world. */
  #append(x) {
    const me = this.#me;
    const more = me.out[abi.OUT_INSTANCES], calls = me.out[abi.OUT_DRAWS];
    const { inst, draws, out } = x;
    const count = out[abi.OUT_MESH_COUNT];
    if (count + 256 > this.#meshBase) { this.#meshBase = Math.max(FIRST_MESH, count + 384); this.#renderer = null; }
    const base = out[abi.OUT_INSTANCES], first = out[abi.OUT_DRAWS];
    // A world that fills its buffers keeps them.
    if ((base + more) * abi.INSTANCE_STRIDE > inst.length || (first + calls) * abi.DRAW_STRIDE > draws.length) return;
    if (this.#floats !== inst) {
      this.#floats = inst;
      this.#bits = new Uint32Array(inst.buffer, inst.byteOffset, inst.length);
    }
    const bits = this.#bits, src = me.inst, tints = new Uint32Array(src.buffer, src.byteOffset, more * abi.INSTANCE_STRIDE);
    const { x: tx, y: ty, z: tz, sin, cos, half, w } = this.rig;
    let to = base * abi.INSTANCE_STRIDE;
    for (let i = 0; i < more * abi.INSTANCE_STRIDE; i += abi.INSTANCE_STRIDE, to += abi.INSTANCE_STRIDE) {
      const px = src[i], pz = src[i + 2], qx = src[i + 4], qy = src[i + 5], qz = src[i + 6], qw = src[i + 7];
      inst[to] = tx + cos * px + sin * pz;
      inst[to + 1] = ty + src[i + 1];
      inst[to + 2] = tz - sin * px + cos * pz;
      // Some tints are a NaN when read as a float, and copying one as a float may change its bytes.
      bits[to + 3] = tints[i + 3];
      inst[to + 4] = w * qx + half * qz;
      inst[to + 5] = w * qy + half * qw;
      inst[to + 6] = w * qz - half * qx;
      inst[to + 7] = w * qw - half * qy;
      for (let k = 8; k < 12; k++) inst[to + k] = src[i + k];
    }
    for (let i = 0; i < calls * abi.DRAW_STRIDE; i += abi.DRAW_STRIDE) {
      const d = first * abi.DRAW_STRIDE + i;
      draws[d + abi.DRAW_MESH] = me.draws[i + abi.DRAW_MESH] + this.#meshBase;
      draws[d + abi.DRAW_MATERIAL] = me.draws[i + abi.DRAW_MATERIAL] + SLOT;
      draws[d + abi.DRAW_FIRST] = me.draws[i + abi.DRAW_FIRST] + base;
      draws[d + abi.DRAW_COUNT] = me.draws[i + abi.DRAW_COUNT];
    }
    out[abi.OUT_DRAWS] = first + calls;
    out[abi.OUT_INSTANCES] = base + more;
    this.#sounds(x);
  }

  #sounds(x) {
    const me = this.#me, { x: tx, y: ty, z: tz, sin, cos } = this.rig;
    let n = x.out[abi.OUT_EVENTS];
    for (let i = 0; i < me.out[abi.OUT_EVENTS] && (n + 1) * abi.EVENT_STRIDE <= x.events.length; i++) {
      const from = i * abi.EVENT_STRIDE, to = n * abi.EVENT_STRIDE, kind = me.events[from];
      // Only what needs no text: that would be looked up in the wrong instance.
      if (kind !== abi.EVENT_SOUND && kind !== abi.EVENT_HAPTIC) continue;
      for (let k = 0; k < abi.EVENT_STRIDE; k++) x.events[to + k] = me.events[from + k];
      n++;
      if (kind !== abi.EVENT_SOUND) continue;
      const f = x.eventFloats, px = f[to + 4], pz = f[to + 6];
      f[to + 4] = tx + cos * px + sin * pz;
      f[to + 5] += ty;
      f[to + 6] = tz - sin * px + cos * pz;
    }
    x.out[abi.OUT_EVENTS] = n;
  }

  /** The renderer was emptied, or is another one: give it everything again. */
  forget() { this.#renderer = null; }

  #sync(x, renderer) {
    const me = this.#me;
    if (renderer !== this.#renderer) {
      this.#renderer = renderer;
      me.meshRevs.length = 0;
      me.meshRev = me.materialRev = -1;
    }
    let fresh = false;
    me.sync({
      setMesh: (id, vertices, indices) => renderer.setMesh(this.#meshBase + id, vertices, indices),
      setMaterials: (table, n) => { this.#table = table.slice(0, n * abi.MATERIAL_STRIDE); fresh = true; },
    });
    const used = x.out[abi.OUT_MATERIAL_COUNT], at = SLOT * abi.MATERIAL_STRIDE, { materials } = x;
    if (used > SLOT) {
      if (!this.#warned) console.warn(`The browser needs materials ${SLOT} to ${SLOT + MATERIALS}, and this experience uses ${used}.`);
      this.#warned = true;
      return;
    }
    const exposure = Math.max(x.env[abi.ENV_EXPOSURE], 0.001);
    // Whoever filled the table since then has wiped this part of it.
    if (!fresh && materials[at + abi.MAT_ROUGHNESS] !== 0 && Math.abs(exposure - this.#exposure) < this.#exposure * 0.01) return;
    this.#exposure = exposure;
    materials.set(this.#table, at);
    for (let m = 0; m < this.#table.length; m += abi.MATERIAL_STRIDE) {
      const t = at + m;
      if (materials[t + abi.MAT_TEXTURE] >= abi.TEX_USER) materials[t + abi.MAT_TEXTURE] += FIRST_TEXTURE;
      // A screen's colours are exact already.
      if (materials[t + abi.MAT_SHADE] === abi.SHADE_UNLIT && materials[t + abi.MAT_PARAMS] === 1) continue;
      for (let k = 0; k < 3; k++) materials[t + abi.MAT_COLOR + k] /= exposure;
    }
    renderer.setMaterials(materials, abi.MAX_MATERIALS);
  }
}
