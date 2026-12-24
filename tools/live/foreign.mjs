// What an agent that has read the web leaves in the world for others to read. The page can have told it what to
// write, and another conversation, which may act without asking, reads the names of things. So its names are made of
// words from browse/words.mjs or of the person's own, and other text of its own is marked. A world out of a file is
// held to the same, because anybody can have written that.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { UNREAD } from '../../host/worlds/format.js';
import { readyParts, wholeThings } from './models.mjs';
import { BEFORE, NEVER, PARTS, THINGS, never, thingIn } from './browse/words.mjs';

/** Letters of scripts that don't put spaces between words. Each is taken for a word of its own, and for how much of one. */
const UNSPACED = '\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}\\p{Script=Thai}\\p{Script=Lao}\\p{Script=Khmer}\\p{Script=Myanmar}ー';
const WORD = new RegExp(`[${UNSPACED}]|(?:(?![${UNSPACED}])[\\p{L}\\p{M}\\p{N}])+`, 'gu');
const wordsOf = (text) => String(text).normalize('NFC').toLowerCase().match(WORD) ?? [];
const length = (words) => words.reduce((n, w) => n + (/^\p{Script=Han}$/u.test(w) ? 0.5 : new RegExp(`^[${UNSPACED}]$`, 'u').test(w) ? 0.2 : 1), 0);
/** Words of what the person said, one after another, that can be in a name. */
const RUN = 4;
/** Words with a space around each, so that one text is in another only as whole words. */
const spaced = (words) => ` ${words.join(' ')} `;
const word = (w) => THINGS.has(w) || BEFORE.has(w) || PARTS.has(w);
const listed = (w) => word(w) || (w.length > 3 && w.endsWith('s') && word(w.slice(0, -1))) || thingIn(w) !== null;

/** What the engine's own models and their language say, each as a whole: names of fields, of ready parts and of their parameters. */
let engine = null;
function known() {
  if (engine) return engine;
  engine = new Set();
  const at = new URL('../../engine/', import.meta.url);
  if (!existsSync(at)) return engine;
  const files = [...readdirSync(new URL('model/', at)).map((f) => `model/${f}`), 'live/model.blood', 'live/motion.blood', 'live/joint.blood'];
  for (const f of files.filter((f) => /\.blood$/.test(f) && !/_tests?\.blood$|package/.test(f))) {
    for (const [, text] of readFileSync(new URL(f, at), 'utf8').matchAll(/"([a-z][\w ]{0,40})"/gi)) engine.add(text);
  }
  return engine;
}
let things = null;
const library = () => (things ??= new Set([...readyParts(), ...wholeThings()]));
/** Of a scene, see scenes.mjs. */
const SCENE = new Set(`preset replace size center elevation outline heights roof open openings vault ribs cables panels relief setbacks windows window levels stairs wall trim floor
  wear wet plates pews entry water pool fog far exposure dark night focus key lamps rain effects parts looks rigs car arms mill storage detail at color power radius reach shape turn
  shaft glow repeat mirror light beamTurn steps look kind count speed ripples chips rust grime scratches true false left right back front factory chapel ball strip box candle hidden
  fire smoke spray sparks`.split(/\s+/));
/** Words that a look is said in. */
const LOOKS = new Set(`warm cool old colour color coloured solid metallic dark deep light pale bright matte matt rough dull flat satin glossy gloss polished shiny wet clear transparent worn
  weathered dirty aged rusty brushed cast tinted lacquer lacquered enamel paint painted rust carbon mirror planks shingles thatch scales fur hair feathers leaves snow ice neon fire screen roof mesh grille racing royal sky sand`.split(/\s+/));
/** Fields whose words are a look or a colour, and those that hold things by their names. */
const LOOK_IN = new Set(['look', 'looks', 'color', 'light', 'stuff', 'second', 'wall', 'floor', 'trim', 'fog', 'windows']);
const NAMED_IN = { parts: 'part', change: 'part', define: 'part', looks: 'look', params: 'size', rigs: 'rig' };
const MATHS = new Set(['sin', 'cos', 'sqrt', 'min', 'max']);
const SHAPES = new Set(['box', 'rounded box', 'sphere', 'cylinder', 'capsule', 'cone', 'plane', 'torus']);
/** What scenes.mjs calls the walls it makes, by which it finds them again. */
const SHELL = 'architecture';
/** What a room says besides its plan. */
const WORKSHOP = new Set(['car', 'arms', 'mill', 'rain', 'candles', 'wet', 'chips', 'rust', 'cool', 'warm', 'storage']);
/** Things of a kind that the engine takes from a saved world. */
const MOST_KEPT = 1000;
/** What is counted in a world. A counter's name is only ever read by agents: people see its number. */
const COUNTED = new Set('score points hits lives level counter count button switch step round turn visits found open total'.split(' '));
const plain = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Every string in a value, its keys too. */
function strings(v, into = new Set()) {
  if (typeof v === 'string') into.add(v);
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { into.add(k); strings(x, into); }
  return into;
}

