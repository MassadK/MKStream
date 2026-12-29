// Which of a title's files to play, when it has several.
import { unknown } from './damage.js';
import { silent } from './sound.js';
import { hdrText, languageOf, resolutionRank, streams } from './words.js';

/** @typedef {Record<string, any>} Json */

/** Files whose length differs by more are taken for different cuts of a film. */
const SAME_CUT_MS = 30_000;
/** How much less of its picture's data another file may have and still count as good. */
const AS_GOOD = 0.8;
/** These need about half the data for the same picture. */
const COMPACT = new Set(['hevc', 'av1', 'vp9']);

/** H.264's level: the TV plays 5.1 and refuses 6.0, whatever the picture's size. */
const HIGHEST = 52;

/** Whether the TV can't play the picture: H.264 in 10 bit, or of a level above its own. @param {Json | undefined} media */
export function needsPc(media) {
  const picture = media && streams(media, 1)[0];
  return picture?.codec === 'h264' && (Number(picture.bitDepth ?? 8) > 8 || Number(picture.level ?? 0) > HIGHEST || /high 10|hi10/i.test(String(picture.profile ?? '')));
}

const spoken = (/** @type {Json} */ media, /** @type {boolean} */ playable) => new Set(streams(media, 2).filter((s) => !(playable && silent(s))).map(languageOf));
const written = (/** @type {Json} */ media) => new Set(streams(media, 3).map(languageOf));
const channels = (/** @type {Json} */ media) => Math.max(0, ...streams(media, 2).map((s) => Number(s.channels ?? 0)));
const hasAll = (/** @type {Set<string>} */ some, /** @type {Set<string>} */ wanted) => [...wanted].every((x) => some.has(x));
const lengthOf = (/** @type {Json} */ media) => Number(media.duration ?? 0);
/** How much there is to see in it, 0 when Plex doesn't say. @param {Json} media */
function detail(media) {
  const [picture] = streams(media, 1);
  return Number(picture?.bitrate ?? media.bitrate ?? 0) * (COMPACT.has(String(picture?.codec)) ? 2 : 1);
}
/** Whether the TV can play every language of a file as it is. @param {Json} media */
const heard = (media) => hasAll(spoken(media, true), spoken(media, false));

/** Whether nothing is lost by playing one file in place of another. @param {Json} other @param {Json} usual */
const asGood = (other, usual) =>
  streams(other, 1).length > 0 &&
  (!other.missing || usual.missing) &&
  resolutionRank(other) === resolutionRank(usual) &&
  hdrText(streams(other, 1)[0]) === hdrText(streams(usual, 1)[0]) &&
  Math.abs(lengthOf(other) - lengthOf(usual)) <= SAME_CUT_MS &&
  detail(other) >= detail(usual) * AS_GOOD &&
  channels(other) >= channels(usual) &&
  hasAll(spoken(other, false), spoken(usual, false)) &&
  hasAll(written(other), written(usual));

/** One Plex can't make anything of, then one that isn't whole yet, only when there is no other. */
const sharpestFirst = (/** @type {Json} */ item) => /** @type {Json[]} */ ([...(item.Media ?? [])]).sort((a, b) => Number(unknown(a)) - Number(unknown(b)) || Number(a.missing ?? false) - Number(b.missing ?? false) || resolutionRank(b) - resolutionRank(a));

/** Whether another file plays than the first of the sharpest. @param {Json} item */
export const easierChosen = (item) => bestMedia(item) !== sharpestFirst(item)[0];

/**
 * The best of a title's files: the sharpest that is whole. Of two as good, the one the TV plays as it is, first by its picture, then by its sound.
 * @param {Json} item @returns {Json | undefined}
 */
export function bestMedia(item) {
  const [usual, ...others] = sharpestFirst(item);
  if (!usual || !others.length || (!needsPc(usual) && heard(usual))) return usual;
  const ease = (/** @type {Json} */ media) => (needsPc(media) ? 0 : 2) + (heard(media) ? 1 : 0);
  return others.filter((m) => asGood(m, usual)).reduce((best, m) => (ease(m) > ease(best) ? m : best), usual);
}
