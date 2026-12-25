// What does a world cost to draw? Plays it in an emulated headset on this computer's own GPU.
//
//   node tools/measure.mjs crusher                   draws, triangles, Blood's time and the GPU's
//   node tools/measure.mjs crusher --against DIR     the same scene in this checkout and in another, in turn
//   node tools/measure.mjs crusher --parts           what the frame is made of, by mesh and material
//   node tools/measure.mjs crusher --cost            what its dearest materials cost, by leaving each out
//   node tools/measure.mjs crusher --cost m12 s60    or these: m material, h mesh, s shade
//
//   --scene FILE    brings the world to its busiest and keeps it there. Without one it takes tools/scenes/<id>.mjs,
//                   and without that it stands where the player starts
//   --seconds N     how long each run is measured for (default 8)
//   --pairs N       how many times the two are run in turn (default 6 with --against, 4 with --cost)
//   --shot FILE     save what it looks like at the end
//   --json          print the numbers only
//
// Both checkouts need `node tools/build.mjs <id>` first. It is no headset: a number here only compares two builds.
//
// The GPU's clock and whatever else the computer does move these times more than most changes do. One run proves
// nothing, and nor does switching something off half way through a run. So whole runs take turns, what is compared is
// the median of each, and a pair with a run that something disturbed is run again, or named if that doesn't help.
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import * as abi from '../host/abi.js';
import { enter, visit } from '../tests/e2e/play-kit.mjs';
import { joinable, seeThrough } from './frame.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));

// ── Numbers ─────────────────────────────────────────────────────────────────────────────────────

/** The value that a share of a list lies below. 0 for an empty list. */
export function at(list, share) {
  if (!list.length) return 0;
  const sorted = [...list].sort((a, b) => a - b);
  const place = share * (sorted.length - 1);
  const low = Math.floor(place);
  return sorted[low] + (sorted[Math.min(low + 1, sorted.length - 1)] - sorted[low]) * (place - low);
}
export const median = (list) => at(list, 0.5);
const mean = (list) => (list.length ? list.reduce((a, b) => a + b, 0) / list.length : 0);

/**
 * What the frames of a run come to. `rows` are `[Blood's ms, draws, triangles, GPU ms]`. The GPU is timed in one frame
 * of eight and its number stands until the next, so a number that repeats counts once. Chrome's clock steps by 0.1 ms,
 * which makes a median of Blood's time say nothing; its mean does.
 */
export function sum(rows) {
  const gpu = rows.map((r) => r[3]).filter((ms, i, all) => ms > 0 && ms !== all[i - 1]);
  const col = (i) => rows.map((r) => r[i]);
  return {
    frames: rows.length,
    draws: Math.max(0, ...col(1)), triangles: Math.max(0, ...col(2)),
    usual: { draws: median(col(1)), triangles: median(col(2)) },
    bloodMs: { mean: mean(col(0)), p99: at(col(0), 0.99) },
    gpuMs: { median: median(gpu), p95: at(gpu, 0.95) },
  };
}

/** Why a run shouldn't be trusted, or null. `others` are the runs of the same thing. */
export function disturbed(run, others = []) {
  if (!run.gpuMs.median) return 'the GPU could not be timed';
  if (run.gpuMs.p95 > 2 * run.gpuMs.median) return `its slowest frames took ${(run.gpuMs.p95 / run.gpuMs.median).toFixed(1)} times the median`;
  const usual = median(others.map((r) => r.frames));
  if (run.frames < 0.7 * usual) return `it drew ${run.frames} frames where others drew ${Math.round(usual)}`;
  return null;
}

/**
 * Two builds that took turns: `[[before, after], …]` as GPU medians. `share` is how much more the second takes, by the
 * middle of the pairs, and `sure` says whether nearly all pairs agree about which one is dearer.
 * `agreed` is that all of them do, however few.
 */
