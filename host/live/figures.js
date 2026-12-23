// Things from outside the world, such as one made of a picture: fetches their triangles and puts them
// where the person let go. The world knows each by its name, `figure:<id>`, see engine/live/figures.blood.
import { LOAD_FIGURE } from '../abi.js';
import { loadTexture } from '../assets/index.js';

const FILLS = 0x31474946;
const FOLDER = '/live/plucked/';
/** Something let go this close above a surface was meant to stand on it, in metres. */
const NEAR = 0.35;

export class Figures {
  #live; #app; #waiting = new Map(); #meshes = new Map();

  constructor(live, app) { this.#live = live; this.#app = app; }

  /** Whether there are any in the world, or were. */
  get any() { return [...this.#app.x.loads.keys()].some((key) => key.startsWith(`${LOAD_FIGURE} `)); }

  /** The world has an empty one and asks for what is in it. */
  async wanted(url, mesh) {
    const id = url.startsWith(FOLDER) ? url.slice(FOLDER.length).split('/')[0] : null;
    if (!id) return;
    this.#meshes.set(id, mesh);
    const done = this.#waiting.get(id);
    try { done?.resolve(await this.#fill(id)); } catch (e) { done?.reject(e); if (!done) this.#live.tellPerson(`The ${id.slice(0, 8)} thing from the browser is missing: ${e.message}`); }
    this.#waiting.delete(id);
  }

  /** Fetches it as it is now, and swaps triangles and picture in one frame. */
  async #fill(id) {
    const { x, renderer } = this.#app;
    const got = await fetch(`${FOLDER}${id}/now.figure`);
    if (!got.ok) throw new Error('its files are not on the computer any more.');
    const file = new Uint8Array(await got.arrayBuffer());
    const look = new TextDecoder().decode(file.subarray(12, 12 + new DataView(file.buffer).getUint32(8, true)));
    const picture = await loadTexture(`${FOLDER}${id}/${look}`, renderer.gl ?? renderer.device);
    // New code may be running by now, and will have asked for itself.
    if (this.#app.x !== x) return null;
    const request = new Uint8Array(8 + file.length), head = new DataView(request.buffer);
    head.setUint32(0, FILLS, true);
    head.setUint32(4, this.#meshes.get(id), true);
    request.set(file, 8);
    const reply = x.fill(request);
    if (!reply.ok) throw new Error(reply.error);
    // It would come a few frames later by itself, and until then the new shape would wear the old picture.
    renderer.setTexture(reply.texture, picture);
    return reply;
  }

  /**
   * Puts one in the world as a change like any other, so it can be undone. `place` is the pose of the whole
   * picture and its height in metres; the thing stands where it was in the picture.
   */
  async stand(m, { pose, height }) {
    const { id, subject: [x, y, w, h], shape } = m;
    const { reply: before } = await this.#live.command({ op: 'list', name: m.name, limit: 100 });
    const taken = new Set((before.entities ?? []).map((e) => e.name));
    let name = m.name;
    for (let n = 2; taken.has(name); n++) name = `${m.name} ${n}`;
    const turn = pose.slice(3), size = Math.max(w * shape, h) * height;
    const [dx, dy, dz] = rotate(turn, [(x + w / 2 - 0.5) * shape * height, (0.5 - y - h / 2) * height, 0]);
    const at = [pose[0] + dx, pose[1] + dy, pose[2] + dz];
    const tall = h * height / 2;
    const { reply: below } = await this.#live.command({ op: 'pick', head: { from: at, direction: [0, -1, 0] } });
    const under = below.head?.distance;
    if (under !== undefined && under < tall + NEAR) at[1] += tall - under;
    const filled = new Promise((resolve, reject) => { this.#waiting.set(id, { resolve, reject }); });
    const { reply } = await this.#live.command({ op: 'spawn', shape: `figure:${id}`, material: `figure:${id}`, name, position: at, rotation: turn, scale: size });
    if (!reply.ok) { this.#waiting.delete(id); throw new Error(reply.error); }
    // A copy of one that is here already has its triangles.
    if (this.#meshes.has(id) && !this.#waiting.has(id)) return { name };
    return { name, ...(await Promise.race([filled, new Promise((_, no) => setTimeout(no, 15_000, new Error('It took too long to come.')))])) };
  }

  /** A later stage of one that stands here. */
  async better({ id }) {
    if (!this.#meshes.has(id)) return null;
    return this.#fill(id);
  }

  /** Another experience, or new code: what it wants it asks for again. */
  forget() { this.#meshes.clear(); }
}

function rotate([x, y, z, w], [a, b, c]) {
  const tx = 2 * (y * c - z * b), ty = 2 * (z * a - x * c), tz = 2 * (x * b - y * a);
  return [a + w * tx + y * tz - z * ty, b + w * ty + z * tx - x * tz, c + w * tz + x * ty - y * tx];
}
