// The person's own room, seen through the headset's cameras with the world put away. The world isn't run
// or drawn meanwhile. The renderer is given this in its place: nothing at all, for the menu to stand in.
import * as abi from './abi.js';

export class Room {
  /** Tells the menu that nothing has moved the head. */
  bare = true;
  out = new Uint32Array(abi.OUT_WORDS);
  draws = new Uint32Array(0);
  // Room for one, because a buffer can't be empty.
  inst = new Float32Array(abi.INSTANCE_STRIDE);
  meshRevs = [];
  #app;

  /** The world that was put away, by the address it was opened from, and the kind of session it ran in. */
  constructor(app) {
    this.#app = app;
    this.url = app.url;
    this.mode = app.mode;
  }

  get input() { return this.#app.x.input; }
  /** The menu's own light. The world's may be dark. */
  get env() { return this.#app.menu.instance.env; }

  /** Graphics that were lost and came back want the world's shapes again. */
  sync(renderer) {
    const { x } = this.#app;
    x.meshRevs.length = 0;
    x.meshRev = x.materialRev = -1;
    x.sync(renderer);
  }
}