export function judge(pairs) {
  const shares = pairs.map(([a, b]) => b / a - 1);
  const dearer = shares.filter((s) => s > 0).length;
  const against = Math.min(dearer, shares.length - dearer);
  return {
    before: median(pairs.map((p) => p[0])), after: median(pairs.map((p) => p[1])),
    share: median(shares), low: at(shares, 0.1), high: at(shares, 0.9),
    sure: shares.length >= 6 && against <= Math.floor(shares.length / 6), agreed: against === 0,
  };
}

// ── One run ─────────────────────────────────────────────────────────────────────────────────────

/** In the page: writes a row for every frame, and leaves out of it what `without` names. */
function listen({ abi, without }) {
  const { app } = window;
  const { x } = app;
  const frame = x.frame.bind(x);
  window.rows = [];
  x.frame = (...a) => {
    const from = performance.now();
    const back = frame(...a);
    const ms = performance.now() - from;
    if (without) {
      for (let i = 0; i < x.out[abi.OUT_DRAWS] * abi.DRAW_STRIDE; i += abi.DRAW_STRIDE) {
        const material = x.draws[i + abi.DRAW_MATERIAL];
        if (without.kind === 'm' ? material === without.id : without.kind === 'h' ? x.draws[i + abi.DRAW_MESH] === without.id
          : x.materials[material * abi.MATERIAL_STRIDE + abi.MAT_SHADE] === without.id) x.draws[i + abi.DRAW_COUNT] = 0;
      }
    }
    window.rows.push([ms, x.out[abi.OUT_DRAWS], x.out[abi.OUT_TRIANGLES], app.renderer?.stats?.gpuMs ?? 0]);
    return back;
  };
}

/** In the page: everything one frame draws, with the shapes of its meshes, as plain lists. */
function look(abi) {
  const { x } = window.app;
  const { e, h } = x;
  window.shapes ??= {};
  const views = [...x.input.subarray(abi.IN_VIEWS, abi.IN_VIEWS + abi.VIEW_STRIDE)];
  const draws = [];
  for (let i = 0; i < x.out[abi.OUT_DRAWS] * abi.DRAW_STRIDE; i += abi.DRAW_STRIDE) {
    const [mesh, material, first, count] = x.draws.subarray(i, i + 4);
    const m = x.materials.subarray(material * abi.MATERIAL_STRIDE, (material + 1) * abi.MATERIAL_STRIDE);
    draws.push({
      mesh, material, shade: m[abi.MAT_SHADE], flags: m[abi.MAT_FLAGS], color: [...m.subarray(abi.MAT_COLOR, abi.MAT_COLOR + 3)],
      instances: [...x.inst.subarray(first * abi.INSTANCE_STRIDE, (first + count) * abi.INSTANCE_STRIDE)],
    });
  }
  const shapes = {};
  for (const { mesh } of draws) {
    if (window.shapes[mesh]) continue;
    window.shapes[mesh] = true;
    e.bxr_mesh_info(h, mesh, x.at.scratch, abi.MESH_INFO_WORDS);
    const [vertices, indices] = new Uint32Array(e.memory.buffer, x.at.scratch, 2);
    const words = vertices * abi.VERTEX_STRIDE;
    // A model from a file is only in the renderer.
    if (!indices) { shapes[mesh] = { count: window.app.renderer.meshes?.[mesh]?.count ?? 0, points: [], indices: [] }; continue; }
    const v = e.blood_alloc(words * 4, 16) >>> 0;
    const n = e.blood_alloc(indices * 4, 16) >>> 0;
    e.bxr_copy_mesh(h, mesh, v, words, n, indices);
    const all = new Float32Array(e.memory.buffer, v, words);
    const points = [];
    for (let k = 0; k < words; k += abi.VERTEX_STRIDE) points.push(all[k], all[k + 1], all[k + 2]);
    shapes[mesh] = { count: indices, points, indices: [...new Uint32Array(e.memory.buffer, n, indices)] };
    e.blood_free(v, words * 4);
    e.blood_free(n, indices * 4);
  }
  // Room for the copies may have moved the world's memory, and this is what makes the host look for it again.
  x.command('{"op":"settled"}');
  return { draws, shapes, views };
}

