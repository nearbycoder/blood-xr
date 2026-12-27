// What people download: every demo built for publishing, without the exports that let an agent in.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { gzipSync } from 'node:zlib';
import { checkPage, checkScript, checkSite, checkWasm } from '../../.github/check-site.mjs';
import { limit, tooLarge } from '../../tools/limits.mjs';
import { publish } from '../../tools/live/publish.mjs';

mkdirSync('dist/published', { recursive: true });

for (const name of readdirSync('demos').filter((d) => existsSync(`demos/${d}/package.blood`))) {
  for (const edit of [false, true]) {
    test(edit ? `${name} has a build that can be changed by hand` : `${name} is published so that nothing can change it`, (t) => {
      const { out, bytes } = publish(name, `dist/published/${name}${edit ? '.edit' : ''}.wasm`, { edit });
      const wasm = readFileSync(out);
      assert.deepEqual(checkWasm(wasm, { edit }), []);
      const most = limit(name, edit) * 1024;
      const kb = (n) => `${(n / 1024).toFixed(1)} KB`;
      t.diagnostic(`${name}: ${kb(bytes)}, ${kb(gzipSync(wasm).length)} gzipped, ${kb(most - bytes)} of room left under ${limit(name, edit)} KB`);
      assert.equal(tooLarge(name, bytes, edit), '');
      const page = `demos/${name}/index.html`;
      if (existsSync(page)) assert.deepEqual(checkPage(readFileSync(page, 'utf8')), []);
    });
  }
}

test('the check notices what must not be published', () => {
  // Suites of this file run side by side, so it doesn't count on what the others have built.
  const [hello, changed] = [false, true].map((edit) => readFileSync(publish('hello', `dist/published/check${edit ? '.edit' : ''}.wasm`, { edit }).out));
  assert.match(checkWasm(readFileSync('dist/hello.wasm')).join(), /bxr_panel_boot.*bxr_command/);
  assert.match(checkWasm(readFileSync('dist/hello.wasm'), { edit: true }).join(), /bxr_panel_boot, which only an agent uses/);
  assert.match(checkWasm(readFileSync('dist/hello.wasm'), { edit: true }).join(), /things out of the browser/);
  assert.match(checkWasm(changed).join(), /bxr_edit/);
  assert.match(checkWasm(hello, { edit: true }).join(), /has no bxr_command/);
  assert.equal(checkPage('<!doctype html><meta name="bxr-live">').length, 1);
  assert.equal(checkPage('<script src="/host/run.js"></script>').length, 1);
  assert.equal(checkPage('<script src="https://cdn.example/x.js"></script>').length, 1);
  assert.equal(checkPage('<link rel="canonical" href="https://nearbycoder.github.io/blood-xr/">').length, 1);
  assert.equal(checkPage('<meta property="og:image" content="site/card.png">').length, 1);
  assert.deepEqual(checkPage(`<a href="https://github.com">x</a><link rel="canonical" href="https://bloodxr.com/">
    <meta property="og:image" content="https://bloodxr.com/site/card.png"><img src="a.png">`), []);
  assert.ok(checkSite('docs').problems.length >= 2, 'an empty site is a mistake too');
  const site = mkdtempSync(join(tmpdir(), 'bxr-site-'));
  try {
    mkdirSync(join(site, 'x.mlmodelc'));
    for (const file of ['a.gguf', 'a.gguf.neutts-sme', 'amelia.mtv', 'x.mlmodelc/w.bin', 'speak.py']) writeFileSync(join(site, file), '');
    writeFileSync(join(site, 'own.json'), '{}');
    assert.equal(checkSite(site).problems.filter((p) => p.includes('belongs to the voices')).length, 5);
    assert.ok(checkSite(site).problems.some((p) => p.startsWith('own.json says that this folder is somebody\'s own world')));
  } finally { rmSync(site, { recursive: true, force: true }); }
});

test('the check stops a site with a world over its limit, and says which, how large and what it may be', () => {
  const site = mkdtempSync(join(tmpdir(), 'bxr-site-'));
  try {
    mkdirSync(join(site, 'dist'));
    writeFileSync(join(site, 'index.html'), '<!doctype html>');
    const hello = [false, true].map((edit) => readFileSync(publish('hello', `dist/published/limit${edit ? '.edit' : ''}.wasm`, { edit }).out));
    // A section of its own, which browsers skip, fills a real build up to a size.
    const put = (id, edit, size) => {
      const wasm = hello[Number(edit)];
      const left = size - wasm.length - 6; // a zero, five bytes of length, and what they count
      const length = Buffer.from([0, 7, 14, 21, 28].map((bits, i) => ((left >> bits) & 127) | (i < 4 ? 128 : 0)));
      writeFileSync(join(site, 'dist', `${id}${edit ? '.edit' : ''}.wasm`), Buffer.concat([wasm, Buffer.from([0]), length, Buffer.alloc(left)]));
    };
    const say = () => spawnSync(process.execPath, ['.github/check-site.mjs', site], { encoding: 'utf8' });
    for (const [id, visitor, changed] of [['crusher', 912, 1744], ['hello', 832, 1696]]) {
      put(id, false, visitor * 1024 - 1);
      put(id, true, changed * 1024 - 1);
      assert.deepEqual(checkSite(site).problems, []);
      assert.equal(say().status, 0);
      put(id, false, visitor * 1024);
      put(id, true, changed * 1024 + 512);
      const { status, stderr } = say();
      assert.equal(status, 1);
      assert.match(stderr, new RegExp(`dist/${id}\\.wasm is ${visitor}\\.0 KB \\(${visitor * 1024} bytes\\), and its limit is ${visitor} KB`));
      assert.match(stderr, new RegExp(`dist/${id}\\.edit\\.wasm is ${changed}\\.5 KB \\(${changed * 1024 + 512} bytes\\), and its limit is ${changed} KB`));
      put(id, false, 600 * 1024);
      put(id, true, 1600 * 1024);
    }
  } finally { rmSync(site, { recursive: true, force: true }); }
});

test('the check notices a script that would let somebody else change a world', () => {
  const edit = (code) => checkScript('host/edit/index.js', code).length;
  for (const code of [
    "new WebSocket('wss://x')", "addEventListener('message', f)", 'port.onmessage = f', 'new BroadcastChannel("x")', 'new EventSource(u)',
    'const q = location.hash', 'new URL(document.referrer)', 'window.opener.x()', 'eval(text)', 'new Function(text)', 'setTimeout("x()")',
    'box.innerHTML = name', 'import(where)', 'import(`./${name}.js`)',
  ]) assert.ok(edit(code) > 0, code);
  assert.equal(edit("import('./bar.js'); // no WebSocket here\n/* eval */ box.textContent = name; fetch('https://x');"), 0);
  assert.equal(checkScript('host/worlds/index.js', 'const q = location.hash').length, 1);
  assert.equal(checkScript('host/worlds/index.js', "x.command('{}')").length, 1);
  assert.equal(checkScript('host/live/client.js', '').length, 1);
  assert.equal(checkScript('host/menu.js', "x.command('{}')").length, 1);
  assert.equal(checkScript('host/menu.js', "import('./edit/index.js')").length, 1);
  assert.equal(checkScript('host/menu.js', 'app.edit(true)').length, 0);
});
