// The IMDb score of every title. Plex's lists name one score only, often another site's, so the full details are asked
// for the titles that need it, many at a time, and what was found is kept.
import { createStore } from './store.js';
import { imdbScore } from './words.js';

/** @typedef {Record<string, any>} Json */
/** @typedef {ReturnType<typeof createRatings>} Ratings */

const AT_ONCE = 50;
const LINES = 3;
/** Scores move slowly. */
const OLD_MS = 14 * 86_400_000;

/** @param {{ plex: import('./plex.js').Plex, file: string, now?: () => number }} options file: where they are kept */
export function createRatings({ plex, file, now = Date.now }) {
  /** By Plex's id: which title it was (a new match changes it), its score ("" for none), and when it was asked. */
  const store = createStore(file, { byId: /** @type {Record<string, [guid: string, score: string, at: number]>} */ ({}) });
  /** @type {Promise<void>} */
  let last = Promise.resolve();

  /** @param {Json[]} items as Plex lists them */
  async function fetchMissing(items) {
    const { byId } = await store.read();
    const missing = items.filter((i) => {
      const have = byId[i.ratingKey];
      return !imdbScore(i) && !(have && have[0] === String(i.guid) && now() - have[2] < OLD_MS);
    });
    if (!missing.length) return;
    const packs = Array.from({ length: Math.ceil(missing.length / AT_ONCE) }, (_, n) => missing.slice(n * AT_ONCE, (n + 1) * AT_ONCE));
    /** @type {typeof byId} */
    const found = {};
    await Promise.all(Array.from({ length: LINES }, async () => {
      for (let pack = packs.shift(); pack; pack = packs.shift()) {
        // Plex is busy: these are asked again next time.
        const full = await plex.get(`/library/metadata/${pack.map((i) => i.ratingKey).join()}`).catch(() => null);
        for (const i of full?.Metadata ?? []) found[i.ratingKey] = [String(i.guid), imdbScore(i), now()];
      }
    }));
    await store.change({ byId: { ...(await store.read()).byId, ...found } });
  }

  return {
    /**
     * Makes sure the scores of these titles are known, one request for them after the other.
     * @param {Json[]} items as Plex lists them
     */
    learn(items) {
      last = last.then(() => fetchMissing(items)).catch((e) => console.error('scores:', e.message));
      return last;
    },

    /** What is known now, as a function: a title's IMDb score, "7.7", "" for none. */
    async lookup() {
      const { byId } = await store.read();
      return (/** @type {Json} */ item) => {
        const have = byId[item.ratingKey];
        return imdbScore(item) || (have && have[0] === String(item.guid) ? have[1] : '');
      };
    },
  };
}
