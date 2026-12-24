// Following a link from one experience to another without taking the headset off.
//
// While a session is open, a link to a page of this site with a <blood-xr> on it swaps that page's
// experience into the running one. The address and title change at once. The rest of the page can't
// be swapped safely, so when the headset comes off the browser loads the page it is now on.

import { ExperienceError } from './core.js';
import { clip, nameOf, titleOf } from './wait.js';

/** The page the browser really loaded, as opposed to the one the address bar has been moved to. */
const loaded = globalThis.location ? withoutHash(location) : '';
/** Marks history entries made here, so that a site's own are left alone. */
const MARK = 'bloodXR';

/** Where worlds are kept, on a site laid out as this repository is. */
const WORLDS = new URL('../demos/', import.meta.url).href;
export const worldsAt = WORLDS;

let riding = null; // the app whose session is carrying the person from page to page
let staying = null; // the app that opens worlds in place on this page, headset or not
let heading = null; // where to, while it loads
let turning = false; // back was asked for, and the browser has yet to say where that is
let returning = false; // the address is on its way back to that of the world still running
/** The addresses that led here, newest last. It goes with each history entry, so it outlasts a reload. */
const trail = () => history.state?.[MARK]?.trail ?? [];
const LONGEST_TRAIL = 30;
// History entries from before the browser loaded this page can only be reached by loading another, which
// would end the session. So it counts how much of the trail is older than that.
let older = globalThis.history ? trail().length : 0;
/** How many addresses lead to the world that is running. The browser moves on before the world does. */
let reached = older;

function withoutHash(url) {
  return url.href.slice(0, url.href.length - url.hash.length);
}

const isWorld = (href) => href.startsWith(WORLDS) && href.indexOf('/', WORLDS.length) > 0;

/** Whether this page is one of the site's own worlds and nothing else, so that another may take its place. */
export const onWorldPage = () => globalThis.self === globalThis.top && isWorld(location.href);

/** Whether what runs with this base is the hall that leads to all the others. */
export const isHall = (base) => isWorld(base) && new URL('.', base).href === new URL('atrium/', WORLDS).href;

/** The folder of the world an app runs, or null when it isn't one of the site's own. */
export const startOf = (app) => (app.base && isWorld(app.base) ? app.base.slice(WORLDS.length).split('/')[0] : null);

/** The id of the person's own world that an address asks for, or null. It means nothing in another browser. */
export const ownWorldIn = (url) => /^#world=([a-z0-9]{12})$/.exec(url?.hash ?? '')?.[1] ?? null;

/** The address of a world of their own that starts from `start`. */
export const placeOf = (id, start) => new URL(`${start}/#world=${id}`, WORLDS);

/**
 * Whether the address asks for the list of the person's own worlds, by ending in `#worlds`. It asks once:
 * from then on it is the address of the world that runs again, so that a reload leads there.
 */
export function listAsked(app) {
  if (globalThis.location?.hash !== '#worlds' || !onWorldPage()) return false;
  history.replaceState(history.state, '', app.world ? `#world=${app.world.id}` : location.pathname + location.search);
  return true;
}

/** The world that led to this page by an ordinary link, if one did and nothing has been opened since. */
function cameFrom() {
  if (!globalThis.document?.referrer || withoutHash(location) !== loaded) return null;
  const from = new URL(document.referrer);
  return isWorld(from.href) && withoutHash(from) !== loaded ? from : null;
}

/** Whether another experience is on its way. */
export function isLeaving() { return heading !== null || turning; }

/** Whether there is an experience to go back to. */
export function canGoBack() { return trail().length > 0 || cameFrom() !== null; }

/** Goes back to the experience the person came from, without leaving the headset. */
export function goBack(app) {
  if (isLeaving() || !canGoBack()) return;
  const behind = trail();
  if (behind.length <= older) {
    follow(app, behind.length ? new URL(behind.at(-1)) : cameFrom(), { replace: true });
    return;
  }
  // `moved` does the rest.
  turning = true;
  if (app.xr) landLater(app);
  history.back();
  setTimeout(() => { turning = false; }, 3000);
}

/** Where `goBack` leads, or null. */
export const backOf = () => (trail().length ? new URL(trail().at(-1)) : cameFrom());

