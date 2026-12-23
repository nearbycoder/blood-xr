// Speaks as `claude -p` does with stream-json: one turn a process, permission through an MCP tool.
import { readFileSync } from 'node:fs';
import { COMMAND, WROTE, act, args, conversation, eachMessage, mcp, send, set, told } from './common.mjs';

if (args[0] === 'auth') { console.log(JSON.stringify({ loggedIn: !set().signedOut })); process.exit(); }
const MODELS = [
  { value: 'default', resolvedModel: 'claude-opus-9', displayName: 'Default (recommended)', description: 'Opus 9' },
  { value: 'opus', resolvedModel: 'claude-opus-9', displayName: 'Opus 9', description: 'For complex work', supportedEffortLevels: ['low', 'high', 'ultra'] },
  { value: 'haiku', resolvedModel: 'claude-haiku-9', displayName: 'Haiku 9', description: 'Fastest' },
  { value: 'claude-opus-8', resolvedModel: 'claude-opus-8', displayName: 'Opus 8', description: 'For complex work', overflow: true, supportedEffortLevels: ['low', 'high'] },
];
const option = (name) => args[args.indexOf(name) + 1];
const resume = args.includes('--resume') ? option('--resume') : null;

let stop;
const stopped = new Promise((done) => { stop = done; });
process.on('SIGINT', () => stop());

let working = false;
const lines = eachMessage(async ({ type, uuid, message }) => {
  if (type === 'control_request') return set().noList || send({ type: 'control_response', response: { subtype: 'success', request_id: 'models', response: { models: MODELS } } });
  // Said while it works, so it belongs to the turn that is running.
  if (working) { told.push(message.content[0].text); return send({ type: 'user', isReplay: true, uuid, message }); }
  working = true;
  if (resume && !conversation.has(resume)) {
    send({ type: 'result', subtype: 'error_during_execution', is_error: true, errors: [`No conversation found with session ID: ${resume}`] });
    process.exit(1);
  }
  const id = resume ?? conversation.start();
  const server = await mcp(JSON.parse(readFileSync(option('--mcp-config'), 'utf8')).mcpServers['blood-xr']);
  send({ type: 'system', subtype: 'init', session_id: id, model: MODELS.find((m) => m.value === (args.includes('--model') ? option('--model') : 'default')).resolvedModel, mcp_servers: [{ name: 'blood-xr', status: set().noTools ? 'failed' : 'connected' }] });
  const text = message.content[0].text;
  conversation.add(id);
  const use = (name, input = {}, id = undefined) => send({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name, input }] } });
  try {
    const answer = /^count/m.test(text) ? `Turn ${conversation.turns(id)}.` : await act(text, {
      tools: server, stopped, use: (name) => use(`mcp__blood-xr__${name}`),
      say: (t) => send({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: t } } }),
      async write(name, text, half) {
        send({ type: 'stream_event', event: { type: 'content_block_start', content_block: { type: 'tool_use', id: 'w1', name: `mcp__blood-xr__${name}`, input: {} } } });
        for (let i = 0; i < text.length * (half ? 0.7 : 1); i += 12) {
          send({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'input_json_delta', partial_json: text.slice(i, i + 12) } } });
          await new Promise((done) => { setTimeout(done, 40); });
        }
      },
      async allowed() {
        send({ type: 'stream_event', event: { type: 'content_block_start', content_block: { type: 'tool_use', id: 't1', name: 'Bash', input: {} } } });
        use('Bash', { command: COMMAND }, 't1');
        const r = await server.call('approve', { tool_name: 'Bash', input: { command: COMMAND }, tool_use_id: 't1' });
        const yes = JSON.parse(r.content[0].text).behavior === 'allow';
        send({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', is_error: !yes, content: yes ? WROTE : 'The person did not allow this.' }] } });
        return yes;
      },
    });
    send(answer === null ? { type: 'result', subtype: 'error_during_execution', is_error: true, session_id: id, errors: ['Interrupted'] } : { type: 'result', subtype: 'success', is_error: false, session_id: id, result: answer });
  } catch (e) { send({ type: 'result', subtype: 'success', is_error: true, session_id: id, result: e.message }); }
  server.close();
});
lines.on('close', () => process.exit());