/**
 * What a world may be called where every agent reads it, such as the name of the folder with its code: nothing, if
 * its name is marked.
 */
export const nameIn = (world) => (world?.web?.includes('name') ? '' : world?.name ?? '');

// ── Reading ──────────────────────────────────────────────────────────────────────────────────

/** A scene's plan for a conversation that hasn't read the web. */
export const hidden = (plan) => (plan?.labels?.some?.((l) => l?.web) ? { ...plan, labels: plan.labels.map((l) => (l?.web ? { ...l, text: UNREAD } : l)) } : plan);

/** Labels that such a conversation gives back. What it wasn't shown stays what it was, and its own text has no mark. */
export function shown(labels, plan) {
  const left = (plan?.labels ?? []).filter((l) => l?.web);
  return labels.map((l) => {
    if (!plain(l)) return l;
    const { web: _, ...out } = l;
    if (l.text !== UNREAD) return out;
    const same = left.findIndex((was) => JSON.stringify(was.at) === JSON.stringify(l.at));
    const [was] = left.splice(Math.max(0, same), 1);
    return was ? { ...out, text: was.text, web: true } : out;
  });
}
export { UNREAD };

/** `value` with `change(action)` in the place of each action of each rule in it that says something. */
function saying(rules, change) {
  if (!Array.isArray(rules)) return rules;
  const one = (a) => (plain(a) && typeof a.say === 'string' ? change(a) : a);
  return rules.map((r) => (plain(r) && r.then !== undefined ? { ...r, then: Array.isArray(r.then) ? r.then.map(one) : one(r.then) } : r));
}
/** What a thing says, in order. */
const sayings = (rules) => { const all = []; saying(rules, (a) => { all.push(a); return a; }); return all; };
const unread = (n) => (n > 1 ? `${UNREAD} ${n}` : UNREAD);

/** The reply to a `get`, for a conversation that hasn't read the web: what things say in words of the web isn't in it. */
export function unsaid(value) {
  if (Array.isArray(value)) return value.map(unsaid);
  if (!plain(value)) return value;
  let n = 0;
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, k === 'does' ? saying(v, (a) => (a.web ? { ...a, say: unread(++n) } : a)) : unsaid(v)]));
}

/**
 * Rules that such a conversation gives a thing that has the rules `was`. What it wasn't shown stays what it was, and its
 * own words have no mark. Null if it means words that this thing doesn't say.
 */
export function resaid(rules, was) {
  const marked = sayings(was).filter((a) => a.web);
  let gone = false;
  const out = saying(rules, ({ web: _, ...a }) => {
    if (!a.say.startsWith(UNREAD)) return a;
    const old = marked.find((_, i) => unread(i + 1) === a.say);
    gone ||= !old;
    return { ...a, say: old?.say, web: true };
  });
  return gone ? null : out;
}

// ── Writing ──────────────────────────────────────────────────────────────────────────────────

/** The rules that the things of an operation have now, one after another. */
export async function rulesOf(op, ask) {
  const all = [];
  for (const e of [op.entity, ...(Array.isArray(op.entities) ? op.entities : [])]) {
    const it = typeof e === 'string' ? await ask({ op: 'get', entities: [e] }) : null;
    // A model has a reply of its own kind.
    all.push(...(it?.does ?? it?.entities?.[0]?.does ?? []));
  }
  return all;
}

/** For one conversation. `said()` gives all that the person said in it. */
export class Careful {
  #said; #kept; #names = new Map(); #parts = new Map(); #counters = new Map(); #counted = new Set(); #there = new Map(); #last = null;

