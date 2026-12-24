// One session of an agent app: the process, its way to our tools, and what it does with each turn it is
// given. The person's conversation is one, and so is each thing done in the background. Who gets a turn
// and who is told of what comes of it is for host.mjs and jobs.mjs.
import { folderOf } from '../../build.mjs';
import { createServer } from '../mcp.mjs';
import { Context } from '../context.mjs';
import { createTools } from '../tools.mjs';
import { ClaudeAgent, approveTool } from './claude.mjs';
import { Door } from './door.mjs';
import { Growing } from './growing.mjs';
import { begun, doingWords, ended } from './steps.mjs';

/** For an app that can't be told something while it works: it hears it with the next result of one of our tools. */
const WITH_RESULT = 'From the person, or about them, while you were working. It is meant for you:\n';

export class Session {
  #bridge; #app; #exe; #on; #tools; #context; #door = null; #agent = null; #growing; #steps = new Map(); #remark = ''; #text = ''; #flush = null; #now = null; #inbox = []; #turn = 0; #stopping = false; #closed = false; #early = ''; #heard = false;
  /** Where it writes its lines. */
  journal;
  /** Whether anything from the web has been given to it. */
  web = false;
  /** Set when it works in the background: then it speaks to nobody by itself. */
  job = null;
  /** The page of whoever it works for. */
  speaker = null;
  /** What was said last, in their own words. */
  words = '';
  /** When its turn began. */
  since = 0;
  /** What it does now, in plain words. */
  doing = '';
  /** Files that this turn wrote and that no build has been made of, with how they were. */
  unbuilt = new Map();
  /** Resolves to where it changes files, when that isn't the project itself. */
  place = null;

