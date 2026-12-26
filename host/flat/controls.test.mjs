import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import * as abi from '../abi.js';

// A page reduced to what the controls touch, so frames can be counted in millions.
const PAGE = `
  const box = { left: 0, top: 0, width: 800, height: 600 };
  const canvas = Object.assign(new EventTarget(), {
    style: {}, clientWidth: 800, clientHeight: 600, tabIndex: -1,
    getAttribute: () => null, removeAttribute() {}, focus() {}, setPointerCapture() {},
    getBoundingClientRect: () => box,
  });
  Object.assign(globalThis, {
    window: Object.assign(new EventTarget(), { top: null }), innerWidth: 800, innerHeight: 600,
    document: Object.assign(new EventTarget(), { documentElement: { scrollHeight: 600 }, body: {}, activeElement: canvas }),
    ResizeObserver: class { observe() {} disconnect() {} },
    matchMedia: () => ({ matches: false }),
  });
  window.top = window;
  const { createFlatControls } = await import(process.argv[1]);
  const controls = createFlatControls(canvas);
  const input = new Float32Array(1024);
`;
const PROGRAM = `${PAGE}
  window.dispatchEvent(Object.assign(new Event('keydown', { cancelable: true }), { code: 'KeyW' }));
  const spin = (n) => { for (let i = 0; i < n; i++) controls.write(input, 800, 600, 0.011); };
  spin(200000);
  gc();
  const before = process.memoryUsage().heapUsed;
  const at = performance.now();
  spin(1000000);
  const us = (performance.now() - at) / 1000;
  const bytes = process.memoryUsage().heapUsed - before;
  console.log(JSON.stringify({ bytesPerFrame: bytes / 1e6, us }));
`;

test('a warm frame of flat controls allocates nothing', () => {
  // A semi-space larger than any plausible leak, so no collection hides one.
  const out = execFileSync(process.execPath, [
    '--expose-gc', '--max-semi-space-size=512', '--min-semi-space-size=512', '--input-type=module', '-e', PROGRAM,
    fileURLToPath(new URL('./controls.js', import.meta.url)),
  ], { encoding: 'utf8' });
  const { bytesPerFrame, us } = JSON.parse(out.trim().split('\n').at(-1));
  console.log(`  ${bytesPerFrame.toFixed(3)} bytes and ${us.toFixed(2)} µs a frame`);
  assert.ok(bytesPerFrame < 1, `${bytesPerFrame} bytes a frame`);
});

test('the first flat frame after a headset session is a flat page again', () => {
  const out = execFileSync(process.execPath, ['--input-type=module', '-e', `${PAGE}
    const abi = await import(process.argv[2]);
    input[abi.IN_BLEND] = abi.BLEND_ADDITIVE;
    input[abi.IN_REFRESH_HZ] = 90;
    controls.write(input, 800, 600, 0);
    console.log(JSON.stringify([input[abi.IN_BLEND], input[abi.IN_REFRESH_HZ]]));
  `, fileURLToPath(new URL('./controls.js', import.meta.url)), fileURLToPath(new URL('../abi.js', import.meta.url))], { encoding: 'utf8' });
  assert.deepEqual(JSON.parse(out), [abi.BLEND_OPAQUE, 0]);
});

test('Enter and P reach the world, also when they are let go before the next frame', () => {
  const out = execFileSync(process.execPath, ['--input-type=module', '-e', `${PAGE}
    const abi = await import(process.argv[2]);
    const seen = [];
    for (const code of ['Enter', 'NumpadEnter', 'KeyP']) {
      for (const type of ['keydown', 'keyup']) window.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), { code }));
      controls.write(input, 800, 600, 0.011);
      seen.push(input[abi.IN_DESKTOP + abi.DESK_KEYS]);
      controls.write(input, 800, 600, 0.011);
      seen.push(input[abi.IN_DESKTOP + abi.DESK_KEYS]);
    }
    console.log(JSON.stringify(seen));
  `, fileURLToPath(new URL('./controls.js', import.meta.url)), fileURLToPath(new URL('../abi.js', import.meta.url))], { encoding: 'utf8' });
  assert.deepEqual(JSON.parse(out), [abi.KEY_ENTER, 0, abi.KEY_ENTER, 0, abi.KEY_P, 0]);
});

test('a slow frame before a touch does not take away the time to start a pinch', () => {
  const out = execFileSync(process.execPath, ['--input-type=module', '-e', `${PAGE}
    const abi = await import(process.argv[2]);
    const touch = (type, id, x) => canvas.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), {
      pointerType: 'touch', pointerId: id, clientX: x, clientY: 250, buttons: 1,
    }));
    const seen = [];
    const frame = (dt) => {
      controls.write(input, 800, 600, dt);
      seen.push(input[abi.IN_HANDS + abi.HAND_STRIDE + abi.HAND_BUTTONS]);
    };
    frame(0);
    touch('pointerdown', 1, 300);
    frame(0.07); // The finger just landed. Most of this frame elapsed before it arrived.
    frame(0.01);
    touch('pointerdown', 2, 500);
    frame(0.01);
    touch('pointermove', 1, 220);
    touch('pointermove', 2, 580);
    for (let i = 0; i < 20; i++) frame(0.016);
    console.log(JSON.stringify({ seen, z: input[abi.IN_HEAD + 2] }));
  `, fileURLToPath(new URL('./controls.js', import.meta.url)), fileURLToPath(new URL('../abi.js', import.meta.url))], { encoding: 'utf8' });
  const { seen, z } = JSON.parse(out);
  assert.ok(seen.every((buttons) => buttons === 0), 'no stray trigger');
  assert.ok(z < -0.5, 'spreading both fingers moves forward');
});
