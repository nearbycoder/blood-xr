// Claude Code through `claude -p`, with JSON messages in and out. One process a turn: it ends with
// the answer, so nothing it left in the background can begin another turn on its own. The next one
// resumes the same conversation by its id. It is started ahead of time and waits, so that the person
// doesn't: until it is sent their words it asks nothing of a model.
import { randomUUID } from 'node:crypto';
import { Chooser } from './chooser.mjs';
import { AgentFault, Child, agentEnv, kindOf } from './process.mjs';

const SERVER = 'mcp__blood-xr__';
// These ask even where the person's own settings allow them, because here the words that led to
// them may have come from a world.
const ASK = ['Bash', 'PowerShell', 'Edit', 'Write', 'NotebookEdit', 'WebFetch', 'WebSearch'];

// Leaves out what could start work later or elsewhere: schedules, background agents, other sessions.
// Asks for the list of models and nothing else: no turn, no tools, and nobody's hooks.
const LIST = ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--strict-mcp-config', '--tools', '', '--settings', '{"disableAllHooks":true}', '--no-session-persistence'];
// In case it doesn't answer. These names always mean the newest of their kind.
const ALWAYS = ['opus', 'fable', 'sonnet', 'haiku'].map((id) => ({ id, name: id[0].toUpperCase() + id.slice(1), about: 'The newest one', older: false, efforts: [] }));

const TOOLS = ['Read', 'Glob', 'Grep', 'Edit', 'Write', 'Bash', 'WebFetch', 'WebSearch', 'Skill'];

export class ClaudeAgent {
  #ctx; #child = null; #session = null; #stopped = false; #args; #models = []; #next = null; #closed = false; #calm = false; #added = new Map();

