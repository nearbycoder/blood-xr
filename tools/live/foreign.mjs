// What an agent that has read the web leaves in the world for others to read. The page can have told it what to
// write, and another conversation, which may act without asking, reads the names of things. So its names are made of
// words from browse/words.mjs or of the person's own, and other text of its own is marked.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { UNREAD } from '../../host/worlds/format.js';
import { readyParts, wholeThings } from './models.mjs';
import { BEFORE, PARTS, THINGS, thingIn } from './browse/words.mjs';

/** Scripts that don't put spaces between words, so that what the person said can only be looked for in all of it. */
const UNSPACED = /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}ー]+$/u;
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
  #said; #kept; #names = new Map(); #parts = new Map(); #counters = new Map(); #there = new Map();

  /** `kept()` gives the names in the person's own library of models. */
  constructor(said, kept = () => []) { this.#said = said; this.#kept = kept; }

  /** Whether each word of a text is in the list or was said by the person. `also` are more words that will do. */
  ours(text, also = null) {
    const parts = String(text).trim().split(/[ _\-/.,'’()&]+/).filter(Boolean);
    let all = null, single = 0;
    const said = () => (all ??= this.#said().join('\n').normalize('NFC').toLowerCase());
    const heard = (w) => {
      const low = w.normalize('NFC').toLowerCase();
      return UNSPACED.test(low) ? said().includes(low) : (said().match(/[\p{L}\p{M}\p{N}]+/gu) ?? []).includes(low);
    };
    const fine = (w) => {
      if (/^\d{1,4}$/.test(w)) return true;
      const low = w.toLowerCase();
      // Letters one by one could spell anything.
      if (low.length === 1) return ++single < 3;
      return listed(low) || !!also?.has(low);
    };
    return parts.length > 0 && parts.every((p) => {
      if (!/^[\p{L}\p{M}\p{N}]+$/u.test(p)) return false;
      if (/^[A-Za-z0-9]+$/.test(p) && p.match(/[A-Z]?[a-z]+|[A-Z]+|\d+/g).every(fine)) return true;
      return heard(p);
    });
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
    const old = sayings(await rulesOf(op, ask));
    const counter = (text) => {
      const name = text.trim();
      if (there.includes(name) || this.ours(name, COUNTED)) return text;
      for (let n = 1; !this.#counters.has(name); n++) {
        const free = n > 1 ? `counter ${n}` : 'counter';
        if (!there.includes(free) && ![...this.#counters.values()].includes(free)) this.#counters.set(name, free);
      }
      return this.#counters.get(name);
    };
    const count = (a) => (plain(a) && typeof a.count === 'string' ? { ...a, count: counter(a.count) } : a);
    const counting = rules.map((r) => (plain(r) ? { ...r, when: count(r.when), then: Array.isArray(r.then) ? r.then.map(count) : count(r.then) } : r));
    return { ...op, rules: saying(counting, ({ web: _, ...a }) => {
      const say = a.say.replace(/\{([^{}]*)\}/g, (_, name) => `{${counter(name)}}`), same = old.find((o) => o.say === say);
      const web = same ? same.web : !this.ours(say.replace(/[{}:!?]/g, ' '), COUNTED);
      return { ...a, say, ...(web ? { web: true } : {}) };
    }) };
  }

  #scene({ op, labels, ...plan }, was) {
    const out = { op, ...this.#clean(plan, { there: strings(was), fields: new Set([...known(), ...SCENE]) }) };
    if (labels === undefined) return out;
    return { ...out, labels: !Array.isArray(labels) ? labels : labels.map((l) => {
      if (!plain(l)) return l;
      const { web: _, text, ...rest } = l, old = was.labels?.find((o) => o?.text === text);
      return { ...this.#clean(rest, { there: new Set(), fields: SCENE }), text, ...((old ? old.web : typeof text === 'string' && !this.ours(text)) ? { web: true } : {}) };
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
      if (LOOK_IN.has(key)) return s.split(/\s+/).filter((w) => this.ours(w, LOOKS)).join(' ') || 'grey';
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
   * What goes to a tool of the experience's own is kept by its code, which knows no marks. So it takes numbers, single
   * words that the tool's own description has, and what a name can be made of. Gives the first text that is none of these.
   */
  wrong(tool, args) {
    const own = new Set(JSON.stringify(tool ?? {}).match(/\w+/g));
    return [...strings(args)].find((s) => !own.has(s) && !/^[\d.+-]*$/.test(s) && !this.ours(s));
  }
}
