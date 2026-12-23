// Adding our tools to an app someone starts themselves. Fakes stand in for the apps, so no settings change.
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import { connect, plan } from '../../tools/live/connect.mjs';
import { install, repo } from '../fakes/kit.mjs';

const server = `node ${repo}/tools/live/mcp.mjs --wifi`;

async function run(args, typed) {
  const input = new PassThrough(), output = new PassThrough();
  let text = '';
  output.on('data', (d) => { text += d; });
  if (typed !== undefined) input.end(typed);
  const code = await connect(args, { input, output });
  return { code, text };
}

test('each app gets its own command', () => {
  const line = (agent, options) => { const p = plan(agent, options); return p.text ?? [p.command, ...p.args].join(' '); };
  assert.equal(line('claude'), `claude mcp add --scope user blood-xr -- ${server}`);
  assert.equal(line('codex'), `codex mcp add blood-xr -- ${server}`);
  assert.equal(line('agy'), `agy mcp add blood-xr -- ${server}`);
  assert.equal(line('pi'), `pi mcp add blood-xr --exposure direct -- ${server}`);
  assert.equal(line('opencode'), `opencode mcp add --global blood-xr -- ${server}`);
  assert.equal(line('grok'), `grok mcp add blood-xr -- ${server}`);
  assert.equal(line('claude', { undo: true }), 'claude mcp remove --scope user blood-xr');
  assert.equal(line('codex', { local: true }), `codex mcp add blood-xr -- ${server.replace(' --wifi', '')}`);
  assert.match(line('opencode', { undo: true }), /no command to remove/);
  for (const other of ['cursor', 'something-else']) {
    assert.deepEqual(JSON.parse(line(other).slice(line(other).indexOf('{'))).mcpServers['blood-xr'], { command: 'node', args: [`${repo}/tools/live/mcp.mjs`, '--wifi'] });
  }
});

test('it shows the command, and runs it only after a yes', async (t) => {
  const fakes = install(t, ['agy']);
  for (const typed of ['', 'n\n', '\n', 'yessir\n']) {
    const { code, text } = await run(['agy'], typed);
    assert.equal(code, 1);
    assert.ok(text.includes(`agy mcp add blood-xr -- ${server}`));
    assert.match(text, /Nothing was changed/);
  }
  assert.deepEqual(fakes.log, []);
  await run(['agy'], 'y\n');
  assert.deepEqual(fakes.log.map((l) => l.args.join(' ')), [`mcp add blood-xr -- ${server}`]);
});

test('an app that is not here, and options that do not exist, are said', async (t) => {
  install(t, []);
  assert.match((await run(['codex', '--yes'])).text, /not installed here/);
  assert.equal((await run(['codex', '--force'])).code, 2);
  assert.equal((await run([])).code, 2);
  assert.equal((await run(['--help'])).code, 0);
});
