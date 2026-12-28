// The Movies section: the list kept in memory (Plex is asked again when it may have changed), its rows, and the full
// list with sorting and filters.
import { ANIME, isAnime } from './anime.js';
import { bestMedia, lengthText, resolutionText } from './words.js';

/** @typedef {Record<string, any>} Json what Plex says about a movie */
/** @typedef {{ item: Json, id: string, library: import('./libraries.js').Library, genres: Set<string>, hdr: boolean, japanese: boolean, anime: boolean, rating: string }} Movie rating: IMDb's, '' for none */
/** @typedef {ReturnType<typeof createMovies>} Movies */

const PAGE = 1000;
const FRESH_MS = 2 * 60_000;
/** While Plex is still working on a change (a new match), its list is asked for more often. */
const RESTLESS_MS = 60_000;
const RESTLESS_FRESH_MS = 3000;
const ROW_MAX = 40;
const WEEK_S = 7 * 86_400;
/** Shorter rows of a genre are left out: the full list has them. */
const GENRE_LEAST = 5;
const GENRE_MAX = 20;
/** The first look may wait this long for scores; the rest come with the next look. */
const SCORES_WAIT_MS = 6000;

export const SORTS = [{ id: 'new', name: 'Newest first' }, { id: 'name', name: 'Name, A to Z' }, { id: 'rated', name: 'Best rated' }];

const score = (/** @type {Movie} */ m) => Number(m.rating);
const names = (/** @type {Json[] | undefined} */ tags) => (tags ?? []).map((t) => String(t.tag));
const nameOf = (/** @type {Movie} */ m) => String(m.item.titleSort ?? m.item.title);
/** Words are compared as people do: "é" beside "e", "Part 2" before "Part 10". */
const { compare } = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });

/** @type {Record<string, (a: Movie, b: Movie) => number>} */
const ORDER = {
  new: (a, b) => (b.item.addedAt ?? 0) - (a.item.addedAt ?? 0) || Number(b.id) - Number(a.id),
  name: (a, b) => compare(nameOf(a), nameOf(b)),
  rated: (a, b) => score(b) - score(a) || compare(nameOf(a), nameOf(b)),
};

const watched = (/** @type {Movie} */ m) => (m.item.viewCount ?? 0) > 0;
const started = (/** @type {Movie} */ m) => (m.item.viewOffset ?? 0) > 0;
const decade = (/** @type {Movie} */ m) => (m.item.year ? `${Math.floor(m.item.year / 10) * 10}s` : '');
const quality = (/** @type {Movie} */ m) => {
  const r = resolutionText(bestMedia(m.item));
  return r === '4K' || r === '8K' ? '4K' : r === '1080p' ? r : r ? 'Lower' : '';
};
const logoOf = (/** @type {Json} */ item) => (item.Image ?? []).find((/** @type {Json} */ i) => i.type === 'clearLogo')?.url ?? '';

/** Where Plex has a movie's picture ('' for none). @param {Json} item @param {string} kind */
export const pictureOf = (item, kind) => (kind === 'poster' ? item.thumb : kind === 'art' ? item.art : kind === 'logo' ? logoOf(item) : '') ?? '';

/** Its address for the TV. It changes when the picture does, so the TV never shows an old one. @param {string} id @param {Json} item @param {string} kind */
function pictureLink(id, item, kind) {
  const source = String(pictureOf(item, kind));
  if (!source) return '';
  let sum = 0;
  for (const ch of source) sum = (sum * 31 + ch.charCodeAt(0)) >>> 0;
  return `/pic/${id}/${kind}?v=${sum.toString(36)}`;
}

