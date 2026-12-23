// A person in an emulated headset, for the companion panel's tests: hands that point and touch, and a
// recogniser that hears what it is told.

/** Where things are on the open panel, in metres from its middle. Mirrors `Talk.new` in engine/live/panel_screens.blood. */
const H = 0.016 * 2 + 0.034 + 0.0133 + 0.006 + 0.11305 + 0.0133 * 2 + 0.034 + 0.05 + 0.009 * 7;
export const SPOTS = {
  close: [0.146, H / 2 - 0.033], switch: [0.084, H / 2 - 0.033],
  undo: [-0.1185, -H / 2 + 0.092], redo: [-0.0195, -H / 2 + 0.092], commands: [0.099, -H / 2 + 0.092],
  talk: [-0.044, -H / 2 + 0.041], stop: [0.124, -H / 2 + 0.041],
};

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
      const pos = [head[0] - Math.sin(a) * 0.6, head[1] - 0.17, head[2] - Math.cos(a) * 0.6];
      return { pos, rot: level([pos[0] - head[0], pos[1] - head[1], pos[2] - head[2]]) };
    },
    /** Whichever panel is drawn, from its back plate: the largest flat thing among the panel's meshes. In
     * the room, for a player whose `rig` in the world is known. */
    seen({ pos: [ox, oy, oz], yaw } = { pos: [0, 0, 0], yaw: 0 }) {
      const { out, draws, inst } = window.app.x;
      let best = null, area = 0;
      for (let d = 0; d < out[0] * 4; d += 4) {
        if (draws[d] < 256) continue;
        for (let i = draws[d + 2]; i < draws[d + 2] + draws[d + 3]; i++) {
          const v = Array.from(inst.subarray(i * 12, i * 12 + 12));
          if (v[8] * v[9] > area) { area = v[8] * v[9]; best = { pos: v.slice(0, 3), rot: v.slice(4, 8), size: v.slice(8, 11) }; }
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
