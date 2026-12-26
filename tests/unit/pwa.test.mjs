import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { checkScript } from '../../.github/check-site.mjs';
import { connect, makeInstallable, references } from '../../host/pwa/build.mjs';
import { createManifest } from '../../host/pwa/manifest.js';
import { isLocal } from '../../host/pwa/register.js';

test('references finds what a module, a page and a stylesheet name', () => {
  const js = `
    import * as abi from './abi.js';
    import { a,
      b } from "../b.js";
    import './side.js';
    export { c } from './c.js';
    const later = await import('./later.js');
    new Worker(new URL('./worker.js', import.meta.url));
    import path from 'node:path';
    const { text } = from('./not-an-import.js');`;
  assert.deepEqual(references(js, '.js').sort(), [
    '../b.js', './abi.js', './c.js', './later.js', './side.js', './worker.js',
  ]);
  const html = `<link rel="icon" href="icon.svg"><a href="#top"></a><a href="https://example.com/x.js"></a>
    <blood-xr src='game.wasm' poster="shot.png"></blood-xr><style>p { background: url(paper.webp) }</style>
    <script type="module">import { run } from '../../host/run.js';</script>`;
  assert.deepEqual(references('<blood-xr data-offline-files="../other/one.ogg  ../other/two.ogg">', '.html'),
    ['../other/one.ogg', '../other/two.ogg']);
  assert.deepEqual(references(html, '.html').sort(), ['../../host/run.js', 'game.wasm', 'icon.svg', 'paper.webp', 'shot.png']);
});

test('a page is connected once', () => {
  const page = '<title>Orbs</title><blood-xr src="a.wasm"></blood-xr><blood-xr src="b.wasm"></blood-xr>';
  const once = connect(page);
  assert.ok(once.includes('<link rel="manifest" href="app.webmanifest">'));
  assert.equal(once.match(/ offline/g).length, 1);
  assert.equal(connect(once), once);
});

test('the version follows the files, and only the files', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'blood-xr-'));
  t.after(() => rmSync(root, { recursive: true }));
  const folder = join(root, 'demos/orbs');
  mkdirSync(join(folder, 'sounds'), { recursive: true });
  mkdirSync(join(root, 'host'));
  writeFileSync(join(root, 'host/element.js'), "import './core.js';");
  writeFileSync(join(root, 'host/core.js'), 'export const a = 1;');
  writeFileSync(join(root, 'host/unused.js'), '');
  writeFileSync(join(folder, 'game.blood'), '');
  writeFileSync(join(folder, 'x.wasm'), '');
  writeFileSync(join(folder, 'sounds/a b.ogg'), 'x');
  writeFileSync(join(folder, 'index.html'), '<title>Orbs</title><blood-xr src="x.wasm"></blood-xr><script type="module" src="../../host/element.js"></script>');
  const first = makeInstallable({ folder, root });
  assert.deepEqual(first.files.sort(), ['../../host/core.js', '../../host/element.js', './', 'app.webmanifest', 'index.html', 'sounds/a%20b.ogg', 'x.wasm']);
  assert.equal(makeInstallable({ folder, root }).version, first.version);
  assert.equal(JSON.parse(readFileSync(join(folder, 'app.webmanifest'), 'utf8')).name, 'Orbs');
  writeFileSync(join(root, 'host/core.js'), 'export const a = 2;');
  assert.notEqual(makeInstallable({ folder, root }).version, first.version);
  rmSync(join(folder, 'x.wasm'));
  assert.throws(() => makeInstallable({ folder, root }), /names x.wasm/);
  writeFileSync(join(folder, 'x.wasm'), '');
  assert.throws(() => makeInstallable({ folder, root: folder }), /outside the site/);
  assert.throws(() => makeInstallable({ folder, root, more: ['nowhere.glb'] }), /There is no/);
});

test('an installable game keeps the editor files offline without importing the editor', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'blood-xr-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const folder = join(root, 'demos/tram');
  mkdirSync(join(folder, 'sounds'), { recursive: true });
  mkdirSync(join(root, 'host/edit'), { recursive: true });
  writeFileSync(join(folder, 'index.html'), '<title>Tram</title><blood-xr></blood-xr><script type="module" src="../../host/run.js"></script>');
  writeFileSync(join(folder, 'sounds/bell.ogg'), 'bell');
  writeFileSync(join(root, 'host/run.js'), "export const edit = () => import('./edit/index.js');");
  writeFileSync(join(root, 'host/edit/index.js'), "import './reload.js';");
  writeFileSync(join(root, 'host/edit/reload.js'), '');
  const { files } = makeInstallable({ folder, root });
  assert.ok(files.includes('sounds/bell.ogg') && files.includes('../../host/edit/index.js') && files.includes('../../host/edit/reload.js'));
  const worker = readFileSync(join(folder, 'sw.js'), 'utf8');
  assert.deepEqual(checkScript('demos/tram/sw.js', worker), []);
  const extra = "\nimport '../../host/edit/index.js';";
  assert.match(checkScript('demos/tram/sw.js', worker + extra).join(), /imports host\/edit/);
  assert.match(checkScript('demos/tram/sw.js', worker.replace('const FILES = [', "const FILES = [import('../../host/edit/index.js'),")).join(), /imports host\/edit/);
  assert.match(checkScript('other.js', extra).join(), /imports host\/edit/);
});

test('a manifest has what a browser needs to install it', () => {
  const manifest = createManifest({ name: 'Orbs', icons: ['icon.svg', 'icon-512.png'] });
  assert.equal(manifest.start_url, './');
  assert.deepEqual(manifest.icons, [
    { src: 'icon.svg', sizes: 'any', type: 'image/svg+xml' }, { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
  ]);
  assert.throws(() => createManifest({}), /name/);
  assert.throws(() => createManifest({ name: 'x', icons: ['icon.png'] }), /size/);
});

test('only this computer counts as local', () => {
  for (const name of ['localhost', 'app.localhost', '127.0.0.1', '[::1]']) assert.ok(isLocal(name), name);
  for (const name of ['example.com', 'localhost.example.com', '10.0.0.4', 'mylocalhost']) assert.ok(!isLocal(name), name);
});
