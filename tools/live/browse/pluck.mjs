// What becomes of something taken out of a web page: a solid thing at once, and a better one later. Each
// stage writes a file and says so; the page puts it where the last one was.
//
// Everything is in ~/.blood-xr/live/plucked/<id>, on this computer only. A world that was saved with a
// plucked thing in it asks for the same files again, so they are kept until the person deletes them.
import { copyFileSync, mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Cutter } from './cutout.mjs';
import { unpack } from './glb.mjs';

const FILE = 0x46525842, RELIEF = 1;

/** What the recogniser says of nearly everything, so none of it is a name. */
const VAGUE = /^(machine|vehicle|land|outdoor|people|adult|child|art|illustrations?|structure|wood_processed|material|textile|sky|blue_sky|cloudy|cord|plant|animal|mammal|food|drawing|document|screenshot|printed_page|text|toy|automobile|interior_room|conveyance|consumer_electronics|decoration|grass|night_sky)$/;

/** A short plain name: what the person looked for, or else what the recogniser sees. Never the page's words. */
export function nameOf(called, labels = []) {
  const asked = String(called ?? '').toLowerCase().replace(/[^\p{L}\p{N} -]/gu, '').trim();
  if (asked && asked.length <= 30 && asked.split(/\s+/).length <= 3 && !/^https?:|\w\.\w/.test(called)) return asked;
  return labels.find((l) => !VAGUE.test(l))?.replaceAll('_', ' ') ?? 'picture';
}

/** What says nothing about the thing itself in the name of a model's file. */
const EMPTY = /^(glb|gltf|the|and|for|with|from|free|download|downloads|models?|scenes?|mesh|meshes|assets?|objects?|files?|untitled|unnamed|default|export|exported|final|new|copy|test|sample|low|high|poly|lowpoly|highpoly|lod|draco|quantized|embedded|binary|meshopt|textured?|pbr|web|viewer|index|main|raw)$/;

/**
 * A name for a model out of its file's name, or else out of the link or the page. All of that is a stranger's
 * text, and an agent reads the names of things. So it is at most two words of nothing but letters: enough
 * to call a thing by, and too little to tell anybody what to do.
 */
export function modelName({ sources = [], label = '', title = '' }) {
  const files = sources.map((url) => { try { return decodeURIComponent(new URL(url).pathname.split('/').pop()).replace(/\.gl(b|tf)$/i, ''); } catch { return ''; } });
  for (const text of [files[0], label, title]) {
    const words = String(text ?? '').slice(0, 200).replace(/(\p{Ll})(?=\p{Lu})/gu, '$1 ').toLowerCase().match(/\p{L}+/gu) ?? [];
    const told = words.filter((w) => w.length > 2 && w.length < 15 && !EMPTY.test(w)).slice(0, 2);
    if (told.length) return told.join(' ');
  }
  return null;
}

/** A figure file, see engine/live/figures.blood. Here only for a thin board with the picture on it. */
export function board(look, wide, high) {
  const name = Buffer.from(look), n = 12 + Math.ceil(name.length / 4) * 4, k = 24 / Math.max(wide, high);
  const gw = Math.max(4, Math.round(wide * k)) + 2, gh = Math.max(4, Math.round(high * k)) + 2;
  const b = Buffer.alloc(n + 12 + 32 + gw * gh * 2);
  b.writeUInt32LE(FILE); b.writeUInt32LE(RELIEF, 4); b.writeUInt32LE(name.length, 8); name.copy(b, 12);
  b.writeUInt32LE(gw, n); b.writeUInt32LE(gh, n + 4);
  [0, 0, 1, 1, 0, 0, 1, 1].forEach((v, i) => b.writeFloatLE(v, n + 12 + i * 4));
  for (let y = 1; y < gh - 1; y++) b.fill(255, n + 44 + y * gw + 1, n + 44 + (y + 1) * gw - 1);
  return b;
}

export class Plucker {
  #cutter; #solid;

  /** `cutter` and `solid` can be stand-ins: what cuts out, and what makes a whole model afterwards. */
  constructor(folder, home, { cutter, solid = null } = {}) {
    this.folder = folder;
    this.#cutter = cutter ?? new Cutter(home, folder);
    this.#solid = solid;
  }

  /** The browser is open, so a picture may come soon. */
  prepare() {
    this.#solid?.prepare?.();
    if (!this.#cutter.available) return;
    this.#cutter.start().catch(() => {});
    this.#cutter.depth?.();
  }

  /**
   * Keeps it and makes a thing of it. `got` is what `Browser.take` gave, with `at` in parts of the picture
   * and `called`, what the person looked for. `say` gets `{ stage, name, ... }` for the page.
   */
  async make(id, got, say) {
    const folder = join(this.folder, id), began = Date.now();
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    const original = join(folder, `original.${got.type}`);
    writeFileSync(original, got.bytes, { mode: 0o600 });
    if (got.kind === 'model') {
      const { shape, triangles, sheet } = await unpack(original, folder);
      if (sheet) await this.#cutter.sheet(folder, sheet);
      renameSync(join(folder, 'next.figure'), join(folder, 'now.figure'));
      // It hangs in the hand as large as its link was, and that says nothing about it: hence `least`.
      return say({ stage: 'solid', name: modelName(got) ?? nameOf(got.called, ['model']), subject: [0, 0, 1, 1], shape, least: 0.4, triangles });
    }
    let cut = null;
    if (this.#cutter.available) cut = await this.#cutter.cut(original, folder, got.at).catch(() => null);
    if (cut) copyFileSync(join(folder, '1.figure'), join(folder, 'next.figure'));
    else writeFileSync(join(folder, 'next.figure'), board(`original.${got.type}`, got.rect.w, got.rect.h));
    renameSync(join(folder, 'next.figure'), join(folder, 'now.figure'));
    const name = nameOf(got.called, cut?.labels);
    const thing = { name, subject: cut?.subject ?? [0, 0, 1, 1], shape: cut ? cut.picture[0] / cut.picture[1] : got.rect.w / got.rect.h };
    say({ stage: 'solid', ...thing, ms: { taken: got.taken, made: Date.now() - began } });
    if (cut && this.#solid) this.#solid.make({ id, folder, cut, name }, (m) => say({ ...thing, ...m }));
  }

  close() { this.#cutter.close?.(); this.#solid?.close?.(); }
}
