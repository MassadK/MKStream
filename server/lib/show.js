// One show: its page with every season and episode, what to watch next, playing an episode and what follows it.
import { aboutTitle, createDetails, partPicture, problem } from './details.js';
import { LIBRARY, createPlayback, creditsAt, introOf } from './playback.js';
import { pictureLink, pictureOf, short } from './shelf.js';
import { episodeCode, kindOf, showCard, sizeOf } from './shows.js';
import { imdbScore, lengthText, resolutionText, streams } from './words.js';
import { bestMedia } from './versions.js';

/** @typedef {import('./shelf.js').Json} Json */

const FRESH_MS = 2 * 60_000;
const KEEP = 20;

/** Specials come after the seasons. @param {Json} e */
const seasonOrder = (e) => (e.parentIndex > 0 ? e.parentIndex : Infinity);
const seen = (/** @type {Json} */ e) => (e.viewCount ?? 0) > 0;
/** The episodes that count: without the specials, unless there is nothing else. @param {Json[]} episodes */
const regular = (episodes) => {
  const some = episodes.filter((e) => e.parentIndex > 0);
  return some.length ? some : episodes;
};

/**
 * What to watch now: the episode that was left, else the next one not seen after the last one seen, else the first.
 * @param {Json[]} episodes in order @returns {Json | undefined}
 */
export function nextUp(episodes) {
  const list = regular(episodes);
  let last = -1;
  for (const [i, e] of list.entries()) if ((e.lastViewedAt ?? 0) > (list[last]?.lastViewedAt ?? 0)) last = i;
  const left = list[last];
  if (left && left.viewOffset > 0) return left;
  return list.slice(last + 1).find((e) => !seen(e)) ?? list.find((e) => !seen(e)) ?? list[0];
}

/** "6. Nine Days of Light". Many have no name of their own: "Episode 6". @param {Json} e */
const numbered = (e) => (e.index === undefined || /^(episode|第)\s*\d+/i.test(String(e.title)) ? String(e.title) : `${e.index}. ${e.title}`);

/** "Subbed", "Dubbed" or both, from an anime episode's own sound and subtitles. @param {Json | undefined} media */
export function voicesText(media) {
  if (!media) return '';
  const sound = streams(media, 2).map((s) => String(s.languageCode ?? s.languageTag ?? ''));
  const [subbed, dubbed] = [sound.some((l) => /^(ja|jpn)$/.test(l)) && streams(media, 3).length > 0, sound.some((l) => /^(en|eng)$/.test(l))];
  return subbed && dubbed ? 'Subbed and dubbed' : subbed ? 'Subbed' : dubbed ? 'Dubbed' : '';
}

/** "2022", "2022 to 2025". @param {Json} item @param {Json[]} episodes */
function yearsText(item, episodes) {
  const years = episodes.map((e) => Number(String(e.originallyAvailableAt ?? '').slice(0, 4))).filter(Boolean);
  const first = Number(item.year ?? Math.min(...years));
  if (!Number.isFinite(first)) return '';
  const last = Math.max(first, ...years);
  return last > first ? `${first} to ${last}` : String(first);
}

/**
 * @param {{ plex: import('./plex.js').Plex, shows: import('./shows.js').Shows, matching: ReturnType<typeof import('./matching.js').createMatching>,
 *   tools: import('./playback.js').Tools, switches: import('./switches.js').Switches }} options
 */
