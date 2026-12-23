// The whole thing from one picture, back and all, for what was plucked from a page: shape.py guesses how solid
// it is everywhere, engine/sculpt makes a thing for a headset of that, and shape.py colours it. About a second
// once it runs. Until then, and where it can't run, the thing keeps the shape that cutout.swift gave it.
//
// It needs a download that nobody would expect of a web browser, so nothing is fetched before the person says so.
import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { copyFileSync, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, statfsSync } from 'node:fs';
import { homedir, release, tmpdir, totalmem } from 'node:os';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { which } from '../agents/process.mjs';
import { download } from './download.mjs';
import { sculpt } from './sculpt.mjs';

const here = (name) => fileURLToPath(new URL(name, import.meta.url));
const NEEDS = here('./shape.txt'), SCRIPT = here('./shape.py'), PYTHON = '3.12';

/** TripoSR by Tripo AI and Stability AI, MIT licence. */
const MODEL = {
  url: 'https://huggingface.co/stabilityai/TripoSR/resolve/5b521936b01fbe1890f6f9baed0254ab6351c04a/model.ckpt',
  to: 'triposr.ckpt', size: 1677246742, sha256: '429e2c6b22a0923967459de24d67f05962b235f79cde6b032aa7ed2ffcd970ee',
};
/** What the person agrees to. The packages that run the model are about 0.1 GB to fetch and 0.8 GB once unpacked. */
export const OFFER = 'What you take from the web can be a whole thing, with a back and sides, about a second after it stands there. For that this computer needs a free model once: TripoSR, 1.7 GB, and 0.1 GB of Python packages to run it. Together they take up 2.5 GB. It runs on this computer, and no picture leaves it.';
const ROOM = 4.5e9;

/** How finely the block is divided, the most triangles, and the width of the picture in dots. */
export const BLOCK = 192, MOST = 15000, SIZE = 1536;
/** Of how the thing looks from the front and what the picture shows, how much must agree. */
const ALIKE = 0.7;
const PATIENCE = 60_000, IDLE = 10 * 60_000, WAITING = 6;

const uv = () => which('uv') ?? which('uv', ['/opt/homebrew/bin', '/usr/local/bin', join(homedir(), '.local/bin'), join(homedir(), '.cargo/bin')].join(':'));
const q = (path) => JSON.stringify(path);

/**
 * What reads strangers' pictures has no network, writes only beside them, and can't read what the person keeps,
 * at home, on other drives or in the shared temporary folder.
 */
export const profile = ({ env, python, model, folder }) => `(version 1)(allow default)(deny network*)
(deny file-write*)(allow file-write* (subpath ${q(folder)}) (subpath ${q(realpathSync(tmpdir()))}) (subpath "/private/var/folders") (literal "/dev/null"))
(deny file-read-data (subpath ${q(homedir())}) (subpath "/Volumes") (subpath "/private/tmp"))(allow file-read-data (subpath ${q(env)}) (subpath ${q(python)}) (literal ${q(model)}) (literal ${q(SCRIPT)}) (subpath ${q(folder)}))
(deny process-exec*)(allow process-exec (subpath ${q(env)}) (subpath ${q(python)}))`;

/**
 * `state` is `off` where it can't run, `ask` until the person has agreed, `getting` with `part` from 0 to 1,
 * `ready`, or `failed` with `why`. Event: `state`.
 */
export class Shaper extends EventEmitter {
  #home; #folder; #code; #run; #child = null; #ready = null; #waiting = new Map(); #next = 0; #queue = []; #busy = false; #idle = null; #closed = false; #getting = null;
  state; part = 0; why = '';

