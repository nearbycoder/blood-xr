// What the tests of somebody's own worlds share: a world with something of everything, and a place to keep it.
import { begin } from '../../host/worlds/format.js';

export const PICTURE = 'data:image/webp;base64,UklGRg==';
export const full = () => ({
  ...begin({ name: 'Harbour', about: 'A foggy harbour at night' }), stand: { at: [1, 0, -2], turn: 90 }, code: 'c0de', saves: { score: '12' }, picture: PICTURE,
  changes: { version: 1, added: [{ is: 'lamp', position: [0, 1, 0] }], env: { fog: 0.5 } },
});

/** An IndexedDB with as much in it as the shelf uses. `fault` may refuse a write. */
export function database() {
  const kept = { cards: new Map(), worlds: new Map(), versions: new Map() };
  const state = { fault: null, kept };
  const answer = (result) => { const r = { result }; setTimeout(() => r.onsuccess?.()); return r; };
  const db = {
    createObjectStore() {}, objectStoreNames: { contains: () => false },
    transaction(names, mode) {
      const copy = Object.fromEntries(names.map((n) => [n, new Map(kept[n])]));
      const all = {
        objectStore: (n) => ({
          getAll: () => answer([...copy[n].values()]), get: (id) => answer(structuredClone(copy[n].get(id))),
          put: (v) => { copy[n].set(v.id, structuredClone(v)); }, delete: (id) => { copy[n].delete(id); },
        }),
        abort() { this.over = true; },
      };
      setTimeout(() => {
        if (all.over) return;
        if (mode === 'readwrite' && state.fault) { all.error = state.fault; all.onabort?.(); return; }
        Object.assign(kept, copy);
        all.oncomplete?.();
      }, 15);
      return all;
    },
  };
  state.open = () => { const r = { result: db }; setTimeout(() => { r.onupgradeneeded?.(); r.onsuccess?.(); }); return r; };
  return state;
}
