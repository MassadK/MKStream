// Plex's "Fix match": what a title could be, and telling Plex which it is.
import { createHash } from 'node:crypto';
import { problem } from './details.js';

/** @typedef {Record<string, any>} Json */

const MATCH_WAIT_MS = 20_000;

/** "Dune 1984" is asked for as Dune from 1984, and as it was typed. @param {string} text @param {number} thisYear */
export function searches(text, thisYear) {
  const typed = text.trim().replace(/\s+/g, ' ');
  const m = /^(.+?) \(?((?:19|20)\d\d)\)?$/.exec(typed);
  const out = m && Number(m[2]) <= thisYear + 1 ? [{ title: /** @type {string} */ (m[1]), year: /** @type {string} */ (m[2]) }] : [];
  return [...out, { title: typed, year: '' }];
}

/** @param {{ plex: import('./plex.js').Plex, pause?: (ms: number) => Promise<unknown> }} options */
export function createMatching({ plex, pause = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
  /** Pictures of the last matches shown: only those are fetched. @type {Map<string, string>} */
  const pictures = new Map();
  return {
    /** Where the picture of a match is ('' when it wasn't shown). @param {string} name */
    picture: (name) => pictures.get(name) ?? '',

    /**
     * What Plex thinks a title could be. Looking changes nothing.
     * @param {{ id: string, library: import('./libraries.js').Library }} title @param {string} guid what it is now
     * @param {string} text a name typed by hand, '' for Plex's own guesses
     */
    async find({ id, library }, guid, text) {
      const asks = text.trim()
        ? searches(text, new Date().getFullYear()).map((s) => ({ manual: 1, title: s.title, year: s.year, agent: library.agent, language: library.language }))
        : [{ manual: 1 }];
      const found = await Promise.all(asks.map((q) => plex.get(`/library/metadata/${id}/matches`, q)));
      /** @type {Map<string, Json>} */
      const byGuid = new Map();
      for (const r of found.flatMap((c) => c.SearchResult ?? [])) if (r.guid && !byGuid.has(r.guid)) byGuid.set(r.guid, r);
      if (pictures.size > 500) pictures.clear();
      return {
        items: [...byGuid.values()].slice(0, 20).map((r) => {
          const picture = createHash('sha1').update(String(r.thumb ?? '')).digest('hex').slice(0, 16);
          if (r.thumb) pictures.set(picture, String(r.thumb));
          return { guid: String(r.guid), name: String(r.name), year: r.year ? String(r.year) : '', about: String(r.summary ?? ''), current: r.guid === guid, picture: r.thumb ? `/pic/match/${picture}?v=1` : '' };
        }),
      };
    },

    /** Tells Plex which one it is, and waits until Plex has taken it over. @param {string} id @param {string} guid @param {string} name @param {() => void} changing called once Plex knows */
    async set(id, guid, name, changing) {
      if (!guid || !name) throw problem('which one?', 400);
      await plex.send('PUT', `/library/metadata/${id}/match`, { guid, name });
      changing();
      for (let waited = 0; waited < MATCH_WAIT_MS; waited += 1000) {
        await pause(1000);
        const now = await plex.get(`/library/metadata/${id}`).then((c) => c.Metadata?.[0], (e) => (e.status === 404 ? null : undefined));
        // Plex joined it with one that was already there.
        if (now === null) return { done: true, gone: true };
        if (now?.guid === guid && now.thumb && now.summary) return { done: true, gone: false };
      }
      return { done: false, gone: false };
    },
  };
}
