// One movie: its page, playing it, and Plex's "Fix match".
import { aboutTitle, createDetails, partPicture } from './details.js';
import { card } from './movies.js';
import { createPlayback } from './playback.js';
import { pictureOf } from './shelf.js';
import { DOLBY_VISION, fileFacts, hdrText, imdbScore, streams } from './words.js';
import { bestMedia } from './versions.js';

/** @typedef {Record<string, any>} Json */
/** @typedef {import('./movies.js').Movie} Movie */

/**
 * @param {{ plex: import('./plex.js').Plex, movies: import('./movies.js').Movies, matching: ReturnType<typeof import('./matching.js').createMatching>,
 *   tools: import('./playback.js').Tools, switches: import('./switches.js').Switches }} options
 */
export function createMovie({ plex, movies, matching, tools, switches }) {
  const details = createDetails({ plex, gone: 'That movie is no longer in the library.' });

  /** Everything Plex knows about a movie in a chosen library. @param {string} id @param {boolean} [again] @returns {Promise<{ m: Movie, item: Json }>} */
  const full = async (id, again) => ({ m: await movies.find(id), item: await details.of(id, again) });

  const playback = createPlayback({
    plex,
    tools,
    api: '/api/movies',
    media: '/media/movie',
    stream: '/stream/movie',
    wanted: switches.of,
    isAnime: async (id) => (await movies.find(id)).anime,
    full: async (id, again) => (await full(id, again)).item,
    listed: async (id) => (await movies.find(id)).item,
  });

  /** The movies in the same collection, in Plex's order, among the chosen libraries. @param {Movie} m @param {Json} item */
  async function collection(m, item) {
    const c = item.Collection?.[0];
    if (!c?.id) return null;
    const found = await plex.get(`/library/sections/${m.library.key}/all`, { type: 1, collection: c.id }).catch(() => /** @type {Json} */ ({}));
    const ids = new Set((found.Metadata ?? []).map((/** @type {Json} */ i) => String(i.ratingKey)));
    const items = (await movies.all()).filter((x) => ids.has(x.id)).sort((a, b) => (a.item.year ?? 0) - (b.item.year ?? 0));
    return items.length > 1 ? { name: String(c.tag), items: items.map(card) } : null;
  }

  return {
    ...playback,

    /** @param {string} id */
    async page(id) {
      const { m, item } = await full(id, true);
      const media = bestMedia(item);
      const hdr = media ? hdrText(streams(media, 1)[0]) : '';
      return {
        ...card({ ...m, item, rating: imdbScore(item) || m.rating, hdr: m.hdr || !!hdr, hdrName: hdr === DOLBY_VISION ? hdr : undefined }),
        ...aboutTitle(id, item),
        resumeMs: Number(item.viewOffset ?? 0),
        durationMs: Number(item.duration ?? 0),
        directors: (item.Director ?? []).map((/** @type {Json} */ d) => String(d.tag)),
        file: fileFacts(item, media),
        fileName: String(media?.Part?.[0]?.file ?? '').split(/[\\/]/).at(-1),
        anime: m.anime,
        ...(await playback.switches(id, item)),
        collection: await collection(m, item),
      };
    },

    /** Gets the Dolby Vision of every movie ready, one after the other. */
    async prepareAll() {
      for (const m of await movies.all()) if (m.item.Media?.some((/** @type {Json} */ x) => x.container === 'mkv' && x.videoResolution === '4k')) await playback.ahead(m.id, true).catch(() => {});
    },

    /** What Plex thinks it could be. @param {string} id @param {string} text a name typed by hand, '' for Plex's own guesses */
    async matches(id, text) {
      const { m, item } = await full(id);
      return matching.find(m, item.guid, text);
    },

    /** Tells Plex which movie it is. @param {string} id @param {string} guid @param {string} name */
    async match(id, guid, name) {
      await movies.find(id);
      return matching.set(id, guid, name, () => {
        movies.unsettled();
        details.forget(id);
      });
    },

    /** Where Plex has one of a movie's pictures. @param {string} id @param {string} kind */
    async pictureSource(id, kind) {
      const { item } = await movies.find(id);
      return partPicture(/^(person|extra)-/.test(kind) ? (await full(id)).item : {}, kind) || String(pictureOf(item, kind) || pictureOf(details.kept(id) ?? {}, kind));
    },
  };
}
