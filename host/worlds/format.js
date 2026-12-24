// A world of somebody's own, as data: which world it starts from and everything that is different in it.
// docs/WORLDS.md has the fields. What is read here may come from an older version of this file, from
// another person or from somebody who means harm, so nothing is taken over that isn't checked, and none
// of it is ever run. The changes themselves are checked again, item by item, by the world they go into.

export const VERSION = 1;
/** Letters of each part. A thousand things take about 200,000. */
export const MOST = { name: 60, about: 300, changes: 8e6, saves: 2e6, picture: 200_000, versions: 40, passing: 10, removed: 100, ofVersions: 20e6 };
/**
 * What an agent is told in place of a text that is marked: `web` of a world lists which of its name and about were written
 * by an agent that had read the web, and a version has it as true. People see the text as it is.
 */
export const UNREAD = '(text from a conversation that read the web)';
const MARKED = ['name', 'about'];
/** The marks of a world with some set or taken away: `{ name: true }`. Empty ones are left out, so that most worlds have none. */
export function marked(world, change) {
  const web = MARKED.filter((k) => change[k] ?? world.web?.includes(k));
  if (web.length) world.web = web; else delete world.web;
  return world;
}

/** The world to begin from when nobody says. */
export const BLANK = 'blank';

/** Milliseconds that a world somebody threw away can still be brought back. */
export const REMEMBERED = 30 * 24 * 3600_000;
/** Milliseconds that a question to the person waits. An agent that wanted it asked can't wait for ever. */
export const PATIENCE = 45_000;

/** Why something can't be a world, in words for the person. */
export class WorldFault extends Error {}

const plain = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
// Under these the page itself has a word with a world, and `bxr.` is what the engine keeps about the person
// for every world. No world has them among its own, so one that does would be giving orders.
const NOT_ITS_OWN = ['@keep', '@do', '@worlds'];
const itsOwn = (key) => key !== '' && key.length <= 200 && !key.startsWith('bxr.') && !NOT_ITS_OWN.includes(key);
const LISTS = ['things', 'added', 'painted', 'materials', 'looks', 'does'];

/** One line of text that shows what it says: no control characters, none that turn text around. */
export function line(text, most) {
  return String(text ?? '').replace(/[\p{C}\u2028\u2029]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, most).trim();
}

export const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), (n) => (n % 36).toString(36)).join('');
export const isId = (id) => typeof id === 'string' && /^[a-z0-9]{12}$/.test(id);
export const isStart = (name) => typeof name === 'string' && /^[a-z0-9][a-z0-9_-]{0,63}$/i.test(name);

/** Whether there is anything in it. */
export const empty = (changes) => !LISTS.some((name) => changes?.[name]?.length) && !Object.keys(changes?.env ?? {}).length;

/** A world that has just begun. `named` is false until the person has given it a name. */
export function begin({ name, named = true, about = '', start = BLANK, now = Date.now() }) {
  return { v: VERSION, id: newId(), name, named, about, start, made: now, changed: now, stand: null, changes: {}, code: '', saves: {}, picture: '' };
}

/**
 * The sun of `blank` used to shine from below. A direction that somebody chose since is only taken over if
 * the world still starts from the one it says it differs from, so that is turned round with it.
 */
function upright(start, changes) {
  const sun = changes.env?.sun_direction;
  if (start !== BLANK || !Array.isArray(sun) || sun.length !== 6 || !(sun[4] > 0.79 && sun[4] < 0.81)) return changes;
  return { ...changes, env: { ...changes.env, sun_direction: [...sun.slice(0, 3), ...sun.slice(3).map((n) => -n)] } };
}

