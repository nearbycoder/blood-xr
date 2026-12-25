// Goes from world to world in the emulated headset and times what the person would see: when a frame was
// drawn, how long there was none, and when the picture first answered.
import * as abi from '../../host/abi.js';
import { open } from './browser.mjs';

/** Runs in the page. Notes the time of every frame that was drawn for the headset, and of every blocked moment. */
const watch = ({ abi }) => {
  window.app = document.querySelector('blood-xr').app;
  const seen = (window.seen = { frames: [], stalls: [], ended: false });
  const { renderer } = app;
  const draw = renderer.drawXR;
  renderer.drawXR = function (x, ...rest) {
    seen.frames.push(performance.now());
    return draw.call(this, x, ...rest);
  };
  app.session.addEventListener('end', () => { seen.ended = true; });
  // The emulated headset asks for the state of WebGL in every frame, and waits until the graphics chip has done all that it
  // was given: 270 to 500 ms on a virtual Mac that has a world's shaders to make. No real headset does.
  // The one thing we ask in a frame, whether the timer was disturbed, still counts as ours.
  const { prototype: gl } = WebGL2RenderingContext, ask = gl.getParameter;
  const asked = [];
  gl.getParameter = function (...args) {
    if (args[0] === 0x8fbb) return ask.apply(this, args);
    const from = performance.now();
    try { return ask.apply(this, args); } finally { asked.push([from, performance.now()]); }
  };
  const waited = (from, to) => asked.reduce((sum, [a, b]) => sum + Math.max(0, Math.min(b, to) - Math.max(a, from)), 0);
  // How long the page's thread was busy, whatever it was busy with.
  let last = performance.now();
  const { port1, port2 } = new MessageChannel();
  port1.onmessage = () => {
    const now = performance.now();
    if (now - last > 25) seen.stalls.push([last, now - last]);
    last = now;
    setTimeout(() => port2.postMessage(0), 1);
  };
  port2.postMessage(0);
  // `pointed` is how many milliseconds they point at the way there first.
  window.go = async (path, pointed = 0) => {
    const { follow } = await import('/host/navigate.js');
    if (pointed) {
      app.expect(new URL(path, location.href));
      await new Promise((done) => setTimeout(done, pointed));
    }
    const running = seen.frames.slice(-Math.max(1, Math.round(pointed / 12)));
    const from = performance.now();
    const was = app.x;
    seen.frames.length = seen.stalls.length = asked.length = 0;
    const going = follow(app, new URL(path, location.href));
    const until = async (is) => { while (!is()) await new Promise((done) => setTimeout(done, 4)); };
    let feedback = null;
    const waits = until(() => app.wait?.up || app.x !== was).then(() => { feedback = seen.frames.filter((t) => t > from).length; });
    await going;
    await waits;
    await until(() => app.x && app.x !== was && !app.wait?.waits && app.x.out[abi.OUT_DRAWS] > 0);
    const opens = performance.now();
    await until(() => !app.wait?.up);
    const there = performance.now();
    // What a world puts off to its first moments counts too.
    await new Promise((done) => setTimeout(done, 1500));
    const times = [from, ...seen.frames];
    let gap = 0, at = 0, emulator = 0;
    for (let i = 1; i < times.length; i++) {
      const wait = waited(times[i - 1], times[i]), ours = times[i] - times[i - 1] - wait;
      if (ours > gap) { gap = ours; at = times[i - 1] - from; }
      emulator = Math.max(emulator, wait);
    }
    const stall = seen.stalls.reduce((a, b) => (b[1] > a[1] ? b : a), [from, 0]);
    const held = Math.max(0, ...running.slice(1).map((t, i) => t - running[i]));
    return { ...(pointed && { before: Math.round(held) }), opens: Math.round(opens - from), gap: Math.round(gap), at: Math.round(at), emulator: Math.round(emulator), stall: Math.round(stall[1]), took: Math.round(there - from), feedback, frames: seen.frames.length, ended: seen.ended };
  };
};

/** Chrome slows the page's thread down but not a worker, so the worker is given this to do after its work. */
const idle = (slow) => `
  const until = performance.now() + (performance.now() - began) * ${slow - 1};
  while (performance.now() < until);
`;

/** Milliseconds that `work` takes on the computer the limits were set on, an M5 Max. */
const THERE = 3.6;
/** Runs in the page: the best of a few goes at something that keeps one thread busy. */
const work = () => {
  let best = Infinity;
  for (let go = 0; go < 9; go++) {
    const from = performance.now(), v = new Float32Array(4096);
    let a = 1.1, sum = 0;
    for (let i = 0; i < 3e6; i++) { a = a * 1.0000001 + 0.5; v[i & 4095] = a; sum += v[(i * 7) & 4095]; }
    window.kept = sum;
    best = Math.min(best, performance.now() - from);
  }
  return best;
};

/**
 * A headset in a world, ready to `go(path)`. `slow` makes the page's thread that many times slower than that
 * computer's, whatever this one is, and the worker that sets worlds up. Downloads and compiling aren't slowed: Chrome does those elsewhere.
 */
export async function travelling(path, { slow = 1, renderer, ...options } = {}) {
  const it = await open(path, { headset: true, ...options });
  const { page } = it;
  if (slow > 1) {
    const here = await page.evaluate(work);
    slow = Math.max(1, (slow * THERE) / here);
    it.pace = `this computer takes ${here.toFixed(1)} ms for what took ${THERE}, so it is slowed down ${slow.toFixed(1)} times`;
    await page.route('**/host/start-worker.js', async (route) => {
      const was = await (await route.fetch()).text();
      const body = was.replace('  const x = Experience.of(module);', '  const began = performance.now();\n  const x = Experience.of(module);')
        .replace('  // Set up ahead of time', `${idle(slow)}  // Set up ahead of time`);
      if (!body.includes('while (perf')) throw new Error('The worker could not be slowed down.');
      await route.fulfill({ body, contentType: 'text/javascript' });
    });
  }
  await page.waitForFunction(() => document.querySelector('blood-xr').app?.frames > 5);
  await page.getByRole('button', { name: 'Enter VR' }).click();
  await page.waitForFunction(() => document.querySelector('blood-xr').app?.session && document.querySelector('blood-xr').app.menu);
  await page.evaluate(watch, { abi: { ...abi } });
  const cdp = await page.context().newCDPSession(page);
  it.slow = (rate) => cdp.send('Emulation.setCPUThrottlingRate', { rate });
  await it.slow(slow);
  it.go = (to, pointed = 0) => page.evaluate(([p, ms]) => go(p, ms), [to, pointed]);
  return it;
}
