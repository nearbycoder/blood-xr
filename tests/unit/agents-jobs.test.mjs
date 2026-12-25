// The person is answered at once whatever else goes on, and work in the background comes back into the
// project without anything of theirs being lost. The apps and the compiler are fakes; the files are real.
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { Host } from '../../tools/live/agents/host.mjs';
import { fakeBridge, install, repo } from '../fakes/kit.mjs';

const WAYS = { claude: 'claude', codex: 'codex', opencode: 'opencode', pi: 'pi' };
const sleep = (ms) => new Promise((done) => { setTimeout(done, ms); });
async function until(what, is) { for (let i = 0; i < 400; i++) { const v = await is(); if (v) return v; await sleep(25); } throw new Error(`It never came to this: ${what}.`); }

async function start(t, id, { fakes, set, allowAll = true, browse, asks } = {}) {
  fakes ??= install(t, ['claude', 'codex', 'opencode', 'pi', 'blood']);
  if (set) fakes.set({ [id]: set });
  const root = join(fakes.folder, 'root'), file = (name) => join(root, 'demos/hello', name);
  if (!existsSync(root)) {
    cpSync(join(repo, 'demos/hello'), join(root, 'demos/hello'), { recursive: true });
    writeFileSync(file('car.blood'), 'wheels: 4\n\n\nbody: plain\n\n\ndoors: 2\n\n\nglass: clear\n');
    mkdirSync(join(root, 'dist'));
    mkdirSync(join(root, 'engine'));
    for (const f of ['workspace.blood', 'package.lock']) cpSync(join(repo, f), join(root, f));
  }
  const bridge = Object.assign(fakeBridge({ root, browse, kept: join(fakes.folder, 'kept') }), {
    wrote() {}, wroteFile() {}, builds: [], fails: 0,
    async rebuild(name) {
      const text = readFileSync(file('car.blood'), 'utf8');
      this.builds.push(text);
      if (text.includes('BROKEN')) return { ok: false, ms: 1, diagnostics: 'BROKEN', devices: [] };
      return { ok: true, ms: 1, id: 'x', bytes: 1, devices: [this.fails-- > 0 ? { device: 'Quest 3', ok: false, error: 'It trapped.' } : { device: 'Quest 3', ok: true }] };
    },
  });
  const host = new Host(bridge, { home: fakes.home, allowAll, ...(asks && { asks }) });
  fakes.ends.push(() => host.close());
  await host.choose(id);
  const jobs = () => bridge.sent.filter((m) => m.type === 'agent_jobs').at(-1)?.jobs ?? [];
  return {
    fakes, bridge, host, root, file, jobs,
    code: () => readFileSync(file('car.blood'), 'utf8'),
    /** Lets everything that takes long come to its end. */
    go: () => writeFileSync(join(fakes.folder, 'go'), ''),
    wait: () => rmSync(join(fakes.folder, 'go'), { force: true }),
    /** Says something without waiting for what comes of it. */
    speak: (text) => bridge.emit('said', { text, how: 'spoken', device: 'Quest 3', pointing: null }),
    /** Resolves when job `n` is `state`. */
    job: (n, ...states) => until(`job${n} is ${states.join(' or ')}, not ${JSON.stringify(jobs())}`, () => { const j = jobs().find((x) => x.id === `job${n}`); return j && states.includes(j.state) && j; }),
    /** Resolves when `words` have been said to them. */
    heard: (words) => until(`"${words}" is said, not ${JSON.stringify(bridge.said)}`, () => bridge.said.some((s) => s.includes(words))),
    prompts: () => fakes.log.map((l) => l.got?.message?.content?.[0]?.text ?? l.got?.params?.input?.[0]?.text ?? l.got?.params?.prompt?.[0]?.text ?? (l.got?.type === 'prompt' ? l.got.message : null)).filter((x) => typeof x === 'string'),
  };
}

