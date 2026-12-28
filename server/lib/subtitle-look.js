// How the owner wants subtitles drawn: colour, brightness and font. The brightness for HDR videos is kept apart, because
// the TV shows the same white much brighter there.
import { createStore } from './store.js';

/** @typedef {{ color: string, own: string, brightness: number, hdrBrightness: number, font: string, search: string }} Look search: the languages looked for on the internet; own: the colour set by its code, '' for none yet; brightness in % */

/** @type {Look} */
const USUAL = { color: '#ffffff', own: '', brightness: 100, hdrBrightness: 60, font: 'clean', search: 'both' };
const SEARCHES = ['both', 'arabic', 'english'];
const FONTS = ['clean', 'round', 'classic'];
const LEAST = 10;

const isColor = (/** @type {unknown} */ c) => /^#[0-9a-f]{6}$/.test(String(c));
const isShare = (/** @type {unknown} */ n) => typeof n === 'number' && n >= LEAST && n <= 100;

/** What can be used of it, the usual for the rest. @param {Record<string, unknown>} said @returns {Look} */
function checked(said) {
  const pick = (/** @type {keyof Look} */ key, /** @type {(v: unknown) => boolean} */ ok) => /** @type {any} */ (ok(said[key]) ? said[key] : USUAL[key]);
  return { color: pick('color', isColor), own: pick('own', isColor), brightness: pick('brightness', isShare), hdrBrightness: pick('hdrBrightness', isShare), font: pick('font', (f) => FONTS.includes(String(f))), search: pick('search', (s) => SEARCHES.includes(String(s))) };
}

/** @param {string} file */
export function createSubtitleLook(file) {
  const store = createStore(file, USUAL);
  return {
    read: async () => checked(await store.read()),
    /** @param {Record<string, unknown>} said */
    change: async (said) => checked(await store.change(checked({ ...(await store.read()), ...said }))),
  };
}
