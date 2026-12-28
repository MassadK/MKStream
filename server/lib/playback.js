// Playing a film, an episode or an extra, and keeping its place in Plex.
import { extrasOf, problem } from './details.js';
import { bestMedia, resolutionText, streams } from './words.js';

/** @typedef {Record<string, any>} Json */
/** @typedef {ReturnType<typeof createPlayback>} Playback */

/** Watched from here on, as Plex counts it. */
const WATCHED_AT = 0.9;
export const LIBRARY = 'com.plexapp.plugins.library';
/** Sound LG's player leaves silent. */
const SILENT = new Set(['dca', 'dca-ma', 'dts', 'truehd']);
/** Subtitle files that can be read as they are; tracks inside the video come later. */
const READABLE = new Set(['srt', 'subrip', 'vtt', 'webvtt']);

/** Arabic first, then English. @param {string} label */
const rank = (label) => (label.startsWith('Arabic') ? 0 : label.startsWith('English') ? 1 : 2);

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
 * @param {{ plex: import('./plex.js').Plex, api: string, media: string, full: (id: string, again?: boolean) => Promise<Json>,
 *   listed: (id: string) => Promise<Json>, watchedChanged?: (id: string) => Promise<void> }} options
 *   api, media: where the TV finds these, "/api/movies" and "/media/movie"; full: everything Plex knows about one, only
 *   when it is in a chosen library; listed: what the lists show of it, corrected here at once
 */
export function createPlayback({ plex, api, media: mediaAt, full, listed, watchedChanged = async () => {} }) {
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

  return {
    setWatched,

    /** What the TV's player needs. @param {string} id @param {string} [extra] an extra's number, '' for the video itself */
    async play(id, extra = '') {
      const item = await full(id, extra === '');
      const what = extra === '' ? item : extrasOf(item)[Number(extra)];
      const media = what && (extra === '' ? bestMedia(what) : what.Media[0]);
      if (!media?.Part?.[0]) throw problem('Plex has no file for this one.', 404);
      const sounds = streams(media, 2);
      const sound = sounds.find((s) => s.selected) ?? sounds.find((s) => s.default) ?? sounds[0];
      const subtitles = extra === '' ? streams(media, 3).filter((s) => s.key && READABLE.has(String(s.codec))) : [];
      return {
        title: String(what.title),
        path: `${mediaAt}/${id}${extra === '' ? '' : `/extra/${extra}`}`,
        art: '',
        facts: [resolutionText(media)].filter(Boolean),
        about: '',
        width: Number(media.width ?? 0),
        height: Number(media.height ?? 0),
        durationMs: Number(media.duration ?? what.duration ?? 0),
        resumeMs: extra === '' ? Number(item.viewOffset ?? 0) : 0,
        progress: extra === '' ? `${api}/${id}/progress` : '',
        note: SILENT.has(String(sound?.codec ?? media.audioCodec ?? '')) ? `This one's sound is in a format (${/^t/.test(String(sound?.codec)) ? 'TrueHD' : 'DTS'}) the TV can't play by itself, so it may be silent for now.` : '',
        subtitles: subtitles.map((s) => ({ path: `${api}/${id}/subtitles/${s.id}`, label: String(s.language ?? s.displayTitle ?? 'Unknown') })).sort((a, b) => rank(a.label) - rank(b.label)),
      };
    },

    /** Where Plex has the file. @param {string} id @param {string} extra */
    async videoPath(id, extra) {
      const item = await full(id);
      const key = (extra === '' ? bestMedia(item) : extrasOf(item)[Number(extra)]?.Media[0])?.Part?.[0]?.key;
      if (!key) throw problem('Plex has no file for this one.', 404);
      return String(key);
    },

    /** A subtitle file's bytes. @param {string} id @param {string} stream */
    async subtitle(id, stream) {
      const item = await full(id);
      const s = (item.Media ?? []).flatMap((/** @type {Json} */ m) => streams(m, 3)).find((/** @type {Json} */ x) => String(x.id) === stream && x.key);
      if (!s) throw problem('no such subtitles', 404);
      return plex.bytes(String(s.key), {});
    },

    /** The TV says where it is, so Plex can go on from there on any device. @param {string} id @param {{ state?: unknown, timeMs?: unknown, lengthMs?: unknown }} told */
    async progress(id, told) {
      const [item, all] = [await listed(id), await full(id)];
      const state = ['playing', 'paused', 'stopped'].includes(String(told.state)) ? String(told.state) : 'playing';
      // Plex knows no length for a file it hasn't looked into: the TV's player does.
      const duration = Number(item.duration) || Math.max(0, Math.round(Number(told.lengthMs) || 0));
      const time = Math.max(0, Math.round(Number(told.timeMs) || 0));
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
