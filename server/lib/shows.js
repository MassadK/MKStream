// The TV shows and Anime sections: their rows, with the newest episodes first, and their full lists. Anime also has the
// anime films. A show opens on a page of its own: show.js.
import { ANIME } from './anime.js';
import { card as filmCard } from './movies.js';
import { DAY_S, EPISODE, ORDER, ROW_MAX, SHOW, createShelf, filtersOf, fitting, genreRows, isShow, pictureLink, short, tagNames, watched } from './shelf.js';
import { agoText, lengthText } from './words.js';

/** @typedef {import('./shelf.js').Title} Title */
/** @typedef {import('./shelf.js').Json} Json */
/** @typedef {ReturnType<typeof createShows>} Shows */
/** @typedef {'shows' | 'anime'} Section */

/** The newest episodes looked at in each library: enough for a month of them. */
const NEWEST = 500;
const FRESH_MS = 60_000;
const DRAWN = ['Animation', ANIME];

const plural = (/** @type {number} */ n, /** @type {string} */ one) => `${n} ${one}${n === 1 ? '' : 's'}`;

/** "S3 E8", or "Episode 8" in a show with one season. @param {Json} episode @param {boolean} oneSeason */
export const episodeCode = (episode, oneSeason) =>
  episode.index === undefined ? String(episode.title) : oneSeason ? `Episode ${episode.index}` : episode.parentIndex === 0 ? `Special ${episode.index}` : `S${episode.parentIndex} E${episode.index}`;

/** @param {Json} item a show */
const seasonsOf = (item) => Number(item.seasonCount ?? item.childCount ?? 0);

/** "3 seasons"; with one season, its episodes. @param {number} seasons @param {number} episodes */
export const sizeOf = (seasons, episodes) => (seasons > 1 ? plural(seasons, 'season') : episodes ? plural(episodes, 'episode') : '');

/** What kind of show it is, in a word. Every anime is animation, so that isn't said. @param {Title} t @param {Json} item */
export const kindOf = (t, item) => tagNames(item.Genre).find((g) => !t.anime || !DRAWN.includes(g)) ?? '';

/** What the TV shows of a show in rows and lists. @param {Title} t */
export function showCard(t) {
  const { item } = t;
  return {
    id: t.id,
    series: true,
    title: String(item.title),
    year: item.year ? String(item.year) : '',
    rating: t.rating,
    note: '',
    about: short(String(item.summary ?? ''), 170),
    facts: [kindOf(t, item), sizeOf(seasonsOf(item), Number(item.leafCount ?? 0)), item.year ? String(item.year) : ''].filter(Boolean),
    watched: watched(t),
    progress: 0,
    poster: pictureLink(t.id, item, 'poster'),
    art: pictureLink(t.id, item, 'art'),
    logo: pictureLink(t.id, item, 'logo'),
  };
}

/** @param {Title} t */
const card = (t) => (isShow(t) ? showCard(t) : filmCard(t));

/**
 * @param {{ plex: import('./plex.js').Plex, libraries: import('./libraries.js').Libraries, movies: import('./movies.js').Movies,
 *   ratings: import('./ratings.js').Ratings, anime: import('./anime.js').Anime, now?: () => number }} options
 */
