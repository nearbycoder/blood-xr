// The visitor's own worlds, on the page that lists all of them. They are kept in this browser, so the
// page is the same for everybody until this has looked. Names and descriptions may be somebody else's
// words, so they are only ever set as text.
import { BLANK, ago, begin, isId, isStart } from '../host/worlds/format.js';
import { bring, chooser } from '../host/worlds/file.js';
import { shelfHere } from '../host/worlds/shelf.js';

const part = document.getElementById('yours');
const list = part.querySelector('.kept');
const said = part.querySelector('[data-said]');
const fresh = part.querySelector('[data-new]');
const other = part.querySelector('[data-bring]');
const shelf = await shelfHere();

const make = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};

const at = ({ id, start }) => new URL(`../demos/${start}/#world=${id}`, import.meta.url).href;

function card(world) {
  const picture = world.picture ? make('img', { src: world.picture, alt: '', decoding: 'async' }) : make('span');
  const words = make('div', { className: 'words' }, make('h3', { textContent: world.name }));
  if (world.about) words.append(make('p', { textContent: world.about }));
  words.append(make('p', { className: 'when', textContent: ago(world.changed) }));
  return make('li', {}, make('a', { href: at(world) }, make('div', { className: 'chamber' }, picture), words));
}

let shown = null;
async function show() {
  const worlds = (await shelf.list()).filter((w) => isId(w.id) && isStart(w.start));
  // A tab comes and goes often, and somebody may be on one of the cards with the keyboard.
  const now = worlds.map((w) => `${w.id} ${w.changed}`).join();
  if (now === shown) return;
  shown = now;
  list.replaceChildren(...worlds.map(card));
  list.hidden = !worlds.length;
  const others = document.getElementById('worlds');
  if (worlds.length) others.before(part);
  else others.after(part);
  // The blood on the page looks where everything is.
  dispatchEvent(new Event('swap'));
}

async function keep(world) {
  if (!shelf.lasting) throw new Error('nothing lasts');
  // From here on there is something to lose, and a browser that runs out of room may clear it unasked.
  navigator.storage?.persist?.().catch(() => {});
  await shelf.put(world);
}

/** Does what a button says. `run` may give back a sentence to say. */
async function act(run) {
  fresh.disabled = other.disabled = true;
  said.textContent = '';
  try { said.textContent = await run() ?? ''; } catch (error) {
    console.warn('[blood-xr]', error);
    said.textContent = shelf.lasting ? 'This browser has no room left for another world.' : 'This browser isn’t letting the page keep anything, so a world can’t be kept here.';
  } finally { fresh.disabled = other.disabled = false; }
}

fresh.addEventListener('click', () => act(async () => {
  const world = begin({ name: await shelf.freeName('New world'), named: false, start: BLANK });
  await keep(world);
  location.assign(at(world));
}));
chooser(other, part, (files) => act(async () => {
  try { return await bring(files, { shelf, worldsAt: new URL('../demos/', import.meta.url), keep }); } finally { look(); }
}), shelf.note);

const look = () => show().catch((error) => console.warn('[blood-xr]', error));
// Coming back to this page, or to its tab, after building something.
addEventListener('pageshow', (e) => { if (e.persisted) look(); });
document.addEventListener('visibilitychange', () => { if (!document.hidden) look(); });
await show().catch((error) => console.warn('[blood-xr]', error));
// Whoever asked for them by name was taken to where they were before.
if (location.hash === '#yours') part.scrollIntoView();
