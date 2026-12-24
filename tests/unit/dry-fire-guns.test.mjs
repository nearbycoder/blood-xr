// The guns of demos/dry-fire as files: that nothing is missing, and that they stay small enough to load.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import test from 'node:test';
import { loadGltf } from '../../host/assets/gltf.js';

const guns = new URL('../../demos/dry-fire/guns/', import.meta.url);
const read = (path) => readFileSync(new URL(path, guns));
const json = (path) => JSON.parse(read(path));
const ids = readdirSync(guns, { withFileTypes: true }).filter((d) => d.isDirectory() && d.name !== 'rounds').map((d) => d.name);
const PICTURES = ['colour.avif', 'shape.avif', 'finish.avif'];
const mesh = (path) => loadGltf(new Uint8Array(read(path)));
const triangles = async (path) => (await mesh(path)).indices.length / 3;

test('there are twelve, and each says who made its model', () => {
  assert.equal(ids.length, 12);
  const credits = read('../CREDITS.md').toString();
  for (const id of ids) assert.match(credits, new RegExp(`^\\| \`${id}\` \\| \\[.*\\]\\(https://.*\\| \\[CC( BY 4\\.0|0 1\\.0)\\]`, 'm'), id);
});

test('each has its pictures and parts, and as many triangles as a headset can draw', async () => {
  const rounds = Object.keys(json('rounds.json'));
  for (const id of ids) {
    const { parts, round, stack } = json(`${id}/gun.json`);
    assert.ok(rounds.includes(round), `${id} takes ${round}`);
    if (stack) assert.ok(stack.count > 0 && stack.at.length === 3 && stack.step.length === 3, id);
    for (const file of PICTURES) assert.ok(existsSync(new URL(`${id}/${file}`, guns)), `${id}/${file}`);
    let sum = 0;
    for (const [name, part] of Object.entries(parts)) {
      assert.ok(part.mesh, `${id} has no mesh for its ${name}`);
      assert.ok(!part.parent || parts[part.parent], `${name} of ${id} rides on ${part.parent}`);
      sum += await triangles(`${id}/${part.mesh}`);
    }
    assert.ok(sum > 15000 && sum < 42000, `${id} has ${sum} triangles`);
    const whole = await triangles(`${id}/whole.glb`);
    assert.ok(whole > 3000 && whole <= 4600, `${id} has ${whole} triangles from afar`);
  }
});

test('every round has its shapes', async () => {
  for (const name of Object.keys(json('rounds.json'))) {
    for (const file of name === 'ball' ? ['round', 'bullet'] : ['round', 'case', 'bullet']) assert.ok(await triangles(`rounds/${name}/${file}.glb`) > 100, `${name}/${file}`);
  }
});

test('rounds lie inside the magazine they are in', async () => {
  const rounds = json('rounds.json');
  for (const id of ids) {
    const { parts, round, stack } = json(`${id}/gun.json`);
    if (!stack || !parts.magazine) continue;
    const { vertices } = await mesh(`${id}/${parts.magazine.mesh}`);
    const [, y, z] = stack.at.map((v, i) => v + stack.step[i] * 3);
    let front = Infinity, back = -Infinity;
    for (let i = 0; i < vertices.length; i += 8) {
      // The walls are straight and lean as the stack does.
      const at = vertices[i + 2] - ((vertices[i + 1] - y) * stack.step[2]) / stack.step[1];
      if (Math.abs(vertices[i + 1] - y) > 0.03) continue;
      front = Math.min(front, at);
      back = Math.max(back, at);
    }
    assert.ok(z < back + 0.001 && z - rounds[round].long / 1000 > front - 0.001, `${id}: rounds from ${z} to ${z - rounds[round].long / 1000}, walls at ${back} and ${front}`);
  }
});

test('all of it is less than 25 MB to load, and the three on the bench less than 5', () => {
  const size = (folder) => readdirSync(new URL(`${folder}/`, guns), { recursive: true }).filter((f) => /\.(glb|avif)$/.test(f)).reduce((n, f) => n + statSync(new URL(`${folder}/${f}`, guns)).size, 0) / 1e6;
  const all = [...ids, 'rounds'].reduce((n, id) => n + size(id), 0);
  assert.ok(all < 25, `${all} MB`);
  const bench = ['pistol', 'revolver', 'pump', 'rounds'].reduce((n, id) => n + size(id), 0);
  assert.ok(bench < 5, `${bench} MB`);
});