  /**
   * `on` has: `ask(session, request)`, `say(session, text)` for what it says with a change, `tell(message)`
   * to every page, `web(session)`, `using(session, u)`, `began(session, id)`, `settings`, `goes(session, address)`, `said(session)` for all that the person said to it, `background`, `turn()` for a number.
   */
  constructor({ bridge, app, exe, journal, instructions, on, web = false, job = null }) {
    Object.assign(this, { journal, web, job });
    this.#bridge = bridge;
    this.#app = app;
    this.#exe = exe;
    this.#on = on;
    this.instructions = instructions;
    this.#context = new Context(bridge);
    // What it is writing goes to the page of whoever asked for it.
    this.#growing = new Growing((request) => this.#draft(request));
    const session = this;
    this.#tools = createTools(bridge, {
      ask: (request) => on.ask(this, request), say: (text, tool) => this.#aside(text, tool), use: on.settings && ((settings) => on.settings(settings)), background: on.background?.(this),
      before: () => this.#growing.settle(), at: async () => this.#files(await this.place), here: (peer) => this.job?.here(peer), away: () => this.job !== null,
      by: () => this.job?.id ?? null,
      wrote: (name, path, text, old) => {
        this.#context.wrote(name, path, text);
        const file = `${folderOf(name, this.job?.copy?.root ?? bridge.root)}/${path}`;
        this.unbuilt.set(file, { before: this.unbuilt.has(file) ? this.unbuilt.get(file).before : old, after: text });
      },
      web: { get read() { return session.web; }, saw: () => this.taint(), said: () => on.said?.(this) ?? [this.words], goes: (to) => on.goes(this, to), chooser: () => this.#agent?.chooser?.() ?? null },
      watch: (tool, input) => { const key = {}; this.#step(key, tool, input); return (content, failed, more) => {
        if (tool === 'world_edit' && !failed && this.job) this.job.built = true;
        this.#stepped(key, { content, failed, more });
      }; },
    });
  }

  get app() { return this.#app; }
  get definitions() { return this.#tools.definitions; }
  get busy() { return this.#now !== null; }
  get stopping() { return this.#stopping; }
  get message() { return this.#now; }

  #page() { return this.speaker && this.#bridge.peers.includes(this.speaker) ? this.speaker : this.#bridge.choose()[0]; }

  async #draft(request) {
    const safe = await this.#tools.draft(request);
    return safe && this.#bridge.ask(this.#page(), 'command', { request: this.#bridge.library?.expand(safe) ?? safe });
  }

  /** The files it works on. A build of the project itself makes what was written part of the world. */
  #files(place) {
    if (place) return place;
    const { root } = this.#bridge;
    return {
      root, wrote: (...file) => this.#bridge.wrote(...file), peer: () => (this.#bridge.peers.includes(this.speaker) ? this.speaker : this.#bridge.peers[0]),
      rebuild: async (name) => {
        const result = await this.#bridge.rebuild(name);
        if (result.ok) this.unbuilt.clear();
        return result;
      },
    };
  }

  /** Starts the app, or has it go on with conversation `resume`. */
  async open(resume, { cwd = this.#bridge.root, model, effort, kept = false, calm = false } = {}) {
    const on = this.#on, app = this.#app, names = this.#tools.definitions.map((d) => d.name);
    this.#context.forget();
    const ask = (request) => on.ask(this, request);
    const own = {
      definitions: this.#tools.definitions,
      call: async (name, args, context) => this.#withNews(await this.#tools.call(name, this.job && args && args.device === undefined ? this.#for(name, args) : args, context)),
    };
    let tools = own;
    if (app.agent === ClaudeAgent) {
      const approve = approveTool(ask);
      tools = { definitions: [...own.definitions, approve.definition], call: (name, args, context) => (name === 'approve' ? approve.call(args ?? {}) : own.call(name, args, context)) };
    }
    this.#door = await Door.open((write) => createServer(this.#bridge, write, { tools, instructions: this.instructions }));
    this.#agent = new app.agent({
      app, exe: this.#exe, cwd, door: this.#door, instructions: this.instructions, tools: names, model, effort, kept, calm, ask, progress: (p) => this.#progress(p),
      step: (key, tool, input) => this.#step(key, tool, input), stepped: (key, result) => this.#stepped(key, result), using: (u) => on.using?.(this, u), began: (id) => on.began?.(this, id),
      writing: ({ tool, id, more, ended: over }) => { if (tool) this.#growing.begin(tool, id); else if (more) this.#growing.more(more); else if (over) this.#growing.ended(over); },
      coming: (name, json) => {
        // Handing work over can hardly fail, so they needn't wait until all of it has been written down.
        if (name === 'background_start' && !this.job && !this.#early && on.hands?.()) {
          const words = wordsOf(json, 'say');
          if (words.trim()) { this.#early = words; this.#aside(words).catch(() => {}); }
        }
        if (name === 'browser_find') { const find = wordsOf(json); this.#bridge.browse?.expect?.(find, () => this.#agent?.chooser?.() ?? null, this.#tools.named(find)); }
      },
    });
    return this.#agent.open(resume);
  }

  /** What a job does in the world, it does where the person was who wanted it. */
  #for(name, args) {
    const takes = this.#tools.definitions.find((d) => d.name === name)?.inputSchema.properties.device;
    return takes && this.#bridge.peers.some((p) => p.name === this.job.device) ? { ...args, device: this.job.device } : args;
  }

  /** What there is to tell about the world for the one thing they said, as `prompt` takes it. */
  async about(m) {
    this.speaker = this.#bridge.peers.find((p) => p.name === m.device) ?? null;
    return this.speaker ? this.#context.about(m, this.speaker, { web: this.web, place: await this.place }) : {};
  }

  /** One turn. `text()` makes the words, once it is known that they are needed. Resolves to `{ text, stopped, session, answered }`. */
  async turn(m, text) {
    this.#turn = this.#on.turn();
    this.words = m.text;
    this.#now = m;
    this.since = Date.now();
    this.#stopping = false;
    this.answered = false;
    this.unbuilt.clear();
    this.#early = '';
    this.#heard = false;
    let answer;
    try {
      const words = await text();
      if (this.#stopping) return { text: '', stopped: true };
      this.#growing.knows(this.#context.tools);
      answer = await this.#agent.turn(words);
      // What it was told too late to hear is one more turn of the same work.
      for (let late; !answer.stopped && !this.#stopping && (late = this.#news(true));) answer = await this.#agent.turn(late);
    } finally {
      this.#now = null;
      this.#inbox.length = 0;
      this.doing = '';
      await this.#growing.end();
      this.#send(true);
      for (const key of [...this.#steps.keys()]) this.#stepped(key, { stopped: true });
    }
    if (!this.job) this.#on.tell({ type: 'agent_progress', turn: this.#turn, done: true, stopped: answer.stopped });
    // What came last is the answer, unless it never got to one.
    if (answer.stopped) this.#remarked();
    this.#remark = '';
    return { ...answer, answered: this.answered };
  }

  /** Goes on beside the conversation from now on: the page it spoke to is somebody else's. */
  leave(job, journal) {
    this.#send(true);
    this.#remarked();
    this.#on.tell({ type: 'agent_progress', turn: this.#turn, done: true, stopped: false });
    this.job = job;
    this.journal = journal;
    this.#agent.calm?.();
  }

  /**
   * Tells it something while it works. It hears it at its next step, or when it is done. With `only` that
   * matters while it works and to nobody else, so when it is done first it needn't hear it.
   */
  async tell(text, { only = false } = {}) {
    if (!this.busy) return false;
    if (!only) this.journal?.add({ who: 'you', text });
    // An app that takes it says so; the others get it with a result.
    if (await this.#agent.steer?.(text, only).catch(() => false)) return true;
    if (this.busy) this.#inbox.push({ text, only });
    return this.busy;
  }

  #news(ended = false) { return this.#inbox.splice(0).filter((m) => !(ended && m.only)).map((m) => m.text).join('\n\n'); }

  #withNews(result) {
    if (!result || !this.#inbox.length) return result;
    return { ...result, content: [...(result.content ?? []), { type: 'text', text: WITH_RESULT + this.#news() }] };
  }

  stop() {
    this.#stopping = true;
    this.#agent?.stop();
  }

  async close() {
    if (this.#closed) return;
    this.#closed = true;
    const [agent, door] = [this.#agent, this.#door];
    this.#tools.close();
    await agent?.close();
    door?.close();
  }

  /** From now on everything outside the world is asked about, whatever they switched off. */
  taint() {
    if (this.web) return;
    this.web = true;
    this.#on.web(this);
  }

  /** Something the agent says while its turn goes on. */
  async #aside(text, tool) {
    if (!this.#now || this.#stopping) return;
    this.answered = true;
    // It was heard while the rest of the call was still being written.
    if (text === this.#early && this.#heard) return;
    this.#heard = text === this.#early;
    await this.#on.say(this, text, tool);
  }

  // ── Progress ──

  #progress({ text, doing }) {
    if (doing) {
      this.#send(true);
      this.#remarked();
      this.doing = doingWords(doing);
      if (this.job) this.job.changed(); else this.#on.tell({ type: 'agent_progress', turn: this.#turn, doing: this.doing });
      return;
    }
    this.#remark += text ?? '';
    if (this.job) return;
    // Words come many times a second; a page needs them only as often as it can show them.
    this.#text += text ?? '';
    this.#flush ??= setTimeout(() => this.#send(), 100);
  }

  #send(now) {
    if (now) clearTimeout(this.#flush);
    this.#flush = null;
    if (this.#text && !this.job) this.#on.tell({ type: 'agent_progress', turn: this.#turn, text: this.#text });
    this.#text = '';
  }

  /** A line of the agent's. After it has read the web, it may be quoting a stranger. */
  line(line, journal = this.journal) { return journal.add({ ...line, ...(this.web ? { web: true } : {}) }); }

  /** What it said before it did something is a remark, and stays above what it did. */
  #remarked() {
    const text = this.#remark.trim();
    this.#remark = '';
    if (!text) return;
    this.line({ who: 'remark', name: this.#app.name, text });
    if (this.job) this.job.remarked(text);
  }

  // ── What it does ──

  /** A tool call begins. `key` is whatever will name it when it ends. */
  #step(key, tool, input) {
    if (!this.journal || this.#steps.has(key)) return;
    this.#remarked();
    const { parts, ...words } = begun(tool, input), { journal } = this;
    const line = journal.add({ who: 'step', tool, state: 'running', began: Date.now(), waited: 0, ...words });
    journal.fill(line.n, parts);
    this.#steps.set(key, { line, journal, tool, input, refused: false });
  }

  #stepped(key, { input, content = [], failed = false, refused = false, stopped = false, more } = {}) {
    const step = this.#steps.get(key);
    if (!step) return;
    this.#steps.delete(key);
    const { line, journal } = step;
    const { parts, ...words } = ended(step.tool, input ?? step.input, content, failed || stopped, more);
    const state = stopped ? 'stopped' : refused || (failed && step.refused) ? 'refused' : failed ? 'failed' : 'done';
    journal.fill(line.n, parts);
    journal.change(line.n, { ...words, ...(this.web ? { web: true } : {}), state, ms: Date.now() - line.began - line.waited });
  }

  /** The steps that wait while the person is asked. Returns what to call with their answer: how long they took isn't how long the step did. */
  waits() {
    const asked = Date.now(), open = [...this.#steps.values()];
    return (yes) => { for (const step of open) { step.line.waited += Date.now() - asked; step.refused ||= !yes; } };
  }
}

/** One of the words of a call that is still being written, once that much of it is there. */
export function wordsOf(json, key = 'find') {
  const m = new RegExp(`(?:^\\s*\\{|,)\\s*"${key}"\\s*:\\s*("(?:[^"\\\\]|\\\\.)*")`).exec(json);
  try { return m ? JSON.parse(m[1]) : ''; } catch { return ''; }
}
