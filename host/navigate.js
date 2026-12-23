// Following a link from one experience to another without taking the headset off.
//
// While a session is open, a link to a page of this site with a <blood-xr> on it swaps that page's
// experience into the running one. The address and title change at once. The rest of the page can't
// be swapped safely, so when the headset comes off the browser loads the page it is now on.

import { ExperienceError } from './core.js';
import { nameOf, titleOf } from './wait.js';

/** The page the browser really loaded, as opposed to the one the address bar has been moved to. */
const loaded = globalThis.location ? withoutHash(location) : '';
/** Marks history entries made here, so that a site's own are left alone. */
const MARK = 'bloodXR';

let riding = null; // the app whose session is carrying the person from page to page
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

/** Where worlds are kept, on a site laid out as this repository is. */
const WORLDS = new URL('../demos/', import.meta.url).href;

function withoutHash(url) {
  return url.href.slice(0, url.href.length - url.hash.length);
}

const isWorld = (href) => href.startsWith(WORLDS) && href.indexOf('/', WORLDS.length) > 0;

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

/**
 * The world that leads to all the others, or null if there is none or this is it. A page says which in
 * the `home` attribute of its <blood-xr>. Those kept where this repository keeps them needn't.
 */
export function homeOf(app) {
  if (!app.base) return null;
  const { home } = app;
  if (home === '' || (home == null && !isWorld(app.base))) return null;
  const url = home == null ? new URL('atrium/', WORLDS) : new URL(home, app.base);
  return url.href === new URL('.', app.base).href ? null : url;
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
 * Swaps in what is at `url`, while the person waits in the room. Resolves to null if there is nothing to swap
 * in, or false if they returned from there or went somewhere else.
 */
function swap(app, url) {
  return app.travel(nameOf(url), async () => {
    const found = await look(url);
    return found && { ...found, home: found.home ?? null, name: found.title ? titleOf(found.title) : nameOf(url) };
  });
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
  app.session.addEventListener('end', () => {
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
    if (url.origin === location.origin) found = await swap(app, url);
    if (heading !== url.href || found === false) return;
    if (!found) {
      await leaveTo(app, url);
      return;
    }
    if (!found.page) return;
    const behind = trail();
    if (!history.state?.[MARK]) history.replaceState({ ...history.state, [MARK]: { trail: behind } }, '');
    relabel(found);
    if (replace) {
      const left = behind.slice(0, -1);
      older = left.length;
      history.replaceState({ [MARK]: { trail: left } }, '', found.page);
    } else {
      history.pushState({ [MARK]: { trail: [...behind, location.href].slice(-LONGEST_TRAIL) } }, '', found.page);
    }
    reached = trail().length;
    landLater(app);
    app.arrived();
  } finally {
    if (heading === url.href) heading = null;
  }
}

/** Back and forward between pages reached in a headset. */
async function moved({ state }) {
  turning = false;
  if (returning) {
    returning = false;
    return;
  }
  if (!state?.[MARK]) return;
  const app = riding;
  if (!app?.xr) {
    if (withoutHash(location) !== loaded) location.reload();
    return;
  }
  const url = new URL(location.href);
  heading = url.href;
  const found = await swap(app, url);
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
    await app.leave();
  }
}

globalThis.addEventListener?.('popstate', moved);
