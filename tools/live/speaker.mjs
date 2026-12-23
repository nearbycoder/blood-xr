// Keeps tools/live/speak.py running: sets it up the first time, starts it again when it falls, and hands
// out the sound it makes. It is spoken to over its standard input and output only.
import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { which } from './agents/process.mjs';

const here = (name) => fileURLToPath(new URL(name, import.meta.url));
const NEEDS = here('./speak.txt'), SCRIPT = here('./speak.py'), VOICES = here('./voices.json');
const PYTHON = '3.13';
/** It is started again unless it falls this often within a minute. */
const FALLS = 3;
const MAX_JOBS = 8;
export const MODEL_PAGE = 'https://huggingface.co/neuphonic/neutts-mini-1';

const findUv = () => which('uv') ?? which('uv', ['/opt/homebrew/bin', '/usr/local/bin', join(homedir(), '.local/bin'), join(homedir(), '.cargo/bin')].join(process.platform === 'win32' ? ';' : ':'));

/**
 * `state` is off, preparing, ready or failed, and `why` says what to do about failed.
 * Events: `news` with a line for the terminal, and `state`.
 */
export class Speaker extends EventEmitter {
  #home; #child = null; #jobs = new Map(); #serial = 0; #falls = []; #closed = new AbortController(); #timer = null; #told = false;
  state = 'off';
  why = '';
  /** Whether it has spoken before, so that getting ready again takes a moment and not a download. */
  settled = false;

  constructor(home) { super(); this.#home = home; }

  static get possible() { return findUv() !== null; }

  /** Gets it going, once. Safe to call again. */
  start() {
    if (this.state !== 'off' || this.#closed.signal.aborted) return;
    this.#set('preparing');
    this.#prepare().then((python) => this.#run(python)).catch((error) => {
      if (this.#closed.signal.aborted) return;
      this.#fail(error.plain ? error.message : `The five voices could not be set up: ${String(error.stderr || error.message).trim().split('\n').at(-1).slice(0, 300)}`);
    });
  }

  #set(state, why = '') {
    this.state = state;
    this.why = why;
    this.settled ||= state === 'ready';
    this.emit('state', state);
  }

