// What an agent is told along with the person's words, so that it can act at once instead of looking
// around first: what the thing they point at is, what is in the world, and where that is in the code.
// Each question it doesn't have to ask is a second or two that the person doesn't stand waiting.
import { join } from 'node:path';
import { folderOf } from '../build.mjs';
import { UNREAD } from './foreign.mjs';
import { listFiles, readSource } from './files.mjs';

/** A world whose code is no longer than this is sent whole; it costs less than one more question. */
const WHOLE = 14_000;
/** Of a bigger one: a map of everything, and the few functions that look like what they mean. */
const MAX_MAP = 9000, MAX_FOUND = 7000, FOUND = 4;
const MAX_WORLD = 7000;

// Said about anything, so they find nothing.
const COMMON = new Set(('the and this that these those here there with from into onto make makes made put set get give turn want wants would could should can please all any one ones little '
  + 'bit more less very just now then them they its his her out off over under like look looks some thing things world change colour color bigger smaller big small add new let').split(' '));

/** `ring's cubes` and `cube_ring` have words in common. */
function words(text) {
  const found = String(text).replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().match(/[a-z]{3,}/g) ?? [];
  return found.map((w) => (w.length > 4 ? w.replace(/(ing|er|es|ed|s)$/, '') : w.replace(/s$/, ''))).filter((w) => w.length > 2 && !COMMON.has(w));
}

/** The experience's own Blood files. What every experience has in common and the tests say nothing about it. */
export function sources(folder) {
  return listFiles(folder)
    .filter(({ path }) => path.endsWith('.blood') && !/(^|\/)(exports|package)\.blood$|_tests?\.blood$/.test(path))
    .map(({ path }) => ({ path, text: readSource(folder, path) }));
}

