// Work that goes on beside the conversation, so that the person never waits for it. Each job is a session
// of the agent app of its own, and changes files in a copy of the project. When it is finished, what it
// changed is merged with whatever changed meanwhile, compiled there, and only then put into the project
// and the running world. When the merge or the build fails, that goes back to the job, which sees to it.
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { folderOf } from '../../build.mjs';
import { Builder } from '../builder.mjs';
import { Copy, CopyFault } from '../copy.mjs';
import { experiences } from '../files.mjs';
import { JOB_INSTRUCTIONS, ToolFault, fromWorld } from '../tools.mjs';
import { OwnFault } from '../own.mjs';
import { Journal } from './journal.mjs';
import { visible } from './words.mjs';

/** How many work at once, and how many of those may be handed over: so there is always room for one that the person walked away from. */
const MOST = 3, HANDED = 2;
/** How often a job may be sent back to see to a merge or a build. */
const ROUNDS = 4;
/** Finished ones that are remembered, and can be taken back. */
const KEPT = 8;
/** The world whose code a file of the project is, or undefined. */
const worldOf = (file) => /^(?:demos|worlds)\/([^/]+)\//.exec(file)?.[1];
const LIVE = ['waiting', 'working', 'joining'];
const WORDS = { waiting: 'Waiting for its turn', joining: 'Putting it into the world' };

export class JobFault extends Error {}

const clip = (text, n) => { const s = visible(String(text ?? '')).replace(/\s+/g, ' ').trim(); return s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s; };
/** Its first sentence, for a list or for the ear. */
const sentence = (text, n = 140) => clip(/^[^]*?[.!?](?=\s|$)/.exec(String(text ?? '').trim())?.[0] ?? text, n);

class Job {
  #jobs;
  session = null; copy = null; builder = null; journal = null; stopping = false; late = [];

  constructor(jobs, kept) {
    this.#jobs = jobs;
    Object.assign(this, { state: 'waiting', files: [], note: '', result: '', notice: '', said: '', told: false, web: false, ended: null }, kept);
  }

  get live() { return LIVE.includes(this.state); }

  /** It was asked for in one world. Somewhere else the same edit would hit something else. */
  here(peer) {
    if ((peer.world?.id ?? null) === this.world && (this.world || peer.experience === this.experience)) return;
    throw new ToolFault('The person is in another world now, so nothing was done there. Go on with what you can do in the files, and end your turn when that is done.');
  }

  changed() { this.#jobs.changed(); }
  remarked(text) { this.note = sentence(text); this.changed(); }

  /** What it said with a change. One to the files is there only when the job is finished. */
  says(text, later) { if (later) this.said = text; else this.notice = [this.notice, text].filter(Boolean).join(' '); }

  set(state) {
    this.state = state;
    if (!this.live) this.ended = Date.now();
    this.#jobs.changed(true);
  }

  /** For the pages. */
  row(ahead = 0) {
    const doing = WORDS[this.state] ?? (this.note || this.session?.doing || 'Thinking');
    return {
      id: this.id, title: this.title, state: this.state, ms: (this.ended ?? Date.now()) - this.began, ...(this.live ? { doing } : { result: this.result, files: this.files.length, undo: this.state === 'done' && this.files.length > 0 }),
      ...(ahead ? { ahead } : {}), ...(this.web ? { web: true } : {}),
    };
  }

  /** For the agent they talk to. What one that has read the web wrote stays out of it. */
  about(news) {
    const minutes = Number((((this.ended ?? Date.now()) - this.began) / 60_000).toFixed(1));
    return { job: this.id, ...(this.web ? {} : { title: this.title }), they_said: clip(this.words, 200), state: this.state, minutes, ...(this.web ? {} : this.live ? { doing: this.row().doing } : news && this.result ? { result: this.result } : {}) };
  }

  /** What outlives this process. */
  get kept() {
    const { id, title, words, task, message, device, experience, world, gave, app, state, files, result, notice, began, ended, web, conversation, ways, moved } = this;
    return { id, title, words, task, message, device, experience, world, gave, app, state, files, result, notice, began, ended, web, conversation, ways, moved };
  }
}

export class Jobs {
  #bridge; #host; #home; #jobs = []; #next = 1; #joining = Promise.resolve(); #soon = null; #closed = false;