  #fail(why) {
    this.#set('failed', why);
    this.emit('news', why);
  }

  /** The Python of an environment of its own, made the first time. */
  async #prepare() {
    const uv = findUv();
    if (!uv) throw Object.assign(new Error('The five voices need uv, which is not on this computer. See https://docs.astral.sh/uv, then start this again.'), { plain: true });
    const name = createHash('sha256').update(readFileSync(NEEDS)).update(PYTHON).digest('hex').slice(0, 12);
    const folder = join(this.#home, `speak-${name}`);
    const python = (at) => (process.platform === 'win32' ? join(at, 'Scripts', 'python.exe') : join(at, 'bin', 'python'));
    if (existsSync(python(folder))) return python(folder);
    this.#told = true;
    this.emit('news', 'Setting up the five voices. This happens once; answers use the computer\'s own voice until then.');
    mkdirSync(this.#home, { recursive: true, mode: 0o700 });
    const making = `${folder}.${process.pid}`;
    // From the folder it is for, so that no project's settings for uv are picked up.
    const run = (...args) => new Promise((done, fail) => {
      execFile(uv, args, { cwd: this.#home, timeout: 600_000, signal: this.#closed.signal, maxBuffer: 1 << 24 }, (error, _, stderr) => (error ? fail(Object.assign(error, { stderr })) : done()));
    });
    try {
      await run('venv', '--quiet', '--relocatable', '--python', PYTHON, making);
      await run('pip', 'install', '--quiet', '--python', python(making), '--require-hashes', '--only-binary', ':all:', '-r', NEEDS);
      if (!existsSync(python(folder))) renameSync(making, folder);
    } finally { rmSync(making, { recursive: true, force: true }); }
    return python(folder);
  }

  #run(python) {
    if (this.#closed.signal.aborted) return;
    const child = (this.#child = spawn(python, ['-I', SCRIPT, VOICES], {
      cwd: this.#home, stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, NEUTTS_TELEMETRY: '0', HF_HUB_DISABLE_TELEMETRY: '1' },
    }));
    let errors = '';
    child.stderr.on('data', (d) => { errors = (errors + d).slice(-2000); });
    child.stdin.on('error', () => {});
    child.on('error', () => {});
    child.stdout.on('data', reader((message, sound) => this.#take(message, sound)));
    child.on('close', (code, signal) => {
      if (this.#child !== child) return;
      this.#child = null;
      for (const job of this.#jobs.values()) job.end(new Error('The voice stopped.'));
      this.#jobs.clear();
      if (this.#closed.signal.aborted || this.state === 'failed') return;
      const now = Date.now();
      this.#falls = [...this.#falls.filter((t) => t > now - 60_000), now];
      const last = errors.trim().split('\n').at(-1) || `it ended with ${signal ?? code}`;
      if (this.#falls.length >= FALLS) return this.#fail(`The five voices keep stopping (${last.slice(0, 300)}), so answers use the computer's own voice.`);
      this.#set('preparing');
      this.#timer = setTimeout(() => this.#run(python), 100 * 4 ** (this.#falls.length - 1));
    });
  }

  #take(m, sound) {
    if (m.state === 'preparing') { this.#told = true; return this.emit('news', m.text); }
    if (m.state === 'ready') {
      // Only after a wait that was spoken of.
      if (this.#told) this.emit('news', 'The five voices are ready.');
      this.#told = false;
      return this.#set('ready');
    }
    if (m.state === 'failed') {
      return this.#fail(m.kind === 'access'
        ? `The five voices need your permission to download them. Open ${MODEL_PAGE}, accept its terms, run "hf auth login" on this computer, and start this again. Answers use the computer's own voice until then.`
        : `The five voices could not be started: ${m.text}`);
    }
    const job = this.#jobs.get(m.id);
    if (!job) return;
    if (sound) return job.push(sound);
    this.#jobs.delete(m.id);
    job.end(m.error ? new Error(m.error) : null);
  }

  /** Resolves when it can speak, or false after `wait` milliseconds or if it never will. */
  ready(wait) {
    if (this.state !== 'preparing') return Promise.resolve(this.state === 'ready');
    return new Promise((done) => {
      const over = () => { clearTimeout(timer); this.off('state', look); done(this.state === 'ready'); };
      const look = () => { if (this.state !== 'preparing') over(); };
      const timer = setTimeout(over, wait);
      this.on('state', look);
    });
  }

  /** The sound of some sentences in pieces, as they are made. Leaving the loop early stops the making. */
  async *say(sentences, { voice, speed = 1, language = 'en' }) {
    if (this.state !== 'ready') throw new Error('The voice is not ready.');
    if (this.#jobs.size >= MAX_JOBS) throw new Error('Too much is being said at once.');
    const id = ++this.#serial;
    const pieces = [];
    let over = false, problem = null, wake = () => {};
    this.#jobs.set(id, { push: (piece) => { pieces.push(piece); wake(); }, end: (error) => { over = true; problem = error; wake(); } });
    this.#send({ id, voice, speed, language, sentences });
    try {
      for (;;) {
        if (pieces.length) yield pieces.shift();
        else if (over) break;
        else await new Promise((done) => { wake = done; });
      }
      if (problem) throw problem;
    } finally {
      if (this.#jobs.delete(id)) this.#send({ stop: id });
    }
  }

  #send(message) { this.#child?.stdin.write(`${JSON.stringify(message)}\n`); }

  close() {
    this.#closed.abort();
    clearTimeout(this.#timer);
    this.#child?.kill('SIGKILL');
    for (const job of this.#jobs.values()) job.end(new Error('The server is closing.'));
    this.#jobs.clear();
  }
}

/** Takes messages apart: a line of JSON each, and after one with `bytes`, that many bytes. */
export function reader(take) {
  let held = Buffer.alloc(0), message = null;
  return (data) => {
    held = held.length ? Buffer.concat([held, data]) : data;
    for (;;) {
      if (!message) {
        const end = held.indexOf(10);
        if (end < 0) return;
        message = JSON.parse(held.toString('utf8', 0, end));
        held = held.subarray(end + 1);
      }
      const size = message.bytes ?? 0;
      if (held.length < size) return;
      const sound = size ? Buffer.from(held.subarray(0, size)) : null;
      held = held.subarray(size);
      const whole = message;
      message = null;
      take(whole, sound);
    }
  };
}
