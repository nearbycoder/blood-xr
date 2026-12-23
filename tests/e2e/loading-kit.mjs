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
  window.go = async (path) => {
    const { follow } = await import('/host/navigate.js');
    const from = performance.now();
    const was = app.x;
    seen.frames.length = seen.stalls.length = 0;
    const going = follow(app, new URL(path, location.href));
    const until = async (is) => { while (!is()) await new Promise((done) => setTimeout(done, 4)); };
    let feedback = null;
    const waits = until(() => app.wait?.up || app.x !== was).then(() => { feedback = seen.frames.filter((t) => t > from).length; });
    await going;
    await waits;
    await until(() => app.x && app.x !== was && !app.wait?.up && app.x.out[abi.OUT_DRAWS] > 0);
    const there = performance.now();
    // What a world puts off to its first moments counts too.
    await new Promise((done) => setTimeout(done, 1500));
    const times = [from, ...seen.frames];
    let gap = 0, at = 0;
    for (let i = 1; i < times.length; i++) if (times[i] - times[i - 1] > gap) { gap = times[i] - times[i - 1]; at = times[i - 1] - from; }
    const stall = seen.stalls.reduce((a, b) => (b[1] > a[1] ? b : a), [from, 0]);
    return { gap: Math.round(gap), at: Math.round(at), stall: Math.round(stall[1]), took: Math.round(there - from), feedback, frames: seen.frames.length, ended: seen.ended };
  };
};

/** A headset in a world, ready to `go(path)`. `slow` makes the page's thread that many times slower. */
export async function travelling(path, { slow = 1, renderer, ...options } = {}) {
  const it = await open(path, { headset: true, ...options });
  const { page } = it;
  await page.waitForFunction(() => document.querySelector('blood-xr').app?.frames > 5);
  await page.getByRole('button', { name: 'Enter VR' }).click();
  await page.waitForFunction(() => document.querySelector('blood-xr').app?.session && document.querySelector('blood-xr').app.menu);
  await page.evaluate(watch, { abi: { ...abi } });
  const cdp = await page.context().newCDPSession(page);
  it.slow = (rate) => cdp.send('Emulation.setCPUThrottlingRate', { rate });
  await it.slow(slow);
  it.go = (to) => page.evaluate((p) => go(p), to);
  return it;
}
