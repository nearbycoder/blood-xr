// A person in an emulated headset, for the companion panel's tests: hands that point and touch, and a
// recogniser that hears what it is told.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { copyRepo, openBrowser, startAgent } from './live-kit.mjs';

mkdirSync('dist/shots', { recursive: true });

/** Heights of the large screens, and what is on the bar under them: metres from the middle. */
const TALK = 0.50066, DETAIL = 0.4345, ASK = 0.37972;
const under = (high) => {
  const y = -high / 2 - 0.036;
  return { pin: [-0.196, y], grip: [-0.03, y], fold: [0.151, y], close: [0.212, y], corner: [0.252, -high / 2 - 0.075] };
};
/** Where things are on the open panel, from its middle. Mirrors `Talk.new` in engine/live/panel_screens.blood. */
export const SPOTS = {
  ...under(TALK), voice: [-0.037, 0.2039], model: [0.0755, 0.2039], switch: [0.181, 0.2039],
  /** The top edge of the conversation, near its two ends, and beside it the top of the bar and the button under that. */
  top: 0.10995, high: [-0.03, 0.09], low: [-0.03, -0.05], bar: [0.192, 0.105], latest: [0.192, -0.053],
  undo: [-0.1565, -0.1389], redo: [-0.0215, -0.1389], commands: [0.135, -0.1389], jobs: [0.155, -0.0865], talk: [-0.054, -0.2004], stop: [0.17, -0.2004],
};
/** Inside a tool call. */
export const INSIDE = { ...under(DETAIL), back: [0.1775, 0.1743], high: [-0.03, 0.12], low: [-0.03, -0.12] };
/** On a question. */
export const ASKED = { ...under(ASK), refuse: [-0.139, -0.1399], allow: [0.031, -0.1399], more: [0.17, -0.1399] };
export const WRIST = { talk: [-0.0565, -0.0215], more: [0.0555, -0.0215] };

/** Entry `i` of a list of `n`, whose note takes `lines`. `tall` has the rows with a second line of small text. */
export const item = (n, i, lines = 1, tall = []) => {
  const rows = Math.ceil(n / 2), row = Math.floor(i / 2);
  const heights = Array.from({ length: rows }, (_, r) => (tall.includes(r) ? 0.056 : 0.048));
  const parts = [0.046, ...(lines ? [0.0088 * 1.9 * lines] : []), ...heights];
  const high = 0.04 + parts.reduce((a, b) => a + b) + 0.0085 * (parts.length - 1);
  const below = heights.slice(row + 1).reduce((a, b) => a + b + 0.0085, 0);
  const wide = i === n - 1 && n % 2 ? 0 : 0.112;
  return [i % 2 ? wide : -wide, -high / 2 + 0.02 + below + heights[row] / 2];
};

/** Hello, with a way to move the person about: at once, or on and on at a speed. */
export function withTravel(dir) {
  const path = join(dir, 'demos/hello/game.blood');
  const change = (s, a, b) => { if (!s.includes(a)) throw new Error(`hello has no ${a}`); return s.replace(a, b); };
  let s = readFileSync(path, 'utf8');
  s = change(s, '    turned: f32\n}', '    turned: f32\n    drift: f32\n}');
  s = change(s, 'turned: 0.0 }', 'turned: 0.0, drift: 0.0 }');
  s = change(s, 'pub const TOOLS: str = r#"[{', `pub const TOOLS: str = r#"[{"name": "go", "description": "Moves the person."}, {`);
  s = change(s, '    // The two that carry', `    if name == "go" {
        w.rig.pos = math.Vec3.new(bxr.live.number_arg(args, "x") ?? 0.0, 0.0, bxr.live.number_arg(args, "z") ?? 0.0)
        w.rig.yaw = bxr.live.number_arg(args, "yaw") ?? 0.0
        g.drift = bxr.live.number_arg(args, "drift") ?? 0.0
        return "gone"
    }
    // The two that carry`);
  s = change(s, '    g.turned += f.dt * g.spin', '    g.turned += f.dt * g.spin\n    w.rig.pos.x += f.dt * g.drift\n    w.rig.yaw += f.dt * g.drift');
  writeFileSync(path, s);
}

