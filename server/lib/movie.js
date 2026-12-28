// One movie: its page, playing it and keeping its place in Plex, marking it watched, and Plex's "Fix match".
import { createHash } from 'node:crypto';
import { card, pictureOf } from './movies.js';
import { bestMedia, fileFacts, hdrText, imdbScore, lengthText, resolutionText, scores, streams } from './words.js';

/** @typedef {Record<string, any>} Json */
/** @typedef {import('./movies.js').Movie} Movie */

/** Watched from here on, as Plex counts it. */
export const WATCHED_AT = 0.9;
const LIBRARY = 'com.plexapp.plugins.library';
const KEEP_MS = 5 * 60_000;
const KEEP = 60;
/** Sound LG's player leaves silent. */
const SILENT = new Set(['dca', 'dca-ma', 'dts', 'truehd']);
/** Subtitle files that can be read as they are; tracks inside the video come later. */
const READABLE = new Set(['srt', 'subrip', 'vtt', 'webvtt']);
const MATCH_WAIT_MS = 20_000;

/** @param {string} message @param {number} status */
const problem = (message, status) => Object.assign(new Error(message), { status });

/** Arabic first, then English. @param {string} label */
const rank = (label) => (label.startsWith('Arabic') ? 0 : label.startsWith('English') ? 1 : 2);

/** "Dune 1984" is asked for as Dune from 1984, and as it was typed. @param {string} text @param {number} thisYear */
export function searches(text, thisYear) {
  const typed = text.trim().replace(/\s+/g, ' ');
  const m = /^(.+?) \(?((?:19|20)\d\d)\)?$/.exec(typed);
  const out = m && Number(m[2]) <= thisYear + 1 ? [{ title: /** @type {string} */ (m[1]), year: /** @type {string} */ (m[2]) }] : [];
  return [...out, { title: typed, year: '' }];
}

