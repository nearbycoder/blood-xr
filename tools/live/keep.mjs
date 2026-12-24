// Keeps a model that was made in a running world: in the code of the experience, for everyone who
// opens it, or in the person's own library on this computer, to be made again in any world.
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { readyParts, wholeThings } from './models.mjs';

export class KeepFault extends Error {}

const NAME = /^[\p{L}\p{N}][\p{L}\p{N} _-]{0,39}$/u;
const MAX_BYTES = 200_000;
/** Fields whose words are names of other things than looks. */
const NOT_LOOKS = new Set(['use', 'on', 'part', 'name', 'from', 'view', 'axis', 'moves', 'mirror', 'about']);

/** The person's own models, a file for each. */
export class Library {
  #folder;

  constructor(home) { this.#folder = join(home, 'models'); }

  #file(name) { return join(this.#folder, `${name.toLowerCase().replaceAll(' ', '-')}.json`); }

  /** `{ name, about }` of each, and `web` if an agent that had read the web wrote what it is about. */
  list() {
    if (!existsSync(this.#folder)) return [];
    return readdirSync(this.#folder).filter((f) => f.endsWith('.json')).sort().flatMap((f) => {
      try { const { name, about, web } = JSON.parse(readFileSync(join(this.#folder, f), 'utf8')); return NAME.test(name) ? [{ name, about: String(about ?? '').slice(0, 200), ...(web && { web }) }] : []; } catch { return []; }
    });
  }

  /** The description kept under a name, or null. */
  get(name) {
    if (typeof name !== 'string' || !NAME.test(name)) return null;
    try { return JSON.parse(readFileSync(this.#file(name), 'utf8')).model ?? null; } catch { return null; }
  }

  keep(name, about, model, web = false) {
    if (!NAME.test(name)) throw new KeepFault('A name in the library is up to 40 letters, digits, spaces and hyphens.');
    if ([...readyParts(), ...wholeThings()].includes(name.toLowerCase())) throw new KeepFault(`"${name}" is already in the engine's own library. Give it another name with "as".`);
    const text = JSON.stringify({ name, about, ...(web && { web }), model }, null, 1);
    if (text.length > MAX_BYTES) throw new KeepFault('That model is too large to keep.');
    const again = this.get(name) !== null;
    mkdirSync(this.#folder, { recursive: true });
    writeFileSync(this.#file(name), text);
    return again;
  }

  /** A `model` operation with what it takes from this library written out, because the engine knows only its own. */
  expand(op) {
    if (op?.op !== 'model' && op?.op !== 'draft') return op;
    const out = { ...op }, like = this.get(op.like);
    if (like) out.like = like;
    const define = {}, looks = {};
    for (const name of used([op.parts, op.change])) {
      const model = op.define?.[name] ? null : this.get(name);
      if (!model) continue;
      // Its looks go by its own name, so that they and those of the model it joins stay apart.
      const own = new Map(Object.keys(model.looks ?? {}).map((k) => [k, `${name} ${k}`]));
      for (const [k, to] of own) looks[to] = model.looks[k];
      for (const [k, v] of Object.entries(model.define ?? {})) define[k] = renamed(v, own);
      define[name] = { parts: renamed(model.parts, own) };
    }
    if (Object.keys(define).length) Object.assign(out, { define: { ...define, ...op.define }, looks: { ...looks, ...op.looks } });
    return out;
  }
}

function used(v, into = new Set()) {
  if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { if (k === 'use' && typeof x === 'string') into.add(x); else used(x, into); }
  return into;
}

function renamed(v, own, key) {
  if (typeof v === 'string') return NOT_LOOKS.has(key) ? v : own.get(v) ?? v;
  if (Array.isArray(v)) return v.map((x) => renamed(x, own, key));
  return v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, renamed(x, own, k)])) : v;
}

// ── In the code ────────────────────────────────────────────────────────────────────────────────

export const noModels = (namespace) => `/// Models kept from the running world. \`model_keep\` writes one here, or writes it again; the text of
/// each is what \`world_edit\` takes, so it can also be changed by hand. docs/MODELS.md has the language.
namespace ${namespace}

pub fn kept_models(mut w: bxr.World) {
}
`;
const number = (n) => { const s = String(Number(n.toFixed(5))); return /[.e]/.test(s) ? s : `${s}.0`; };
const vector = (v) => `math.Vec3.new(${v.map(number).join(', ')})`;

/** The text of models.blood with this model in it, in place of an earlier one of its name. */
export function withModel(text, namespace, { name, model, position, rotation = [0, 0, 0], scale = [1, 1, 1] }) {
  const before = text ?? noModels(namespace);
  const { parts, ...rest } = model;
  const each = Object.entries(parts).map(([k, v]) => `  ${JSON.stringify(k)}: ${JSON.stringify(v)}`).join(',\n');
  const json = `${JSON.stringify({ name, ...rest }).slice(0, -1)}, "parts": {\n${each}\n}}`;
  if (json.includes('"###')) throw new KeepFault('A colour in this model is written with too many #.');
  const [x, y, z] = rotation.map((d) => (d * Math.PI) / 180);
  const mark = `    // ${JSON.stringify(name)}\n`;
  const same = scale.every((s) => s === scale[0]);
  const block = `${mark}    let kept = bxr.model.place(mut w, r###"${json}"###, ${vector(position)}, math.Quat.from_euler(.Yxz, ${[y, x, z].map(number).join(', ')}), ${same ? number(scale[0]) : '1.0'})\n${same ? '' : `    w.set_scale(kept.root, ${vector(scale)})\n`}    // end\n`;
  const at = before.indexOf(mark);
  if (at >= 0) {
    const end = before.indexOf('    // end\n', at);
    if (end < 0) throw new KeepFault(`models.blood was changed by hand around "${name}", so it can't be written again there. Change it with source_write.`);
    return before.slice(0, at) + block + before.slice(end + '    // end\n'.length);
  }
  const last = before.lastIndexOf('}');
  if (last < 0 || !before.includes('fn kept_models(')) throw new KeepFault('models.blood has no function "kept_models" to add this to.');
  return before.slice(0, last) + block + before.slice(last);
}

/** What else has to change once, by file: the call after \`setup\`, and the package that makes models. `read(path)` gives a file. */
export function onceMore(read) {
  const changes = {};
  const exports = read('exports.blood');
  if (!exports.includes('kept_models(')) {
    const next = exports.replace(/^( *)let game = setup\(mut world\)\n/m, (line, space) => `${line}${space}kept_models(mut world)\n`);
    if (next === exports) throw new KeepFault('exports.blood does not set the world up in the usual way, so call kept_models(mut w) from the setup of the experience yourself, with source_write.');
    changes['exports.blood'] = next;
  }
  const pack = read('package.blood');
  if (!/name: "bxr\.model"/.test(pack)) {
    const next = pack.replace(/^( *)Dep \{ name: "bxr", source: \.Path \{ path: "([^"]*)\/world" \} \},?\n/m, (line, space, path) => `${line}${space}Dep { name: "bxr.model", source: .Path { path: "${path}/model" } }\n`);
    if (next === pack) throw new KeepFault('package.blood has no line for the package "bxr" to put "bxr.model" after. Add it there with source_write.');
    changes['package.blood'] = next;
  }
  return changes;
}

export const namespaceOf = (exports) => /^namespace ([\w.]+)$/m.exec(exports)?.[1];
