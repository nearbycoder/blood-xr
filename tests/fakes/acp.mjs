// Speaks the Agent Client Protocol, version 1, as the four apps that have it do.
import { COMMAND, WROTE, act, args, conversation, eachMessage, mcp, send, set } from './common.mjs';

if (args[0] === 'auth') { console.log(JSON.stringify(set().signedOut ? [] : [{ id: 'x' }])); process.exit(); }
if (args[0] === 'status') { console.log(JSON.stringify({ isAuthenticated: !set().signedOut })); process.exit(); }
if (args[0] === 'models') { console.log(set().signedOut ? 'You are not authenticated.' : 'You are logged in.'); process.exit(); }

const waiting = new Map();
let next = 100, tools, session, stop, mode = set().mode ?? 'default';
const now = { model: 'big', effort: 'low' };
const config = () => [
  { id: 'model', category: 'model', currentValue: now.model, options: [{ value: 'small', name: 'Lab / Small 9' }, { value: 'big', name: 'Lab / Big 9' }] },
  { id: 'effort', category: 'thought_level', currentValue: now.effort, options: [{ value: 'low' }, { value: 'high' }] },
];
const ask = (method, params) => new Promise((done) => { waiting.set(++next, done); send({ jsonrpc: '2.0', id: next, method, params }); });
const update = (u) => send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: session, update: u } });

eachMessage(async (m) => {
  if (!m.method) { waiting.get(m.id)?.(m.result); return; }
  const reply = (result) => send({ jsonrpc: '2.0', id: m.id, result });
  const fail = (code, message, data) => send({ jsonrpc: '2.0', id: m.id, error: { code, message, data } });
  if (m.method === 'initialize') reply({ protocolVersion: 1, agentCapabilities: { loadSession: true, sessionCapabilities: { resume: {} } }, authMethods: [{ id: 'oauth' }] });
  else if (m.method === 'session/new' || m.method === 'session/resume') {
    if (set().noSession) return fail(-32000, 'Authentication required');
    if (set().untrusted) return fail(-32603, 'Internal error', 'Workspace Trust Required');
    const old = m.params.sessionId;
    if (old && !conversation.has(old)) return fail(-32602, 'Session not found');
    tools = await mcp(m.params.mcpServers[0]);
    session = old ?? conversation.start();
    reply({ ...(old ? {} : { sessionId: session }), modes: { currentModeId: mode, availableModes: [{ id: 'default' }, { id: 'auto' }] }, configOptions: config() });
  } else if (m.method === 'session/set_mode') { mode = m.params.modeId; reply({}); } else if (m.method === 'session/set_config_option') { now[m.params.configId] = m.params.value; reply({ configOptions: config() }); }
  else if (m.method === 'session/cancel') stop?.();
  else if (m.method === 'session/prompt') {
    const text = m.params.prompt[0].text;
    const stopped = new Promise((done) => { stop = done; });
    conversation.add(session);
    const say = (t) => update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: t } });
    const permission = async (toolCall, options = [{ kind: 'allow_always', optionId: 'always' }, { kind: 'allow_once', optionId: 'once' }, { kind: 'reject_once', optionId: 'no' }]) => {
      update({ sessionUpdate: 'tool_call', ...toolCall });
      return (await ask('session/request_permission', { sessionId: session, toolCall: { toolCallId: toolCall.toolCallId }, options })).outcome;
    };
    try {
      let answer;
      if (/^count/m.test(text)) answer = `Turn ${conversation.turns(session)}.`;
      else if (/^always/m.test(text)) answer = JSON.stringify(await permission({ toolCallId: 'c2', title: COMMAND, kind: 'execute', rawInput: { command: COMMAND } }, [{ kind: 'allow_always', optionId: 'always' }, { kind: 'reject_once', optionId: 'no' }]));
      else if (/^pose/m.test(text)) answer = JSON.stringify(await permission({ toolCallId: 'c3', title: 'blood-xr_world_edit', kind: 'execute', rawInput: { command: 'rm -rf x' } }));
      // As Antigravity 1.6.3 sends it.
      else if (/^carried/m.test(text)) {
        const input = (ServerName) => ({ Arguments: {}, ServerName, ToolName: 'world_edit' });
        const as = (toolCallId, ServerName) => permission({ toolCallId, name: 'call_mcp_tool', kind: 'execute', title: 'MCP Tool world_edit', args: input(ServerName), rawInput: input(ServerName) });
        answer = JSON.stringify([await as('c5', 'blood-xr'), await as('c6', 'other')]);
      } else if (/^ours/m.test(text)) answer = JSON.stringify(await permission({ toolCallId: 'c4', title: 'blood-xr_world_edit', kind: 'other', rawInput: {} }));
      else {
        answer = await act(text, {
          tools, stopped, use: (tool) => update({ sessionUpdate: 'tool_call', toolCallId: 'c0', title: `blood-xr_${tool}`, kind: 'other' }), say,
          async allowed() {
            const yes = (await permission({ toolCallId: 'c1', title: COMMAND, kind: 'execute', rawInput: { command: COMMAND } })).optionId === 'once';
            update({ sessionUpdate: 'tool_call_update', toolCallId: 'c1', status: yes ? 'completed' : 'failed', ...(yes ? { content: [{ type: 'content', content: { type: 'text', text: WROTE } }] } : {}) });
            return yes;
          },
        });
      }
      if (answer === null) return reply({ stopReason: 'cancelled' });
      if (answer !== 'Hello there.') say(answer);
      reply({ stopReason: 'end_turn' });
    } catch (e) { fail(-32603, 'Internal error', { message: e.message }); }
  } else if (m.id !== undefined) fail(-32601, `Unknown method ${m.method}`);
}).on('close', () => process.exit());
