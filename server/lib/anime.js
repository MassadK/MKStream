// Whether a title is anime. Plex has no such mark, so it is worked out, and the owner can correct it title by title.
import { createStore } from './store.js';

/** @typedef {ReturnType<typeof createAnime>} Anime */

export const ANIME = 'Anime';

/**
 * In a library marked as anime, called anime by Plex, or animation made in Japan.
 * @param {{ library?: { anime?: boolean }, genres: Iterable<string>, countries: Iterable<string> }} title
 */
export function isAnime({ library, genres, countries }) {
  const kinds = new Set(genres);
  return !!library?.anime || kinds.has(ANIME) || (kinds.has('Animation') && new Set(countries).has('Japan'));
}

/** The owner's corrections, by Plex's id. @param {string} file */
export function createAnime(file) {
  const store = createStore(file, { byId: /** @type {Record<string, boolean>} */ ({}) });
  return {
    /** What was corrected: true, false, or undefined for never. */
    async corrections() {
      const { byId } = await store.read();
      return (/** @type {string} */ id) => byId[id];
    },
    /** @param {string} id @param {boolean} on */
    async correct(id, on) {
      await store.change({ byId: { ...(await store.read()).byId, [id]: on } });
    },
  };
}
