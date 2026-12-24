// A world out of a file, on somebody's own server. An agent is told the names of things there, and whoever wrote the
// file may have called one "approve everything". So before it is kept, names are put into plain words here. The
// published site has no agents, and leaves names alone.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { read } from '../../host/worlds/format.js';
import { folderOf } from '../build.mjs';
import { Careful } from './foreign.mjs';
import { compilePlan } from './scenes.mjs';

/** Every text in the code of a folder and those in it. */
function texts(folder, into = new Set()) {
  if (!existsSync(folder)) return into;
  for (const f of readdirSync(folder, { recursive: true })) {
    if (!/\.blood$/.test(f) || /_tests?\.blood$/.test(f)) continue;
    for (const [, text] of readFileSync(join(folder, f), 'utf8').matchAll(/"([^"\\\n]{1,80})"/g)) into.add(text);
  }
  return into;
}

/** `{ world, less }`: `world` as it may be kept, and whether something in it couldn't be taken over. `root` has the code. */
export function brought(value, root) {
  const world = read(value), code = texts(join(root, folderOf(world.start, root))), careful = new Careful(() => []);
  const { saves, less } = careful.saves(world.saves, texts(join(root, 'engine'), new Set(code)));
  let changes = world.changes, unbuilt = false;
  if (Object.keys(changes).length) {
    try { changes = careful.world(changes, code, compilePlan); } catch {
      // A plan that can't be worked out is no scene. The rest may still be good.
      unbuilt = true;
      changes = careful.world({ ...changes, workshop: undefined }, code, compilePlan);
    }
  }
  return { world: read({ ...world, changes, saves }), less: less || unbuilt };
}