/** `value` as a world with nothing in it that doesn't belong. Throws a `WorldFault`. */
export function read(value) {
  if (!plain(value)) throw new WorldFault('That isn\'t a world.');
  if (!Number.isInteger(value.v) || value.v < 1) throw new WorldFault('That isn\'t a world.');
  if (value.v > VERSION) throw new WorldFault('That world was saved by a newer version of Blood XR.');
  if (!isStart(value.start)) throw new WorldFault('That world doesn\'t say what it starts from.');
  const changes = plain(value.changes) ? upright(value.start, value.changes) : {};
  if (LISTS.some((name) => changes[name] !== undefined && !Array.isArray(changes[name]))) throw new WorldFault('What was changed in that world can\'t be read.');
  const time = (t) => (Number.isFinite(t) && t > 0 && t < 8.6e15 ? t : Date.now());
  const saves = {};
  if (plain(value.saves)) {
    for (const [key, text] of Object.entries(value.saves)) if (itsOwn(key) && typeof text === 'string') saves[key] = text;
  }
  const at = value.stand?.at;
  const stand = Array.isArray(at) && at.length === 3 && [...at, value.stand.turn].every((n) => Number.isFinite(n) && Math.abs(n) < 1e5)
    ? { at: [...at], turn: value.stand.turn } : null;
  const picture = typeof value.picture === 'string' && value.picture.length <= MOST.picture && /^data:image\/(webp|jpeg|png);base64,[a-z0-9+/=]+$/i.test(value.picture) ? value.picture : '';
  const world = {
    v: VERSION, id: isId(value.id) ? value.id : newId(), name: line(value.name, MOST.name) || 'A world without a name', named: value.named !== false,
    about: line(value.about, MOST.about), start: value.start, made: time(value.made), changed: time(value.changed), stand, changes,
    code: typeof value.code === 'string' ? value.code.slice(0, 64) : '', saves, picture,
    // Only on somebody's own server: it has code of its own, began `from` another world, and ran as the build `source`.
    ...(isStart(value.from) && { from: value.from }), ...(typeof value.source === 'string' && /^[a-z0-9]{1,64}$/.test(value.source) && { source: value.source }),
  };
  if (Array.isArray(value.web)) marked(world, Object.fromEntries(MARKED.map((k) => [k, value.web.includes(k)])));
  if (JSON.stringify(changes).length > MOST.changes || JSON.stringify(saves).length > MOST.saves) throw new WorldFault('That world is bigger than this version of Blood XR can open.');
  return world;
}

/** How `world` is now, to go back to. Without a `name` it is one that was kept by itself, and makes room for others. */
export const versionOf = ({ changes, code, saves, stand, source }, name = '', at = Date.now()) => ({ id: newId(), name, at, changes, code, saves, stand, ...(source && { source }) });

/** `world` as it was at `version`, or a `WorldFault` if that can't be read. It keeps its name and all else. */
export const asOf = (world, { changes, code, saves, stand, source = '' }) => read({ ...world, changes, code, saves, stand, source });

/** Whether going from one to the other would change anything but where somebody stands. */
export const alike = (a, b) => [a, b].map(({ changes, saves, source = '' }) => JSON.stringify([changes, saves, source])).every((v, _, all) => v === all[0]);

/** `list`, newest first, without those kept by themselves that there is no room for. Named ones always stay. */
export function thinned(list) {
  let passing = 0, size = 0;
  return list.toSorted((a, b) => b.at - a.at).filter((v) => {
    const long = JSON.stringify(v).length;
    if (!v.name && (++passing > MOST.passing || size + long > MOST.ofVersions)) return false;
    size += long;
    return true;
  });
}

/** What a list needs to know of a world, which is much less than all of it. */
export const card = ({ id, name, about, start, from, made, changed, picture, web }) => ({ id, name, about, start, ...(from && { from }), made, changed, picture, ...(web && { web }) });

const STEPS = [[60, 'second'], [60, 'minute'], [24, 'hour'], [30, 'day'], [12, 'month'], [Infinity, 'year']];

/** "3 hours ago" */
export function ago(then, now = Date.now()) {
  let n = Math.max(0, (now - then) / 1000);
  if (n < 45) return 'just now';
  for (const [size, unit] of STEPS) {
    if (Math.round(n) < size) return new Intl.RelativeTimeFormat('en', { numeric: 'auto' }).format(-Math.round(n), unit);
    n /= size;
  }
  return '';
}