/** Cut at a word, for the three lines under a title. @param {string} text @param {number} max */
function short(text, max) {
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(' '), max - 30)).replace(/[\s,.;:–-]+$/, '')}…`;
}

/** What the TV shows of a movie in rows and lists. @param {Movie} m */
export function card(m) {
  const { item } = m;
  const media = resolutionText(bestMedia(item));
  const [first] = names(item.Genre);
  const genre = m.anime ? ANIME : first;
  const facts = [genre ?? '', item.duration ? lengthText(item.duration) : '', item.year ? String(item.year) : '', media && m.hdr ? `${media} HDR` : media];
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

/** Runs `job` over a list, a few at a time. @template T @param {T[]} list @param {number} atOnce @param {(one: T) => Promise<void>} job */
async function each(list, atOnce, job) {
  const queue = [...list];
  await Promise.all(Array.from({ length: atOnce }, async () => {
    for (let one = queue.shift(); one !== undefined; one = queue.shift()) await job(one);
  }));
}

/** @param {{ plex: import('./plex.js').Plex, libraries: import('./libraries.js').Libraries, ratings: import('./ratings.js').Ratings, anime: import('./anime.js').Anime, now?: () => number }} options */
export function createMovies({ plex, libraries, ratings, anime, now = Date.now }) {
  /** @typedef {{ at: number, changed: number, movies: Movie[], ids: string }} Kept */
  /** @type {Map<string, Kept>} */
  const kept = new Map();
  /** @type {Map<string, Promise<Movie[]>>} */
  const loading = new Map();
  let restlessUntil = 0;

  /** Every movie of a library that fits the filter. @param {string} key @param {Record<string, string | number>} [filter] */
  async function list(key, filter = {}) {
    /** @type {Json[]} */
    const out = [];
    for (;;) {
      const c = await plex.get(`/library/sections/${key}/all`, { type: 1, ...filter, 'X-Plex-Container-Start': out.length, 'X-Plex-Container-Size': PAGE });
      const page = c.Metadata ?? [];
      out.push(...page);
      if (page.length < PAGE) return out;
    }
  }
  /** Their ids. A filter this Plex doesn't know finds nothing. @param {string} key @param {Record<string, string | number>} filter */
  const idsWith = (key, filter) => list(key, filter).then((all) => all.map((i) => String(i.ratingKey)), () => /** @type {string[]} */ ([]));

  /** @param {import('./libraries.js').Library} library @returns {Promise<Movie[]>} */
  async function load(library) {
    const old = kept.get(library.key);
    const items = await list(library.key);
    const ids = items.map((i) => i.ratingKey).join();
    const same = old && old.changed === library.changed && old.ids === ids && now() > restlessUntil;
    const before = new Map(same ? old.movies.map((m) => [m.id, m]) : []);
    const movies = items.map((item) => {
      const id = String(item.ratingKey);
      const was = before.get(id);
      return { item, id, library, genres: was?.genres ?? new Set(names(item.Genre)), hdr: was?.hdr ?? false, japanese: was?.japanese ?? false, anime: false, rating: '' };
    });
    if (!same) {
      // A list names only a movie's first genres, and not whether it is HDR: Plex's own filters know.
      const byId = new Map(movies.map((m) => [m.id, m]));
      const tags = (/** @type {string} */ kind) => plex.get(`/library/sections/${library.key}/${kind}`, { type: 1 }).then((c) => /** @type {Json[]} */ (c.Directory ?? []), () => []);
      const [genres, countries] = await Promise.all([tags('genre'), tags('country')]);
      const japan = countries.find((c) => c.title === 'Japan');
      const mark = (/** @type {string[]} */ all, /** @type {(m: Movie) => void} */ how) => {
        for (const id of all) {
          const m = byId.get(id);
          if (m) how(m);
        }
      };
      await Promise.all([
        each(genres, 4, async (/** @type {Json} */ g) => {
          for (const id of await idsWith(library.key, { genre: g.key })) byId.get(id)?.genres.add(String(g.title));
        }),
        idsWith(library.key, { hdr: 1 }).then((all) => mark(all, (m) => (m.hdr = true))),
        japan && idsWith(library.key, { country: japan.key }).then((all) => mark(all, (m) => (m.japanese = true))),
      ]);
    }
    await Promise.race([ratings.learn(items), new Promise((done) => setTimeout(done, SCORES_WAIT_MS).unref())]);
    kept.set(library.key, { at: now(), changed: library.changed, movies, ids });
    return movies;
  }

  /** @param {import('./libraries.js').Library} library */
  function moviesOf(library) {
    const have = kept.get(library.key);
    const fresh = now() < restlessUntil ? RESTLESS_FRESH_MS : FRESH_MS;
    if (have && now() - have.at < fresh) return have.movies;
    let running = loading.get(library.key);
    if (!running) {
      running = load(library)
        // Plex is busy or restarting: what was there a moment ago is better than nothing.
        .catch((e) => (have ? have.movies : Promise.reject(e)))
        .finally(() => loading.delete(library.key));
      loading.set(library.key, running);
    }
    return running;
  }

  /** Every movie in the chosen libraries, the ones marked as anime too. @returns {Promise<Movie[]>} */
  async function all() {
    const movies = (await Promise.all((await libraries.movies()).map(moviesOf))).flat();
    const [ratingOf, corrected] = [await ratings.lookup(), await anime.corrections()];
    for (const m of movies) {
      m.rating = ratingOf(m.item);
      m.anime = corrected(m.id) ?? isAnime({ library: m.library, genres: m.genres, countries: m.japanese ? ['Japan'] : [] });
    }
    return movies;
  }

  /** The Movies section's own: not those from a library marked as anime. */
  const own = async () => (await all()).filter((m) => !m.library.anime);

  /** Its genres, anime among them. @param {Movie} m */
  const genresOf = (m) => (m.anime ? new Set([...m.genres, ANIME]) : new Set([...m.genres].filter((g) => g !== ANIME)));

  /** How many movies each genre has. @param {Movie[]} movies */
  function genreCounts(movies) {
    /** @type {Map<string, number>} */
    const count = new Map();
    for (const m of movies) for (const g of genresOf(m)) count.set(g, (count.get(g) ?? 0) + 1);
    return count;
  }

  /** @param {string} title @param {Movie[]} movies @param {string} [note] */
  const row = (title, movies, note = `${movies.length} ${movies.length === 1 ? 'movie' : 'movies'}`) => ({ title, note, items: movies.slice(0, ROW_MAX).map(card) });

  return {
    all,

    /** Every anime film, in whichever chosen library it is. */
    anime: async () => (await all()).filter((m) => m.anime),

    /** One movie, only when it is in a chosen library. @param {string} id */
    async find(id) {
      const m = (await all()).find((x) => x.id === id);
      if (!m) throw Object.assign(new Error('That movie is no longer in the library.'), { status: 404 });
      return m;
    },

    /** The Movies screen: what is going on, what is new, then a row for each genre, the biggest first. */
    async rows() {
      const movies = (await own()).sort(ORDER.new);
      const age = (/** @type {Movie} */ m) => now() / 1000 - (m.item.addedAt ?? 0);
      const going = movies.filter(started).sort((a, b) => (b.item.lastViewedAt ?? 0) - (a.item.lastViewedAt ?? 0));
      const genres = [...genreCounts(movies)].filter(([, n]) => n >= GENRE_LEAST).sort((a, b) => b[1] - a[1]);
      const rows = [
        row('Continue watching', going),
        row('This week', movies.filter((m) => age(m) < WEEK_S)),
        row('This month', movies.filter((m) => age(m) >= WEEK_S && age(m) < 30 * 86_400)),
        row('Added before that', movies.filter((m) => age(m) >= 30 * 86_400).slice(0, ROW_MAX), 'The newest of them'),
        ...genres.map(([name, n]) => {
          // Not seen yet and best liked first: the newest ones are in the rows above.
          const some = movies.filter((m) => genresOf(m).has(name)).sort((a, b) => Number(watched(a)) - Number(watched(b)) || ORDER.rated(a, b));
          return row(name, some.slice(0, GENRE_MAX), `${n} movies`);
        }),
      ];
      return { total: movies.length, rows: rows.filter((r) => r.items.length) };
    },

    /** What the filters can be set to. */
    async filters() {
      const movies = await own();
      const has = (/** @type {(m: Movie) => string} */ of) => new Set(movies.map(of));
      const [decades, qualities] = [has(decade), has(quality)];
      return {
        sorts: SORTS,
        genres: [...genreCounts(movies).keys()].sort(compare),
        decades: [...decades].filter(Boolean).sort().reverse(),
        qualities: ['4K', '1080p', 'Lower'].filter((q) => qualities.has(q)),
      };
    },

    /** The full list, sorted and filtered. @param {URLSearchParams} q */
    async search(q) {
      const some = (/** @type {string} */ name) => new Set((q.get(name) ?? '').split('|').filter(Boolean));
      const [genres, decades, qualities, seen] = [some('genre'), some('decade'), some('quality'), q.get('watched')];
      const person = /^(actor|director):(\d+)$/.exec(q.get('person') ?? '');
      const theirs = person && new Set((await Promise.all((await libraries.movies()).map((l) => idsWith(l.key, { [/** @type {string} */ (person[1])]: /** @type {string} */ (person[2]) })))).flat());
      const movies = (await (theirs ? all() : own()))
        .filter((m) => !theirs || theirs.has(m.id))
        .filter((m) => !genres.size || [...genresOf(m)].some((g) => genres.has(g)))
        .filter((m) => !decades.size || decades.has(decade(m)))
        .filter((m) => !qualities.size || qualities.has(quality(m)))
        .filter((m) => !seen || watched(m) === (seen === 'yes'))
        .sort(ORDER[q.get('sort') ?? ''] ?? ORDER.new);
      return { total: movies.length, items: q.has('count') ? [] : movies.map(card) };
    },

    /** Plex is changing a movie: ask it again soon, for a while. */
    unsettled() {
      restlessUntil = now() + RESTLESS_MS;
      for (const k of kept.values()) k.at = 0;
    },
  };
}
