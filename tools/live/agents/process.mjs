// The one place that starts someone else's agent app: their installed executable, unmodified,
// with no shell in between and none of the flags that turn its own permission questions off.
import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { accessSync, constants, statSync } from 'node:fs';
import { setPriority } from 'node:os';
import { basename, delimiter, isAbsolute, join } from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import { toolEnv } from '../../build.mjs';

/** `kind`: missing, old, signed_out, limit, trust, crashed, tools, failed. */
export class AgentFault extends Error {
  constructor(kind, message) { super(message); this.kind = kind; }
}

// Flags that skip an app's permission questions, pose as another client or carry a credential.
const FORBIDDEN = new Set([
  '--dangerously-skip-permissions', '--allow-dangerously-skip-permissions', '--dangerously-bypass-approvals-and-sandbox',
  '--dangerously-bypass-hook-trust', '--yolo', '--force', '--full-auto', '--auto', '--always-approve', '--approve', '--approve-mcps', '--auto-review',
  '--auto-approve', '--trust', '--trust-all-tools', '--override_user_agent_name', '--use_stubby_auth', '--api-key', '--header',
  'print-api-key', 'print-bearer-token', '--credentials',
]);
const FORBIDDEN_VALUES = /^(bypassPermissions|dontAsk|danger-full-access|accept-?edits|yolo|turbo)$/i;
// In these apps the short forms mean the same.
const SHORT = { 'cursor-agent': ['-f', '-H'], agent: ['-f', '-H'], pi: ['-a'] };

/** Throws if `args` hold anything this project promises never to pass. */
export function checkArgs(exe, args) {
  for (const a of args) {
    const [flag, value] = a.startsWith('--') && a.includes('=') ? [a.slice(0, a.indexOf('=')), a.slice(a.indexOf('=') + 1)] : [a, a];
    if (FORBIDDEN.has(flag) || FORBIDDEN_VALUES.test(value) || SHORT[basename(exe)]?.includes(a)) {
      throw new AgentFault('failed', `Blood XR doesn't pass ${flag}: the agent has to keep asking before it acts, as itself and with its own sign-in.`);
    }
  }
}

/** The executable `name` on PATH, or null. */
export function which(name, path = process.env.PATH ?? '') {
  const names = process.platform === 'win32' ? [`${name}.exe`] : [name];
  for (const dir of isAbsolute(name) ? [''] : path.split(delimiter).filter(isAbsolute)) {
    for (const n of names) {
      const file = dir ? join(dir, n) : n;
      try { accessSync(file, constants.X_OK); if (statSync(file).isFile()) return file; } catch { /* the next one */ }
    }
  }
  return null;
}

// What an agent sets for the programs it starts itself. Inherited from a terminal inside one, these
// would make the new app say it was started by that other app, or join that app's session.
const INHERITED = /^(CLAUDECODE|CLAUDE_PID|CLAUDE_EFFORT|CLAUDE_AGENT_SDK_VERSION|CLAUDE_CODE_(ENTRYPOINT|EXECPATH|SESSION_\w+|CHILD_\w+|MESSAGING_\w+|TASK_LIST_ID|STARTER_\w+)|AI_AGENT|CODEX_(THREAD_ID|INTERNAL_\w+)|OPENCODE_SESSION_ID)$/;

/** What an app runs finds the compiler where our own builds find it. */
export function agentEnv(extra = {}, env = toolEnv()) {
  return { ...Object.fromEntries(Object.entries(env).filter(([k]) => !INHERITED.test(k))), ...extra };
}

/** How far work in the background stands back, as `nice` counts. */
const BEHIND = 15;
export function lower(pid) { try { if (pid) setPriority(pid, BEHIND); } catch { /* it has ended, or this system won't */ } }

const alive = new Set();
process.on('exit', () => { for (const c of alive) c.kill('SIGKILL'); });

/** A running app that speaks one JSON message a line. Events: `message`, `exit`. */
export class Child extends EventEmitter {
  #child; #closing = false;