const wait = (page, ms) => page.waitForTimeout(ms);

/**
 * Runs `id` once from the checkout at `from`, and returns what `sum` does with `errors`, and `looks` with three
 * frames a second apart when asked for them. `without` is `{ kind, id }`.
 */
export async function run(id, { from = root, scene = null, seconds = 8, without = null, looks = 0, shot = null } = {}) {
  const { page, errors, close, abi: theirs } = await visit(id, { headset: true, root: from });
  try {
    await enter(page);
    // Whatever still compiles would be in the first frames.
    await page.waitForFunction(() => !window.app.renderer.stats.compiling, null, { timeout: 20_000 }).catch(() => {});
    await page.evaluate(listen, { abi: { ...theirs }, without });
    const end = Date.now() + 1000 * seconds;
    if (scene) {
      const play = (await import(pathToFileURL(scene).href)).default;
      await play(page, {
        abi: theirs, wait: (ms) => wait(page, ms),
        ask: (name, args = {}) => page.evaluate(([name, args]) => window.ask(name, args), [name, args]),
        /** What came before was getting there, and isn't measured. */
        begin: () => page.evaluate(() => { window.rows.length = 0; }),
      });
    }
    await wait(page, Math.max(3000, end - Date.now()));
    const rows = await page.evaluate(() => window.rows);
    const seen = [];
    for (let i = 0; i < looks; i++) {
      if (i) await wait(page, 1000);
      seen.push(await page.evaluate(look, { ...theirs }));
    }
    if (shot) await page.screenshot({ path: shot });
    // The first ones still wait for what the scene has just made.
    return { ...sum(rows.slice(30)), errors, looks: seen };
  } finally {
    await close();
  }
}

// ── Saying it ───────────────────────────────────────────────────────────────────────────────────

const ms = (n) => `${n.toFixed(2)} ms`;
const percent = (n) => `${n >= 0 ? '+' : ''}${(n * 100).toFixed(1)}%`;
const round = (n) => Math.round(n).toLocaleString('en');
const shades = Object.fromEntries(Object.entries(abi).filter(([k]) => k.startsWith('SHADE_')).map(([k, v]) => [v, k.slice(6).toLowerCase()]));
const table = (head, rows) => {
  const wide = head.map((h, i) => Math.max(h.length, ...rows.map((r) => String(r[i]).length)));
  return [head, ...rows].map((r) => r.map((c, i) => (i < 2 ? String(c).padEnd(wide[i]) : String(c).padStart(wide[i]))).join('  ')).join('\n');
};

const line = (name, r) => `${name}: ${round(r.usual.draws)} draws (most ${round(r.draws)}), ${round(r.usual.triangles)} triangles (most ${round(r.triangles)}), `
  + `Blood ${ms(r.bloodMs.mean)} (p99 ${ms(r.bloodMs.p99)}), GPU ${ms(r.gpuMs.median)} (p95 ${ms(r.gpuMs.p95)}), ${r.frames} frames`;

/** What a frame is made of: `{ byMesh, byMaterial, joins, layers }`, from the looks of a run. */
export function parts(looks) {
  const [first] = looks;
  const shapes = Object.assign({}, ...looks.map((l) => l.shapes));
  const triangles = (d) => (d.instances.length / abi.INSTANCE_STRIDE) * (shapes[d.mesh].count / 3);
  const group = (key) => {
    const all = new Map();
    for (const d of first.draws) {
      const g = all.get(d[key]) ?? { id: d[key], shade: d.shade, color: d.color, draws: 0, instances: 0, triangles: 0 };
      g.draws += 1;
      g.instances += d.instances.length / abi.INSTANCE_STRIDE;
      g.triangles += triangles(d);
      all.set(d[key], g);
    }
    return [...all.values()].sort((a, b) => b.triangles - a.triangles);
  };
  return { byMesh: group('mesh'), byMaterial: group('material'), joins: joinable(looks, shapes), layers: seeThrough(first, shapes) };
}

