// Playing a film, an episode or an extra, and keeping its place in Plex.
import { captionsOf } from './captions.js';
import { extrasOf, problem } from './details.js';
import { pickSound } from './sound.js';
import { bestMedia, resolutionText, streams } from './words.js';

/** @typedef {Record<string, any>} Json */
/** @typedef {ReturnType<typeof createPlayback>} Playback */

/** What every kind of video is played with. @typedef {{ streams: import('./stream.js').Streams, captions: ReturnType<typeof import('./captions.js').createCaptions> }} Tools */

/** Watched from here on, as Plex counts it. */
const WATCHED_AT = 0.9;
export const LIBRARY = 'com.plexapp.plugins.library';

/** Where the credits at the end begin, 0 when Plex hasn't found them. @param {Json} item */
export function creditsAt(item) {
  const credits = (item.Marker ?? []).filter((/** @type {Json} */ m) => m.type === 'credits');
  const last = credits.find((/** @type {Json} */ m) => m.final) ?? credits.at(-1);
  // A marker in the first half isn't the end of anything.
  return last && last.startTimeOffset > Number(item.duration ?? 0) / 2 ? Number(last.startTimeOffset) : 0;
}

/** The opening, null when Plex hasn't found it. @param {Json} item */
export function introOf(item) {
  const m = (item.Marker ?? []).find((/** @type {Json} */ x) => x.type === 'intro');
  return m ? { fromMs: Number(m.startTimeOffset), toMs: Number(m.endTimeOffset) } : null;
}

/** From where on it counts as watched. @param {Json} item */
function doneAt(item) {
  const [most, credits] = [Number(item.duration ?? 0) * WATCHED_AT, creditsAt(item)];
  return credits ? Math.min(most, credits) : most;
}

/**
 * @param {{ plex: import('./plex.js').Plex, tools: Tools, api: string, media: string, stream?: string, full: (id: string, again?: boolean) => Promise<Json>,
 *   listed: (id: string) => Promise<Json>, watchedChanged?: (id: string) => Promise<void>, wantsTrueHd?: (id: string) => Promise<boolean> }} options
 *   api, media, stream: where the TV finds these, "/api/movies", "/media/movie" and "/stream/movie"; full: everything Plex knows about one, only
 *   when it is in a chosen library; listed: what the lists show of it, corrected here at once
 */
export function createPlayback({ plex, tools: { streams: converted, captions }, api, media: mediaAt, stream: streamAt = '', full, listed, watchedChanged = async () => {}, wantsTrueHd = async () => false }) {
  /** Those that reached the end in this play. @type {Set<string>} */
  const finished = new Set();

  /** @param {string} id @param {boolean} on */
  async function setWatched(id, on) {
    const item = await listed(id);
    await plex.send('GET', on ? '/:/scrobble' : '/:/unscrobble', { key: id, identifier: LIBRARY });
    delete item.viewOffset;
    item.viewCount = on ? (item.viewCount ?? 0) + 1 : 0;
    if (on) item.lastViewedAt = Math.floor(Date.now() / 1000);
    await watchedChanged(id);
  }

  /** The file to play and its sound. @param {string} id @param {Json} item */
  async function chosen(id, item) {
    const media = bestMedia(item);
    return { media, ...pickSound(media ? streams(media, 2) : [], await wantsTrueHd(id)) };
  }

  return {
    setWatched,

    /** For the title's page: whether TrueHD can be chosen, and is. @param {string} id @param {Json} item */
    trueHd: async (id, item) => (await chosen(id, item)).trueHd,

    /** The list that Plex's converted stream starts from. @param {string} id */
    async converted(id) {
      const item = await full(id);
      const { media, sound } = await chosen(id, item);
      if (!media?.Part?.[0] || !sound) throw problem('Plex has no file for this one.', 404);
      return converted.start({ id, media: item.Media.indexOf(media), part: String(media.Part[0].id), sound });
    },

    /** What the TV's player needs. @param {string} id @param {string} [extra] an extra's number, '' for the video itself */
    async play(id, extra = '') {
      const item = await full(id, extra === '');
      const what = extra === '' ? item : extrasOf(item)[Number(extra)];
      const media = what && (extra === '' ? bestMedia(what) : what.Media[0]);
      if (!media?.Part?.[0]) throw problem('Plex has no file for this one.', 404);
      const convert = extra === '' && (await chosen(id, item)).convert;
      const own = `${id}${extra === '' ? '' : `/extra/${extra}`}`;
      const subtitles = extra === '' ? captionsOf(media) : [];
      return {
        title: String(what.title),
        path: convert ? `${streamAt}/${id}.m3u8` : `${mediaAt}/${own}`,
        art: '',
        facts: [resolutionText(media)].filter(Boolean),
        about: '',
        width: Number(media.width ?? 0),
        height: Number(media.height ?? 0),
        durationMs: Number(media.duration ?? what.duration ?? 0),
        resumeMs: extra === '' ? Number(item.viewOffset ?? 0) : 0,
        progress: extra === '' ? `${api}/${id}/progress` : '',
        note: '',
        subtitles: subtitles.map((s) => ({ path: `${api}/${id}/subtitles/${s.id}`, label: s.label, preferred: s.preferred })),
      };
    },

    /** Where Plex has the file. @param {string} id @param {string} extra */
    async videoPath(id, extra) {
      const item = await full(id);
      const key = (extra === '' ? bestMedia(item) : extrasOf(item)[Number(extra)]?.Media[0])?.Part?.[0]?.key;
      if (!key) throw problem('Plex has no file for this one.', 404);
      return String(key);
    },

    /** One of its subtitles, as timed lines or timed pictures. @param {string} id @param {string} track @param {number} [from] where the video is, ms */
    subtitles: async (id, track, from) => captions(await full(id), track, from),

    /** The TV says where it is, so Plex can go on from there on any device. @param {string} id @param {{ state?: unknown, timeMs?: unknown, lengthMs?: unknown }} told */
    async progress(id, told) {
      const [item, all] = [await listed(id), await full(id)];
      const state = ['playing', 'paused', 'stopped'].includes(String(told.state)) ? String(told.state) : 'playing';
      // Plex knows no length for a file it hasn't looked into: the TV's player does.
      const duration = Number(item.duration) || Math.max(0, Math.round(Number(told.lengthMs) || 0));
      const time = Math.max(0, Math.round(Number(told.timeMs) || 0));
      if (state === 'stopped') converted.stop(id);
      await plex.send('GET', '/:/timeline', { ratingKey: id, key: `/library/metadata/${id}`, identifier: LIBRARY, state, time, duration });
      if (duration > 0 && time >= doneAt({ ...all, duration })) {
        if (finished.has(id)) return;
        finished.add(id);
        return setWatched(id, true);
      }
      finished.delete(id);
      item.viewOffset = time;
      item.lastViewedAt = Math.floor(Date.now() / 1000);
    },
  };
}