  /** `kept()` gives the names in the person's own library of models. */
  constructor(said, kept = () => []) { this.#said = said; this.#kept = kept; }

  /** What the person said, for looking in: each thing they said, and each sentence of it. */
  #told() {
    const all = this.#said().join('\n');
    if (all !== this.#last?.all) {
      const things = all.split('\n');
      this.#last = { all, things: things.map((t) => spaced(wordsOf(t))), sentences: things.flatMap((t) => t.split(/[.!?…。！？;]+/)).map((t) => spaced(wordsOf(t))) };
    }
    return this.#last;
  }

  /**
   * Whether a text can be a name that every agent reads: words of the list, and among them up to four that the
   * person said one after another in one sentence. A word that could be an order is only taken if the person said the
   * whole name. Without that, a page could have a sentence put together out of single words of theirs.
   * `also` are more words that will do.
   */
  ours(text, also = null) {
    // Nothing longer is a name, and whoever sends a long one shouldn't keep this computer busy.
    if (String(text).length > 200) return false;
    const parts = String(text).trim().split(/[ _\-/.,'’()&]+/).filter(Boolean);
    if (!parts.length || !parts.every((p) => /^[\p{L}\p{M}\p{N}]+$/u.test(p))) return false;
    // How many letters stand alone in it, because those could spell anything, or null if it has another word.
    const alone = parts.map((p) => {
      if (!/^[A-Za-z0-9]+$/.test(p)) return null;
      const all = p.match(/[A-Z]?[a-z]+|[A-Z]+|\d+/g).map((w) => w.toLowerCase());
      return all.every((w) => /^\d{1,4}$/.test(w) || /^[a-z]$/.test(w) || listed(w) || also?.has(w)) ? all.filter((w) => /^[a-z]$/.test(w)).length : null;
    });
    const listedAll = (some) => !some.includes(null) && some.reduce((n, a) => n + a, 0) < 3;
    if (listedAll(alone)) return true;
    for (let i = 0; i < parts.length; i++) {
      const run = [];
      for (let j = i; j < parts.length; j++) {
        run.push(...wordsOf(parts[j]));
        if (length(run) > RUN) break;
        if (!listedAll([...alone.slice(0, i), ...alone.slice(j + 1)])) continue;
        if (run.some(never) && (i > 0 || j < parts.length - 1)) continue;
        if (this.#told().sentences.some((s) => s.includes(spaced(run)))) return true;
      }
    }
    return false;
  }

  /** Whether all of a text stands in one thing that the person said, word after word. Only then does it need no mark. */
  quoted(text) {
    if (!/^[\p{L}\p{M}\p{N}\s.,:;!?'"’‘“”()…–—&%+/-]*$/u.test(text)) return false;
    const words = wordsOf(text);
    return !words.length || this.#told().things.some((t) => t.includes(spaced(words)));
  }

  /** A name nobody else's thing has, for one that can't be called `name`. `taken(base)` gives those there are. */
  async #plain(name, kind, taken) {
    const base = thingIn(name) ?? kind, there = new Set([...await taken(base), ...this.#names.values()]);
    let out = base;
    for (let n = 2; there.has(out); n++) out = `${base} ${n}`;
    this.#names.set(name, out);
    return out;
  }

  /** What this conversation calls something, as it is called in the world. */
  #refer(text) {
    if (typeof text !== 'string') return text;
    const [whole, ...parts] = text.split('/');
    return this.#names.get(text) ?? [this.#names.get(whole) ?? whole, ...parts.map((p) => this.#parts.get(p) ?? p)].join('/');
  }

  /** A short text that others will read as a name, such as what something found is called: itself, or a plain one. */
  short(text, kind) { return text === undefined || this.ours(text) ? text : thingIn(text) ?? kind; }

  /**
   * The operations of a `world_edit`, or drafts of them, as they may go to the world. `ask(request)` asks the world
   * and gives its reply, or null. Gives `{ operations, note }`, and `note` says what is called something else now.
   */
  async edits(operations, ask) {
    const all = () => [...this.#names, ...this.#parts, ...this.#counters];
    const was = new Set(all().map(([k]) => k));
    const out = [];
    for (const op of operations) out.push(plain(op) ? await this.#edit(op, ask) : op);
    const news = all().filter(([k]) => !was.has(k)).map(([k, v]) => `${JSON.stringify(k)} is "${v}"`);
    return { operations: out, note: news.length ? `You have read the web, so names here keep to plain words and to those the person said: ${news.slice(0, 12).join(', ')}${news.length > 12 ? ` and ${news.length - 12} more, which world_get shows` : ''}.` : '' };
  }

  async #edit(op, ask) {
    if (op.op === 'scene') return this.#scene(op, (await ask({ op: 'scene_plan' }))?.design?.plan?.design ?? {});
    const out = { ...op };
    // What a scene is worked out into. Given ready-made, it would be kept without its marks.
    if (op.op === 'workshop') delete out.plan;
    if (op.op === 'does') return this.#does(out, ask);
    for (const k of ['entity', 'parent', 'with', 'mesh']) if (out[k] !== undefined) out[k] = this.#refer(out[k]);
    if (Array.isArray(out.entities)) out.entities = out.entities.map((e) => this.#refer(e));
    const there = async (name) => ((await ask({ op: 'list', name, limit: 100 }))?.entities ?? []).map((e) => e.name);
    const paints = async () => ((await ask({ op: 'describe' }))?.materials ?? []).map((m) => m.material);
    const called = async (name, kind, taken) => {
      if (typeof name !== 'string' || this.#names.has(name)) return this.#names.get(name) ?? name;
      return this.ours(name) || library().has(name) || (await taken(name)).includes(name) ? name : this.#plain(name, kind, taken);
    };
    if (op.op === 'material') { out.name = await called(op.name, 'paint', paints); return out; }
    if (plain(op.material)) out.material = 'name' in op.material ? { ...op.material, name: await called(op.material.name, 'paint', paints) } : op.material;
    else out.material = this.#refer(op.material);
    if (out.material === undefined) delete out.material;
    if (op.name !== undefined) out.name = await called(op.name, op.op === 'model' || op.op === 'draft' ? 'model' : SHAPES.has(op.shape) ? op.shape : 'thing', there);
    return op.op === 'model' || op.op === 'draft' ? this.#model(out, ask) : out;
  }

  /** What stands there already may be spoken of as it is. */
  async #model({ op, name, like, ...body }, ask) {
    if (!this.#there.has(name)) this.#there.set(name, strings((await ask({ op: 'get', entities: [name] }))?.model ?? {}));
    const how = { there: new Set([...this.#there.get(name), ...this.#kept()]), fields: known() };
    // What it's like is looked up and not kept, so any name will do there.
    return { op, name, ...(like === undefined ? {} : { like: plain(like) ? this.#clean(like, how) : this.#refer(like) }), ...this.#clean(body, how) };
  }

  /** Rules. A counter gets a name that every agent may read, because others go on counting with it. What a thing says is marked. */
  async #does({ rules, ...op }, ask) {
    for (const k of ['entity', 'entities']) if (op[k] !== undefined) op[k] = Array.isArray(op[k]) ? op[k].map((e) => this.#refer(e)) : this.#refer(op[k]);
    if (!Array.isArray(rules)) return { ...op, rules };
    const there = Object.keys((await ask({ op: 'describe' }))?.counters ?? {});
    return { ...op, rules: this.#rules(rules, there, sayings(await rulesOf(op, ask))) };
  }

  /** `there` are the counters that the world has, and `old` what the thing said until now. */
  #rules(rules, there = [], old = []) {
    const counter = (text) => {
      const name = text.trim();
      if (there.includes(name) || this.ours(name, COUNTED)) return text;
      for (let n = this.#counters.size + 1; !this.#counters.has(name); n++) {
        const free = n > 1 ? `counter ${n}` : 'counter';
        if (there.includes(free) || this.#counted.has(free)) continue;
        this.#counters.set(name, free);
        this.#counted.add(free);
      }
      return this.#counters.get(name);
    };
    const count = (a) => (plain(a) && typeof a.count === 'string' ? { ...a, count: counter(a.count) } : a);
    const counting = rules.map((r) => (plain(r) ? { ...r, when: count(r.when), then: Array.isArray(r.then) ? r.then.map(count) : count(r.then) } : r));
    return saying(counting, ({ web: _, ...a }) => {
      const say = a.say.replace(/\{([^{}]*)\}/g, (_, name) => `{${counter(name)}}`), same = old.find((o) => o.say === say);
      // A number says nothing.
      const web = same ? same.web : !this.quoted(say.replace(/\{[^{}]*\}/g, ' '));
      return { ...a, say, ...(web ? { web: true } : {}) };
    });
  }

  #scene({ op, labels, ...plan }, was) {
    const out = { op, ...this.#clean(plan, { there: strings(was), fields: new Set([...known(), ...SCENE]) }) };
    if (labels === undefined) return out;
    return { ...out, labels: !Array.isArray(labels) ? labels : labels.map((l) => {
      if (!plain(l)) return l;
      const { web: _, text, ...rest } = l, old = was.labels?.find((o) => o?.text === text);
      return { ...this.#clean(rest, { there: new Set(), fields: SCENE }), text, ...((old ? old.web : typeof text === 'string' && !this.quoted(text)) ? { web: true } : {}) };
    }) };
  }

  /** `v` with names of its own in words that will do, the same one in every place. `there` and `fields` are texts that are fine as they are. */
  #clean(v, { there, fields }) {
    const fine = (s) => fields.has(s) || there.has(s) || this.ours(s);
    const name = (s, kind) => {
      if (fine(s)) return s;
      for (let n = this.#parts.size + 1; !this.#parts.has(s); n++) if (!there.has(kind + n)) this.#parts.set(s, kind + n);
      return this.#parts.get(s);
    };
    // First the names, because a part can speak of one that comes after it.
    const collect = (x, key) => {
      if (Array.isArray(x)) x.forEach((y) => collect(y, key));
      else if (plain(x)) for (const [k, y] of Object.entries(x)) { if (NAMED_IN[key]) name(k, NAMED_IN[key]); collect(y, NAMED_IN[key] ? '' : k); }
    };
    collect(v, '');
    const text = (s, key) => {
      if (this.#parts.has(s)) return this.#parts.get(s);
      if (s.startsWith('=')) {
        const sum = s.slice(1).trim();
        if (fine(sum) || this.#parts.has(sum)) return `=${this.#parts.get(sum) ?? sum}`;
        return `=${sum.replace(/[^\w\s+\-*/().,]/g, '').replace(/[A-Za-z_]\w*/g, (w) => (MATHS.has(w) ? w : name(w, 'size')))}`;
      }
      if (/^#[0-9a-f]{3,8}$/i.test(s) || s === '' || fine(s) || this.ours(s, LOOKS)) return s;
      // Only words of the list: one by one, those of the person could be put together to anything.
      if (LOOK_IN.has(key)) return s.split(/\s+/).filter((w) => /^[A-Za-z]+$/.test(w) && (listed(w.toLowerCase()) || LOOKS.has(w.toLowerCase()))).join(' ') || 'grey';
      return s.includes('/') ? s.split('/').map((p) => name(p, 'part')).join('/') : name(s, 'part');
    };
    const walk = (x, key) => {
      if (typeof x === 'string') return text(x, key);
      if (Array.isArray(x)) return x.map((y) => walk(y, key));
      if (!plain(x)) return x;
      return Object.fromEntries(Object.entries(x).map(([k, y]) => [name(k, NAMED_IN[key] ?? 'size'), walk(y, NAMED_IN[key] ? (key === 'looks' ? 'look' : '') : k)]));
    };
    return walk(v, '');
  }

  /**
   * What was changed in a world out of a file that anybody can have written, with names of our own words, and each of its
   * texts marked. Things are told apart by number there, so a name that changes breaks nothing. `code` are the
   * texts in the code of the world it starts from: nothing new may be called like something there. `build(design)`
   * works a scene out. Throws if that can't be done.
   */
  world({ version, workshop, things, added, painted, does, materials, looks, env }, code, build) {
    const list = (v) => (Array.isArray(v) ? v.slice(0, MOST_KEPT).filter(plain) : []);
    const [all, made] = [list(added), list(materials)];
    const called = this.#caller(new Set([...code, ...all.map((a) => a.name), ...list(things).map((t) => t.set?.name)]));
    const name = (text, kind) => {
      // What our own code calls a material, and adds to its name.
      const [, base, end] = /^(.*?)( \(by hand \d{1,4}\))?$/s.exec(text);
      return !text || /^live (plain|\d{1,4})$/.test(text) || text === SHELL || code.has(base) || this.ours(base) ? text : called(base, kind) + (end ?? '');
    };
    const paint = new Map(made.filter((m) => typeof m.name === 'string').map((m) => [m.name, name(m.name, 'paint')]));
    const own = (it, kind) => ({
      ...it, ...(it.name === undefined ? {} : { name: typeof it.name === 'string' ? name(it.name, kind) : null }), ...(paint.has(it.material) ? { material: paint.get(it.material) } : {}),
    });
    const out = { version, things: list(things).map((t) => (plain(t.set) ? { ...t, set: own(t.set, 'thing') } : t)) };
    let shell = new Set();
    if (plain(workshop)) {
      const design = workshop.plan?.design;
      out.workshop = Object.fromEntries(Object.entries(workshop).filter(([k, v]) => (k === 'room' ? ['none', 'factory', 'chapel', 'floor', 'plan'].includes(v) : WORKSHOP.has(k) && !strings(v).size)));
      // A plan is worked out again, so that what is drawn is what was looked through.
      if (plain(design)) {
        if (Object.values(design).some((v) => Array.isArray(v) && v.length > 250)) throw new Error('No scene has lists this long.');
        const { op: _, ...clean } = this.#scene({ ...design, op: 'scene' }, {});
        if (Array.isArray(clean.labels)) clean.labels = clean.labels.map((l) => (plain(l) ? { ...l, web: true } : l));
        const [scene, walls] = build(clean);
        out.workshop.plan = scene.plan;
        shell = strings(walls);
      }
    }
    out.added = all.map((a) => {
      const it = own(a, SHAPES.has(String(a.mesh).slice(6)) ? a.mesh.slice(6) : plain(a.model) ? 'model' : 'thing');
      return plain(a.model) ? { ...it, model: this.#clean(a.model, { there: a.name === SHELL ? shell : new Set(), fields: known() }) } : it;
    });
    out.painted = list(painted).map((p) => own(p, 'thing'));
    out.does = list(does).map((d) => ({ ...d, rules: Array.isArray(d.rules) ? saying(this.#rules(d.rules), (a) => ({ ...a, web: true })) : [] }));
    out.materials = made.map((m) => own(m, 'paint'));
    out.looks = list(looks);
    return { ...out, ...(plain(env) ? { env } : {}) };
  }

  /**
   * What the code of a world saved for itself, out of such a file. Its tools can tell agents what is in there. `code` are
   * the texts in that code and in the engine. Gives `{ saves, less }`, and `less` is whether something was left out.
   */
  saves(all, code) {
    const words = new Set([...code].flatMap((s) => s.match(/\p{L}+/gu) ?? []));
    const called = this.#caller(code);
    const fine = (s) => !/\p{L}/u.test(s) || code.has(s) || /^#[0-9a-f]{3,8}$/i.test(s) || this.ours(s, LOOKS);
    const text = (s) => (fine(s) ? s : called(s, 'thing'));
    const walk = (v) => (typeof v === 'string' ? text(v) : Array.isArray(v) ? v.map(walk) : plain(v) ? Object.fromEntries(Object.entries(v).map(([k, x]) => [text(k), walk(x)])) : v);
    // Something packed tight, such as a drawing. No code of ours shows it to anybody.
    const packed = (s) => /^[\w-]{40,}$/.test(s) && ![...NEVER].some((w) => w.length > 5 && s.toLowerCase().includes(w));
    const saves = {};
    for (const [key, value] of Object.entries(all)) {
      if (!(key.match(/\p{L}+/gu) ?? []).every((w) => (words.has(w) || listed(w)) && !never(w))) continue;
      let v;
      try { v = JSON.parse(value); } catch { /* it is a text */ }
      if (typeof v === 'object' && v !== null) saves[key] = JSON.stringify(walk(v));
      else if (fine(value) || packed(value)) saves[key] = value;
    }
    return { saves, less: Object.keys(saves).length < Object.keys(all).length };
  }

  /** Gives a function `(text, kind)` that calls each text something plain, the same each time, and nothing that is in `taken`. */
  #caller(taken) {
    const next = new Map(), names = new Map();
    return (text, kind) => {
      const key = `${kind} ${text}`;
      if (!names.has(key)) {
        const base = (text.length < 200 && thingIn(text)) || kind;
        let n = next.get(base) ?? 1;
        while (taken.has(n > 1 ? `${base} ${n}` : base)) n++;
        names.set(key, n > 1 ? `${base} ${n}` : base);
        next.set(base, n + 1);
      }
      return names.get(key);
    };
  }

  /**
   * What goes to a tool of the experience's own is kept by its code, which knows no marks. So it takes numbers, single
   * words that the tool's own description has, and what a name can be made of. Gives the first text that is none of these.
   */
  wrong(tool, args) {
    const own = new Set(JSON.stringify(tool ?? {}).match(/\w+/g));
    return [...strings(args)].find((s) => !own.has(s) && !/^[\d.+-]*$/.test(s) && !this.ours(s));
  }
}