  /** With `calm` it, and whatever it starts, gives way to everything else on the computer. */
  constructor(exe, args, { cwd, env, calm = false }) {
    super();
    checkArgs(exe, args);
    /** The end of what it wrote on standard error, for the terminal only. */
    this.errors = '';
    this.exited = false;
    const child = this.#child = spawn(exe, args, { cwd, env, stdio: ['pipe', 'pipe', 'pipe'], shell: false });
    alive.add(child);
    if (calm) this.calm();
    this.done = new Promise((done) => {
      const end = (code, error) => {
        if (this.exited) return;
        this.exited = true;
        alive.delete(child);
        this.code = code;
        this.emit('exit', code, error);
        done(code);
      };
      child.on('error', (e) => { this.errors += e.message; end(null, e); });
      child.on('close', (code) => end(code));
    });
    child.stdin.on('error', () => {});
    child.stderr.on('data', (d) => { this.errors = (this.errors + d).slice(-4000); });
    // Split on \n alone: readline also splits on characters that are legal inside JSON strings.
    const text = new StringDecoder('utf8');
    let rest = '';
    child.stdout.on('data', (d) => {
      const lines = (rest + text.write(d)).split('\n');
      rest = lines.pop();
      if (rest.length > 64 << 20) { rest = ''; this.close(0); }
      for (const line of lines) {
        if (!line.trim()) continue;
        let m;
        try { m = JSON.parse(line); } catch { continue; }
        if (m && typeof m === 'object') this.emit('message', m);
      }
    });
  }

  /** What it has started already keeps its pace, and what it starts from now on doesn't. */
  calm() { lower(this.#child.pid); }

  get closing() { return this.#closing; }
  send(message) { if (!this.exited && this.#child.stdin.writable) this.#child.stdin.write(`${JSON.stringify(message)}\n`); }
  end() { this.#child.stdin.end(); }
  interrupt() { this.#child.kill('SIGINT'); }

  /** Asks it to finish by closing its input, then insists. */
  async close(patience = 1500) {
    this.#closing = true;
    if (this.exited) return;
    this.end();
    const term = setTimeout(() => this.#child.kill('SIGTERM'), patience);
    const kill = setTimeout(() => this.#child.kill('SIGKILL'), patience + 2500);
    await this.done;
    clearTimeout(term);
    clearTimeout(kill);
  }
}

/** Requests and answers over a Child, for the two protocols that are JSON-RPC. */
export class Rpc {
  #waiting = new Map(); #id = 0; #child; #version;

  /** `on(method, params)` hears notifications; `serve(method, params)` answers requests. */
  constructor(child, { on, serve, version = '2.0' }) {
    this.#child = child;
    this.#version = version ? { jsonrpc: version } : {};
    child.on('message', async (m) => {
      if (typeof m.method === 'string') {
        if (m.id === undefined) return on(m.method, m.params ?? {});
        try { this.#send({ id: m.id, result: await serve(m.method, m.params ?? {}) }); } catch (e) {
          this.#send({ id: m.id, error: { code: e.code ?? -32603, message: e.message } });
        }
        return;
      }
      const w = this.#waiting.get(m.id);
      this.#waiting.delete(m.id);
      if (m.error) w?.fail(Object.assign(new Error(String(m.error.message ?? 'It gave no reason.')), { rpc: m.error })); else w?.done(m.result ?? {});
    });
    child.on('exit', () => { for (const w of this.#waiting.values()) w.fail(new AgentFault('crashed', '')); this.#waiting.clear(); });
  }

  #send(m) { this.#child.send({ ...this.#version, ...m }); }
  notify(method, params) { this.#send({ method, ...(params ? { params } : {}) }); }

  request(method, params, seconds) {
    if (this.#child.exited) return Promise.reject(new AgentFault('crashed', ''));
    const id = ++this.#id;
    return new Promise((done, fail) => {
      const timer = seconds && setTimeout(() => { this.#waiting.delete(id); fail(new AgentFault('failed', `It didn't answer "${method}" in ${seconds} seconds.`)); }, seconds * 1000);
      const end = (then) => (v) => { clearTimeout(timer); then(v); };
      this.#waiting.set(id, { done: end(done), fail: end(fail) });
      this.#send({ id, method, params });
    });
  }
}

export const unsupported = (method) => Object.assign(new Error(`Blood XR doesn't offer ${method}.`), { code: -32601 });

/** What kind of failure an app's own words describe. */
export function kindOf(text) {
  if (/usage limit|rate.?limit|limit (was )?reached|hit your .{0,30}limit|quota|too many requests|\b429\b|out of (extra )?(credits|usage)|insufficient (credits|balance)/i.test(text)) return 'limit';
  if (/not (logged|signed) in|not authenticated|authentication|unauthori[sz]ed|\b401\b|(log|sign) ?in (again|first|to)|please run .{0,20}login|invalid api key|expired token/i.test(text)) return 'signed_out';
  if (/workspace trust|not trusted/i.test(text)) return 'trust';
  if (/unknown (option|argument|command|subcommand|flag)|unrecognized (option|argument|subcommand)|unexpected argument|flag provided but not defined/i.test(text)) return 'old';
  return 'failed';
}
