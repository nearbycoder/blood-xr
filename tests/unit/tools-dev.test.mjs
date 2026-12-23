import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { get } from 'node:http';
import { join } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { readable } from '../../tools/build.mjs';
import { options } from '../../tools/dev.mjs';
import { serve } from '../../tools/serve.mjs';
import { copy, lacking, run } from './tools-kit.mjs';

const until = async (what, check) => {
  for (let i = 0; i < 600; i++) { if (check()) return; await new Promise((r) => setTimeout(r, 50)); }
  assert.fail(`waited 30 seconds for ${what}`);
};

test('the dev command says what it needs', () => {
  assert.deepEqual(options(['hello']), { name: 'hello', wifi: false, open: true });
  assert.deepEqual(options(['--wifi', 'hello', '--port', '9000', '--no-open']), { name: 'hello', wifi: true, open: false, port: 9000 });
  assert.match(options([]).problem, /hello/);
  assert.match(options(['nothing-here']).problem, /new\.mjs nothing-here/);
  assert.match(options(['hello', '--port', 'x']).problem, /port number/);
  assert.match(options(['hello', '--what']).problem, /--what/);
});

test('compiler errors start with the place and mark the column', () => {
  const text = readable(`[check] rejected type_mismatch: expected \`f32\`, found \`u64\` (hello.update) at demos/hello/game.blood:52:16 (expr 5)
  --> demos/hello/game.blood:52:16
   |
52 |     g.turned = 3 * g.spin
error: 1 definition(s) refused`);
  assert.equal(text, `demos/hello/game.blood:52:16
  expected \`f32\`, found \`u64\`
  52 |     g.turned = 3 * g.spin
     |                ^`);
  assert.equal(readable('something else entirely'), 'something else entirely');
});

test('the plain server: folders, types, and nothing hidden or outside', async (t) => {
  const { server, port } = await serve();
  t.after(() => server.close());
  const at = (path, method = 'GET') => new Promise((done, fail) => {
    // fetch would tidy the path before sending it.
    get({ port, path, method, agent: false }, (res) => { let body = ''; res.on('data', (d) => (body += d)); res.on('end', () => done({ status: res.statusCode, headers: res.headers, body })); }).on('error', fail).end();
  });
  const page = await at('/demos/hello/');
  assert.equal(page.status, 200);
  assert.equal(page.headers['content-type'], 'text/html; charset=utf-8');
  assert.equal(page.headers['cache-control'], 'no-store');
  const bare = await at('/demos/hello?a=1');
  assert.equal(bare.status, 301);
  assert.equal(bare.headers.location, '/demos/hello/?a=1');
  const head = await at('/package.json', 'HEAD');
  assert.equal(head.status, 200);
  assert.equal(head.body, '');
  assert.ok(Number(head.headers['content-length']) > 100);
  for (const path of ['/.git', '/.git/config', '/%2e%2e/%2e%2e/etc/passwd', '/../../../etc/passwd', '/nothing', '/%']) {
    assert.equal((await at(path)).status, 404, path);
  }
});

test('dev waits for code that compiles, then says what each save did', { skip: lacking && `needs ${lacking}` }, async (t) => {
  const dir = copy(t);
  process.env.BXR_LIVE_HOME = join(dir, 'home');
  const { dev } = await import(pathToFileURL(join(dir, 'tools/dev.mjs')));
  const game = join(dir, 'demos/hello/game.blood');
  const good = readFileSync(game, 'utf8');
  writeFileSync(game, good.replace('spin: 1.0', 'spin: one'));
  const said = [];
  const starting = dev({ name: 'hello', port: 0, say: (s) => said.push(s) });
  await until('the error', () => said.length > 0);
  assert.match(said[0], /doesn't compile yet\.\n\ndemos\/hello\/game\.blood:\d+:\d+\n/);
  writeFileSync(game, good);
  const { bridge, url } = await starting;
  t.after(() => bridge.close());
  assert.match(said[1], /^hello built in \d+ ms/);

  // The link works once, in the browser that was opened with it.
  const { origin, hash } = new URL(url);
  const pair = () => fetch(`${origin}/live/pair`, {
    method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify({ code: new URLSearchParams(hash.slice(1)).get('pair'), name: 'Test' }),
  });
  assert.equal((await fetch(`${origin}/demos/hello/`)).status, 401);
  const paired = await pair();
  assert.equal(paired.status, 200);
  assert.equal((await pair()).status, 403);
  const cookie = paired.headers.get('set-cookie').split(';')[0];
  assert.match(await (await fetch(`${origin}/demos/hello/`, { headers: { cookie } })).text(), /bxr-live/);

  // A second one on the same port says so.
  const second = run(dir, 'node', 'tools/dev.mjs', 'hello', '--no-open', '--port', String(bridge.port));
  assert.equal(second.code, 1);
  assert.match(second.text, /^That port is taken/);
});
