// What people download: every demo built for publishing, without the exports that let an agent in.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { gzipSync } from 'node:zlib';
import { checkPage, checkSite, checkWasm } from '../../.github/check-site.mjs';
import { publish } from '../../tools/live/publish.mjs';

mkdirSync('dist/published', { recursive: true });

for (const name of readdirSync('demos').filter((d) => existsSync(`demos/${d}/package.blood`))) {
  test(`${name} is published without live editing`, (t) => {
    const { out, bytes } = publish(name, `dist/published/${name}.wasm`);
    const wasm = readFileSync(out);
    t.diagnostic(`${name}: ${(bytes / 1024).toFixed(1)} KB, ${(gzipSync(wasm).length / 1024).toFixed(1)} KB gzipped`);
    assert.deepEqual(checkWasm(wasm), []);
    // The largest today, workbench with its physics, is 505 KB. Look at what brought in the rest.
    assert.ok(bytes < 768 * 1024, `${bytes} bytes`);
    const page = `demos/${name}/index.html`;
    if (existsSync(page)) assert.deepEqual(checkPage(readFileSync(page, 'utf8')), []);
  });
}

test('the check notices what must not be published', () => {
  assert.match(checkWasm(readFileSync('dist/hello.wasm'))[0], /bxr_command/);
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
    assert.equal(checkSite(site).problems.filter((p) => p.includes('belongs to the voices')).length, 5);
  } finally { rmSync(site, { recursive: true, force: true }); }
});
