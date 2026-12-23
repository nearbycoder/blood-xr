import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

// A page reduced to what the controls touch, so frames can be counted in millions.
const PROGRAM = `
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

const AFTER_AR = PROGRAM.slice(0, PROGRAM.indexOf('  const input =')) + `
  const abi = await import(process.argv[2]);
  // What a headset session leaves behind.
  const input = new Float32Array(1024).fill(3);
  controls.write(input, 800, 600, 0.011);
  console.log(JSON.stringify([abi.IN_MODE, abi.IN_BLEND, abi.IN_REFRESH_HZ, abi.IN_PLANE_COUNT, abi.IN_LIGHT].map((i) => input[i])));
`;

test('a page is opaque, whatever the headset session before it was', () => {
  const out = execFileSync(process.execPath, [
    '--input-type=module', '-e', AFTER_AR,
    fileURLToPath(new URL('./controls.js', import.meta.url)), fileURLToPath(new URL('../abi.js', import.meta.url)),
  ], { encoding: 'utf8' });
  assert.deepEqual(JSON.parse(out), [0, 0, 0, 0, 0]);
});
