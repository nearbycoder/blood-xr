// What tools/measure.mjs makes of the numbers and draws it reads from a page.
import assert from 'node:assert/strict';
import test from 'node:test';
import * as abi from '../../host/abi.js';
import { joinable, seeThrough } from '../../tools/frame.mjs';
import { at, disturbed, judge, median, parts, sum } from '../../tools/measure.mjs';

test('the middle of a list, and of an empty one', () => {
  assert.deepEqual([median([3, 1, 2]), median([4, 1, 3, 2]), median([]), at([0, 10], 0.95), at([7], 0.95)], [2, 2.5, 0, 9.5, 7]);
});

test('a GPU time counts once however long it stands, and draws are the most and the usual', () => {
  const r = sum([[0.1, 5, 100, 0], [0.1, 5, 100, 2], [0.2, 9, 300, 2], [0.2, 5, 100, 2], [0.1, 5, 100, 1], [0.1, 5, 100, 6]]);
  assert.deepEqual([r.frames, r.draws, r.triangles, r.usual, r.gpuMs.median], [6, 9, 300, { draws: 5, triangles: 100 }, 2]);
  // The clock steps by 0.1 ms, so Blood's time is a mean.
  assert.ok(Math.abs(r.bloodMs.mean - 0.8 / 6) < 1e-9);
  assert.equal(sum([]).gpuMs.median, 0);
});

test('a run is named when it was disturbed', () => {
  const run = (middle, p95, frames = 400) => ({ frames, gpuMs: { median: middle, p95 } });
  assert.equal(disturbed(run(1, 1.9)), null);
  assert.match(disturbed(run(1, 2.4)), /2\.4 times/);
  assert.match(disturbed(run(0, 0)), /could not be timed/);
  assert.match(disturbed(run(1, 1.2, 200), [run(1, 1), run(1, 1), run(1, 1.2, 200)]), /200 frames where others drew 400/);
  assert.equal(disturbed(run(1, 1.2, 390), [run(1, 1), run(1, 1)]), null);
});

test('two builds only differ when nearly all pairs say so', () => {
  const twenty = judge([[1, 1.2], [2, 2.4], [1, 1.21], [1.5, 1.8], [1, 1.19], [1, 0.9]]);
  assert.ok(Math.abs(twenty.share - 0.2) < 1e-6);
  assert.equal(twenty.sure, true);
  assert.equal(judge([[1, 1.2], [1, 0.9], [1, 1.1], [1, 0.95], [1, 1.02], [1, 0.99]]).sure, false);
  assert.equal(judge([[1, 2], [1, 2], [1, 2]]).sure, false, 'three pairs are too few');
  assert.equal(judge([[1, 2], [1, 2], [1, 2]]).agreed, true);
  assert.equal(judge([[1, 2], [1, 2], [2, 1]]).agreed, false);
});

// ── Draws ───────────────────────────────────────────────────────────────────────────────────────

// An eye at the middle that sees 45 degrees to each side.
const views = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, -1, -1, 0, 0, -0.1, 0];
/** A square of 2 by 2 that faces the eye, and one that shows its back. */
const square = { count: 6, points: [-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], indices: [0, 1, 2, 0, 2, 3] };
const back = { ...square, indices: [0, 2, 1, 0, 3, 2] };
const place = (z, size = 1, x = 0) => [x, 0, z, 0, 0, 0, 0, 1, size, size, size, 0];
const draw = (over = {}) => ({ mesh: 1, material: 1, shade: abi.SHADE_LIT, flags: 0, color: [1, 1, 1], instances: place(-2), ...over });
const near = (is, want) => assert.ok(Math.abs(is - want) < 0.02, `${is} is not about ${want}`);

