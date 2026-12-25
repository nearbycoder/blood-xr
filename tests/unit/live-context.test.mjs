// What an agent is told along with the person's words.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { Context, find } from '../../tools/live/context.mjs';

const LAMPS = `/// Lamps that wake as you come near.
const LAMPS: u64 = 4

/// Warms each lamp by how near you are.
pub fn Lamps.update(mut l: Lamps) {
    l.warmth = 1.0
}
`;
const TREE = `/// The tree in the court.
pub struct Tree { sway: f32 }

pub fn Tree.update(mut t: Tree) {
    t.sway = 0.1
}
`;

function world(t, files) {
  const root = mkdtempSync(join(tmpdir(), 'bxr-context-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'demos/place'), { recursive: true });
  const write = (name, text) => writeFileSync(join(root, 'demos/place', name), text);
  for (const [name, text] of Object.entries(files)) write(name, text);
  const describe = { ok: true, entities: 1, named: [], meshes: [{ mesh: 'wall', size: [2, 3, 0.1], used_by: 1 }], materials: [] };
  const bridge = { root, lastBuild: null, asked: 0, async ask(_, __, { request }) { this.asked++; if (this.gone) throw new Error('gone'); return { reply: request.op === 'describe' ? describe : { ok: true, tools: [] } }; } };
  bridge.own = { of: () => null, from: (name) => name };
  bridge.codeOf = (peer) => bridge.own.of(peer.world?.id) ?? peer.experience;
  return { bridge, write, describe, context: new Context(bridge), peer: { name: 'Quest 3', experience: 'place' } };
}
const said = (text) => ({ text, pointing: { best: '1:1', cursor: { id: '1:1', mesh: 'wall', scale: [1, 1, 1] } } });

test('the code that shares rare words with what was said is found', () => {
  const files = [{ path: 'lamps.blood', text: LAMPS }, { path: 'tree.blood', text: TREE }];
  assert.equal(find(files, 'make the lamps warmer')[0].head, 'pub fn Lamps.update(mut l: Lamps)');
  assert.equal(find(files, 'make the lamps warmer')[0].line, 4);
  assert.equal(find(files, 'the tree should be swaying')[0].path, 'tree.blood');
  assert.deepEqual(find(files, 'make it a bit bigger'), []);
});

test('a small world\'s code is sent whole, once, and again when it has changed', async (t) => {
  const { context, peer, write } = world(t, { 'lamps.blood': LAMPS, 'exports.blood': 'pub fn bxr_frame() {}', 'place_tests.blood': 'test "x" {}' });
  const first = await context.about(said('hello'), peer);
  assert.ok(first.code.includes(LAMPS));
  assert.doesNotMatch(first.code, /bxr_frame|test "x"/);
  assert.equal((await context.about(said('hello'), peer)).code, '');
  write('lamps.blood', LAMPS.replace('1.0', '2.0'));
  assert.match((await context.about(said('hello'), peer)).code, /warmth = 2\.0/);
  context.wrote('place', 'lamps.blood', LAMPS);
  write('lamps.blood', LAMPS);
  assert.equal((await context.about(said('hello'), peer)).code, '', 'what the agent wrote itself it knows');
  context.forget();
  assert.ok((await context.about(said('hello'), peer)).code.includes(LAMPS));
});

test('of a big world it gets a map, and the part they seem to mean', async (t) => {
  const more = Array.from({ length: 200 }, (_, i) => `/// Stone number ${i}.\nfn stone_${'abcdefghij'[i % 10]}${i}(x: f32) -> f32 {\n    x * ${i}.0 // ${'rubble '.repeat(8)}\n}\n`).join('\n');
  const { context, peer } = world(t, { 'lamps.blood': LAMPS, 'tree.blood': TREE, 'stones.blood': `/// Stones.\n${more}` });
  const { code } = await context.about(said('make the tree sway more'), peer);
  assert.match(code, /lamps\.blood: Lamps that wake as you come near\.\n {2}\d+: .*\n? *5: pub fn Lamps\.update|4: pub fn Lamps\.update/);
  assert.match(code, /Perhaps what they mean, demos\/place\/tree\.blood from line \d+:\n[^]*sway/);
  assert.ok(code.length < 17_000);
  assert.doesNotMatch((await context.about(said('make the lamps warmer'), peer)).code, /Stones\./, 'the map is sent once');
});

test('the world is told when it is new, and what is pointed at has its size', async (t) => {
  const { context, peer, bridge, describe } = world(t, { 'lamps.blood': LAMPS });
  const first = await context.about(said('hello'), peer);
  assert.equal(first.world.entities, 1);
  assert.deepEqual(first.pointing.cursor.size, [2, 3, 0.1]);
  assert.equal((await context.about(said('hello'), peer)).world, undefined);
  bridge.lastBuild = { at: 'now' };
  describe.unnamed = Array.from({ length: 500 }, (_, i) => ({ first: `${i}:1`, count: 1, position: [i, i, i] }));
  const { world: big } = await context.about(said('hello'), peer);
  assert.ok(JSON.stringify(big).length < 7200);
  assert.match(big.cut_short, /world_describe/);
});

test('a world of their own is told by its name and purpose, again when that has changed', async (t) => {
  const { context, peer } = world(t, { 'lamps.blood': LAMPS });
  peer.world = { id: 'abcdefabcdef', name: 'Harbour', about: '' };
  assert.deepEqual((await context.about(said('hello'), peer)).world.their_own_world, { name: 'Harbour', starts_from: 'place' });
  assert.equal((await context.about(said('hello'), peer)).world, undefined);
  peer.world = { ...peer.world, about: 'A foggy harbour' };
  assert.equal((await context.about(said('hello'), peer)).world.their_own_world.about, 'A foggy harbour');
});

test('a page that doesn\'t answer, or runs something else, is no reason to wait', async (t) => {
  const { context, peer, bridge, write } = world(t, { 'lamps.blood': LAMPS });
  bridge.gone = true;
  const about = await context.about(said('hello'), peer);
  assert.deepEqual(about.pointing, said('').pointing);
  assert.ok(about.code.includes(LAMPS));
  assert.equal((await context.about(said('hello'), { name: 'x', experience: '../..' })).code, undefined);
  // One folder up is this test's own, so there is always something there to be kept from.
  write('../secret.blood', '/// Not of any world.\n');
  assert.equal((await context.about(said('hello'), { name: 'x', experience: '..' })).code, undefined);
});
