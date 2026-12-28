// What the sections have in common: the titles of the chosen libraries kept in memory (Plex is asked again when they may
// have changed), and sorting, filtering and describing them.
import { ANIME, isAnime } from './anime.js';

/** @typedef {Record<string, any>} Json what Plex says about a title */
/** @typedef {import('./libraries.js').Library} Library */
/** @typedef {{ item: Json, id: string, library: Library, genres: Set<string>, hdr: boolean, hdrName?: string, japanese: boolean, anime: boolean, rating: string }} Title a film or a show; rating: IMDb's, '' for none */
/** @typedef {ReturnType<typeof createShelf>} Shelf */

const PAGE = 1000;
const FRESH_MS = 2 * 60_000;
/** While Plex is still working on a change (a new match), its list is asked for more often. */
const RESTLESS_MS = 60_000;
const RESTLESS_FRESH_MS = 3000;
/** The first look may wait this long for scores; the rest come with the next look. */
const SCORES_WAIT_MS = 6000;
export const ROW_MAX = 40;
export const DAY_S = 86_400;
/** Shorter rows of a genre are left out: the full list has them. */
const GENRE_LEAST = 5;
const GENRE_MAX = 20;

export const FILM = 1;
export const SHOW = 2;
export const EPISODE = 4;

export const SORTS = [{ id: 'new', name: 'Newest first' }, { id: 'name', name: 'Name, A to Z' }, { id: 'rated', name: 'Best rated' }];

/** Words are compared as people do: "é" beside "e", "Part 2" before "Part 10". */
const { compare } = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });
const score = (/** @type {Title} */ t) => Number(t.rating);
const nameOf = (/** @type {Title} */ t) => String(t.item.titleSort ?? t.item.title);
export const isShow = (/** @type {Title} */ t) => t.library.type === 'show';
export const tagNames = (/** @type {Json[] | undefined} */ tags) => (tags ?? []).map((t) => String(t.tag));

/** @type {Record<string, (a: Title, b: Title) => number>} */
export const ORDER = {
  new: (a, b) => (b.item.addedAt ?? 0) - (a.item.addedAt ?? 0) || Number(b.id) - Number(a.id),
  name: (a, b) => compare(nameOf(a), nameOf(b)),
  rated: (a, b) => score(b) - score(a) || compare(nameOf(a), nameOf(b)),
};

/** Seen to the end: a show when every episode was. @param {Title} t */
export const watched = (t) => (isShow(t) ? t.item.leafCount > 0 && (t.item.viewedLeafCount ?? 0) >= t.item.leafCount : (t.item.viewCount ?? 0) > 0);
const decade = (/** @type {Title} */ t) => (t.item.year ? `${Math.floor(t.item.year / 10) * 10}s` : '');

/** Its genres, anime among them. @param {Title} t */
export const genresOf = (t) => (t.anime ? new Set([...t.genres, ANIME]) : new Set([...t.genres].filter((g) => g !== ANIME)));

/** How many titles each genre has. @param {Title[]} titles */
function genreCounts(titles) {
  /** @type {Map<string, number>} */
  const count = new Map();
  for (const t of titles) for (const g of genresOf(t)) count.set(g, (count.get(g) ?? 0) + 1);
  return count;
}

/**
 * A row for each genre, the biggest first: not seen yet and best liked before the others.
 * @param {Title[]} titles @param {string[]} [without] genres everything here has
 */
export function genreRows(titles, without = []) {
  return [...genreCounts(titles)]
    .filter(([name, n]) => n >= GENRE_LEAST && !without.includes(name))
    .sort((a, b) => b[1] - a[1])
    .map(([name, n]) => ({ name, count: n, titles: titles.filter((t) => genresOf(t).has(name)).sort((a, b) => Number(watched(a)) - Number(watched(b)) || ORDER.rated(a, b)).slice(0, GENRE_MAX) }));
}

/** What a list of these can be filtered by. @param {Title[]} titles */
export const filtersOf = (titles) => ({
  sorts: SORTS,
  genres: [...genreCounts(titles).keys()].sort(compare),
  decades: [...new Set(titles.map(decade))].filter(Boolean).sort().reverse(),
});

