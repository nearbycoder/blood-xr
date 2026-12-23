// The bridge's speaking service, with a stand-in for uv and for the model.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync } from 'node:fs';
import http from 'node:http';
import { join } from 'node:path';
import test from 'node:test';
import { Bridge } from '../../tools/live/bridge.mjs';
import { Speaker, reader } from '../../tools/live/speaker.mjs';
import { install, repo } from '../fakes/kit.mjs';

const windows = process.platform === 'win32' && 'the stand-ins are shell scripts';
const until = async (is, what, ms = 5000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((on) => setTimeout(on, 5))) if (await is()) return;
  assert.fail(`waited too long for ${what}`);
};

function speaker(t, set) {
  const fakes = install(t, ['uv']);
  if (set) fakes.set(set);
  const it = new Speaker(fakes.home);
  const news = [];
  it.on('news', (text) => news.push(text));
  fakes.ends.push(() => it.close());
  return { it, news, fakes, runs: () => fakes.log.filter((l) => l.started) };
}

const all = async (sound, stop = Infinity) => {
  const parts = [];
  for await (const p of sound) { parts.push(p); if (parts.length >= stop) break; }
  return Buffer.concat(parts);
};

test('messages come apart however they are cut', () => {
  const sound = Buffer.from('{"not":"json"}\n\n');
  const whole = Buffer.concat([Buffer.from('{"state":"ready"}\n{"id":1,"bytes":16}\n'), sound, Buffer.from('{"id":1,"done":true}\n')]);
  for (const size of [1, 3, 7, whole.length]) {
    const got = [];
    const take = reader((m, s) => got.push([m, s]));
    for (let i = 0; i < whole.length; i += size) take(whole.subarray(i, i + size));
    assert.deepEqual(got, [[{ state: 'ready' }, null], [{ id: 1, bytes: 16 }, sound], [{ id: 1, done: true }, null]]);
  }
});

test('it is set up once, pinned, and says how it is going', { skip: windows }, async (t) => {
  const { it, news, fakes, runs } = speaker(t);
  it.start();
  it.start();
  assert.equal(it.state, 'preparing');
  assert.equal(await it.ready(5000), true);
  assert.match(news.join('\n'), /Setting up the five voices.*\nDownloading the stand-in\.\nThe five voices are ready\./s);
  const [venv, pip] = fakes.log.filter((l) => l.app === 'uv').map((l) => l.args.join(' '));
  assert.match(venv, /^venv .*--python 3\.13/);
  assert.match(pip, /^pip install .*--require-hashes .*speak\.txt$/);
  assert.equal(runs().length, 1);
  assert.equal(runs()[0].telemetry, '0');
  // Another start finds what is there.
  const again = new Speaker(fakes.home);
  t.after(() => again.close());
  again.start();
  assert.equal(await again.ready(5000), true);
  assert.equal(fakes.log.filter((l) => l.app === 'uv').length, 2);
});

test('sound comes in pieces, answers take turns, and leaving stops the making', { skip: windows }, async (t) => {
  const { it, fakes } = speaker(t);
  it.start();
  await it.ready(5000);
  const long = { voice: 'marrow' }, short = { voice: 'scarlet' };
  let longDone = false;
  const first = all(it.say(['a'.repeat(200)], long)).then((b) => { longDone = true; return b; });
  const second = await all(it.say(['Done.'], short));
  assert.equal(second.length, 5 * 480 * 2);
  assert.equal(longDone, false, 'the short one did not wait for the long one');
  assert.equal((await first).length, 200 * 480 * 2);
  await all(it.say(['b'.repeat(500)], long), 2);
  await until(() => fakes.log.some((l) => l.got?.stop), 'the stop');
  const asked = fakes.log.filter((l) => l.got?.id).at(-1).got;
  assert.deepEqual([asked.voice, asked.speed, asked.language], ['marrow', 1, 'en']);
});

test('it starts again when it falls, but not for ever', { skip: windows }, async (t) => {
  const { it, runs } = speaker(t, { speak: 'falls once' });
  it.start();
  await it.ready(5000);
  await assert.rejects(all(it.say(['Hello.'], { voice: 'scarlet' })), /stopped/);
  assert.equal(await it.ready(5000), true);
  assert.equal((await all(it.say(['Hello.'], { voice: 'scarlet' }))).length, 6 * 960);
  assert.equal(runs().length, 2);

  const other = speaker(t, { speak: 'falls' });
  other.it.start();
  assert.equal(await other.it.ready(8000), false);
  assert.equal(other.it.state, 'failed');
  assert.equal(other.runs().length, 3);
  assert.match(other.news.at(-1), /keep stopping \(it fell\)/);
});

