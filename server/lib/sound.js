// Which of a video's soundtracks to play. The TV has no TrueHD and no DTS: a track in those is played from Plex's
// converted stream, with the picture passed on as it is.
import { createStore } from './store.js';

/** @typedef {Record<string, any>} Json */

/** Sound LG's player leaves silent. */
const SILENT = new Set(['dca', 'dca-ma', 'dts', 'truehd', 'mlp']);
const silent = (/** @type {Json} */ s) => SILENT.has(String(s.codec));
const isTrueHd = (/** @type {Json} */ s) => s.codec === 'truehd';
const language = (/** @type {Json} */ s) => String(s.languageCode ?? s.language ?? '');
const talkedOver = (/** @type {Json} */ s) => /comment/i.test(`${s.title ?? ''} ${s.displayTitle ?? ''} ${s.extendedDisplayTitle ?? ''}`);

/**
 * trueHd: whether the owner can choose, so null without TrueHD, and without another track to play in its place.
 * @param {Json[]} sounds the file's, in its order @param {boolean} wantsTrueHd
 * @returns {{ sound: Json | undefined, convert: boolean, trueHd: { on: boolean } | null }}
 */
export function pickSound(sounds, wantsTrueHd) {
  const first = (/** @type {Json[]} */ all) => all.find((s) => s.selected) ?? all.find((s) => s.default) ?? all[0];
  const usual = first(sounds);
  if (!usual) return { sound: undefined, convert: false, trueHd: null };
  // Left to itself the TV plays the first one it can.
  const byItself = sounds.find((s) => !silent(s));
  /** The same language in a format the TV has, the fullest one. */
  const [other] = sounds.filter((s) => !silent(s) && language(s) === language(usual) && !talkedOver(s)).sort((a, b) => (b.channels ?? 0) - (a.channels ?? 0));

  const hd = first(sounds.filter(isTrueHd));
  const instead = isTrueHd(usual) ? other : usual;
  if (hd && instead) {
    const sound = wantsTrueHd ? hd : instead;
    return { sound, convert: silent(sound) || (sound !== usual && sound !== byItself), trueHd: { on: wantsTrueHd } };
  }
  if (silent(usual) && other && other === byItself) return { sound: other, convert: false, trueHd: null };
  return { sound: usual, convert: silent(usual), trueHd: null };
}

/** Where the owner turned TrueHD on, by Plex's id of a movie or a show. It is off everywhere else. @param {string} file */
export function createTrueHd(file) {
  const store = createStore(file, { on: /** @type {string[]} */ ([]) });
  return {
    /** @param {string} id */
    wanted: async (id) => (await store.read()).on.includes(id),
    /** @param {string} id @param {boolean} on */
    async set(id, on) {
      const rest = (await store.read()).on.filter((x) => x !== id);
      await store.change({ on: on ? [...rest, id] : rest });
    },
  };
}