/** "genre=Drama|Crime" as a set. @param {URLSearchParams} q @param {string} name */
export const chosenIn = (q, name) => new Set((q.get(name) ?? '').split('|').filter(Boolean));

/** The titles that fit what was asked for, in its order. @param {Title[]} titles @param {URLSearchParams} q */
export function fitting(titles, q) {
  const [genres, decades, seen] = [chosenIn(q, 'genre'), chosenIn(q, 'decade'), q.get('watched')];
  return titles
    .filter((t) => !genres.size || [...genresOf(t)].some((g) => genres.has(g)))
    .filter((t) => !decades.size || decades.has(decade(t)))
    .filter((t) => !seen || watched(t) === (seen === 'yes'))
    .sort(ORDER[q.get('sort') ?? ''] ?? ORDER.new);
}

/** Cut at a word, for the lines under a title. @param {string} text @param {number} max */
export function short(text, max) {
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(' '), max - 30)).replace(/[\s,.;:–-]+$/, '')}…`;
}

const logoOf = (/** @type {Json} */ item) => (item.Image ?? []).find((/** @type {Json} */ i) => i.type === 'clearLogo')?.url ?? '';

/** Where Plex has a title's picture ('' for none). @param {Json} item @param {string} kind */
export const pictureOf = (item, kind) => (kind === 'poster' || kind === 'still' ? item.thumb : kind === 'art' ? item.art : kind === 'logo' ? logoOf(item) : '') ?? '';

/** Its address for the TV. It changes when the picture does, so the TV never shows an old one. @param {string} id @param {Json} item @param {string} kind */
export function pictureLink(id, item, kind) {
  const source = String(pictureOf(item, kind));
  if (!source) return '';
  let sum = 0;
  for (const ch of source) sum = (sum * 31 + ch.charCodeAt(0)) >>> 0;
  return `/pic/${id}/${kind}?v=${sum.toString(36)}`;
}

/** Runs `job` over a list, a few at a time. @template T @param {T[]} list @param {number} atOnce @param {(one: T) => Promise<void>} job */
async function each(list, atOnce, job) {
  const queue = [...list];
  await Promise.all(Array.from({ length: atOnce }, async () => {
    for (let one = queue.shift(); one !== undefined; one = queue.shift()) await job(one);
  }));
}

/**
 * @param {{ plex: import('./plex.js').Plex, type: typeof FILM | typeof SHOW, libraries: () => Promise<Library[]>,
 *   ratings: import('./ratings.js').Ratings, anime: import('./anime.js').Anime, gone: string, now?: () => number }} options
 *   gone: what to say when a title isn't there
 */
export function createShelf({ plex, type, libraries, ratings, anime, gone, now = Date.now }) {
  /** @type {Map<string, { at: number, changed: number, titles: Title[], ids: string }>} */
  const kept = new Map();
  /** @type {Map<string, Promise<Title[]>>} */
  const loading = new Map();
  let restlessUntil = 0;

  /** Every title of a library that fits the filter. @param {string} key @param {Record<string, string | number>} [filter] */
  async function list(key, filter = {}) {
    /** @type {Json[]} */
    const out = [];
    for (;;) {
      const c = await plex.get(`/library/sections/${key}/all`, { type, ...filter, 'X-Plex-Container-Start': out.length, 'X-Plex-Container-Size': PAGE });
      const page = c.Metadata ?? [];
      out.push(...page);
      if (page.length < PAGE) return out;
    }
  }
  /** Their ids. A filter this Plex doesn't know finds nothing. @param {string} key @param {Record<string, string | number>} filter */
  const idsWith = (key, filter) => list(key, filter).then((all) => all.map((i) => String(i.ratingKey)), () => /** @type {string[]} */ ([]));

  /** @param {Library} library @returns {Promise<Title[]>} */
  async function load(library) {
    const old = kept.get(library.key);
    const items = await list(library.key);
    const ids = items.map((i) => i.ratingKey).join();
    const same = old && old.changed === library.changed && old.ids === ids && now() > restlessUntil;
    const before = new Map(same ? old.titles.map((t) => [t.id, t]) : []);
    const titles = items.map((item) => {
      const id = String(item.ratingKey);
      const was = before.get(id);
      return { item, id, library, genres: was?.genres ?? new Set(tagNames(item.Genre)), hdr: was?.hdr ?? false, japanese: was?.japanese ?? false, anime: false, rating: '' };
    });
    if (!same) {
      // A list names only a title's first genres, and not whether it is HDR: Plex's own filters know.
      const byId = new Map(titles.map((t) => [t.id, t]));
      const tags = (/** @type {string} */ kind) => plex.get(`/library/sections/${library.key}/${kind}`, { type }).then((c) => /** @type {Json[]} */ (c.Directory ?? []), () => []);
      const [genres, countries] = await Promise.all([tags('genre'), tags('country')]);
      const japan = countries.find((c) => c.title === 'Japan');
      const mark = (/** @type {string[]} */ all, /** @type {(t: Title) => void} */ how) => {
        for (const id of all) {
          const t = byId.get(id);
          if (t) how(t);
        }
      };
      await Promise.all([
        each(genres, 4, async (/** @type {Json} */ g) => mark(await idsWith(library.key, { genre: g.key }), (t) => t.genres.add(String(g.title)))),
        type === FILM && idsWith(library.key, { hdr: 1 }).then((all) => mark(all, (t) => (t.hdr = true))),
        japan && idsWith(library.key, { country: japan.key }).then((all) => mark(all, (t) => (t.japanese = true))),
      ]);
    }
    await Promise.race([ratings.learn(items), new Promise((done) => setTimeout(done, SCORES_WAIT_MS).unref())]);
    kept.set(library.key, { at: now(), changed: library.changed, titles, ids });
    return titles;
  }

  /** @param {Library} library */
  function titlesOf(library) {
    const have = kept.get(library.key);
    const fresh = now() < restlessUntil ? RESTLESS_FRESH_MS : FRESH_MS;
    if (have && now() - have.at < fresh) return have.titles;
    let running = loading.get(library.key);
    if (!running) {
      running = load(library)
        // Plex is busy or restarting: what was there a moment ago is better than nothing.
        .catch((e) => (have ? have.titles : Promise.reject(e)))
        .finally(() => loading.delete(library.key));
      loading.set(library.key, running);
    }
    return running;
  }

  /** Every title in the chosen libraries, the ones marked as anime too. @returns {Promise<Title[]>} */
  async function all() {
    const chosen = await libraries();
    const lists = await Promise.all(chosen.map(titlesOf));
    const [ratingOf, corrected] = [await ratings.lookup(), await anime.corrections()];
    return lists.flatMap((titles, i) => {
      // The mark may have changed since the library was read.
      const library = /** @type {Library} */ (chosen[i]);
      for (const t of titles) {
        t.library = library;
        t.rating = ratingOf(t.item);
        t.anime = corrected(t.id) ?? isAnime({ library, genres: t.genres, countries: t.japanese ? ['Japan'] : [] });
      }
      return titles;
    });
  }

  return {
    all,

    /** One title, only when it is in a chosen library. @param {string} id */
    async find(id) {
      const t = (await all()).find((x) => x.id === id);
      if (!t) throw Object.assign(new Error(gone), { status: 404 });
      return t;
    },

    /** Everything with one person in it: "actor:12", "director:7". @param {string} person @returns {Promise<Title[]>} */
    async with(person) {
      const [, kind, id] = /^(actor|director):(\d+)$/.exec(person) ?? [];
      if (!kind || !id) return [];
      const theirs = new Set((await Promise.all((await libraries()).map((l) => idsWith(l.key, { [kind]: id })))).flat());
      return (await all()).filter((t) => theirs.has(t.id));
    },

    /** Plex is changing a title: ask it again soon, for a while. */
    unsettled() {
      restlessUntil = now() + RESTLESS_MS;
      for (const k of kept.values()) k.at = 0;
    },
  };
}
