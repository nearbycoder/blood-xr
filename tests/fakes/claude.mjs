// Speaks as `claude -p` does with stream-json: one turn a process, permission through an MCP tool.
import { readFileSync } from 'node:fs';
import { COMMAND, act, args, conversation, eachMessage, mcp, send, set } from './common.mjs';

if (args[0] === 'auth') { console.log(JSON.stringify({ loggedIn: !set().signedOut })); process.exit(); }
const option = (name) => args[args.indexOf(name) + 1];
const resume = args.includes('--resume') ? option('--resume') : null;

let stop;
const stopped = new Promise((done) => { stop = done; });
process.on('SIGINT', () => stop());

const lines = eachMessage(async ({ message }) => {
  if (resume && !conversation.has(resume)) {
    send({ type: 'result', subtype: 'error_during_execution', is_error: true, errors: [`No conversation found with session ID: ${resume}`] });
    process.exit(1);
  }
  const id = resume ?? conversation.start();
  const server = await mcp(JSON.parse(readFileSync(option('--mcp-config'), 'utf8')).mcpServers['blood-xr']);
  send({ type: 'system', subtype: 'init', session_id: id, mcp_servers: [{ name: 'blood-xr', status: set().noTools ? 'failed' : 'connected' }] });
  const text = message.content[0].text;
  conversation.add(id);
  const use = (name) => send({ type: 'assistant', message: { content: [{ type: 'tool_use', name, input: {} }] } });
  try {
    const answer = /^count/m.test(text) ? `Turn ${conversation.turns(id)}.` : await act(text, {
      tools: server, stopped, use: (name) => use(`mcp__blood-xr__${name}`),
      say: (t) => send({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: t } } }),
      async allowed() {
        use('Bash');
        const r = await server.call('approve', { tool_name: 'Bash', input: { command: COMMAND }, tool_use_id: 't1' });
        return JSON.parse(r.content[0].text).behavior === 'allow';
      },
    });
    send(answer === null ? { type: 'result', subtype: 'error_during_execution', is_error: true, session_id: id, errors: ['Interrupted'] } : { type: 'result', subtype: 'success', is_error: false, session_id: id, result: answer });
  } catch (e) { send({ type: 'result', subtype: 'success', is_error: true, session_id: id, result: e.message }); }
  server.close();
});
lines.on('close', () => process.exit());
