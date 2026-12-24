// The menu that is there in every headset session: back, moving, picture and volume. It is an instance
// of engine/menu, run beside the experience. This half gives it the room's poses, takes the hands that
// are on it away from the experience, draws it over the world, and does what it asks for.
//
// The experience never learns of any of it. A world says in its `WANT_*` bits if it wants no menu, its
// button on the other hand, or to run on while the menu is open.
import * as abi from './abi.js';
import { Experience } from './core.js';
import { settings } from './settings.js';
import { lettering } from './title.js';

/** Kept once the hint has been seen. Set by engine/menu. */
const SEEN = 'bxr.menu';

/** The built menu, next to the experiences. `tools/build.mjs` makes it. */
const WASM = new URL('../dist/menu.wasm', import.meta.url);

/** The rig is worked out from the head, so it trembles in its last digits while nobody moves. Changes
 * smaller than this, in metres and radians, wait until they add up. */
const STILL = 2e-4;
const BOTH = (abi.HOLDS_HAND | abi.HOLDS_POINTER) * 3;
const HOME = { x: 0, y: 0, z: 0, sin: 0, cos: 1, half: 0, w: 1 };

let compiled = null;
/** The menu's code, fetched once for a page. Null when it isn't there: a session then has no menu. */
function code() {
  compiled ??= (async () => {
    try {
      const response = await fetch(WASM);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return await WebAssembly.compile(await response.arrayBuffer());
    } catch (error) {
      compiled = null;
      console.warn(`No menu at ${WASM}, so the headset will have none: ${error.message}`);
      return null;
    }
  })();
  return compiled;
}

export class Menu {
  #x; #does; #rig = { ...HOME };
  #room = new Float32Array(7); #mask = new Float32Array(4);
  #stood = new Float32Array(4); #exposure = 0; #table = null; #once = 0; #new = true; #holds = 0;
  #pictures = null; #fresh = null;
  #sent = { inst: null, draws: null, instanceCount: 0, drawCount: 0 };

  /** `does` holds what the menu's buttons call: `back`, `home`, `leave`, `room(on)`, `edit(how)`, `worlds(link)`, `wait(how)`, `soon(where, link)`, `pulse` and `play`. */
  static async create(does) {
    const module = await code();
    return module && new Menu(Experience.of(module), does);
  }

  constructor(x, does) {
    this.#x = x;
    this.#does = does;
    try {
      this.#new = localStorage.getItem(SEEN) === null;
    } catch { /* A private window: the hint shows on every visit. */ }
  }

