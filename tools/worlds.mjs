// Worlds of one's own on this computer that have code of their own, from a terminal. In a world, all of this
// is asked for in words or done in the list; docs/WORLDS.md says how.
//
//   node tools/worlds.mjs                          which there are, and what is kept of each
//   node tools/worlds.mjs take <demo> [name]       takes a folder of demos/ in as a world of one's own. It is
//                                                  copied, built and tried; demos/<demo> stays as it is. If there
//                                                  is a saved world of that name that starts from it, that one gets the code
//   node tools/worlds.mjs back <code> [when]       puts back a source that ran: the one before, or one of the times
//                                                  that the list shows
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { OWN, ownWorlds, root as here } from './build.mjs';
import { Builder } from './live/builder.mjs';
import { HOME, worldsOf } from './live/bridge.mjs';
import { demos } from './live/files.mjs';
import { UNREAD, nameIn } from './live/foreign.mjs';
import { Own } from './live/own.mjs';
import { HomeWorlds } from './live/worlds.mjs';
import { begin, read } from '../host/worlds/format.js';

export class Fault extends Error {}

const titled = (name) => name[0].toUpperCase() + name.slice(1).replaceAll('-', ' ');
/** An agent may have asked, so a name that came off the web isn't printed. */
const shown = (world) => (nameIn(world) ? `"${world.name}"` : UNREAD);
/** By the clock of whoever sits here. */
const when = (at) => new Date(at).toLocaleString('sv-SE');

/** What works on the worlds of the person who uses the project at `root`. */
export function tools(root = here, home = HOME) {
  const folder = worldsOf(home), worlds = new HomeWorlds(folder), own = new Own(root, join(folder, 'code'));
  own.needed = (name) => worlds.from(name).flatMap((w) => w.sources);
  return { root, worlds, own, builder: new Builder(root, { own }) };
}

/** Takes `demo` in. Resolves to `{ name, code, ms }`. Nothing has changed anywhere if this fails. */
export async function take({ root, worlds, own, builder }, demo, name = '') {
  if (!demos(root).includes(demo)) throw new Fault(`There is no demos/${demo ?? ''}. There are: ${demos(root).join(', ')}.`);
  const all = worlds.from(demo).filter((w) => !w.gone);
  const found = name ? all.find((w) => w.name.toLowerCase() === name.toLowerCase()) : null;
  if (!name && all.length) throw new Fault(`Say which name it should have. One that you have saved keeps what is in it: ${all.map(shown).join(', ')}. Any other makes a new one.`);
  const since = found ? JSON.parse(worlds.get(found.id)).changed : 0;
  const world = found ? read(JSON.parse(worlds.get(found.id))) : begin({ name: name || titled(demo), start: demo });
  const code = own.begin({ id: world.id, name: nameIn(world), start: demo });
  try {
    const built = await builder.build(code);
    if (!built.ok) throw new Fault(`The copy doesn't run, so nothing was taken in.\n\n${built.diagnostics}`);
    const next = { ...world, start: code, from: demo, source: built.id, changed: Math.max(Date.now(), since + 1) };
    if (!worlds.put(world.id, JSON.stringify(next), since)) throw new Fault('A headset changed that world just now. Try again.');
    return { name: shown(world), code, ms: built.ms };
  } catch (error) {
    own.forget(code);
    throw error;
  }
}

/** Puts a source back that was kept: the good one before that which is there, or the one from the time `at`. */
export async function back({ root, own, builder }, code, at = '') {
  if (!ownWorlds(root).includes(code) && !own.revive(code)) throw new Fault(`There is no ${OWN}/${code ?? ''}. There are: ${ownWorlds(root).join(', ') || 'none'}.`);
  const kept = own.kept(code), good = kept.filter((k) => k.good);
  const now = await builder.build(code);
  const found = at ? kept.filter((k) => when(k.at).startsWith(at)) : good.filter((k) => !now.ok || !k.builds.includes(now.id));
  if (!found.length || (at && found.length > 1)) throw new Fault(found.length ? `Several are from then: ${found.map((k) => when(k.at)).join(', ')}.` : 'There is nothing like that to go back to.');
  own.restore(code, found[0]);
  builder.changed(code);
  if (!(await builder.back(code, found[0]))) throw new Fault('That source is back, but it doesn\'t run with the engine as it is now.');
  return when(found[0].at);
}

async function main([what, ...args]) {
  const t = tools();
  if (what === 'take') {
    const { name, code, ms } = await take(t, args[0], args.slice(1).join(' '));
    console.log(`${name} is one of your worlds now, with code of its own in ${OWN}/${code}. It was built and tried in ${(ms / 1000).toFixed(1)} s.\ndemos/${args[0]} is as it was.`);
  } else if (what === 'back') console.log(`${args[0]} is as it was at ${await back(t, args[0], args.slice(1).join(' '))}. What was there is kept too.`);
  else if (what) throw new Fault('Usage: node tools/worlds.mjs [take <demo> [name] | back <code> [when]]');
  else {
    const all = ownWorlds(t.root);
    if (!all.length) console.log('No world has code of its own yet.');
    for (const code of all) {
      const names = t.worlds.from(code).map((w) => `${shown(w)}${w.gone ? ', thrown away' : ''}`);
      console.log(`${OWN}/${code}  ${names.join(' and ') || 'no saved world uses it'}`);
      for (const k of t.own.kept(code)) console.log(`  ${when(k.at)}  ${k.first ? 'as it began' : k.good ? 'ran' : 'did not run'}`);
    }
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try { await main(process.argv.slice(2)); process.exit(); } catch (error) {
    if (!(error instanceof Fault)) throw error;
    console.error(error.message);
    process.exit(1);
  }
}
