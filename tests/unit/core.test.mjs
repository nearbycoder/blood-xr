import assert from 'node:assert/strict';
import test from 'node:test';
import * as abi from '../../host/abi.js';
import { Experience } from '../../host/core.js';

const failure = (source) => Experience.load(source).then(() => 'loaded', (e) => `${e.name} ${e.code}`);

test('what stops an experience from loading has a code', async () => {
  assert.equal(await failure(Promise.reject(new TypeError('Failed to fetch'))), 'ExperienceError network');
  assert.equal(await failure(new Response('no', { status: 404 })), 'ExperienceError missing');
  const wasm = { headers: { 'content-type': 'application/wasm' } };
  assert.equal(await failure(new Response('<!doctype html>', wasm)), 'ExperienceError broken');
  assert.equal(await failure(new Response('<!doctype html>')), 'ExperienceError broken');
  assert.equal(await failure(new Uint8Array([0, 97, 115, 109])), 'ExperienceError broken');
});

test('an experience that names no kind of session works in both', () => {
  const supports = (wants, mode) => Experience.prototype.supports.call({ wants }, mode);
  assert.ok(supports(0, 'immersive-vr') && supports(abi.WANT_HANDS, 'immersive-ar'));
  assert.ok(supports(abi.WANT_VR, 'immersive-vr') && !supports(abi.WANT_VR, 'immersive-ar'));
  assert.ok(supports(abi.WANT_AR, 'immersive-ar') && !supports(abi.WANT_AR, 'immersive-vr'));
});
