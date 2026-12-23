import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import { deflateSync, zstdCompressSync } from 'node:zlib';
import { decodeKtx2, loadTranscoder, textureSupport } from '../../host/assets/ktx2.js';
import { ETC1S, ETC1S_ALPHA, UASTC, base64, ktx2, random } from './assets-files.mjs';

// The transcoder is built for browsers and CommonJS; these let it start in an ES module in Node.
globalThis.__dirname ??= '.';
globalThis.require ??= createRequire(import.meta.url);
const startTranscoder = () =>
  loadTranscoder(readFileSync(new URL('../../host/assets/vendor/basis_transcoder.wasm', import.meta.url)));

const NONE = textureSupport(null);
const QUEST = { ...NONE, api: 'webgl', astc: true, etc2: true, maxSize: 8192 };
const DESKTOP = { ...NONE, api: 'webgpu', bc: true, bptc: true, maxSize: 8192 };

const noise = (length, seed = 1) => {
  const next = random(seed);
  return Uint8Array.from({ length }, () => next() * 256);
};
/** 20 by 12 in ASTC 6x6, with two levels: 4x2 blocks, then 2x1. */
const astc = (edit = {}, pack = (data) => ({ data })) =>
  ktx2({ vkFormat: 166, width: 20, height: 12, levels: [pack(noise(128)), pack(noise(32))], ...edit });

test('ASTC levels are handed over as they are', async () => {
  const texture = await decodeKtx2(astc(), QUEST);
  assert.equal(texture.format, 0x93d4); // COMPRESSED_SRGB8_ALPHA8_ASTC_6x6_KHR
  assert.deepEqual([texture.width, texture.height], [20, 12]);
  assert.deepEqual(texture.levels.map((l) => l.length), [128, 32]);
  assert.deepEqual(texture.levels[0], noise(128));
});

test('Zstandard and zlib supercompression are undone', async () => {
  for (const [scheme, squeeze] of [[2, zstdCompressSync], [3, deflateSync]]) {
    const pack = (data) => ({ data: new Uint8Array(squeeze(data)), unpacked: data.length });
    const texture = await decodeKtx2(astc({ scheme }, pack), QUEST);
    assert.deepEqual(texture.levels[1], noise(32));
    const bomb = () => ({ data: new Uint8Array(squeeze(new Uint8Array(1e6))), unpacked: 128 });
    const start = performance.now();
    await decodeKtx2(astc({ scheme, levels: [bomb()] }), QUEST).catch((e) => assert.equal(e.name, 'AssetError'));
    assert.ok(performance.now() - start < 500);
  }
});

test('WebGPU gets format names, and whole blocks only', async () => {
  const bc7 = (width) => ktx2({ vkFormat: 146, width, height: 4, levels: [{ data: noise(Math.ceil(width / 4) * 16) }] });
  assert.equal((await decodeKtx2(bc7(8), DESKTOP)).format, 'bc7-rgba-unorm-srgb');
  await assert.rejects(decodeKtx2(bc7(7), DESKTOP), /whole blocks/);
});

test('levels too large for the device are left out', async () => {
  const texture = await decodeKtx2(astc(), { ...QUEST, maxSize: 16 });
  assert.deepEqual([texture.width, texture.height, texture.levels.length], [10, 6, 1]);
  await assert.rejects(decodeKtx2(astc(), { ...QUEST, maxSize: 4 }), /this device allows 4/);
});

test('uncompressed pixels become RGBA', async () => {
  const { pixels } = await decodeKtx2(ktx2({ vkFormat: 29, width: 2, height: 1, levels: [{ data: Uint8Array.of(1, 2, 3, 4, 5, 6) }] }), QUEST);
  assert.deepEqual([...pixels], [1, 2, 3, 255, 4, 5, 6, 255]);
});

test('Basis Universal becomes the best format each device has', async () => {
  await startTranscoder();
  const expected = [
    [UASTC, QUEST, 0x93d0, 256], [ETC1S, QUEST, 0x9275, 128], [ETC1S_ALPHA, QUEST, 0x9279, 256],
    [UASTC, DESKTOP, 'bc7-rgba-unorm-srgb', 256], [ETC1S, DESKTOP, 'bc1-rgba-unorm-srgb', 128],
    [ETC1S_ALPHA, DESKTOP, 'bc3-rgba-unorm-srgb', 256],
  ];
  for (const [file, support, format, bytes] of expected) {
    const texture = await decodeKtx2(base64(file), support);
    assert.equal(texture.format, format);
    assert.equal(texture.levels.length, 5);
    assert.equal(texture.levels[0].length, bytes);
  }
});

test('Basis Universal unpacks to the right colours without a compressed format', async () => {
  await startTranscoder();
  for (const [file, alpha] of [[UASTC, 255], [ETC1S, 255], [ETC1S_ALPHA, 128]]) {
    const { pixels, width } = await decodeKtx2(base64(file), NONE);
    assert.equal(width, 16);
    const at = (x, y) => [...pixels.subarray((y * 16 + x) * 4, (y * 16 + x) * 4 + 4)];
    for (const [actual, wanted] of [[at(2, 8), [220, 30, 40, 255]], [at(13, 8), [20, 60, 210, alpha]]]) {
      wanted.forEach((w, i) => assert.ok(Math.abs(actual[i] - w) < 12, `${actual} is not ${wanted}`));
    }
  }
});

test('what cannot be used says why', async () => {
  await assert.rejects(decodeKtx2(astc(), DESKTOP), /can't read astc-6x6/);
  await assert.rejects(decodeKtx2(astc({ faces: 6 }), QUEST), /cube/);
  await assert.rejects(decodeKtx2(astc({ vkFormat: 97 }), QUEST), /Vulkan 97/);
  await assert.rejects(decodeKtx2(astc({ vkFormat: 0, model: 167 }), QUEST), /model 167/);
  await assert.rejects(decodeKtx2(astc({ width: 40 }), QUEST), /is not 224 bytes/);
  await assert.rejects(decodeKtx2(astc().subarray(0, 60), QUEST), /cut short/);
});

test('damaged files load or throw, quickly', async () => {
  await startTranscoder();
  const next = random(7);
  const zstd = (data) => ({ data: new Uint8Array(zstdCompressSync(data)), unpacked: data.length });
  const sources = [astc(), astc({ scheme: 2 }, zstd), base64(ETC1S), base64(UASTC), base64(ETC1S_ALPHA)];
  let slowest = 0;
  let refused = 0;
  for (let i = 0; i < 4000; i++) {
    let bytes = sources[i % sources.length].slice();
    if (i % 4 === 0) bytes = bytes.slice(0, Math.floor(next() * bytes.length));
    else for (let flips = 1 + Math.floor(next() * 4); flips; flips--) bytes[Math.floor(next() * bytes.length)] = Math.floor(next() * 256);
    // A damaged file can break the transcoder, which then has to be started again.
    await startTranscoder();
    const began = performance.now();
    try {
      await decodeKtx2(bytes, i % 2 ? QUEST : NONE);
    } catch (e) {
      assert.equal(e.name, 'AssetError', `case ${i}: ${e.stack}`);
      refused++;
    }
    slowest = Math.max(slowest, performance.now() - began);
  }
  assert.ok(refused > 1000);
  assert.ok(slowest < 1500, `one took ${slowest} ms`);
});