  get open() { return (this.#holds & abi.HOLDS_OPEN) !== 0; }
  /** Opens or closes at the next frame. One that is open already comes to where the person looks. */
  show(on = true) { this.#once = on ? abi.MENU_OPEN : abi.MENU_CLOSE; }
  /** Gives it something to show. What it understands is in `Yours.told`. */
  tell(key, text) { this.#x.restore(key, text); }
  /** The canvas its page of the person's own worlds takes pictures from. */
  showPictures(canvas) { this.#pictures = this.#fresh = canvas; }
  /** Its own instance, for tests. */
  get instance() { return this.#x; }

  /**
   * Runs the menu for this frame, before the experience moves `input` from the room to the world. `state`
   * is a bitset of `MENU_*`, and `wait` where somebody may be waiting. Returns whether the experience should
   * stand still.
   */
  before(world, state, fps, wait) {
    const x = this.#x;
    const { input } = world;
    const h = abi.IN_HEAD;
    for (let i = 0; i < 7; i++) this.#room[i] = input[h + i];
    x.input.set(input);
    for (let i = 0; i < 2; i++) input[abi.IN_HANDS + i * abi.HAND_STRIDE + abi.HAND_BUTTONS] &= ~abi.BTN_MENU;
    const once = this.#once;
    this.#once = 0;
    x.input[abi.IN_MENU + abi.MENU_STATE] = state | once | (this.#new ? abi.MENU_NEW : 0);
    x.input[abi.IN_MENU + abi.MENU_FPS] = fps;
    x.input[abi.IN_MENU + abi.MENU_RULES] = world.out[abi.OUT_RULES];
    x.input.set(this.#stood, abi.IN_MENU + abi.MENU_RIG);
    wait.write(x);
    x.frame();
    this.#holds = x.out[abi.OUT_HOLDS];
    return this.open && !(state & abi.MENU_RUNS);
  }

  /**
   * To the experience, a hand the menu has is a hand put away: it lets go, and presses nothing. With `both`,
   * it has them both, whatever it says.
   */
  hide(input, both = false) {
    if (both) this.#holds |= BOTH;
    const holds = this.#holds;
    if (!holds) return;
    for (let i = 0; i < 2; i++) {
      const hand = abi.IN_HANDS + i * abi.HAND_STRIDE, pointer = abi.IN_POINTERS + i * abi.POINTER_STRIDE;
      this.#mask[i] = input[hand];
      this.#mask[2 + i] = input[pointer];
      if (holds & (abi.HOLDS_HAND << i)) input[hand] = abi.HAND_NONE;
      if (holds & (abi.HOLDS_POINTER << i)) input[pointer] = abi.POINTER_NONE;
    }
  }

  unhide(input) {
    if (!this.#holds) return;
    for (let i = 0; i < 2; i++) {
      input[abi.IN_HANDS + i * abi.HAND_STRIDE] = this.#mask[i];
      input[abi.IN_POINTERS + i * abi.POINTER_STRIDE] = this.#mask[2 + i];
    }
  }

  /** After the experience has moved the head into its world: draws the menu there. */
  after(world, renderer) {
    const x = this.#x;
    const calls = x.out[abi.OUT_DRAWS];
    // Read while it is closed too: where it was pinned is a place in the world. In the person's own room
    // nothing has moved the head, and the world is remembered as it stood.
    if (world.bare) Object.assign(this.#rig, HOME);
    else this.#readRig(world.input);
    if (!calls) {
      renderer.overlay = null;
      return;
    }
    if (renderer.overlayWanted || this.#exposure === 0) this.#give(renderer);
    if (this.#fresh) {
      this.#fresh = null;
      renderer.setTexture(abi.TEX_CARDS, this.#pictures);
    }
    const exposure = Math.max(world.env[abi.ENV_EXPOSURE], 0.001);
    // Its colours are what the eye should see, so they undo the world's exposure.
    if (Math.abs(exposure - this.#exposure) > this.#exposure * 0.01) this.#paint(renderer, exposure);
    this.#carry(x.out[abi.OUT_INSTANCES]);
    const sent = this.#sent;
    sent.inst = x.inst;
    sent.draws = x.draws;
    sent.instanceCount = x.out[abi.OUT_INSTANCES];
    sent.drawCount = calls;
    renderer.overlay = sent;
    if (x.out[abi.OUT_EVENTS]) this.#events();
  }

  /** Gives the renderer all it needs before the first frame that shows any of it. */
  stock(renderer) {
    if (!renderer.overlayWanted && this.#exposure) return;
    const x = this.#x;
    if (!x.out[abi.OUT_MESH_COUNT]) {
      // It only says what it has in a frame with something to draw: here one of getting dark, which nobody sees.
      const { input } = x;
      input[abi.IN_MODE] = abi.MODE_VR;
      input[abi.IN_HEAD + 6] = 1;
      input[abi.IN_WAIT + abi.WAIT_PHASE] = abi.WAIT_FINDING;
      input[abi.IN_WAIT + abi.WAIT_DARK] = 0.01;
      x.frame();
      input.fill(0);
    }
    this.#give(renderer);
    this.#paint(renderer, 1);
  }

  /** Lets go of the renderer when a session ends. */
  put(renderer) {
    this.#holds = 0;
    renderer.overlay = null;
  }

  /** Everything the renderer keeps: once, and again if the graphics were lost. */
  #give(renderer) {
    const x = this.#x;
    x.meshRevs.length = 0;
    x.meshRev = x.materialRev = -1;
    x.sync({
      setMesh: (id, vertices, indices) => renderer.setOverlayMesh(id, vertices, indices),
      setMaterials: (table, count) => { this.#table = table.slice(0, count * abi.MATERIAL_STRIDE); },
    });
    lettering();
    renderer.overlayWanted = false;
    this.#fresh = this.#pictures;
    this.#exposure = 0.0001;
  }

  #paint(renderer, exposure) {
    this.#exposure = exposure;
    const table = this.#table.slice();
    for (let m = 0; m < table.length; m += abi.MATERIAL_STRIDE) for (let k = 0; k < 3; k++) table[m + abi.MAT_COLOR + k] /= exposure;
    renderer.setOverlayMaterials(table, table.length / abi.MATERIAL_STRIDE);
  }

  /** Where the room is in the world, from where the experience put the head. The turn is about y alone. */
  #readRig(world) {
    const h = abi.IN_HEAD, room = this.#room, r = this.#rig;
    const ax = world[h + 3], ay = world[h + 4], az = world[h + 5], aw = world[h + 6];
    const bx = room[3], by = room[4], bz = room[5], bw = room[6];
    let half = ay * bw - aw * by + ax * bz - az * bx, w = aw * bw + ax * bx + ay * by + az * bz;
    const n = Math.hypot(half, w) || 1;
    half /= n; w /= n;
    r.half = half; r.w = w;
    r.sin = 2 * half * w; r.cos = 1 - 2 * half * half;
    r.x = world[h] - (r.cos * room[0] + r.sin * room[2]);
    r.y = world[h + 1] - room[1];
    r.z = world[h + 2] - (-r.sin * room[0] + r.cos * room[2]);
    const s = this.#stood, yaw = Math.atan2(r.sin, r.cos);
    if (Math.abs(r.x - s[0]) < STILL && Math.abs(r.y - s[1]) < STILL && Math.abs(r.z - s[2]) < STILL && Math.abs(yaw - s[3]) < STILL) return;
    s[0] = r.x; s[1] = r.y; s[2] = r.z; s[3] = yaw;
  }

  /** Moves what the menu drew from the room into the world, in place. Tints aren't touched: some are a NaN when read as a float. */
  #carry(count) {
    const { x: tx, y: ty, z: tz, sin, cos, half, w } = this.#rig;
    const { inst } = this.#x;
    for (let i = 0; i < count * abi.INSTANCE_STRIDE; i += abi.INSTANCE_STRIDE) {
      const px = inst[i], pz = inst[i + 2];
      inst[i] = tx + cos * px + sin * pz;
      inst[i + 1] += ty;
      inst[i + 2] = tz - sin * px + cos * pz;
      const qx = inst[i + 4], qy = inst[i + 5], qz = inst[i + 6], qw = inst[i + 7];
      inst[i + 4] = w * qx + half * qz;
      inst[i + 5] = w * qy + half * qw;
      inst[i + 6] = w * qz - half * qx;
      inst[i + 7] = w * qw - half * qy;
    }
  }

  #events() {
    const x = this.#x;
    const does = this.#does;
    const { x: tx, y: ty, z: tz, sin, cos } = this.#rig;
    const count = x.out[abi.OUT_EVENTS];
    for (let i = 0, at = 0; i < count; i++, at += abi.EVENT_STRIDE) {
      const f = x.eventFloats;
      const a = x.events[at + 1];
      switch (x.events[at]) {
        case abi.EVENT_SOUND:
          does.play(a, f[at + 2], f[at + 3], tx + cos * f[at + 4] + sin * f[at + 6], ty + f[at + 5], tz - sin * f[at + 4] + cos * f[at + 6], f[at + 7]);
          break;
        case abi.EVENT_HAPTIC:
          does.pulse(a, f[at + 2], f[at + 3]);
          break;
        case abi.EVENT_CHOOSE:
          settings.choose(a, f[at + 2]);
          break;
        case abi.EVENT_SAVE:
          this.#new = false;
          try {
            localStorage.setItem(x.text(a), x.text(x.events[at + 2]));
          } catch { /* It will say so again next time. */ }
          break;
        case abi.EVENT_BACK: does.back(); break;
        case abi.EVENT_HOME: does.home(); break;
        case abi.EVENT_EXIT: does.leave(); break;
        case abi.EVENT_EDIT: does.edit(a); break;
        case abi.EVENT_WAIT: does.wait(a); break;
        case abi.EVENT_SOON: does.soon(x.events[at + 2], x.text(a)); break;
        case abi.EVENT_ROOM: does.room(a !== 0); break;
        case abi.EVENT_NAVIGATE: does.worlds(x.text(a)); break;
        default:
      }
    }
  }
}