export function createShow({ plex, shows, matching, tools, switches }) {
  const gone = 'That episode is no longer in the library.';
  const details = createDetails({ plex, gone });
  /** The episodes of the shows looked at last, in order. @type {Map<string, { at: number, episodes: Json[] }>} */
  const kept = new Map();
  /** Which show an episode is from. @type {Map<string, string>} */
  const showOf = new Map();

  /** @param {string} id a show in a chosen library @param {boolean} [again] ask Plex even when they are still kept */
  async function episodesOf(id, again = false) {
    await shows.find(id);
    const have = kept.get(id);
    if (have && !again && Date.now() - have.at < FRESH_MS) return have.episodes;
    const episodes = /** @type {Json[]} */ ((await plex.get(`/library/metadata/${id}/allLeaves`)).Metadata ?? []);
    episodes.sort((a, b) => seasonOrder(a) - seasonOrder(b) || (a.index ?? 0) - (b.index ?? 0));
    kept.delete(id);
    kept.set(id, { at: Date.now(), episodes });
    if (kept.size > KEEP) kept.delete(/** @type {string} */ (kept.keys().next().value));
    for (const e of episodes) showOf.set(String(e.ratingKey), id);
    return episodes;
  }

  /** One episode, only when its show is in a chosen library. @param {string} id */
  async function find(id) {
    let show = showOf.get(id);
    if (!show) {
      const item = await details.of(id);
      if (item.type !== 'episode') throw problem(gone, 404);
      show = String(item.grandparentRatingKey);
    }
    const episodes = await episodesOf(show);
    const at = episodes.findIndex((e) => String(e.ratingKey) === id);
    const episode = episodes[at];
    if (!episode) throw problem(gone, 404);
    return { show, episode, episodes, at };
  }

  /** The lists' count of what was seen, right at once. @param {string} id @param {Json[]} episodes */
  async function recount(id, episodes) {
    const { item } = await shows.find(id);
    item.viewedLeafCount = episodes.filter(seen).length;
    item.leafCount = episodes.length;
    // Continue watching goes by it, for a show whose next episode is up.
    item.lastViewedAt = Math.max(item.lastViewedAt ?? 0, ...episodes.map((e) => e.lastViewedAt ?? 0)) || undefined;
  }

  const videos = createPlayback({
    plex,
    tools,
    api: '/api/episodes',
    media: '/media/episode',
    stream: '/stream/episode',
    // Chosen for the whole show, so it goes on with the next episode.
    wanted: async (id) => switches.of((await find(id)).show),
    isAnime: async (id) => (await shows.find((await find(id)).show)).anime,
    full: async (id, again) => (await find(id), details.of(id, again)),
    listed: async (id) => (await find(id)).episode,
    watchedChanged: async (id) => {
      const { show, episodes } = await find(id);
      await recount(show, episodes);
    },
  });
  /** A show's trailer and extras. */
  const extras = createPlayback({
    plex,
    tools,
    api: '/api/shows',
    media: '/media/show',
    full: async (id, again) => (await shows.find(id), details.of(id, again)),
    listed: async (id) => (await shows.find(id)).item,
  });

  const oneSeason = (/** @type {Json[]} */ episodes) => new Set(regular(episodes).map((e) => e.parentIndex)).size <= 1;

  /** @param {Json} e */
  function describe(e) {
    const id = String(e.ratingKey);
    const [length, at] = [Number(e.duration ?? 0), Number(e.viewOffset ?? 0)];
    return {
      id,
      title: numbered(e),
      about: short(String(e.summary ?? ''), 130),
      length: !length ? '' : at ? `${lengthText(length - at)} left` : lengthText(length),
      watched: seen(e),
      progress: length ? Math.min(1, at / length) : 0,
      picture: pictureLink(id, e, 'still'),
    };
  }

  return {
    videos,
    extras,
    /** The show of an episode. @param {string} id */
    showOf: async (id) => (await find(id)).show,

    episodesOf,

    /** @param {string} id */
    async page(id) {
      const t = await shows.find(id);
      const [item, episodes] = await Promise.all([details.of(id, true), episodesOf(id, true)]);
      await recount(id, episodes);
      const [counted, single, next] = [regular(episodes), oneSeason(episodes), nextUp(episodes)];
      const nextFull = next ? await details.of(String(next.ratingKey)).catch(() => null) : null;
      const voices = t.anime && nextFull ? voicesText(bestMedia(nextFull)) : '';
      /** @type {Map<string, { id: string, name: string, episodes: ReturnType<typeof describe>[] }>} */
      const seasons = new Map();
      for (const e of episodes) {
        const key = String(e.parentRatingKey ?? e.parentIndex);
        const season = seasons.get(key) ?? { id: key, name: String(e.parentTitle ?? (e.parentIndex ? `Season ${e.parentIndex}` : 'Specials')), episodes: [] };
        season.episodes.push(describe(e));
        seasons.set(key, season);
      }
      const facts = [kindOf(t, item), sizeOf(new Set(counted.map((e) => e.parentIndex)).size, counted.length), yearsText(item, counted), next ? resolutionText(bestMedia(nextFull ?? next)) : '', voices];
      const code = next ? episodeCode(next, single) : '';
      // "Resume episode 9", but "Resume S2 E5".
      const said = code.replace(/^E(?=pisode)/, 'e');
      return {
        ...showCard({ ...t, item: { ...t.item, ...item, viewedLeafCount: t.item.viewedLeafCount, leafCount: episodes.length }, rating: imdbScore(item) || t.rating }),
        ...aboutTitle(id, item),
        facts: facts.filter(Boolean),
        anime: t.anime,
        seen: counted.filter(seen).length,
        total: counted.length,
        next: next ? { id: String(next.ratingKey), label: `${next.viewOffset > 0 ? 'Resume' : seen(next) ? 'Watch again from' : 'Play'} ${said}`, resume: next.viewOffset > 0 } : null,
        ...(next && nextFull ? await videos.switches(String(next.ratingKey), nextFull) : { trueHd: null, dolbyVision: null, languages: null }),
        seasons: [...seasons.values()],
        fileName: String(bestMedia(episodes[0] ?? {})?.Part?.[0]?.file ?? '').split(/[\\/]/).at(-1),
      };
    },

    /** An episode for the player: its opening, its credits, and the one after it. @param {string} id */
    async play(id) {
      const [video, { show, episode, episodes, at }, full] = [await videos.play(id), await find(id), await details.of(id)];
      const after = episodes[at + 1];
      // The specials don't follow the last season by themselves.
      const next = after && (after.parentIndex > 0) === (episode.parentIndex > 0) ? after : null;
      if (next) videos.ahead(String(next.ratingKey)).catch(() => {});
      const { item } = await shows.find(show);
      const code = episodeCode(episode, oneSeason(episodes));
      return {
        ...video,
        title: String(item.title),
        line: code === String(episode.title) || /^Episode/.test(code) && numbered(episode) === episode.title ? String(episode.title) : `${code}, ${episode.title}`,
        intro: introOf(full),
        creditsMs: creditsAt(full),
        next: next
          ? {
              play: `/api/episodes/${next.ratingKey}/play`,
              title: numbered(next),
              line: [next.parentTitle, next.duration ? lengthText(next.duration) : ''].filter(Boolean).join(', '),
              about: short(String(next.summary ?? ''), 130),
              picture: pictureLink(String(next.ratingKey), next, 'still'),
            }
          : null,
      };
    },

    /** Marks a whole show, or one season of it. @param {string} id @param {boolean} on @param {string} season its id, '' for the show */
    async setWatched(id, on, season) {
      const episodes = await episodesOf(id);
      if (season && !episodes.some((e) => String(e.parentRatingKey) === season)) throw problem('That season is no longer in the library.', 404);
      await plex.send('GET', on ? '/:/scrobble' : '/:/unscrobble', { key: season || id, identifier: LIBRARY });
      await recount(id, await episodesOf(id, true));
    },

    /** What Plex thinks it could be. @param {string} id @param {string} text a name typed by hand, '' for Plex's own guesses */
    async matches(id, text) {
      const t = await shows.find(id);
      return matching.find(t, (await details.of(id)).guid, text);
    },

    /** Tells Plex which show it is. @param {string} id @param {string} guid @param {string} name */
    async match(id, guid, name) {
      await shows.find(id);
      return matching.set(id, guid, name, () => {
        shows.unsettled();
        details.forget(id);
        kept.delete(id);
      });
    },

    /** Where Plex has one of the pictures of a show, or an episode's still. @param {string} id @param {string} kind */
    async pictureSource(id, kind) {
      if (kind === 'still') return String(pictureOf((await find(id)).episode, kind));
      const { item } = await shows.find(id);
      return partPicture(/^(person|extra)-/.test(kind) ? await details.of(id) : {}, kind) || String(pictureOf(item, kind) || pictureOf(details.kept(id) ?? {}, kind));
    },
  };
}
