// What this project promises about the agent apps it starts: they stay as their makers ship them,
// keep asking, keep their sign-in to themselves, and are told truthfully who is calling.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { connect as dial } from 'node:net';
import { join } from 'node:path';
import test from 'node:test';
import { withLive } from '../../tools/live/bridge.mjs';
import { APPS, customApp, splitCommand } from '../../tools/live/agents/apps.mjs';
import { Door } from '../../tools/live/agents/door.mjs';
import { Host } from '../../tools/live/agents/host.mjs';
import { agentEnv, checkArgs } from '../../tools/live/agents/process.mjs';
import { requestFor } from '../../tools/live/agents/pi-extension.js';
import { parseServeArgs } from '../../tools/live/serve.mjs';
import { collectFiles } from '../../host/pwa/build.mjs';
import { fakeBridge, install, repo } from '../fakes/kit.mjs';

const sources = ['serve.mjs', 'connect.mjs', ...readdirSync(join(repo, 'tools/live/agents')).map((f) => `agents/${f}`)].map((f) => [f, readFileSync(join(repo, 'tools/live', f), 'utf8')]);

/** Runs one turn of every app in a process that notes each file it touches. */
async function trace(fakes) {
  const script = join(fakes.folder, 'trace.mjs');
  writeFileSync(script, `
    import fs from 'node:fs';
    import { syncBuiltinESMExports } from 'node:module';
    const touched = new Set();
    for (const part of [fs, fs.promises]) for (const [name, f] of Object.entries(part)) {
      if (typeof f !== 'function' || !/^(read|open|exists|stat|lstat|access|copy|cp|createRead|realpath|opendir|write|append|rename|rm|unlink)/.test(name)) continue;
      part[name] = Object.assign(function (...a) { if (typeof a[0] === 'string' || a[0] instanceof URL) touched.add(String(a[0])); return f.apply(this, a); }, f);
    }
    syncBuiltinESMExports();
    const { Host } = await import('${join(repo, 'tools/live/agents/host.mjs')}');
    const { APPS } = await import('${join(repo, 'tools/live/agents/apps.mjs')}');
    const { fakeBridge } = await import('${join(repo, 'tests/fakes/kit.mjs')}');
    for (const app of APPS) {
      const bridge = fakeBridge();
      const host = new Host(bridge, { home: '${fakes.home}' });
      await host.find();
      await host.choose(app.id);
      await bridge.say('hello');
      if (host.state.error) throw new Error(app.id + ': ' + host.state.error.text);
      await host.close();
    }
    console.log(JSON.stringify([...touched]));
    process.exit();
  `);
  const child = spawn(process.execPath, [script], { stdio: ['ignore', 'pipe', 'inherit'], env: { ...process.env, HOME: join(fakes.folder, 'person') } });
  let out = '';
  child.stdout.on('data', (d) => { out += d; });
  assert.equal(await new Promise((done) => { child.on('close', done); }), 0);
  return JSON.parse(out);
}