test('without access, or the internet, it says what to do', { skip: windows }, async (t) => {
  const { it, news } = speaker(t, { speak: 'access' });
  it.start();
  assert.equal(await it.ready(5000), false);
  assert.match(news.at(-1), /https:\/\/huggingface\.co\/neuphonic\/neutts-mini-1, accept its terms, run "hf auth login"/);
  assert.equal(news.filter((n) => /permission/.test(n)).length, 1);
  const other = speaker(t, { uv: 'fails' });
  other.it.start();
  assert.equal(await other.it.ready(5000), false);
  assert.match(other.news.at(-1), /could not be set up: error: no internet/);
});

test('it ends with the program that started it', { skip: windows }, async (t) => {
  const { it, runs } = speaker(t);
  it.start();
  await it.ready(5000);
  const { pid } = runs()[0];
  process.kill(pid, 0);
  const waiting = all(it.say(['a'.repeat(400)], { voice: 'scarlet' }));
  it.close();
  await assert.rejects(waiting, /closing|stopped/);
  await until(() => { try { process.kill(pid, 0); return false; } catch { return true; } }, 'its end');
});

// ── Over the network ──

async function bridged(t, set, options = {}) {
  const fakes = install(t, ['uv']);
  if (set) fakes.set(set);
  mkdirSync(fakes.home, { recursive: true });
  const bridge = await Bridge.start({ root: repo, home: fakes.home, port: 0, watch: false, ...options });
  fakes.ends.push(() => bridge.close());
  const host = `localhost:${bridge.port}`, origin = `http://${host}`;
  const pair = (name) => `bxr_live=${bridge.pairing.redeem(bridge.pairing.code().code, name).token}`;
  const cookie = pair('Quest 3');
  const post = (path, body, headers = { cookie, origin }) => new Promise((done, fail) => {
    const req = http.request({ host: '127.0.0.1', port: bridge.port, path, method: 'POST', headers: { host, ...headers } }, (res) => {
      const parts = [];
      const got = { status: res.statusCode, type: res.headers['content-type'], res, get size() { return Buffer.concat(parts).length; } };
      res.on('data', (d) => parts.push(d));
      res.on('error', () => {});
      done({ ...got, parts, over: new Promise((end) => res.on('close', () => end(Buffer.concat(parts)))) });
    });
    req.on('error', fail);
    req.end(body);
  });
  /** A page of its own, which keeps what it is sent and answers what it is asked. */
  const page = async (as = cookie) => {
    const sent = [];
    const ws = new WebSocket(`ws://${host}/live/socket`, { headers: { cookie: as, origin } });
    ws.onmessage = ({ data }) => {
      const m = JSON.parse(data);
      sent.push(m);
      if (m.type === 'ask') ws.send(JSON.stringify({ type: 'result', id: m.id, value: {} }));
    };
    await new Promise((on) => { ws.onopen = on; });
    ws.send(JSON.stringify({ type: 'hello', experience: 'hello', mode: 'flat', build: '' }));
    await until(() => sent.some((m) => m.type === 'welcome'), 'a welcome');
    t.after(() => ws.close());
    return { sent, tell: (m) => ws.send(JSON.stringify(m)), last: (type) => sent.findLast((m) => m.type === type) };
  };
  return { fakes, bridge, post, page, pair, cookie, origin };
}

test('an answer is sent while it is made, to a paired device and from its page only', { skip: windows }, async (t) => {
  const { bridge, fakes, post, cookie, origin } = await bridged(t);
  bridge.voice.start();
  await bridge.voice.speaker.ready(5000);
  assert.equal((await post('/live/speak', 'Hi.', { origin })).status, 401);
  assert.equal((await post('/live/speak', 'Hi.', { cookie })).status, 403);
  assert.equal((await post('/live/speak', 'Hi.', { cookie, origin: 'https://elsewhere.example' })).status, 403);
  assert.equal((await post('/live/speak', 'x'.repeat(9000)).catch(() => ({ status: 413 }))).status, 413);
  const reply = await post('/live/speak?language=de-DE', 'One is here. Two is here.');
  assert.deepEqual([reply.status, reply.type], [200, 'audio/pcm']);
  assert.ok(Buffer.concat(reply.parts).length < 24 * 960, 'it begins before it is whole');
  assert.equal((await reply.over).length, 24 * 960);
  const asked = () => fakes.log.filter((l) => l.got?.id).at(-1).got;
  assert.deepEqual([asked().sentences, asked().language, asked().voice], [['One is here.', 'Two is here.'], 'de-DE', 'scarlet']);
  // However long the text, only so much of it is made.
  const long = await post('/live/speak', 'It goes on. '.repeat(600));
  assert.equal(asked().sentences.join(' ').length <= 1200, true);
  // Nobody can have the computer say many things at once.
  const others = await Promise.all([1, 2, 3].map(() => post('/live/speak', 'And on. '.repeat(100))));
  assert.deepEqual(others.map((o) => o.status), [200, 200, 429]);
  const before = fakes.log.filter((l) => l.got?.stop).length;
  for (const r of [long, ...others]) r.res.destroy();
  await until(() => fakes.log.filter((l) => l.got?.stop).length === before + 3, 'all three to stop');
  const sample = await post('/live/speak?sample=marrow', '');
  await sample.over;
  assert.match(asked().sentences.join(' '), /^I am Marrow\./);
});

