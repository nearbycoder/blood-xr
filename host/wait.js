// The room a person waits in while a world is on its way, in a headset. This says when it is there, how dark
// it is and what it has to say; engine/menu/wait.blood draws it. It exists so that the headset always has a
// frame to show: a page that sends none is replaced by the headset's own waiting place.
import * as abi from './abi.js';

/** Seconds for the world to go dark, and for the next one to come out of it. */
const DARKENS = 0.22;
const CLEARS = 0.3;
/** The same for a world that is there at once: a blink, to hide the change. */
const BLINKS = 0.05;
const OPENS = 0.12;
/** Seconds of waiting after which there is more to see than the dark. The same as in engine/menu/wait.blood. */
const NAMED_AFTER = 0.35;
/** Seconds in which the room goes, before the dark does. */
const GOES = 0.18;
/** Characters to a line of what went wrong, as wide as the menu's page. */
const LINE = 38;
const LONGEST_NAME = 24;

/**
 * What a renderer draws when there is no world: nothing at all, in the dark. It has the fields of an
 * `Experience` that renderers and the menu read.
 */
export class Nowhere {
  blank = true;
  /** Tells the menu that nothing has moved the head. */
  bare = true;
  input = new Float32Array(abi.IN_WORDS);
  out = new Uint32Array(abi.OUT_WORDS);
  inst = new Float32Array(abi.INSTANCE_STRIDE);
  draws = new Uint32Array(abi.DRAW_STRIDE);
  env = new Float32Array(abi.ENV_WORDS);

  constructor() {
    this.env[abi.ENV_EXPOSURE] = 1;
    this.env[abi.ENV_SUN_DIR + 1] = -1;
  }
}

const capital = (words) => words.charAt(0).toUpperCase() + words.slice(1);
/** `name`, if there is room for it. */
export const clip = (name) => (name.length > LONGEST_NAME ? `${name.slice(0, LONGEST_NAME - 1).trimEnd()}…` : name);

/** What to call the world at `url`, before its page has said. */
export function nameOf(url) {
  const parts = decodeURI(url.pathname).split('/').filter((part) => part && part !== 'index.html');
  return clip(capital((parts.at(-1) ?? url.host).replace(/\.\w+$/, '').replace(/[-_]+/g, ' ')));
}

/** The name in a page's title, which may go on with the site's. */
export const titleOf = (title) => clip(capital(title.split(/\s+[·|–—-]\s+/)[0].trim()));

export function lines(words, width = LINE) {
  const out = [''];
  for (const word of words.split(/\s+/)) {
    if (out.at(-1) && out.at(-1).length + word.length >= width) out.push('');
    out[out.length - 1] += (out.at(-1) ? ' ' : '') + word;
  }
  return out.slice(0, 4).join('\n');
}

export class Wait {
  nowhere = new Nowhere();
  phase = abi.WAIT_NONE;
  dark = 0;
  /** Whether there is a world to return to. */
  canReturn = true;
  #have = 0; #of = 0; #age = 0; #rev = 0; #told = 0; #quick = false; #seen = false; #left = 0;
  #words = { name: '', from: '', why: '', picture: '' };
  /** The picture of the world on its way, if it has one: something a renderer takes as a texture. */
  #picture = null;
  #covered = []; #answer = null;

  /** Somebody waits. */
  get waits() { return this.phase !== abi.WAIT_NONE; }
  /** There is something of it to see. */
  get up() { return this.waits || this.dark > 0; }
  /** Nothing of any world shows. */
  get covers() { return this.dark === 1; }