function tellParts({ byMesh, byMaterial, joins, layers }, most = 20) {
  const total = byMesh.reduce((n, g) => n + g.triangles, 0);
  const rest = (list) => (list.length > most ? `\nand ${list.length - most} more` : '');
  const share = (n) => `${((100 * n) / total).toFixed(0)}%`;
  const area = new Map(layers.byMaterial.map((l) => [l.material, l.layers]));
  // Few triangles can cover much, so what is see-through is listed wherever it comes.
  const materials = byMaterial.filter((g, i) => i < most || area.get(g.id) > 0.005);
  console.log(`\nBy mesh:\n${table(['mesh', '', 'pieces', 'triangles', 'share'], byMesh.slice(0, most).map((g) => [`h${g.id}`, '', g.instances, round(g.triangles), share(g.triangles)]))}${rest(byMesh)}`);
  console.log(`\nBy material:\n${table(['material', 'shade', 'draws', 'pieces', 'triangles', 'share', 'see-through'], materials.map((g) => [`m${g.id}`, shades[g.shade] ?? `s${g.shade}`, g.draws, g.instances, round(g.triangles), share(g.triangles), area.has(g.id) ? `${(area.get(g.id) * 100).toFixed(1)}%` : '']))}${byMaterial.length > materials.length ? `\nand ${byMaterial.length - materials.length} more` : ''}`);
  console.log(`\nWhat is see-through covers ${(layers.total * 100).toFixed(0)}% of the picture, counted once for each layer that isn't behind something solid, and at its worst place ${layers.most} lie over each other.`);
  console.log(joins.saved ? `\n${joins.draws} draws are small, solid and stayed where they were. Joined into one mesh for each material they would be ${joins.draws - joins.saved}: ${joins.byMaterial.map((j) => `${j.meshes.length} with m${j.material}`).join(', ')}.` : '\nNothing small, solid and still is left to join.');
}

async function compare(sides, pairs, options) {
  const runs = [[], []];
  const pair = async (i, note) => {
    // Turn and turn about, so that a computer that slows down on the way doesn't favour one of them.
    for (const k of i % 2 ? [1, 0] : [0, 1]) runs[k][i] = await run(options.id, { ...options, ...sides[k] });
    if (!options.quiet) console.log(`  pair ${i + 1}${note}: ${sides.map((s, k) => `${s.name} ${ms(runs[k][i].gpuMs.median)}`).join(', ')}`);
  };
  for (let i = 0; i < pairs; i++) await pair(i, '');
  const odd = [...Array(pairs).keys()].filter((i) => runs.some((list) => disturbed(list[i], list)));
  // When most were disturbed the computer is busy, and more runs would fare no better.
  if (odd.length <= pairs / 2) for (const i of odd) await pair(i, ' again');
  const trouble = runs.flatMap((list, k) => list.map((r, i) => [r, `pair ${i + 1}, ${sides[k].name}: ${disturbed(r, list)}`]).filter(([r]) => disturbed(r, list)).map(([, said]) => said));
  const middle = (list, of) => median(list.map(of));
  return {
    ...judge(runs[0].map((r, i) => [r.gpuMs.median, runs[1][i].gpuMs.median])), trouble,
    sides: sides.map((s, k) => ({
      name: s.name, gpuMs: middle(runs[k], (r) => r.gpuMs.median), bloodMs: middle(runs[k], (r) => r.bloodMs.mean),
      draws: middle(runs[k], (r) => r.usual.draws), triangles: middle(runs[k], (r) => r.usual.triangles), errors: runs[k].flatMap((r) => r.errors),
    })),
  };
}

const says = (r) => `${percent(r.share)} GPU time, from ${percent(r.low)} to ${percent(r.high)} in the pairs${r.sure ? '' : ': within the noise'}`;

