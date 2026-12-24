// A person who uses the headset's menu: turns a wrist to look at it, and presses with a finger or a ray.
import * as abi from '../../host/abi.js';
import { person } from './live-panel-kit.mjs';
import { open } from './browser.mjs';

/** Where things are on the pool, in metres from its middle. Mirrors engine/menu/pages.blood. */
const TOP = 0.235;
export const SPOTS = {
  carryOn: [0.1, 0.118],
  // Where things have rules, these two share that row.
  goOn: [-0.1025, 0.118], again: [0.1025, 0.118],
  // These share a row, as halves or thirds of it, and each of these places is on its button either way.
  back: [-0.13665, 0.063], home: [-0.03, 0.063], yours: [0.13665, 0.063],
  room: [-0.1025, -0.021], leave: [0.1025, -0.021],
  moving: [-0.13665, -0.105], picture: [0, -0.105], things: [0.13665, -0.105], change: [0, 0.112], restore: [0, 0.037], head: [-0.173, 0.19],
  auto: [-0.1025, 0.1], smooth: [0.1025, 0.1], balanced: [-0.1025, 0.004], sharp: [0.1025, 0.004],
  // On the page of all worlds: what one comes for, a card, and the way to the hall under them.
  group: (n) => [(n - 1) * 0.13665, TOP - 0.108], world: (n) => [((n % 3) - 1) * 0.13665, TOP - 0.198 - Math.floor(n / 3) * 0.106], hall: [0, TOP - 0.397],
  // On the page of the person's own worlds, from the top of the pool, when there are one or two.
  card: (n) => [(n - 0.5) * 0.205, TOP - 0.147], save: [-0.1025, TOP - 0.314], fresh: [0.1025, TOP - 0.314], turn: (n) => [0.114 + 0.059 * n, 0.19],
  grip: [0.05, -0.315], pin: [-0.19, -0.315],
  row: (y, n) => [-0.0465 + 0.0995 * n, y],
};
/** The front of a button, before the pool's middle. */
const FRONT = 0.02;

