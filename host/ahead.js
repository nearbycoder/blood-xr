// Gets the next world ready before somebody goes there, while they still point at the way to it: its code is
// downloaded and compiled, and it is set up in a worker, which keeps it. Going there then only takes the
// moment in which its memory is copied over. The page's own thread, which draws the running world, has next to
// nothing to do for it. See `expect` in navigate.js for who asks.
import { moduleAt } from './modules.js';
import { startLater } from './start.js';

/** Milliseconds a world is kept ready. It takes up as much memory as one that runs. */
const KEEPS = 60_000;
/** Milliseconds after which the server is asked whether it is still the same. */
const TRUSTED = 10_000;

const nothing = () => {};

export class Ahead {
  /** `{ href, page, key, load, made, later, on, timer }`: the address, what `look` promised, and how far it is. */
  #next = null;

  /**
   * Somebody seems about to go to `url`. `look` finds out what is there: see `travel` in run.js. `how` says
   * what to set up: null for nothing, or `{ key, load }`, where `key` is what `take` will ask for. `load(on)`
   * is for another build than the one there, and resolves like `moduleAt`.
   */
  expect(url, look, how) {
    if (this.#next?.href === url.href) return;
    this.forget();
    const next = this.#next = { href: url.href, page: look(), key: null, load: null, made: null, later: null, on: {}, timer: 0 };
    next.timer = setTimeout(() => this.#drop(next), KEEPS);
    next.page.then((found) => {
      if (next !== this.#next) return;
      const as = found && how(found);
      if (!as) return;
      Object.assign(next, as);
      next.made = this.#make(next);
      next.made.catch(() => this.#drop(next));
    }, () => this.#drop(next));
  }

  async #make(next) {
    const on = { arrived: (...how) => { next.arrived = how; next.on.arrived?.(...how); } };
    const { module, build } = await (next.load ? next.load(on) : moduleAt(next.key, { on }));
    next.at = performance.now();
    // Nobody is going there any more.
    if (next.gone) return null;
    next.later = startLater(module);
    return { module, build };
  }

  /** What was found at `url`, or null if nobody has looked. */
  page(url) { return this.#next?.href === url.href ? this.#next.page : null; }

  /**
   * The world expected as `key`, started: `{ x, build }`, or null if it wasn't expected or something is wrong with it.
   * It is no longer kept then. `on` is as for `moduleAt`.
   */
  async take(key, on = {}) {
    const next = this.#next;
    if (!next || !key || next.key !== key) {
      this.forget();
      return null;
    }
    this.#next = null;
    clearTimeout(next.timer);
    next.on = on;
    if (next.arrived && !next.later) on.arrived?.(...next.arrived);
    try {
      const { module, build } = await next.made;
      if (!next.load && performance.now() - next.at > TRUSTED && (await moduleAt(key)).module !== module) {
        next.later.drop();
        return null;
      }
      on.compiled?.();
      const x = await next.later.start();
      return x && { x, build };
    } catch {
      // Whoever takes the ordinary way hears what it is.
      next.later?.drop();
      return null;
    }
  }

  /** Lets go of it. */
  forget() { if (this.#next) this.#drop(this.#next); }

  #drop(next) {
    if (this.#next === next) this.#next = null;
    next.gone = true;
    clearTimeout(next.timer);
    next.made?.catch(nothing);
    next.later?.drop();
  }
}
