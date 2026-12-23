// Hearing and speaking for pages, on this computer and without the internet. A browser such as the
// Quest's can do neither: the page records while the person holds the talk button, and plays the answer.
// Answers are read by the voices of tools/live/speaker.mjs, or by macOS's own where those can't be had.
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { release, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { pieces } from '../../host/live/ear.js';
import { Speaker } from './speaker.mjs';

const run = promisify(execFile);
const SOURCE = fileURLToPath(new URL('./hear.swift', import.meta.url));
/** A minute of what the page sends: 16 bits, 16,000 times a second. */
export const LONGEST = 60 * 32_000 + 1024;
/** Darwin 25 is macOS 26, the first with this recogniser. */
const FIRST_DARWIN = 25;
/** Characters of one answer. Pages send less: host/live/ear.js cuts them for the ear. */
const MOST = 1200;
/** What the voices read numbers and dates in. Japanese would need another 107 MB. */
const LANGUAGES = ['en', 'de', 'es', 'fr', 'it', 'pt', 'ko', 'zh'];
/** Milliseconds worth waiting for a voice that is just starting. */
const PATIENCE = 2500;
/** Answers made before a page has asked for them, and milliseconds until one is given up. */
const MOST_AHEAD = 4, AHEAD = 20_000;

export class Voice {
  #home; #ready = null; #last = Promise.resolve(); #ahead = new Map();

  constructor(home) {
    this.#home = home;
    this.speaker = new Speaker(home);
  }

  /** Whether this computer could turn speech into text, without trying. */
  get available() {
    return on() && process.platform === 'darwin' && parseInt(release(), 10) >= FIRST_DARWIN && existsSync('/usr/bin/swiftc');
  }

  /** Whether it could read answers aloud. */
  get speaks() { return on() && (process.platform === 'darwin' || Speaker.possible); }

  /** Whether there is a choice of voices, or will be shortly. */
  get chooses() { return this.speaks && this.speaker.state !== 'failed'; }

  /** Gets the voices ready, so that the first answer doesn't wait for them. */
  start() { if (this.speaks) this.speaker.start(); }

  close() {
    for (const key of this.#ahead.keys()) this.#take(key)?.return();
    this.speaker.close();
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

  /** Makes the sound of an answer that `device` will ask for in a moment, in the same words. */
  speakSoon(device, text, how) {
    const key = keyOf(device, text, how);
    if (this.speaker.state !== 'ready' || this.#ahead.has(key)) return;
    if (this.#ahead.size >= MOST_AHEAD) this.#take(this.#ahead.keys().next().value).return();
    const sound = keep(this.speak(text, how));
    this.#ahead.set(key, { sound, timer: setTimeout(() => this.#take(key)?.return(), AHEAD).unref() });
  }

  #take(key) {
    const found = this.#ahead.get(key);
    if (!found) return null;
    this.#ahead.delete(key);
    clearTimeout(found.timer);
    return found.sound;
  }

  /**
   * The text as sound, in pieces as they are made: 16 bits, 24,000 times a second, one channel. With
   * `only`, no other voice will do.
   */
  async *speak(text, { voice, speed = 1, language, only = false, device } = {}) {
    const made = device && this.#take(keyOf(device, text, { voice, speed, language }));
    if (made) return yield* made;
    const lines = pieces(text.slice(0, MOST));
    if (!lines.length) return;
    const base = String(language ?? 'en').slice(0, 2).toLowerCase();
    this.start();
    // It may have only just started, or fallen a moment ago, and then it is soon back.
    for (let turn = 0; turn < 2 && await this.speaker.ready(turn || this.speaker.settled ? PATIENCE : 0); turn++) {
      let any = false;
      try {
        for await (const piece of this.speaker.say(lines, { voice, speed, language: LANGUAGES.includes(base) ? safeLanguage(language) : 'en' })) {
          any = true;
          yield piece;
        }
        return;
      } catch (error) { if (any) throw error; }
    }
    if (only) throw new Error(this.speaker.why || 'The voices are still being set up. Try again in a moment.');
    if (process.platform !== 'darwin') throw new Error('This computer has no voice yet.');
    yield await this.#system(lines.join(' '), speed);
  }

  /** The voice chosen in the computer's settings. */
  #system(text, speed) {
    return this.#turn(async (folder) => {
      const from = join(folder, 'say.txt'), to = join(folder, 'say.wav');
      // Double brackets are commands to the voice.
      writeFileSync(from, text.replaceAll('[[', '['), { mode: 0o600 });
      await run('/usr/bin/say', ['-f', from, '-o', to, '--data-format=LEI16@24000', ...(speed === 1 ? [] : ['-r', String(Math.round(175 * speed))])], { timeout: 30_000 });
      const file = readFileSync(to);
      const data = file.indexOf('data', 12, 'latin1');
      return file.subarray(data + 8);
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

const keyOf = (device, text, { voice, speed, language }) => JSON.stringify([device, text, voice, speed, language]);

/** Takes everything from `sound` as it is made, and hands it out when asked. Leaving early stops the making. */
function keep(sound) {
  const held = [];
  let over = false, problem = null, wake = () => {};
  (async () => {
    try { for await (const piece of sound) { held.push(piece); wake(); } } catch (error) { problem = error; }
    over = true;
    wake();
  })();
  return {
    async *[Symbol.asyncIterator]() {
      try {
        for (;;) {
          if (held.length) yield held.shift();
          else if (over) break;
          else await new Promise((done) => { wake = done; });
        }
        if (problem) throw problem;
      } finally { sound.return(); }
    },
    return() { sound.return(); },
  };
}

const on = () => process.env.BXR_LIVE_VOICE !== 'off';
const safeLanguage = (language) => (/^[a-z]{2,3}(-[a-z0-9]{2,8}){0,3}$/i.test(language ?? '') ? language : 'en-US');
