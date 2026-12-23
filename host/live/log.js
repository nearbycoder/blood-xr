// The conversation as this page has it: what was said, what the agent did, and what the page has to
// tell. The console on the page and the panel in the headset are two views of it. With an agent that
// the live server started, the server keeps the lines, and this fetches older ones and what is inside
// a tool call only when somebody wants to see them. Without one, there are only this page's own.

/** Lines that only this page knows. */
const OWN = 100;
/** So many go at once when there are too many, or every new one would move all the others. */
const BATCH = 50;
const KEY = 'bxr-live-show';
/** How much to show: what was said, also each thing it did, or also what was in those. */
export const LEVELS = [['answers', 'Only answers'], ['steps', 'Steps'], ['all', 'Everything']];

/**
 * A line is `{ who, text }` with `who` one of you, agent (with `name`), remark (what it said on the way),
 * news and step. A step has `title`, `state` (running, done, failed, refused or stopped), `ms`, `peek` (how
 * what is inside it begins) and, once opened, `parts`. A line stays the same object while it changes, and
 * `rev` changes with it.
 *
 * With `job` it is what that work in the background did, and nothing of the page's own is in it.
 *
 * Events: 'change' (lines came, went or changed), 'coming' (`coming`, what it is saying now), 'opened' { line }.
 */
export class Log extends EventTarget {
  #live; #job; #talk = null; #start = Infinity; #asked = false; #opening = new Map(); #level = 'steps'; #rev = 0;
  lines = [];
  /** The agent's words as they come, before they are a line. */
  coming = '';

