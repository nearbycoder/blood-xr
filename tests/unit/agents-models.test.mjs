// Which model an app uses: where the names come from, choosing one, and keeping the choice.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { Host } from '../../tools/live/agents/host.mjs';
import { askingWish, findModel, modelWish } from '../../tools/live/agents/models.mjs';
import { fakeBridge, install } from '../fakes/kit.mjs';

const WAYS = {
  claude: { first: ['opus', 'Opus 9'], other: ['haiku', 'Haiku 9'], used: (l) => l.args?.includes('--resume') && l.args[l.args.indexOf('--model') + 1] },
  codex: { first: ['big', 'GPT-9 big'], other: ['small', 'GPT-9 small'], used: (l) => l.got?.method === 'thread/resume' && l.got.params.model },
  opencode: { first: ['big', 'Big 9'], other: ['small', 'Small 9'], used: (l) => l.got?.method === 'session/set_config_option' && l.got.params.configId === 'model' && l.got.params.value },
  pi: { first: ['x/small', 'Pi small 9'], other: ['x/big', 'Pi big 9'], used: (l) => l.args?.includes('--model') && l.args[l.args.indexOf('--model') + 1] },
};

async function start(t, id, { fakes = install(t), options } = {}) {
  const bridge = fakeBridge(), host = new Host(bridge, { home: fakes.home, ...options });
  fakes.ends.push(() => host.close());
  const known = bridge.until((m) => m.type === 'agent_models' && m.models.length);
  await host.choose(id);
  await known;
  return { bridge, host, fakes };
}

for (const [id, { first, other, used }] of Object.entries(WAYS)) {
  test(`${id}: says its model before anyone speaks, changes it in the same conversation, and keeps the choice`, async (t) => {
    const { bridge, host, fakes } = await start(t, id);
    assert.deepEqual([host.models.model, host.state.model], first);
    assert.equal(host.models.models[0].id, first[0], 'the one in use is first');
    assert.ok(host.models.models.every((m) => m.efforts.every((e) => !['ultra', 'persistent'].includes(e))), 'none that goes on by itself');
    assert.equal(fakes.log.some((l) => JSON.stringify(l.got ?? '').includes('The person')), false);

    assert.equal(await bridge.say('count'), 'Turn 1.');
    bridge.emit('agent', { do: 'model', model: other[0] });
    assert.equal(host.state.model, other[1], 'told at once');
    assert.equal(await bridge.say('count'), 'Turn 2.');
    assert.equal(host.models.model, other[0]);
    assert.ok(fakes.log.some((l) => used(l) === other[0]));
    await host.close();

    const again = await start(t, id, { fakes });
    assert.equal(again.host.state.model, other[1]);
    assert.equal(await again.bridge.say('count'), 'Turn 3.');
    assert.equal(again.host.state.model, other[1]);
    assert.equal(statSync(join(fakes.home, 'models.json')).mode & 0o777, 0o600);
  });
}

test('a change during a turn is for the next one', async (t) => {
  const { bridge, host, fakes } = await start(t, 'codex');
  const busy = bridge.until((m) => m.type === 'agent_progress' && m.text);
  const answer = bridge.say('wait');
  await busy;
  assert.equal(host.use({ model: 'small' }), true);
  await new Promise((done) => { setTimeout(done, 150); });
  assert.equal(fakes.log.filter((l) => l.args?.[0] === 'app-server').length, 1, 'the turn is left alone');
  host.stop();
  assert.equal(await answer, 'Stopped.');
  assert.equal(await bridge.say('count'), 'Turn 2.');
  assert.equal(host.models.model, 'small');
});

test('effort is kept with a model that has it, and only what the app lists is taken', async (t) => {
  const { host, bridge } = await start(t, 'claude');
  assert.equal(host.use({ effort: 'high' }), true);
  assert.deepEqual([host.models.effort, host.state.effort], ['high', 'high']);
  assert.equal(host.use({ model: 'claude-opus-8' }), true);
  assert.equal(host.models.effort, 'high');
  assert.equal(host.use({ model: 'haiku' }), true);
  assert.equal(host.models.effort, '');
  for (const wrong of [{ model: '--yolo' }, { model: 'gpt' }, { model: 'opus', effort: 'ultra' }, { model: 'opus', effort: '--trust' }]) assert.equal(host.use(wrong), false);
  assert.equal(await bridge.say('hello'), 'Hello there.');
  assert.equal(host.models.model, 'haiku');
});

test('a choice belongs to its app, and one from the terminal to the app named there', async (t) => {
  const fakes = install(t);
  const { host, bridge } = await start(t, 'claude', { fakes, options: { model: 'haiku' } });
  assert.equal(host.state.model, 'Haiku 9');
  const known = bridge.until((m) => m.type === 'agent_models' && m.agent === 'codex' && m.models.length);
  await host.choose('codex');
  await known;
  assert.equal(host.state.model, 'GPT-9 big');
});

