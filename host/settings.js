// What a person has chosen for themselves: how they move, how the picture is made and how loud it is.
// It is kept on the device, once for every experience on a site, and the same whether it was chosen in
// the headset's menu or on a page. It goes to experiences in `IN_CHOICES`.
import * as abi from './abi.js';

const KEY = 'bxr.choices';

/** In the order of `CHOICE_*`. The first is whether anything about moving was chosen. */
export const USUAL = [0, 0, 0, 1.8, 1, 1, abi.QUALITY_AUTO, 1, 1];
const NAMES = ['moved', 'movement', 'turning', 'walkSpeed', 'darken', 'runByHand', 'quality', 'volume', 'menuSize'];
const LIMITS = [[0, 1], [0, 2], [0, 2], [0.3, 6], [0, 1], [0, 1], [0, 3], [0, 1], [0.6, 2]];
const WHOLE = [true, true, true, false, true, true, true, false, false];

class Settings extends EventTarget {
  values = new Float32Array(USUAL);

  constructor() {
    super();
    this.#read();
    // Another tab, or another experience on this page's site.
    globalThis.addEventListener?.('storage', ({ key }) => {
      if (key === KEY || key === null) {
        this.#read();
        this.#tell();
      }
    });
  }

  get quality() { return this.values[abi.CHOICE_QUALITY]; }
  get volume() { return this.values[abi.CHOICE_VOLUME]; }

  /** Changes one, by its `CHOICE_*` number. What isn't a choice or a number is ignored. */
  choose(choice, value) {
    if (!LIMITS[choice] || !Number.isFinite(value)) return;
    const [low, high] = LIMITS[choice];
    const fair = Math.min(high, Math.max(low, WHOLE[choice] ? Math.round(value) : value));
    const moving = choice <= abi.CHOICE_RUN_BY_HAND;
    // Asking for what is usual still counts: a world may do something else by itself.
    if (this.values[choice] === Math.fround(fair) && (!moving || this.values[abi.CHOICE_MOVED])) return;
    this.values[choice] = fair;
    if (moving) this.values[abi.CHOICE_MOVED] = 1;
    this.#write();
    this.#tell();
  }

  /** Forgets them all. */
  reset() {
    this.values.set(USUAL);
    this.#write();
    this.#tell();
  }

  #tell() { this.dispatchEvent(new Event('change')); }

  // Storage throws in private windows. The choices then last as long as the page.
  #read() {
    try {
      const kept = JSON.parse(localStorage.getItem(KEY) ?? '{}');
      NAMES.forEach((name, i) => {
        const [low, high] = LIMITS[i];
        const v = kept[name];
        this.values[i] = typeof v === 'number' && v >= low && v <= high ? v : USUAL[i];
      });
    } catch { /* see above */ }
  }

  #write() {
    const kept = Object.fromEntries(NAMES.map((name, i) => [name, Math.round(this.values[i] * 1000) / 1000]));
    try {
      localStorage.setItem(KEY, JSON.stringify(kept));
    } catch { /* see above */ }
  }
}

/** One for the page, however many experiences are on it. */
export const settings = new Settings();
