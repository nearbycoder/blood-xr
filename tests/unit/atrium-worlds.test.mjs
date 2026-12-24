// The small worlds in the atrium are a list in demos/atrium/worlds.blood. This keeps it, the page's links, the
// site's list and the folders that exist in step, so that a new world is never left out and no door leads nowhere.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';
import { read } from '../../host/places.js';

const demos = new URL('../../demos/', import.meta.url);
const list = readFileSync(new URL('atrium/worlds.blood', demos), 'utf8');
const number = (name) => Number(new RegExp(`const ${name}: u64 = (\\d+)`).exec(list)?.[1]);
const groups = { PLAY: 'play', MAKE: 'make', WANDER: 'wander' };
const places = [...list.matchAll(/^ *Place \{ name: "([^"]*)", folder: "([^"]*)", mini: (\d+), group: (\w+)/gm)]
  .map(([, name, folder, mini, group]) => ({ name, folder, mini, group: groups[group] }));
/** What visitors are offered: the site's list. A world that isn't in it has no door, whatever the hall knows of it. */
const offered = read(JSON.parse(readFileSync(new URL('../site/worlds.json', demos), 'utf8')));
/** Worlds that aren't for visitors, and the atrium itself. */
const NOT_SHOWN = ['atrium', 'bench-world', 'blank', 'graveshift', 'brickyard'];

test('every small world in the hall has a name, a place of its own and a kind', () => {
  assert.equal(places.length, Number(/PLACES: \[Place; (\d+)\]/.exec(list)[1]), 'a line that this test can\'t read');
  assert.ok(places.length >= number('ARCHES'), 'an arch for each of the first');
  for (const what of ['name', 'folder', 'mini']) assert.equal(new Set(places.map((p) => p[what])).size, places.length, `no two have the same ${what}`);
  for (const p of places) assert.ok(p.group && p.folder, `${p.name} has a group and a folder`);
});

test('what the site offers exists and stands in the hall, under the same name and kind', () => {
  for (const { id, name, group } of offered) {
    assert.ok(existsSync(new URL(`${id}/index.html`, demos)), `${name} leads to demos/${id}, which isn't there`);
    const place = places.find((p) => p.folder === id);
    assert.ok(place, `give ${id} a line in demos/atrium/worlds.blood`);
    assert.equal(place.name, name);
    const said = JSON.parse(readFileSync(new URL('../site/worlds.json', demos), 'utf8')).find((w) => w.id === id).group;
    // Left out in the site's list, it is taken from the hall's.
    if (said) assert.equal(place.group, group, `${id} is of one kind in site/worlds.json and of another in demos/atrium/worlds.blood`);
  }
});

test('every world that is there can be reached from the hall', () => {
  const there = readdirSync(demos).filter((d) => existsSync(new URL(`${d}/index.html`, demos)) && !NOT_SHOWN.includes(d));
  assert.deepEqual(there.filter((d) => !places.some((p) => p.folder === d)), [], 'give these a line in demos/atrium/worlds.blood');
  assert.deepEqual(there.filter((d) => !offered.some((w) => w.id === d)), [], 'and these one in site/worlds.json');
});

test('the page has a link for every small world, in the same order', () => {
  const page = readFileSync(new URL('atrium/index.html', demos), 'utf8');
  const links = [...page.matchAll(/<a href="\.\.\/([^"]+)\/">([^<]+)<\/a>/g)].map(([, folder, name]) => ({ name, folder }));
  assert.deepEqual(links, places.map(({ name, folder }) => ({ name, folder })));
});