async function main() {
  const { values: v, positionals: [id, ...named] } = parseArgs({
    allowPositionals: true,
    options: {
      against: { type: 'string' }, parts: { type: 'boolean' }, cost: { type: 'boolean' }, scene: { type: 'string' }, seconds: { type: 'string', default: '8' },
      pairs: { type: 'string' }, shot: { type: 'string' }, json: { type: 'boolean' }, root: { type: 'string', default: root },
    },
  });
  if (!id || (named.length > 0 && !(v.cost && named.every((n) => /^[msh]\d+$/.test(n))))) {
    console.error('usage: node tools/measure.mjs <experience> [--against DIR | --parts | --cost [m12 h3 s60 …]] [--scene FILE] [--seconds N] [--pairs N]');
    process.exit(2);
  }
  const from = resolve(v.root);
  for (const place of [from, ...(v.against ? [resolve(v.against)] : [])]) {
    if (existsSync(`${place}/dist/${id}.wasm`)) continue;
    console.error(`${place} has no dist/${id}.wasm. Build it there first: node tools/build.mjs ${id}`);
    process.exit(2);
  }
  const usual = `${root}/tools/scenes/${id}.mjs`;
  const options = { id, from, scene: v.scene ? resolve(v.scene) : existsSync(usual) ? usual : null, seconds: Number(v.seconds), quiet: v.json };
  const tell = (value, said) => { if (v.json) console.log(JSON.stringify(value)); else said(); };
  const warn = (list) => list.forEach((said) => console.warn(`! ${said}`));
  const pairs = Number(v.pairs ?? (v.against ? 6 : 4));

  if (v.against) {
    const r = await compare([{ name: 'there', from: resolve(v.against) }, { name: 'here', from }], pairs, options);
    tell(r, () => {
      console.log(`\n${table(['', '', 'GPU', 'Blood', 'draws', 'triangles'], r.sides.map((s) => [s.name, '', ms(s.gpuMs), ms(s.bloodMs), round(s.draws), round(s.triangles)]))}\n\nHere against there: ${says(r)}.`);
      warn([...r.trouble, ...r.sides.flatMap((s) => [...new Set(s.errors)].map((e) => `${s.name}: ${e}`)), ...(pairs < 6 ? ['Fewer than six pairs: no claim can rest on this.'] : [])]);
    });
    return;
  }

  const r = await run(id, { ...options, looks: v.parts || v.cost ? 3 : 0, shot: v.shot && resolve(v.shot) });
  const { looks, ...numbers } = r;
  const made = looks.length ? parts(looks) : null;
  const odd = disturbed(r);
  tell({ id, scene: options.scene ? 'busy' : 'standing', ...numbers, ...(made && { parts: made }) }, () => {
    console.log(line(`${id}, ${options.scene ? 'its scene' : 'standing'}`, r));
    if (made) tellParts(made);
    warn([...(odd ? [`Something disturbed this run: ${odd}.`] : []), ...r.errors]);
  });
  if (!v.cost) return;

  // What covers the picture and what has many triangles are the two ways to be dear.
  const heavy = [...made.byMaterial.slice(0, 4).map((g) => g.id), ...made.layers.byMaterial.slice(0, 3).map((l) => l.material)];
  const names = named.length ? named : [...new Set(heavy)].slice(0, 6).map((m) => `m${m}`);
  for (const name of names) {
    const cost = await compare([{ name: 'whole' }, { name: `without ${name}`, without: { kind: name[0], id: Number(name.slice(1)) } }], pairs, { ...options, quiet: true });
    // Drawing less can't take longer, so where it seems to, that is noise too.
    tell({ name, ...cost }, () => { console.log(`\nWithout ${name}: ${says({ ...cost, sure: cost.agreed && cost.share < 0 })}, ${ms(cost.before)} to ${ms(cost.after)}`); warn(cost.trouble); });
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