test('no credential or settings of an app is touched, and its arguments and name are honest', async (t) => {
  const fakes = install(t);
  for (const f of ['.claude/.credentials.json', '.codex/auth.json', '.pi/agent/auth.json', '.grok/auth.json', '.cursor/mcp.json', '.local/share/opencode/auth.json', '.gemini/oauth_creds.json']) {
    mkdirSync(join(fakes.folder, 'person', f, '..'), { recursive: true });
    writeFileSync(join(fakes.folder, 'person', f), 'secret');
  }
  const touched = (await trace(fakes)).map((f) => f.replace(/^file:\/\//, '').replace(`${repo}/`, ''));
  assert.ok(touched.some((f) => f.endsWith('/key')), 'the trace sees what is touched');
  const person = join(fakes.folder, 'person');
  // Whether the Blood compiler is there is all that's looked up in their home.
  assert.deepEqual(touched.filter((f) => f.startsWith(person) && f !== join(person, '.blood/bin')), []);
  assert.deepEqual(touched.filter((f) => /auth\.json|credential|oauth|keychain|\.(claude|codex|cursor|grok|gemini|pi)\//i.test(f)), []);

  const log = fakes.log;
  // Every app was really driven, and none was given a flag that stops it asking, or a secret.
  for (const app of APPS) assert.ok(log.some((l) => l.app === app.command && JSON.stringify(l.got ?? '').includes('The person')), app.id);
  for (const { app, args, env } of log.filter((l) => l.args)) {
    assert.doesNotThrow(() => checkArgs(app, args));
    assert.doesNotMatch(args.join(' '), /skip-permissions|bypass|yolo|full-auto|always-approve|--trust|--force|api-key|token|secret|user.?agent/i);
    const added = env.filter((k) => !(k in process.env) && !['PWD', 'OLDPWD', 'SHLVL', '_', 'HOME', '__CF_USER_TEXT_ENCODING'].includes(k));
    assert.deepEqual(added.filter((k) => !['CLAUDE_CODE_DISABLE_BACKGROUND_TASKS', 'OPENCODE_CONFIG_CONTENT', 'BXR_LIVE_JOIN', 'BXR_LIVE_NODE'].includes(k)), [], app);
  }
  for (const l of log.filter((x) => x.got?.method === 'initialize')) assert.equal(l.got.params.clientInfo.name, 'blood-xr');
  assert.equal(log.find((l) => l.got?.method === 'thread/start').got.params.serviceName, 'blood-xr');
  // The way in to the running bridge: private to this user, and its key in no argument or environment.
  const doors = log.filter((l) => l.door);
  assert.equal(doors.length, APPS.length);
  for (const d of doors) {
    assert.equal(d.shown, false);
    assert.deepEqual(d.modes, ['700', '600', '600']);
    assert.equal(existsSync(d.door), false, 'gone when the app is');
  }
});

test('Codex and Claude Code are asked to ask', async (t) => {
  const fakes = install(t);
  for (const id of ['codex', 'claude']) {
    const bridge = fakeBridge(), host = new Host(bridge, { home: fakes.home });
    fakes.ends.push(() => host.close());
    await host.choose(id);
    await bridge.say('hello');
  }
  const { params } = fakes.log.find((l) => l.got?.method === 'thread/start').got;
  assert.deepEqual([params.approvalPolicy, params.approvalsReviewer, params.sandbox, params.cwd], ['untrusted', 'user', 'read-only', repo]);
  const runs = fakes.log.filter((l) => l.args?.[0] === '-p').map((l) => l.args);
  // The one that only lists the models has no tools at all.
  const list = runs.find((a) => !a.includes('--permission-mode')), args = runs.find((a) => a.includes('--permission-mode'));
  assert.equal(list[list.indexOf('--tools') + 1], '');
  assert.equal(args[args.indexOf('--permission-mode') + 1], 'manual');
  assert.ok(args.includes('--strict-mcp-config'));
  assert.ok(JSON.parse(args[args.indexOf('--settings') + 1]).permissions.ask.includes('Bash'));
  assert.ok(args[args.indexOf('--allowed-tools') + 1].split(',').every((n) => n.startsWith('mcp__blood-xr__')));
});

test('flags that skip questions are refused, in every form', () => {
  for (const args of [
    ['--dangerously-skip-permissions'], ['--yolo'], ['--permission-mode', 'bypassPermissions'], ['--permission-mode=bypassPermissions'], ['--permission-mode', 'acceptEdits'], ['--force'], ['--full-auto'],
    ['--sandbox', 'danger-full-access'], ['--always-approve'], ['--trust'], ['--api-key', 'x'], ['--api-key=x'], ['auth', 'print-bearer-token'],
  ]) assert.throws(() => checkArgs('/bin/x', args), /doesn't pass/, args.join(' '));
  assert.throws(() => checkArgs('/bin/cursor-agent', ['-f', 'acp']));
  assert.throws(() => customApp('gemini --yolo --acp'), /doesn't pass --yolo/);
  assert.deepEqual(splitCommand(`a "b c" d'e f' --x="y z"`), ['a', 'b c', 'de f', '--x=y z']);
});

test('the sources name no credential file, keychain, model address or client but our own', () => {
  for (const [file, text] of sources) {
    assert.doesNotMatch(text, /auth\.json|\.credentials|oauth_creds|find-generic-password|keytar|refresh_token|access_token|authorization:|bearer /i, file);
    assert.doesNotMatch(text, /api\.anthropic\.com|api\.openai\.com|chatgpt\.com\/backend|generativelanguage|api\.x\.ai|cloudcode-pa/i, file);
    assert.doesNotMatch(text, /@anthropic-ai\/|@openai\/|@google\/|claude-agent-sdk/i, file);
    assert.doesNotMatch(text, /originator|user-?agent['"]?\s*:/i, file);
  }
  assert.deepEqual(JSON.parse(readFileSync(join(repo, 'package.json'), 'utf8')).dependencies ?? {}, {});
});

test('an app is not told it was started by another one', () => {
  const env = agentEnv({ A: '1' }, { PATH: '/bin', CLAUDECODE: '1', CLAUDE_CODE_ENTRYPOINT: 'cli', AI_AGENT: 'x', CODEX_THREAD_ID: 'y' });
  assert.deepEqual(env, { PATH: '/bin', A: '1' });
});

test('nothing starts without --agent', () => {
  assert.equal(parseServeArgs(['--wifi']).agent, undefined);
  assert.deepEqual(parseServeArgs(['--wifi', '--agent', 'codex', '--port', '0']), { rest: ['--wifi', '--port', '0'], agent: 'codex' });
  assert.throws(() => parseServeArgs(['--agent']), /needs a value/);
  assert.throws(() => parseServeArgs(['--agent', 'nobody']), /There is no agent/);
  assert.throws(() => parseServeArgs(['--agent', 'pi', '--agent-command', 'x']), /not both/);
  assert.throws(() => parseServeArgs(['--agent-model', 'x']), /go with --agent/);
});

test('published pages and files hold none of it', (t) => {
  const page = readFileSync(join(repo, 'demos/hello/index.html'), 'utf8');
  assert.doesNotMatch(page, /bxr-live|agent\.js/);
  assert.doesNotMatch(withLive(page), /agent\.js/, 'not even here, unless an app may be started');
  assert.match(withLive(page, true), /host\/live\/agent\.js/);
  const site = join(install(t, []).folder, 'site');
  for (const part of ['host', 'demos/hello', 'assets']) cpSync(join(repo, part), join(site, part), { recursive: true });
  mkdirSync(join(site, 'dist'));
  writeFileSync(join(site, 'dist/hello.wasm'), '');
  const files = collectFiles(join(site, 'demos/hello'), site).map((f) => f.slice(site.length + 1));
  assert.ok(files.includes('host/run.js'));
  assert.deepEqual(files.filter((f) => f.startsWith('host/live') || f.startsWith('tools/')), []);
  // Nothing outside live editing loads it, so a bundle can't pick it up.
  for (const f of readdirSync(join(repo, 'host'), { recursive: true })) {
    if (!f.endsWith('.js') || f.startsWith('live/')) continue;
    assert.doesNotMatch(readFileSync(join(repo, 'host', f), 'utf8'), /live\/agent|agent_state|agent_request/, f);
  }
  // The voices' model has a licence of its own, and is downloaded by whoever wants to hear it.
  const kept = execFileSync('git', ['ls-files'], { cwd: repo, encoding: 'utf8' }).split('\n');
  assert.deepEqual(kept.filter((f) => /\.(gguf|mtv|mlmodelc|onnx|safetensors)(\W|$)|^dist\/|\.wav$/.test(f)), []);
  const shown = readFileSync(join(repo, 'host/live/agent.js'), 'utf8');
  for (const app of APPS) assert.doesNotMatch(shown, new RegExp(`\\b${app.name}\\b`), `${app.name} is named by the server only`);
});

test('the door opens only to its key', async (t) => {
  const door = await Door.open((write) => (line) => write({ heard: line }));
  t.after(() => door.close());
  const key = readFileSync(join(door.folder, 'key'), 'utf8');
  const knock = (first) => new Promise((done) => {
    const s = dial(join(door.folder, 'door'));
    let got = '';
    s.on('data', (d) => { got += d; s.end(); });
    s.on('error', () => {});
    s.on('close', () => done(got));
    s.write(`${first}\n{"a":1}\n`);
  });
  assert.equal(await knock('00'.repeat(32)), '');
  assert.equal(await knock(''), '');
  assert.equal(await knock(key.slice(2)), '');
  assert.equal(await knock(key), '{"heard":"{\\"a\\":1}"}\n');
});

test('Pi looks around the project freely and asks about the rest', () => {
  const ask = (name, input = {}) => requestFor(name, input, repo)?.what ?? null;
  assert.equal(ask('mcp__blood_xr__world_edit'), null);
  assert.equal(ask('read', { path: 'README.md' }), null);
  assert.equal(ask('ls'), null);
  assert.equal(ask('read', { path: '../../../.ssh/id' }), 'file');
  assert.equal(ask('read', { path: '~/.zshrc' }), 'file');
  assert.equal(ask('read', { path: '.env' }), 'file');
  assert.equal(ask('bash', { command: 'ls' }), 'command');
  assert.equal(ask('write', { path: 'README.md' }), 'file');
  assert.equal(ask('something_new'), 'tool');
});
