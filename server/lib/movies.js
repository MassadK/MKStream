// The Movies section: its rows, and the full list with sorting and filters.
import { ANIME } from './anime.js';
import { DAY_S, FILM, ORDER, ROW_MAX, chosenIn, createShelf, filtersOf, fitting, genreRows, pictureLink, short, tagNames, watched } from './shelf.js';
import { lengthText, resolutionText } from './words.js';
import { bestMedia } from './versions.js';

/** @typedef {import('./shelf.js').Title} Movie */
/** @typedef {ReturnType<typeof createMovies>} Movies */

const WEEK_S = 7 * DAY_S;

const started = (/** @type {Movie} */ m) => (m.item.viewOffset ?? 0) > 0;
const quality = (/** @type {Movie} */ m) => {
  const r = resolutionText(bestMedia(m.item));
  return r === '4K' || r === '8K' ? '4K' : r === '1080p' ? r : r ? 'Lower' : '';
};

/** What the TV shows of a movie in rows and lists. @param {Movie} m */
export function card(m) {
  const { item } = m;
  const media = resolutionText(bestMedia(item));
  const [first] = tagNames(item.Genre);
  const genre = m.anime ? ANIME : first;
  const facts = [genre ?? '', item.duration ? lengthText(item.duration) : '', item.year ? String(item.year) : '', media && m.hdr ? `${media} ${m.hdrName ?? 'HDR'}` : media];
  return {
    id: m.id,
    title: String(item.title),
    year: item.year ? String(item.year) : '',
    rating: m.rating,
    about: short(String(item.summary ?? ''), 170),
    facts: facts.filter(Boolean),
    watched: watched(m),
    progress: item.duration && item.viewOffset ? Math.min(1, item.viewOffset / item.duration) : 0,
    poster: pictureLink(m.id, item, 'poster'),
    art: pictureLink(m.id, item, 'art'),
    logo: pictureLink(m.id, item, 'logo'),
  };
}

/** @param {{ plex: import('./plex.js').Plex, libraries: import('./libraries.js').Libraries, ratings: import('./ratings.js').Ratings, anime: import('./anime.js').Anime, now?: () => number }} options */
export function createMovies({ plex, libraries, ratings, anime, now = Date.now }) {
  const shelf = createShelf({ plex, type: FILM, libraries: libraries.movies, ratings, anime, gone: 'That movie is no longer in the library.', now });

  /** The Movies section's own: not those from a library marked as anime. */
  const own = async () => (await shelf.all()).filter((m) => !m.library.anime);

  /** @param {string} title @param {Movie[]} movies @param {string} [note] */
  const row = (title, movies, note = `${movies.length} ${movies.length === 1 ? 'movie' : 'movies'}`) => ({ title, note, items: movies.slice(0, ROW_MAX).map(card) });

  return {
    all: shelf.all,
    find: shelf.find,
    unsettled: shelf.unsettled,

    /** Every anime film, in whichever chosen library it is. */
    anime: async () => (await shelf.all()).filter((m) => m.anime),

    /** The Movies screen: what is going on, what is new, then a row for each genre, the biggest first. */
    async rows() {
      const movies = (await own()).sort(ORDER.new);
      const age = (/** @type {Movie} */ m) => now() / 1000 - (m.item.addedAt ?? 0);
      const going = movies.filter(started).sort((a, b) => (b.item.lastViewedAt ?? 0) - (a.item.lastViewedAt ?? 0));
      const rows = [
        row('Continue watching', going),
        row('This week', movies.filter((m) => age(m) < WEEK_S)),
        row('This month', movies.filter((m) => age(m) >= WEEK_S && age(m) < 30 * DAY_S)),
        row('Added before that', movies.filter((m) => age(m) >= 30 * DAY_S).slice(0, ROW_MAX), 'The newest of them'),
        ...genreRows(movies).map((g) => row(g.name, g.titles, `${g.count} movies`)),
      ];
      return { total: movies.length, rows: rows.filter((r) => r.items.length) };
    },

    /** What the filters can be set to. */
    async filters() {
      const movies = await own();
      const qualities = new Set(movies.map(quality));
      return { ...filtersOf(movies), qualities: ['4K', '1080p', 'Lower'].filter((q) => qualities.has(q)) };
    },

    /** The full list, sorted and filtered. @param {URLSearchParams} q */
    async search(q) {
      const [person, qualities] = [q.get('person'), chosenIn(q, 'quality')];
      const movies = fitting(await (person ? shelf.with(person) : own()), q).filter((m) => !qualities.size || qualities.has(quality(m)));
      return { total: movies.length, items: q.has('count') ? [] : movies.map(card) };
    },
  };
}