  /** `code()` gives the wasm of engine/sculpt. `run` can stand in for what is downloaded: `{ env, python, model, exe }`. */
  constructor(home, folder, { code, allowed = false, run = null, possible = Shaper.possible }) {
    super();
    this.#home = home;
    this.#folder = folder;
    this.#code = code;
    this.#run = run;
    this.state = !possible ? 'off' : allowed ? (this.#there ? 'ready' : 'failed') : 'ask';
    if (this.state === 'failed') this.why = 'What it needs is not all there.';
  }

  /** Apple's own chips, and enough memory for the model beside everything else. */
  static get possible() { return process.platform === 'darwin' && process.arch === 'arm64' && parseInt(release(), 10) >= 23 && totalmem() > 15e9 && uv() !== null; }

  get #env() { return join(this.#home, `shape-${createHash('sha256').update(readFileSync(NEEDS)).update(PYTHON).digest('hex').slice(0, 12)}`); }
  get #model() { return join(this.#home, 'models', MODEL.to); }
  get #there() {
    if (this.#run) return true;
    return existsSync(join(this.#env, 'bin/python')) && existsSync(this.#model) && statSync(this.#model).size === MODEL.size;
  }

  #set(state, { part = 0, why = '' } = {}) {
    if (this.#closed) return;
    Object.assign(this, { state, part, why });
    this.emit('state', state);
  }

  /** The person has agreed to the download. What waits for it is made as soon as it is there. */
  allow() {
    if (!['ask', 'failed'].includes(this.state)) return this.#getting;
    return (this.#getting = this.#get().then(() => { this.#set('ready'); this.#go(); }, (e) => {
      this.#queue = [];
      this.#set('failed', { why: e.plain ? e.message : `The model for whole things could not be fetched: ${String(e.stderr || e.message).trim().split('\n').at(-1).slice(0, 200)}` });
    }));
  }

  /** Not now. */
  refuse() { if (this.state === 'ask') this.#queue = []; }

  async #get() {
    this.#set('getting');
    if (this.#there) return;
    mkdirSync(this.#home, { recursive: true, mode: 0o700 });
    const { bavail, bsize } = statfsSync(this.#home);
    if (bavail * bsize < ROOM) throw Object.assign(new Error('There is not enough room on this computer for the model. It needs 4.5 GB free, and takes 2.5.'), { plain: true });
    const env = this.#env;
    if (!existsSync(join(env, 'bin/python'))) {
      const making = `${env}.${process.pid}`;
      const run = (...args) => new Promise((done, fail) => {
        execFile(uv(), args, { cwd: this.#home, timeout: 900_000, maxBuffer: 1 << 24 }, (error, _, stderr) => (error ? fail(Object.assign(error, { stderr })) : done()));
      });
      try {
        await run('venv', '--quiet', '--relocatable', '--python', PYTHON, making);
        await run('pip', 'install', '--quiet', '--python', join(making, 'bin/python'), '--require-hashes', '--only-binary', ':all:', '-r', NEEDS);
        if (!existsSync(env)) renameSync(making, env);
      } finally { rmSync(making, { recursive: true, force: true }); }
    }
    await download([MODEL], join(this.#home, 'models'), (part) => { if (part - this.part >= 0.01) this.#set('getting', { part }); });
  }

  /** Something may be plucked soon, and starting takes seconds. */
  prepare() { if (this.state === 'ready') { this.#start().catch(() => {}); this.#code().catch(() => {}); } }

  #start() {
    return (this.#ready ??= (async () => {
      const { env, python, model, exe } = this.#run ?? { env: realpathSync(this.#env), python: dirname(dirname(realpathSync(join(this.#env, 'bin/python')))), model: realpathSync(this.#model) };
      mkdirSync(this.#folder, { recursive: true, mode: 0o700 });
      const command = exe ?? ['/usr/bin/sandbox-exec', '-p', profile({ env, python, model, folder: realpathSync(this.#folder) }), join(env, 'bin/python'), '-I', '-B', SCRIPT, model];
      const child = this.#child = spawn(command[0], command.slice(1), { cwd: this.#folder, stdio: ['pipe', 'pipe', 'pipe'], env: { PATH: '/usr/bin:/bin', HOME: homedir(), TMPDIR: tmpdir() } });
      let errors = '', begun, failed;
      const ready = new Promise((ok, no) => { begun = ok; failed = no; });
      child.stderr.on('data', (d) => { errors = (errors + d).slice(-2000); });
      child.stdin.on('error', () => {});
      createInterface({ input: child.stdout }).on('line', (line) => {
        let m;
        try { m = JSON.parse(line); } catch { return; }
        if (m.ready) begun(); else this.#waiting.get(m.id)?.(m);
      });
      const over = () => {
        const error = errors.trim().split('\n').at(-1) || 'It stopped.';
        if (this.#child === child) { this.#child = null; this.#ready = null; }
        failed(new Error(error));
        for (const [id, done] of [...this.#waiting]) if (done.child === child) { this.#waiting.delete(id); done({ ok: false, error }); }
      };
      child.on('error', over);
      child.on('close', over);
      await ready;
      this.#rest();
      return child;
    })().catch((e) => { this.#ready = null; throw e; }));
  }

  async #ask(what) {
    const child = await this.#start(), id = ++this.#next;
    const m = await new Promise((done) => {
      const timer = setTimeout(() => { this.#waiting.delete(id); child.kill('SIGKILL'); done({ ok: false, error: 'It took too long.' }); }, PATIENCE);
      this.#waiting.set(id, Object.assign((m) => { clearTimeout(timer); this.#waiting.delete(id); done(m); }, { child }));
      child.stdin.write(`${JSON.stringify({ id, ...what })}\n`);
    });
    if (!m.ok) throw new Error(m.error);
    return m;
  }

  /**
   * Makes the whole of what was cut out into `folder`, and then says `{ stage: 'whole' }`. If the person has yet to
   * agree it waits for that, and only the last few do.
   */
  make(job, say) {
    if (this.state === 'off' || this.state === 'failed') return;
    this.#queue.push({ ...job, say });
    if (this.#queue.length > WAITING) this.#queue.shift();
    if (this.state === 'ready') this.#go();
  }

  /** One at a time, the newest first: that is what they look at. */
  async #go() {
    if (this.#busy) return;
    this.#busy = true;
    while (this.#queue.length && !this.#closed) {
      const job = this.#queue.pop();
      try { await this.#shape(job); } catch (e) { if (existsSync(job.folder)) this.emit('trouble', `${job.name} keeps its first shape: ${e.message}`); }
    }
    this.#busy = false;
    this.#rest();
  }

  async #shape({ folder, say }) {
    // Another one was chosen in its place meanwhile.
    if (!existsSync(folder)) return;
    const began = Date.now(), at = (name) => join(folder, name), block = at('block'), places = at('places'), figure = at('2.figure'), look = '2.jpg';
    try {
      const code = await this.#code();
      if (!code) throw new Error('engine/sculpt does not compile.');
      await this.#ask({ do: 'solid', picture: realpathSync(at('cut.png')), n: BLOCK, to: join(realpathSync(folder), 'block') });
      const made = await sculpt({ code, block, n: BLOCK, most: MOST, size: SIZE, look, figure, places });
      const { alike } = await this.#ask({ do: 'colours', places: realpathSync(places), size: SIZE, to: join(realpathSync(folder), look) });
      if (alike < ALIKE) throw new Error('the model saw something else in the picture.');
      copyFileSync(figure, at('next.figure'));
      renameSync(at('next.figure'), at('now.figure'));
      say({ stage: 'whole', triangles: made.triangles, ms: { whole: Date.now() - began } });
    } finally { for (const f of [block, places]) rmSync(f, { force: true }); }
  }

  /** With nothing to do for a while it goes, and its memory with it. */
  #rest() {
    clearTimeout(this.#idle);
    this.#idle = setTimeout(() => { if (!this.#busy) this.#end(); }, IDLE);
    this.#idle.unref();
  }

  #end() { clearTimeout(this.#idle); this.#child?.stdin.end(); this.#child = null; this.#ready = null; }
  close() { this.#closed = true; this.#queue = []; this.#child?.kill(); this.#end(); }
}