  constructor(ctx) { this.#ctx = ctx; this.#calm = ctx.calm === true; }

  async open(resume) {
    const { door, instructions, tools, model, effort, kept } = this.#ctx;
    this.#session = resume ?? null;
    this.#models = await this.#list();
    if (kept && model && !this.#models.some((m) => m.id === model)) throw new AgentFault('failed', `It has no model "${model}".`);
    const servers = door.put('claude.json', JSON.stringify({ mcpServers: { 'blood-xr': { type: 'stdio', ...door.command } } }));
    this.#args = [
      '-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--include-partial-messages', '--replay-user-messages',
      '--permission-mode', 'manual', '--permission-prompt-tool', `${SERVER}approve`, '--settings', JSON.stringify({ permissions: { ask: ASK } }),
      '--tools', TOOLS.join(','), '--allowed-tools', tools.map((t) => SERVER + t).join(','), '--strict-mcp-config', '--mcp-config', servers,
      '--append-system-prompt', instructions, ...(model ? ['--model', model] : []), ...(effort ? ['--effort', effort] : []),
    ];
    this.#prepare();
    // Its own default comes first in its list. The first turn says which model it really is.
    return { session: this.#session, resumed: !!resume, models: this.#models, model: model ?? this.#models[0]?.id ?? '', effort: effort ?? '' };
  }

  #start() {
    const { exe, cwd } = this.#ctx;
    const args = [...this.#args, ...(this.#session ? ['--resume', this.#session] : [])];
    return new Child(exe, args, { cwd, env: agentEnv({ CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: '1' }), calm: this.#calm });
  }

  #prepare() { if (!this.#closed) this.#next = this.#start(); }

  async #list() {
    const child = new Child(this.#ctx.exe, LIST, { cwd: this.#ctx.cwd, env: agentEnv() });
    const answer = await new Promise((done) => {
      const timer = setTimeout(done, 10_000);
      const end = (v) => { clearTimeout(timer); done(v); };
      child.on('message', (m) => { if (m.type === 'control_response') end(m.response?.response?.models); });
      child.on('exit', () => end());
      child.send({ type: 'control_request', request_id: 'models', request: { subtype: 'initialize' } });
    });
    child.close(0);
    if (!Array.isArray(answer) || !answer.length) return ALWAYS;
    const own = answer.find((m) => m.value === 'default')?.resolvedModel;
    const list = answer.filter((m) => m.value !== 'default').map((m) => ({
      id: String(m.value), name: String(m.displayName ?? m.value), about: String(m.description ?? ''), older: m.overflow === true, efforts: m.supportedEffortLevels ?? [], full: m.resolvedModel,
    }));
    return [...list.filter((m) => m.full === own), ...list.filter((m) => m.full !== own)];
  }

  async turn(text) {
    const { progress, step, stepped, writing, coming } = this.#ctx;
    let call = { name: '', json: '' };
    this.#stopped = false;
    this.#added.clear();
    // One that gave up while it waited is replaced, and then says why.
    const child = this.#child = this.#next && !this.#next.exited ? this.#next : this.#start();
    this.#next = null;
    let result = null, broken = null;
    const announced = new Set();
    const doing = (block) => {
      if (block?.type !== 'tool_use' || announced.has(block.id)) return;
      if (block.id) announced.add(block.id);
      progress({ doing: String(block.name).replace(SERVER, '') });
    };
    child.on('message', (m) => {
      if (m.parent_tool_use_id) return;
      // It says a message back when it has taken it up.
      if (m.type === 'user' && this.#added.delete(m.uuid)) return;
      if (m.type === 'system' && m.subtype === 'init') {
        const ours = m.mcp_servers?.find((s) => s.name === 'blood-xr');
        const now = this.#models.find((x) => x.full === m.model || x.id === m.model);
        if (m.session_id) this.#ctx.began?.(m.session_id);
        if (m.model) this.#ctx.using?.({ model: now?.id ?? m.model });
        if (!ours || ['failed', 'disabled', 'needs-auth'].includes(ours.status)) { broken = new AgentFault('tools', 'It started, but could not reach the tools for the world.'); child.interrupt(); }
      } else if (m.type === 'stream_event' && m.event?.delta?.type === 'text_delta') progress({ text: m.event.delta.text });
      else if (m.type === 'stream_event' && m.event?.delta?.type === 'input_json_delta') {
        const more = m.event.delta.partial_json;
        writing?.({ more });
        coming?.(call.name, call.json += more);
      }
      // It can take a while to write down all that a tool is to do, so what it is for is said before.
      else if (m.type === 'stream_event' && m.event?.type === 'content_block_start') {
        doing(m.event.content_block);
        const { type, name, id } = m.event.content_block ?? {};
        call = { name: type === 'tool_use' ? String(name).replace(SERVER, '') : '', json: '' };
        if (call.name) { writing?.({ tool: call.name, id }); coming?.(call.name, ''); }
      }
      else if (m.type === 'assistant') {
        for (const block of m.message?.content ?? []) {
          doing(block);
          if (block.type === 'tool_use' && !String(block.name).startsWith(SERVER)) step(block.id, ...plainly(block.name, block.input ?? {}));
        }
      } else if (m.type === 'user' && Array.isArray(m.message?.content)) {
        for (const block of m.message.content) if (block.type === 'tool_result') {
          writing?.({ ended: block.tool_use_id });
          stepped(block.tool_use_id, { content: contentOf(block.content), failed: block.is_error === true });
        }
      } else if (m.type === 'result' && !result) {
        // What it was told too late to take up in this answer gets one of its own.
        const late = [...this.#added.values()];
        this.#added.clear();
        if (late.includes(false) && !m.is_error && !this.#stopped) return;
        result = m;
        // Unless it needn't any more: then it must not begin.
        child.close(late.length ? 0 : 4000);
      }
    });
    child.send({ type: 'user', message: { role: 'user', content: [{ type: 'text', text }] } });
    await child.done;
    this.#child = null;
    if (broken) throw broken;
    if (this.#stopped) { this.#session = result?.session_id ?? this.#session; this.#prepare(); return { text: '', stopped: true, session: this.#session }; }
    if (!result) throw Object.assign(new AgentFault(kindOf(child.errors) === 'old' ? 'old' : 'crashed', ''), { errors: child.errors, code: child.code });
    const words = String(result.result ?? result.errors?.join('\n') ?? '');
    if (result.is_error) {
      // A conversation that is gone is not a reason to fail for ever.
      if (/no conversation found/i.test(words)) throw new AgentFault('gone', words);
      // After a limit this goes on being used.
      if (kindOf(words) === 'limit') this.#prepare();
      throw new AgentFault(kindOf(words), words || String(result.subtype));
    }
    this.#session = result.session_id;
    this.#prepare();
    return { text: words, stopped: false, session: this.#session };
  }

  /** Adds to the turn that is running. It is taken up between two steps, or gets an answer of its own afterwards, unless it is `only` for that turn. */
  async steer(text, only = false) {
    const child = this.#child;
    if (!child || child.exited || child.closing || this.#stopped) return false;
    const uuid = randomUUID();
    this.#added.set(uuid, only);
    child.send({ type: 'user', uuid, message: { role: 'user', content: [{ type: 'text', text }] } });
    return true;
  }

  calm() {
    this.#calm = true;
    this.#child?.calm();
    this.#next?.calm();
  }

  /** Someone to choose among pictures in its place, see chooser.mjs. */
  chooser() { return new Chooser(this.#ctx.exe, this.#models.some((m) => m.id === 'sonnet') ? 'sonnet' : null); }

  stop() {
    const child = this.#child;
    if (!child) return;
    this.#stopped = true;
    child.interrupt();
    setTimeout(() => child.close(0), 4000).unref();
  }

  async close() {
    this.#closed = true;
    this.stop();
    await Promise.all([this.#child?.close(0), this.#next?.close(0)]);
  }
}

/** What `--permission-prompt-tool` calls: the tool it wants, to be allowed once or refused. */
export function approveTool(ask) {
  return {
    definition: {
      name: 'approve', description: 'For the app itself, which calls this to ask the person about a tool. Never call it yourself.',
      inputSchema: { type: 'object', properties: { tool_name: { type: 'string' }, input: { type: 'object' }, tool_use_id: { type: 'string' } }, required: ['tool_name', 'input'] },
    },
    async call({ tool_name: tool, input = {} }) {
      const yes = await ask(describe(String(tool), input));
      return { content: [{ type: 'text', text: JSON.stringify(yes ? { behavior: 'allow', updatedInput: input } : { behavior: 'deny', message: 'The person did not allow this. Carry on without it, or say what you need and why.' }) }] };
    },
  };
}

function describe(tool, input) {
  if (tool === 'Bash' || tool === 'PowerShell') return { what: 'command', title: 'Run a command', text: input.command, more: input };
  if (['Edit', 'Write', 'NotebookEdit'].includes(tool)) return { what: 'file', title: 'Change a file', text: input.file_path ?? input.notebook_path, more: input };
  if (tool === 'Read') return { what: 'file', title: 'Read a file outside the project', text: input.file_path, more: input };
  if (tool === 'WebFetch' || tool === 'WebSearch') return { what: 'network', title: 'Use the internet', text: input.url ?? input.query, more: input };
  return { what: 'tool', title: `Use ${tool}`, text: '', more: input };
}

/** A call of one of its own tools, as `steps.mjs` knows them. */
function plainly(tool, input) {
  const file = input.file_path ?? input.notebook_path;
  if (tool === 'Bash' || tool === 'PowerShell') return ['command', { command: input.command }];
  if (tool === 'Edit') return ['edit', { files: [{ path: file, before: input.old_string, after: input.new_string }] }];
  if (tool === 'Write' || tool === 'NotebookEdit') return ['edit', { files: [{ path: file, after: input.content ?? input.new_source }] }];
  if (tool === 'Read') return ['read', { path: file, ...(input.offset ? { about: `from line ${input.offset}` } : {}) }];
  if (tool === 'Grep' || tool === 'Glob') return ['search', { what: input.pattern, where: input.path ?? input.glob }];
  if (tool === 'WebFetch' || tool === 'WebSearch') return ['web', { what: input.url ?? input.query }];
  return [String(tool), input];
}

/** What a tool gave back, in the shape MCP has it. */
function contentOf(content) {
  if (typeof content === 'string') return [{ type: 'text', text: content }];
  return (Array.isArray(content) ? content : []).map((c) => (c.type === 'image' && c.source?.type === 'base64' ? { type: 'image', data: c.source.data, mimeType: c.source.media_type } : c));
}
