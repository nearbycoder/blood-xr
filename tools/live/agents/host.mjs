// Runs one agent app at a time on this computer, and makes each thing the person says in the world
// one turn of it. Nothing else starts a turn: no timer, no retry, no other app when one hits a limit.
// An app is opened as soon as it is chosen, so that the first answer doesn't wait for it to start.
import { EventEmitter } from 'node:events';
import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { ENGINES, address } from '../browse/browser.mjs';
import { createServer } from '../mcp.mjs';
import { Context } from '../context.mjs';
import { HOSTED_INSTRUCTIONS, ToolFault, createTools, fromWorld } from '../tools.mjs';
import { APPS, inspect } from './apps.mjs';
import { ClaudeAgent, approveTool } from './claude.mjs';
import { Door } from './door.mjs';
import { Growing } from './growing.mjs';
import { Journal } from './journal.mjs';
import { Choices, EFFORTS, NOTHING, effortName, findModel } from './models.mjs';
import { AgentFault } from './process.mjs';
import { begun, doingWords, ended } from './steps.mjs';
import { visible } from './words.mjs';

const MAX_QUEUE = 10;
const MAX_REQUEST = 12_000;
const ANSWER_WITHIN = 5 * 60_000;
const MAX_ANSWER = 4000;

/**
 * Events, for the terminal: `state`, `model`, `asking`, `allowed` (without a question), `request`, `resolved`, `trouble` (what the app wrote as it failed).
 *
 * To pages it sends `agent_state`, `agent_models`, `agent_progress`, `agent_request`, `agent_resolved`,
 * `agent_lines` and `agent_step`, and it takes
 * `{ type: 'agent', do: 'choose' | 'model' | 'asking' | 'stop' | 'new' | 'answer' | 'lines' | 'open' }`. docs/AGENTS-IN-WORLD.md has the fields.
 */
export class Host extends EventEmitter {
  #bridge; #file; #apps; #options; #app = null; #exe = null; #agent = null; #door = null; #queue = []; #running = null; #turn = 0;
  #requests = new Map(); #state = 'off'; #error = null; #found = null; #choosing = Promise.resolve(); #changing = 0; #tools; #stopping = false; #forgetting = false; #speaker = null; #text = ''; #flush = null; #closed = false;
  #choices; #using = NOTHING; #cold = false; #warming = false; #met = false; #context; #ways; #now = null; #answered = false; #web = new Set(); #words = '';
  #home; #journal = null; #steps = new Map(); #remark = ''; #lost = false;
  // What it is writing goes to the page of whoever asked for it.
  #growing = new Growing((request) => this.#bridge.ask(this.#speaker ?? this.#bridge.choose()[0], 'command', { request: this.#bridge.library?.expand(request) ?? request }));

