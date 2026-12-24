// Which model an app uses, and how hard it thinks. The names come from the app itself, so a new
// model shows up when the app has it and nothing here goes out of date.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * What an app's `open` reports, as far as the app says:
 *   models   [{ id, name, about, older, efforts: [id] }], the app's own suggestion first
 *   model    the id in use, one of those where possible
 *   effort   how hard it thinks, or '' when the app doesn't say
 */
/** Left out on purpose: what some apps offer beyond these goes on by itself, or hands work to others, and here only the person starts a turn. */
export const EFFORTS = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];

export const NOTHING = { models: [], model: '', effort: '' };

/** The person's choices, by app. Kept on this computer, and apart from the apps' own settings. */
export class Choices {
  #file;
  constructor(home) { this.#file = join(home, 'models.json'); }

  #all() { try { return JSON.parse(readFileSync(this.#file, 'utf8')) ?? {}; } catch { return {}; } }

  /** Whether an app has to ask before it acts. Only a plain `false` in the file means no. */
  get asking() { return this.#all().asking !== false; }
  set asking(on) { this.#write({ ...this.#all(), asking: on }); }

  /** Whether not having to ask also holds for a conversation that has read the web. Only a plain `true` means yes. */
  get always() { return this.#all().always === true; }
  set always(on) { this.#write({ ...this.#all(), always: on }); }

  #write(all) {
    mkdirSync(join(this.#file, '..'), { recursive: true, mode: 0o700 });
    writeFileSync(this.#file, JSON.stringify(all), { mode: 0o600 });
  }

  of(app) {
    const { model, effort } = this.#all()[app] ?? {};
    return { ...(typeof model === 'string' ? { model } : {}), ...(typeof effort === 'string' ? { effort } : {}) };
  }

  keep(app, { model, effort }) { this.#write({ ...this.#all(), [app]: { model, effort } }); }
}

const plain = (text) => String(text).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
const NUMBERS = { zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9 };
const spoken = (text) => plain(String(text).toLowerCase().replace(/\bpoint\b/g, '.').replace(/\b(zero|one|two|three|four|five|six|seven|eight|nine)\b/g, (w) => NUMBERS[w]));

/** The model someone means by "sonnet", "Opus 5.6" or "GPT six point three Astra". The first in the list wins. */
export function findModel(models, words) {
  const want = spoken(words);
  if (!want) return null;
  const short = (m) => plain(m.name.replace(/\([^)]*\)/g, '').replace(/\b(gpt|claude|gemini)\b|\d+(\.\d+)*/gi, ''));
  return models.find((m) => plain(m.name) === want || plain(m.id) === want)
    ?? models.find((m) => plain(m.name).replace(/^(claude|gemini|gpt)/, '') === want.replace(/^(claude|gemini|gpt)/, ''))
    ?? models.find((m) => !m.older && short(m) && short(m) === want.replace(/^(claude|gemini|gpt)/, '')) ?? null;
}

/** How an effort is shown. */
export const effortName = (id) => ({ xhigh: 'extra high', '': '' }[id] ?? String(id));
