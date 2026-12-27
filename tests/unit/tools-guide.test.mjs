import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { HERE } from '../../tools/apart.mjs';
import { copy, followGuide, lacking, run } from './tools-kit.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));

test('the guide works, one step at a time', { skip: lacking && `needs ${lacking}` }, (t) => {
  const dir = copy(t);
  let steps = 0;
  followGuide(dir, (heading) => {
    steps++;
    const checked = run(dir, 'blood', 'check', 'demos/basket', ...HERE);
    assert.equal(checked.code, 0, `after "${heading}"\n${checked.text}`);
  });
  assert.equal(steps, 5, 'steps with code');
  const tested = run(dir, 'blood', 'test', 'demos/basket', ...HERE);
  assert.equal(tested.code, 0, tested.text);
  assert.match(tested.text, /passed=2 failed=0/);
  const built = run(dir, 'node', 'tools/build.mjs', 'basket', '--publish');
  assert.equal(built.code, 0, built.text);
});

test('links in the documents lead somewhere', () => {
  for (const doc of ['README.md', 'docs/GUIDE.md', 'docs/HEADSETS.md']) {
    const text = readFileSync(join(root, doc), 'utf8');
    for (const [, link] of text.matchAll(/(?:\]\(|src=")([^)"\s]+)/g)) {
      if (/^https:/.test(link)) continue;
      const [file, anchor] = link.split('#');
      const path = file ? join(root, doc, '..', file) : join(root, doc);
      assert.ok(existsSync(path), `${doc}: ${link}`);
      if (!anchor) continue;
      const anchors = [...readFileSync(path, 'utf8').matchAll(/^#+ (.*)$/gm)].map((m) => m[1].toLowerCase().replace(/[^\w -]/g, '').replaceAll(' ', '-'));
      assert.ok(anchors.includes(anchor), `${doc}: ${link}`);
    }
  }
});
