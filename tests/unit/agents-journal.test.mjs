// What was said and done, as every paired page gets it: line by line, and in detail when it is opened.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { Host } from '../../tools/live/agents/host.mjs';
import { Journal } from '../../tools/live/agents/journal.mjs';
import { begun, ended } from '../../tools/live/agents/steps.mjs';
import { diff, readable } from '../../tools/live/agents/words.mjs';
import { fromWorld } from '../../tools/live/tools.mjs';
import { fakeBridge, install, repo } from '../fakes/kit.mjs';

async function start(t, id, { fakes = install(t) } = {}) {
  const bridge = fakeBridge();
  const host = new Host(bridge, { home: fakes.home });
  fakes.ends.push(() => host.close());
  await host.choose(id);
  return { bridge, host, fakes };
}

/** The lines as a page would have them after all it was sent. */
function shown(bridge) {
  const lines = new Map();
  let talk = null;
  for (const m of bridge.sent.filter((s) => s.type === 'agent_lines')) {
    if (m.talk !== talk) { lines.clear(); talk = m.talk; }
    for (const l of m.lines) lines.set(l.n, l);
  }
  return [...lines.values()].sort((a, b) => a.n - b.n);
}

/** Another device, which joins now. */
function joins(bridge) {
  const got = [];
  const peer = { name: 'Phone', ws: { send: (text) => got.push(JSON.parse(text)) } };
  bridge.emit('joined', peer);
  return { peer, got, lines: () => got.filter((m) => m.type === 'agent_lines') };
}

for (const id of ['claude', 'codex', 'opencode', 'pi']) {
  test(`${id}: what is said, what it does with our tools and with its own are lines in order`, async (t) => {
    const { bridge, host } = await start(t, id);
    await bridge.say('paint this blue');
    const [you, step, answer] = shown(bridge);
    assert.deepEqual([you.who, you.text], ['you', 'paint this blue']);
    assert.deepEqual([step.who, step.title, step.state], ['step', 'Changed the world', 'done']);
    assert.ok(step.ms >= 0 && step.ms < 5000);
    assert.deepEqual([answer.who, answer.text], ['agent', 'It is blue now.']);
    assert.equal(shown(bridge).length, 3);

    const request = bridge.until((m) => m.type === 'agent_request'), said = bridge.say('shell');
    const { id: asked } = await request;
    const running = shown(bridge).at(-1);
    assert.deepEqual([running.title, running.text, running.state], ['Running a command', 'echo hi', 'running']);
    await new Promise((done) => { setTimeout(done, 300); });
    host.answer(asked, true);
    await said;
    const ran = shown(bridge).at(-2);
    assert.deepEqual([ran.n, ran.title, ran.state], [running.n, 'Ran a command', 'done']);
    assert.ok(ran.ms < 250, `the time the person took doesn't count: ${ran.ms}`);
    const { peer, got } = joins(bridge);
    bridge.emit('agent', { do: 'open', n: ran.n }, peer);
    assert.deepEqual(got.at(-1).parts.map((p) => [p.title, p.kind, p.text]), [['Command', 'command', 'echo hi'], ['What it wrote', 'text', 'hi <b>there</b>']]);

    const again = bridge.until((m) => m.type === 'agent_request'), no = bridge.say('shell');
    host.answer((await again).id, false);
    await no;
    assert.deepEqual([shown(bridge).at(-2).title, shown(bridge).at(-2).state], ['Running a command', 'refused']);
  });
}

test('a call that fails says so, and one that is cut short is stopped', async (t) => {
  const { bridge, host } = await start(t, 'claude');
  await bridge.say('tint nothing');
  const failed = shown(bridge).find((l) => l.who === 'step');
  assert.equal(failed.state, 'failed');
  const { peer, got } = joins(bridge);
  bridge.emit('agent', { do: 'open', n: failed.n }, peer);
  assert.equal(got.at(-1).parts.at(-1).kind, 'error');
  assert.match(got.at(-1).parts.at(-1).text, /world_edit takes/);

  const request = bridge.until((m) => m.type === 'agent_request'), answer = bridge.say('shell');
  await request;
  host.stop();
  await answer;
  assert.ok(['stopped', 'refused'].includes(shown(bridge).findLast((l) => l.who === 'step').state));
  assert.equal(shown(bridge).some((l) => l.state === 'running'), false);
});

test('a page that joins gets the last lines, and the ones before them when it asks', async (t) => {
  const { bridge } = await start(t, 'claude');
  for (let i = 0; i < 30; i++) await bridge.say('paint this blue');
  const { peer, got, lines } = joins(bridge);
  assert.equal(lines()[0].lines.length, 40);
  assert.equal(lines()[0].start, 1);
  bridge.emit('agent', { do: 'lines', before: lines()[0].lines[0].n }, peer);
  bridge.emit('agent', { do: 'lines', before: got.at(-1).lines[0].n }, peer);
  assert.deepEqual(lines().map((m) => m.lines.length), [40, 40, 10]);
  assert.deepEqual(lines().toReversed().flatMap((m) => m.lines.map((l) => l.n)), Array.from({ length: 90 }, (_, i) => i + 1));
});