test('a chosen model that is gone gives way to the app\'s own choice', async (t) => {
  for (const [id, name] of [['claude', 'Opus 9'], ['opencode', 'Big 9']]) {
    const fakes = install(t);
    mkdirSync(fakes.home);
    writeFileSync(join(fakes.home, 'models.json'), JSON.stringify({ [id]: { model: 'retired' } }));
    const { host, bridge } = await start(t, id, { fakes });
    assert.equal(host.state.model, name);
    assert.ok(bridge.sent.some((m) => m.type === 'note' && /would not start with retired/.test(m.text)));
    assert.deepEqual(JSON.parse(readFileSync(join(fakes.home, 'models.json'), 'utf8')), { [id]: {} });
    assert.equal(await bridge.say('hello'), 'Hello there.');
  }
});

test('asked and changed by speaking, without a turn', async (t) => {
  const { bridge, fakes } = await start(t, 'claude');
  assert.equal(await bridge.say('What model are you using?'), 'Claude Code is using Opus 9.');
  assert.equal(await bridge.say('Switch to Haiku.'), 'This is Haiku 9 now.');
  assert.equal(await bridge.say('Use opus eight, please'), 'This is Opus 8 now.');
  assert.equal(await bridge.say('Set effort to high'), 'Opus 8 now thinks with high effort.');
  assert.equal(fakes.log.some((l) => JSON.stringify(l.got ?? '').includes('The person')), false);
});

test('only what is plainly about the model is taken for that', () => {
  const list = [['a', 'Gemini Neon'], ['b', 'Claude Sonnet 5.6'], ['c', 'GPT-6.3 Astra'], ['d', 'Big Pickle'], ['e', 'GPT-6.2 Astra']].map(([id, name]) => ({ id, name, efforts: ['low', 'high'] }));
  const wish = (text) => modelWish(text, { models: list, model: 'a' });
  for (const [text, model] of [['switch to Gemini Neon', 'a'], ['use the neon model', 'a'], ['change the model to sonnet', 'b'], ['Use GPT six point three Astra.', 'c'], ['use the big pickle model', 'd'], ['please switch to Claude Sonnet 5.6', 'b']]) assert.deepEqual(wish(text), { model }, text);
  assert.deepEqual(wish('use high effort'), { effort: 'high' });
  for (const text of ['use neon', 'use gold', 'make it neon', 'change the world to a sonnet', 'set the light to high', 'switch to night', 'use a bigger model of the heart', 'go to the big pickle', 'what model is that car', 'set it to 5', '']) assert.equal(wish(text), null, text);
  assert.equal(findModel(list, 'gpt astra').id, 'c', 'the first of its kind');
});

test('everything is approved only once the person says so, and that is remembered', async (t) => {
  const fakes = install(t);
  const { bridge, host } = await start(t, 'claude', { fakes });
  assert.equal(host.state.asks, true);
  const request = bridge.until((m) => m.type === 'agent_request');
  const answer = bridge.say('shell');
  await request;
  bridge.emit('agent', { do: 'asking', on: 'no' });
  assert.equal(host.state.asks, true, 'only a plain false');
  bridge.emit('agent', { do: 'asking', on: false });
  assert.equal(await answer, 'It ran.', 'what waited is allowed too');
  const allowed = [];
  host.on('allowed', (r) => allowed.push(r.text));
  const before = bridge.sent.filter((m) => m.type === 'agent_request').length;
  assert.equal(await bridge.say('shell'), 'It ran.');
  assert.deepEqual(allowed, ['echo hi'], 'the terminal still hears of it');
  assert.equal(bridge.sent.filter((m) => m.type === 'agent_request').length, before);
  await host.close();

  const again = await start(t, 'codex', { fakes });
  assert.equal(await again.bridge.say('shell'), 'It ran.');
  assert.match(await again.bridge.say('Ask me first.'), /ask you first/);
  const asked = again.bridge.until((m) => m.type === 'agent_request');
  const refused = again.bridge.say('shell');
  again.host.answer((await asked).id, false);
  assert.equal(await refused, 'It was refused.');
  // No app is ever started with its own questions off.
  assert.equal(fakes.log.some((l) => l.args?.some((a) => /^--.*(bypass|skip|yolo)/i.test(a)) || l.got?.params?.approvalPolicy === 'never'), false);
});

test('which words turn questions off and on', () => {
  for (const text of ['Approve everything.', 'auto approve', 'auto-approve everything', 'stop asking', "Don't ask again", 'please stop asking me for permission']) assert.equal(askingWish(text), false, text);
  for (const text of ['Ask me first', 'ask for permission', 'start asking me first']) assert.equal(askingWish(text), true, text);
  for (const text of ['approve', 'yes', 'stop', 'ask the statue first', 'approve everything on the list']) assert.equal(askingWish(text), null, text);
});