/** Has what is at `url` got ready, if it is a world, as `how` says. See host/ahead.js. */
export function expect(app, url, how) {
  if (isLeaving() || url.origin !== location.origin) return;
  app.ahead.expect(url, () => look(url), how);
}

/**
 * The world that leads to all the others, or null if there is none or this is it. A page says which in
 * the `home` attribute of its <blood-xr>. Those kept where this repository keeps them needn't.
 */
export function homeOf(app) {
  if (!app.base) return null;
  const { home } = app;
  if (home === '' || (home == null && !isWorld(app.base))) return null;
  const url = home == null ? new URL('atrium/', WORLDS) : new URL(home, app.base);
  return url.href === new URL('.', app.base).href && !app.world ? null : url;
}

/** The experience on a page: `{ src, base, home, title, icon }`, or null if it has none. */
export function findExperience(html, url) {
  const page = new DOMParser().parseFromString(html, 'text/html');
  const element = page.querySelector('blood-xr[src]');
  const src = element?.getAttribute('src');
  if (!src) return null;
  const base = new URL(page.querySelector('base[href]')?.getAttribute('href') ?? '', url).href;
  const icon = page.querySelector('link[rel~="icon"]')?.getAttribute('href');
  return { src: new URL(src, base).href, base, home: element.getAttribute('home'), title: page.title, icon: icon && new URL(icon, base).href };
}

/** What is at `url`: `findExperience` plus `page`, where `page` is its address, or null for a bare .wasm. */
async function look(url) {
  if (url.pathname.endsWith('.wasm')) return { src: url.href, base: document.baseURI, page: null };
  const response = await fetch(url, { headers: { accept: 'text/html' } });
  if (!response.ok) throw new ExperienceError('fetch', `There is nothing to open there (${response.status}).`);
  if (!response.headers.get('content-type')?.includes('html')) return null;
  const page = new URL(response.url || url);
  page.hash ||= url.hash;
  const found = findExperience(await response.text(), page.href);
  return found && { ...found, page };
}

/**
 * Swaps in what is at `url`. In a headset the person waits for it in the room between worlds; without one,
 * `anyway` has it open on the page. Resolves to null if there is nothing to swap in, or false if overtaken or
 * if they changed their mind. Rejects if it can't be opened and they are back in the old one. With `passing`,
 * a world of their own that is gone by now is opened as what it began from.
 */
async function swap(app, url, anyway = false, passing = true, name = null) {
  let gone = false;
  const find = async () => {
    let found = await (app.ahead.page(url) ?? look(url));
    let world = ownWorldIn(found?.page);
    if (world && passing) {
      const place = await (await app.worlds()).placeOf(world), now = place && placeOf(world, place);
      gone = !place;
      if (gone) world = null;
      else if (isWorld(found.page.href) && now.pathname !== found.page.pathname) found = await look(now);
    }
    return found && {
      ...found, home: found.home ?? null, world, name: world && name ? name : found.title ? titleOf(found.title) : nameOf(url),
    };
  };
  const named = (found) => {
    if (found && gone) app.tellWorld('That world isn\'t kept here any more.');
    return found && app.world ? { ...found, title: app.world.name } : found;
  };
  if (app.xr) {
    const found = await app.travel(name ? clip(name) : nameOf(url), find);
    // The headset may have come off meanwhile.
    if (found !== null || app.xr || !anyway) return named(found);
  }
  if (!anyway) return null;
  const found = await find();
  // Another link was followed, or back was pressed, while this one was looked at.
  if (heading !== url.href) return false;
  if (!found) return null;
  return (await app.open(found.src, found)) && named(found);
}

/** Gives the tab the new page's name and icon. Call it before the address changes: links are relative to that. */
function relabel({ title, icon }) {
  document.title = title;
  const link = document.querySelector('link[rel~="icon"]');
  if (link) link.href = icon ?? link.href;
}

/** Once the session is over, the browser loads the page that was reached, unless it is there already. */
function landLater(app) {
  if (riding === app) return;
  riding = app;
  // Not when the session ends: another may take its place, to show the person their room.
  app.addEventListener('leave', () => {
    if (riding !== app) return;
    riding = null;
    if (withoutHash(location) !== loaded) location.reload();
  }, { once: true });
}

async function leaveTo(app, url) {
  // Where a browser hands a session on to the next page of a site, ending it first would prevent that.
  const handsOver = url.origin === location.origin && navigator.xr && 'onsessiongranted' in navigator.xr;
  riding = null; // so that `landLater` doesn't load the page being left
  if (!handsOver) await app.leave();
  location.assign(url);
}

