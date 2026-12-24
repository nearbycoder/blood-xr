// The bridge as a stranger on the network meets it.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { Bridge, withLive } from '../../tools/live/bridge.mjs';

const repo = fileURLToPath(new URL('../..', import.meta.url));

async function start(t, options = {}) {
  const root = mkdtempSync(join(tmpdir(), 'bxr-bridge-'));
  cpSync(join(repo, 'demos/hello'), join(root, 'demos/hello'), { recursive: true });
  mkdirSync(join(root, 'engine'));
  mkdirSync(join(root, '.git'));
  writeFileSync(join(root, '.git', 'config'), 'private');
  writeFileSync(join(tmpdir(), 'bxr-outside.txt'), 'private');
  symlinkSync(join(tmpdir(), 'bxr-outside.txt'), join(root, 'demos/hello/out.txt'));
  const home = join(root, 'home');
  const bridge = await Bridge.start({ root, home, port: 0, watch: false, ...options });
  t.after(() => bridge.close());
  const token = bridge.pairing.redeem(bridge.pairing.code().code, 'Test').token;
  return { bridge, token, cookie: `bxr_live=${token}`, host: `localhost:${bridge.port}` };
}

/** One request, with every header under the test's control. */
function ask(bridge, path, { method = 'GET', headers = {}, body, plain = false } = {}) {
  const lib = bridge.wifi && !plain ? https : http;
  return new Promise((done, fail) => {
    const req = lib.request({ host: '127.0.0.1', port: bridge.port, path, method, headers: { host: `localhost:${bridge.port}`, ...headers }, rejectUnauthorized: false }, (res) => {
      let text = '';
      res.on('data', (d) => { text += d; });
      res.on('end', () => done({ status: res.statusCode, headers: res.headers, text }));
    });
    req.on('upgrade', (res, socket) => done({ status: res.statusCode, socket }));
    req.on('error', fail);
    req.end(body);
  });
}

const upgrade = (origin, extra = {}) => ({ headers: {
  connection: 'Upgrade', upgrade: 'websocket', 'sec-websocket-version': '13', 'sec-websocket-key': randomBytes(16).toString('base64'), ...(origin ? { origin } : {}), ...extra,
} });

function frame(text, { op = 1, fin = true, masked = true } = {}) {
  const body = Buffer.from(text), mask = randomBytes(4);
  const head = [(fin ? 0x80 : 0) | op];
  if (body.length < 126) head.push((masked ? 0x80 : 0) | body.length); else head.push((masked ? 0x80 : 0) | 126, body.length >> 8, body.length & 255);
  return Buffer.concat([Buffer.from(head), ...(masked ? [mask] : []), body.map((b, i) => (masked ? b ^ mask[i & 3] : b))]);
}
const closed = (socket) => new Promise((done) => {
  let data = Buffer.alloc(0);
  socket.on('data', (d) => { data = Buffer.concat([data, d]); });
  socket.on('close', () => done(data));
  socket.on('error', () => {});
});
/** The code of the close frame at the end of what was received. */
const closeCode = (data) => data.readUInt16BE(data.length - 2);
const hello = JSON.stringify({ type: 'hello', experience: 'hello', mode: 'flat', build: '' });

test('without pairing there is only the pairing page', async (t) => {
  const { bridge } = await start(t);
  for (const path of ['/', '/demos/hello/', '/demos/hello/game.blood', '/host/run.js', '/dist/hello.wasm', '/live/me', '/nothing']) {
    const page = await ask(bridge, path);
    assert.equal(page.status, 401, path);
    assert.match(page.text, /<h1>Pair this device<\/h1>/);
    assert.match(page.headers['content-security-policy'], /default-src 'none'/);
    // Nothing about what is here: the same page for a file that exists and one that doesn't.
    assert.ok(!page.text.includes('hello'));
    const part = await ask(bridge, path, { headers: { 'sec-fetch-dest': 'script' } });
    assert.deepEqual([part.status, part.text], [401, '']);
  }
  assert.equal((await ask(bridge, '/demos/hello/game.blood', { headers: { cookie: `bxr_live=${randomBytes(32).toString('base64url')}` } })).status, 401);
});

