import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import * as abi from '../../host/abi.js';
import { Experience } from '../../host/core.js';
import { sizes } from '../../tools/build.mjs';
import { refuse, register, templates } from '../../tools/new.mjs';
import { HERE } from '../../tools/apart.mjs';
import { copy, lacking, run } from './tools-kit.mjs';

test('names that would break something are refused, with a reason', () => {
  for (const name of ['apple-cart', 'a', 'level2', 'a-1']) assert.equal(refuse(name), null, name);
  for (const name of ['', undefined, 'Apple', '2048', 'a_b', 'a--b', '-a', 'a-', '../up', 'a/b', 'a b', 'for', 'math', 'x'.repeat(41), 'hello']) {
    assert.equal(typeof refuse(name), 'string', name);
  }
});

test('a workspace gains a member only when it needs to', () => {
  const all = 'Workspace {\n    members: ["engine/*", "demos/*"]\n}';
  assert.equal(register(all, 'apple'), all);
  const some = 'members: [\n  "engine/*",\n  "demos/hello",\n]';
  assert.equal(register(some, 'apple'), 'members: ["engine/*", "demos/hello", "demos/apple"]');
  assert.equal(register(some, 'hello'), some);
});

test('every template makes an experience that passes its tests, builds and runs', { skip: lacking && `needs ${lacking}` }, async (t) => {
  const dir = copy(t);
  const all = templates();
  assert.ok(all.length >= 4);
  for (const template of all) {
    const made = run(dir, 'node', 'tools/new.mjs', `my-${template}`, '--template', template);
    assert.equal(made.code, 0, made.text);
    assert.match(made.text, new RegExp(`node tools/dev\\.mjs my-${template}`));
    for (const file of readdirSync(join(dir, 'demos', `my-${template}`))) {
      assert.doesNotMatch(readFileSync(join(dir, 'demos', `my-${template}`, file), 'utf8'), /\{\{|namespace template|"template"/, file);
    }
    const tested = run(dir, 'blood', 'test', `demos/my-${template}`, ...HERE);
    assert.equal(tested.code, 0, tested.text);
  }
  assert.notEqual(run(dir, 'node', 'tools/new.mjs', 'my-game').code, 0, 'a name is used once');

  const names = all.map((name) => `my-${name}`);
  const built = run(dir, 'node', 'tools/build.mjs', '--publish', '--no-wasm-opt', ...names);
  assert.equal(built.code, 0, built.text);
  for (const name of names) {
    const wasm = readFileSync(join(dir, 'dist', `${name}.wasm`));
    const { instance } = await WebAssembly.instantiate(wasm);
    assert.equal(instance.exports.bxr_command, undefined, 'published without live editing');
    const x = new Experience(instance.exports);
    x.input[abi.IN_DT] = 1 / 72;
    for (let i = 0; i < 72; i++) { x.input[abi.IN_TIME] += 1 / 72; x.frame(); }
    assert.ok(x.out[abi.OUT_DRAWS] > 0, name);
  }
  assert.deepEqual(readdirSync(join(dir, 'dist')).filter((f) => f.endsWith('.fresh')), []);

  // The same, through the module's own functions, and with one experience broken.
  const { build, buildAll } = await import(pathToFileURL(join(dir, 'tools/build.mjs')));
  const named = await build('my-empty', { publish: true, symbols: true });
  const by = new Map(sizes(readFileSync(named.out)));
  assert.ok(by.get('bxr') > 1000 && by.get('my_empty') > 100, JSON.stringify([...by]));
  const game = join(dir, 'demos/my-empty/game.blood');
  writeFileSync(game, readFileSync(game, 'utf8').replace('wander: 0.3', 'wander: nothing_here'));
  for (const publish of [false, true]) {
    const results = await buildAll(['my-empty', 'my-site'], { publish, optimize: false });
    const bad = results.find((r) => r.name === 'my-empty');
    // The compiler reads the whole workspace, except for publish.mjs, which gives it one experience.
    if (publish) assert.ok(results.find((r) => r.name === 'my-site').ok);
    assert.equal(bad.ok, false);
    assert.match(bad.diagnostics, /^demos\/my-empty\/game\.blood:\d+:\d+\n {2}.*nothing_here/);
    assert.doesNotMatch(bad.diagnostics, /node:internal|publish\.mjs/);
  }
  assert.ok(existsSync(named.out), 'the last good build is still there');
});