export function createShows({ plex, libraries, movies, ratings, anime, now = Date.now }) {
  const shelf = createShelf({ plex, type: SHOW, libraries: libraries.shows, ratings, anime, gone: 'That show is no longer in the library.', now });
  /** The newest episodes of each library. @type {Map<string, { at: number, changed: number, episodes: Json[] }>} */
  const newest = new Map();

  /** A section's own titles. An anime show in a normal library is in both. @param {Section} section @returns {Promise<Title[]>} */
  async function own(section) {
    const shows = await shelf.all();
    if (section === 'shows') return shows.filter((t) => !t.library.anime);
    return [...shows.filter((t) => t.anime), ...(await movies.anime())];
  }

  /** @param {import('./libraries.js').Library} library */
  async function newestIn(library) {
    const have = newest.get(library.key);
    if (have && have.changed === library.changed && now() - have.at < FRESH_MS) return have.episodes;
    const c = await plex.get(`/library/sections/${library.key}/all`, { type: EPISODE, sort: 'addedAt:desc', 'X-Plex-Container-Start': 0, 'X-Plex-Container-Size': NEWEST }).catch(() => null);
    if (!c) return have?.episodes ?? [];
    const episodes = /** @type {Json[]} */ (c.Metadata ?? []);
    newest.set(library.key, { at: now(), changed: library.changed, episodes });
    return episodes;
  }

  /** What Plex would go on with: the episode that was left, or the one after the last one seen. @param {import('./libraries.js').Library} library */
  const goingOnIn = (library) => plex.get(`/library/sections/${library.key}/onDeck`).then((c) => /** @type {Json[]} */ (c.Metadata ?? []), () => []);

  /** @param {string} title @param {object[]} items @param {string} note */
  const row = (title, items, note) => ({ title, note, items: items.slice(0, ROW_MAX) });

  /** What was being watched, the latest first. @param {Map<string, Title>} byId @param {Json[]} episodes */
  function goingOn(byId, episodes) {
    /** @type {{ at: number, card: object }[]} */
    const all = [];
    const had = new Set();
    for (const e of episodes) {
      const t = byId.get(String(e.grandparentRatingKey));
      if (!t || had.has(t.id)) continue;
      had.add(t.id);
      const code = episodeCode(e, seasonsOf(t.item) <= 1);
      const left = e.viewOffset ? Number(e.duration ?? 0) - e.viewOffset : 0;
      all.push({
        at: Number(e.lastViewedAt ?? t.item.lastViewedAt ?? 0),
        card: { ...showCard(t), note: left > 0 ? `${code}, ${lengthText(left)} left` : `${code} is next`, progress: left > 0 ? Math.min(1, e.viewOffset / e.duration) : 0 },
      });
    }
    for (const t of byId.values()) if (!isShow(t) && t.item.viewOffset > 0) all.push({ at: Number(t.item.lastViewedAt ?? 0), card: filmCard(t) });
    return all.sort((a, b) => b.at - a.at).map((x) => x.card);
  }

  return {
    find: shelf.find,
    unsettled: shelf.unsettled,
    ids: async () => (await shelf.all()).map((t) => t.id),
    has: async (/** @type {string} */ id) => (await shelf.all()).some((t) => t.id === id),

    /** The section's screen: what is going on, what came lately, then a row for each genre. @param {Section} section */
    async rows(section) {
      const titles = (await own(section)).sort(ORDER.new);
      const byId = new Map(titles.map((t) => [t.id, t]));
      const from = [...new Map(titles.filter(isShow).map((t) => [t.library.key, t.library])).values()];
      const [fresh, onDeck] = await Promise.all([Promise.all(from.map(newestIn)), Promise.all(from.map(goingOnIn))]);

      /** Each show's new episodes, the newest first. @type {Map<string, Json[]>} */
      const came = new Map();
      const age = (/** @type {number | undefined} */ at) => now() / 1000 - (at ?? 0);
      for (const e of fresh.flat()) {
        const id = String(e.grandparentRatingKey);
        if (byId.has(id) && age(e.addedAt) < 30 * DAY_S) came.set(id, [...(came.get(id) ?? []), e]);
      }
      /** @param {number} least @param {number} most days */
      const between = (least, most) => {
        const some = titles.map((t) => ({ t, at: Number((isShow(t) ? came.get(t.id)?.[0]?.addedAt : t.item.addedAt) ?? 0) })).filter(({ at }) => at && age(at) >= least * DAY_S && age(at) < most * DAY_S);
        return some.sort((a, b) => b.at - a.at).map(({ t, at }) => {
          if (!isShow(t)) return filmCard(t);
          const many = (came.get(t.id) ?? []).filter((e) => age(e.addedAt) < most * DAY_S);
          const what = many.length === 1 ? episodeCode(/** @type {Json} */ (many[0]), seasonsOf(t.item) <= 1) : plural(many.length, 'episode');
          return { ...showCard(t), note: `${what}, ${agoText(at, now())}` };
        });
      };
      const word = section === 'anime' ? 'title' : 'show';
      const [week, month] = [between(0, 7), between(7, 30)];
      const before = titles.filter((t) => isShow(t) && !came.has(t.id));
      const films = titles.filter((t) => !isShow(t));
      const going = goingOn(byId, onDeck.flat());
      const rows = [
        row('Continue watching', going, plural(going.length, word)),
        row('This week', week, plural(week.length, word)),
        row('This month', month, plural(month.length, word)),
        row(week.length || month.length ? 'Added before that' : 'Newest', before.slice(0, ROW_MAX).map(card), 'The newest of them'),
        row('Anime movies', films.slice(0, ROW_MAX).map(card), plural(films.length, 'movie')),
        ...genreRows(titles, section === 'anime' ? DRAWN : []).map((g) => row(g.name, g.titles.map(card), plural(g.count, word))),
      ];
      return { total: titles.length, rows: rows.filter((r) => r.items.length) };
    },

    /** What the filters can be set to. Quality isn't one: Plex keeps it with each episode. @param {Section} section */
    filters: async (section) => ({ ...filtersOf(await own(section)), qualities: [] }),

    /** The full list, sorted and filtered. @param {Section} section @param {URLSearchParams} q */
    async search(section, q) {
      const person = q.get('person');
      const titles = fitting(await (person ? shelf.with(person) : own(section)), q);
      return { total: titles.length, items: q.has('count') ? [] : titles.map(card) };
    },
  };
}
