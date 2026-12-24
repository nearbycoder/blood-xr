// Which worlds this site has, from the list it is built from: `site/worlds.json`. The hall that leads to all of
// them asks, so that no door leads nowhere, and so does the page of worlds in the headset's menu.

/** Beside `host/`, on a site laid out as this repository is. */
const SITE = new URL('../', import.meta.url);
/** Written out whole, because `host/pwa/build.mjs` finds by its name what a page needs without a network. */
const LIST = new URL('../site/worlds.json', import.meta.url);
/** What a world finds the folders under, with spaces between, before its first frame: `HERE` in demos/atrium. */
export const HERE = 'bxr.worlds';
/** What one comes to a world for. The first of them is what a world counts as that doesn't say. */
export const GROUPS = ['play', 'wander', 'make'];

let list = null;

/**
 * The worlds with a door, as `{ id, name, group, fresh, line }`, those of a group in the order they are listed.
 * It is asked for once. Where there is no such list, there are none.
 */
export function places() {
  list ??= fetch(LIST).then((there) => (there.ok ? there.json() : [])).then(read, () => {
    // Without a network now, there may be one later.
    list = null;
    return [];
  });
  return list;
}

/** What the file says, sorted out. */
export function read(all) {
  if (!Array.isArray(all)) return [];
  return all.filter((w) => typeof w?.id === 'string' && /^[a-z0-9][a-z0-9-]*$/.test(w.id) && !w.hidden && w.id !== 'atrium').map((w) => ({
    id: w.id, name: String(w.name ?? w.id), group: GROUPS.includes(w.group) ? w.group : GROUPS[0], fresh: Boolean(w.fresh), line: String(w.line ?? ''),
  }));
}

/** Their folders with spaces between, or null if they can't be told `patience` milliseconds from now. */
export async function here(patience = 2000) {
  const all = await Promise.race([places(), new Promise((done) => { setTimeout(done, patience, []); })]);
  return all.length ? all.map((w) => w.id).join(' ') : null;
}

/** The picture of a world. The small one is made for lists like that in the headset's menu. */
export const pictureOf = (id, small = true) => new URL(`site/posters/${small ? 'small/' : ''}${id}.webp`, SITE).href;
