// The conversation with one agent app about this project, for every device that joins and for the next
// start: what was said, and what each tool call did. Pages get the last lines as they join, older ones
// as somebody scrolls up to them, and what is inside a call only when it is opened.
import { randomBytes } from 'node:crypto';
import { chmodSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { visible } from './words.mjs';

const MAX_LINES = 1000;
/** Lines in one message to a page, and about how many characters of them. */
const LINES = 40, SIZE = 48_000;
/** Of what is inside calls, in memory. Pictures count too, and only the last few are kept. */
const KEPT = 8_000_000, PICTURES = 8;
/** On disk, without the pictures. */
const SAVED = 1_000_000;
/** Characters of one part that are sent at a time. */
const CHUNK = 6000;
/** Of a call, what everybody sees who asked to see everything. */
const PEEK = 280;
const SAVE_AFTER = 2000;

const clean = (text, most) => { const s = visible(text ?? ''); return s.length > most ? `${s.slice(0, most)}…` : s; };

export class Journal {
  #file; #tell; #lines = []; #next = 1; #inside = new Map(); #timer = null; #closed = false;
  /** Changes with each new conversation, so that a page knows its lines are of another one. */
  id;

  /** `tell(message)` sends to every page. Without a `file` nothing outlives this process. */
  constructor(file, tell) {
    this.#file = file;
    this.#tell = tell;
    this.id = randomBytes(6).toString('hex');
    this.#load();
  }

  get length() { return this.#lines.length; }

  /** Adds a line and shows it everywhere: `who` is you, agent, remark, news or step. `web` marks what may quote a web page. */
  add(line) {
    const made = { n: this.#next++, at: Date.now(), ...line, text: clean(line.text, 8000) };
    this.#lines.push(made);
    if (this.#lines.length > MAX_LINES) for (const old of this.#lines.splice(0, this.#lines.length - MAX_LINES)) this.#inside.delete(old.n);
    this.#show(made);
    return made;
  }

  /** What is inside a step. */
  fill(n, parts) {
    this.#inside.set(n, parts);
    const line = this.#lines.find((l) => l.n === n);
    if (line) line.peek = clean(parts.filter((p) => p.text).map((p) => p.text).join('\n').trimStart(), PEEK);
    let left = KEPT, pictures = PICTURES;
    for (const [k, all] of [...this.#inside].reverse()) {
      const kept = all.filter((p) => p.kind !== 'picture' || pictures-- > 0);
      left -= size(kept);
      if (left < 0 && k !== n) this.#inside.delete(k); else if (kept.length !== all.length) this.#inside.set(k, kept);
    }
  }

  change(n, fields) {
    const line = this.#lines.find((l) => l.n === n);
    if (line) this.#show(Object.assign(line, fields));
  }

  #show(line) {
    this.#tell({ type: 'agent_lines', talk: this.id, start: this.#lines[0].n, lines: [sent(line)] });
    this.#save();
  }

  /** The last lines, or the last ones before line `before`. */
  page(before = Infinity) {
    const out = [];
    let chars = 0;
    for (let i = this.#lines.length - 1; i >= 0 && out.length < LINES && chars < SIZE; i--) {
      const l = this.#lines[i];
      if (l.n >= before) continue;
      out.unshift(sent(l));
      chars += l.text.length + (l.peek?.length ?? 0) + 100;
    }
    return { type: 'agent_lines', talk: this.id, start: this.#lines[0]?.n ?? this.#next, lines: out, ...(before === Infinity ? { last: true } : {}) };
  }

  /** The last `most` things that were said, by either, without what was done in between. */
  spoken(most) {
    const out = [];
    for (let i = this.#lines.length - 1; i >= 0 && out.length < most; i--) if (['you', 'agent'].includes(this.#lines[i].who)) out.unshift(this.#lines[i]);
    return out;
  }

  /** Everything the person said. */
  said() { return this.#lines.filter((l) => l.who === 'you').map((l) => l.text); }

  /** What is inside step `n`: all of its parts, each cut to a first piece, or a further piece of one. */
  open(n, part, from = 0) {
    const parts = this.#inside.get(n), all = Array.isArray(parts);
    const piece = (p, i, at) => (p.kind === 'picture' ? { ...p, part: i } : { part: i, title: p.title, kind: p.kind, from: at, text: p.text.slice(at, at + CHUNK), size: p.text.length });
    const one = Number.isInteger(part) && part >= 0 && Number.isInteger(from) && from >= 0;
    const shown = !all ? [] : part === undefined ? parts.map((p, i) => piece(p, i, 0)) : one && parts[part]?.text !== undefined ? [piece(parts[part], part, from)] : [];
    return { type: 'agent_step', talk: this.id, n, parts: shown, ...(all ? {} : { gone: true }) };
  }

  /** Starts an empty one. */
  clear() {
    this.#lines = [];
    this.#inside.clear();
    this.id = randomBytes(6).toString('hex');
    this.#tell(this.page());
    clearTimeout(this.#timer);
    this.#timer = null;
    if (this.#file) rmSync(this.#file, { force: true });
  }

  close() {
    if (this.#closed) return;
    this.#closed = true;
    if (this.#timer) this.#write();
  }

  // ── On disk ──

  #save() {
    if (!this.#file || this.#closed) return;
    this.#timer ??= setTimeout(() => this.#write(), SAVE_AFTER).unref();
  }

  #write() {
    clearTimeout(this.#timer);
    this.#timer = null;
    let left = SAVED;
    const lines = [], inside = {};
    for (const line of this.#lines.toReversed()) {
      // What a web page said isn't written down: another conversation might read this file and believe it.
      const l = line.web ? { ...line, peek: undefined } : line;
      if ((left -= JSON.stringify(l).length) < 0) break;
      lines.unshift(l);
      const parts = l.web ? null : this.#inside.get(l.n)?.filter((p) => p.kind !== 'picture');
      if (parts?.length && size(parts) < left / 2) { inside[l.n] = parts; left -= size(parts) * 1.1; }
    }
    // Written beside it and moved into place, so that a stop in the middle leaves the old one whole.
    const next = `${this.#file}.${process.pid}`;
    try {
      mkdirSync(dirname(this.#file), { recursive: true, mode: 0o700 });
      writeFileSync(next, JSON.stringify({ v: 1, id: this.id, next: this.#next, lines, inside }), { mode: 0o600 });
      chmodSync(next, 0o600);
      renameSync(next, this.#file);
    } catch { rmSync(next, { force: true }); }
  }

  #load() {
    if (!this.#file) return;
    try {
      const { v, id, next, lines, inside } = JSON.parse(readFileSync(this.#file, 'utf8'));
      if (v !== 1 || typeof id !== 'string' || !Number.isInteger(next) || !Array.isArray(lines)) return;
      this.id = id;
      this.#next = next;
      // Nothing of the last run is still going on.
      this.#lines = lines.map((l) => (l.state === 'running' ? { ...l, state: 'stopped', ms: l.ms ?? 0 } : l));
      for (const [n, parts] of Object.entries(inside ?? {})) this.#inside.set(Number(n), parts);
    } catch { /* there is none, or it can't be read: an empty one */ }
  }
}

const size = (parts) => parts.reduce((n, p) => n + (p.text ?? p.data ?? '').length + 60, 0);

/** A line for a page. Its clock need not agree with this one, so a running step says how long it has run. */
function sent({ began, waited, ...line }) {
  return line.state === 'running' && began ? { ...line, ms: Date.now() - began - (waited ?? 0) } : line;
}
