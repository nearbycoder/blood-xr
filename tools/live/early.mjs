// Has worlds compiled before somebody goes there: after the server starts, and once saving has stopped for a
// moment. One at a time and at low priority, so that whoever works on this computer hardly notices.
import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MENU } from '../build.mjs';

/** Milliseconds without a save. Somebody at work saves again before that. */
const SETTLES = 6000;
/** Where the menu's way out of every world leads. */
const HALL = 'atrium';

/** When anything that `folder` is compiled from was last saved, in milliseconds. */
export function newest(root, folder) {
  let last = 0;
  const look = (path) => {
    const at = statSync(path);
    last = Math.max(last, at.mtimeMs);
    // A folder says when something in it was taken away.
    if (at.isDirectory()) for (const name of readdirSync(path)) if (!name.startsWith('.')) look(join(path, name));
  };
  for (const part of ['engine', folder, 'workspace.blood']) look(join(root, part));
  look(fileURLToPath(new URL('./builder.mjs', import.meta.url)));
  return last;
}

export class Early {
  #builder; #names; #timer = null; #turn = 0;

  /** `names` returns the experiences there are. */
  constructor(builder, names) {
    this.#builder = builder;
    this.#names = names;
    this.soon(0);
  }

  /** Begins again, once nothing has been saved for a while. */
  soon(after = SETTLES) {
    this.#turn++;
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => this.#go(this.#turn), after);
    this.#timer.unref?.();
  }

  async #go(turn) {
    const names = this.#names();
    for (const name of [...new Set([MENU, ...names.filter((n) => n === HALL), ...names])]) {
      if (turn !== this.#turn) return;
      // One that had to give way gets another chance.
      try { for (let i = 0; i < 3 && turn === this.#turn && await this.#builder.early(name); i++); } catch { /* Whoever goes there is told. */ }
    }
  }

  stop() {
    this.#turn++;
    clearTimeout(this.#timer);
    this.#builder.stop();
  }
}
