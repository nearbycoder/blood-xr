// Runs an agent app on this computer, and makes each thing the person says in the world one turn of it.
// Nothing else starts a turn: no timer, no retry, no other app when one hits a limit. An app is opened as
// soon as it is chosen, so that the first answer doesn't wait for it to start.
//
// The person can always speak and is answered at once. While a turn goes on, a second session of the same
// app stands ready; if they say something else, the turn goes on in the background, see jobs.mjs, and the
// second session is the conversation from then on.
import { EventEmitter } from 'node:events';
import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { ENGINES, address } from '../browse/browser.mjs';
import { HOSTED_INSTRUCTIONS, JOB_INSTRUCTIONS, ToolFault, fromWorld } from '../tools.mjs';
import { APPS, inspect } from './apps.mjs';
import { ASKS, Jobs } from './jobs.mjs';
import { Journal } from './journal.mjs';
import { Choices, EFFORTS, NOTHING, effortName, findModel } from './models.mjs';
import { AgentFault } from './process.mjs';
import { Session } from './session.mjs';
import { visible } from './words.mjs';

export { wordsOf } from './session.mjs';

const MAX_QUEUE = 10;
const MAX_REQUEST = 12_000;
const ANSWER_WITHIN = 5 * 60_000;
const MAX_ANSWER = 4000;
/** A turn that has gone on for this long is taken to go on for longer. A younger one gets a moment to end first. */
const LONG = 6000, MOMENT = 1500;
/** After this long a turn may turn out to be a long one, and a second session is made ready. */
const SPARE_AFTER = 1500;
/** Of the conversation, what a session is told that wasn't there. */
const TOLD_LINES = 12, TOLD = 3500;

/**
 * Events, for the terminal: `state`, `model`, `asking`, `allowed` (without a question), `request`, `resolved`, `trouble` (what the app wrote as it failed).
 *
 * To pages it sends `agent_state`, `agent_models`, `agent_progress`, `agent_request`, `agent_resolved`,
 * `agent_lines`, `agent_step` and `agent_jobs`, and it takes
 * `{ type: 'agent', do: 'choose' | 'model' | 'asking' | 'stop' | 'new' | 'answer' | 'lines' | 'open' | 'job' }`. docs/AGENTS-IN-WORLD.md has the fields.
 */
export class Host extends EventEmitter {
  #bridge; #file; #apps; #options; #app = null; #exe = null; #exes = new Map(); #queue = []; #running = null; #turn = 0;
  #requests = new Map(); #state = 'off'; #error = null; #found = null; #choosing = Promise.resolve(); #changing = 0; #stopping = false; #forgetting = false; #closed = false;
  #choices; #using = NOTHING; #cold = false; #warming = false; #met = false; #ways; #web = new Set();
  /** The open question whether to go on without asking after the web was read, and whether they said to ask each time. */
  #standing = null; #each = false;
  #home; #journal = null; #lost = false;
  /** The conversation, and one that stands ready to take its place. */
  #main = null; #waking = null; #single = false; #leaving = null; #left = null; #going = null;
  #jobs; #telling = false;

