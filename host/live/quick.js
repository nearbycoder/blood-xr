// Plain wishes about the thing pointed at, done at once in the page: "make this wall blue",
// "a bit bigger", "delete that", "undo". No agent, no network, no waiting. It takes only sentences
// it understands to the last word; anything else is for the agent.
import { calls } from './changes.js';

const POLITE = /^(?:(?:hey|ok|okay|so|and|now|please|just|claude|can you|could you|would you|will you|i want you to|i'd like you to|let's)[, ]+)+|[, ]+(?:please|for me|now|thanks|thank you)$/gi;
const IT = '(?:this|that|it)(?: (?:one|thing|object|here|[a-z]+))?';
const OTHER = /^(?:less|more|not|as|very|half|all|too|no|never|glow|flash|blink|shine|pulse|fade|light|bigger|smaller|and|or)$/;
const SIZES = { bigger: 1.25, larger: 1.25, smaller: 0.8, 'twice as big': 2, 'twice the size': 2, 'double the size': 2, 'half as big': 0.5, 'half the size': 0.5 };
const AMOUNT = { 'a bit ': 0.5, 'a little ': 0.5, 'a little bit ': 0.5, 'slightly ': 0.5, 'much ': 2.5, 'a lot ': 2.5, 'way ': 2.5 };
const SHADES = { dark: [0.45, 0], darker: [0.45, 0], deep: [0.6, 0], light: [1, 0.5], pale: [1, 0.65], bright: [1, 0] };
/** Words people use that the browser's own list of colours lacks. */
const MORE = { 'blood red': '#8a0710', blood: '#8a0710', bone: '#e3dac9', cream: '#fff1d6', charcoal: '#2b2d31', burgundy: '#6d0f1f', mustard: '#d9a514', peach: '#ffcba4', mint: '#a8e6c3', rose: '#ff4f79', copper: '#b8733c', brass: '#c9a13b', rust: '#a6411a', wine: '#5e0f22', emerald: '#1f9d61', ruby: '#c0123c', sapphire: '#1b4fc4', amber: '#ffb000', lilac: '#c8a2c8' };

/**
 * `#rrggbb` for "blue", "dark sea green" or "blood red", else null. `named(word)` looks a single
 * word up in the browser's list.
 */
export function colourOf(words, named = browserColour) {
  const text = words.toLowerCase().replace(/^(?:a|an|the colou?r) /, '').replace(/ colou?r$/, '').replace(/ish\b/, '').replace(/[- ]+/g, ' ').trim();
  if (!/^[a-z]+( [a-z]+){0,2}$/.test(text)) return null;
  const whole = MORE[text] ?? named(text.replaceAll(' ', ''));
  if (whole) return whole;
  const [first, ...rest] = text.split(' ');
  // "Navy blue" is navy.
  if (rest.length === 1 && named(first) && named(rest[0])) return named(first);
  const base = rest.length && SHADES[first] && colourOf(rest.join(' '), named);
  if (!base) return null;
  const [times, white] = SHADES[first];
  return `#${[1, 3, 5].map((i) => Math.round((parseInt(base.slice(i, i + 2), 16) * times) * (1 - white) + 255 * white).toString(16).padStart(2, '0')).join('')}`;
}

let pen = null;
function browserColour(word) {
  if (!CSS.supports('color', word) || /^(transparent|inherit|initial|unset|revert|currentcolor)/.test(word)) return null;
  pen ??= document.createElement('canvas').getContext('2d');
  pen.fillStyle = word;
  return /^#[0-9a-f]{6}$/.test(pen.fillStyle) ? pen.fillStyle : null;
}

/** What a sentence wants: `{ undo }`, `{ redo }`, `{ color }`, `{ grow }`, `{ remove }` or `{ move }`. Null if it isn't one of these. */
export function parse(sentence, named) {
  const text = sentence.toLowerCase().replace(/[.!?,;:]+$/g, '').replace(/[’`]/g, "'").replace(/\s+/g, ' ').trim().replace(POLITE, '').trim();
  const match = (pattern) => new RegExp(`^(?:${pattern})$`).exec(text);
  if (match("undo(?: (?:that|it|this))?|take (?:that|it) back|put (?:it|that) back(?: (?:how|the way) it was)?")) return { undo: true };
  if (match('redo(?: (?:that|it|this))?')) return { redo: true };
  if (match(`(?:delete|remove|erase|get rid of|take away|hide) ${IT}`)) return { remove: true };
  let m = match(`(?:make ${IT} )?(${Object.keys(AMOUNT).join('|')})?(${Object.keys(SIZES).join('|')})`);
  // Alone, "bigger" is clear enough.
  if (m) {
    const times = SIZES[m[2]];
    return { grow: 1 + (times - 1) * (times > 1 ? AMOUNT[m[1]] ?? 1 : Math.min(AMOUNT[m[1]] ?? 1, 1.8)) };
  }
  m = match(`(?:move|bring|push|lift|raise|lower) ${IT}(?: (?:up|down))?(?: (?:a bit|a little|a lot))?`);
  if (m && !/^(?:bring|push)/.test(text)) {
    const down = /^lower| down\b/.test(text);
    if (down || /^(?:lift|raise)| up\b/.test(text)) return { move: (down ? -1 : 1) * (/a lot/.test(text) ? 1 : /a bit|a little/.test(text) ? 0.15 : 0.4) };
  }
  const rest = /^(?:make|turn|paint|colou?r|change|set) (?:the colou?r of )?(?:(?:this|that)(?: [a-z]+)?'s colou?r|this|that|it) (.+)$/.exec(text)?.[1];
  if (!rest) return null;
  // "This" may have a word after it, as in "this wall blue", but "less red" and "glow red" are other wishes.
  const [noun, ...after] = rest.split(' ');
  for (const words of [rest, ...(OTHER.test(noun) ? [] : [after.join(' ')])]) {
    const colour = words.replace(/^(?:to|into|in|be) /, '').replace(/^(?:a|an) /, ''), color = colourOf(colour, named);
    if (color) return { color, words: colour };
  }
  return null;
}

/** The edits for a wish, the best first, or a sentence that says what is missing. `half` is half its size in metres. */
export function edits(wish, target, half) {
  if (wish.undo) return [{ op: 'undo' }];
  if (wish.redo) return [{ op: 'redo' }];
  if (!target?.id) return 'Point at something first.';
  const entity = target.id;
  // Something this large is a place made of many surfaces, and one of them is meant.
  const place = Math.max(...(half ?? [0])) * 2 > 3;
  if (wish.color) return place && target.point ? [{ op: 'paint', entity, point: target.point, color: wish.color }] : [{ op: 'set', entity, color: wish.color }];
  // Nobody means the whole building.
  if (place) return null;
  if (wish.grow) return [{ op: 'set', entity, grow: wish.grow }];
  if (wish.move) return [{ op: 'set', entity, move: [0, wish.move, 0] }];
  return [{ op: 'despawn', entity }];
}

/** What to say was done. */
export function done(wish, target) {
  const it = target ? calls(target) : '';
  if (wish.color) return `Now ${wish.words}.`;
  if (wish.grow) return wish.grow > 1 ? 'Bigger.' : 'Smaller.';
  if (wish.move) return wish.move > 0 ? 'Moved up.' : 'Moved down.';
  return wish.remove ? `Took away ${it}.` : '';
}
