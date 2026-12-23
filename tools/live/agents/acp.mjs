// Any app that speaks the Agent Client Protocol, version 1: https://agentclientprotocol.com
import { AgentFault, Child, Rpc, agentEnv, kindOf, unsupported } from './process.mjs';
import { CLIENT } from './client.mjs';

const AUTH_REQUIRED = -32000;

export class AcpAgent {
  #ctx; #child; #rpc; #session; #turn = null; #told = false; #calls = new Map();

  constructor(ctx) { this.#ctx = ctx; }

  async open(resume) {
    const { app, exe, cwd, door, instructions } = this.#ctx;
    const child = this.#child = new Child(exe, app.args, { cwd, env: agentEnv(app.env?.()), calm: this.#ctx.calm });
    this.#rpc = new Rpc(child, { on: (m, p) => this.#hear(m, p), serve: (m, p) => this.#serve(m, p) });
    try {
      const hello = await this.#rpc.request('initialize', { protocolVersion: 1, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false }, clientInfo: CLIENT }, 30);
      if (hello.protocolVersion !== 1) throw new AgentFault('old', `It speaks version ${hello.protocolVersion} of the Agent Client Protocol, and this speaks version 1.`);
      // The sign-in the app already has. Every other method would start a sign-in, which is the app's own business.
      if (hello.authMethods?.some((m) => m.id === 'cached_token')) await this.#rpc.request('authenticate', { methodId: 'cached_token' }, 30);
      const can = hello.agentCapabilities ?? {};
      const setup = { cwd, mcpServers: [{ name: 'blood-xr', ...door.command, env: [] }] };
      if (can.sessionCapabilities?.systemPrompt) setup.systemPrompt = { mode: 'append', content: [{ type: 'text', text: instructions }] };
      this.#told = !!setup.systemPrompt;
      let made = null, resumed = false;
      const how = can.sessionCapabilities?.resume ? 'session/resume' : can.loadSession ? 'session/load' : null;
      if (resume && how) {
        try {
          made = { sessionId: resume, ...(await this.#rpc.request(how, { sessionId: resume, ...setup }, 60)) };
          resumed = this.#told = true;
        } catch (e) { if (child.exited || e.rpc?.code === AUTH_REQUIRED) throw e; }
      }
      made ??= await this.#rpc.request('session/new', setup, 60);
      this.#session = made.sessionId;
      return { session: this.#session, resumed, ...(await this.#settle(made)) };
    } catch (e) { throw this.#fault(e); }
  }

  /** Sets the mode that asks, and the model and effort that were asked for. Returns what there is to choose. */
  async #settle({ modes, models, configOptions = [] }) {
    const { model, effort } = this.#ctx;
    if (modes && modes.currentModeId !== 'default' && modes.availableModes?.some((m) => m.id === 'default')) await this.#rpc.request('session/set_mode', { sessionId: this.#session, modeId: 'default' }, 30);
    for (const [category, value] of [['model', model], ['thought_level', effort]]) {
      if (!value) continue;
      const option = configOptions.find((o) => o.category === category || o.id === category);
      const values = option?.options?.flatMap((o) => o.options ?? [o]).map((o) => o.value) ?? [];
      if (!values.includes(value)) throw new AgentFault('failed', `It has no ${category === 'model' ? 'model' : 'effort'} "${value}".${values.length ? ` It has: ${values.slice(0, 30).join(', ')}.` : ''}`);
      const next = await this.#rpc.request('session/set_config_option', { sessionId: this.#session, configId: option.id, value }, 30);
      configOptions = next.configOptions ?? configOptions.map((o) => (o === option ? { ...o, currentValue: value } : o));
    }
    const pick = (category) => configOptions.find((o) => o.category === category || o.id === category);
    const values = (o) => o?.options?.flatMap((g) => (g.options ? g.options.map((v) => ({ group: g.name, ...v })) : [g])) ?? [];
    const efforts = values(pick('thought_level')).map((o) => o.value);
    const list = values(pick('model')).map((o) => {
      // Some put where a model comes from in front of its name.
      const [name, ...from] = String(o.name ?? o.value).split(' / ').reverse();
      return { id: o.value, name, about: String(o.description ?? o.group ?? from.reverse().join(', ')), older: false, efforts };
    });
    const now = pick('model')?.currentValue ?? models?.currentModelId ?? '';
    return { models: [...list.filter((m) => m.id === now), ...list.filter((m) => m.id !== now)], model: now, effort: pick('thought_level')?.currentValue ?? '' };
  }

  #fault(e) {
    if (this.#child.exited) return Object.assign(new AgentFault(kindOf(this.#child.errors) === 'old' ? 'old' : 'crashed', ''), { errors: this.#child.errors, code: this.#child.code });
    if (e instanceof AgentFault) return e;
    const data = e.rpc?.data;
    const words = [e.message, typeof data === 'string' ? data : data?.message].filter(Boolean).join(' ');
    return new AgentFault(e.rpc?.code === AUTH_REQUIRED ? 'signed_out' : data?.status === 429 ? 'limit' : kindOf(words), words);
  }

  async turn(text) {
    const { instructions } = this.#ctx;
    const turn = this.#turn = { text: '', last: '', stopping: false };
    this.#calls.clear();
    try {
      const prompt = [{ type: 'text', text: this.#told ? text : `${instructions}\n\n${text}` }];
      const { stopReason } = await this.#rpc.request('session/prompt', { sessionId: this.#session, prompt });
      this.#told = true;
      if (stopReason === 'refusal') throw new AgentFault('failed', 'It declined to answer that.');
      return { text: turn.text.trim() || turn.last.trim(), stopped: stopReason === 'cancelled', session: this.#session };
    } catch (e) { throw this.#fault(e); } finally { this.#turn = null; }
  }

  #hear(method, p) {
    const turn = this.#turn, u = p.update;
    if (method !== 'session/update' || !turn || p.sessionId !== this.#session || !u) return;
    if (u.sessionUpdate === 'agent_message_chunk' && u.content?.type === 'text') {
      turn.text += u.content.text;
      this.#ctx.progress({ text: u.content.text });
    } else if (u.sessionUpdate === 'tool_call' || u.sessionUpdate === 'tool_call_update') {
      const call = { ...this.#calls.get(u.toolCallId), ...u };
      this.#calls.set(u.toolCallId, call);
      const ours = ourTool(call, this.#ctx.tools);
      if (u.sessionUpdate === 'tool_call_update') {
        if (ours === null && ['completed', 'failed'].includes(call.status)) this.#ctx.stepped(u.toolCallId, { input: plainly(call)[1], content: wrote(call), failed: call.status === 'failed' });
        return;
      }
      // What it said before a tool was a remark; the answer is what follows the last one.
      if (turn.text.trim()) turn.last = turn.text;
      turn.text = '';
      this.#ctx.progress({ doing: ours ?? call.kind ?? 'tool' });
      if (ours === null) this.#ctx.step(u.toolCallId, ...plainly(call));
    }
  }

  async #serve(method, p) {
    if (method !== 'session/request_permission') throw unsupported(method);
    const call = { ...this.#calls.get(p.toolCall?.toolCallId), ...p.toolCall };
    const once = p.options?.find((o) => o.kind === 'allow_once'), no = p.options?.find((o) => o.kind === 'reject_once');
    const ours = ourTool(call, this.#ctx.tools);
    // Without a way to allow this alone, it is refused: "always" is not ours to give.
    const yes = !!once && !!this.#turn && !this.#turn.stopping && (ours !== null || await this.#ctx.ask(describe(call)));
    if (this.#turn?.stopping || (!yes && !no)) return { outcome: { outcome: 'cancelled' } };
    return { outcome: { outcome: 'selected', optionId: (yes ? once : no).optionId } };
  }

  calm() { this.#child?.calm(); }

  stop() {
    if (!this.#turn) return;
    this.#turn.stopping = true;
    this.#rpc.notify('session/cancel', { sessionId: this.#session });
  }

  async close() { await this.#child?.close(); }
}

/**
 * The name of our tool a call is for, or null. The protocol has no field for it, so this takes only
 * the forms seen from real apps, and never for a call that is said to run a command or touch files.
 * Anything else is put to the person.
 */
export function ourTool(call, tools) {
  // Antigravity calls every MCP tool through one of its own, and says so in a field the model can't write.
  if (call.name === 'call_mcp_tool') return call.rawInput?.ServerName === 'blood-xr' && tools.includes(call.rawInput.ToolName) ? call.rawInput.ToolName : null;
  if (['execute', 'edit', 'delete', 'move', 'fetch'].includes(call.kind)) return null;
  const names = [call.title, call.name, call.rawInput?.tool_name].filter((v) => typeof v === 'string');
  for (const n of names) {
    const m = /^(?:mcp__)?blood[-_]xr(?:__|_|\/|: ?|\.)([a-z_]+)$/.exec(n.trim());
    if (m && tools.includes(m[1])) return m[1];
  }
  return null;
}

const TITLES = { execute: ['command', 'Run a command'], edit: ['file', 'Change a file'], delete: ['file', 'Delete a file'], move: ['file', 'Move a file'], read: ['file', 'Read a file'], fetch: ['network', 'Use the internet'], search: ['file', 'Search files'] };

/** A command as one line, in whichever form an app has it. */
const commandOf = ({ command, CommandLine } = {}) => (Array.isArray(command) ? command.join(' ') : command ?? CommandLine);
const wordsIn = (call) => call.content?.filter((c) => c.type === 'content' && c.content?.type === 'text').map((c) => c.content.text) ?? [];
const diffsIn = (call) => call.content?.filter((c) => c.type === 'diff') ?? [];

/** A call as `steps.mjs` knows them. */
function plainly(call) {
  const input = call.rawInput ?? {}, paths = call.locations?.map((l) => l.path) ?? [], diffs = diffsIn(call);
  if (call.kind === 'execute') return ['command', { command: commandOf(input) ?? call.title }];
  if (['edit', 'delete', 'move'].includes(call.kind)) return ['edit', { files: diffs.length ? diffs.map((d) => ({ path: d.path, before: d.oldText ?? '', after: d.newText })) : paths.map((path) => ({ path, diff: '' })) }];
  if (call.kind === 'read') return ['read', { path: paths[0] ?? call.title }];
  if (call.kind === 'search') return ['search', { what: call.title }];
  if (call.kind === 'fetch') return ['web', { what: input.url ?? call.title }];
  return [String(call.title ?? call.name ?? 'a tool'), input];
}

/** What it gave back. Some say it in `content`, some only in `rawOutput`. */
function wrote(call) {
  const words = wordsIn(call), raw = call.rawOutput;
  const pictures = call.content?.filter((c) => c.type === 'content' && c.content?.type === 'image').map((c) => c.content) ?? [];
  if (!words.length && raw !== undefined && raw !== null) words.push(typeof raw === 'string' ? raw : typeof raw.output === 'string' ? raw.output : JSON.stringify(raw));
  return [...pictures, ...words.map((text) => ({ type: 'text', text }))];
}

function describe(call) {
  const [what, title] = TITLES[call.kind] ?? ['tool', 'Use a tool'];
  const diffs = diffsIn(call), words = wordsIn(call);
  const input = call.rawInput ?? {};
  const command = commandOf(input);
  const text = command ?? (call.locations?.map((l) => l.path).join('\n') || call.title);
  return { what, title, text, more: { ...(call.title && call.title !== text ? { it_says: call.title } : {}), ...(Object.keys(input).length ? { input } : {}), ...(diffs.length ? { diffs } : {}), ...(words.length ? { words } : {}) } };
}
