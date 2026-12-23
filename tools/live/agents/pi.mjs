// Pi through `pi --mode rpc`. Pi asks about nothing by itself, so an extension loaded for this
// session alone does the asking and brings our tools. Without it, no message is ever sent.
import { fileURLToPath } from 'node:url';
import { AgentFault, Child, agentEnv, kindOf } from './process.mjs';

const OURS = /^mcp__blood_xr__/;
const EXTENSION = fileURLToPath(new URL('./pi-extension.js', import.meta.url));

export class PiAgent {
  #ctx; #child; #waiting = new Map(); #id = 0; #turn = null; #session;

  constructor(ctx) { this.#ctx = ctx; }

  async open(resume) {
    const { exe, cwd, door, instructions, model, effort } = this.#ctx;
    const make = (session) => {
      const args = ['--mode', 'rpc', '--no-approve', '--extension', EXTENSION, '--append-system-prompt', instructions, ...(model ? ['--model', model] : []), ...(effort ? ['--thinking', effort] : []), ...(session ? ['--session', session] : [])];
      const child = this.#child = new Child(exe, args, { cwd, env: agentEnv({ BXR_LIVE_JOIN: door.folder, BXR_LIVE_NODE: process.execPath }), calm: this.#ctx.calm });
      child.on('message', (m) => this.#hear(m, child));
      child.on('exit', () => {
        for (const w of this.#waiting.values()) w.fail(crashed(child));
        this.#waiting.clear();
        this.#turn?.fail(crashed(child));
      });
      return child;
    };
    let resumed = !!resume, state;
    make(resume);
    try { state = await this.#request('get_state'); } catch (e) {
      if (!resume) throw e;
      resumed = false;
      make(null);
      state = await this.#request('get_state');
    }
    const { commands = [] } = await this.#request('get_commands');
    if (!commands.some((c) => c.name === 'blood-xr-asks')) throw new AgentFault('tools', 'It did not load the extension that asks before it acts, so nothing was sent to it.');
    if (!state.model) throw new AgentFault('signed_out', '');
    this.#session = state.sessionId;
    const { models = [] } = await this.#request('get_available_models').catch(() => ({}));
    const id = (m) => (m.provider ? `${m.provider}/${m.id}` : m.id);
    const list = models.map((m) => ({
      id: id(m), name: String(m.name ?? m.id), about: String(m.provider ?? ''), older: false,
      efforts: m.reasoning ? Object.entries({ off: 'off', minimal: 'minimal', low: 'low', medium: 'medium', high: 'high', ...m.thinkingLevelMap }).filter(([, v]) => v !== null).map(([k]) => k) : [],
    }));
    const now = id(state.model);
    return { session: this.#session, resumed, models: [...list.filter((m) => m.id === now), ...list.filter((m) => m.id !== now)], model: now, effort: state.thinkingLevel ?? effort ?? '' };
  }

  #request(type, fields = {}, seconds = 60) {
    const id = `bxr-${++this.#id}`;
    if (this.#child.exited) return Promise.reject(crashed(this.#child));
    return new Promise((done, fail) => {
      const timer = setTimeout(() => { this.#waiting.delete(id); fail(new AgentFault('failed', `It didn't answer "${type}" in ${seconds} seconds.`)); }, seconds * 1000);
      this.#waiting.set(id, { done: (v) => { clearTimeout(timer); done(v); }, fail: (e) => { clearTimeout(timer); fail(e); } });
      this.#child.send({ id, type, ...fields });
    });
  }

  turn(text) {
    return new Promise((done, fail) => {
      this.#turn = { text: '', error: null, stopping: false, done: (v) => { this.#turn = null; done(v); }, fail: (e) => { this.#turn = null; fail(e); } };
      this.#request('prompt', { message: text }).catch((e) => this.#turn?.fail(e));
    });
  }

  async #hear(m, child) {
    if (child !== this.#child) return;
    const turn = this.#turn, { progress, step, stepped, ask } = this.#ctx;
    if (m.type === 'response') {
      const w = this.#waiting.get(m.id);
      this.#waiting.delete(m.id);
      if (m.success) w?.done(m.data ?? {}); else w?.fail(new AgentFault(kindOf(m.error ?? ''), m.error ?? ''));
    } else if (m.type === 'extension_ui_request') {
      if (m.method === 'confirm') {
        let request = null;
        try { request = JSON.parse(m.message); } catch { /* another extension's own words */ }
        const yes = await ask(m.title === 'blood-xr' && request ? request : { what: 'tool', title: String(m.title), text: String(m.message ?? ''), more: {} });
        child.send({ type: 'extension_ui_response', id: m.id, confirmed: yes });
      } else if (['select', 'input', 'editor'].includes(m.method)) child.send({ type: 'extension_ui_response', id: m.id, cancelled: true });
    } else if (!turn) return;
    else if (m.type === 'message_update' && m.assistantMessageEvent?.type === 'text_delta') progress({ text: m.assistantMessageEvent.delta });
    else if (m.type === 'tool_execution_start') {
      progress({ doing: String(m.toolName).replace(OURS, '') });
      if (!OURS.test(m.toolName)) step(m.toolCallId, ...plainly(String(m.toolName), m.args ?? {}));
    } else if (m.type === 'tool_execution_end') stepped(m.toolCallId, { content: m.result?.content ?? [], failed: m.isError === true });
    else if (m.type === 'message_end' && m.message?.role === 'assistant') {
      const said = (m.message.content ?? []).filter((c) => c.type === 'text').map((c) => c.text).join('').trim();
      if (said) turn.text = said;
      turn.error = m.message.stopReason === 'error' ? m.message.errorMessage ?? 'It gave no reason.' : null;
    } else if (m.type === 'agent_settled') {
      if (turn.stopping || m.aborted) turn.done({ text: '', stopped: true, session: this.#session });
      else if (turn.error) turn.fail(new AgentFault(kindOf(turn.error), turn.error));
      else turn.done({ text: turn.text, stopped: false, session: this.#session });
    }
  }

  /** Adds to the turn that is running. */
  async steer(text) {
    if (!this.#turn || this.#turn.stopping) return false;
    await this.#request('steer', { message: text }, 20);
    return true;
  }

  calm() { this.#child?.calm(); }

  stop() {
    if (!this.#turn) return;
    this.#turn.stopping = true;
    this.#request('clear_queue').catch(() => {});
    this.#request('abort').catch(() => {});
  }

  async close() { await this.#child?.close(); }
}

const crashed = (child) => Object.assign(new AgentFault(kindOf(child.errors) === 'old' ? 'old' : 'crashed', ''), { errors: child.errors, code: child.code });

/** A call of one of its own tools, as `steps.mjs` knows them. */
function plainly(tool, a) {
  if (tool === 'bash') return ['command', { command: a.command }];
  if (tool === 'edit') return ['edit', { files: (a.edits ?? [a]).map((e) => ({ path: a.path, before: e.oldText, after: e.newText })) }];
  if (tool === 'write') return ['edit', { files: [{ path: a.path, after: a.content }] }];
  if (tool === 'read') return ['read', { path: a.path }];
  if (['grep', 'find', 'ls'].includes(tool)) return ['search', { what: a.pattern ?? '', where: a.path }];
  return [tool, a];
}