const setUp = ({ abi, FRONT }) => {
  window.app = document.querySelector('blood-xr').app;
  me.watch();
  const { rotate, mul } = me;
  const length = (v) => Math.hypot(...v);
  const less = (a, b) => a.map((v, i) => v - b[i]);
  const device = (side) => headset[headset.primaryInputMode === 'hand' ? 'hands' : 'controllers'][side];
  const arc = (a, b) => { // the shortest turn from one direction to another
    const q = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0], 1 + a[0] * b[0] + a[1] * b[1] + a[2] * b[2]];
    const n = length(q) || 1;
    return q.map((v) => v / n);
  };
  /** Where the wrist's skin faces, and where it is, as the headset reports it. */
  me.wrist = (side) => {
    const h = abi.IN_HANDS + (side === 'left' ? 0 : abi.HAND_STRIDE), way = side === 'left' ? -1 : 1;
    const bare = me.raw[h] === abi.HAND_TRACKED_HAND;
    const o = me.raw.slice(h + (bare ? abi.HAND_JOINTS : abi.HAND_GRIP));
    return { pos: o.slice(0, 3), out: rotate(o.slice(3, 7), bare ? [0, -1, 0] : [way, 0, 0]) };
  };
  /** Holds a wrist up to the eyes. */
  me.look = async (side = 'left', at = [-0.05, 1.45, -0.34]) => {
    const d = device(side);
    d.position.set(...at);
    if (headset.primaryInputMode !== 'hand') { // the arm across the chest, as one looks at a watch
      const s = Math.SQRT1_2, w = side === 'left' ? 1 : -1;
      d.quaternion.set(0, -w * s, 0, s);
    }
    for (let k = 0; k < 4; k++) {
      await me.frame();
      const { pos, out } = me.wrist(side);
      const to = less([headset.position.x, headset.position.y, headset.position.z], pos);
      const { x, y, z, w } = d.quaternion;
      d.quaternion.set(...mul(arc(out, to.map((v) => v / length(to))), [x, y, z, w]));
      await me.frame();
      const now = me.drop(side).at;
      d.position.set(...at.map((v, i) => v - now[i] + [d.position.x, d.position.y, d.position.z][i]));
    }
    await me.frames(40);
  };
  me.away = async (side = 'left') => {
    device(side).position.set(side === 'left' ? -0.3 : 0.3, 1.1, -0.3);
    device(side).quaternion.set(0, 0, 0, 1);
    await me.frames(20);
  };
  me.holds = () => app.menu.instance.out[abi.OUT_HOLDS];
  me.isOpen = () => app.menu.open;
  /** A place on the pool, in the room. `me.ahead` says where the pool came up. */
  me.spot = ([x, y], z = FRONT) => {
    const { pos, rot } = me.base;
    const v = rotate(rot, [x, y, z]);
    return pos.map((p, i) => p + v[i]);
  };
  me.ahead = () => {
    const h = me.raw.slice(abi.IN_HEAD, abi.IN_HEAD + 7);
    const f = rotate(h.slice(3), [0, 0, -1]);
    const yaw = Math.atan2(-f[0], -f[2]);
    const pos = [h[0] - Math.sin(yaw) * 0.56, h[1] - 0.13, h[2] - Math.cos(yaw) * 0.56];
    const up = Math.atan2(0.13, 0.56);
    me.base = { pos, rot: mul([0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2)], [-Math.sin(up / 2), 0, 0, Math.cos(up / 2)]) };
  };
  /** The pool as it is drawn, in the room and in the world, for a person who hasn't turned. The first time
   * it has to be where `me.ahead` says, which is how it is told from the rest. */
  me.pool = () => {
    const { inst, draws, out } = app.menu.instance;
    const rig = [0, 1, 2].map((i) => app.x.input[abi.IN_HEAD + i] - me.raw[abi.IN_HEAD + i]);
    for (let d = 0; d < out[abi.OUT_DRAWS]; d++) {
      const [mesh, , first, count] = draws.subarray(d * abi.DRAW_STRIDE);
      if (me.poolMesh !== undefined && mesh !== me.poolMesh) continue;
      for (let i = first; i < first + count; i++) {
        const v = Array.from(inst.subarray(i * abi.INSTANCE_STRIDE, (i + 1) * abi.INSTANCE_STRIDE));
        const pos = v.slice(0, 3).map((p, k) => p - rig[k]);
        if (me.poolMesh === undefined && length(less(pos, me.base.pos)) > 0.002) continue;
        me.poolMesh = mesh;
        return { pos, rot: v.slice(4, 8), world: v.slice(0, 3), size: v[8] };
      }
    }
    return null;
  };
  /** Presses a place on the open pool with a ray. */
  me.ray = async (at, side = 'right') => {
    await me.aim(side, me.spot(at), side === 'right' ? [0.25, 1.25, -0.15] : [-0.25, 1.25, -0.15]);
    await me.frames(4);
    await me.press(side, 'trigger', 60);
    await me.frames(4);
  };
  /** Pokes a place on the open pool with a bare finger, and comes away. */
  me.poke = async (at, side = 'right') => {
    await me.touch(side, me.spot(at, 0.05));
    await me.frames(3);
    await me.touch(side, me.spot(at, 0.012), 5);
    await me.touch(side, me.spot(at, 0.09), 6);
  };
  /** Where the drop at the wrist is, in the room. */
  me.drop = (side = 'left') => {
    const i = abi.IN_HANDS + (side === 'left' ? 0 : abi.HAND_STRIDE), way = side === 'left' ? -1 : 1;
    const bare = me.raw[i] === abi.HAND_TRACKED_HAND;
    const o = me.raw.slice(i + (bare ? abi.HAND_JOINTS : abi.HAND_GRIP));
    const v = rotate(o.slice(3, 7), bare ? [0, -0.034, 0.045] : [way * 0.055, 0, 0.06]);
    const at = [o[0] + v[0], o[1] + v[1], o[2] + v[2]];
    const to = less(me.raw.slice(abi.IN_HEAD, abi.IN_HEAD + 3), at);
    const n = length(to);
    return { at: at.map((p, k) => p + to[k] / n * 0.012), to: to.map((p) => p / n) };
  };
  me.openByRay = async () => {
    await me.look('left');
    await me.aim('right', me.drop().at, [0.25, 1.3, -0.1]);
    await me.frames(6);
    await me.press('right', 'trigger', 60);
    await me.frames(4);
    me.ahead();
    await me.away('left');
    await me.frames(20);
  };
  me.openByFinger = async () => {
    await me.look('left');
    const off = (n) => me.drop().at.map((v, k) => v + me.drop().to[k] * n);
    await me.touch('right', off(0.06));
    await me.frames(3);
    await me.touch('right', off(0.0), 6);
    await me.touch('right', off(0.1), 6);
    me.ahead();
    await me.away('left');
    await me.frames(20);
  };
};