/** Each function, type and constant at the top of a file, with the comment above it. */
function pieces({ path, text }) {
  const lines = text.split('\n'), out = [];
  let start = 0;
  for (let i = 0; i < lines.length; i++) {
    if (!/^(pub |priv |@)?.*\b(fn|struct|enum|const|let|test)\b/.test(lines[i]) || /^[\s/]/.test(lines[i])) continue;
    let end = i;
    while (end < lines.length - 1 && !(/^[})\]]/.test(lines[end])) && !(end === i && !/[{([,]\s*$/.test(lines[i]))) end++;
    let top = i;
    while (top > start && /^(\/\/|@)/.test(lines[top - 1])) top--;
    out.push({ path, line: top + 1, head: lines[i].replace(/\s*\{\s*$/, ''), text: lines.slice(top, end + 1).join('\n') });
    start = i = end;
  }
  return out;
}

/** What each file is for and what is in it, by line. */
function map(files) {
  const all = files.map((f) => ({ about: /^\/\/+ ?(.*)/.exec(f.text)?.[1] ?? '', f, parts: pieces(f) }));
  const write = (deep) => all.map(({ about, f, parts }) => [`${f.path}: ${about}`, ...parts.filter((p) => deep || p.head.startsWith('pub ')).map((p) => `  ${p.line}: ${p.head.slice(0, 120)}`)].join('\n')).join('\n');
  const full = write(true);
  return full.length <= MAX_MAP ? full : write(false).slice(0, MAX_MAP);
}

/** The pieces of code that share the rarest words with what was said and pointed at. */
export function find(files, text) {
  const all = files.flatMap(pieces).map((p) => ({ ...p, in: new Set(words(p.text)), top: new Set(words(p.head)) }));
  const wanted = [...new Set(words(text))].map((w) => ({ w, n: all.filter((p) => p.in.has(w)).length })).filter(({ n }) => n > 0 && n <= Math.max(3, all.length / 4));
  const scored = all.map((p) => ({ p, score: wanted.reduce((sum, { w, n }) => sum + (p.in.has(w) ? (p.top.has(w) ? 2 : 1) * Math.log(1 + all.length / n) : 0), 0) }));
  const best = scored.filter((s) => s.score > 0).sort((a, b) => b.score - a.score).slice(0, FOUND);
  let room = MAX_FOUND;
  return best.map(({ p }) => p).filter((p) => (room -= p.text.length) >= 0);
}

/** `value` without its longest lists' ends, until it fits. */
function fit(value, limit) {
  const v = { ...value };
  for (const key of ['unnamed', 'meshes', 'materials', 'named']) {
    while (Array.isArray(v[key]) && v[key].length > 6 && JSON.stringify(v).length > limit) {
      v[key] = v[key].slice(0, Math.ceil(v[key].length / 2));
      v.cut_short = 'world_describe has the rest';
    }
  }
  return v;
}

/** The size in metres of each thing pointed at, which is what a hat for it needs, and how many share its looks. */
function measured(pointing, meshes, materials) {
  if (!pointing) return pointing;
  const out = { ...pointing };
  for (const [key, hit] of Object.entries(out)) {
    if (!hit || typeof hit !== 'object' || !hit.id || !hit.scale) continue;
    const size = meshes.get(hit.mesh)?.size, sharing = materials.get(hit.material)?.used_by;
    out[key] = { ...hit, ...(size ? { size: size.map((s, i) => Number((s * hit.scale[i]).toFixed(3))) } : {}), ...(sharing > 1 ? { same_material: sharing } : {}) };
  }
  return out;
}

/** Remembers what this conversation has been told, and says only what is new. */
export class Context {
  #bridge; #world = ''; #code = new Map();

  constructor(bridge) { this.#bridge = bridge; }

  /** For a conversation that starts, or one that may have forgotten. */
  /** The tools of the world that was told about last. */
  tools = [];

  forget() { this.#world = ''; this.#code.clear(); }

  /**
   * What goes with one thing the person said: `pointing` filled in, `world` if it hasn't been told
   * or is another one now, and `code`, text for the agent; from `place`, `{ root, experience }`, if it works in a copy. Any of it may be missing; the agent has tools for the rest.
   * `web` is whether it has read the web, and may read what another that did wrote.
   */
  async about(m, peer, { web = false, place = null } = {}) {
    const { pointing, pointing_at_start: before } = m;
    const out = { pointing, pointing_at_start: before };
    const ask = async (op) => {
      const { reply } = await this.#bridge.ask(peer, 'command', { request: { op } }, 1500);
      if (!reply?.ok) throw new Error('no answer');
      const { ok, units, undo_left, ...rest } = reply;
      return rest;
    };
    let names = '';
    try {
      const [world, { tools }] = await Promise.all([ask('describe'), ask('tools')]);
      this.tools = tools;
      const by = (list, key) => new Map((list ?? []).map((v) => [v[key], v]));
      const meshes = by(world.meshes, 'mesh'), materials = by(world.materials, 'material');
      out.pointing = measured(pointing, meshes, materials);
      out.pointing_at_start = measured(before, meshes, materials);
      // What moves or was just made isn't news. Another page, other code or another set of things is.
      const told = (k) => (!web && peer.world.web?.includes(k) ? UNREAD : peer.world[k]);
      const own = peer.world && { name: told('name'), ...(peer.world.about && { about: told('about') }), starts_from: this.#bridge.own.from(peer.experience), ...(this.#bridge.own.of(peer.world.id) && { has_its_own_code: true }) };
      const models = this.#bridge.library?.list().map((m) => m.name) ?? [];
      const is = JSON.stringify([models, peer.experience, peer.name, this.#bridge.lastBuild?.at ?? '', tools, peer.world?.id, own]);
      if (is !== this.#world) out.world = fit({ ...(own && { their_own_world: own }), ...world, tools, ...(models.length ? { their_own_models: models } : {}) }, MAX_WORLD);
      this.#world = is;
      const at = [pointing, before].flatMap((p) => Object.values(p ?? {})).filter((h) => h?.id && h.id === pointing?.best);
      names = at.map((h) => [h.name, h.mesh, h.material].filter((n) => n && !/^(mesh|material):\d+$/.test(n)).join(' ')).join(' ');
    } catch { /* A page that is busy or stopped. The words are enough to begin with. */ }
    try { out.code = this.#where(place?.root ?? this.#bridge.root, place?.experience ?? this.#bridge.codeOf(peer), `${m.text} ${names}`); } catch { /* No such folder here: the page runs something else. */ }
    return out;
  }

  #where(root, name, text) {
    // The page says what it runs, and "../.." is a folder too.
    if (!/^[a-z0-9][a-z0-9_-]*$/i.test(name)) throw new Error('no such world');
    const at = folderOf(name, root), files = sources(join(root, at));
    const total = files.reduce((n, f) => n + f.text.length, 0);
    const whole = total <= WHOLE;
    const parts = [];
    const tell = (key, body, title) => {
      if (this.#code.get(key) === body) return;
      this.#code.set(key, body);
      parts.push(`${title}\n${body}`);
    };
    if (whole) for (const f of files) tell(`${name}/${f.path}`, f.text, `${at}/${f.path}, all of it as it is now:`);
    else {
      tell(`${name}/`, map(files), `The code of this world, in ${at}. Each file with what it is for, and the line where each thing begins:`);
      for (const p of find(files, text)) tell(`${name}/${p.path}:${p.head}`, p.text, `Perhaps what they mean, ${at}/${p.path} from line ${p.line}:`);
    }
    return parts.join('\n\n');
  }

  /** What the agent wrote itself needn't be told to it again. */
  wrote(name, path, text) { if (this.#code.has(`${name}/${path}`)) this.#code.set(`${name}/${path}`, text); }
}