test('the lines are there after a restart, only for this user, and a new conversation is empty', async (t) => {
  const fakes = install(t);
  const first = await start(t, 'claude', { fakes });
  await first.bridge.say('paint this blue');
  await first.host.close();
  const folder = join(fakes.home, 'conversations'), [name] = readdirSync(folder);
  assert.equal(readdirSync(folder).length, 1);
  assert.equal(statSync(join(folder, name)).mode & 0o777, 0o600);
  assert.equal(statSync(folder).mode & 0o777, 0o700);

  const second = await start(t, 'claude', { fakes });
  assert.deepEqual(shown(second.bridge).map((l) => l.who), ['you', 'step', 'agent']);
  const { peer, got } = joins(second.bridge);
  second.bridge.emit('agent', { do: 'open', n: 2 }, peer);
  assert.match(got.at(-1).parts[0].text, /^set 1:2, 2:3: color blue$/);
  await second.host.choose('codex');
  assert.deepEqual(shown(second.bridge), [], 'another app has another conversation');
  await second.host.choose('claude');
  assert.equal(shown(second.bridge).length, 3);
  await second.host.forget();
  assert.deepEqual(shown(second.bridge), []);
  assert.equal(readdirSync(folder).some((f) => f === name), false);
});

test('a conversation the app has lost says that it starts afresh', async (t) => {
  const fakes = install(t);
  const first = await start(t, 'codex', { fakes });
  await first.bridge.say('paint this blue');
  await first.host.close();
  const file = join(fakes.home, 'agents.json');
  const all = JSON.parse(readFileSync(file, 'utf8'));
  all.codex[repo].id = 'gone';
  writeFileSync(file, JSON.stringify(all));
  const second = await start(t, 'codex', { fakes });
  await second.bridge.say('paint this blue');
  assert.match(shown(second.bridge).find((l) => l.who === 'news').text, /starts afresh/);
});

test('what is inside a call comes in pieces, and pictures and old details go first', () => {
  const sent = [];
  const j = new Journal(null, (m) => sent.push(m));
  const step = () => j.add({ who: 'step', tool: 'command', title: 'Ran a command', text: '', state: 'done' });
  const { n } = step();
  j.fill(n, [{ title: 'What it wrote', kind: 'text', text: 'x'.repeat(14_000) }, { title: 'Picture', kind: 'picture', data: 'AAAA', type: 'image/jpeg' }]);
  const [text, picture] = j.open(n).parts;
  assert.deepEqual([text.text.length, text.size, picture.data], [6000, 14_000, 'AAAA']);
  assert.equal(j.open(n, 0, 6000).parts[0].text.length, 6000);
  assert.equal(j.open(n, 0, 12_000).parts[0].text.length, 2000);
  for (const bad of [[n, 9, 0], [n, 0, -1], [n, 'a', 0]]) assert.deepEqual(j.open(...bad).parts, []);
  assert.equal(j.open(99).gone, true);
  for (let i = 0; i < 8; i++) j.fill(step().n, [{ title: 'Picture', kind: 'picture', data: 'AAAA', type: 'image/jpeg' }]);
  assert.deepEqual(j.open(n).parts.map((p) => p.kind), ['text']);
  for (let i = 0; i < 3; i++) j.fill(step().n, [{ title: 'Picture', kind: 'picture', data: 'A'.repeat(3_900_000), type: 'image/jpeg' }]);
  assert.equal(j.open(n).gone, true);
  assert.ok(JSON.stringify(j.page()).length < 10_000, 'a line is never what is inside it');
});

test('a call in plain words', () => {
  const world = (v) => [fromWorld(v)];
  const edit = ended('world_edit', { operations: [{ op: 'paint', entity: '1:2', color: 'blue' }] }, world({ ok: true, results: [{ entities: [{ id: '1:2', color: '#2233ee' }] }] }));
  assert.deepEqual([edit.title, edit.text, edit.parts[0].text], ['Changed the world', 'painted a surface blue', 'paint 1:2: color blue']);
  assert.doesNotMatch(edit.parts[1].text, /from-world/);
  const write = { path: 'tree.blood', edits: [{ find: 'let a = 1\nlet b = 2', replace: 'let a = 1\nlet b = 3' }, { find: 'x', replace: 'y' }], rebuild: true, say: 'Done.' };
  assert.equal(begun('source_write', write).text, '2 edits in tree.blood, then built it');
  assert.equal(begun('source_write', write).parts[0].text, '@ edit 1\n let a = 1\n-let b = 2\n+let b = 3\n@ edit 2\n-x\n+y');
  assert.equal(ended('source_write', { path: 'a.blood', content: 'one\nTWO\nthree' }, [], false, { before: 'one\ntwo\nthree' }).parts[0].text, ' one\n-two\n+TWO\n three');
  assert.match(begun('mystery', { a: 1 }).title, /Using mystery/);
  assert.match(begun('command', { command: 'echo \u202ehi\u0007' }).parts[0].text, /echo \\u\{202e\}hi\\u\{7\}/);
  const status = ended('live_status', {}, [{ type: 'text', text: JSON.stringify({ connected: [], to_connect: { code: '123 456' } }) }]);
  assert.doesNotMatch(JSON.stringify(status), /123 456/, 'a code to pair with is not for every page');
  const picture = ended('world_screenshot', {}, [{ type: 'image', data: 'AAAA', mimeType: 'image/jpeg' }, { type: 'image', data: 'x', mimeType: 'image/svg+xml' }]);
  assert.deepEqual(picture.parts.map((p) => p.kind), ['picture']);
});

test('a difference shows what is around it, and says what it leaves out', () => {
  const lines = Array.from({ length: 30 }, (_, i) => `line ${i}`);
  const next = lines.with(15, 'other').join('\n');
  assert.deepEqual(diff(lines.join('\n'), next).split('\n'), ['@ 12 lines as before', ' line 12', ' line 13', ' line 14', '-line 15', '+other', ' line 16', ' line 17', ' line 18', '@ 11 lines as before']);
  assert.equal(diff('', 'a\nb'), '+a\n+b');
  assert.equal(diff('a', 'a'), '@ 1 line as before');
  assert.equal(readable({ position: [0, 1.5, -2], names: ['a', 'b'] }), 'position (0 1.5 -2), names (a, b)');
});