for (const [way, id] of Object.entries(WAYS)) {
  test(`${way}: whoever speaks during a long turn is answered, and the turn goes on and comes back`, async (t) => {
    const w = await start(t, id);
    w.speak('long car.blood body: plain => body: real');
    await until('the work has begun', () => w.code().includes('real'));
    const asked = Date.now();
    assert.equal(await w.bridge.say('paint this blue'), 'It is blue now.');
    assert.ok(Date.now() - asked < 6000, `after ${Date.now() - asked} ms`);
    assert.equal(w.jobs()[0].state, 'working');
    assert.equal(w.code().includes('real'), false, 'what was half done has left the project');
    // The one it is spoken to now knows of it, and what was said before.
    const [prompt] = w.prompts().filter((p) => /:\npaint this blue/.test(p));
    assert.match(prompt, /in the background[^\n]*:\n\[\{"job":"job1"/);
    assert.match(prompt, /The person: long car\.blood/);
    w.go();
    const job = await w.job(1, 'done');
    assert.equal(job.files, 1);
    await w.heard('The long one is ready.');
    assert.match(w.code(), /body: real/);
    assert.equal(w.bridge.builds.at(-1), w.code(), 'the running world has it');
  });

  test(`${way}: what is said about the work reaches it while it goes on`, async (t) => {
    const w = await start(t, id);
    w.speak('long car.blood body: plain => body: real');
    await until('the work has begun', () => w.code().includes('real'));
    assert.match(await w.bridge.say('job job1 tell and make it red'), /told/);
    await until('it hears of it', () => w.fakes.log.some((l) => l.heard?.some((h) => h.includes('and make it red'))));
    assert.match(await w.bridge.say('job job1 stop'), /stopped/);
    await w.job(1, 'stopped');
    assert.match(w.code(), /body: plain/, 'nothing of it is in the project');
    assert.equal(existsSync(join(w.fakes.home, 'jobs')) && w.host.jobs.list.length, 1);
  });

  test(`${way}: work that is handed over begins at once, in a copy, and the conversation goes on`, async (t) => {
    const w = await start(t, id);
    assert.equal(await w.bridge.say('hand A real car: long car.blood body: plain => body: real'), 'I am on it.');
    assert.equal(await w.bridge.say('hello'), 'Hello there.');
    const job = await w.job(1, 'working');
    assert.equal(job.title, 'A real car');
    await until('the job has begun', () => w.fakes.log.some((l) => l.cwd?.includes('/jobs/')));
    assert.match(w.code(), /body: plain/);
    w.go();
    await w.job(1, 'done');
    assert.match(w.code(), /body: real/);
    const builds = readFileSync(join(w.fakes.folder, 'builds.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    assert.ok(builds.length > 0 && builds.every((b) => b.cwd.includes('/jobs/') && b.nice >= 15), `its builds give way to the person's: ${JSON.stringify(builds)}`);
    await w.heard('The long one is ready.');
    assert.match(await w.bridge.say('job job1 undo'), /taken_back/);
    assert.match(w.code(), /body: plain/);
  });
}

test('a turn that is about to end is not moved away', async (t) => {
  const w = await start(t, 'claude');
  w.speak('hello');
  w.speak('paint this blue');
  await w.heard('It is blue now.');
  assert.deepEqual(w.bridge.said, ['Hello there.', 'It is blue now.']);
  assert.deepEqual(w.jobs(), []);
});

test('two jobs that change the same file both arrive', async (t) => {
  const w = await start(t, 'codex');
  await w.bridge.say('hand Body: long car.blood body: plain => body: real');
  await w.bridge.say('hand Glass: long car.blood glass: clear => glass: dark');
  await w.job(2, 'working');
  await until('both have begun', () => w.fakes.log.filter((l) => l.cwd?.includes('/jobs/')).length >= 2);
  // And the person changes it by hand.
  writeFileSync(w.file('car.blood'), w.code().replace('wheels: 4', 'wheels: 6'));
  w.go();
  await w.job(1, 'done');
  await w.job(2, 'done');
  assert.equal(w.code(), 'wheels: 6\n\n\nbody: real\n\n\ndoors: 2\n\n\nglass: dark\n');
});

test('a conflict with a change by hand goes back to the job, and theirs is never lost', async (t) => {
  const w = await start(t, 'codex');
  await w.bridge.say('hand Body: long car.blood body: plain => body: real');
  await until('it has written', () => w.fakes.log.some((l) => l.cwd?.includes('/jobs/')) && w.host.jobs.list[0].copy?.made && w.host.jobs.list[0].copy.changes().length);
  writeFileSync(w.file('car.blood'), w.code().replace('body: plain', 'body: by hand'));
  w.go();
  await w.job(1, 'done');
  assert.match(w.code(), /body: real\n[^]*body: by hand|body: by hand\n[^]*body: real/);
  assert.doesNotMatch(w.code(), /<<<<|>>>>/);
  assert.match(w.fakes.log.find((l) => l.mending).mending, /car\.blood: both changed the same lines/);
  assert.equal(w.bridge.said.at(-1), 'It fits now.');
});

test('what does not compile never reaches the project', async (t) => {
  const w = await start(t, 'codex');
  await w.bridge.say('hand Body: long car.blood body: plain => body: BROKEN');
  w.go();
  await w.job(1, 'done');
  assert.ok(w.bridge.builds.every((b) => !b.includes('BROKEN')));
  assert.match(w.fakes.log.find((l) => l.mending).mending, /demos\/hello does not compile/);
  assert.match(w.code(), /body: mended/);
});

test('code that fails in the running world is taken out again', async (t) => {
  const w = await start(t, 'codex');
  w.bridge.fails = 1;
  await w.bridge.say('hand Body: long car.blood body: plain => body: real');
  w.go();
  await until('it is told', () => w.fakes.log.some((l) => /failed as it was put into the running world/.test(l.mending ?? '')));
  assert.ok(w.bridge.builds.some((b, i) => i > 0 && b.includes('plain')), 'the old code ran again');
  await w.job(1, 'done');
});

test('no more than two are handed over at once, and the third waits where it can be seen', async (t) => {
  const w = await start(t, 'codex');
  for (const n of ['One', 'Two', 'Three']) await w.bridge.say(`hand ${n}: long`);
  const third = await w.job(3, 'waiting');
  assert.equal(third.ahead, 1);
  // The person can still walk away from one more turn.
  w.speak('long');
  await sleep(300);
  assert.equal(await w.bridge.say('hello'), 'Hello there.');
  w.go();
  for (const n of [1, 2, 3, 4]) await w.job(n, 'done');
});

test('a job that has ended goes on when there is more to do about it', async (t) => {
  const w = await start(t, 'claude');
  await w.bridge.say('hand Body: long car.blood body: plain => body: real');
  w.go();
  await w.job(1, 'done');
  await w.heard('The long one is ready.');
  assert.match(await w.bridge.say('job job1 tell long car.blood glass: clear => glass: dark'), /going_on/);
  await w.job(1, 'working');
  await w.job(1, 'done');
  assert.match(w.code(), /body: real\n[^]*glass: dark/);
});

test('an app that can only run once has them wait, and says so', async (t) => {
  const w = await start(t, 'codex', { set: { one: true } });
  w.speak('long');
  await sleep(200);
  w.speak('paint this blue');
  await until('it is said', () => w.bridge.sent.some((m) => m.type === 'note' && /can't do two things at once/.test(m.text)));
  assert.deepEqual(w.bridge.said, []);
  w.go();
  await w.heard('It is blue now.');
  assert.deepEqual(w.bridge.said, ['The long one is ready.', 'It is blue now.']);
  assert.match(await w.bridge.say('hand Body: long'), /can't do two things at once/);
});

test('a job asks for itself, and the conversation goes on while it waits', async (t) => {
  const w = await start(t, 'claude', { allowAll: false });
  const request = w.bridge.until((m) => m.type === 'agent_request');
  await w.bridge.say('hand A command: shell');
  const r = await request;
  assert.equal(r.job, 'job1');
  assert.match(r.name, /in the background/);
  assert.equal(w.host.state.state === 'waiting', false);
  assert.equal(await w.bridge.say('hello'), 'Hello there.');
  w.host.answer(r.id, true);
  await w.heard('It ran.');
});

test('what a conversation has read goes with what it hands over, and with what follows it', async (t) => {
  const browse = { available: true, look: async () => ({ title: 'Buy now', image: 'AAAA' }) };
  const w = await start(t, 'claude', { browse });
  await w.bridge.say('read this');
  const request = w.bridge.until((m) => m.type === 'agent_request');
  await w.bridge.say('hand A command: shell');
  const r = await request;
  assert.equal(r.job, 'job1', 'although everything is allowed');
  assert.equal(r.what, 'standing');
  const next = w.bridge.until((m) => m.type === 'agent_request');
  w.host.answer(r.id, false);
  w.host.answer((await next).id, false);
  await w.job(1, 'done');
  // The next conversation is told of this one.
  w.speak('long');
  await sleep(300);
  assert.equal(await w.bridge.say('hello'), 'Hello there.');
  assert.equal(w.host.state.web, true);
  // A clean one that never heard of it stays free, and isn't told what the job found.
  await w.host.forget();
  assert.equal(w.host.state.web, false);
  await w.bridge.say('hello');
  const told = w.prompts().at(-1);
  assert.match(told, /"job":"job1"/);
  assert.doesNotMatch(told, /"title"|"result"|"doing"/);
});

test('what a job that has read a page reports to a new conversation is not handed on by it', async (t) => {
  const browse = { available: true, look: async () => ({ title: 'Buy now', image: 'AAAA' }) };
  const w = await start(t, 'claude', { browse });
  w.bridge.on('sent', (m) => { if (m.type === 'agent_request') w.host.answer(m.id, true); });
  await w.bridge.say('read this');
  await w.bridge.say('hand Body: long car.blood body: plain => body: real');
  await w.job(1, 'working');
  await w.host.forget();
  w.go();
  await w.heard('The long one is ready.');
  assert.equal(w.host.state.web, false);
  await w.bridge.say('hand A command: shell');
  await w.job(2, 'done');
  const told = w.prompts().findLast((p) => p.includes('The end of the conversation it comes from'));
  assert.match(told, /You: \(something that may quote a web page\)\nThe person: hand A command/);
  assert.doesNotMatch(told, /The long one is ready/);
});

test('a job outlives the server', async (t) => {
  const first = await start(t, 'claude');
  await first.bridge.say('hand Body: long car.blood body: plain => body: real');
  await until('it has written', () => first.host.jobs.list[0]?.copy?.made && first.host.jobs.list[0].copy.changes().length);
  await first.host.close();
  assert.match(first.code(), /body: plain/);
  const second = await start(t, 'claude', { fakes: first.fakes });
  await second.job(1, 'working');
  second.go();
  await second.job(1, 'done');
  assert.match(second.code(), /body: real/);
  assert.ok(second.prompts().some((p) => /was interrupted while you worked/.test(p)));
});

test('news waits until somebody is there to hear it', async (t) => {
  const w = await start(t, 'codex');
  await w.bridge.say('hand Body: long car.blood body: plain => body: real');
  const [peer] = w.bridge.peers.splice(0);
  w.go();
  await w.job(1, 'done');
  await sleep(100);
  assert.deepEqual(w.bridge.said, ['I am on it.']);
  w.bridge.peers.push(peer);
  w.bridge.emit('joined', peer);
  await w.heard('The long one is ready.');
});

test('that work is handed over is heard before all of it is written down, and once', async (t) => {
  const w = await start(t, 'claude');
  const from = Date.now();
  assert.equal(await w.bridge.say(`hand Body: long ${'and so on '.repeat(40)}`), 'I am on it.');
  assert.deepEqual(w.jobs(), [], `it was heard after ${Date.now() - from} ms`);
  await w.job(1, 'working');
  await sleep(300);
  assert.deepEqual(w.bridge.said, ['I am on it.']);
  w.go();
});

test('what is said while the app still starts doesn\'t wait for a long turn either', async (t) => {
  const w = await start(t, 'claude');
  w.speak('long');
  w.speak('paint this blue');
  await w.heard('It is blue now.');
  assert.equal((await w.job(1, 'working')).title, 'long');
  w.go();
});

test('what a turn says with a change is heard although it has moved away', async (t) => {
  const w = await start(t, 'codex');
  w.speak('long then tint');
  await sleep(300);
  assert.equal(await w.bridge.say('hello'), 'Hello there.');
  w.go();
  await w.heard('It is tinted.');
  await w.job(1, 'done');
  await sleep(100);
  assert.deepEqual(w.bridge.said, ['Hello there.', 'It is tinted.'], 'once, and nothing after it');
});

test('in a world of theirs a job changes the code of that world alone, and gives it some if it has none', { skip: !existsSync(join(repo, 'dist/hello.wasm')) && 'needs dist/hello.wasm' }, async (t) => {
  const w = await start(t, 'claude');
  const [peer] = w.bridge.peers, own = (id) => w.bridge.own.of(id);
  peer.world = { id: 'aaaaaaaaaaaa', name: 'Racetrack' };
  const code = (name) => readFileSync(join(w.root, 'worlds', name, 'car.blood'), 'utf8');
  assert.equal(await w.bridge.say('hand A real car: long car.blood body: plain => body: real'), 'I am on it.');
  await until('the job has begun', () => w.fakes.log.some((l) => l.cwd?.includes('/jobs/')));
  assert.equal(own('aaaaaaaaaaaa'), 'racetrack');
  assert.match(code('racetrack'), /body: plain/);
  // Once the page has gone over, it is there that it runs.
  peer.experience = 'racetrack';
  w.go();
  await w.job(1, 'done');
  assert.match(code('racetrack'), /body: real/);
  assert.match(w.code(), /body: plain/, 'what it began from stays as it was');
  assert.match(await w.bridge.say('job job1 undo'), /taken_back/);
  assert.match(code('racetrack'), /body: plain/);
});

test('a world whose job changed no code has none of its own afterwards', async (t) => {
  const w = await start(t, 'claude');
  w.bridge.peers[0].world = { id: 'bbbbbbbbbbbb', name: 'Quiet' };
  assert.equal(await w.bridge.say('hand Think: long'), 'I am on it.');
  await until('it has a folder', () => w.bridge.own.of('bbbbbbbbbbbb'));
  w.go();
  await w.job(1, 'done');
  assert.equal(w.bridge.own.of('bbbbbbbbbbbb'), null);
  assert.equal(existsSync(join(w.root, 'worlds/quiet')), false);
});

test('a round is not broken into: what is ready asks once, and goes in by itself when the round is over', async (t) => {
  const w = await start(t, 'claude');
  w.bridge.round = 'the round';
  await w.bridge.say('hand Body: long car.blood body: plain => body: real');
  w.go();
  const ready = await w.job(1, 'ready');
  assert.match(ready.doing, /^Ready/);
  await w.heard('The long one is ready. Shall I put it in now, or after the round?');
  assert.match(w.code(), /body: plain/);
  // Nothing of it runs while it waits.
  await until('its app has ended', () => w.host.jobs.list[0].session === null);
  await w.bridge.say('hello');
  assert.match(w.code(), /body: plain/);
  w.bridge.round = '';
  await w.job(1, 'done');
  assert.match(w.code(), /body: real/);
  await w.heard('Body: that is in now.');
  assert.equal(w.bridge.said.filter((s) => s.includes('Shall I')).length, 1);
});

test('what is ready goes in at once when they want it, and takes more to do with it first', async (t) => {
  const w = await start(t, 'claude');
  w.bridge.round = 'the round';
  await w.bridge.say('hand Body: long car.blood body: plain => body: real');
  w.go();
  await w.job(1, 'ready');
  assert.match(await w.bridge.say('job job1 tell long car.blood glass: clear => glass: dark'), /told/);
  await until('it has seen to that too', () => w.host.jobs.list[0].copy.changes().length && readFileSync(join(w.host.jobs.list[0].copy.root, 'demos/hello/car.blood'), 'utf8').includes('dark'));
  await w.job(1, 'ready');
  assert.match(w.code(), /body: plain/);
  assert.match(await w.bridge.say('job job1 put'), /goes_in/);
  await w.job(1, 'done');
  assert.match(w.code(), /body: real\n[^]*glass: dark/);
});

test('an answer to every name is not a round', async (t) => {
  const w = await start(t, 'claude');
  w.bridge.round = 'There is no tool of that name.';
  await w.bridge.say('hand Body: long car.blood body: plain => body: real');
  w.go();
  await w.job(1, 'done');
});

test('what is ready is put in after a new start of the server, without another turn', async (t) => {
  const w = await start(t, 'claude');
  w.bridge.round = 'the round';
  await w.bridge.say('hand Body: long car.blood body: plain => body: real');
  w.go();
  await w.job(1, 'ready');
  await w.host.close();
  const turns = w.prompts().length;
  const again = await start(t, 'claude', { fakes: w.fakes });
  await again.job(1, 'done');
  assert.match(again.code(), /body: real/);
  assert.equal(w.prompts().length, turns);
});

test('what a job builds in the world is signed, and undo keeps to whoever it is for', async (t) => {
  const w = await start(t, 'claude');
  await w.bridge.say('hand Tint: long then tint');
  await w.bridge.say('paint this blue');
  await w.bridge.say('undo');
  const requests = () => w.bridge.edits.filter((e) => e.method === 'command').map((e) => e.params.request);
  assert.deepEqual(requests().find((r) => r.op === 'undo'), { op: 'undo', by: '' });
  w.go();
  const job = await w.job(1, 'done');
  assert.deepEqual([job.files, job.undo], [0, true]);
  assert.equal(requests().find((r) => r.do)?.by, 'job1');
  await w.bridge.say('undo');
  assert.deepEqual(requests().at(-1), { op: 'undo', by: '' }, 'what has finished has its own way back');
  assert.match(await w.bridge.say('job job1 undo'), /taken_back/);
  assert.deepEqual(requests().at(-1), { op: 'undo', by: 'job1', steps: 64 });
  await w.job(1, 'undone');
});

test('news waits for a headset to be put on again, and for them to be back in that world', async (t) => {
  const w = await start(t, 'claude'), [peer] = w.bridge.peers;
  await w.bridge.say('hand Body: long car.blood body: plain => body: real');
  w.bridge.here = false;
  w.go();
  await w.job(1, 'done');
  await sleep(200);
  assert.equal(w.bridge.said.includes('The long one is ready.'), false);
  w.bridge.here = true;
  peer.experience = 'atrium';
  w.bridge.emit('opened', peer);
  await sleep(200);
  assert.equal(w.bridge.said.includes('The long one is ready.'), false);
  peer.experience = 'hello';
  w.bridge.emit('back', peer);
  await w.heard('The long one is ready.');
});

test('a job that needs a permission waits for somebody to be there to be asked', async (t) => {
  const w = await start(t, 'claude', { allowAll: false });
  w.bridge.here = false;
  await w.bridge.say('hand A command: shell');
  await w.job(1, 'working');
  await sleep(900);
  assert.equal(w.bridge.sent.some((m) => m.type === 'agent_request'), false);
  const request = w.bridge.until((m) => m.type === 'agent_request');
  w.bridge.here = true;
  w.bridge.emit('back', w.bridge.peers[0]);
  w.host.answer((await request).id, true);
  await w.heard('It ran.');
});

test('a job shows what there is so far, goes on, and is taken back whole', async (t) => {
  const w = await start(t, 'claude');
  await w.bridge.say('hand A real car: grow car.blood body: plain => body: better => body: real');
  await w.heard('The first of it is there.');
  assert.match(w.code(), /body: better/);
  assert.equal(w.bridge.builds.at(-1), w.code(), 'the running world has it');
  assert.equal(w.jobs()[0].state, 'working');
  // By hand meanwhile, in the same file.
  writeFileSync(w.file('car.blood'), w.code().replace('doors: 2', 'doors: 4'));
  w.go();
  const job = await w.job(1, 'done');
  assert.deepEqual([job.files, job.undo], [1, true]);
  await w.heard('All of it is there.');
  assert.match(w.code(), /body: real[^]*doors: 4/);
  assert.match(await w.bridge.say('job job1 undo'), /taken_back/);
  assert.match(w.code(), /body: plain[^]*doors: 4/);
  assert.equal(w.bridge.builds.at(-1), w.code());
});

test('what a job had shown stays when it is stopped, and can be taken back', async (t) => {
  const w = await start(t, 'claude');
  await w.bridge.say('hand A real car: grow car.blood body: plain => body: better => body: real');
  await w.heard('The first of it is there.');
  assert.match(await w.bridge.say('job job1 stop'), /stopped/);
  const job = await w.job(1, 'stopped');
  assert.deepEqual([job.files, job.undo], [1, true]);
  assert.match(w.code(), /body: better/);
  assert.match(await w.bridge.say('job job1 undo'), /taken_back/);
  assert.match(w.code(), /body: plain/);
  assert.equal((await w.job(1, 'undone')).undo, false);
});

test('a step that fails in the running world is taken out by itself, and the one before it stays', async (t) => {
  const w = await start(t, 'claude');
  await w.bridge.say('hand A real car: grow car.blood body: plain => body: better => body: real');
  await w.heard('The first of it is there.');
  w.bridge.fails = 1;
  w.go();
  await w.job(1, 'done');
  const at = w.bridge.builds.map((b) => /body: \w+/.exec(b)[0]);
  assert.deepEqual(at, ['body: better', 'body: real', 'body: better', 'body: real']);
});

test('nothing is shown in the middle of a round, and nothing is said of it', async (t) => {
  const w = await start(t, 'claude');
  w.bridge.round = 'the round';
  await w.bridge.say('hand A real car: grow car.blood body: plain => body: better => body: real');
  await until('it has heard why', () => w.fakes.log.some((l) => /in the middle of the round/.test(l.shown ?? '')));
  assert.match(w.code(), /body: plain/);
  await sleep(200);
  assert.equal(w.bridge.said.includes('The first of it is there.'), false);
  w.bridge.round = '';
  w.go();
  await w.job(1, 'done');
  assert.match(w.code(), /body: real/);
});

test('a job that shows nothing for long is asked for a first version, and one that has is left alone', async (t) => {
  // Long enough for the first job to have shown something, also on a small machine that does ten things at once.
  const w = await start(t, 'claude', { asks: [5000, 60_000] });
  await w.bridge.say('hand One: grow car.blood body: plain => body: better => body: real');
  await w.bridge.say('hand Two: long car.blood doors: 2 => doors: 4');
  await until('the second is asked', () => w.fakes.log.some((l) => l.heard?.some((h) => /sees nothing of this/.test(h))));
  assert.equal(w.host.jobs.list[0].journal.page().lines.some((l) => /sees nothing/.test(l.text ?? '')), false);
  assert.equal(w.fakes.log.filter((l) => JSON.stringify(l).includes('sees nothing of this') && l.got).length, 1, 'only that one');
  w.go();
  await w.job(1, 'done');
  await w.job(2, 'done');
});

test('a job is asked again when nothing new has been seen for long', async (t) => {
  const w = await start(t, 'claude', { asks: [1000, 1200] });
  await w.bridge.say('hand One: grow car.blood body: plain => body: better => body: real');
  await w.heard('The first of it is there.');
  await until('it is asked', () => w.fakes.log.some((l) => l.got && JSON.stringify(l).includes('nothing new of this')));
  w.go();
  await w.job(1, 'done');
  const asked = () => w.fakes.log.filter((l) => l.got && JSON.stringify(l).includes('nothing new of this')).length, then = asked();
  await sleep(1500);
  assert.equal(asked(), then, 'and not when it has ended');
});

test('the first code of a world of theirs can come in steps, and all of it goes back', { skip: !existsSync(join(repo, 'dist/hello.wasm')) && 'needs dist/hello.wasm' }, async (t) => {
  const w = await start(t, 'claude');
  const [peer] = w.bridge.peers;
  peer.world = { id: 'cccccccccccc', name: 'Racetrack' };
  const rebuilt = [], { rebuild } = w.bridge;
  w.bridge.rebuild = function (name) { rebuilt.push(name); return rebuild.call(this, name); };
  const code = () => readFileSync(join(w.root, 'worlds/racetrack/car.blood'), 'utf8');
  await w.bridge.say('hand A real car: grow car.blood body: plain => body: better => body: real');
  await w.heard('The first of it is there.');
  assert.match(code(), /body: better/);
  assert.deepEqual(rebuilt, ['racetrack'], 'the page they are in goes over to it');
  peer.experience = 'racetrack';
  w.bridge.emit('opened', peer);
  w.go();
  await w.job(1, 'done');
  await w.heard('All of it is there.');
  assert.match(code(), /body: real/);
  assert.match(w.code(), /body: plain/);
  assert.match(await w.bridge.say('job job1 undo'), /taken_back/);
  assert.match(code(), /body: plain/);
});
