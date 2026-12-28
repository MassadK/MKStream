// Plex's numbers and codes in plain words, as the TV shows them.

/** @typedef {Record<string, any>} Json */

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const RESOLUTIONS = { '8k': 8, '4k': 7, 2160: 7, 1440: 6, 1080: 5, 720: 4, 576: 3, 480: 2, sd: 1 };
const SOUND_CODECS = { truehd: 'TrueHD', eac3: 'Dolby Digital Plus', ac3: 'Dolby Digital', dca: 'DTS', 'dca-ma': 'DTS', aac: 'AAC', flac: 'FLAC', opus: 'Opus', mp3: 'MP3', pcm: 'PCM' };
const PICTURE_CODECS = { hevc: 'HEVC', h264: 'H.264', av1: 'AV1', vc1: 'VC-1', mpeg2video: 'MPEG-2', mpeg4: 'MPEG-4', vp9: 'VP9' };

const names = new Intl.DisplayNames(['en'], { type: 'language', fallback: 'none' });
/** In English: Plex writes each language in its own ("العربية"). @param {Json} s */
export function languageOf(s) {
  const code = String(s.languageCode || s.languageTag || '');
  try {
    return (code && names.of(code)) || String(s.language ?? 'Unknown');
  } catch {
    return String(s.language ?? 'Unknown');
  }
}

/** 7,080,000 → "1h 58min". @param {number} ms */
export function lengthText(ms) {
  const min = Math.round(ms / 60_000);
  if (min < 60) return `${min}min`;
  return `${Math.floor(min / 60)}h${min % 60 ? ` ${min % 60}min` : ''}`;
}

/** @param {number} bytes */
export const sizeText = (bytes) => (bytes >= 10e9 ? `${Math.round(bytes / 1e9)} GB` : bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(bytes / 1e6))} MB`);

/** Plex's time (seconds) as "12 December 2026". @param {number} at */
export function dateText(at) {
  const d = new Date(at * 1000);
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
}

/** A day of the last month: "today", "yesterday", "Friday", "12 Dec". @param {number} at Plex's time (seconds) @param {number} now ms */
export function agoText(at, now) {
  const [then, today] = [new Date(at * 1000), new Date(now)];
  const midnight = (/** @type {Date} */ d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((midnight(today) - midnight(then)) / 86_400_000);
  if (days <= 0) return 'today';
  if (days === 1) return 'yesterday';
  return days < 7 ? /** @type {string} */ (DAYS[then.getDay()]) : `${then.getDate()} ${/** @type {string} */ (MONTHS[then.getMonth()]).slice(0, 3)}`;
}

/** "Once, in March 2025", "3 times, last in June 2026", "Not yet". @param {number} times @param {number} lastAt */
export function watchedText(times, lastAt) {
  if (!times) return 'Not yet';
  const d = new Date(lastAt * 1000);
  const when = lastAt ? `in ${MONTHS[d.getMonth()]} ${d.getFullYear()}` : '';
  if (times === 1) return when ? `Once, ${when}` : 'Once';
  return `${times} times${when ? `, last ${when}` : ''}`;
}

/** The best of a movie's files. @param {Json} item @returns {Json | undefined} */
export const bestMedia = (item) => [...(item.Media ?? [])].sort((a, b) => rank(b) - rank(a))[0];
const rank = (/** @type {Json} */ media) => RESOLUTIONS[/** @type {keyof typeof RESOLUTIONS} */ (String(media.videoResolution ?? '').toLowerCase())] ?? 0;

/** "4K", "1080p", "SD", "" when Plex doesn't know. @param {Json | undefined} media */
export function resolutionText(media) {
  const r = String(media?.videoResolution ?? '').toLowerCase();
  if (!r) return '';
  if (r === '2160') return '4K';
  return /^\d+$/.test(r) ? `${r}p` : r.toUpperCase();
}

/** @param {Json} media @param {number} type 1 picture, 2 sound, 3 subtitles @returns {Json[]} */
export const streams = (media, type) => (media.Part?.[0]?.Stream ?? []).filter((/** @type {Json} */ s) => s.streamType === type);

export const DOLBY_VISION = 'Dolby Vision';

/** @param {Json | undefined} video @param {boolean} [withoutVision] with its Dolby Vision hidden */
export function hdrText(video, withoutVision = false) {
  if (!video) return '';
  if (video.DOVIPresent && !withoutVision) return DOLBY_VISION;
  if (video.colorTrc === 'smpte2084') return 'HDR10';
  return video.colorTrc === 'arib-std-b67' ? 'HLG' : '';
}

/** "HEVC", "" when Plex doesn't know. @param {Json} media */
export function pictureCodec(media) {
  const codec = String(media.videoCodec ?? '');
  return PICTURE_CODECS[/** @type {keyof typeof PICTURE_CODECS} */ (codec)] ?? codec.toUpperCase();
}

/** 2 → "stereo", 6 → "5.1". @param {number} n */
export const channelsText = (n) => ({ 1: 'mono', 2: 'stereo', 6: '5.1', 7: '6.1', 8: '7.1' })[n] ?? '';

/** "TrueHD", or Plex's own word for one that isn't known here. @param {unknown} codec */
export const soundCodec = (codec) => SOUND_CODECS[/** @type {keyof typeof SOUND_CODECS} */ (String(codec ?? ''))] ?? String(codec ?? '').toUpperCase();

/** "English TrueHD Atmos 7.1". @param {Json} s */
export function soundText(s) {
  const codec = SOUND_CODECS[/** @type {keyof typeof SOUND_CODECS} */ (String(s.codec))] ?? '';
  const atmos = codec && /atmos/i.test(`${s.title ?? ''} ${s.displayTitle ?? ''} ${s.extendedDisplayTitle ?? ''}`) ? 'Atmos' : '';
  return [languageOf(s), codec, atmos, channelsText(s.channels)].filter(Boolean).join(' ');
}

const joined = (/** @type {string[]} */ words) => [...new Set(words.filter(Boolean))].join(', ');

/** "About this file" on the movie's page: name and value. @param {Json} item @returns {[string, string][]} */
export function fileFacts(item) {
  const media = bestMedia(item);
  /** @type {[string, string][]} */
  const rows = [];
  if (media) {
    const [video] = streams(media, 1);
    rows.push(['Picture', joined([resolutionText(media), hdrText(video), pictureCodec(media)])]);
    rows.push(['Sound', joined(streams(media, 2).map(soundText))]);
    rows.push(['Subtitles', joined(streams(media, 3).map(languageOf)) || 'None']);
    const size = (media.Part ?? []).reduce((/** @type {number} */ n, /** @type {Json} */ p) => n + Number(p.size ?? 0), 0);
    if (size) rows.push(['Size', sizeText(size)]);
  }
  if (item.addedAt) rows.push(['Added', dateText(item.addedAt)]);
  rows.push(['Watched', watchedText(item.viewCount ?? 0, item.lastViewedAt ?? 0)]);
  return rows.filter(([, value]) => value);
}

/** The IMDb score Plex gives with a title: "7.7", "" for none. Never another site's. @param {Json} item */
export function imdbScore(item) {
  const isImdb = (/** @type {unknown} */ image) => String(image ?? '').startsWith('imdb://');
  const value = (item.Rating ?? []).find((/** @type {Json} */ r) => isImdb(r.image))?.value ?? (isImdb(item.audienceRatingImage) ? item.audienceRating : isImdb(item.ratingImage) ? item.rating : 0);
  return Number(value) > 0 ? Number(value).toFixed(1) : '';
}
