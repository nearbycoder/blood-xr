// Speaks as `pi --mode rpc` does, and loads the extension it is given as Pi would.
import { COMMAND, WROTE, act, args, conversation, eachMessage, mcp, send, set, told } from './common.mjs';

const option = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : null);
const resume = option('--session');
if (resume && !conversation.has(resume)) { console.error(`No session found matching '${resume}'`); process.exit(1); }

const waiting = new Map();
const commands = [], servers = [], gates = [];
if (!set().noExtension) {
  (await import(option('--extension'))).default({
    registerMcpServer: (name, server) => servers.push(server), registerCommand: (name) => commands.push({ name }), on: (event, f) => { if (event === 'tool_call') gates.push(f); },
  });
}
const tools = servers.length ? await mcp(servers[0]) : null;
const id = resume ?? conversation.start();
const MODELS = ['big', 'small'].map((id) => ({ id, name: `Pi ${id} 9`, provider: 'x', reasoning: true, thinkingLevelMap: { minimal: null, max: 'max' } }));
let next = 0, stop;
const confirm = (title, message) => new Promise((done) => { waiting.set(`u${++next}`, done); send({ type: 'extension_ui_request', id: `u${next}`, method: 'confirm', title, message }); });
const gate = async (toolName, input) => !(await gates[0]({ toolName, input }, { cwd: process.cwd(), ui: { confirm } }))?.block;

eachMessage(async (m) => {
  if (m.type === 'extension_ui_response') { waiting.get(m.id)?.(m.confirmed === true); return; }
  const reply = (data) => send({ type: 'response', id: m.id, command: m.type, success: true, data });
  if (m.type === 'get_state') reply({ sessionId: id, model: set().signedOut ? null : MODELS.find((x) => x.id === (option('--model') ?? 'x/small').split('/')[1]), thinkingLevel: option('--thinking') ?? 'off' });
  else if (m.type === 'get_available_models') reply({ models: MODELS });
  else if (m.type === 'get_commands') reply({ commands });
  else if (m.type === 'steer') { told.push(m.message); reply({}); }
  else if (m.type === 'abort') { stop?.(); reply({}); } else if (m.type === 'prompt') {
    reply({});
    const stopped = new Promise((done) => { stop = done; });
    conversation.add(id);
    const end = (text, error) => { send({ type: 'message_end', message: { role: 'assistant', content: [{ type: 'text', text }], stopReason: error ? 'error' : 'stop', errorMessage: error } }); send({ type: 'agent_settled' }); };
    try {
      const answer = /^count/m.test(m.message) ? `Turn ${conversation.turns(id)}.` : await act(m.message, {
        tools: { call: async (name, input) => ((await gate(`mcp__blood_xr__${name}`, input)) ? tools.call(name, input) : { isError: true, content: [{ text: 'blocked' }] }) }, stopped,
        use: (name) => send({ type: 'tool_execution_start', toolName: `mcp__blood_xr__${name}` }),
        say: (delta) => send({ type: 'message_update', assistantMessageEvent: { type: 'text_delta', delta } }),
        async allowed() {
          send({ type: 'tool_execution_start', toolCallId: 'b1', toolName: 'bash', args: { command: COMMAND } });
          const yes = await gate('bash', { command: COMMAND });
          send({ type: 'tool_execution_end', toolCallId: 'b1', toolName: 'bash', result: { content: [{ type: 'text', text: yes ? WROTE : 'blocked' }] }, isError: !yes });
          return yes;
        },
      });
      if (answer === null) send({ type: 'agent_settled', aborted: true }); else end(answer);
    } catch (e) { end('', e.message); }
  } else reply({});
}).on('close', () => process.exit());