/** @param {{ plex: import('./plex.js').Plex, movies: import('./movies.js').Movies, pause?: (ms: number) => Promise<unknown> }} options */
export function createMovie({ plex, movies, pause = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
  /** Everything Plex knows about a movie, kept for a moment. @type {Map<string, { at: number, item: Json }>} */
  const kept = new Map();
  /** Pictures of the last matches shown: only those are fetched. @type {Map<string, string>} */
  const matchPictures = new Map();
  /** Movies that reached the end in this play. @type {Set<string>} */
  const finished = new Set();

  /** @param {string} id @param {boolean} [again] ask Plex even when it is still kept @returns {Promise<{ m: Movie, item: Json }>} */
  async function full(id, again = false) {
    const m = await movies.find(id);
    const have = kept.get(id);
    if (have && !again && Date.now() - have.at < KEEP_MS) return { m, item: have.item };
    const item = (await plex.get(`/library/metadata/${id}`, { includeExtras: 1 })).Metadata?.[0];
    if (!item) throw problem('That movie is no longer in the library.', 404);
    kept.delete(id);
    kept.set(id, { at: Date.now(), item });
    if (kept.size > KEEP) kept.delete(/** @type {string} */ (kept.keys().next().value));
    return { m, item };
  }

  const extras = (/** @type {Json} */ item) => /** @type {Json[]} */ (item.Extras?.Metadata ?? []).filter((x) => x.Media?.[0]?.Part?.[0]?.key);

  /** The people on the page: the cast, then who directed it. @param {Json} item */
  function people(item) {
    const one = (/** @type {Json} */ p, /** @type {string} */ kind, /** @type {string} */ role) => ({ id: p.id ? `${kind}:${p.id}` : '', name: String(p.tag), role, thumb: String(p.thumb ?? '') });
    return [
      ...(item.Role ?? []).slice(0, 24).map((/** @type {Json} */ p) => one(p, 'actor', String(p.role ?? ''))),
      ...(item.Director ?? []).map((/** @type {Json} */ p) => one(p, 'director', 'Director')),
    ];
  }

  /** The movies in the same collection, in Plex's order, among the chosen libraries. @param {Movie} m @param {Json} item */
  async function collection(m, item) {
    const c = item.Collection?.[0];
    if (!c?.id) return null;
    const found = await plex.get(`/library/sections/${m.library.key}/all`, { type: 1, collection: c.id }).catch(() => /** @type {Json} */ ({}));
    const ids = new Set((found.Metadata ?? []).map((/** @type {Json} */ i) => String(i.ratingKey)));
    const items = (await movies.all()).filter((x) => ids.has(x.id)).sort((a, b) => (a.item.year ?? 0) - (b.item.year ?? 0));
    return items.length > 1 ? { name: String(c.tag), items: items.map(card) } : null;
  }

  /** @param {string} id */
  async function page(id) {
    const { m, item } = await full(id, true);
    const media = bestMedia(item);
    const at = Number(item.viewOffset ?? 0);
    const basic = card({ ...m, item, rating: imdbScore(item) || m.rating, hdr: m.hdr || (!!media && !!hdrText(streams(media, 1)[0])) });
    const list = extras(item);
    const trailer = list.findIndex((x) => x.subtype === 'trailer');
    const v = item.updatedAt ?? 0;
    return {
      ...basic,
      summary: String(item.summary ?? ''),
      tagline: String(item.tagline ?? ''),
      resumeMs: at,
      durationMs: Number(item.duration ?? 0),
      directors: (item.Director ?? []).map((/** @type {Json} */ d) => String(d.tag)),
      cast: people(item).map((p, i) => ({ id: p.id, name: p.name, role: p.role, picture: p.thumb ? `/pic/${id}/person-${i}?v=${v}` : '' })),
      extras: list.map((x, i) => ({ id: String(i), title: String(x.title), length: x.duration ? lengthText(x.duration) : '', picture: x.thumb ? `/pic/${id}/extra-${i}?v=${v}` : '' })),
      trailer: trailer < 0 ? '' : String(trailer),
      file: fileFacts(item),
      fileName: String(media?.Part?.[0]?.file ?? '').split(/[\\/]/).at(-1),
      scores: scores(item),
      age: String(item.contentRating ?? ''),
      anime: m.anime,
      genres: (item.Genre ?? []).map((/** @type {Json} */ g) => String(g.tag)),
      collection: await collection(m, item),
    };
  }

  /** What the TV's player needs. @param {string} id @param {string} extra an extra's number, '' for the movie itself */
  async function play(id, extra) {
    const { item } = await full(id, extra === '');
    const what = extra === '' ? item : extras(item)[Number(extra)];
    const media = what && (extra === '' ? bestMedia(what) : what.Media[0]);
    if (!media?.Part?.[0]) throw problem('Plex has no file for this one.', 404);
    const sounds = streams(media, 2);
    const sound = sounds.find((s) => s.selected) ?? sounds.find((s) => s.default) ?? sounds[0];
    const subtitles = extra === '' ? streams(media, 3).filter((s) => s.key && READABLE.has(String(s.codec))) : [];
    return {
      title: String(what.title),
      path: `/media/movie/${id}${extra === '' ? '' : `/extra/${extra}`}`,
      art: '',
      facts: [resolutionText(media)].filter(Boolean),
      about: '',
      width: Number(media.width ?? 0),
      height: Number(media.height ?? 0),
      durationMs: Number(media.duration ?? what.duration ?? 0),
      resumeMs: extra === '' ? Number(item.viewOffset ?? 0) : 0,
      progress: extra === '' ? `/api/movies/${id}/progress` : '',
      note: SILENT.has(String(sound?.codec ?? media.audioCodec ?? '')) ? `This one's sound is in a format (${/^t/.test(String(sound?.codec)) ? 'TrueHD' : 'DTS'}) the TV can't play by itself, so it may be silent for now.` : '',
      subtitles: subtitles.map((s) => ({ path: `/api/movies/${id}/subtitles/${s.id}`, label: String(s.language ?? s.displayTitle ?? 'Unknown') })).sort((a, b) => rank(a.label) - rank(b.label)),
    };
  }

  /** @param {string} id @param {string} extra */
  async function videoPath(id, extra) {
    const { item } = await full(id);
    const key = (extra === '' ? bestMedia(item) : extras(item)[Number(extra)]?.Media[0])?.Part?.[0]?.key;
    if (!key) throw problem('Plex has no file for this one.', 404);
    return String(key);
  }

  /** @param {string} id @param {string} stream */
  async function subtitle(id, stream) {
    const { item } = await full(id);
    const s = (item.Media ?? []).flatMap((/** @type {Json} */ m) => streams(m, 3)).find((/** @type {Json} */ x) => String(x.id) === stream && x.key);
    if (!s) throw problem('no such subtitles', 404);
    return plex.bytes(String(s.key), {});
  }

  /** @param {string} id @param {boolean} on */
  async function setWatched(id, on) {
    const { item } = await movies.find(id);
    await plex.send('GET', on ? '/:/scrobble' : '/:/unscrobble', { key: id, identifier: LIBRARY });
    delete item.viewOffset;
    item.viewCount = on ? (item.viewCount ?? 0) + 1 : 0;
    if (on) item.lastViewedAt = Math.floor(Date.now() / 1000);
  }

  /** The TV says where it is, so Plex can go on from there on any device. @param {string} id @param {{ state?: unknown, timeMs?: unknown }} told */
  async function progress(id, told) {
    const { item } = await movies.find(id);
    const state = ['playing', 'paused', 'stopped'].includes(String(told.state)) ? String(told.state) : 'playing';
    const duration = Number(item.duration ?? 0);
    const time = Math.max(0, Math.round(Number(told.timeMs) || 0));
    await plex.send('GET', '/:/timeline', { ratingKey: id, key: `/library/metadata/${id}`, identifier: LIBRARY, state, time, duration });
    if (duration > 0 && time / duration >= WATCHED_AT) {
      if (finished.has(id)) return;
      finished.add(id);
      return setWatched(id, true);
    }
    finished.delete(id);
    item.viewOffset = time;
    item.lastViewedAt = Math.floor(Date.now() / 1000);
  }

  /**
   * What Plex thinks a movie could be. Looking changes nothing. @param {string} id @param {string} text a name typed
   * by hand, '' for Plex's own guesses
   */
  async function matches(id, text) {
    const { m, item } = await full(id);
    const asks = text.trim()
      ? searches(text, new Date().getFullYear()).map((s) => ({ manual: 1, title: s.title, year: s.year, agent: m.library.agent, language: m.library.language }))
      : [{ manual: 1 }];
    const found = await Promise.all(asks.map((q) => plex.get(`/library/metadata/${id}/matches`, q)));
    /** @type {Map<string, Json>} */
    const byGuid = new Map();
    for (const r of found.flatMap((c) => c.SearchResult ?? [])) if (r.guid && !byGuid.has(r.guid)) byGuid.set(r.guid, r);
    if (matchPictures.size > 500) matchPictures.clear();
    return {
      items: [...byGuid.values()].slice(0, 20).map((r) => {
        const picture = createHash('sha1').update(String(r.thumb ?? '')).digest('hex').slice(0, 16);
        if (r.thumb) matchPictures.set(picture, String(r.thumb));
        return { guid: String(r.guid), name: String(r.name), year: r.year ? String(r.year) : '', about: String(r.summary ?? ''), current: r.guid === item.guid, picture: r.thumb ? `/pic/match/${picture}?v=1` : '' };
      }),
    };
  }

  /** Tells Plex which movie it is, and waits until Plex has taken it over. @param {string} id @param {string} guid @param {string} name */
  async function match(id, guid, name) {
    await movies.find(id);
    if (!guid || !name) throw problem('which one?', 400);
    await plex.send('PUT', `/library/metadata/${id}/match`, { guid, name });
    movies.unsettled();
    kept.delete(id);
    for (let waited = 0; waited < MATCH_WAIT_MS; waited += 1000) {
      await pause(1000);
      const now = await plex.get(`/library/metadata/${id}`).then((c) => c.Metadata?.[0], (e) => (e.status === 404 ? null : undefined));
      // Plex joined it with a movie that was already there.
      if (now === null) return { done: true, gone: true };
      if (now?.guid === guid && now.thumb && now.summary) return { done: true, gone: false };
    }
    return { done: false, gone: false };
  }

  /** Where Plex has one of a movie's pictures. @param {string} id @param {string} kind */
  async function pictureSource(id, kind) {
    if (id === 'match') return matchPictures.get(kind) ?? '';
    const part = /^(person|extra)-(\d+)$/.exec(kind);
    if (!part) return String(pictureOf((await movies.find(id)).item, kind) || (kept.has(id) ? pictureOf(/** @type {Json} */ (kept.get(id)).item, kind) : ''));
    const { item } = await full(id);
    return String((part[1] === 'person' ? people(item) : extras(item))[Number(part[2])]?.thumb ?? '');
  }

  return { page, play, videoPath, subtitle, setWatched, progress, matches, match, pictureSource };
}