test('see-through area is a share of the picture, and nothing behind something solid counts', () => {
  const shapes = { 1: square, 2: back };
  const glass = { material: 5, flags: abi.MATF_BLEND };
  // Two metres away the picture is four metres wide, so the square has a quarter of it.
  near(seeThrough({ draws: [draw(glass)], views }, shapes).total, 0.25);
  assert.deepEqual(seeThrough({ draws: [draw()], views }, shapes), { total: 0, most: 0, byMaterial: [] });
  // A solid square in front of its right half.
  near(seeThrough({ draws: [draw(glass), draw({ instances: place(-1, 0.5, 0.5) })], views }, shapes).total, 0.125);
  // Two layers count twice.
  const two = seeThrough({ draws: [draw({ ...glass, instances: [...place(-2), ...place(-3)] })], views }, shapes);
  near(two.total, 0.25 + 1 / 9);
  assert.equal(two.most, 2);
  // Lettering blends whatever its flags say, and a back isn't drawn unless its material has two sides.
  near(seeThrough({ draws: [draw({ shade: abi.SHADE_TEXT })], views }, shapes).total, 0.25);
  assert.equal(seeThrough({ draws: [draw({ ...glass, mesh: 2 })], views }, shapes).total, 0);
  near(seeThrough({ draws: [draw({ mesh: 2, flags: abi.MATF_BLEND | abi.MATF_TWO_SIDED })], views }, shapes).total, 0.25);
  // Behind the eye, and a wall that reaches from in front of it to behind it.
  assert.equal(seeThrough({ draws: [draw({ ...glass, instances: place(2) })], views }, shapes).total, 0);
  const wall = { count: 6, points: [-1, -9, -9, 1, -9, 9, 1, 9, 9, -1, 9, -9], indices: [0, 1, 2, 0, 2, 3] };
  const seen = seeThrough({ draws: [draw({ flags: abi.MATF_BLEND | abi.MATF_TWO_SIDED, mesh: 3 })], views }, { 3: wall }).total;
  assert.ok(seen > 0 && seen <= 1, `${seen}`);
});

test('small, solid things that stay where they are could be joined', () => {
  const shapes = { 1: square, 2: square, 3: square, 4: { ...square, count: 3000 } };
  const draws = [draw(), draw({ mesh: 2 }), draw({ mesh: 3, instances: place(-5) }), draw({ mesh: 4 }), draw({ mesh: 2, material: 2 }), draw({ mesh: 3, material: 9, flags: abi.MATF_BLEND })];
  const moved = draws.map((d) => (d.mesh === 3 ? { ...d, instances: place(-5.1) } : d));
  const still = joinable([{ draws }, { draws }], shapes);
  assert.deepEqual(still, { byMaterial: [{ material: 1, meshes: [1, 2, 3] }], draws: 3, saved: 2 });
  assert.deepEqual(joinable([{ draws }, { draws: moved }], shapes).byMaterial, [{ material: 1, meshes: [1, 2] }]);
  // One that has left the picture says nothing about the others, but it can't be called still.
  assert.equal(joinable([{ draws }, { draws: draws.slice(1) }], shapes).saved, 1);
  // Pieces that leave at the edge of the picture have not moved.
  const row = [draw({ instances: [...place(-2), ...place(-3)] }), draw({ mesh: 2 })];
  assert.equal(joinable([{ draws: row }, { draws: [draw({ instances: place(-3) }), draw({ mesh: 2 })] }], shapes).saved, 1);
});

test('a frame is listed by mesh and by material, the most triangles first', () => {
  const look = { draws: [draw(), draw({ mesh: 2, material: 2, instances: [...place(-2), ...place(-3)] })], shapes: { 1: square, 2: { ...square, count: 30 } }, views };
  const { byMesh, byMaterial } = parts([look, { ...look, shapes: {} }]);
  assert.deepEqual(byMesh.map((g) => [g.id, g.instances, g.triangles]), [[2, 2, 20], [1, 1, 2]]);
  assert.deepEqual(byMaterial.map((g) => [g.id, g.draws, g.triangles]), [[2, 1, 20], [1, 1, 2]]);
});
