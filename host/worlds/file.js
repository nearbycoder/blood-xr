// A world of somebody's own as one file, to move it to another browser or give it to somebody. What is in
// a file may have been written by anybody. It gets in only as far as `read` in format.js lets it, as a
// world of its own beside the others, and nobody is taken there until they press its picture.
import { MOST, WorldFault, begin, line, marked, read } from './format.js';

const KIND = 'blood-xr-world';
const ENDING = '.world.json';
/** Bytes of a file that is looked at. Letters outside English take up to three each. */
const LARGEST = 32e6;
/** Lists and objects inside one another. Real worlds have fewer than ten, and what reads them later goes down by calling itself. */
const DEEPEST = 40;

function shallow(value, left = DEEPEST) {
  if (typeof value !== 'object' || value === null) return true;
  return left > 0 && Object.values(value).every((v) => shallow(v, left - 1));
}

/**
 * `world` as the text of a file. Not when it was made or its id, which are of no use elsewhere, nor its versions.
 * Nor code of its own: that would be somebody's program. What was built in it goes along, in the world it began from.
 */
export function pack({ v, name, about, start, from, stand, changes, code, saves, picture, web }) {
  return JSON.stringify({ kind: KIND, v, name, about, start: from ?? start, stand, changes, code: from ? '' : code, saves, picture, web });
}

/** `changes` with a mark on all that things say and on every label, so that no agent takes it for something it is told to do. */
function doubted(changes) {
  const plain = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
  const say = (a) => (plain(a) && a.say !== undefined ? { ...a, web: true } : a);
  const does = changes.does?.map((d) => (Array.isArray(d?.rules) ? { ...d, rules: d.rules.map((r) => (plain(r) && r.then !== undefined ? { ...r, then: Array.isArray(r.then) ? r.then.map(say) : say(r.then) } : r)) } : d));
  const { workshop } = changes, design = workshop?.plan?.design;
  const labels = Array.isArray(design?.labels) && design.labels.map((l) => (plain(l) ? { ...l, web: true } : l));
  return { ...changes, ...(does && { does }), ...(labels && { workshop: { ...workshop, plan: { ...workshop.plan, design: { ...design, labels } } } }) };
}

/**
 * The world in the text of a file, as a new one. Throws a `WorldFault`. Anybody can have written it, whatever it says of
 * itself, so its texts are marked like those of an agent that had read the web.
 */
export function unpack(text) {
  let value;
  try { value = JSON.parse(text); } catch { throw new WorldFault('That file isn\'t a world, or part of it is missing.'); }
  if (value?.kind !== KIND) throw new WorldFault('That file isn\'t a world.');
  if (!shallow(value)) throw new WorldFault('What was changed in that world can\'t be read.');
  const { id, made, changed } = begin({ name: '' });
  const world = read({ ...value, id, made, changed, named: true, from: undefined, source: undefined });
  world.changes = doubted(world.changes);
  return marked(world, { name: true, about: world.about !== '' });
}

/** What to call the file of a world of that name, on any computer. */
export const fileName = (name) => `${line(name.replace(/[\\/:*?"<>|]+/g, ' '), MOST.name).replace(/^\.+|\.+$/g, '').trim() || 'World'}${ENDING}`;

/** Hands the browser a file to keep where it keeps what is downloaded. */
export function download(name, text) {
  const href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  Object.assign(document.createElement('a'), { href, download: name }).click();
  // Nothing says when the browser is done with it.
  setTimeout(() => URL.revokeObjectURL(href), 60_000);
}

/** `{ world, less }` of a file, if everything it needs is in the folders at `worldsAt`. Throws a `WorldFault`. */
async function from(file, worldsAt, shelf) {
  if (file.size > LARGEST) throw new WorldFault('That file is too big to be a world.');
  const world = unpack(await file.text().catch(() => { throw new WorldFault('That file can\'t be read.'); }));
  // Only a clear no counts. Without a network a world can still be kept for later.
  const there = await fetch(new URL(`${world.start}/`, worldsAt), { method: 'HEAD' }).catch(() => null);
  if (there?.status === 404) throw new WorldFault(`That world begins from "${world.start}", which isn't here.`);
  // Another of the same name is as good as none.
  if (there?.headers.has('x-bxr-own')) throw new WorldFault(`That world needs code called "${world.start}", which a file can't bring along. The world of that name here is one of yours.`);
  return shelf.plain ? shelf.plain(world) : { world, less: false };
}

/**
 * Has each world in some files kept by `keep(world)`, under a name that is free on `shelf`. Resolves to
 * what to tell the person. If not even the first can be kept, it fails as `keep` does.
 */
export async function bring(files, { shelf, worldsAt, keep }) {
  const names = [], faults = [], fewer = [];
  for (const file of files) {
    let world, less;
    try { ({ world, less } = await from(file, worldsAt, shelf)); } catch (error) {
      if (!(error instanceof WorldFault)) throw error;
      faults.push(files.length > 1 ? `${line(file.name, 80)}: ${error.message}` : error.message);
      continue;
    }
    const { name } = world;
    world.name = await shelf.freeName(name);
    try { await keep(world); } catch (error) {
      if (!names.length) throw error;
      faults.push(`There was no room for ${name}.`);
      break;
    }
    names.push(world.name);
    if (less) fewer.push(`Some of what ${world.name} had kept for itself couldn't be taken over.`);
  }
  const here = names.length ? `${new Intl.ListFormat('en').format(names)} ${names.length > 1 ? 'are' : 'is'} here now.` : '';
  return [here, ...fewer, ...faults].filter(Boolean).join(' ');
}

/** A button that asks for files, and `into` as a place to drop them. Both hand them to `take(files)`. `note` is said below the button. */
export function chooser(button, into, take, note) {
  const input = Object.assign(document.createElement('input'), { type: 'file', accept: '.json,application/json', multiple: true, hidden: true });
  button.after(input);
  if (note) button.after(Object.assign(document.createElement('p'), { className: 'note', textContent: note }));
  button.addEventListener('click', () => input.click());
  input.addEventListener('change', () => {
    const files = [...input.files];
    // Choosing the same one again should count again.
    input.value = '';
    if (files.length) take(files);
  });
  const files = (e) => e.dataTransfer?.types.includes('Files');
  // A file dropped where nobody takes it would replace the page.
  into.addEventListener('dragover', (e) => { if (files(e)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } });
  into.addEventListener('drop', (e) => {
    if (!files(e)) return;
    e.preventDefault();
    if (e.dataTransfer.files.length) take([...e.dataTransfer.files]);
  });
}