/** An agent, a page and a person in the headset. `prepare` may change the copy of the repository first. */
export async function visit(t, { mode = 'VR', hands = false, before, prepare } = {}) {
  const repo = copyRepo();
  t.after(repo.remove);
  prepare?.(repo.dir);
  const agent = await startAgent(repo.dir);
  t.after(() => agent.stop());
  const browser = await openBrowser({ headset: true });
  t.after(browser.close);
  await browser.tab.addInitScript(person);
  if (before) await browser.tab.addInitScript(before);
  const page = await browser.tab.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (/panel/.test(m.text())) errors.push(m.text()); });
  const { address } = (await agent.call('live_status')).data.to_connect;
  const enter = async () => {
    await page.waitForFunction(() => window.app?.live?.state.connected, null, { timeout: 30_000 });
    await page.getByRole('button', { name: `Enter ${mode}` }).click();
    await page.waitForFunction(() => window.app.x.input[3] > 0);
    await page.evaluate(async (bare) => {
      if (bare) headset.primaryInputMode = 'hand';
      me.watch();
      window.decisions = [];
      app.live.addEventListener('decision', (e) => decisions.push(e.detail));
      await me.frames(5);
      me.put('left', [-0.4, 0.9, -0.1], [0, 0, 0, 1]);
      me.put('right', [0.25, 1.2, -0.3], [0, 0, 0, 1]);
      await me.frames(5);
    }, hands);
  };
  await page.goto(address);
  await enter();
  const shot = async (name) => {
    const { image } = await page.evaluate(() => app.live.screenshot(1024, { panel: true }));
    writeFileSync(`dist/shots/live-panel-${name}.jpg`, Buffer.from(image, 'base64'));
  };
  /** Points the right hand at a place on whatever panel is open, and presses. */
  const press = (spot) => page.evaluate(async (s) => {
    await me.aim('right', me.at(me.seen(), s));
    await me.press('right');
  }, spot);
  const tapY = () => page.evaluate(async () => { await me.press('left', 'y-button', 60); await me.frames(20); });
  const state = () => page.evaluate(() => app.live.state);
  const get = async (id) => (await agent.call('world_get', { entities: [id] })).data.entities[0];
  return { repo, agent, page, errors, shot, press, tapY, state, get, enter, address };
}

/** A part of what the headset shows, `[x, y, w, h]` of it, large enough to read a panel. It needs a large viewport. */
export async function picture(page, name, [x, y, w, h] = [0.2, 0.35, 0.5, 0.5]) {
  const data = await page.evaluate(async ([ax, ay, aw, ah]) => {
    const { image } = await app.live.screenshot(2400, { panel: true });
    const bmp = await createImageBitmap(await (await fetch(`data:image/jpeg;base64,${image}`)).blob());
    const c = new OffscreenCanvas(Math.round(bmp.width * aw), Math.round(bmp.height * ah));
    c.getContext('2d').drawImage(bmp, -bmp.width * ax, -bmp.height * ay);
    const bytes = new Uint8Array(await (await c.convertToBlob({ type: 'image/png' })).arrayBuffer());
    let s = '';
    for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192));
    return btoa(s);
  }, [x, y, w, h]);
  writeFileSync(`dist/shots/${name}.png`, Buffer.from(data, 'base64'));
}

