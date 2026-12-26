// How loud is each sound where the player's ears are? Plays a world in an emulated headset and does the sums.
//
//   node tools/loudness.mjs graveshift
//   --scene FILE    what happens meanwhile. Without one it takes tools/scenes/<id>.mjs
//   --seconds N     how long to listen for (default 12)
//   --json          print the numbers only
//
// A sound gets quieter with distance, so what is right for a hand can't be heard across a street, and nobody notices
// that at a desk. The level of a sound is what it measures by itself (LUFS over its loudest 200 ms), with the gain it
// was asked for and what the distance takes off, as host/audio/mixer.js has it. The room's echo, the music and the
// limiter are left out, and so is which way the head is turned. About 10 dB less sounds half as loud.
import { existsSync, globSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import * as abi from '../host/abi.js';
import { enter, visit } from '../tests/e2e/play-kit.mjs';
import { at, median } from './measure.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));

/** So far below the loudest sound that it is lost whenever that one is heard. */
const LOST = 24;
/** Quieter than this and it is lost in the noise of a room. */
const FAINT = -48;

const dB = (gain) => 20 * Math.log10(Math.max(gain, 1e-6));

/**
 * How many dB a sound loses on the way to an ear. `place` and `ear` are `[x, y, z]`; a sound without a place, whose
 * x isn't a number, is inside the head. Within `carries` metres it loses nothing. 0 is an older world that says nothing.
 */
export function falls(place, ear, carries = 1) {
  if (Number.isNaN(place[0])) return 0;
  const near = carries > 0 && carries < Infinity ? carries : 1;
  return dB(Math.max(Math.hypot(...place.map((v, i) => v - ear[i])), near) / near);
}

/**
 * What was heard, the loudest first. `heard` has a row for each sound that was started, `{ id, gain, place, ear, carries }`, and
 * `known` what each sound measures and is called, `{ id: { level, name } }`.
 */
export function levels(heard, known) {
  const by = new Map();
  // A world may choose silence for an action with sound 0.
  for (const h of heard) if (h.id !== 0) by.set(h.id, [...(by.get(h.id) ?? []), h]);
  const list = [...by].map(([id, all]) => {
    const { level = NaN, name = `sound ${id}` } = known[id] ?? {};
    // The host turns nothing up more than four times.
    const there = all.map((h) => level + dB(Math.min(h.gain, 4)) - falls(h.place, h.ear, h.carries));
    const far = all.map((h) => (Number.isNaN(h.place[0]) ? 0 : Math.hypot(...h.place.map((v, i) => v - h.ear[i]))));
    return { id, name, times: all.length, itself: level, level: median(there), quietest: at(there, 0), loudest: at(there, 1), nearest: Math.min(...far), farthest: Math.max(...far), carries: Math.max(...all.map((h) => h.carries || 1)) };
  }).sort((a, b) => b.level - a.level);
  const top = list.find((s) => !Number.isNaN(s.level))?.level;
  return list.map((s) => ({
    ...s,
    warning: Number.isNaN(s.level) ? 'its file could not be read' : s.level < FAINT ? 'hardly to be heard' : top - s.level > LOST ? `${(top - s.level).toFixed(0)} dB under the loudest` : '',
  }));
}

/** The constants of the world's and the engine's Blood files that hold a sound as text, by that text. */
function constants(id) {
  const names = new Map();
  for (const file of globSync([`demos/${id}/*.blood`, 'engine/*/*.blood'], { cwd: root })) {
    for (const [, name, text] of readFileSync(join(root, file), 'utf8').matchAll(/const (\w+): str = "(data:audio[^"]+)"/g)) names.set(text, name.toLowerCase());
  }
  return names;
}

/** In the page: writes down every sound that is started, with where the head is. */
function listen(abi) {
  const { x } = window.app;
  const frame = x.frame.bind(x);
  window.heard = [];
  x.frame = (...a) => {
    const back = frame(...a);
    for (let i = 0; i < x.out[abi.OUT_EVENTS]; i++) {
      const k = i * abi.EVENT_STRIDE;
      if (x.events[k] !== abi.EVENT_SOUND || x.events[k + 1] === 0) continue;
      const f = x.eventFloats;
      window.heard.push([x.events[k + 1], f[k + 2], f[k + 4], f[k + 5], f[k + 6], f[k + 7], x.input[abi.IN_HEAD], x.input[abi.IN_HEAD + 1], x.input[abi.IN_HEAD + 2]].map((v) => (Number.isNaN(v) ? null : v)));
    }
    return back;
  };
}

/** In the page: how loud each of `ids` is by itself, and the address of those that come from a file. */
async function weigh([ids, abi]) {
  const [{ loudness, RATE }, { SOUNDS, VARIATIONS, synthesize }] = await Promise.all([import('/host/audio/dsp.js'), import('/host/audio/sounds.js')]);
  const { app } = window;
  const found = {};
  for (const id of ids) {
    if (SOUNDS.includes(id)) {
      let sum = 0;
      for (let v = 0; v < VARIATIONS; v++) sum += loudness(synthesize(id, v)) / VARIATIONS;
      found[id] = { level: sum };
      continue;
    }
    const url = app.x.loads.get(`${abi.LOAD_SOUND} ${id}`);
    try {
      const bytes = await (await fetch(new URL(url, app.base))).arrayBuffer();
      const buffer = await new OfflineAudioContext(1, 1, RATE).decodeAudioData(bytes);
      found[id] = { url, level: loudness(buffer.getChannelData(0)) };
    } catch { found[id] = { url }; }
  }
  return found;
}

/** Plays `id` and returns what `levels` makes of it. */
export async function hear(id, { scene = null, seconds = 12 } = {}) {
  const { page, close } = await visit(id, { headset: true });
  try {
    await page.evaluate(listen, { ...abi });
    await enter(page);
    const end = Date.now() + 1000 * seconds;
    if (scene) {
      const play = (await import(pathToFileURL(scene).href)).default;
      await page.evaluate(() => { window.rows = []; });
      await play(page, { abi, wait: (ms) => page.waitForTimeout(ms), ask: (name, args = {}) => page.evaluate(([name, args]) => window.ask(name, args), [name, args]), begin: async () => {} });
    }
    await page.waitForTimeout(Math.max(2000, end - Date.now()));
    const heard = (await page.evaluate(() => window.heard)).map((r) => r.map((v) => v ?? NaN))
      .map(([sound, gain, x, y, z, carries, ...ear]) => ({ id: sound, gain, place: [x, y, z], ear, carries }));
    const known = await page.evaluate(weigh, [[...new Set(heard.map((h) => h.id))], { ...abi }]);
    const built = Object.fromEntries(Object.entries(abi).filter(([k]) => k.startsWith('SND_') && k !== 'SND_USER').map(([k, v]) => [v, k.slice(4).toLowerCase()]));
    const text = constants(id);
    for (const [sound, it] of Object.entries(known)) it.name = built[sound] ?? text.get(it.url) ?? it.url?.split('/').pop().slice(0, 40) ?? `sound ${sound}`;
    return levels(heard, known);
  } finally {
    await close();
  }
}

async function main() {
  const { values: v, positionals: [id] } = parseArgs({ allowPositionals: true, options: { scene: { type: 'string' }, seconds: { type: 'string', default: '12' }, json: { type: 'boolean' } } });
  if (!id) {
    console.error('usage: node tools/loudness.mjs <experience> [--scene FILE] [--seconds N] [--json]');
    process.exit(2);
  }
  const usual = join(root, 'tools/scenes', `${id}.mjs`);
  const list = await hear(id, { scene: v.scene ? resolve(v.scene) : existsSync(usual) ? usual : null, seconds: Number(v.seconds) });
  if (v.json) { console.log(JSON.stringify(list)); return; }
  if (!list.length) { console.log('Nothing was heard.'); return; }
  const wide = Math.max(...list.map((s) => s.name.length), 5);
  console.log(`${'sound'.padEnd(wide)}  at the ear  from  to    by itself  times  metres      carries`);
  for (const s of list) {
    const metres = s.farthest === 0 ? 'in the head' : `${s.nearest.toFixed(1)}-${s.farthest.toFixed(1)}`;
    const n = (value, room) => value.toFixed(0).padStart(room);
    console.log(`${s.name.padEnd(wide)}  ${n(s.level, 10)}${n(s.quietest, 6)}${n(s.loudest, 5)}${n(s.itself, 11)}${String(s.times).padStart(7)}  ${metres.padEnd(11)}${n(s.carries, 7)}${s.warning ? `  ! ${s.warning}` : ''}`);
  }
  console.log('\nIn dB (LUFS). Music, echo and the limiter are left out.');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
