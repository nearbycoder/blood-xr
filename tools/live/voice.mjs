// Hearing and speaking for browsers that can't, such as the Quest's. The page records while the
// person holds the talk button, and this computer turns that into text without the internet.
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { release, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);
const SOURCE = fileURLToPath(new URL('./hear.swift', import.meta.url));
/** A minute of what the page sends: 16 bits, 16,000 times a second. */
export const LONGEST = 60 * 32_000 + 1024;
/** Darwin 25 is macOS 26, the first with this recogniser. */
const FIRST_DARWIN = 25;

export class Voice {
  #home; #ready = null; #last = Promise.resolve();

  constructor(home) { this.#home = home; }

  /** Whether this computer could do it, without trying. */
  get available() {
    return process.env.BXR_LIVE_VOICE !== 'off' && process.platform === 'darwin' && parseInt(release(), 10) >= FIRST_DARWIN && existsSync('/usr/bin/swiftc');
  }

  /** Compiles the recogniser the first time, which takes a few seconds, and keeps it. */
  prepare() {
    return (this.#ready ??= (async () => {
      const name = createHash('sha256').update(readFileSync(SOURCE)).update(release()).digest('hex').slice(0, 16);
      const tool = join(this.#home, `hear-${name}`);
      if (!existsSync(tool)) {
        mkdirSync(this.#home, { recursive: true, mode: 0o700 });
        const making = `${tool}.${process.pid}`;
        await run('/usr/bin/swiftc', ['-O', '-parse-as-library', SOURCE, '-o', making], { timeout: 120_000 });
        renameSync(making, tool);
      }
      return tool;
    })().catch((error) => { this.#ready = null; throw error; }));
  }

  /** The words in a WAV file. The recording is deleted straight after. */
  hear(wav, language) {
    if (wav.length < 44 || wav.length > LONGEST || wav.toString('latin1', 0, 4) !== 'RIFF' || wav.toString('latin1', 8, 12) !== 'WAVE') {
      return Promise.reject(new Error('That is not a recording this can read.'));
    }
    return this.#turn(async (folder) => {
      const file = join(folder, 'said.wav');
      writeFileSync(file, wav, { mode: 0o600 });
      const { stdout } = await run(await this.prepare(), [file, safeLanguage(language)], { timeout: 60_000 }).catch((error) => {
        throw new Error(error.code === 3 ? 'This computer cannot recognise your language.' : 'This computer could not turn that into text.', { cause: error });
      });
      return stdout.trim();
    });
  }

  /** The text as a WAV file, in the voice chosen in the computer's settings. */
  speak(text) {
    return this.#turn(async (folder) => {
      const from = join(folder, 'say.txt'), to = join(folder, 'say.wav');
      // Double brackets are commands to the voice.
      writeFileSync(from, text.slice(0, 1000).replaceAll('[[', '['), { mode: 0o600 });
      await run('/usr/bin/say', ['-f', from, '-o', to, '--data-format=LEI16@22050'], { timeout: 30_000 });
      return readFileSync(to);
    });
  }

  // One at a time, so that nobody on the network can fill the computer with them.
  #turn(work) {
    const mine = this.#last.then(async () => {
      const folder = mkdtempSync(join(tmpdir(), 'bxr-voice-'));
      try { return await work(folder); } finally { rmSync(folder, { recursive: true, force: true }); }
    });
    this.#last = mine.catch(() => {});
    return mine;
  }
}

const safeLanguage = (language) => (/^[a-z]{2,3}(-[a-z0-9]{2,8}){0,3}$/i.test(language ?? '') ? language : 'en-US');
