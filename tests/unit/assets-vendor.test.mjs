import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const folder = new URL('../../host/assets/vendor/', import.meta.url);

test('vendored decoders are the files the README names', () => {
  const rows = [...readFileSync(new URL('README.md', folder), 'utf8').matchAll(/^\| `([^`]+)` .*`([0-9a-f]{64})` \|$/gm)];
  assert.equal(rows.length, 4);
  for (const [, name, hash] of rows) {
    assert.equal(createHash('sha256').update(readFileSync(new URL(name, folder))).digest('hex'), hash, name);
  }
});