test('a name that is not ours is refused, paired or not', async (t) => {
  const { bridge, cookie } = await start(t);
  for (const host of ['evil.example', `evil.example:${bridge.port}`, 'localhost', `127.0.0.1.nip.io:${bridge.port}`, `localhost:${bridge.port}.evil.example`]) {
    const r = await ask(bridge, '/', { headers: { host, cookie } });
    assert.deepEqual([r.status, r.text], [421, ''], host);
    assert.equal((await ask(bridge, '/live/socket', upgrade(`http://localhost:${bridge.port}`, { host, cookie }))).status, 421);
  }
});

test('the socket needs this origin and a paired device', async (t) => {
  const { bridge, cookie, host } = await start(t);
  const ours = `http://${host}`;
  for (const origin of [null, 'null', 'http://evil.example', 'https://evil.example', `https://${host}`, `http://localhost:${bridge.port + 1}`, `${ours}.evil.example`]) {
    assert.equal((await ask(bridge, '/live/socket', upgrade(origin, { cookie }))).status, 403, String(origin));
  }
  assert.equal((await ask(bridge, '/live/socket', upgrade(ours))).status, 401);
  assert.equal((await ask(bridge, '/live/socket', upgrade(ours, { cookie: 'bxr_live=wrong' }))).status, 401);
  assert.equal((await ask(bridge, '/live/other', upgrade(ours, { cookie }))).status, 404);
  const good = await ask(bridge, '/live/socket', upgrade(ours, { cookie }));
  assert.equal(good.status, 101);
  good.socket.destroy();
});

test('pairing answers only this origin, and says nothing useful to a guesser', async (t) => {
  const { bridge, host } = await start(t);
  const json = { 'content-type': 'application/json', origin: `http://${host}` };
  const code = bridge.pairing.code().code;
  const post = (headers, body) => ask(bridge, '/live/pair', { method: 'POST', headers, body });
  assert.equal((await post({ ...json, origin: 'http://evil.example' }, JSON.stringify({ code }))).status, 403);
  assert.equal((await post({ ...json, 'content-type': 'text/plain' }, JSON.stringify({ code }))).status, 403);
  assert.equal((await post(json, 'x'.repeat(5000))).status, 413);
  assert.equal((await post(json, 'nope')).status, 400);
  assert.equal((await post(json, 'null')).status, 403);
  const paired = await post(json, JSON.stringify({ code, name: 'Quest 3' }));
  assert.equal(paired.status, 200);
  const set = paired.headers['set-cookie'][0];
  assert.match(set, /HttpOnly; SameSite=Strict/);
  assert.ok(!paired.text.includes(set.split(/[=;]/)[1]), 'the token is only in the cookie');
  assert.equal((await ask(bridge, '/live/me', { headers: { cookie: set.split(';')[0] } })).text, '{"name":"Quest 3"}');
});

test('a paired device still gets no hidden files, nothing outside, and cannot write', async (t) => {
  const { bridge, cookie } = await start(t);
  const get = (path, method) => ask(bridge, path, { method, headers: { cookie } });
  assert.equal((await get('/demos/hello/')).status, 200);
  for (const path of ['/.git/config', '/demos/hello/out.txt', '/..%2f..%2fetc/passwd', '/%2e%2e/%2e%2e/etc/passwd', '/demos/%00', '/home/devices.json/..', '/node_modules/x']) {
    assert.equal((await get(path)).status, 404, path);
  }
  assert.equal((await get('/demos/hello/game.blood', 'GET')).status, 404, 'source never goes over the network');
  for (const method of ['POST', 'PUT', 'DELETE', 'PATCH']) assert.equal((await get('/demos/hello/game.blood', method)).status, 405);
  assert.equal((await get('/%zz')).status, 400);
});

