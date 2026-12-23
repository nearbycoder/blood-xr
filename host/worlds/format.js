// A world of somebody's own, as data: which world it starts from and everything that is different in it.
// docs/WORLDS.md has the fields. What is read here may come from an older version of this file, from
// another person or from somebody who means harm, so nothing is taken over that isn't checked, and none
// of it is ever run. The changes themselves are checked again, item by item, by the world they go into.

export const VERSION = 1;
/** Letters of each part. A thousand things take about 200,000. */
export const MOST = { name: 60, about: 300, changes: 8e6, saves: 2e6, picture: 200_000 };
/** The world to begin from when nobody says. */
export const BLANK = 'blank';

/** Why something can't be a world, in words for the person. */
export class WorldFault extends Error {}

const plain = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const LISTS = ['things', 'added', 'painted', 'materials', 'looks'];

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

/** `value` as a world with nothing in it that doesn't belong. Throws a `WorldFault`. */
export function read(value) {
  if (!plain(value)) throw new WorldFault('That isn\'t a world.');
  if (!Number.isInteger(value.v) || value.v < 1) throw new WorldFault('That isn\'t a world.');
  if (value.v > VERSION) throw new WorldFault('That world was saved by a newer version of Blood XR.');
  if (!isStart(value.start)) throw new WorldFault('That world doesn\'t say what it starts from.');
  const changes = plain(value.changes) ? value.changes : {};
  if (LISTS.some((name) => changes[name] !== undefined && !Array.isArray(changes[name]))) throw new WorldFault('What was changed in that world can\'t be read.');
  const time = (t) => (Number.isFinite(t) && t > 0 && t < 8.6e15 ? t : Date.now());
  const saves = {};
  if (plain(value.saves)) {
    for (const [key, text] of Object.entries(value.saves)) if (key && key.length <= 200 && typeof text === 'string') saves[key] = text;
  }
  const at = value.stand?.at;
  const stand = Array.isArray(at) && at.length === 3 && [...at, value.stand.turn].every((n) => Number.isFinite(n) && Math.abs(n) < 1e5)
    ? { at: [...at], turn: value.stand.turn } : null;
  const picture = typeof value.picture === 'string' && value.picture.length <= MOST.picture && /^data:image\/(webp|jpeg|png);base64,[a-z0-9+/=]+$/i.test(value.picture) ? value.picture : '';
  const world = {
    v: VERSION, id: isId(value.id) ? value.id : newId(), name: line(value.name, MOST.name) || 'A world without a name', named: value.named !== false,
    about: line(value.about, MOST.about), start: value.start, made: time(value.made), changed: time(value.changed), stand, changes,
    code: typeof value.code === 'string' ? value.code.slice(0, 64) : '', saves, picture,
  };
  if (JSON.stringify(changes).length > MOST.changes || JSON.stringify(saves).length > MOST.saves) throw new WorldFault('That world is bigger than this version of Blood XR can open.');
  return world;
}

/** What a list needs to know of a world, which is much less than all of it. */
export const card = ({ id, name, about, start, made, changed, picture }) => ({ id, name, about, start, made, changed, picture });
