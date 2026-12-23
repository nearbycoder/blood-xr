// Speaks as `codex app-server` does: JSON-RPC without the version field.
import { COMMAND, LIMIT, WROTE, act, alone, args, conversation, eachMessage, mcp, send, set, told } from './common.mjs';

if (args[0] === 'login') { console.log(set().signedOut ? 'Not logged in' : 'Logged in using ChatGPT'); process.exit(set().signedOut ? 1 : 0); }
if (args[0] !== 'app-server') { console.error(`error: unrecognized subcommand '${args[0]}'`); process.exit(2); }

if (set().one && !alone()) { console.error('Another one is running already.'); process.exit(1); }

const waiting = new Map();
const MODELS = [['small', false], ['big', true]].map(([id, isDefault]) => ({ id, displayName: `GPT-9-${id}`, description: id, isDefault, supportedReasoningEfforts: ['low', 'high', 'persistent'].map((reasoningEffort) => ({ reasoningEffort })) }));
let next = 100, tools, thread, stop, turns = 0;
const ask = (method, params) => new Promise((done) => { waiting.set(++next, done); send({ id: next, method, params }); });
const hear = (method, params) => send({ method, params: { threadId: thread, ...params } });

eachMessage(async (m) => {
  if (!m.method) { waiting.get(m.id)?.(m.result); return; }
  const reply = (result) => send({ id: m.id, result });
  if (m.method === 'initialize') reply({ userAgent: `${m.params.clientInfo.name}/99` });
  else if (m.method === 'account/read') reply({ account: set().signedOut ? null : { type: 'chatgpt' }, requiresOpenaiAuth: true });
  else if (m.method === 'model/list') reply({ data: MODELS });
  else if (m.method === 'thread/start' || m.method === 'thread/resume') {
    const old = m.params.threadId;
    if (old && !conversation.has(old)) return send({ id: m.id, error: { code: -32600, message: `no rollout found for thread id ${old}` } });
    tools = await mcp(m.params.config.mcp_servers['blood-xr']);
    thread = old ?? conversation.start();
    reply({ thread: { id: thread }, model: m.params.model ?? 'big', reasoningEffort: 'low' });
    if (set().ownTurn) hear('turn/started', { turn: { id: 'own' } });
  } else if (m.method === 'turn/steer') { told.push(m.params.input[0].text); reply({ turnId: m.params.expectedTurnId }); } else if (m.method === 'turn/interrupt') { reply({}); stop?.(); } else if (m.method === 'turn/start') {
    const id = `t${++turns}`, text = m.params.input[0].text;
    reply({ turn: { id, status: 'inProgress' } });
    hear('turn/started', { turn: { id } });
    const stopped = new Promise((done) => { stop = done; });
    conversation.add(thread);
    let item = 0;
    try {
      const answer = /^count/m.test(text) ? `Turn ${conversation.turns(thread)}.` : await act(text, {
        tools, stopped,
        use: (tool) => hear('item/started', { item: { id: `i${++item}`, type: 'mcpToolCall', server: 'blood-xr', tool } }),
        say: (delta) => hear('item/agentMessage/delta', { delta }),
        async allowed() {
          hear('item/started', { item: { id: 'c1', type: 'commandExecution', command: COMMAND } });
          const { decision } = await ask('item/commandExecution/requestApproval', { threadId: thread, turnId: id, itemId: 'c1', command: COMMAND, cwd: process.cwd() });
          const yes = decision === 'accept';
          hear('item/completed', { item: { id: 'c1', type: 'commandExecution', command: COMMAND, status: yes ? 'completed' : 'declined', ...(yes ? { aggregatedOutput: WROTE, exitCode: 0 } : {}) } });
          return yes;
        },
      });
      if (answer !== null) hear('item/completed', { item: { id: 'a', type: 'agentMessage', text: answer } });
      hear('turn/completed', { turn: { id, status: answer === null ? 'interrupted' : 'completed' } });
    } catch (e) { hear('turn/completed', { turn: { id, status: 'failed', error: { message: e.message, codexErrorInfo: e.message === LIMIT ? 'usageLimitExceeded' : null } } }); }
  } else if (m.id !== undefined) send({ id: m.id, error: { code: -32601, message: `Unknown method ${m.method}` } });
}).on('close', () => process.exit());
