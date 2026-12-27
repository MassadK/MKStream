// The Movies section: the list kept in memory (Plex is asked again when it may have changed), its rows, the full list
// with sorting and filters, and what is similar to what.
import { bestMedia, lengthText, resolutionText } from './words.js';

/** @typedef {Record<string, any>} Json what Plex says about a movie */
/** @typedef {{ item: Json, id: string, library: import('./libraries.js').Library, genres: Set<string>, hdr: boolean }} Movie */
/** @typedef {ReturnType<typeof createMovies>} Movies */

const PAGE = 1000;
const FRESH_MS = 2 * 60_000;
/** While Plex is still working on a change (a new match), its list is asked for more often. */
const RESTLESS_MS = 60_000;
const RESTLESS_FRESH_MS = 3000;
const ROW_MAX = 40;
const WEEK_S = 7 * 86_400;
const LEAST_SIMILAR = 2.5;

export const SORTS = [{ id: 'new', name: 'Newest first' }, { id: 'name', name: 'Name, A to Z' }, { id: 'rated', name: 'Best rated' }];

const score = (/** @type {Movie} */ m) => Number(m.item.audienceRating ?? m.item.rating ?? 0);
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
  const [genre] = names(item.Genre);
  const facts = [genre ?? '', item.duration ? lengthText(item.duration) : '', item.year ? String(item.year) : '', media && m.hdr ? `${media} HDR` : media];
  return {
    id: m.id,
    title: String(item.title),
    year: item.year ? String(item.year) : '',
    rating: score(m) ? score(m).toFixed(1) : '',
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

/** @param {{ plex: import('./plex.js').Plex, libraries: import('./libraries.js').Libraries, now?: () => number }} options */
export function createMovies({ plex, libraries, now = Date.now }) {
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
      return { item, id, library, genres: was?.genres ?? new Set(names(item.Genre)), hdr: was?.hdr ?? false };
    });
    if (!same) {
      // A list names only a movie's first genres, and not whether it is HDR: Plex's own filters know.
      const byId = new Map(movies.map((m) => [m.id, m]));
      const genres = await plex.get(`/library/sections/${library.key}/genre`, { type: 1 }).then((c) => c.Directory ?? [], () => []);
      await Promise.all([
        each(genres, 4, async (/** @type {Json} */ g) => {
          for (const id of await idsWith(library.key, { genre: g.key })) byId.get(id)?.genres.add(String(g.title));
        }),
        idsWith(library.key, { hdr: 1 }).then((all) => {
          for (const id of all) {
            const m = byId.get(id);
            if (m) m.hdr = true;
          }
        }),
      ]);
    }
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

  /** Every movie in the chosen libraries. @returns {Promise<Movie[]>} */
  const all = async () => (await Promise.all((await libraries.movies()).map(moviesOf))).flat();

  /** @param {Movie[]} movies */
  function genreNames(movies) {
    /** @type {Map<string, number>} */
    const count = new Map();
    for (const m of movies) for (const g of m.genres) count.set(g, (count.get(g) ?? 0) + 1);
    return [...count.keys()].sort(compare);
  }

  /** @param {string} title @param {Movie[]} movies @param {string} [note] */
  const row = (title, movies, note = `${movies.length} ${movies.length === 1 ? 'movie' : 'movies'}`) => ({ title, note, items: movies.slice(0, ROW_MAX).map(card) });

  return {
    all,

    /** One movie, only when it is in a chosen library. @param {string} id */
    async find(id) {
      const m = (await all()).find((x) => x.id === id);
      if (!m) throw Object.assign(new Error('That movie is no longer in the library.'), { status: 404 });
      return m;
    },

    /** The Movies screen: its tabs, and the rows of one of them ('' = just added, else a genre). @param {string} tab */
    async rows(tab) {
      const movies = (await all()).sort(ORDER.new);
      const genres = genreNames(movies);
      const rows = [];
      if (tab && genres.includes(tab)) {
        const some = movies.filter((m) => m.genres.has(tab));
        const unseen = some.filter((m) => !watched(m) && !started(m)).sort(ORDER.rated);
        rows.push(row('Newest', some), row('Best rated', some.filter((m) => score(m)).sort(ORDER.rated).slice(0, ROW_MAX)), row('Not watched yet', unseen));
      } else {
        const age = (/** @type {Movie} */ m) => now() / 1000 - (m.item.addedAt ?? 0);
        const going = movies.filter(started).sort((a, b) => (b.item.lastViewedAt ?? 0) - (a.item.lastViewedAt ?? 0));
        rows.push(
          row('Continue watching', going),
          row('This week', movies.filter((m) => age(m) < WEEK_S)),
          row('This month', movies.filter((m) => age(m) >= WEEK_S && age(m) < 30 * 86_400)),
          row('Added before that', movies.filter((m) => age(m) >= 30 * 86_400).slice(0, ROW_MAX), 'The newest of them'),
        );
      }
      return { total: movies.length, tabs: genres, rows: rows.filter((r) => r.items.length) };
    },

    /** What the filters can be set to. */
    async filters() {
      const movies = await all();
      const has = (/** @type {(m: Movie) => string} */ of) => new Set(movies.map(of));
      const [decades, qualities] = [has(decade), has(quality)];
      return {
        sorts: SORTS,
        genres: genreNames(movies),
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
      const movies = (await all())
        .filter((m) => !theirs || theirs.has(m.id))
        .filter((m) => !genres.size || [...genres].some((g) => m.genres.has(g)))
        .filter((m) => !decades.size || decades.has(decade(m)))
        .filter((m) => !qualities.size || qualities.has(quality(m)))
        .filter((m) => !seen || watched(m) === (seen === 'yes'))
        .sort(ORDER[q.get('sort') ?? ''] ?? ORDER.new);
      return { total: movies.length, items: q.has('count') ? [] : movies.map(card) };
    },

    /** Movies that share the most with one: its director and cast first, then genres (a rare one says more). @param {Movie} m @param {number} max */
    async similar(m, max = 14) {
      const movies = await all();
      /** @type {Map<string, number>} */
      const count = new Map();
      for (const x of movies) for (const g of x.genres) count.set(g, (count.get(g) ?? 0) + 1);
      const shared = (/** @type {Json[] | undefined} */ a, /** @type {Json[] | undefined} */ b) => names(a).filter((n) => names(b).includes(n)).length;
      const closeness = (/** @type {Movie} */ x) => {
        let s = 3 * shared(m.item.Director, x.item.Director) + 1.5 * shared(m.item.Role, x.item.Role) + 4 * shared(m.item.Collection, x.item.Collection);
        for (const g of m.genres) if (x.genres.has(g)) s += 0.5 + Math.log(movies.length / (count.get(g) ?? 1));
        return s - Math.min(1.5, Math.abs((m.item.year ?? 0) - (x.item.year ?? 0)) / 20) + score(x) / 10;
      };
      return movies
        .filter((x) => x.id !== m.id)
        .map((x) => ({ x, s: closeness(x) }))
        .filter(({ s }) => s >= LEAST_SIMILAR)
        .sort((a, b) => b.s - a.s)
        .slice(0, max)
        .map(({ x }) => card(x));
    },

    /** Plex is changing a movie: ask it again soon, for a while. */
    unsettled() {
      restlessUntil = now() + RESTLESS_MS;
      for (const k of kept.values()) k.at = 0;
    },
  };
}