  /**
   * `host` has: `app`, `nameOf(app)`, `ready(app)`, `session(options)` for a new one, `settings(app)` to open it with, `refuse(session)`, `explain(e, app)`,
   * `news()` when there is something to say to the person, and `ways`, which changes with what jobs are told.
   */
  constructor(bridge, home, host) {
    this.#bridge = bridge;
    this.#host = host;
    this.#home = join(home, 'jobs', createHash('sha256').update(bridge.root).digest('hex').slice(0, 16));
    this.#load();
  }

  get list() { return this.#jobs; }
  get running() { return this.#jobs.filter((j) => j.state === 'working' || j.state === 'joining'); }
  /** Whether the turn that runs now can go on in the background. */
  get room() { return this.running.length < MOST; }

  get message() {
    let ahead = 0;
    return { type: 'agent_jobs', jobs: this.#jobs.map((j) => j.row(j.state === 'waiting' ? ++ahead : 0)) };
  }

  /** Tells the pages, at once when a job starts or ends, and otherwise no more than twice a second. */
  changed(now = false) {
    if (now) { clearTimeout(this.#soon); this.#soon = null; this.#bridge.tell(this.message); this.#save(); return; }
    this.#soon ??= setTimeout(() => { this.#soon = null; this.#bridge.tell(this.message); }, 500);
  }

  // ── Beginning ──

  /** Hands over `task`. `m` is what the person said, and `parent` the session that hands it over. */
  start({ title, task, m, parent, before }) {
    const job = this.#add({ title: clip(title, 60), task, words: m.text, m, web: parent.web, before });
    this.#fill();
    return job.state === 'waiting' ? { job: job.id, waiting: `It begins when one of the ${this.running.length} that are going on is finished.` } : { job: job.id, started: job.title };
  }

  #add({ title, task = '', words, m, web, before = '', moved = false }) {
    const peer = this.#bridge.peers.find((p) => p.name === m.device);
    const job = new Job(this, {
      id: `job${this.#next++}`, title, task, words, message: m, before, device: m.device, web, moved, began: Date.now(), ways: this.#host.ways,
      experience: peer ? this.#bridge.codeOf(peer) : this.#bridge.experience, world: peer?.world?.id ?? null, called: peer?.world?.name ?? '', app: this.#host.app.id,
    });
    job.journal = this.#journal(job);
    this.#jobs.push(job);
    for (const old of this.#jobs.filter((j) => !j.live).slice(0, -KEPT)) this.#forget(old);
    return job;
  }

  #journal(job) { return new Journal(join(this.#home, `${job.id}.json`), (m) => this.#bridge.tell({ ...m, job: job.id })); }

  #forget(job) {
    this.#jobs.splice(this.#jobs.indexOf(job), 1);
    job.journal.clear();
    job.journal.close();
    this.#copy(job).remove();
  }

  #copy(job) { return new Copy(this.#bridge.root, join(this.#home, job.id)); }

  /** Begins what waits, as far as there is room. */
  #fill() {
    if (this.#closed) return;
    for (const job of this.#jobs) if (job.state === 'waiting' && !job.cut && this.#host.ready(job.app) && this.running.length < HANDED) this.#follow(job, () => this.#begin(job));
    this.changed(true);
  }

  async #begin(job, resume) {
    await this.#prepare(job, !!resume);
    if (job.stopping) return { stopped: true };
    const session = job.session = this.#host.session({ app: job.app, job, journal: job.journal, web: job.web, instructions: JOB_INSTRUCTIONS });
    session.place = Promise.resolve(this.#place(job));
    const { session: id, resumed } = await session.open(resume?.conversation, { cwd: job.moved ? this.#bridge.root : job.copy.root, calm: true, ...this.#host.settings(job.app) });
    if (id) job.conversation = id;
    if (job.stopping) return { stopped: true };
    if (resume && !resumed && resume.conversation) job.journal.add({ who: 'news', text: 'It starts afresh here and doesn\'t remember what it did before. The files it had changed are still there.' });
    return session.turn(job.message, async () => (resumed && resume ? resume.text : `${jobPrompt(job, await session.about(job.message))}${resume ? `\n\n${resume.text}` : ''}`));
  }

  /** A copy to work in: a new one, or with `keep` the one there is. */
  async #prepare(job, keep = false) {
    // What it changes in the code of a world of theirs is for that world alone, so it needs some of its own. It
    // gets it in the project, so that whoever else works on it meanwhile works on the same.
    if (job.world) {
      const { own } = this.#bridge, has = own.of(job.world);
      job.gave ||= !has;
      job.experience = has ?? own.begin({ id: job.world, name: job.called || job.title, start: job.experience });
      this.#bridge.part(job.experience);
    }
    job.copy = this.#copy(job);
    if (!keep || !job.copy.made) await job.copy.make();
    job.builder = new Builder(job.copy.root, { calm: true });
  }

  #place(job) { return { root: job.copy.root, experience: job.experience, copy: true, wrote() {}, rebuild: (name) => job.builder.build(name) }; }

  /**
   * Takes over the turn that `session` is in the middle of, because the person wants something else.
   * `turn` is what it will come to. What it wrote into the project and no build has been made of goes
   * along: the project is left as it was before that.
   */
  adopt(session, turn) {
    const m = session.message;
    const job = this.#add({ title: clip(m.text, 60), words: m.text, m, web: session.web, moved: true });
    const half = [...session.unbuilt];
    for (const [file, { before, after }] of half) this.#putBack(file, before, after);
    job.session = session;
    session.leave(job, job.journal);
    job.state = 'working';
    const ready = this.#prepare(job).then(() => {
      for (const [file, { after }] of half) job.copy.write(file, after);
      session.tell(`The person has asked for something else, so you go on with this in the background, and nobody waits for you. From here on source_read, source_write and rebuild work in a copy of the project: ${job.copy.root}. Do the same with files and commands of your own: use that folder, and leave ${this.#bridge.root} alone. When you end your turn, what you changed in the copy is merged into the project and goes into the world by itself. Then end with one short sentence for the person that says what is done.`, { only: true });
      return this.#place(job);
    });
    session.place = ready;
    ready.catch(() => {});
    this.#follow(job, async () => { const answer = await turn; await ready; return answer; });
    this.changed(true);
    return job;
  }

  /** Leaves the project as it was before a change that was never built, unless somebody changed it since. */
  #putBack(file, before, after) {
    const path = join(this.#bridge.root, file);
    try {
      if (readFileSync(path, 'utf8') !== after) return;
      this.#bridge.wroteFile?.(file, before);
      if (before === null) rmSync(path); else writeFileSync(path, before);
    } catch { /* it has gone */ }
  }

  // ── The way through ──

  /** Sees a job through to its end. `first` resolves to the answer of its first turn. */
  #follow(job, first) { job.over = this.#through(job, first); }

  async #through(job, first) {
    job.stopping = false;
    job.ended = null;
    job.set('working');
    try {
      let answer = await first();
      for (let round = 0; ; round++) {
        if (answer.session) job.conversation = answer.session;
        job.web ||= job.session?.web ?? false;
        if (answer.stopped || job.stopping) return this.#end(job, 'stopped', '');
        job.set('joining');
        const why = await this.#alone(() => this.#join(job)) ?? (job.late.length ? job.late.splice(0).join('\n\n') : null);
        if (job.stopping && !job.files.length) return this.#end(job, 'stopped', '');
        if (why === null) return this.#end(job, 'done', this.#words(job, answer));
        if (round === ROUNDS) throw new JobFault('It could not be made to fit with what changed meanwhile, so nothing of it went in.');
        job.set('working');
        answer = await job.session.turn(job.message, async () => why);
      }
    } catch (e) {
      if (this.#closed) return;
      this.#end(job, job.stopping ? 'stopped' : 'failed', job.stopping ? '' : e instanceof JobFault || e instanceof CopyFault || e instanceof OwnFault ? e.message : this.#host.explain(e, job.app));
    } finally {
      const { session } = job;
      job.session = null;
      if (session) { this.#host.refuse(session); await session.close(); }
      if (!this.#closed) this.#fill();
    }
  }

  #words(job, answer) {
    const text = /[\p{L}\p{N}]/u.test(answer.text ?? '') ? answer.text.trim() : '';
    // Told already, with the change itself.
    if (!text && answer.answered && !job.files.length) return '';
    return text || job.said || `${job.title.replace(/[.!?…]+$/, '')}: that is ready.`;
  }

  /** Takes the code away again that a world was given for a job that didn't touch it. */
  #neverMind(job) {
    const { own, worlds } = this.#bridge, name = job.experience;
    if (!job.gave || own.of(job.world) !== name || !own.pristine(name) || worlds.from(name).length) return;
    if (this.#jobs.some((j) => j !== job && j.live && j.experience === name)) return;
    job.experience = own.from(name);
    own.forget(name);
  }

  #end(job, state, text) {
    if (this.#closed) return;
    this.#neverMind(job);
    job.result = clip(text, 600);
    const news = state === 'failed' ? `${job.title.replace(/[.!?…]+$/, '')}: that didn't work. ${text}` : text;
    if (news) job.notice = [job.notice, news].filter(Boolean).join(' ');
    if (text && text !== job.said) job.journal.add({ who: 'agent', name: this.#host.nameOf(job.app), text, ...(job.web ? { web: true } : {}) });
    if (state === 'stopped') job.copy?.remove(); else job.copy?.tidy({ work: state === 'failed' });
    job.set(state);
    this.#host.news();
  }

  /** One at a time: two that go in together would each be compiled without the other. */
  #alone(run) {
    const result = this.#joining.then(run);
    this.#joining = result.catch(() => {});
    return result;
  }

  /** Puts a job's work into the project. Returns what has to be seen to first, or null when it is in. */
  async #join(job) {
    const { copy } = job;
    const writing = (file, text) => { if (file.endsWith('.blood')) this.#bridge.wroteFile(file, text); };
    for (let tries = 0; tries < 5; tries++) {
      if (job.stopping) return null;
      const torn = await copy.catchUp(), files = copy.changes(), marked = copy.marked(files);
      if (torn.length || marked.length) {
        return `This can't go into the project yet. While you worked, the person or another agent changed the same things:\n${[...torn.map((t) => `- ${t.path}: ${t.why}`), ...marked.filter((p) => !torn.some((t) => t.path === p)).map((p) => `- ${p}: there are still marks in it`)].join('\n')}\nYour copy has everything of the project as it is now. Where both changed the same lines, a file has both versions between <<<<<<< and >>>>>>>. Make each of these files right, so that what they did is kept and yours works with it. Then rebuild, and end your turn with the sentence for the person.`;
      }
      if (!files.length) { job.files = []; return null; }
      const names = this.#touched(files, job);
      for (const name of names) {
        const built = await job.builder.build(name);
        if (!built.ok) return `This can't go into the project yet: with what changed there meanwhile, ${folderOf(name, copy.root)} ${built.compiled ? 'does not run' : 'does not compile'}.\n\n${built.diagnostics}\n\nYour copy has everything of the project as it is now. Put it right there, rebuild, and end your turn with the sentence for the person.`;
      }
      if (job.stopping) return null;
      if (!copy.put(writing)) continue;
      job.files = files;
      const open = new Set(this.#bridge.peers.map((p) => this.#bridge.codeOf(p)));
      const fell = [];
      for (const name of names.filter((n) => open.has(n))) {
        const built = await this.#bridge.rebuild(name), bad = built.ok ? built.devices.filter((d) => d.ok === false && !d.gone) : [];
        if (!built.ok) fell.push(built.diagnostics); else if (bad.length && bad.length === built.devices.length) fell.push(...bad.map((d) => d.error));
      }
      if (!fell.length) {
        const pages = files.filter((f) => /\.(html|js|mjs|css)$/.test(f));
        if (pages.length) this.#bridge.tell({ type: 'note', text: `${pages.length === 1 ? `${pages[0].split('/').at(-1)} changed` : `${pages.length} files of the page changed`}. Reload the page to see it.` });
        return null;
      }
      await copy.takeBack(writing);
      job.files = [];
      for (const name of names.filter((n) => open.has(n))) await this.#bridge.rebuild(name);
      return `It compiled, but failed as it was put into the running world, so it was taken out again:\n\n${fell.join('\n')}\n\nThe world's state is carried over into the new code. Put it right in your copy, rebuild, and end your turn with the sentence for the person.`;
    }
    throw new JobFault('The project kept changing while this was being put in, so nothing of it went in.');
  }

  /** The experiences whose code these files are part of. */
  #touched(files, job) {
    const all = experiences(job.copy.root), code = files.filter((f) => f.endsWith('.blood'));
    const own = code.map(worldOf).filter(Boolean);
    const shared = code.some((f) => f.startsWith('engine/')) ? [job.experience, ...this.#bridge.peers.map((p) => this.#bridge.codeOf(p))] : [];
    return [...new Set([...own, ...shared])].filter((n) => all.includes(n));
  }

  // ── Steering ──

  #find(id) {
    const job = this.#jobs.find((j) => j.id === id);
    if (!job) throw new ToolFault(`There is no job "${String(id).slice(0, 20)}".${this.#jobs.length ? ` There are: ${this.#jobs.map((j) => j.id).join(', ')}.` : ''}`);
    return job;
  }

  /** For the agent they talk to, and for the buttons on the pages. `from` is the session that asks, if one does. */
  async steer({ job: id, do: what, message }, from) {
    const job = this.#find(id);
    if (what === 'tell') return this.#tell(job, message, from);
    if (what === 'stop') return this.stop(job);
    if (what === 'undo') return this.undo(job);
    if (job.web) from?.taint();
    return { ...job.about(true), lines: job.journal.page().lines.slice(-14).map((l) => [l.title, l.text, l.state === 'done' ? '' : l.state].filter(Boolean).join(': ').slice(0, 300)) };
  }

  async #tell(job, message, from) {
    if (from?.web && !job.web) { job.web = true; job.session?.taint(); }
    if (job.state === 'waiting') { job.task += `\n\nAdded since: ${message}`; return { told: job.id }; }
    if (job.state === 'joining') { job.late.push(message); return { told: job.id }; }
    if (job.state === 'working') {
      if (await job.session?.tell(message)) return { told: job.id };
      job.late.push(message);
      return { told: job.id };
    }
    if (!this.room) throw new ToolFault('Too much is going on already. Do it yourself if it is small, or say that it has to wait.');
    if (job.app !== this.#host.app.id) throw new ToolFault('Another app did that one. Start a new job for it.');
    // It has ended, but remembers what it did: it goes on from the project as it is now.
    const conversation = job.ways === this.#host.ways ? job.conversation : undefined;
    job.journal.add({ who: 'you', text: message });
    this.#follow(job, async () => {
      job.files = [];
      await this.#copy(job).make();
      return this.#begin(job, { conversation, text: `Your work went in, and there is more to do about it. ${job.moved ? `This goes on in the background, in a new copy of the project: ${job.copy.root}. ` : 'Your folder is a new copy of the project as it is now. '}What they want:\n${message}` });
    });
    return { going_on: job.id };
  }

  stop(job) {
    if (!job.live) return { already: job.state };
    job.stopping = true;
    if (job.state === 'waiting') { job.set('stopped'); return { stopped: job.id }; }
    if (job.session) { this.#host.refuse(job.session); job.session.stop(); }
    return { stopped: job.id, note: 'Nothing of it goes into the code.' };
  }

  /** Takes a finished one out of the code again. */
  async undo(job) {
    if (job.state !== 'done' || !job.files.length) throw new ToolFault('Nothing of that is in the code, so there is nothing to take back.');
    return this.#alone(async () => {
      let files;
      try { files = await this.#copy(job).takeBack((file, text) => { if (file.endsWith('.blood')) this.#bridge.wroteFile(file, text); }); } catch (e) { throw e instanceof CopyFault ? new ToolFault(e.message) : e; }
      const open = new Set(this.#bridge.peers.map((p) => this.#bridge.codeOf(p))), names = new Set(files.map(worldOf));
      const failed = [];
      for (const name of open) if (names.has(name) || files.some((f) => f.startsWith('engine/'))) { const r = await this.#bridge.rebuild(name); if (!r.ok) failed.push(r.diagnostics); }
      job.set('undone');
      return { taken_back: job.id, files, ...(failed.length ? { but: `The code does not compile now:\n${failed.join('\n')}` } : {}) };
    });
  }

  // ── What there is to tell ──

  /** For a turn of the conversation: what goes on, and each ending once. `all` for one that has heard of none yet. */
  about(all = false) {
    const rows = this.#jobs.filter((j) => j.live || !j.told || all).map((j) => j.about(!j.told || all));
    for (const j of this.#jobs) if (!j.live) j.told = true;
    return rows;
  }

  /** What the person hasn't been told yet, oldest first. */
  get notices() { return this.#jobs.filter((j) => j.notice); }
  heard(job) { job.notice = ''; this.#save(); }

  // ── From one start of the server to the next ──

  #save() {
    if (this.#closed) return;
    const next = join(this.#home, `jobs.json.${process.pid}`);
    try {
      mkdirSync(this.#home, { recursive: true, mode: 0o700 });
      writeFileSync(next, JSON.stringify({ v: 1, next: this.#next, jobs: this.#jobs.map((j) => j.kept) }), { mode: 0o600 });
      renameSync(next, join(this.#home, 'jobs.json'));
    } catch { rmSync(next, { force: true }); }
  }

  #load() {
    let kept;
    try { kept = JSON.parse(readFileSync(join(this.#home, 'jobs.json'), 'utf8')); } catch { return; }
    if (kept?.v !== 1 || !Array.isArray(kept.jobs)) return;
    this.#next = kept.next;
    for (const row of kept.jobs) {
      const job = new Job(this, row);
      // What was under way goes on when its app is there again.
      if (job.live && job.state !== 'waiting') { job.state = 'waiting'; job.cut = true; }
      job.journal = this.#journal(job);
      this.#jobs.push(job);
    }
  }

  /** Goes on with what a stop of the server cut short, now that `app` can be used. */
  resume(app) {
    for (const job of this.#jobs.filter((j) => j.cut && j.app === app)) {
      job.cut = false;
      job.journal.add({ who: 'news', text: 'The computer\'s server was started again. This goes on.' });
      const conversation = job.ways === this.#host.ways ? job.conversation : undefined;
      if (job.moved && !this.#copy(job).made) { this.#end(job, 'failed', 'The server was stopped before it had begun.'); continue; }
      this.#follow(job, () => this.#begin(job, { conversation, text: `The computer was interrupted while you worked on this. What you had changed is still in ${this.#copy(job).root}. See how far you were, and go on from there.` }));
    }
    this.#fill();
  }

  /** Ends the processes. What was under way is written down, to go on with. */
  async close() {
    this.#save();
    this.#closed = true;
    clearTimeout(this.#soon);
    await Promise.all(this.#jobs.map(async (j) => { const { session } = j; session?.stop(); await session?.close(); await j.over; j.journal.close(); }));
  }
}

/** The first turn of a job: the task, then all that the agent it comes from was given. */
function jobPrompt(job, { pointing, world, code }) {
  const said = job.message.text === job.task ? '' : `What they said themselves:\n${job.message.text}\n\n`;
  return `The person wants this done in the background, "${job.title}":\n${job.task}\n\n${said}${job.before ? `The end of the conversation it comes from:\n${job.before}\n\n` : ''}${code ? `${code}\n\n` : ''}Where they were and what they pointed at, from the running world:\n${fromWorld({ experience: folderOf(job.experience, job.copy.root), ...(world ? { world } : {}), pointing: pointing ?? job.message.pointing }).text}`;
}

