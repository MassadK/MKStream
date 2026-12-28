// Which of the owner's Plex libraries MKStream shows, and which are anime. Nothing is shown until it was chosen, and
// everything else in MKStream asks here first, so a library that wasn't chosen never appears.
import { createStore } from './store.js';

/** @typedef {{ key: string, name: string, type: 'movie' | 'show', agent: string, language: string, changed: number, anime?: boolean }} Library anime: marked so by the owner */
/** @typedef {ReturnType<typeof createLibraries>} Libraries */

const FRESH_MS = 60_000;

/** @param {{ plex: import('./plex.js').Plex, file: string }} options */
export function createLibraries({ plex, file }) {
  const chosen = createStore(file, { shown: /** @type {string[]} */ ([]), anime: /** @type {string[]} */ ([]), done: false });
  /** @type {{ at: number, list: Library[] }} */
  let known = { at: 0, list: [] };

  /** Every movie and TV library Plex has. */
  async function all() {
    if (Date.now() - known.at < FRESH_MS) return known.list;
    const list = ((await plex.get('/library/sections')).Directory ?? [])
      .filter((/** @type {any} */ d) => d.type === 'movie' || d.type === 'show')
      .map((/** @type {any} */ d) => ({ key: String(d.key), name: String(d.title), type: d.type, agent: String(d.agent ?? ''), language: String(d.language ?? ''), changed: Number(d.contentChangedAt ?? d.scannedAt ?? 0) }));
    known = { at: Date.now(), list };
    return list;
  }

  /** @param {Library['type']} type @returns {Promise<Library[]>} */
  async function chosenOf(type) {
    const { shown, anime } = await chosen.read();
    if (!shown.length) return [];
    return (await all()).filter((l) => l.type === type && shown.includes(l.key)).map((l) => ({ ...l, anime: anime.includes(l.key) }));
  }

  return {
    /** Whether the owner has been through the choice once. */
    chosenOnce: async () => (await chosen.read()).done,

    /** For the picker: every library, how much is in it, and what was chosen. */
    async describe() {
      const { shown, anime } = await chosen.read();
      const list = await all();
      const counts = await Promise.all(
        list.map((l) => plex.get(`/library/sections/${l.key}/all`, { type: l.type === 'movie' ? 1 : 2, 'X-Plex-Container-Start': 0, 'X-Plex-Container-Size': 0 }).then((c) => Number(c.totalSize ?? 0), () => 0)),
      );
      return list.map((l, i) => ({ key: l.key, name: l.name, type: l.type, count: counts[i], shown: shown.includes(l.key), anime: anime.includes(l.key) }));
    },

    /** @param {{ shown?: unknown, anime?: unknown }} choice */
    async choose({ shown, anime }) {
      const keys = new Set((await all()).map((l) => l.key));
      const clean = (/** @type {unknown} */ v) => (Array.isArray(v) ? v.map(String).filter((k) => keys.has(k)) : []);
      const on = clean(shown);
      await chosen.change({ shown: on, anime: clean(anime).filter((k) => on.includes(k)), done: true });
    },

    /** The chosen film libraries, the ones marked as anime too. */
    movies: () => chosenOf('movie'),
    /** The chosen TV libraries, the ones marked as anime too. */
    shows: () => chosenOf('show'),
  };
}