/** Gives a page that is in the headset already what `inside` does. */
export const prepare = (page) => page.evaluate(setUp, { abi: { ...abi }, FRONT });

/**
 * From a world to the hall, through a gate into the next, and back, by ☰ and the menu alone. Two worlds are
 * visited that way. The session must be the same one all along. `site` is where the site begins.
 */
export async function travel(page, site = '') {
  const seen = () => page.evaluate(() => [location.pathname, app.session === window.ridden, window.ended ?? false]);
  const arrive = async (name) => {
    await page.waitForFunction((path) => location.pathname === path && app.x && app.base.endsWith(path) && !app.menu.open, `${site}/demos/${name}/`, { timeout: 60_000 });
    await page.evaluate(() => me.frames(20));
    const [path, same, ended] = await seen();
    if (path !== `${site}/demos/${name}/` || !same || ended) throw new Error(`${name}: ${path}, the session is ${same ? 'the same' : 'another'}${ended ? ' and it ended' : ''}`);
  };
  const button = () => page.evaluate(() => me.press('left', 'menu', 60));
  const home = async (at) => {
    await button();
    if (!(await page.evaluate(() => me.isOpen()))) throw new Error('☰ opened nothing');
    await page.evaluate(async (at) => { await me.frames(40); me.ahead(); await me.ray(at); await me.frames(30); }, at);
    await page.evaluate((at) => me.ray(at), SPOTS.hall);
    await arrive('atrium');
  };
  await page.evaluate(() => { window.ridden = app.session; ridden.addEventListener('end', () => { window.ended = true; }); });
  // It was opened by itself, so there is no way back but the hall.
  await home(SPOTS.home);
  for (const [world, x] of [['crusher', -1.21], ['playground', 1.21]]) {
    await page.evaluate(async ({ x, HEAD }) => {
      headset.controllers.left.updateAxes('thumbstick', 0, -1);
      const from = app.x;
      for (let i = 0; i < 1500 && app.x === from; i++) {
        // First level with the gate, then into it. The world may have turned the person already.
        const [px, , pz] = app.x.input.slice(HEAD, HEAD + 3);
        const to = [x, Math.abs(px - x) > 0.25 ? 4.5 : 12];
        const f = (b) => { const d = me.rotate(b.slice(HEAD + 3, HEAD + 7), [0, 0, -1]); return Math.atan2(-d[0], -d[2]); };
        const yaw = Math.atan2(px - to[0], pz - to[1]) - f(Array.from(app.x.input)) + f(me.raw);
        headset.quaternion.set(0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2));
        await me.frame();
      }
      headset.controllers.left.updateAxes('thumbstick', 0, 0);
      headset.quaternion.set(0, 0, 0, 1);
    }, { x, HEAD: abi.IN_HEAD });
    await arrive(world);
    await home(SPOTS.home);
  }
}

/** Opens a page in the emulated headset and goes in. `hands` for bare hands. */
export async function inside(path, { hands = false, fov = 1.25, ...options } = {}) {
  const it = await open(path, { headset: true, ...options });
  const { page } = it;
  await page.addInitScript(person);
  await page.reload();
  await page.waitForFunction(() => document.querySelector('blood-xr').app?.frames > 5);
  it.enter = async () => {
    await page.evaluate(([hands, fov]) => { if (hands) headset.primaryInputMode = 'hand'; headset.fovy = fov; }, [hands, fov]);
    await page.getByRole('button', { name: 'Enter VR' }).click();
    await page.waitForFunction(() => document.querySelector('blood-xr').app?.session && document.querySelector('blood-xr').app.menu);
    await page.evaluate(setUp, { abi: { ...abi }, FRONT });
    await page.evaluate(async () => { await me.frames(10); await me.away('left'); await me.away('right'); });
  };
  it.choices = () => page.evaluate(() => JSON.parse(localStorage.getItem('bxr.choices') ?? 'null'));
  await it.enter();
  return it;
}
