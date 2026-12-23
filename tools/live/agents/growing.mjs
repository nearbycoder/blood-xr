// Shows a model in the world while the agent is still writing it. An app may pass on the arguments of
// a call as they are written; each part of a model that is complete can be made at once, seconds before
// the call itself comes. The call then takes the draft over as one step of undo.

/**
 * What is complete in the beginning of a `world_edit` call: its `model` operations, with the parts,
 * looks and changes that are finished. Null when the text isn't one.
 */
export function modelsSoFar(text) {
  const { value } = read(text, ['operations', '*', INNER, '*'], 0);
  return Array.isArray(value?.operations) ? value.operations.filter((o) => o?.op === 'model' && typeof o.name === 'string' && (o.like || INNER.some((k) => size(o[k])))) : null;
}

/**
 * What is complete in the beginning of a call of a world's own tool: its name, and its arguments with
 * those things of the list `list` that are finished. `lists` says which list of which tool grows.
 */
export function toolSoFar(text, lists) {
  const { value: head } = read(text, ['args'], 0);
  const list = lists?.[head?.name];
  if (!list) return null;
  const args = read(text, ['args', list, '*'], 0).value?.args;
  return Array.isArray(args?.[list]) && args[list].length ? { op: 'tool', name: head.name, args } : null;
}

const INNER = ['parts', 'change', 'looks', 'define'];
const size = (v) => (v && typeof v === 'object' ? Object.keys(v).length : 0);
const NOT_YET = { value: undefined, done: false };

/** Reads one value from `at`. `open` names the way to things that count although their end hasn't come. */
function read(text, open, at) {
  const space = () => { while (/\s/.test(text[at] ?? '')) at++; };
  const inside = (key) => open && open.length > 0 && (open[0] === '*' || [].concat(open[0]).includes(key));
  space();
  const c = text[at];
  if (c === '{' || c === '[') {
    const list = c === '[', value = list ? [] : {};
    // Only on the way to a part is half a thing worth having.
    const half = () => (open?.length ? { value, done: false } : NOT_YET);
    at++;
    for (;;) {
      space();
      if (text[at] === ',') { at++; space(); }
      if (text[at] === (list ? ']' : '}')) return { value, done: true, at: at + 1 };
      let key = value.length;
      if (!list) {
        const k = read(text, null, at);
        if (!k.done || typeof k.value !== 'string') return half();
        ({ value: key, at } = k);
        space();
        if (text[at++] !== ':') return half();
      }
      const v = read(text, inside(key) ? open.slice(1) : null, at);
      if (v.value !== undefined) { if (list) value.push(v.value); else Object.defineProperty(value, key, { value: v.value, enumerable: true, configurable: true, writable: true }); }
      if (!v.done) return half();
      at = v.at;
    }
  }
  const word = c === '"' ? /"(?:[^"\\]|\\.)*"/sy : /[-+.\w]+(?=[\s,\]}])/y;
  word.lastIndex = at;
  const found = word.exec(text)?.[0];
  if (found === undefined) return NOT_YET;
  try { return { value: JSON.parse(found), done: true, at: at + found.length }; } catch { return NOT_YET; }
}

// Drafts of a world's own tool are told from models by a name that no model has.
const TOOL = 'tool\0';
const nameOf = (m) => (m.op === 'tool' ? TOOL + m.name : m.name);

/**
 * Sends what is complete, one draft at a time and never the same twice. `send(request)` resolves when
 * the world has made it. An app may run one call while it writes the next, so drafts of that one wait
 * until the first has been: they build on what it leaves.
 */
export class Growing {
  #lists = {}; #send; #text = ''; #sent = new Map(); #busy = null; #writing = false; #calls = []; #held = false;

  constructor(send) { this.#send = send; }

  /** Call `id` of `tool` begins to be written. */
  begin(tool, id) {
    this.#writing = tool === 'world_edit' || tool === 'experience_call' ? tool : false;
    if (!this.#writing) return;
    this.#text = '';
    this.#calls.push(id);
  }

  /** Tools of the world that can show a call that isn't finished say `"grows"` and the name of the list that grows. */
  knows(tools) { this.#lists = Object.fromEntries((tools ?? []).filter((t) => typeof t?.grows === 'string').map((t) => [t.name, t.grows])); }

  /** More of it. */
  more(piece) {
    if (!this.#writing) return;
    this.#text += piece;
    // Only the end of a thing can have made one complete.
    if (/[}\]"]/.test(piece)) this.#start();
  }

  /** Call `id` has its answer. */
  ended(id) {
    if (!this.#calls.includes(id)) return;
    this.#calls = this.#calls.filter((c) => c !== id);
    this.#held = false;
    this.#start();
  }

  #start() { this.#busy ??= this.#go().finally(() => { this.#busy = null; }); }

  async #go() {
    for (let next; !this.#held && this.#calls.length === 1 && (next = this.#next());) {
      this.#sent.set(nameOf(next), JSON.stringify(next));
      // One that can't be shown yet may be with more of it, and the call itself says what is wrong.
      try { await this.#send(next.op === 'tool' ? { ...next, args: { ...next.args, draft: true } } : { ...next, op: 'draft' }); } catch { /* it is only a draft */ }
    }
  }

  #next() {
    const all = this.#writing === 'experience_call' ? [toolSoFar(this.#text, this.#lists)] : modelsSoFar(this.#text);
    return all?.find((m) => m && this.#sent.get(nameOf(m)) !== JSON.stringify(m));
  }

  /** A call is about to be run: resolves when no draft is under way that it could run into, to what is called when it has been. */
  async settle() {
    // They are run in the order they were written.
    const [id] = this.#calls;
    this.#held = true;
    await this.#busy;
    return () => { if (id === undefined) this.#held = false; else this.ended(id); };
  }

  /** The turn is over. Drafts that nothing came of go away; to the others this does nothing. */
  async end() {
    this.#writing = false;
    this.#calls = [];
    await this.settle();
    this.#held = false;
    const names = [...this.#sent.keys()];
    this.#sent.clear();
    for (const name of names) try { await this.#send(name.startsWith(TOOL) ? { op: 'tool', name: name.slice(TOOL.length), args: { draft: true, drop: true } } : { op: 'draft', name, drop: true }); } catch { /* the page has gone, and it with it */ }
  }
}
