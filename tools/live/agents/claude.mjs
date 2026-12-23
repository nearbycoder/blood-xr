// Claude Code through `claude -p`, with JSON messages in and out. One process a turn: it ends with
// the answer, so nothing it left in the background can begin another turn on its own. The next one
// resumes the same conversation by its id.
import { AgentFault, Child, agentEnv, kindOf } from './process.mjs';

const SERVER = 'mcp__blood-xr__';
// These ask even where the person's own settings allow them, because here the words that led to
// them may have come from a world.
const ASK = ['Bash', 'PowerShell', 'Edit', 'Write', 'NotebookEdit', 'WebFetch', 'WebSearch'];

// Leaves out what could start work later or elsewhere: schedules, background agents, other sessions.
const TOOLS = ['Read', 'Glob', 'Grep', 'Edit', 'Write', 'Bash', 'WebFetch', 'WebSearch', 'Skill'];

export class ClaudeAgent {
  #ctx; #child = null; #session = null; #stopped = false; #args;

  constructor(ctx) { this.#ctx = ctx; }

  async open(resume) {
    const { door, instructions, tools, model, effort } = this.#ctx;
    this.#session = resume ?? null;
    const servers = door.put('claude.json', JSON.stringify({ mcpServers: { 'blood-xr': { type: 'stdio', ...door.command } } }));
    this.#args = [
      '-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--include-partial-messages',
      '--permission-mode', 'manual', '--permission-prompt-tool', `${SERVER}approve`, '--settings', JSON.stringify({ permissions: { ask: ASK } }),
      '--tools', TOOLS.join(','), '--allowed-tools', tools.map((t) => SERVER + t).join(','), '--strict-mcp-config', '--mcp-config', servers,
      '--append-system-prompt', instructions, ...(model ? ['--model', model] : []), ...(effort ? ['--effort', effort] : []),
    ];
    return { session: this.#session, resumed: !!resume };
  }

  async turn(text) {
    const { exe, cwd, progress } = this.#ctx;
    this.#stopped = false;
    const args = [...this.#args, ...(this.#session ? ['--resume', this.#session] : [])];
    const child = this.#child = new Child(exe, args, { cwd, env: agentEnv({ CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: '1' }) });
    let result = null, broken = null;
    child.on('message', (m) => {
      if (m.parent_tool_use_id) return;
      if (m.type === 'system' && m.subtype === 'init') {
        const ours = m.mcp_servers?.find((s) => s.name === 'blood-xr');
        if (!ours || ['failed', 'disabled', 'needs-auth'].includes(ours.status)) { broken = new AgentFault('tools', 'It started, but could not reach the tools for the world.'); child.interrupt(); }
      } else if (m.type === 'stream_event' && m.event?.delta?.type === 'text_delta') progress({ text: m.event.delta.text });
      else if (m.type === 'assistant') {
        for (const block of m.message?.content ?? []) if (block.type === 'tool_use') progress({ doing: String(block.name).replace(SERVER, '') });
      } else if (m.type === 'result' && !result) {
        result = m;
        child.close(4000);
      }
    });
    child.send({ type: 'user', message: { role: 'user', content: [{ type: 'text', text }] } });
    await child.done;
    this.#child = null;
    if (broken) throw broken;
    if (this.#stopped) { this.#session = result?.session_id ?? this.#session; return { text: '', stopped: true, session: this.#session }; }
    if (!result) throw Object.assign(new AgentFault(kindOf(child.errors) === 'old' ? 'old' : 'crashed', ''), { errors: child.errors, code: child.code });
    const words = String(result.result ?? result.errors?.join('\n') ?? '');
    if (result.is_error) {
      // A conversation that is gone is not a reason to fail for ever.
      if (/no conversation found/i.test(words)) throw new AgentFault('gone', words);
      throw new AgentFault(kindOf(words), words || String(result.subtype));
    }
    this.#session = result.session_id;
    return { text: words, stopped: false, session: this.#session };
  }

  stop() {
    const child = this.#child;
    if (!child) return;
    this.#stopped = true;
    child.interrupt();
    setTimeout(() => child.close(0), 4000).unref();
  }

  async close() { this.stop(); await this.#child?.close(0); }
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