/** Runs in the page before anything else. */
export const person = () => {
  const said = { text: '' };
  window.speech = said;
  window.webkitSpeechRecognition = window.SpeechRecognition = class {
    start() { said.on = this; }
    say(text, isFinal = false) { this.onresult?.({ results: [Object.assign([{ transcript: text }], { isFinal })] }); said.text = text; }
    stop() { said.on = null; if (said.text) this.say(said.text, true); said.text = ''; this.onend(); }
  };
  // Headless Chrome has no voices, so it would never finish a sentence.
  window.SpeechSynthesisUtterance = class { constructor(text) { this.text = text; } };
  Object.defineProperty(window, 'speechSynthesis', { value: {
    speak(u) { window.spoken = u.text; setTimeout(() => u.onstart?.(), 20); setTimeout(() => u.onend?.(), 600); }, cancel() {},
  } });

  const rotate = ([x, y, z, w], [a, b, c]) => {
    const tx = 2 * (y * c - z * b), ty = 2 * (z * a - x * c), tz = 2 * (x * b - y * a);
    return [a + w * tx + y * tz - z * ty, b + w * ty + z * tx - x * tz, c + w * tz + x * ty - y * tx];
  };
  const mul = ([ax, ay, az, aw], [bx, by, bz, bw]) => [
    aw * bx + ax * bw + ay * bz - az * by, aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw, aw * bw - ax * bx - ay * by - az * bz,
  ];
  const level = (d) => {
    const yaw = Math.atan2(-d[0], -d[2]), pitch = Math.atan2(d[1], Math.hypot(d[0], d[2]));
    return mul([0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2)], [Math.sin(pitch / 2), 0, 0, Math.cos(pitch / 2)]);
  };
  const frame = () => new Promise((done) => { const n = window.app.frames; const look = () => (window.app.frames > n ? done() : setTimeout(look, 2)); look(); });
  const device = (side) => window.headset[window.headset.primaryInputMode === 'hand' ? 'hands' : 'controllers'][side];

  window.me = {
    rotate, mul, frame,
    async frames(n) { for (let i = 0; i < n; i++) await frame(); },
    /** The panel as it opens in front of a level head. */
    panel(head = [0, 1.6, 0], yaw = 0) {
      const a = yaw + 0.25;
      const pos = [head[0] - Math.sin(a) * 0.8, head[1] - 0.16, head[2] - Math.cos(a) * 0.8];
      return { pos, rot: level([pos[0] - head[0], pos[1] - head[1], pos[2] - head[2]]) };
    },
    /** Whichever panel is drawn, from its back plate: the largest flat thing among the panel's meshes. In
     * the room, for a player whose `rig` in the world is known. `width` picks one that is so wide. */
    seen({ pos: [ox, oy, oz], yaw } = { pos: [0, 0, 0], yaw: 0 }, width = 0) {
      const { out, draws, inst } = window.app.x;
      let best = null, area = 0;
      for (let d = 0; d < out[0] * 4; d += 4) {
        if (draws[d] < 256) continue;
        for (let i = draws[d + 2]; i < draws[d + 2] + draws[d + 3]; i++) {
          const v = Array.from(inst.subarray(i * 12, i * 12 + 12));
          // A hand around a controller is as large as it was made: its scale is one each way.
          if (v[10] < 0.1 && v[8] * v[9] > area && (!width || Math.abs(v[8] - width) < 0.002)) { area = v[8] * v[9]; best = { pos: v.slice(0, 3), rot: v.slice(4, 8), size: v.slice(8, 11) }; }
        }
      }
      if (!best) return null;
      const back = [0, Math.sin(-yaw / 2), 0, Math.cos(-yaw / 2)];
      best.pos = rotate(back, [best.pos[0] - ox, best.pos[1] - oy, best.pos[2] - oz]);
      best.rot = mul(back, best.rot);
      return best;
    },
    at(p, [x, y], z = 0.008) { const v = rotate(p.rot, [x, y, z]); return [p.pos[0] + v[0], p.pos[1] + v[1], p.pos[2] + v[2]]; },
    put(side, position, q) { const d = device(side); d.position.set(...position); if (q) d.quaternion.set(...q); },
    /** Points a hand or controller from where it is, or from `from`, at a place. */
    async aim(side, to, from) {
      const d = device(side);
      if (from) d.position.set(...from);
      const i = 80 + (side === 'left' ? 0 : 232) + 16;
      // Where the ray starts depends on the device, so look again from there.
      for (let k = 0; k < 3; k++) {
        await frame();
        const o = window.me.raw.slice(i, i + 7);
        const now = rotate(o.slice(3), [0, 0, -1]);
        const want = [to[0] - o[0], to[1] - o[1], to[2] - o[2]];
        const { x, y, z, w } = d.quaternion;
        const turn = mul(level(want), (([a, b, c, e]) => [-a, -b, -c, e])(level(now)));
        d.quaternion.set(...mul(turn, [x, y, z, w]));
      }
      await frame();
    },
    /** Brings a fingertip to a place, a little each frame. */
    async touch(side, to, steps = 12) {
      const d = device(side);
      const i = 80 + (side === 'left' ? 0 : 232) + 32 + 9 * 8;
      for (let k = steps; k > 0; k--) {
        await frame();
        const tip = window.me.raw.slice(i, i + 3);
        const { x, y, z } = d.position;
        d.position.set(x + (to[0] - tip[0]) / k, y + (to[1] - tip[1]) / k, z + (to[2] - tip[2]) / k);
      }
      await frame();
    },
    /** Closes thumb and finger at a place. The emulator's hand jumps as it closes, so it starts from beside it. */
    async pinch(side, to) {
      const hand = headset.hands[side], at = () => { const i = 80 + (side === 'left' ? 0 : 232) + 32 + 9 * 8; return window.me.raw.slice(i, i + 3); };
      const { x, y, z } = hand.position;
      // Off to the side, where the hand points past everything that a pinch could press. A pinch selects what
      // the hand pointed at just before it, so it has to have been there for a while.
      hand.position.set(x + (side === 'left' ? -1 : 1), y - 0.5, z + 0.3);
      await window.me.frames(30);
      const open = at();
      hand.updatePinchValue(1);
      await window.me.frames(3);
      const jump = at().map((v, k) => v - open[k]);
      hand.updatePinchValue(0);
      await window.me.frames(10);
      await window.me.touch(side, to.map((v, k) => v - jump[k]));
      hand.updatePinchValue(1);
      await window.me.frames(6);
    },
    async press(side, button = 'trigger', ms = 120) {
      const d = device(side);
      const set = (v) => (d.updatePinchValue ? d.updatePinchValue(v) : d.updateButtonValue(button, v));
      set(1);
      await new Promise((r) => setTimeout(r, ms));
      set(0);
      await window.me.frames(6);
    },
  };
  // The input as the headset gave it, before a frame moves the head into the world.
  window.me.watch = () => {
    const { x } = window.app;
    window.me.raw = [];
    const write = window.app.input.write;
    window.app.input.write = function (f, p, input) { write.call(this, f, p, input); window.me.raw = Array.from(input.subarray(0, 600)); };
    return !!x;
  };
};