  constructor(live, job) {
    super();
    this.#live = live;
    this.#job = job;
    try { const kept = localStorage.getItem(KEY); if (LEVELS.some(([l]) => l === kept)) this.#level = kept; } catch { /* a private window */ }
    live.addEventListener('message', ({ detail }) => this.#hear(detail));
    if (!job) live.addEventListener('said', ({ detail }) => this.#own({ who: 'you', text: detail.text, ref: detail.ref }));
    // With a number, it is a line of the server's, which comes by itself.
    if (!job) live.addEventListener('reply', ({ detail }) => { if (detail.n === undefined) this.#own({ who: 'agent', name: live.state.agent.name || 'Agent', text: detail.text }); });
    if (!job) live.addEventListener('note', ({ detail }) => this.#own({ who: 'news', text: detail.text }));
    live.addEventListener('lost', () => {
      this.#asked = false;
      for (const { fail } of this.#opening.values()) fail(new Error('The connection is gone. Try again when it is back.'));
      this.#opening.clear();
      this.#say('');
    });
  }

  get level() { return this.#level; }
  set level(level) {
    this.#level = level;
    try { localStorage.setItem(KEY, level); } catch { /* a private window */ }
    this.#changed();
  }

  /** The lines of the chosen level, oldest first. */
  get shown() { return this.#level === 'answers' ? this.lines.filter((l) => l.who !== 'step' && l.who !== 'remark') : this.lines; }

  /** The server has older lines than these. */
  get more() { return this.#start < this.#first; }
  get #first() { return this.lines.find((l) => l.n)?.n ?? Infinity; }

  /** Fetches some older lines. A 'change' follows. */
  older() {
    if (!this.more || this.#asked) return;
    this.#asked = this.#send({ do: 'lines', before: this.#first });
  }

  /** Asks for the newest lines, which come by themselves only for the conversation. */
  fetch() { return this.#send({ do: 'lines' }); }
  #send(what) { return this.#live.send({ type: 'agent', ...what, ...(this.#job ? { job: this.#job } : {}) }); }

  /** Resolves once `line.parts` holds what is inside a step: what it was given and what came back. Long texts are only begun. */
  open(line) { return line.parts ? Promise.resolve(line) : this.#fetch(line, {}, 'all'); }

  /** Fetches the next piece of one part of an opened step. */
  further(line, part) { return this.#fetch(line, { part, from: line.parts[part].text.length }, part); }

  #fetch(line, what, name) {
    const key = `${line.n}:${name}`;
    const under = this.#opening.get(key);
    if (under) return under.promise;
    const asked = {};
    asked.promise = new Promise((done, fail) => { Object.assign(asked, { line, done, fail }); });
    this.#opening.set(key, asked);
    if (!this.#send({ do: 'open', n: line.n, ...what })) {
      this.#opening.delete(key);
      asked.fail(new Error('Not connected right now.'));
    }
    return asked.promise;
  }

  #changed() { this.dispatchEvent(new Event('change')); }

  #say(text) {
    if (text === this.coming) return;
    this.coming = text;
    this.dispatchEvent(new Event('coming'));
  }

  #own(line) {
    this.lines.push(Object.assign(line, { rev: ++this.#rev }));
    let extra = this.lines.reduce((n, l) => n + (l.n ? 0 : 1), 0) - OWN;
    if (extra > BATCH) this.lines = this.lines.filter((l) => l.n || extra-- <= 0);
    this.#changed();
  }

  #hear(m) {
    // What goes on in the background is not part of the conversation, nor the other way round.
    if (m.job !== this.#job) return;
    if (m.type === 'agent_progress') return this.#say(m.text ? this.coming + m.text : '');
    if (m.type === 'agent_step') return this.#opened(m);
    if (m.type !== 'agent_lines') return;
    this.#asked = false;
    // Another conversation. Before the first one there are only this page's own lines, and they stay.
    if (this.#talk !== null && m.talk !== this.#talk) this.lines = [];
    this.#talk = m.talk;
    this.#start = m.start;
    // After a long time away there is a gap that scrolling up fills again.
    const last = this.lines.findLast((l) => l.n)?.n ?? 0;
    if (m.last && last && (m.lines[0]?.n ?? Infinity) > last + 1) this.lines = [];
    for (const line of m.lines) this.#put(line);
    this.#changed();
  }

  #put(line) {
    line.rev = ++this.#rev;
    if (line.state === 'running') line.began = performance.now() - line.ms;
    const have = this.lines.find((l) => l.n === line.n);
    // What was seen inside it while it ran is not all of it.
    if (have) return void Object.assign(have, { parts: undefined }, line);
    let made = line;
    const mine = line.ref ? this.lines.findIndex((l) => !l.n && l.ref === line.ref) : -1;
    if (mine >= 0) made = Object.assign(this.lines.splice(mine, 1)[0], line);
    const at = this.lines.findIndex((l) => l.n > line.n);
    this.lines.splice(at < 0 ? this.lines.length : at, 0, made);
  }

  #opened({ talk, n, parts, gone }) {
    if (talk !== this.#talk) return;
    for (const [key, { line, done }] of [...this.#opening]) {
      const [, name] = key.split(':');
      if (line.n !== n || (name === 'all') !== !(parts.length === 1 && parts[0].from > 0)) continue;
      if (name === 'all') line.parts = gone ? [{ title: '', kind: 'text', text: 'What was in here is no longer kept.', size: 0 }] : parts;
      else if (Number(name) === parts[0].part && line.parts?.[name]?.text.length === parts[0].from) line.parts[name].text += parts[0].text;
      else continue;
      line.rev = ++this.#rev;
      this.#opening.delete(key);
      done(line);
      this.dispatchEvent(new CustomEvent('opened', { detail: { line } }));
    }
  }
}

export const SIGNS = { running: '●', done: '✓', failed: '✗', refused: '✗', stopped: '■' };
/** Milliseconds that aren't worth a number. */
const AT_ONCE = 50;

/** A length of time in a few characters. */
export function took(ms) {
  const s = Math.max(0, ms) / 1000;
  if (s < 9.95) return `${s.toFixed(1)} s`;
  return s < 59.5 ? `${Math.round(s)} s` : `${Math.floor(Math.round(s) / 60)}:${String(Math.round(s) % 60).padStart(2, '0')}`;
}

/** How a step went, or how long it has been going on. */
export function went(line, now = performance.now()) {
  switch (line.state) {
    case 'running': { const s = Math.max(0, now - line.began) / 1000; return s < 1 ? '' : took(Math.floor(s) * 1000).replace('.0', ''); }
    case 'failed': return line.ms < AT_ONCE ? 'failed' : `failed after ${took(line.ms)}`;
    case 'refused': return 'you said no';
    case 'stopped': return 'stopped';
    default: return line.ms < AT_ONCE ? '' : took(line.ms);
  }
}
