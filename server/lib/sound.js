// Which of a video's soundtracks to play. The TV has no TrueHD, DTS, FLAC or Opus: a track in those is played from Plex's
// converted stream, with the picture passed on as it is. One the TV has but wouldn't pick by itself plays from the file, with
// the others hidden from it.

import { languageOf } from './words.js';

/** @typedef {Record<string, any>} Json */

/** Sound LG's player plays in a video. Any other, FLAC or Opus as well as DTS, it leaves out, and takes another track without a word. */
const PLAYED = new Set(['aac', 'ac3', 'eac3', 'mp3', 'mp2', 'pcm']);
const silent = (/** @type {Json} */ s) => !!s.codec && !PLAYED.has(String(s.codec));
const isTrueHd = (/** @type {Json} */ s) => s.codec === 'truehd';
const language = (/** @type {Json} */ s) => String(s.languageCode ?? s.language ?? '');
const talkedOver = (/** @type {Json} */ s) => /comment/i.test(`${s.title ?? ''} ${s.displayTitle ?? ''} ${s.extendedDisplayTitle ?? ''}`);

/** The languages spoken in it, in the file's order. @param {Json[]} sounds */
export const languagesOf = (sounds) => [...new Set(sounds.filter((s) => !talkedOver(s)).map(languageOf))];

/**
 * The language of an anime nobody chose one for: Japanese when that is what its file marks as usual, "" to go by Plex. Plex
 * may have another track selected, by its own language setting or for no reason but that it comes first.
 * @param {Json[]} sounds
 */
export function animeVoices(sounds) {
  const usual = sounds.find((s) => s.default && !talkedOver(s));
  return usual && language(usual) === 'jpn' ? languageOf(usual) : '';
}

/** Which soundtrack plays and what marks it, for the log. @param {Json[]} sounds @param {Json | undefined} sound @param {string} wanted */
export function soundChoice(sounds, sound, wanted) {
  const name = (/** @type {Json | undefined} */ s) => (s ? `${s.index ?? '?'} ${languageOf(s)}` : 'none');
  return `sound: ${name(sound)} of ${sounds.length}. Chosen in MKStream: ${wanted || 'none'}. Selected in Plex: ${name(sounds.find((s) => s.selected))}. The file's default: ${name(sounds.find((s) => s.default))}`;
}

/**
 * trueHd: whether the owner can choose, so null without TrueHD, and without another track to play in its place.
 * alone: the TV would play another one by itself, so it must find only this one in the file.
 * @param {Json[]} all the file's, in its order @param {boolean} wantsTrueHd @param {string} [wanted] the language the owner chose, as languagesOf() names it
 * @returns {{ sound: Json | undefined, convert: boolean, alone: boolean, trueHd: { on: boolean } | null }}
 */
export function pickSound(all, wantsTrueHd, wanted = '') {
  const spoken = all.filter((s) => languageOf(s) === wanted && !talkedOver(s));
  const sounds = spoken.length ? spoken : all;
  const first = (/** @type {Json[]} */ some) => some.find((s) => s.selected) ?? some.find((s) => s.default) ?? some[0];
  const usual = first(sounds);
  if (!usual) return { sound: undefined, convert: false, alone: false, trueHd: null };
  // Left to itself the TV plays the one the file marks as its usual, else the first one it can.
  const byItself = all.find((s) => s.default && !silent(s)) ?? all.find((s) => !silent(s));
  const pick = (/** @type {Json} */ sound, /** @type {{ on: boolean } | null} */ trueHd = null) => ({ sound, convert: silent(sound), alone: !silent(sound) && sound !== byItself, trueHd });
  /** The same language in a format the TV has, the fullest one. */
  const [other] = sounds.filter((s) => !silent(s) && language(s) === language(usual) && !talkedOver(s)).sort((a, b) => (b.channels ?? 0) - (a.channels ?? 0));

  const hd = first(sounds.filter(isTrueHd));
  const instead = isTrueHd(usual) ? other : usual;
  if (hd && instead) return pick(wantsTrueHd ? hd : instead, { on: wantsTrueHd });
  return pick(silent(usual) && other ? other : usual);
}