test('people\'s own worlds go to paired devices only, and come from our own pages only', async (t) => {
  const { bridge, cookie, host } = await start(t);
  const id = 'abcdefabcdef', path = `/live/worlds/${id}`;
  const world = JSON.stringify({ v: 1, id, name: 'Harbour', start: 'blank', changed: 5, made: 5 });
  const send = (method, headers, body, to = path) => ask(bridge, to, { method, headers, body });
  const ours = { cookie, origin: `http://${host}`, 'content-type': 'application/json' };
  assert.equal((await send('PUT', { ...ours, cookie: '' }, world)).status, 401);
  assert.equal((await send('GET', {}, undefined, '/live/worlds')).status, 401);
  for (const origin of ['http://evil.example', 'null', '']) assert.equal((await send('PUT', { ...ours, origin }, world)).status, 403);
  assert.equal((await send('GET', { cookie }, undefined, '/live/worlds')).text, '[]');
  assert.equal((await send('PUT', ours, world)).status, 200);
  assert.equal((await send('GET', { cookie }, undefined, '/live/worlds')).text, `[{"id":"${id}","changed":5}]`);
  const got = await send('GET', { cookie });
  assert.equal(JSON.parse(got.text).name, 'Harbour');
  assert.deepEqual([got.headers['content-type'], got.headers['x-content-type-options'], got.headers['cache-control']], ['application/json', 'nosniff', 'no-store']);
  assert.equal((await send('PUT', ours, world, '/live/worlds/..%2f..%2fdevices')).status, 404);
  assert.equal((await send('DELETE', { ...ours, origin: 'http://evil.example' }, undefined, `${path}?since=5`)).status, 403);
  assert.ok(bridge.worlds.get(id));
});

test('a socket that breaks the rules is closed with the reason', async (t) => {
  const { bridge, cookie, host } = await start(t);
  const open = async () => (await ask(bridge, '/live/socket', upgrade(`http://${host}`, { cookie }))).socket;
  const cases = [
    [1002, [frame(hello, { masked: false })]],
    [1003, [frame(hello, { op: 2 })]],
    [1002, [frame('more', { op: 0 })]],
    [1002, [frame('x'.repeat(126), { op: 9 })]],
    [1007, [frame('not json')]],
    [1007, [frame(Buffer.from([0xff, 0xfe]))]],
    [1008, [frame('{"type":"said","text":"hi"}')]],
    [1008, [frame('{"type":"opened","experience":"hello"}')]],
    [1008, [frame('{"type":"hello","experience":"../engine"}')]],
    [1008, [frame(hello), frame('{"type":"opened","experience":"../engine"}')]],
    // Claims 9 MB; refused before any of it arrives.
    [1009, [Buffer.from([0x81, 0xff, 0, 0, 0, 0, 0, 0x90, 0, 0, 1, 2, 3, 4])]],
  ];
  for (const [code, frames] of cases) {
    const socket = await open();
    const end = closed(socket);
    for (const f of frames) socket.write(f);
    assert.equal(closeCode(await end), code, frames[0].toString('latin1').slice(0, 40));
  }
  // The same greeting in three pieces is fine.
  const socket = await open();
  const joined = new Promise((done) => bridge.once('joined', done));
  socket.write(frame(hello.slice(0, 5), { fin: false }));
  socket.write(frame(hello.slice(5, 9), { op: 0, fin: false }));
  socket.write(frame(hello.slice(9), { op: 0 }));
  assert.equal((await joined).experience, 'hello');
  socket.destroy();
});

test('a page that goes on to a world of the person\'s own stays the same page', async (t) => {
  const { bridge, cookie, host } = await start(t);
  const { socket } = await ask(bridge, '/live/socket', upgrade(`http://${host}`, { cookie }));
  t.after(() => socket.destroy());
  const once = (what) => new Promise((done) => bridge.once(what, done));
  let left = 0;
  bridge.on('left', () => { left++; });
  const joined = once('joined');
  socket.write(frame(hello));
  const peer = await joined;
  assert.equal(peer.world, null);
  const opened = once('opened');
  socket.write(frame(JSON.stringify({ type: 'opened', experience: 'hello', build: '', world: { id: 'a'.repeat(90), name: 'n'.repeat(90), about: 7, more: 'x' } })));
  assert.equal(await opened, peer);
  assert.deepEqual([peer.world.id.length, peer.world.name.length, Object.keys(peer.world)], [40, 60, ['id', 'name', 'about', 'web']]);
  assert.deepEqual(peer.world.web, []);
  assert.deepEqual([bridge.peers.length, left], [1, 0]);
});