  /** The name to show, once there is any use in making a picture of it, or an empty one. */
  get title() { return this.waits && this.covers && this.#age > NAMED_AFTER * 0.7 ? this.#words.name : ''; }

  /** Nothing shows but the dark, where a frame that comes late can't be told from the one before. */
  get plain() { return this.covers && (this.#quick || this.#age < NAMED_AFTER); }

  /** Goes dark, on the way to `name` from `from`. It may be there already. */
  open(name, from) {
    if (!this.waits) this.#age = 0;
    this.#quick = this.#seen = false;
    this.#settle(null);
    this.#picture = null;
    this.#say({ name, from, why: '', picture: '' });
    this.tell(abi.WAIT_FINDING);
  }

  called(name) { this.#say({ name }); }

  /** Gives it a picture to show over the name. */
  pictured(picture) { this.#picture = picture; }

  /** The picture, once, when it is time to give it to the renderer. */
  takePicture() {
    const picture = this.title && this.#picture;
    if (!picture) return null;
    this.#picture = null;
    this.#say({ picture: 'yes' });
    return picture;
  }

  /** What is going on: one of `WAIT_*`, and for a download how many bytes have come and will. */
  tell(phase, have = 0, of = 0) {
    if (!this.waits && phase !== abi.WAIT_FINDING) return;
    this.phase = phase;
    this.#have = have / 1e6;
    this.#of = of / 1e6;
  }

  /** The next world is there already, so it needn't get dark slowly. */
  hurry() { this.#quick = this.#age < NAMED_AFTER; }

  /**
   * Puts out what shows in the dark, so that it isn't seen by the light of the world that comes. False while it
   * is still going.
   */
  empty() {
    if (this.#seen && this.phase !== abi.WAIT_OPENING) {
      this.tell(abi.WAIT_OPENING);
      this.#left = GOES;
    }
    return !this.#seen || this.#left <= 0;
  }

  /** Resolves once no world shows, or once nobody waits any more. */
  covered() {
    return this.covers ? Promise.resolve() : new Promise((done) => this.#covered.push(done));
  }

  /** Says what went wrong and resolves to `WAIT_STAY` or `WAIT_AGAIN`, or to null when it is overtaken. */
  fail(why) {
    this.#say({ why: lines(why) });
    this.phase = abi.WAIT_FAILED;
    return new Promise((done) => { this.#answer = done; });
  }

  /** The person has chosen. False if nobody had asked. */
  answer(how) {
    const asked = this.#answer !== null;
    this.#settle(how);
    return asked;
  }

  #settle(how) {
    this.#answer?.(how);
    this.#answer = null;
  }

  /** Whoever waits is there, or back. The dark clears by itself. */
  close() {
    this.phase = abi.WAIT_NONE;
    this.#settle(null);
    this.#release();
  }

  #release() { for (const done of this.#covered.splice(0)) done(); }

  /** The headset has come off. */
  drop() {
    this.close();
    this.dark = 0;
  }

  /** Before each frame. */
  step(dt) {
    if (!this.up) return;
    this.#age += dt;
    this.#left -= dt;
    // As engine/menu/wait.blood has it.
    if (this.phase === abi.WAIT_SURFACES ? this.#age > NAMED_AFTER * 3 : this.#age > NAMED_AFTER) this.#seen = true;
    const { waits, dark } = this;
    this.dark = waits ? Math.min(dark + dt / (this.#quick ? BLINKS : DARKENS), 1) : Math.max(dark - dt / (this.#quick ? OPENS : CLEARS), 0);
    if (this.dark === 1 && this.#covered.length) this.#release();
  }

  /** Tells the menu's own instance. */
  write(x) {
    const at = abi.IN_WAIT, { input } = x;
    input[at + abi.WAIT_PHASE] = this.phase;
    // Slow at both ends, which looks less like a switch.
    input[at + abi.WAIT_DARK] = this.dark * this.dark * (3 - 2 * this.dark);
    input[at + abi.WAIT_HAVE] = this.#have;
    input[at + abi.WAIT_OF] = this.#of;
    input[at + abi.WAIT_RETURN] = this.canReturn ? 1 : 0;
    input[at + abi.WAIT_AGE] = this.#age;
    input[at + abi.WAIT_WORDS] = this.#rev;
    if (this.#told === this.#rev) return;
    this.#told = this.#rev;
    for (const key in this.#words) x.restore(`wait.${key}`, this.#words[key]);
  }

  #say(words) {
    Object.assign(this.#words, words);
    this.#rev++;
  }
}