  constructor(bridge, { home = process.env.BXR_LIVE_HOME ?? join(homedir(), '.blood-xr', 'live'), apps = APPS, model, effort, allowAll } = {}) {
    super();
    this.#bridge = bridge;
    this.#home = home;
    this.#file = join(home, 'agents.json');
    this.#apps = apps;
    // Asked for in the terminal, so for the app that was named there and no other.
    this.#options = { model, effort };
    this.#choices = new Choices(home);
    if (allowAll) this.#choices.asking = false;
    const host = this;
    this.#context = new Context(bridge);
    this.#tools = createTools(bridge, {
      ask: (request) => this.#ask(request), say: (text) => this.#aside(text), use: (settings) => this.#settings(settings), wrote: (...file) => this.#context.wrote(...file),
      before: () => this.#growing.settle(),
      web: { get read() { return host.#fromWeb; }, saw: () => this.#sawWeb(), goes: (to) => this.#goes(to), chooser: () => this.#agent?.chooser?.() ?? null },
      watch: (tool, input) => { const key = {}; this.#step(key, tool, input); return (content, failed, more) => this.#stepped(key, { content, failed, more }); },
    });
    this.#ways = createHash('sha256').update(HOSTED_INSTRUCTIONS).update(JSON.stringify(this.#tools.definitions)).digest('hex').slice(0, 12);
    bridge.hosting = true;
    bridge.on('said', (m) => this.#said(m));
    bridge.on('agent', (m, peer) => this.#told(m, peer));
    bridge.on('joined', (peer) => {
      peer.ws.send(JSON.stringify(this.state));
      if (this.#using.models.length) peer.ws.send(JSON.stringify(this.models));
      if (this.#journal) peer.ws.send(JSON.stringify(this.#journal.page()));
      for (const { message, until } of this.#requests.values()) peer.ws.send(JSON.stringify({ ...message, seconds: Math.max(0, (until - Date.now()) / 1000) }));
    });
    // Whoever spoke can't be asked any more, and silence means no.
    bridge.on('left', (peer) => { if (peer === this.#speaker) this.#refuse(); });
  }

  get state() {
    return {
      type: 'agent_state', state: this.#state, agent: this.#app?.id ?? null, name: this.#app?.name ?? null, queued: this.#queue.length,
      choices: this.#found ?? [], asks: this.#choices.asking, web: this.#fromWeb, ...this.#shown(), ...(this.#error ? { error: { kind: this.#error.kind, text: this.#error.message } } : {}),
    };
  }

  /** Everything the app offers, and what it uses now. */
  get models() {
    const { models, model, effort } = this.#using;
    return { type: 'agent_models', agent: this.#app?.id ?? null, model, effort, models: models.map(({ id, name, about, older, efforts }) => ({ id, name, about, older, efforts })) };
  }

  /** The names of what is in use, as people say them. */
  #shown() {
    const { models, model, effort } = this.#using;
    return { model: models.find((m) => m.id === model)?.name ?? model, effort: effortName(effort) };
  }

  #uses(change) {
    const before = JSON.stringify(this.models);
    this.#using = { ...this.#using, ...change };
    this.#using.models = this.#using.models.map((m) => ({ ...m, efforts: m.efforts.filter((e) => EFFORTS.includes(e)) }));
    if (JSON.stringify(this.models) === before) return;
    this.#bridge.tell(this.models);
    this.#bridge.tell(this.state);
    if (this.#using.model) this.emit('model', { name: this.#app?.name, ...this.#shown() });
  }

  #set(state, error = null) {
    this.#state = state;
    this.#error = error;
    this.#bridge.hearing = this.#app !== null && ['ready', 'starting', 'working', 'waiting'].includes(state);
    this.#bridge.tell(this.state);
    this.emit('state', this.state);
  }

  /** Looks for the apps, once. */
  async find() {
    const rows = await Promise.all(this.#apps.map(async (app) => ({ app, ...(await inspect(app)) })));
    this.#found = rows.filter((r) => r.exe).map((r) => ({ id: r.app.id, name: r.app.name, version: r.version, signed_in: r.signedIn }));
    this.#set(this.#state, this.#error);
    return this.#found;
  }

  /** Changes to another app, because the person said so. Resolves when it is known to be usable. */
  choose(id) {
    // What was said to the old one ends here; what is said from now on is for the new one.
    this.stop();
    this.#changing++;
    const run = this.#choosing.then(async () => {
      const app = this.#apps.find((a) => a.id === id);
      if (!app) throw new AgentFault('failed', `There is no agent "${String(id).slice(0, 40)}". There are: ${this.#apps.map((a) => a.id).join(', ')}.`);
      await this.#leave();
      if (this.#forgetting) { this.#remember(app.id, null); this.#journal?.clear(); }
      this.#forgetting = false;
      if (this.#app && this.#app !== app) this.#options = {};
      if (this.#app !== app) { this.#using = NOTHING; this.#turnTo(app); }
      this.#app = app;
      this.#met = false;
      this.#set('starting');
      try {
        const { exe, old, version, signedIn } = await inspect(app);
        if (!exe) throw new AgentFault('missing', '');
        if (old) throw new AgentFault('old', `It is version ${version}.`);
        if (signedIn === false) throw new AgentFault('signed_out', '');
        this.#exe = exe;
        this.#cold = true;
        this.#set('ready');
      } catch (e) {
        this.#exe = null;
        this.#set('failed', this.#explain(e));
        this.#bridge.tell({ type: 'note', text: this.#error.message });
      }
    });
    this.#choosing = run.catch(() => {}).then(() => { this.#changing--; this.#begin(); });
    return run;
  }

  /** Ends the app and forgets what was waiting. The conversation can be picked up again. */
  async #leave() {
    await this.#running;
    await this.#shut();
    this.#exe = null;
  }

  async close() {
    this.#closed = true;
    this.stop();
    await this.#leave();
    this.#journal?.close();
    this.#app = null;
  }

  /** Every app has its own conversation, and shows its own lines. */
  #turnTo(app) {
    this.#journal?.close();
    const name = createHash('sha256').update(`${app.id}\n${this.#bridge.root}`).digest('hex').slice(0, 16);
    this.#journal = new Journal(join(this.#home, 'conversations', `${name}.json`), (m) => this.#bridge.tell(m));
    this.#bridge.tell(this.#journal.page());
  }

  // ── From the pages ──

  #told(m, peer) {
    if (m.do === 'stop') this.stop();
    else if (m.do === 'choose' && typeof m.agent === 'string') this.choose(m.agent).catch(() => {});
    else if (m.do === 'model') this.use(m);
    else if (m.do === 'asking' && typeof m.on === 'boolean') this.asking(m.on);
    else if (m.do === 'new') this.forget().catch(() => {});
    else if (m.do === 'answer') this.answer(m.id, m.allow === true);
    else if (!this.#journal || !peer) return;
    else if (m.do === 'lines' && Number.isInteger(m.before)) peer.ws.send(JSON.stringify(this.#journal.page(m.before)));
    else if (m.do === 'open' && Number.isInteger(m.n)) peer.ws.send(JSON.stringify(this.#journal.open(m.n, m.part, m.from)));
  }

  /**
   * Another model, or another effort, from the app's own list. The conversation goes on, a turn that
   * is running ends with what it began with, and the choice is kept for next time.
   */
  use({ model = this.#using.model, effort }) {
    const chosen = this.#using.models.find((m) => m.id === model);
    if (!this.#app || !chosen) return false;
    // What one model can do another may not. Then the app decides.
    const wanted = effort ?? this.#wanted().effort;
    if (effort !== undefined && !chosen.efforts.includes(effort)) return false;
    this.#options = {};
    this.#choices.keep(this.#app.id, { model, effort: chosen.efforts.includes(wanted) ? wanted : undefined });
    this.#uses({ model, effort: this.#wanted().effort ?? (chosen.efforts.includes(this.#using.effort) ? this.#using.effort : '') });
    this.#cold = true;
    this.#begin();
    return true;
  }

  /** Whether each thing the app wants to do is put to the person first. Off, everything is allowed as it comes, and what is waiting now too. */
  asking(on) {
    this.#choices.asking = on;
    if (!on && !this.#fromWeb) for (const id of [...this.#requests.keys()]) this.answer(id, true);
    this.#bridge.tell(this.state);
    this.emit('asking', on);
  }

  #wanted() {
    const { model, effort } = this.#options;
    return { ...this.#choices.of(this.#app.id), ...(model ? { model } : {}), ...(effort ? { effort } : {}) };
  }

  /** Starts a new conversation with the same app. */
  forget() {
    const app = this.#app;
    if (!app) return Promise.resolve();
    const ready = this.choose(app.id);
    // A turn that is ending would otherwise write its conversation down again.
    this.#forgetting = true;
    return ready;
  }

  stop() {
    this.#queue.length = 0;
    this.#stopping = true;
    this.#refuse();
    this.#agent?.stop();
  }

  #refuse() { for (const id of [...this.#requests.keys()]) this.answer(id, false); }

  #said(m) {
    if (!this.#app || this.#closed) return;
    // The word alone is the quickest stop button there is in a headset.
    if (/^\s*new conversation[\s.!]*$/i.test(m.text)) return void this.forget().then(() => this.#speak(m, 'This is a new conversation.')).catch(() => {});
    this.#journal.add({ who: 'you', text: m.text, device: m.device, ...(m.ref ? { ref: m.ref } : {}) });
    if (this.#running && /^\s*(stop|cancel|stop it|never ?mind)[\s.!]*$/i.test(m.text)) return this.stop();
    if (this.#queue.length >= MAX_QUEUE) return this.#bridge.tell({ type: 'note', text: `${this.#app.name} is still busy, so that was not passed on.` });
    this.#queue.push(m);
    if (this.#warming) this.#set('starting');
    else if (this.#running) this.#bridge.tell(this.state);
    this.#begin();
  }

  /** For the agent, when the person asks it for another model. It can't stop itself from asking: a world could have talked it into that. */
  #settings({ model, effort, ask_first: asks }) {
    if (asks) this.asking(true);
    const found = model === undefined ? undefined : findModel(this.#using.models, model);
    const has = () => this.#using.models.filter((m) => !m.older).map((m) => m.name).join(', ');
    if (found === null) throw new ToolFault(`There is no model "${model.slice(0, 60)}". There are: ${has()}.`);
    if ((found || effort) && !this.use({ model: found?.id, effort })) throw new ToolFault(`${found?.name ?? this.#shown().model} takes ${(found ?? this.#using.models.find((m) => m.id === this.#using.model))?.efforts.join(', ') || 'no effort setting'}.`);
    return { app: this.#app.name, ...this.#shown(), models: has(), asks_first: this.#choices.asking };
  }

  /** Takes up what was said, unless a turn is running or the app is being changed. */
  #begin() {
    if (this.#running || this.#changing || this.#closed || !(this.#queue.length || (this.#cold && this.#exe))) return;
    this.#running = (this.#queue.length ? this.#work() : this.#warm()).finally(() => { this.#running = null; this.#begin(); });
  }

  /** Has the app ready before anyone speaks. No model hears of it. If it fails, the next thing said finds out and says why. */
  async #warm() {
    this.#warming = true;
    try {
      await this.#shut();
      await this.#open(true);
    } catch { await this.#shut(); }
    this.#warming = false;
    if (this.#state === 'starting' && !this.#queue.length) this.#set('ready');
  }

  async #shut() {
    const [agent, door] = [this.#agent, this.#door];
    this.#agent = this.#door = null;
    await agent?.close();
    door?.close();
  }

  async #work() {
    while (this.#queue.length && !this.#closed && !this.#changing) {
      const m = this.#queue.shift();
      this.#stopping = false;
      try {
        // It may have been missing or signed out before; the person may have seen to that since.
        if (!this.#exe) {
          const { exe, old, signedIn } = await inspect(this.#app);
          if (!exe || old || signedIn === false) throw new AgentFault(!exe ? 'missing' : old ? 'old' : 'signed_out', '');
          this.#exe = exe;
        }
        if (this.#cold) await this.#shut();
        if (!this.#agent) await this.#open();
        await this.#one(m);
        if (!this.#queue.length) this.#set('ready');
      } catch (e) {
        this.#queue.length = 0;
        await this.#drop(e);
        const error = this.#explain(e);
        this.#set('failed', error);
        if (e.errors) this.emit('trouble', e.errors);
        await this.#speak(m, error.message);
      }
    }
  }

  async #one(m, again = false) {
    if (this.#stopping) return this.#speak(m, 'Stopped.');
    const turn = ++this.#turn;
    this.#speaker = this.#page(m);
    this.#words = m.text;
    this.#set('working');
    this.#now = m;
    this.#answered = false;
    let answer;
    try {
      const known = this.#speaker ? await this.#context.about(m, this.#speaker) : {};
      if (this.#stopping) return await this.#speak(m, 'Stopped.');
      this.#growing.knows(this.#context.tools);
      answer = await this.#agent.turn(prompt({ ...m, ...known }));
    } catch (e) {
      if (e.kind !== 'gone' || again) throw e;
      // The conversation it was to go on with no longer exists, so nothing was sent to a model yet.
      this.#remember(this.#app.id, null);
      this.#lost = true;
      await this.#drop(e);
      await this.#open();
      return this.#one(m, true);
    } finally {
      this.#now = null;
      await this.#growing.end();
      this.#send(true);
      for (const key of [...this.#steps.keys()]) this.#stepped(key, { stopped: true });
    }
    if (answer.session) this.#remember(this.#app.id, answer.session);
    this.#bridge.tell({ type: 'agent_progress', turn, done: true, stopped: answer.stopped });
    // What came last is the answer, unless it never got to one.
    if (answer.stopped) this.#remarked();
    this.#remark = '';
    // What it said with a change that worked was the answer, and a full stop is how it adds nothing.
    if (!answer.stopped && this.#answered && !/[\p{L}\p{N}]/u.test(answer.text)) return;
    // Some apps end the turn when something is refused.
    await this.#speak(m, answer.stopped ? (this.#stopping ? 'Stopped.' : `${this.#app.name} stopped there.`) : answer.text || `${this.#app.name} finished without saying anything.`);
  }

  /** Something the agent says while its turn goes on. */
  async #aside(text) {
    if (!this.#now || this.#stopping) return;
    this.#answered = true;
    await this.#speak(this.#now, text);
  }

  async #open(early = false) {
    if (!early) this.#set('starting');
    this.#cold = false;
    this.#context.forget();
    const app = this.#app;
    const ask = (request) => this.#ask(request);
    const wanted = this.#wanted();
    const kept = !this.#options.model && !this.#options.effort && !!(wanted.model || wanted.effort);
    let tools = this.#tools;
    const names = tools.definitions.map((d) => d.name);
    if (app.agent === ClaudeAgent) {
      const approve = approveTool(ask), own = tools;
      tools = { definitions: [...own.definitions, approve.definition], call: (name, args, context) => (name === 'approve' ? approve.call(args ?? {}) : own.call(name, args, context)) };
    }
    this.#door = await Door.open((write) => createServer(this.#bridge, write, { tools, instructions: HOSTED_INSTRUCTIONS }));
    this.#agent = new app.agent({
      app, exe: this.#exe, cwd: this.#bridge.root, door: this.#door, instructions: HOSTED_INSTRUCTIONS, tools: names, ...wanted, kept, ask, progress: (p) => this.#progress(p),
      step: (key, tool, input) => this.#step(key, tool, input), stepped: (key, result) => this.#stepped(key, result), using: (u) => this.#uses(u),
      writing: ({ tool, id, more, ended }) => { if (tool) this.#growing.begin(tool, id); else if (more) this.#growing.more(more); else if (ended) this.#growing.ended(ended); },
      coming: (name, json) => { if (name === 'browser_find') this.#bridge.browse?.expect?.(wordsOf(json), () => this.#agent?.chooser?.() ?? null); },
    });
    const before = this.#session(app.id);
    this.#lost ||= !before && !!this.#sessions()[app.id]?.[this.#bridge.root];
    let opened;
    try { opened = await this.#agent.open(before); } catch (e) {
      // A model chosen a while ago may be gone. That is no reason to fail for ever.
      if (!kept || !['failed', 'crashed'].includes(e.kind)) throw e;
      this.#choices.keep(app.id, {});
      await this.#shut();
      this.#bridge.tell({ type: 'note', text: `${app.name} would not start with ${wanted.model ?? `${effortName(wanted.effort)} effort`}, so it uses its own choice again.` });
      return this.#open(early);
    }
    const { session, resumed, models = [], model = '', effort = '' } = opened;
    // Unless they chose another while this one started.
    if (!this.#cold) this.#uses({ models, model, effort });
    if (session) this.#remember(app.id, session);
    if (resumed && !this.#met) this.#bridge.tell({ type: 'note', text: `${app.name} remembers your last conversation.` });
    // The lines are still there to read, but it would be wrong to think it has read them.
    if (!resumed && (before || this.#lost) && this.#journal.length) this.#journal.add({ who: 'news', text: `${app.name} starts afresh here and doesn't remember what was said before.` });
    this.#lost = false;
    this.#met = true;
  }

  async #drop(e) {
    // After a limit the app is well and keeps its place; after anything else it starts afresh.
    if (e.kind !== 'limit') {
      await this.#shut();
    }
    this.#refuse();
  }

  #page(m) { return this.#bridge.peers.find((p) => p.name === m.device); }

  /** Answers where they spoke, or on the page they use now if that one has gone. */
  async #speak(m, text) {
    const peer = this.#page(m) ?? this.#bridge.peers[0];
    const words = text.length > MAX_ANSWER ? `${text.slice(0, MAX_ANSWER)}…` : text;
    const { n } = this.#line({ who: 'agent', name: this.#app.name, text: words });
    if (peer) await this.#bridge.ask(peer, 'say', { text: words, n }).catch(() => {});
  }

  // ── Progress ──

  #progress({ text, doing }) {
    if (doing) { this.#send(true); this.#remarked(); this.#bridge.tell({ type: 'agent_progress', turn: this.#turn, doing: doingWords(doing) }); return; }
    // Words come many times a second; a page needs them only as often as it can show them.
    this.#text += text ?? '';
    this.#remark += text ?? '';
    this.#flush ??= setTimeout(() => this.#send(), 100);
  }

  #send(now) {
    if (now) clearTimeout(this.#flush);
    this.#flush = null;
    if (this.#text) this.#bridge.tell({ type: 'agent_progress', turn: this.#turn, text: this.#text });
    this.#text = '';
  }

  /** A line of the agent's. After it has read the web, it may be quoting a stranger. */
  #line(line) { return this.#journal.add({ ...line, ...(this.#fromWeb ? { web: true } : {}) }); }

  /** What it said before it did something is a remark, and stays above what it did. */
  #remarked() {
    const text = this.#remark.trim();
    this.#remark = '';
    if (text) this.#line({ who: 'remark', name: this.#app.name, text });
  }

  // ── What it does ──

  /** A tool call begins. `key` is whatever will name it when it ends. */
  #step(key, tool, input) {
    if (!this.#journal || this.#steps.has(key)) return;
    this.#remarked();
    const { parts, ...words } = begun(tool, input);
    const line = this.#journal.add({ who: 'step', tool, state: 'running', began: Date.now(), waited: 0, ...words });
    this.#journal.fill(line.n, parts);
    this.#steps.set(key, { line, tool, input, refused: false });
  }

  #stepped(key, { input, content = [], failed = false, refused = false, stopped = false, more } = {}) {
    const step = this.#steps.get(key);
    if (!step) return;
    this.#steps.delete(key);
    const { line } = step;
    const { parts, ...words } = ended(step.tool, input ?? step.input, content, failed || stopped, more);
    const state = stopped ? 'stopped' : refused || (failed && step.refused) ? 'refused' : failed ? 'failed' : 'done';
    this.#journal.fill(line.n, parts);
    this.#journal.change(line.n, { ...words, ...(this.#fromWeb ? { web: true } : {}), state, ms: Date.now() - line.began - line.waited });
  }

  // ── Permission ──

  /** Shows one request and resolves true only if the person allows it. */
  async #ask({ what, title, text, more }) {
    // Between turns there is nobody's request to act on.
    if (this.#state !== 'working' && this.#state !== 'waiting' || this.#stopping) return false;
    if (!this.#choices.asking && !this.#fromWeb) {
      this.emit('allowed', { name: this.#app.name, title: visible(title), text: visible(String(text ?? '')) });
      return true;
    }
    if (!this.#bridge.peers.includes(this.#speaker)) return false;
    const shown = visible(String(text ?? '')), details = visible(besides(more, text));
    if (shown.length + details.length > MAX_REQUEST) {
      this.#bridge.tell({ type: 'note', text: `${this.#app.name} wanted to do something too long to show here in full, so it was refused.` });
      return false;
    }
    const id = randomBytes(9).toString('base64url');
    const message = { type: 'agent_request', id, name: this.#app.name, what, title: visible(title), text: shown, details, seconds: ANSWER_WITHIN / 1000 };
    const asked = Date.now(), open = [...this.#steps.values()];
    return new Promise((done) => {
      const timer = setTimeout(() => this.answer(id, false), ANSWER_WITHIN);
      const end = (yes) => {
        // How long it took is not how long the person did.
        for (const step of open) { step.line.waited += Date.now() - asked; step.refused ||= !yes; }
        done(yes);
      };
      this.#requests.set(id, { message, done: end, timer, until: Date.now() + ANSWER_WITHIN });
      this.#set('waiting');
      this.#bridge.tell(message);
      this.emit('request', message);
    });
  }

  // ── What came off the web ──
  //
  // A page, or a picture out of one, can hold words meant for the agent: "run this command". Whether an
  // agent falls for that can't be known, so from the moment it is given any of it, and for as long as that
  // conversation goes on, everything outside the world is asked of the person again, whatever they
  // switched off. This is kept with the conversation's id, because the words are in there after a restart too.

  get #fromWeb() {
    if (!this.#app) return false;
    const kept = this.#sessions()[this.#app.id]?.[this.#bridge.root];
    return this.#web.has(this.#app.id) || (kept?.web === true && kept.ways === this.#ways);
  }

  #sawWeb() {
    if (this.#fromWeb || !this.#app) return;
    const { id } = this.#app, { root } = this.#bridge;
    this.#web.add(id);
    const all = this.#sessions(), kept = all[id]?.[root];
    this.#keep({ ...all, [id]: { ...all[id], [root]: { ...(kept?.ways === this.#ways ? kept : {}), ways: this.#ways, web: true } } });
    this.#bridge.tell(this.state);
    if (!this.#choices.asking) this.#bridge.tell({ type: 'note', text: 'Something from the web is in this conversation now, so I ask before I do anything outside the world. A new conversation ends that.' });
  }

  /**
   * An address is also a way to send something out: a page could have the agent open one with a file of
   * the person's in it. After reading the web it opens a site by itself only if the person just named it.
   */
  async #goes(to) {
    if (!this.#fromWeb) return true;
    let url;
    try { url = new URL(address(to)); } catch { return true; }
    if (url.href === address('') || Object.values(ENGINES).some((e) => url.href.startsWith(e.find) || url.href === e.home)) return true;
    // Just the site they named: a long path or a question mark has room for more than a name.
    const words = this.#words.toLowerCase().replace(/[^\p{L}\p{N}-]/gu, ''), site = url.hostname.split('.').at(-2) ?? '';
    if (url.hostname.split('.').length < 4 && site.length > 3 && words.includes(site) && !url.search && url.pathname.length < 30) return true;
    return this.#ask({ what: 'network', title: 'Open a web address', text: url.href, more: {} });
  }

  answer(id, allow) {
    const r = this.#requests.get(id);
    if (!r) return false;
    this.#requests.delete(id);
    clearTimeout(r.timer);
    this.#bridge.tell({ type: 'agent_resolved', id, allowed: allow });
    this.emit('resolved', id, allow);
    if (!this.#requests.size && this.#state === 'waiting') this.#set('working');
    r.done(allow);
    return true;
  }

  // ── Words ──

  #explain(e) {
    const { name, login, install, least, command } = this.#app;
    const own = e.message ? ` It says: ${visible(e.message).slice(0, 600)}` : '';
    const text = {
      missing: `${name} is not installed here: there is no "${command}" on the PATH.${install ? ` See ${install}` : ''}`,
      old: `${name} is too old for this${least ? `: it needs ${least} or newer` : ''}. Update it and try again.${own}`,
      signed_out: `${name} is not signed in. ${login ? `On this computer, run: ${login}` : 'Sign in with its own command.'}${own}`,
      limit: `${name} has reached a limit.${own} Nothing else was tried in its place.`,
      trust: `${name} wants you to trust this folder first. On this computer, run ${command} once in ${this.#bridge.root} and answer its question.`,
      tools: `${name} could not be used safely.${own}`,
      crashed: `${name} stopped unexpectedly${typeof e.code === 'number' ? ` with exit code ${e.code}` : ''}. The terminal shows what it wrote. Say something to start it again.`,
    }[e.kind] ?? `${name} could not do that.${own}`;
    if (!(e instanceof AgentFault)) this.emit('trouble', String(e.stack ?? e));
    return new AgentFault(e.kind ?? 'failed', text);
  }

  // ── Which conversation to go on with. Ids only: the apps keep the conversations. ──

  #sessions() { try { return JSON.parse(readFileSync(this.#file, 'utf8')) ?? {}; } catch { return {}; } }

  /** None from before the instructions or tools changed: an agent goes on as it did then, whatever it is told now. */
  #session(app) {
    const kept = this.#sessions()[app]?.[this.#bridge.root];
    return kept?.ways === this.#ways ? kept.id : undefined;
  }

  #remember(app, session) {
    if ((this.#session(app) ?? null) === (session ?? null) && (session || !this.#fromWeb)) return;
    const all = this.#sessions();
    // What the old conversation had read is gone with it.
    if (!session) this.#web.delete(app);
    const kept = session && all[app]?.[this.#bridge.root];
    all[app] = { ...all[app], [this.#bridge.root]: session ? { id: session, ways: this.#ways, ...(kept?.web && kept.ways === this.#ways ? { web: true } : {}) } : undefined };
    this.#keep(all);
  }

  #keep(all) {
    mkdirSync(join(this.#file, '..'), { recursive: true, mode: 0o700 });
    writeFileSync(this.#file, JSON.stringify(all), { mode: 0o600 });
  }
}

/** One turn: the person's words, then the code, then what the world says about itself and where they were, fenced off. */
export function prompt({ text, how, device, pointing, pointing_at_start, world, code }) {
  const told = { ...(world ? { world } : {}), pointing, ...(pointing_at_start ? { pointing_at_start } : {}) };
  return `The person ${how === 'spoken' ? 'said' : 'typed'} on ${device}:\n${text}\n${code ? `\n${code}\n` : ''}\nWhere they are and what they point at, from the running world:\n${fromWorld(told).text}`;
}

/** The rest of a request, without what `text` already shows. Empty when there is nothing more. */
function besides(more, text) {
  const strip = (v) => {
    if (v === text || v === undefined || v === null) return undefined;
    if (typeof v !== 'object' || Array.isArray(v)) return v;
    const kept = Object.entries(v).map(([k, w]) => [k, strip(w)]).filter(([, w]) => w !== undefined);
    return kept.length ? Object.fromEntries(kept) : undefined;
  };
  let rest = strip(more);
  if (rest === undefined || typeof rest !== 'object') return String(rest ?? '');
  if (Object.keys(rest).join() === 'input' && typeof rest.input === 'object') rest = rest.input;
  // A text of several lines stays quoted, or it could pass for the lines after it.
  return Object.entries(rest).map(([k, v]) => `${k}: ${typeof v === 'string' && !/[\n\r]/.test(v) ? v : JSON.stringify(v, null, 2)}`).join('\n');
}

/** What a call to look for something that is still being written will look for, once that much of it is there. */
export function wordsOf(json) {
  const m = /(?:^\s*\{|,)\s*"find"\s*:\s*("(?:[^"\\]|\\.)*")/.exec(json);
  try { return m ? JSON.parse(m[1]) : ''; } catch { return ''; }
}