test('devices are chosen by name, all at once, or the last one used', async (t) => {
  const { bridge, host } = await start(t);
  assert.throws(() => bridge.choose(), /No page is connected/);
  const sockets = [];
  for (const name of ['Quest 3', 'Quest 2']) {
    const { token } = bridge.pairing.redeem(bridge.pairing.code().code, name);
    const { socket } = await ask(bridge, '/live/socket', upgrade(`http://${host}`, { cookie: `bxr_live=${token}` }));
    const joined = new Promise((done) => bridge.once('joined', done));
    socket.write(frame(hello));
    await joined;
    socket.on('error', () => {});
    sockets.push(socket);
  }
  assert.equal(bridge.choose()[0].name, 'Quest 2');
  assert.equal(bridge.choose('quest 3')[0].name, 'Quest 3');
  assert.equal(bridge.choose('all').length, 2);
  assert.throws(() => bridge.choose('Aura'), /Connected: Quest 2, Quest 3/);
  const heard = new Promise((done) => bridge.once('said', done));
  sockets[0].write(frame(JSON.stringify({ type: 'said', text: 'bigger', how: 'spoken' })));
  assert.equal((await heard).device, 'Quest 3');
  assert.equal(bridge.choose()[0].name, 'Quest 3');
  // A page that goes away answers what it was asked with a reason, at once.
  const asked = bridge.ask(bridge.choose()[0], 'stats');
  sockets[0].destroy();
  await assert.rejects(asked, /disconnected before it answered/);
  sockets[1].destroy();
});

test('over Wi-Fi it is all one https origin, and http is sent there', async (t) => {
  const { bridge, cookie, host } = await start(t, { wifi: true });
  assert.ok(bridge.addresses.every((a) => a.startsWith('https://')));
  assert.equal((await ask(bridge, '/')).status, 401);
  assert.equal((await ask(bridge, '/demos/hello/', { headers: { cookie } })).status, 200);
  const plain = await ask(bridge, '/demos/hello/', { plain: true, headers: { cookie } });
  assert.deepEqual([plain.status, plain.headers.location, plain.text], [308, `https://${host}/`, '']);
  assert.equal((await ask(bridge, '/', { plain: true, headers: { host: 'evil.example' } })).status, 421);
  assert.equal((await ask(bridge, '/live/socket', upgrade(`http://${host}`, { cookie }))).status, 403, 'an http origin is not ours');
  const good = await ask(bridge, '/live/socket', upgrade(`https://${host}`, { cookie }));
  assert.equal(good.status, 101);
  good.socket.destroy();
  const code = bridge.pairing.code().code;
  const r = await ask(bridge, '/live/pair', { method: 'POST', headers: { 'content-type': 'application/json', origin: `https://${host}` }, body: JSON.stringify({ code }) });
  assert.match(r.headers['set-cookie'][0], /; Secure$/);
});

test('without --wifi nothing but this computer can connect', async (t) => {
  const { bridge } = await start(t);
  assert.deepEqual(bridge.addresses, [`http://localhost:${bridge.port}`]);
  const { networkInterfaces } = await import('node:os');
  const lan = Object.values(networkInterfaces()).flat().find((i) => i.family === 'IPv4' && !i.internal);
  if (!lan) return;
  await assert.rejects(new Promise((done, fail) => http.get({ host: lan.address, port: bridge.port, timeout: 2000 }, done).on('error', fail).on('timeout', () => fail(new Error('no answer')))));
});

test('only pages the bridge serves carry the mark', () => {
  assert.equal(withLive('<!doctype html><html lang="en"><meta charset="utf-8"><title>x</title>'), '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="bxr-live"><title>x</title>');
  assert.equal(withLive('<p>hi'), '<meta name="bxr-live"><p>hi');
});

test('only a paired device can send a recording, from this page, and not a long one', async (t) => {
  const { bridge, cookie, host } = await start(t);
  Object.defineProperty(bridge.voice, 'available', { value: true });
  bridge.voice.hear = async (wav, language) => `${wav.length} ${language}`;
  const send = (headers, body = 'RIFF') => ask(bridge, '/live/hear?language=en-GB', { method: 'POST', headers, body });
  assert.equal((await send({ origin: `http://${host}` })).status, 401);
  assert.equal((await send({ cookie })).status, 403);
  assert.equal((await send({ cookie, origin: 'https://elsewhere.example' })).status, 403);
  assert.deepEqual(JSON.parse((await send({ cookie, origin: `http://${host}` })).text), { text: '4 en-GB' });
  assert.equal((await send({ cookie, origin: `http://${host}` }, Buffer.alloc(3e6)).catch(() => ({ status: 413 }))).status, 413);
});
