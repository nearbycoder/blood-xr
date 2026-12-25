// What people download: every demo built for publishing, without the exports that let an agent in.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { gzipSync } from 'node:zlib';
import { checkPage, checkScript, checkSite, checkWasm } from '../../.github/check-site.mjs';
import { publish } from '../../tools/live/publish.mjs';

mkdirSync('dist/published', { recursive: true });

for (const name of readdirSync('demos').filter((d) => existsSync(`demos/${d}/package.blood`))) {
  for (const edit of [false, true]) {
    test(edit ? `${name} has a build that can be changed by hand` : `${name} is published so that nothing can change it`, (t) => {
      const { out, bytes } = publish(name, `dist/published/${name}${edit ? '.edit' : ''}.wasm`, { edit });
      const wasm = readFileSync(out);
      assert.deepEqual(checkWasm(wasm, { edit }), []);
      // The largest today is atrium: 820 KB, and 1664 KB to change, of which 76 KB is for rules without code. Packing a running world for the
      // build that can be changed takes 38 KB of each. Look at what brought in the rest.
      // The playground carries a builder of anything, its physics and what is ready-made, with hands and legs that walk.
      // Crusher was 811 KB before it had a word in it. The font and its layout are about 32 KB of what its shift added.
      // Tearing parts off, nine wrecks, orders and a mill that chews took it to 877 KB.
      // Graveshift has guns and a horde in it, Brickyard its bricks, their physics and eight plans, Red Line nine scenes.
      // Nightwatch is seven nights and an endless one, with skies, enemies, arrows and a menu: 1029 KB, where one night was 743.
      // Apothecary has 38 wonders that each do something to the whole room, and is nearly all code.
      // Nine Pints is nine holes with a shape and a rule of its own each: 1095 KB, and 1815 KB to change.
      // Dry Fire has the works, parts and sounds of twelve guns.
      const most = { playground: [1856, 2464], crusher: [912, 1744], nightwatch: [1056, 1808], graveshift: [1200, 1984], brickyard: [1200, 1984], 'red-line': [1200, 2048], 'nine-pints': [1200, 1984], apothecary: [1472, 2352], 'dry-fire': [1376, 2208] }[name] ?? [832, 1696];
      const kb = (n) => `${(n / 1024).toFixed(1)} KB`;
      t.diagnostic(`${name}: ${kb(bytes)}, ${kb(gzipSync(wasm).length)} gzipped, ${kb(most[+edit] * 1024 - bytes)} of room left under ${most[+edit]} KB`);
      assert.ok(bytes < most[+edit] * 1024, `${bytes} bytes. \`node tools/live/publish.mjs ${name}${edit ? ' --edit' : ''} --symbols\` says what they are`);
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