  constructor(bridge, { home = process.env.BXR_LIVE_HOME ?? join(homedir(), '.blood-xr', 'live'), apps = APPS, model, effort, allowAll, asks = ASKS } = {}) {
    super();
    this.#bridge = bridge;
    this.#home = home;
    this.#file = join(home, 'agents.json');
    this.#apps = apps;
    // Asked for in the terminal, so for the app that was named there and no other.
    this.#options = { model, effort };
    this.#choices = new Choices(home);
    if (allowAll) this.#choices.asking = false;
    const host = this, look = this.#session({ app: {}, instructions: '' });
    this.#ways = hash(HOSTED_INSTRUCTIONS, look.definitions);
    look.close();
    this.#jobs = new Jobs(bridge, home, {
      asks, get app() { return host.#app; }, ways: hash(JOB_INSTRUCTIONS, look.definitions), heard: () => this.#heard(), nameOf: (id) => this.#apps.find((a) => a.id === id)?.name ?? id, ready: (id) => this.#exes.has(id),
      session: ({ app, ...rest }) => this.#session({ ...rest, app: this.#apps.find((a) => a.id === app), exe: this.#exes.get(app) }),
      settings: (id) => this.#choices.of(id), refuse: (session) => this.#refuse(session), news: () => { this.#tellNews(); if (this.#queue.length && this.#main?.busy) this.#makeRoom(); },
      explain: (e, id) => this.#explain(e, this.#apps.find((a) => a.id === id)).message,
    });
    bridge.hosting = true;
    bridge.on('said', (m) => this.#said(m));
    bridge.on('agent', (m, peer) => this.#told(m, peer));
    bridge.on('joined', (peer) => {
      peer.ws.send(JSON.stringify(this.state));
      if (this.#using.models.length) peer.ws.send(JSON.stringify(this.models));
      if (this.#journal) peer.ws.send(JSON.stringify(this.#journal.page()));
      if (this.#jobs.list.length) peer.ws.send(JSON.stringify(this.#jobs.message));
      for (const { message, until } of this.#requests.values()) peer.ws.send(JSON.stringify({ ...message, seconds: Math.max(0, (until - Date.now()) / 1000) }));
      this.#tellNews();
    });
    for (const back of ['opened', 'back']) bridge.on(back, () => this.#tellNews());
    // Whoever spoke can't be asked any more, and silence means no. A job can wait for them to come back.
    bridge.on('left', (peer) => { if (this.#main && peer === this.#main.speaker) this.#refuse(this.#main); });
  }

  /** A session of an app. The person's conversation can hand work over and change the app's settings; a job can't. */
  #session({ app, exe = this.#exe, instructions = HOSTED_INSTRUCTIONS, journal = this.#journal, web = false, job = null }) {
    return new Session({
      bridge: this.#bridge, app, exe, journal, instructions, web, job,
      on: {
        ask: (session, request) => this.#ask(session, request), say: (session, text, tool) => this.#says(session, text, tool), tell: (m) => this.#bridge.tell(m), turn: () => ++this.#turn,
        said: (session) => [...this.#heard(), session.job?.heard ?? ''], goes: (session, to) => this.#goes(session, to), web: (session) => this.#sawWeb(session),
        using: (session, u) => { if (session === this.#main) this.#uses(u); },
        began: (session, id) => { if (session.job) session.job.conversation = id; },
        ...(job ? {} : { settings: (settings) => this.#settings(settings), background: (session) => this.#background(session), hands: () => !this.#single }),
      },
    });
  }

  /** All that the person said in this conversation. */
  #heard() { return this.#journal?.said() ?? []; }

  #background(session) {
    const busy = () => { if (session.job) throw new ToolFault('You are in the background already, and nobody waits for you. Do it yourself.'); };
    return {
      start: ({ title, task }) => {
        busy();
        if (this.#single) throw new ToolFault(`${this.#app.name} can't do two things at once here. Do it yourself, and say that it takes a while.`);
        return this.#jobs.start({ title, task, m: session.message, parent: session, before: this.#tail(session.web) });
      },
      steer: (a) => { busy(); return this.#jobs.steer(a, session); },
    };
  }

  get jobs() { return this.#jobs; }

  get state() {
    return {
      type: 'agent_state', state: this.#state, agent: this.#app?.id ?? null, name: this.#app?.name ?? null, queued: this.#queue.length,
      choices: this.#found ?? [], asks: this.#choices.asking, always: this.#choices.always, web: this.#fromWeb, ...this.#shown(), ...(this.#error ? { error: { kind: this.#error.kind, text: this.#error.message } } : {}),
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
      if (this.#forgetting) { this.#remember(app.id, null); this.#journal?.clear(); this.#each = false; }
      this.#forgetting = false;
      if (this.#app && this.#app !== app) this.#options = {};
      if (this.#app !== app) { this.#using = NOTHING; this.#single = false; this.#turnTo(app); }
      this.#app = app;
      this.#met = false;
      this.#set('starting');
      try {
        const { exe, old, version, signedIn } = await inspect(app);
        if (!exe) throw new AgentFault('missing', '');
        if (old) throw new AgentFault('old', `It is version ${version}.`);
        if (signedIn === false) throw new AgentFault('signed_out', '');
        this.#exe = exe;
        this.#exes.set(app.id, exe);
        this.#cold = true;
        this.#set('ready');
        this.#jobs.resume(app.id);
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
    await Promise.all([this.#shut(), this.#dismiss()]);
    this.#exe = null;
  }

  async close() {
    this.#closed = true;
    this.stop();
    await Promise.all([this.#leave(), this.#jobs.close()]);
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
    else if (m.do === 'asking' && typeof m.on === 'boolean') this.asking(m.on, m.always);
    else if (m.do === 'new') this.forget().catch(() => {});
    else if (m.do === 'answer') this.answer(m.id, m.allow === true);
    else if (m.do === 'job' && ['stop', 'undo', 'put'].includes(m.what)) this.#jobs.steer({ job: m.job, do: m.what }).catch((e) => peer?.ws.send(JSON.stringify({ type: 'note', text: e.message })));
    else if (!peer) return;
    else {
      // The conversation's own lines, or those of a job.
      const job = m.job === undefined ? null : this.#jobs.list.find((j) => j.id === m.job), journal = m.job === undefined ? this.#journal : job?.journal;
      const send = (message) => peer.ws.send(JSON.stringify({ ...message, ...(job ? { job: job.id } : {}) }));
      if (!journal) return;
      if (m.do === 'lines' && (Number.isInteger(m.before) || job)) send(journal.page(m.before ?? undefined));
      else if (m.do === 'open' && Number.isInteger(m.n)) send(journal.open(m.n, m.part, m.from));
    }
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

  /**
   * Whether each thing the app wants to do is put to the person first. Off, everything is allowed as it
   * comes, and what is waiting now too. `always` says whether that goes for what has read the web as well;
   * left out, it stays as it was. Only a page of the person's or their answer leads here with it.
   */
  asking(on, always) {
    this.#choices.asking = on;
    if (on) this.#choices.always = false; else if (typeof always === 'boolean') this.#choices.always = always;
    this.#each = false;
    const { always: all } = this.#choices;
    for (const [id, r] of [...this.#requests]) {
      if (r.standing) { if (on || all) this.#resolve(id, !on); } else if (!on && (all || !r.session.web)) this.#resolve(id, true);
    }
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
    if (!this.#main) return;
    this.#refuse(this.#main);
    this.#main.stop();
  }

  #refuse(session) { for (const [id, r] of [...this.#requests]) if (r.session === session) this.#resolve(id, false); }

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
    if (this.#main?.busy) this.#makeRoom(); else this.#begin();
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
    this.#running = (this.#queue.length ? this.#work() : this.#warm()).finally(() => { this.#running = null; this.#begin(); this.#tellNews(); });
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
    const main = this.#main;
    this.#main = null;
    await main?.close();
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
          this.#exes.set(this.#app.id, exe);
        }
        if (this.#cold) await this.#shut();
        if (!this.#main) await this.#open();
        await this.#one(m);
        if (!this.#queue.length) this.#set('ready');
      } catch (e) {
        this.#queue.length = 0;
        await this.#drop(e);
        const error = this.#explain(e);
        this.#set('failed', error);
        await this.#speak(m, error.message);
      }
    }
  }

  async #one(m, again = false) {
    if (this.#stopping) return this.#speak(m, 'Stopped.');
    const session = this.#main;
    session.speaker = this.#page(m) ?? null;
    this.#set('working');
    const moved = new Promise((done) => { this.#left = done; });
    const turn = session.turn(m, async () => {
      const known = await session.about(m), background = this.#jobs.about(!session.met);
      const before = session.before;
      session.before = '';
      session.met = true;
      return prompt({ ...m, ...known, background, before });
    });
    this.#going = turn;
    // Something may have been said while the app was still starting.
    if (this.#queue.length) this.#makeRoom();
    const early = setTimeout(() => { this.#wake().catch(() => {}); }, SPARE_AFTER);
    let answer;
    try { answer = await Promise.race([turn, moved]); } catch (e) {
      if (e.kind !== 'gone' || again) throw e;
      // The conversation it was to go on with no longer exists, so nothing was sent to a model yet.
      this.#remember(this.#app.id, null);
      this.#lost = true;
      await this.#drop(e);
      await this.#open();
      return this.#one(m, true);
    } finally {
      clearTimeout(early);
      clearTimeout(this.#leaving);
      this.#leaving = this.#left = this.#going = null;
    }
    // It goes on in the background, and whoever waits is next.
    if (!answer) return;
    if (answer.session) this.#remember(this.#app.id, answer.session);
    // What it said with a change that worked was the answer, and a full stop is how it adds nothing.
    if (!answer.stopped && answer.answered && !/[\p{L}\p{N}]/u.test(answer.text)) return;
    // Some apps end the turn when something is refused.
    await this.#speak(m, answer.stopped ? (this.#stopping ? 'Stopped.' : `${this.#app.name} stopped there.`) : answer.text || `${this.#app.name} finished without saying anything.`);
  }

  async #open(early = false) {
    if (!early) this.#set('starting');
    this.#cold = false;
    const app = this.#app, wanted = this.#wanted();
    const kept = !this.#options.model && !this.#options.effort && !!(wanted.model || wanted.effort);
    const session = this.#main = this.#session({ app, web: this.#fromWeb });
    const before = this.#conversation(app.id);
    this.#lost ||= !before && !!this.#sessions()[app.id]?.[this.#bridge.root];
    let opened;
    try { opened = await session.open(before, { ...wanted, kept }); } catch (e) {
      // A model chosen a while ago may be gone. That is no reason to fail for ever.
      if (!kept || !['failed', 'crashed'].includes(e.kind)) throw e;
      this.#choices.keep(app.id, {});
      await this.#shut();
      this.#bridge.tell({ type: 'note', text: `${app.name} would not start with ${wanted.model ?? `${effortName(wanted.effort)} effort`}, so it uses its own choice again.` });
      return this.#open(early);
    }
    const { session: id, resumed, models = [], model = '', effort = '' } = opened;
    // Unless they chose another while this one started.
    if (!this.#cold) this.#uses({ models, model, effort });
    if (id) this.#remember(app.id, id);
    if (resumed && !this.#met) this.#bridge.tell({ type: 'note', text: `${app.name} remembers your last conversation.` });
    // The lines are still there to read, but it would be wrong to think it has read them.
    if (!resumed && (before || this.#lost) && this.#journal.length) this.#journal.add({ who: 'news', text: `${app.name} starts afresh here and doesn't remember what was said before.` });
    this.#lost = false;
    this.#met = true;
  }

  async #drop(e) {
    const main = this.#main;
    // After a limit the app is well and keeps its place; after anything else it starts afresh.
    if (e.kind !== 'limit') await this.#shut();
    if (main) this.#refuse(main);
  }

  // ── A second session, so that nobody waits ──

  /** Makes one ready, unless there is one. Resolves to it, or to null where the app can't have two. */
  #wake() {
    const wanted = this.#wanted(), key = JSON.stringify([this.#app?.id, wanted.model, wanted.effort]);
    if (this.#waking?.key === key) return this.#waking.session;
    if (this.#single || this.#closed || this.#changing || !this.#exe) return Promise.resolve(null);
    const app = this.#app, waking = { key };
    waking.session = this.#dismiss().then(async () => {
      const session = this.#session({ app });
      try { await session.open(undefined, { ...wanted, kept: true }); } catch (e) {
        await session.close();
        if (this.#waking === waking) this.#waking = null;
        // It may only be that a limit was reached, and then the next thing said finds out.
        if (this.#app === app && !this.#closed && !['limit', 'signed_out'].includes(e.kind)) this.#single = true;
        return null;
      }
      return session;
    });
    this.#waking = waking;
    return waking.session;
  }

  async #dismiss() {
    const waking = this.#waking;
    this.#waking = null;
    await (await waking?.session)?.close();
  }

  /** Something was said while a turn goes on. It ends in a moment, or it goes on without them. */
  #makeRoom() {
    if (this.#leaving) return;
    const wait = Math.max(0, Math.min(MOMENT, LONG - (Date.now() - this.#main.since)));
    this.#leaving = setTimeout(() => this.#moveOn(this.#main).catch(() => {}).finally(() => { this.#leaving = null; }), wait);
  }

  async #moveOn(session) {
    const still = () => session.busy && session === this.#main && this.#left && this.#queue.length > 0 && !this.#stopping && !this.#changing && !this.#closed;
    if (!still()) return;
    if (!this.#jobs.room) return this.#bridge.tell({ type: 'note', text: 'Three things are going on already, so that waits until one of them is finished.' });
    const next = await this.#wake();
    if (!still()) return;
    if (!next) {
      if (this.#single) this.#bridge.tell({ type: 'note', text: `${this.#app.name} can't do two things at once here, so that waits until this is finished.` });
      return;
    }
    this.#waking = null;
    next.before = this.#tail(session.web);
    this.#journal.add({ who: 'news', text: `That goes on in the background: ${session.words.slice(0, 200)}` });
    this.#jobs.adopt(session, this.#going);
    this.#main = next;
    next.journal = this.#journal;
    this.#remember(this.#app.id, null);
    // What it is told of the conversation may quote what came off the web.
    if (session.web) next.taint();
    this.#left(null);
  }

  /**
   * The last things said, for a session that wasn't there. Among them is what a job had to say, which may have read
   * the web when this conversation hasn't. Then its words are left out.
   */
  #tail(web, waiting = this.#queue.length) {
    const out = [];
    let left = TOLD;
    // What waits for its turn was said already, and isn't what came before.
    const lines = this.#journal.spoken(TOLD_LINES + waiting);
    for (const l of (waiting ? lines.slice(0, -waiting) : lines).toReversed()) {
      const row = `${l.who === 'you' ? 'The person' : 'You'}: ${l.web && !web ? '(something that may quote a web page)' : l.text.slice(0, 800)}`;
      if ((left -= row.length) < 0) break;
      out.unshift(row);
    }
    return out.join('\n');
  }

  // ── Speaking ──

  /** What an agent says with a change that worked. From the background it waits for a quiet moment. */
  async #says(session, text, tool) {
    const { job } = session;
    if (!job) return this.#speak(session.message, text);
    session.line({ who: 'agent', name: session.app.name, text });
    // It asked for nobody's attention when it was handed over. What moved here is still the answer to something they said.
    // And what it shows on the way is there to be seen now.
    if (job.moved || tool === 'show') job.says(text, ['source_write', 'rebuild', 'model_keep'].includes(tool));
    this.#tellNews();
  }

  /** Tells what has finished in the background, when nobody is speaking and somebody is there, in that world, to hear it. */
  async #tellNews() {
    if (this.#telling || this.#closed) return;
    this.#telling = true;
    try {
      while (!this.#running && !this.#queue.length && this.#bridge.peers.length && !this.#closed) {
        let job, peer;
        for (const one of this.#jobs.notices) {
          const there = this.#bridge.peers.filter((p) => one.at(p)).sort((a, b) => (b.name === one.device) - (a.name === one.device));
          for (const p of there) if (await this.#awake(p)) { job = one; peer = p; break; }
          if (job) break;
        }
        // They come back to it: `joined`, `opened` and `back` all lead here.
        if (!job || this.#running || this.#queue.length) return;
        const text = job.notice;
        this.#jobs.heard(job);
        await this.#speak({ device: peer.name }, text, job.web);
      }
    } finally { this.#telling = false; }
  }

  /** A headset that lies on the table and a hidden tab are connected, but nobody hears what is said there. */
  async #awake(peer) { try { return (await this.#bridge.ask(peer, 'here', {}, 3000))?.here !== false; } catch { return false; } }

  /** Resolves true when somebody is there to be asked, and false when `session` no longer needs to know. */
  async #somebody(session) {
    while (session.busy && !session.stopping && !this.#closed) {
      for (const p of this.#bridge.peers) if (await this.#awake(p)) return true;
      await new Promise((done) => {
        const over = () => { clearInterval(timer); for (const e of ['joined', 'opened', 'back']) this.#bridge.off(e, over); done(); };
        const timer = setInterval(() => { if (!session.busy || session.stopping || this.#closed) over(); }, 500);
        for (const e of ['joined', 'opened', 'back']) this.#bridge.on(e, over);
      });
    }
    return false;
  }

  #page(m) { return this.#bridge.peers.find((p) => p.name === m.device); }

  /** Answers where they spoke, or on the page they use now if that one has gone. */
  async #speak(m, text, web = this.#fromWeb) {
    const peer = this.#page(m) ?? this.#bridge.peers[0];
    const words = text.length > MAX_ANSWER ? `${text.slice(0, MAX_ANSWER)}…` : text;
    const { n } = this.#journal.add({ who: 'agent', name: this.#app.name, text: words, ...(web ? { web: true } : {}) });
    if (peer) await this.#bridge.ask(peer, 'say', { text: words, n }).catch(() => {});
  }

  // ── Permission ──

  /** Shows one request and resolves true only if the person allows it. */
  async #ask(session, { what, title, text, more }) {
    const { job } = session;
    // Between turns there is nobody's request to act on.
    if (!session.busy || session.stopping) return false;
    // The setting is theirs, but it may be from before anything had been read. So it is put to them once.
    while (!this.#settled(session)) if (await (this.#standing ??= this.#stand(session)) === 'late' || !session.busy || session.stopping) return false;
    if (this.#free(session)) {
      this.emit('allowed', { name: session.app.name, title: visible(title), text: visible(String(text ?? '')) });
      return true;
    }
    if (job) { if (!(await this.#somebody(session))) return false; } else if (!this.#bridge.peers.includes(session.speaker)) return false;
    const shown = visible(String(text ?? '')), details = visible(besides(more, text));
    if (shown.length + details.length > MAX_REQUEST) {
      this.#bridge.tell({ type: 'note', text: `${session.app.name} wanted to do something too long to show here in full, so it was refused.` });
      return false;
    }
    return (await this.#put(session, { name: job ? `${session.app.name}, in the background` : session.app.name, what, title: visible(title), text: shown, details })) === true;
  }

  #free(session) { return !this.#choices.asking && (!session.web || this.#choices.always); }
  #settled(session) { return this.#choices.asking || this.#each || this.#free(session); }

  /**
   * Asks whether "approve everything" goes for what has read the web too. The words are ours, with
   * nothing in them from the agent. Every session that needs to know waits for the one answer.
   * Resolves to 'late' when nobody answered.
   */
  async #stand(session) {
    try {
      const there = session.job ? await this.#somebody(session) : this.#bridge.peers.includes(session.speaker);
      if (!there) return 'late';
      if (this.#settled(session)) return null;
      const { name } = session.app;
      const answer = await this.#put(session, {
        name: 'Blood XR', what: 'standing', title: 'keep approving everything?', yes: 'Approve everything', no: 'Ask each time', details: '',
        text: `${name} has read something from the web. A page can hide orders in it, such as to run a command or to send your files somewhere, and an agent may obey them.\n\nWith "Approve everything" nothing asks you again, also after reading the web, until you change it under Commands.`,
      }, true);
      if (answer === true) { if (!this.#choices.always) this.asking(false, true); } else if (answer === false) this.#each = true;
      return answer;
    } finally { this.#standing = null; }
  }

  /** Puts something to the person. Resolves to their answer, 'late' when there was none in time, and null when it no longer matters. */
  #put(session, question, standing = false) {
    const { job } = session, id = randomBytes(9).toString('base64url');
    const message = { type: 'agent_request', id, ...(job ? { job: job.id } : {}), ...question, seconds: ANSWER_WITHIN / 1000 };
    const over = session.waits();
    return new Promise((done) => {
      const timer = setTimeout(() => this.#resolve(id, false, 'late'), ANSWER_WITHIN);
      this.#requests.set(id, { message, session, standing, done: (yes, how) => { over(standing ? how !== 'late' : yes); done(how); }, timer, until: Date.now() + ANSWER_WITHIN });
      if (session === this.#main) this.#set('waiting');
      this.#bridge.tell(message);
      this.emit('request', message);
    });
  }

  // ── What came off the web ──
  //
  // A page, or a picture out of one, can hold words meant for the agent: "run this command". Whether an
  // agent falls for that can't be known, so from the moment it is given any of it, and for as long as that
  // conversation goes on, everything outside the world is asked of the person again, unless they said that
  // it needn't be after reading the web either. The first time, they are asked just that. The mark is kept with the conversation's id, because the words are in there after a restart too.

  get #fromWeb() {
    if (!this.#app) return false;
    const kept = this.#sessions()[this.#app.id]?.[this.#bridge.root];
    return this.#web.has(this.#app.id) || (kept?.web === true && kept.ways === this.#ways);
  }

  #sawWeb(session) {
    // A job keeps it to itself; what it has to say about it stays marked.
    if (session.job) session.job.web = true;
    if (session !== this.#main || this.#fromWeb || !this.#app) return;
    const { id } = this.#app, { root } = this.#bridge;
    this.#web.add(id);
    const all = this.#sessions(), kept = all[id]?.[root];
    this.#keep({ ...all, [id]: { ...all[id], [root]: { ...(kept?.ways === this.#ways ? kept : {}), ways: this.#ways, web: true } } });
    this.#bridge.tell(this.state);
    if (!this.#settled(session)) this.#bridge.tell({ type: 'note', text: 'Something from the web is in this conversation now. Before I do anything outside the world, I ask you once whether to go on without asking.' });
  }

  /**
   * An address is also a way to send something out: a page could have the agent open one with a file of
   * the person's in it. After reading the web it opens a site by itself only if the person just named it.
   */
  async #goes(session, to) {
    if (!session.web) return true;
    let url;
    try { url = new URL(address(to)); } catch { return true; }
    if (url.href === address('') || Object.values(ENGINES).some((e) => url.href.startsWith(e.find) || url.href === e.home)) return true;
    // Just the site they named: a long path or a question mark has room for more than a name.
    const words = session.words.toLowerCase().replace(/[^\p{L}\p{N}-]/gu, ''), site = url.hostname.split('.').at(-2) ?? '';
    if (url.hostname.split('.').length < 4 && site.length > 3 && words.includes(site) && !url.search && url.pathname.length < 30) return true;
    return this.#ask(session, { what: 'network', title: 'Open a web address', text: url.href, more: {} });
  }

  /** The person's own answer. */
  answer(id, allow) { return this.#resolve(id, allow, allow); }

  /** `how` is what came of it: without one, nobody decided anything. */
  #resolve(id, allow, how = allow || null) {
    const r = this.#requests.get(id);
    if (!r) return false;
    this.#requests.delete(id);
    clearTimeout(r.timer);
    this.#bridge.tell({ type: 'agent_resolved', id, allowed: allow });
    this.emit('resolved', id, allow);
    if (this.#state === 'waiting' && ![...this.#requests.values()].some((q) => q.session === this.#main)) this.#set('working');
    r.done(allow, how);
    return true;
  }

  // ── Words ──

  #explain(e, app = this.#app) {
    if (e.errors) this.emit('trouble', e.errors);
    const { name, login, install, least, command } = app;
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
  #conversation(app) {
    const kept = this.#sessions()[app]?.[this.#bridge.root];
    return kept?.ways === this.#ways ? kept.id : undefined;
  }

  #remember(app, session) {
    if ((this.#conversation(app) ?? null) === (session ?? null) && (session || !this.#fromWeb)) return;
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

const hash = (...parts) => { const h = createHash('sha256'); for (const p of parts) h.update(typeof p === 'string' ? p : JSON.stringify(p)); return h.digest('hex').slice(0, 12); };

/** One turn: the person's words, then the code, then what the world says about itself and where they were, fenced off. */
export function prompt({ text, how, device, pointing, pointing_at_start, world, code, background = [], before = '' }) {
  const told = { ...(world ? { world } : {}), pointing, ...(pointing_at_start ? { pointing_at_start } : {}) };
  return `The person ${how === 'spoken' ? 'said' : 'typed'} on ${device}:\n${text}\n${before ? `\nThe conversation before this, which was yours too:\n${before}\n` : ''}${code ? `\n${code}\n` : ''}${background.length ? `\nWhat goes on in the background, or has ended since you last heard of it, for background_job:\n${JSON.stringify(background)}\n` : ''}\nWhere they are and what they point at, from the running world:\n${fromWorld(told).text}`;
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
