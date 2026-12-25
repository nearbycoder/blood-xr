import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { codeId } from '../../tools/live/builder.mjs';
import { listFiles, readSource, writeSource } from '../../tools/live/files.mjs';
import { withoutAgent, withoutLive, withoutStage } from '../../tools/live/publish.mjs';

function folder() {
  const root = mkdtempSync(join(tmpdir(), 'bxr-files-'));
  const exp = join(root, 'demos', 'cave');
  mkdirSync(exp, { recursive: true });
  writeFileSync(join(exp, 'game.blood'), 'let a = 1\nlet b = 1\n');
  writeFileSync(join(root, 'secret.txt'), 'secret');
  mkdirSync(join(root, 'elsewhere'));
  symlinkSync(join(root, 'secret.txt'), join(exp, 'link.txt'));
  symlinkSync(join(root, 'elsewhere'), join(exp, 'out'));
  return { root, exp };
}

test('every way out of the folder is refused, for reading and writing', () => {
  const { root, exp } = folder();
  const paths = [
    '../../secret.txt', '/etc/passwd', 'a/../../../secret.txt', './game.blood', '..', '', 'link.txt', 'out/new.txt', '.env', '.git/config.txt',
    'a//b.txt', 'game.blood\0.txt', 'a\\..\\b.txt', 'run.sh', 'game', 'x'.repeat(400) + '.txt', null, 7, ['game.blood'],
  ];
  for (const path of paths) {
    assert.throws(() => readSource(exp, path), { name: 'Error', message: /./ }, String(path));
    assert.throws(() => writeSource(exp, path, { content: 'owned' }), undefined, String(path));
  }
  assert.equal(readFileSync(join(root, 'secret.txt'), 'utf8'), 'secret');
  assert.deepEqual(listFiles(exp).map((f) => f.path), ['game.blood']);
});

test('a replacement has to match exactly once', () => {
  const { exp } = folder();
  assert.throws(() => writeSource(exp, 'game.blood', { edits: [{ find: 'let c', replace: '' }] }), /doesn't occur/);
  assert.throws(() => writeSource(exp, 'game.blood', { edits: [{ find: '= 1', replace: '= 2' }] }), /more than once/);
  assert.throws(() => writeSource(exp, 'game.blood', {}), /Give either/);
  writeSource(exp, 'game.blood', { edits: [{ find: 'a = 1', replace: 'a = $&' }] });
  assert.equal(readSource(exp, 'game.blood'), 'let a = $&\nlet b = 1\n');
  const both = [{ find: 'b = 1', replace: 'b = 2' }, { find: 'b = 2', replace: 'b = 3' }];
  assert.throws(() => writeSource(exp, 'game.blood', { edits: [...both, { find: 'c', replace: 'd' }] }), /edit 3 doesn't occur.*Nothing was changed/);
  writeSource(exp, 'game.blood', { edits: both });
  assert.equal(readSource(exp, 'game.blood'), 'let a = $&\nlet b = 3\n');
  writeSource(exp, 'levels/one.json', { content: '{}' });
  assert.equal(readSource(exp, 'levels/one.json'), '{}');
  assert.throws(() => readSource(exp, 'gmae.blood'), /Files here: game.blood/);
});

test('publishing drops the marked lines and nothing else', () => {
  assert.equal(withoutLive('a\n  //+live\nb\n  //-live\nc'), 'a\nc');
  const needs = readFileSync(new URL('../../demos/graveshift/package.blood', import.meta.url), 'utf8');
  assert.match(needs, /"bxr\.stage"/);
  assert.deepEqual(needs.split('\n').filter((line) => !withoutStage(needs).split('\n').includes(line)).map((line) => /name: "(.*?)"/.exec(line)[1]), ['bxr.stage']);
  assert.throws(() => withoutLive('//+live\na'));
  assert.throws(() => withoutLive('//-live\na'));
  const exports = readFileSync(new URL('../../demos/hello/exports.blood', import.meta.url), 'utf8');
  const [small, edit] = [withoutLive, withoutAgent].map((cut) => cut(exports).replace(/^\/\/\/.*$/gm, ''));
  assert.doesNotMatch(small, /bxr_command|bxr_edit|bxr_resume|bxr_panel|bxr\.live\.(?!pack_world)/);
  assert.match(edit, /"bxr_edit"/);
  assert.doesNotMatch(edit, /bxr_panel|bxr\.live\.panel|tool_call/);
});

test('a build is known by its code, not by its debug names', () => {
  const wasm = (code, names) => Uint8Array.of(0, 0x61, 0x73, 0x6d, 1, 0, 0, 0, 1, code.length, ...code, 0, names.length, ...names);
  assert.equal(codeId(wasm([1, 2], [9])), codeId(wasm([1, 2], [7, 7, 7])));
  assert.notEqual(codeId(wasm([1, 2], [9])), codeId(wasm([1, 3], [9])));
});
