// Things from outside the world, such as one made of a picture: fetches their triangles and puts them
// where the person let go. The world knows each by its name, `figure:<id>`, see engine/live/figures.blood.
import { LOAD_FIGURE } from '../abi.js';
import { loadTexture } from '../assets/index.js';

const FILLS = 0x31474946;
const FOLDER = '/live/plucked/';
/** Something let go this close above a surface was meant to stand on it, in metres. */
const NEAR = 0.35;

export class Figures {
  #live; #app; #waiting = new Map(); #meshes = new Map(); #known = new Map();

  constructor(live, app) { this.#live = live; this.#app = app; }

  /** Whether there are any in the world, or were. */
  get any() { return [...this.#app.x.loads.keys()].some((key) => key.startsWith(`${LOAD_FIGURE} `)); }

  /** The world has an empty one and asks for what is in it. */
  async wanted(url, mesh) {
    const id = url.startsWith(FOLDER) ? url.slice(FOLDER.length).split('/')[0] : null;
    if (!id) return;
    this.#meshes.set(id, mesh);
    const done = this.#waiting.get(id);
    this.#waiting.delete(id);
    try {
      const reply = await this.#fill(id);
      done?.resolve(reply);
    } catch (e) {
      if (done) done.reject(e); else this.#live.tellPerson(`Something from the browser is missing: ${e.message}`);
    }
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
    const { subject: [x, y, w, h], shape } = m;
    height = Math.max(height, m.least ?? 0);
    const turn = pose.slice(3), size = Math.max(w * shape, h) * height;
    const [dx, dy, dz] = rotate(turn, [(x + w / 2 - 0.5) * shape * height, (0.5 - y - h / 2) * height, 0]);
    const at = [pose[0] + dx, pose[1] + dy, pose[2] + dz];
    const tall = h * height / 2;
    const { reply: below } = await this.#live.command({ op: 'pick', head: { from: at, direction: [0, -1, 0] } });
    const under = below.head?.distance;
    if (under !== undefined && under < tall + NEAR) at[1] += tall - under;
    return this.#spawn(m, { position: at, rotation: turn, scale: size });
  }

  /**
   * The same for something that nobody held: its foot at `at`, `height` metres tall, turned to the person. Without a
   * place it goes where they point, or in front of them. `instead` is the name of one to take the place of, which
   * may have been moved, turned and sized since.
   */
  async place(m, { at, height = 0.5, instead }) {
    const { subject: [, , w, h], shape } = m;
    const [old] = instead ? (await this.#named(instead)).filter((e) => e.name === instead && e.shown) : [];
    const was = old && this.#known.get(/figure:([\w-]+)/.exec(old.mesh)?.[1]);
    let foot, tall = height, rotation;
    if (was) {
      const [, , ow, oh] = was.subject;
      tall = old.scale[1] * oh / Math.max(ow * was.shape, oh);
      foot = [old.position[0], old.position[1] - tall / 2, old.position[2]];
      ({ rotation } = old);
    } else {
      foot = at ?? this.#ahead();
      const [x, , z] = this.#live.pointing().person.position;
      rotation = [0, Math.atan2(x - foot[0], z - foot[2]) * 180 / Math.PI, 0];
    }
    const scale = Math.max(w * shape, h) / h * tall, position = [foot[0], foot[1] + tall / 2, foot[2]];
    const { name, id } = await this.#spawn(m, { position, rotation, scale }, was && old);
    return { name, id, foot: foot.map((v) => Math.round(v * 100) / 100), height: Math.round(tall * 100) / 100 };
  }

  #ahead() {
    const { right_hand: right, left_hand: left, cursor, person: { position: [x, y, z], facing, right: side } } = this.#live.pointing();
    const on = [right, left, cursor].find((hit) => hit?.point && hit.distance < 6);
    if (on) return on.point;
    // To the side of the browser, if that is where one would be looking.
    const out = this.#live.browse.shown ? 1.1 : 0.2, long = Math.hypot(facing[0], facing[2]) || 1;
    const to = [x + facing[0] / long * 1.3 + side[0] * out, y, z + facing[2] / long * 1.3 + side[2] * out];
    const below = JSON.parse(this.#app.x.command(JSON.stringify({ op: 'pick', head: { from: to, direction: [0, -1, 0] } }))).head;
    return below?.point ?? [to[0], 0, to[2]];
  }

  async #named(name) { return (await this.#live.command({ op: 'list', name, limit: 100 })).reply.entities ?? []; }

  /** Makes the thing, once its triangles have come, and takes `old` away in the same step. */
  async #spawn(m, how, old = null) {
    const { id } = m;
    let name = old?.name ?? m.name;
    if (!old) {
      const taken = new Set((await this.#named(m.name)).map((e) => e.name));
      for (let n = 2; taken.has(name); n++) name = `${m.name} ${n}`;
    }
    this.#known.set(id, m);
    const filled = new Promise((resolve, reject) => { this.#waiting.set(id, { resolve, reject }); });
    const spawn = { op: 'spawn', shape: `figure:${id}`, material: `figure:${id}`, name, ...how };
    const { reply } = await this.#live.command(old ? [{ op: 'despawn', entity: old.id }, spawn] : spawn);
    if (!reply.ok) { this.#waiting.delete(id); throw new Error(reply.error); }
    const made = (old ? reply.results[1] : reply).entities?.[0];
    // One that has stood here before is still in the world's memory, and isn't asked for again.
    if (this.#meshes.has(id)) this.#waiting.delete(id);
    else await Promise.race([filled, new Promise((_, no) => setTimeout(no, 15_000, new Error('It took too long to come.')))]);
    return { name, id: made?.id };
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
