// Codex through `codex app-server`: JSON-RPC without the version field, on standard input and output.
import { AgentFault, Child, Rpc, agentEnv, kindOf, unsupported } from './process.mjs';
import { CLIENT } from './client.mjs';

export class CodexAgent {
  #ctx; #child; #rpc; #thread = null; #models = []; #early = []; #turn = null; #items = new Map();

  constructor(ctx) { this.#ctx = ctx; }

  async open(resume) {
    const { exe, cwd, door, instructions, model } = this.#ctx;
    const child = this.#child = new Child(exe, ['app-server'], { cwd, env: agentEnv(), calm: this.#ctx.calm });
    this.#rpc = new Rpc(child, { on: (m, p) => this.#hear(m, p), serve: (m, p) => this.#serve(m, p), version: null });
    child.on('exit', () => this.#turn?.fail(crashed(child)));
    try {
      await this.#rpc.request('initialize', { clientInfo: CLIENT }, 30);
      this.#rpc.notify('initialized');
      const { account, requiresOpenaiAuth } = await this.#rpc.request('account/read', { refreshToken: false }, 30);
      if (!account && requiresOpenaiAuth) throw new AgentFault('signed_out', '');
      this.#models = await this.#list();
      const settings = {
        cwd, approvalPolicy: 'untrusted', approvalsReviewer: 'user', sandbox: 'read-only', developerInstructions: instructions, ...(model ? { model } : {}),
        config: { mcp_servers: { 'blood-xr': { ...door.command, default_tools_approval_mode: 'approve', required: true } } },
      };
      if (resume) {
        try {
          const was = await this.#rpc.request('thread/resume', { threadId: resume, excludeTurns: true, ...settings }, 60);
          this.#opened(was.thread.id);
          return { session: was.thread.id, resumed: true, ...this.#using(was) };
        } catch (e) { if (child.exited) throw e; }
      }
      const made = await this.#rpc.request('thread/start', { ...settings, serviceName: CLIENT.name }, 60);
      this.#opened(made.thread.id);
      return { session: made.thread.id, resumed: false, ...this.#using(made) };
    } catch (e) { throw e.kind && e.kind !== 'crashed' ? e : child.exited ? crashed(child) : new AgentFault(kindOf(e.message), e.message); }
  }

  async #list() {
    // Older versions can't say, and work without.
    const { data = [] } = await this.#rpc.request('model/list', {}, 30).catch(() => ({}));
    const list = data.filter((m) => !m.hidden).map((m) => ({
      id: m.id, name: String(m.displayName ?? m.id).replaceAll('-', ' ').replace(/^GPT /, 'GPT-'), about: String(m.description ?? ''), older: false,
      efforts: (m.supportedReasoningEfforts ?? []).map((e) => e.reasoningEffort), first: m.isDefault === true,
    }));
    return [...list.filter((m) => m.first), ...list.filter((m) => !m.first)];
  }

  #using({ model, reasoningEffort }) {
    return { models: this.#models, model: model ?? this.#ctx.model ?? '', effort: this.#ctx.effort ?? reasoningEffort ?? '' };
  }

  #opened(thread) {
    this.#thread = thread;
    for (const p of this.#early.splice(0)) if (p.threadId === thread) this.#interrupt(p.turn.id);
  }

  turn(text) {
    const { effort } = this.#ctx;
    this.#items.clear();
    return new Promise((done, fail) => {
      const turn = this.#turn = { id: null, others: [], text: '', stopping: false, done: (v) => { this.#turn = null; done(v); }, fail: (e) => { this.#turn = null; fail(e); } };
      if (this.#child.exited) return turn.fail(crashed(this.#child));
      this.#rpc.request('turn/start', { threadId: this.#thread, input: [{ type: 'text', text }], ...(effort ? { effort } : {}) }, 60).then(
        (r) => {
          turn.id = r.turn?.id;
          for (const id of turn.others) if (id !== turn.id) this.#interrupt(id);
          if (turn.stopping) this.stop();
        },
        (e) => turn.fail(e.kind ? crashed(this.#child) : new AgentFault(kindOf(e.message), e.message)),
      );
    });
  }

  #hear(method, p) {
    const { progress, step, stepped } = this.#ctx;
    const turn = this.#turn;
    // News can come with the answer that names the thread, before that has been read.
    if (this.#thread === null && method === 'turn/started') this.#early.push(p);
    if (p.threadId && p.threadId !== this.#thread) return;
    if (method === 'turn/started') {
      // Only something the person said may start a turn. Whose it is may not be known yet.
      if (turn && !turn.id) turn.others.push(p.turn.id);
      else if (p.turn.id !== turn?.id) this.#interrupt(p.turn.id);
    }
    if (!turn || (turn.id && p.turnId && p.turnId !== turn.id)) return;
    if (method === 'item/agentMessage/delta') progress({ text: p.delta });
    else if (method === 'item/started') {
      this.#items.set(p.item.id, p.item);
      const doing = { mcpToolCall: p.item.tool, commandExecution: 'command', fileChange: 'file', webSearch: 'search' }[p.item.type];
      if (doing) progress({ doing });
      const call = plainly(p.item);
      if (call) step(p.item.id, ...call);
    } else if (method === 'item/completed') {
      if (p.item.type === 'agentMessage' && p.item.text) turn.text = p.item.text;
      const call = plainly(p.item), { status, error, exitCode, result, aggregatedOutput: wrote } = p.item;
      const words = wrote ?? error?.message;
      if (call) {
        stepped(p.item.id, {
          input: call[1], content: [...(result?.content ?? []), ...(words ? [{ type: 'text', text: words }] : []), ...(exitCode ? [{ type: 'text', text: `It ended with exit code ${exitCode}.` }] : [])],
          failed: ['failed', 'declined'].includes(status), refused: status === 'declined',
        });
      }
    } else if (method === 'turn/completed' && (!turn.id || p.turn.id === turn.id)) {
      const { status, error } = p.turn;
      if (status === 'failed') {
        const info = error?.codexErrorInfo, words = error?.message ?? '';
        turn.fail(new AgentFault(info === 'usageLimitExceeded' ? 'limit' : info === 'unauthorized' ? 'signed_out' : kindOf(words), words));
      } else turn.done({ text: turn.text, stopped: status === 'interrupted', session: this.#thread });
    }
  }

  async #serve(method, p) {
    const { ask } = this.#ctx;
    const why = p.reason ? { reason: p.reason } : {};
    if (method === 'item/commandExecution/requestApproval') {
      const net = p.networkApprovalContext;
      const yes = await ask(net
        ? { what: 'network', title: 'Use the internet', text: `${net.protocol ?? ''} ${net.host ?? ''}`.trim(), more: { ...net, ...why } }
        : { what: 'command', title: 'Run a command', text: p.command ?? this.#items.get(p.itemId)?.command, more: { command: p.command, ...(p.cwd === this.#ctx.cwd ? {} : { in: p.cwd }), ...why } });
      return { decision: yes ? 'accept' : 'decline' };
    }
    if (method === 'item/fileChange/requestApproval') {
      const changes = this.#items.get(p.itemId)?.changes;
      // `grantRoot` would allow every later write under a folder; only one change at a time is offered here.
      if (p.grantRoot || !changes?.length) return { decision: 'decline' };
      const yes = await ask({ what: 'file', title: 'Change files', text: changes.map((c) => c.path).join('\n'), more: { changes, ...why } });
      return { decision: yes ? 'accept' : 'decline' };
    }
    if (method === 'mcpServer/elicitation/request') {
      const meta = p._meta ?? {};
      const fields = Object.keys(p.requestedSchema?.properties ?? {});
      if (meta.codex_approval_kind !== 'mcp_tool_call' || fields.length) return { action: 'decline', content: null };
      const yes = p.serverName === 'blood-xr' || await ask({ what: 'tool', title: `Use a tool of ${p.serverName}`, text: p.message, more: meta.tool_params ?? {} });
      return yes ? { action: 'accept', content: {} } : { action: 'decline', content: null };
    }
    // Wider access for the rest of a turn is more than one request.
    if (method === 'item/permissions/requestApproval') return { permissions: {}, scope: 'turn' };
    if (method === 'item/tool/requestUserInput') return { answers: {} };
    if (method === 'execCommandApproval' || method === 'applyPatchApproval') return { decision: 'denied' };
    throw unsupported(method);
  }

  /** Adds to the turn that is running. Versions that can't say so. */
  async steer(text) {
    const turn = this.#turn;
    if (!turn?.id || turn.stopping) return false;
    await this.#rpc.request('turn/steer', { threadId: this.#thread, expectedTurnId: turn.id, input: [{ type: 'text', text }] }, 20);
    return true;
  }

  calm() { this.#child?.calm(); }

  stop() {
    const turn = this.#turn;
    if (!turn) return;
    turn.stopping = true;
    if (turn.id) this.#interrupt(turn.id);
  }

  #interrupt(turnId) { this.#rpc.request('turn/interrupt', { threadId: this.#thread, turnId }).catch(() => {}); }

  async close() { await this.#child?.close(); }
}

const crashed = (child) => Object.assign(new AgentFault(kindOf(child.errors) === 'old' ? 'old' : 'crashed', ''), { errors: child.errors, code: child.code });

/** An item that is a call of a tool, as `steps.mjs` knows them. Ours are heard of where they run. */
function plainly(item) {
  if (item.type === 'commandExecution') return ['command', { command: item.command }];
  if (item.type === 'fileChange') return ['edit', { files: (item.changes ?? []).map((c) => ({ path: c.path, diff: String(c.diff ?? '') })) }];
  if (item.type === 'webSearch') return ['web', { what: item.query }];
  if (item.type === 'mcpToolCall' && item.server !== 'blood-xr') return [`${item.server}: ${item.tool}`, item.arguments ?? {}];
  return null;
}
