// The voices that answers can be read in, who chose which, and what someone says to change it.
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

/** The voice called `name`, by its id, its name or a word for what it is like. */
export function voiceCalled(name) {
  const word = String(name ?? '').toLowerCase().replace(/[^a-z ]/g, '').replace(/^(the|a|an|your) /, '').replace(/ (voice|one)$/, '').trim();
  const called = (w) => VOICES.find((v) => v.words.includes(w));
  return called(word) ?? called(word.replace(/s$/, '')) ?? null;
}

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

const POLITE = /^(?:(?:please|hey|hi|ok|okay|now|so|and|can you|could you|would you|will you|i want you to|i would like you to|id like you to|lets) )+|(?: (?:please|now|instead|thanks|thank you|for me|from now on|again))+$/g;
const TALK = '(?:speak|talk|read)';

/**
 * What someone wants of the voice itself, or null if what they said is for the agent. Only a whole
 * sentence that can mean nothing else counts: "use the deep voice for the troll" is about the world.
 *   { voice } an id, { step } 1 for the next one or -1, { speed } 1 for faster or -1, or 0 for its own pace,
 *   { muted }, { list: true }, { unknown } a voice there isn't
 */
export function wish(text) {
  const said = String(text).toLowerCase().replace(/['’]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
  if (said.length > 80) return null;
  const t = said.replace(POLITE, '').trim();
  const is = (pattern) => new RegExp(`^(?:${pattern})$`).exec(t);
  let m;

  if (is('(?:whats|what are|which|what|list|tell me|name|show me)(?: are)?(?: all)?(?: the| your)? voices(?: do you have| are there| can you do| have you got| can i choose)?|(?:what|which) (?:other )?voices (?:do you have|are there|can i choose|can you use)')) return { list: true };
  if (is('(?:(?:change|switch|swap)(?: to)? (?:to )?|use |try |give me |play )?(?:the )?(?:next|another|a different|a new) voice|change (?:your|the) voice|use a different one of your voices')) return { step: 1 };
  if (is('(?:(?:change|switch|go)(?: back)? to |use |try )?(?:the )?(?:previous|last|old) voice|(?:use |change to )?the voice before')) return { step: -1 };

  if (is(`${TALK} (?:a (?:bit|little) |much )?(?:faster|quicker|more quickly)|(?:make|set) your voice (?:a (?:bit|little) )?(?:faster|quicker)|you(?:re| are) (?:speaking|talking) too slow(?:ly)?`)) return { speed: 1 };
  if (is(`${TALK} (?:a (?:bit|little) |much )?(?:slower|more slowly)|(?:make|set) your voice (?:a (?:bit|little) )?slower|you(?:re| are) (?:speaking|talking) too (?:fast|quick|quickly)`)) return { speed: -1 };
  if (is(`${TALK} (?:normally|at (?:a |your )?(?:normal|usual) (?:speed|pace))|(?:normal|usual) speaking (?:speed|pace)`)) return { speed: 0 };

  if (is('(?:dont|do not|stop|no more) (?:speak|speaking|talk|talking)(?: to me| out loud| aloud)?|(?:dont|do not|stop) (?:read|reading) (?:your |the )?answers?(?: out loud| aloud| out)?|be (?:quiet|silent)|mute (?:yourself|your voice)|turn (?:off your voice|your voice off)')) return { muted: true };
  if (is('(?:you can |you may |start )?(?:speak|speaking|talk|talking) (?:to me|out loud|aloud)|(?:you can|you may|start) (?:speak|speaking|talk|talking)|read (?:your |the )?answers?(?: out loud| aloud| out| to me)|unmute (?:yourself|your voice)|turn (?:on your voice|your voice on)')
    || (/^(?:speak|talk)$/.test(t) && / again/.test(said))) return { muted: false };

  // With "your voice" it can only be about this, so a voice there isn't gets an answer too.
  if ((m = is('(?:change|switch|set|turn|make) your voice (to |into |back to |sound like )?(?:be )?(.+)'))) {
    const found = voiceCalled(m[2]) ?? voiceCalled(m[2].replace(/(?:er|est)$/, ''));
    const name = m[2].replace(/^(the|a|an) /, '');
    return found ? { voice: found.id } : m[1] && !name.includes(' ') ? { unknown: name } : null;
  }
  m = is('(?:change|switch|set) (?:the |to )?voice to (.+)') ?? is('(?:(?:change|switch) (?:back )?to|use|try|give me|i want|put on|speak in|talk in|speak with|talk with|answer in|answer with|go back to) (?:the |your |a )?(.+?) voice')
    ?? is('(?:use|try|change to|switch to) (?:the )?voice (?:called |named )?(.+)') ?? is('(?:the )?(.+?) voice');
  if (m) { const found = voiceCalled(m[1]); return found ? { voice: found.id } : null; }
  // Without the word "voice", only a name will do. "Change to scarlet" is about a colour.
  m = is('(?:speak|talk|sound|answer) (?:like|as) (?:the )?(.+)');
  const found = m && VOICES.find((v) => v.words.slice(0, 3).includes(m[1]));
  return found ? { voice: found.id } : null;
}