/**
 * Goes to `url`, a URL object. In a headset, an experience from the same site opens in place;
 * anything else ends the session and is followed like any link. Asking again for a page that is
 * already on its way does nothing. `replace` takes this page's place in the browser's history.
 */
export async function follow(app, url, { replace = false } = {}) {
  if (!app.xr) {
    if (replace) location.replace(url);
    else location.assign(url);
    return;
  }
  if (heading === url.href) return;
  heading = url.href;
  try {
    let found = null;
    // Whoever is back from a world that couldn't be opened has been told why.
    if (url.origin === location.origin) found = await swap(app, url).catch(() => false);
    if (heading !== url.href || found === false) return;
    if (!found) {
      // It isn't a world.
      await app.parting();
      if (heading !== url.href) return;
      await leaveTo(app, url);
      return;
    }
    if (!found.page) return;
    arrive(app, found, replace);
  } finally {
    if (heading === url.href) heading = null;
  }
}

/** Moves the address on to the page that runs now. `replace` takes the place of the one before, with `left` to go back to. */
function arrive(app, found, replace = false, left = trail().slice(0, -1)) {
  const behind = trail();
  if (!history.state?.[MARK]) history.replaceState({ ...history.state, [MARK]: { trail: behind } }, '');
  relabel(found);
  if (replace) {
    if (left.length < behind.length) older = left.length;
    history.replaceState({ [MARK]: { trail: left } }, '', found.page);
  } else {
    history.pushState({ [MARK]: { trail: [...behind, location.href].slice(-LONGEST_TRAIL) } }, '', found.page);
  }
  reached = trail().length;
  if (app.xr) landLater(app);
  app.arrived();
}

/**
 * Opens a world of this site in place of the one that runs, in a headset and on a page alike, so that
 * whoever asked is still there afterwards. Resolves to false if the person went back, or somewhere else.
 * Rejects, with the old world still running, if it can't be opened. A page with more on it than one world is
 * left like any other when there is no headset. `replace` takes the place of the running one in the browser's
 * history, for when that is gone. `name` is what to call it, if that is known already.
 */
export async function settle(app, url, { replace = false, name = null } = {}) {
  if (!app.xr && !onWorldPage()) {
    if (replace) location.replace(url);
    else location.assign(url);
    return true;
  }
  heading = url.href;
  try {
    const found = await swap(app, url, true, false, name);
    if (!found && found !== false) throw new Error('That world could not be opened. Check the connection.');
    if (!found) return false;
    staying = app;
    arrive(app, found, replace, trail());
    return true;
  } finally {
    if (heading === url.href) heading = null;
  }
}

/** What runs here has another address or name from now on. With `moved` its folder is another too. */
export function nowAt(url, title, moved = false) {
  if (moved ? !isWorld(location.href) : new URL('.', location.href).href !== new URL('.', url).href) return;
  document.title = title;
  history.replaceState(history.state, '', moved ? url : url.hash);
}

/** Back and forward between pages reached in a headset. */
async function moved({ state }) {
  turning = false;
  if (returning) {
    returning = false;
    return;
  }
  if (!state?.[MARK]) {
    // An address of the same page with another world behind it, typed or from a bookmark.
    if (onWorldPage() && ownWorldIn(location)) location.reload();
    return;
  }
  const app = riding ?? staying;
  if (!app?.xr && !staying) {
    if (withoutHash(location) !== loaded) location.reload();
    return;
  }
  const url = new URL(location.href);
  heading = url.href;
  // Without a headset nobody is asked, and the page itself says what is wrong with it.
  const found = await swap(app, url, app === staying).catch(() => (app.xr ? false : null));
  if (heading !== url.href) return;
  heading = null;
  if (found) {
    reached = trail().length;
    relabel(found);
    app.arrived();
  } else if (found === false) {
    // They stayed where they were, so the address goes back there too.
    const away = reached - trail().length;
    if (away === 0) return;
    returning = true;
    history.go(away);
  } else if (found === null) {
    // Its page is the right one now, even if its experience couldn't be opened.
    if (app.xr) {
      await app.parting();
      await app.leave();
    } else location.reload();
  }
}

globalThis.addEventListener?.('popstate', moved);
