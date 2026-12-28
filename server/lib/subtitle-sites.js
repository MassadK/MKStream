// The sites subtitles come from, asked by this PC itself, and the owner's keys for them. The keys stay in the data folder:
// nothing here ever answers with them or puts them in a message.
import { problem } from './details.js';
import { createOpenSubtitles } from './opensubtitles.js';
import { createStore } from './store.js';
import { createSubdl } from './subdl.js';

/** @typedef {Record<string, any>} Json */
/** What a video is, for a site. The ids, title and year are the show's for an episode. @typedef {{ imdb: string, tmdb: string, title: string, year: number, season: number, episode: number, hash: string }} About season, episode: -1 for a film */
/** @typedef {{ ref: string, release: string, hearingImpaired: boolean, forced: boolean, rough: boolean, exact: boolean, score: number }} Offer
 *    ref: what the site needs to send it; rough: translated by a machine; exact: made for this very file */
/** most: as many of its subtitles as one search shows, in both languages together; the owner's choice. */
/** @typedef {{ name: string, most: number, check: () => Promise<void>, find: (about: About, language: 'ar' | 'en') => Promise<Offer[]>, get: (ref: string, about: About) => Promise<{ bytes: Buffer, codec: string }> }} Site */
/** @typedef {{ subdlKey: string, openSubtitlesKey: string, openSubtitlesName: string, openSubtitlesPassword: string }} Keys */
/** @typedef {ReturnType<typeof createSubtitleSites>} SubtitleSites */

/** @type {Keys} */
const NONE = { subdlKey: '', openSubtitlesKey: '', openSubtitlesName: '', openSubtitlesPassword: '' };

/** @param {{ file: string, fetchSite?: typeof fetch }} options file: where the keys are kept */
export function createSubtitleSites({ file, fetchSite = fetch }) {
  const store = createStore(file, NONE);
  /** Made once for the keys there are, so a sign-in is kept. @type {{ of: Keys, sites: { subdl: Site | null, openSubtitles: Site | null } } | null} */
  let made = null;

  /** @param {Keys} keys */
  const make = (keys) => ({
    subdl: keys.subdlKey ? createSubdl({ key: keys.subdlKey, fetchSite }) : null,
    openSubtitles: keys.openSubtitlesKey ? createOpenSubtitles({ key: keys.openSubtitlesKey, name: keys.openSubtitlesName, password: keys.openSubtitlesPassword, fetchSite }) : null,
  });

  async function describe() {
    const keys = await store.read();
    return { subdl: !!keys.subdlKey, openSubtitles: !!keys.openSubtitlesKey, signedIn: !!(keys.openSubtitlesKey && keys.openSubtitlesName) };
  }

  return {
    /** Which are set up, never with what. */
    describe,

    /** Those that are set up. @returns {Promise<Site[]>} */
    async ready() {
      const keys = await store.read();
      if (made?.of !== keys) made = { of: keys, sites: make(keys) };
      return [made.sites.subdl, made.sites.openSubtitles].filter((s) => s !== null);
    },

    /** Keeps the keys for one site once it takes them; an empty key forgets it. @param {Json} said */
    async set({ site, key, name, password }) {
      const text = (/** @type {unknown} */ v) => (typeof v === 'string' ? v.trim().slice(0, 300) : '');
      const [k, n] = [text(key), text(name)];
      const p = typeof password === 'string' ? password.slice(0, 300) : '';
      if (/[^\x21-\x7e]/.test(k)) throw problem('That is not a whole key. Copy it again.', 400);
      if (site === 'subdl') {
        const part = { subdlKey: k };
        if (k) await make({ ...NONE, ...part }).subdl?.check();
        await store.change(part);
      } else if (site === 'openSubtitles') {
        if (k && !n !== !p) throw problem('Type both the user name and the password.', 400);
        const part = { openSubtitlesKey: k, openSubtitlesName: k && n, openSubtitlesPassword: k && p };
        if (k) await make({ ...NONE, ...part }).openSubtitles?.check();
        await store.change(part);
      } else throw problem('no such site', 404);
      return describe();
    },
  };
}