test('the voice is changed by saying so, without the agent, and stays changed', { skip: windows }, async (t) => {
  const { bridge, page, pair } = await bridged(t);
  const said = [];
  bridge.on('said', (m) => said.push(m.text));
  bridge.voice.start();
  await bridge.voice.speaker.ready(5000);
  const one = await page(), two = await page(), other = await page(pair('Quest 2'));
  assert.deepEqual([one.last('welcome').voices.length, one.last('welcome').voice], [5, 'scarlet']);
  assert.deepEqual(Object.keys(one.last('welcome').voices[0]), ['id', 'name', 'about']);
  const say = async (text) => {
    const n = one.sent.filter((m) => m.method === 'say').length;
    one.tell({ type: 'said', text, how: 'spoken' });
    await until(() => one.sent.filter((m) => m.method === 'say').length > n, `an answer to "${text}"`);
    return one.last('ask').params;
  };
  assert.deepEqual(await say('Use the deep voice.'), { text: 'I am Marrow. I have been down here for a very long time.', speak: true });
  assert.equal(one.last('voice').voice, 'marrow');
  await until(() => two.last('voice')?.voice === 'marrow', 'the other page of the same headset');
  assert.equal(other.last('voice'), undefined, 'another headset keeps its own');
  assert.match((await say('Next voice.')).text, /Droplet/);
  assert.match((await say('Next voice.')).text, /Scarlet/);
  assert.match((await say('Previous voice.')).text, /Droplet/);
  await say('Speak faster.');
  await say('Speak faster.');
  assert.equal(one.last('voice').speed, 1.5);
  assert.match((await say('Speak faster.')).text, /as fast as I can/);
  await say("Don't speak.");
  assert.equal(one.last('voice').muted, true);
  await say('Speak again.');
  assert.equal(one.last('voice').muted, false);
  assert.match((await say('What voices do you have?')).text, /Scarlet: .*Droplet: /);
  assert.match((await say('Change your voice to Dracula.')).text, /no voice called dracula/);
  assert.deepEqual(said, []);
  for (const text of ['Talk to me.', 'Use the deep voice for the troll.']) {
    one.tell({ type: 'said', text, how: 'spoken' });
    await until(() => said.includes(text), 'the agent to hear it');
  }
  // From a menu instead.
  one.tell({ type: 'voice', voice: 'graves', speed: 1 });
  await until(() => one.last('voice').voice === 'graves', 'the choice');
  assert.equal((await page()).last('welcome').voice, 'graves');
});

test('a voice is never shown off by another one', { skip: windows }, async (t) => {
  const { post } = await bridged(t, { speak: 'access' });
  const sample = await post('/live/speak?sample=marrow', '');
  await sample.over;
  assert.equal(sample.status, 422);
  assert.match(Buffer.concat(sample.parts).toString(), /accept its terms|still being set up/);
});

test('without the model there is no choice, and it is explained once', { skip: windows }, async (t) => {
  const { bridge, page } = await bridged(t, { speak: 'access' });
  bridge.voice.start();
  await bridge.voice.speaker.ready(5000);
  const first = await page();
  await until(() => first.last('note'), 'the note');
  assert.match(first.last('note').text, /accept its terms/);
  assert.deepEqual(first.last('welcome').voices, []);
  const second = await page();
  first.tell({ type: 'said', text: 'Next voice.', how: 'typed' });
  await until(() => first.last('ask'), 'an answer');
  assert.match(first.last('ask').params.text, /only this computer's own voice.*hf auth login/);
  assert.equal(second.last('note'), undefined);
});

test('with voices turned off, what is said about them is for the agent', { skip: windows }, async (t) => {
  process.env.BXR_LIVE_VOICE = 'off';
  t.after(() => { delete process.env.BXR_LIVE_VOICE; });
  const { bridge, page, post, fakes } = await bridged(t);
  bridge.voice.start();
  const one = await page();
  const heard = new Promise((done) => { bridge.once('said', done); });
  one.tell({ type: 'said', text: 'Next voice.', how: 'typed' });
  assert.equal((await heard).text, 'Next voice.');
  assert.equal((await post('/live/speak', 'Hi.')).status, 404);
  assert.equal(existsSync(join(fakes.folder, 'log.jsonl')), false, 'nothing was started');
});
