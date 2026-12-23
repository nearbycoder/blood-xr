// Turns an answer that was written to be read into one to be heard: no Markdown, no code, no paths or
// addresses, and only its first few sentences. The whole answer is always on the page and the panel.
import { colour } from './changes.js';

/** Characters, about 20 seconds of speech, and sentences. */
const LONGEST = 320, MOST = 4;

const UNITS = {
  ms: 'milliseconds', 'µs': 'microseconds', 'μs': 'microseconds', s: 'seconds', fps: 'frames a second', 'm/s': 'meters a second', m: 'meters', cm: 'centimeters', mm: 'millimeters',
  km: 'kilometers', Hz: 'hertz', kHz: 'kilohertz', KB: 'kilobytes', kB: 'kilobytes', MB: 'megabytes', GB: 'gigabytes', px: 'pixels', '°': 'degrees', deg: 'degrees', x: 'times', '×': 'times',
};
const KINDS = {
  blood: 'code', js: 'code', mjs: 'code', ts: 'code', py: 'code', swift: 'code', css: 'styles', html: 'page', json: 'settings', md: 'notes', txt: 'notes', wasm: 'build',
  png: 'picture', jpg: 'picture', jpeg: 'picture', webp: 'picture', ktx2: 'picture', wav: 'sound', mp3: 'sound', ogg: 'sound', glb: 'model', gltf: 'model',
};
const EXTENSION = Object.keys(KINDS).join('|');
const PATH = new RegExp(`(?<![\\w/])(?:~?/|\\.{1,2}/)?(?:[\\w.@-]+/)*[\\w@-][\\w.@-]*\\.(?:${EXTENSION})(?::\\d+)*(?![\\w/])|(?<![\\w/.])(?:~?/|\\.{1,2}/)?(?:[\\w.@-]*[a-z_][\\w.@-]*/){2,}[\\w.@-]*`, 'g');

/** Two consonants that an English word can end in. MATF and BTN end otherwise, so people spell them. */
const ENDING = /[AEIOUY][^AEIOUY]?$|[AEIOUY].*(?:[LNRS][DKPTS]|[CFPX]T|[CGLNPRST]H|CK|FF|GH|LF|LL|LM|MP|NC|NG|RC|RF|RM|RN|SK|SS|WN|[^S]S)$/;

/** `spawnRate`, `MATF_TUBE` and `set-name` as words. */
function named(name) {
  return name.replace(/([a-z\d])([A-Z])/g, '$1 $2').split(/[\s_.:-]+/).filter(Boolean)
    .map((w) => (w.length > 4 || !/^[A-Z]{2,}$/.test(w) || ENDING.test(w) ? w.toLowerCase() : w)).join(' ');
}

/** A file by what it is to the person: "the pony's code". */
function file(path) {
  const parts = path.replace(/(:\d+)+$/, '').split('/').filter((p) => p && !/^[.~]+$/.test(p));
  const last = parts.at(-1) ?? '';
  const dot = last.lastIndexOf('.');
  const kind = KINDS[dot > 0 ? last.slice(dot + 1) : ''];
  const demo = parts.lastIndexOf('demos');
  if (demo >= 0 && parts[demo + 1]) return `the ${named(parts[demo + 1])}'s ${kind ?? 'files'}`;
  if (parts.includes('engine')) return "the engine's code";
  return kind ? `the ${named(last.slice(0, dot))} ${kind}` : `the ${named(last)} files`;
}

