// The arches of the atrium are a list in demos/atrium/worlds.blood. This keeps it, the page's links and
// the folders that exist in step, so that a new world is never left out and no arch leads nowhere.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';

const demos = new URL('../../demos/', import.meta.url);
const list = readFileSync(new URL('atrium/worlds.blood', demos), 'utf8');
const places = [...list.matchAll(/Place \{ name: "([^"]*)", folder: "([^"]*)", mini: (\d+)/g)]
  .map(([, name, folder, mini]) => ({ name, folder, mini }));
const open = places.filter((p) => p.folder);
/** Worlds that aren't for visitors, and the atrium itself. */
const NOT_SHOWN = ['atrium', 'bench-world', 'blank', 'graveshift', 'brickyard', 'noctule', 'red-line', 'nine-pints', 'apothecary'];

test('every arch leads to a world that exists', () => {
  assert.equal(places.length, 12);
  for (const { name, folder } of open) {
    assert.ok(existsSync(new URL(`${folder}/index.html`, demos)), `${name} leads to demos/${folder}, which isn't there`);
  }
  assert.equal(new Set(places.map((p) => p.mini)).size, places.length, 'no two arches show the same small world');
});

test('every world has an arch', () => {
  const there = readdirSync(demos).filter((d) => existsSync(new URL(`${d}/index.html`, demos)) && !NOT_SHOWN.includes(d));
  const linked = open.map((p) => p.folder);
  assert.deepEqual(there.filter((d) => !linked.includes(d)), [], 'give these a line in demos/atrium/worlds.blood');
});

test('the page has a link for every open arch, in the same order', () => {
  const page = readFileSync(new URL('atrium/index.html', demos), 'utf8');
  const links = [...page.matchAll(/<a href="\.\.\/([^"]+)\/">([^<]+)<\/a>/g)].map(([, folder, name]) => ({ name, folder }));
  assert.deepEqual(links, open.map(({ name, folder }) => ({ name, folder })));
});
