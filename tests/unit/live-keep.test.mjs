// Keeping a model: as text in the code of an experience, and in the person's own library.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { Library, namespaceOf, onceMore, withModel } from '../../tools/live/keep.mjs';
import { createTools } from '../../tools/live/tools.mjs';

const CART = { looks: { wood: { stuff: 'oak' } }, parts: { bed: { box: [1, 0.3, 2], look: 'wood', cut: { box: [0, 0, 1, 1], trim: [0.02, 'wood'] } }, wheel: { use: 'wheel', rim: 'wood', on: 'wood' } } };
const demo = (path) => readFileSync(new URL(`../../demos/hello/${path}`, import.meta.url), 'utf8');

test('a model goes into the code once, and again in the same place', () => {
  const one = withModel(undefined, 'hello', { name: 'cart', model: CART, position: [1, 0, -2.5], rotation: [0, 90, 0] });
  assert.match(one, /namespace hello/);
  assert.match(one, /math\.Vec3\.new\(1\.0, 0\.0, -2\.5\), math\.Quat\.from_euler\(\.Yxz, 1\.5708, 0\.0, 0\.0\), 1\.0\)/);
  const two = withModel(one, 'hello', { name: 'lamp "x"\n', model: { parts: { a: { ball: 1 } } }, position: [0, 0, 0], scale: [1, 2, 1] });
  assert.ok(two.includes('set_scale(kept.root, math.Vec3.new(1.0, 2.0, 1.0))') && two.includes('// "cart"'));
  const again = withModel(two, 'hello', { name: 'cart', model: CART, position: [9, 0, 0] });
  assert.equal(again.split('// "cart"').length, 2);
  assert.ok(again.includes('Vec3.new(9.0, 0.0, 0.0)') && !again.includes('-2.5'));
  assert.deepEqual(JSON.parse(/r###"([^]*?)"###/.exec(one)[1]), { name: 'cart', ...CART });
  assert.throws(() => withModel(one, 'hello', { name: 'x', model: { parts: { a: { look: '###' } } }, position: [0, 0, 0] }), /#/);
});

test('the call and the package are added one time', () => {
  const files = { 'exports.blood': demo('exports.blood'), 'package.blood': demo('package.blood') };
  assert.equal(namespaceOf(files['exports.blood']), 'hello');
  const changes = onceMore((p) => files[p]);
  assert.match(changes['exports.blood'], /let game = setup\(mut world\)\n    kept_models\(mut world\)\n/);
  assert.match(changes['package.blood'], /name: "bxr\.model", source: \.Path \{ path: "\.\.\/\.\.\/engine\/model" \}/);
  assert.deepEqual(onceMore((p) => ({ ...files, ...changes })[p]), {});
});

test('what is in the library can be begun from, and used as a part with looks of its own', (t) => {
  const home = mkdtempSync(join(tmpdir(), 'bxr-keep-'));
  t.after(() => rmSync(home, { recursive: true }));
  const library = new Library(home);
  assert.deepEqual(library.list(), []);
  assert.equal(library.keep('Hay cart', 'for hay', CART), false);
  assert.equal(library.keep('Hay cart', 'for hay', CART), true);
  assert.deepEqual(library.list(), [{ name: 'Hay cart', about: 'for hay' }]);
  assert.deepEqual(library.expand({ op: 'model', name: 'a', like: 'hay cart' }).like, CART);
  const op = library.expand({ op: 'draft', name: 'farm', looks: { wood: 'pine' }, parts: { yard: { parts: { cart: { use: 'Hay cart', at: [1, 0, 0] } } } } });
  assert.equal(op.looks.wood, 'pine');
  assert.deepEqual(op.looks['Hay cart wood'], { stuff: 'oak' });
  assert.deepEqual(op.define['Hay cart'].parts.wheel, { use: 'wheel', rim: 'Hay cart wood', on: 'wood' });
  assert.deepEqual(op.define['Hay cart'].parts.bed.cut.trim, [0.02, 'Hay cart wood']);
  const other = { op: 'set', entity: 'x', like: 'hay cart' };
  assert.equal(library.expand(other), other);
  for (const name of ['../x', '', 'a/b', '.x', 'x'.repeat(41)]) { assert.throws(() => library.keep(name, '', CART)); assert.equal(library.get(name), null); }
  assert.throws(() => library.keep('sports car', '', CART), /already/);
});

test('a scene is edited like the rest: after the drafts, and with the models of their library', async () => {
  const order = [], sent = [];
  let fails = false;
  const bridge = {
    on() {}, peers: [], choose: () => [{ name: 'page' }],
    library: { expand: (o) => (o.like === 'my cart' ? { ...o, like: CART } : o) },
    async ask(_peer, method, { request }) {
      if (method !== 'command') throw new Error('no picture');
      order.push(request.op ?? 'edit');
      if (fails) return { reply: { ok: false, error: 'The world is full.' } };
      sent.push(request);
      return { reply: { ok: true } };
    },
  };
  const { call } = createTools(bridge, { before: async () => { order.push('settled'); return () => order.push('after'); } });
  const cart = { op: 'model', name: 'cart', position: [0, 0, -3], like: 'my cart' };
  for (const operations of [[cart], [{ op: 'scene', preset: 'factory' }, cart]]) {
    order.length = sent.length = 0;
    const r = await call('world_edit', { operations });
    assert.ok(!r.isError, r.content[0].text);
    assert.deepEqual(order, ['settled', 'edit', 'after']);
    assert.deepEqual(sent[0].at(-1).like, CART);
  }
  fails = true;
  order.length = 0;
  assert.ok((await call('world_edit', { operations: [{ op: 'scene', preset: 'factory' }] })).isError);
  assert.deepEqual(order, ['settled', 'edit', 'after'], 'also when it goes wrong');
});