/** What stands between backquotes, or null when only eyes can follow it. */
function code(text) {
  const t = text.trim();
  if (/^#[\da-f]{3,8}$/i.test(t) || /^https?:/.test(t)) return t;
  if (t.match(PATH)?.[0] === t) return file(t);
  const call = /^([\w.]+)\s*\(.*\)$/s.exec(t);
  if (call) return named(call[1].split('.').at(-1));
  if (/^-{0,2}[\w.:-]+$/.test(t)) return named(t);
  const set = /^([\w.]+)\s*[=:]\s*(-?[\w.]+)$/.exec(t);
  if (set) return `${named(set[1])} ${set[2]}`;
  if (/^(node|npm|npx|git|blood|hf|uv|cd|python3?)\s|\s--?\w/.test(t)) return 'a command';
  return /^[\w\s,.'%-]+$/.test(t) && t.length < 40 ? t : null;
}

const round = (n) => String(Math.round(Number(n) * 100) / 100);

/** The answer as someone would say it. `{ text, whole }`, where `whole` is false if something was left out. */
export function plain(answer) {
  let whole = true;
  const drop = (by) => { whole = false; return by; };
  let t = String(answer).replace(/\r/g, '')
    .replace(/^[ \t]*(```|~~~)[\s\S]*?(^[ \t]*\1[^\n]*$|$(?![\s\S]))/gm, () => drop('\n'))
    .replace(/^[ \t]*\|.*$/gm, () => drop(''))
    .replace(/!?\[([^\]]*)\]\([^)\s]*(?:\s+"[^"]*")?\)/g, '$1')
    .replace(/<\/?[a-z][^>]*>/gi, '')
    .replace(/`+([^`\n]+)`+/g, (_, c) => (code(c) === 'a command' ? drop('a command') : code(c) ?? drop('some code')))
    .replace(/\s*\((?:https?:\/\/|www\.)[^\s)]*\)/g, '')
    .replace(/<?(?:https?:\/\/|www\.)[^\s>]*[^\s>.,;:!?)]>?/g, 'a link')
    .replace(PATH, (p) => file(p));
  t = t.split('\n').map((line) => {
    const words = line.replace(/^\s*(?:#{1,6}\s+|>\s*|[-*+•]\s+(?:\[[ x]\]\s+)?|\d+[.)]\s+)+/i, '').replace(/^\s*(?:[-*_]\s*){3,}$/, '').trim();
    // A heading or an item of a list has no full stop, and would run into the next.
    return words && !/[.!?…:;,。！？]["')*_]*$/.test(words) ? `${words}.` : words;
  }).filter(Boolean).join(' ');
  t = t
    .replace(/(\*\*|__|~~)(?=\S)([\s\S]*?\S)\1/g, '$2')
    .replace(/(?<![\w*])\*(?=\S)([^*]*\S)\*(?![\w*])/g, '$1')
    .replace(/(?<![\w_])_(?=\S)([^_]*\S)_(?![\w_])/g, '$1')
    .replace(/#[\da-f]{6}(?:[\da-f]{2})?\b|#[\da-f]{3}\b(?=.)/gi, (hex) => (/^#\d{3}$/.test(hex) ? hex : colour(hex.length === 4 ? `#${[...hex.slice(1)].map((c) => c + c).join('')}` : hex.slice(0, 7)) || 'that colour'))
    .replace(/\s*\(\s*(?:id:?\s*)?\d+[v:]\d+\s*\)/gi, '')
    // Commits and other long names that only a computer uses.
    .replace(/\b(?=[\da-f-]*\d)(?=[\da-f-]*[a-f])[\da-f]{7,}(?:-[\da-f]{4,})*\b/g, '')
    .replace(/(?<!\w)--?([a-z][\w-]+)/gi, (_, flag) => named(flag))
    .replace(/\b\w*[a-z\d]_\w+\b|\b[A-Z][A-Z\d]*(?:_[A-Z\d]+)+\b|\b[a-z]+[A-Z]\w*\b/g, named)
    .replace(/\be\.g\.,?/gi, 'for example').replace(/\bi\.e\.,?/gi, 'that is').replace(/\bvs\.?(?=\s)/gi, 'versus').replace(/\betc\.(?=\s+[a-z])/g, 'and so on')
    .replace(/\s*(?:→|->|=>|⇒)\s*/g, ' to ').replace(/[≈~]\s*(?=\d)/g, 'about ').replace(/±\s*/g, 'plus or minus ').replace(/≤\s*/g, 'at most ').replace(/≥\s*/g, 'at least ')
    .replace(/(?<=\d)\s*[–-]\s*(?=\d+(?:\.\d+)?\s*(?:%|[a-zµ]))/gi, ' to ')
    .replace(/(?<![\w.)])[-−](?=\.?\d)/g, 'minus ')
    .replace(/(?<![\w.])\d+\.\d{3,}(?!\w|\.\d)/g, round)
    .replace(/(\d)\s?(m\/s|ms|[µμ]s|fps|kHz|Hz|[KkMG]B|px|cm|mm|km|deg|°|×|x|m|s)(?![\w°/])/g, (all, d, unit) => `${d} ${UNITS[unit]}`)
    .replace(/\b1 (millisecond|microsecond|second|meter|centimeter|millimeter|kilometer|kilobyte|megabyte|gigabyte|pixel|degree)s\b/g, '1 $1')
    .replace(/(\d)\s*\*\s*(?=\d)/g, '$1 times ').replace(/\s&\s/g, ' and ').replace(/\s[=]\s/g, ' is ')
    .replace(/[\p{Extended_Pictographic}\u{fe0f}\u{200d}\u{1f3fb}-\u{1f3ff}✓✔✗✘]/gu, '')
    .replace(/[`*{}[\]|\\<>^]/g, ' ').replace(/(?<!\w)_|_(?!\w)/g, ' ')
    .replace(/\(\s*\)/g, '').replace(/\s*[—–]\s*/g, ', ')
    .replace(/\b(the|a|an|your|our|my|its|this|that) the /gi, '$1 ').replace(/\b(?:the )?files? (the [\w ]+?'s )/gi, '$1').replace(/('s code|'s page) files?\b/g, '$1')
    .replace(/\s+/g, ' ').replace(/\s+([.,;:!?])/g, '$1').replace(/([,;:])(?=[.!?])/g, '').replace(/([.!?])[.,;:]+(?=\s|$)/g, '$1').trim();
  // "Here it is:" and then nothing.
  t = t.replace(/[:;,]$/, '.');
  return { text: /[\p{L}\p{N}]/u.test(t) ? t : '', whole };
}

/** Text cut where a voice takes a breath. */
export function sentences(text) {
  return text.split(/(?<=[.!?…]["')\]]?)\s+(?=[^\p{Ll}])|(?<=[。！？])/u).map((s) => s.trim()).filter(Boolean);
}

/** Pieces of at most `most` characters: whole sentences where they fit, and long ones cut at a comma or a space. */
export function pieces(text, most = 240) {
  return sentences(text).flatMap((sentence) => {
    const out = [];
    let rest = sentence;
    while (rest.length > most) {
      const part = rest.slice(0, most);
      const at = [/[,;:、，](?=[^,;:、，]*$)/, /\s(?=\S*$)/].map((r) => part.search(r)).find((i) => i > most / 3) ?? most - 1;
      out.push(rest.slice(0, at + 1).trim());
      rest = rest.slice(at + 1).trim();
    }
    return rest ? [...out, rest] : out;
  });
}

/** What to say of an answer. `place` is where the person can read the rest. */
export function forEar(answer, place = 'page') {
  const { text, whole } = plain(answer);
  if (!text) return `The answer is on the ${place}.`;
  const all = pieces(text, LONGEST);
  const said = [];
  let length = 0;
  for (const s of all) {
    if (said.length && (said.length >= MOST || length + s.length > LONGEST)) break;
    said.push(s);
    length += s.length;
  }
  return said.length < all.length || !whole ? `${said.join(' ').replace(/[,;:]$/, '')}${/[.!?…]["')]?$/.test(said.at(-1)) ? '' : '.'} The rest is on the ${place}.` : said.join(' ');
}
