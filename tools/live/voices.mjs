// The voices that answers can be read in, and who chose which.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { writePrivate } from './pairing.mjs';

/** Each has an `id`, a `name`, what it is like and a line to try it with. The rest is for tools/live/speak.py. */
export const VOICES = JSON.parse(readFileSync(new URL('./voices.json', import.meta.url), 'utf8'));
export const DEFAULT = VOICES[0].id;
/** What a person may choose between, as pages know it. */
export const LIST = VOICES.map(({ id, name, about }) => ({ id, name, about }));
/** How fast it speaks: 1 is the voice's own pace. */
export const SPEEDS = [0.8, 1, 1.25, 1.5];
const MOST = 64;

/** The voice with this id or name. */
export const voiceCalled = (name) => VOICES.find((v) => v.id === String(name ?? '').trim().toLowerCase()) ?? null;

/** What each paired device chose, kept on this computer. */
export class Choices {
  #file; #all = {}; #first;

  /** `voice` is the one to begin with, on every device, until somebody chooses another. */
  constructor(home, voice) {
    this.#file = join(home, 'voice.json');
    this.#first = voice ?? DEFAULT;
    try { this.#all = JSON.parse(readFileSync(this.#file, 'utf8')) ?? {}; } catch { /* nobody chose yet */ }
    if (voice) for (const of of Object.values(this.#all)) delete of.voice;
  }

  of(device) {
    const { voice, speed, muted } = this.#all[device] ?? {};
    return { voice: VOICES.some((v) => v.id === voice) ? voice : this.#first, speed: SPEEDS.includes(speed) ? speed : 1, muted: muted === true };
  }

  /** Takes what is valid of `{ voice, speed, muted }`, and forgets the rest. */
  set(device, change) {
    const now = this.of(device);
    const next = {
      voice: VOICES.some((v) => v.id === change.voice) ? change.voice : now.voice,
      speed: SPEEDS.includes(change.speed) ? change.speed : now.speed,
      muted: typeof change.muted === 'boolean' ? change.muted : now.muted,
    };
    delete this.#all[device];
    this.#all[device] = next;
    for (const old of Object.keys(this.#all).slice(0, -MOST)) delete this.#all[old];
    writePrivate(this.#file, `${JSON.stringify(this.#all, null, 1)}\n`);
    return next;
  }
}
