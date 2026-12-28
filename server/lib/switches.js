// The TrueHD and Dolby Vision switches on a title's page, and the language spoken in it: chosen for one movie or for a whole
// show. Both switches are off, and the language is the file's own, unless the owner chose otherwise.
import { DOLBY_VISION } from './words.js';
import { createStore } from './store.js';

/** @typedef {Record<string, any>} Json */
/** @typedef {{ on: boolean, why?: string, wait?: boolean }} Switch why: what keeps it from being changed, in words for the screen; wait: the PC is still getting it ready */
/** @typedef {ReturnType<typeof createSwitches>} Switches */
/** @typedef {'trueHd' | 'dolbyVision'} Which */

/** Made for discs, with a second layer LG's player doesn't know. */
const FROM_DISCS = 7;
/** The picture is Dolby Vision through and through, with no other one under it. */
const ONLY_DOLBY_VISION = 5;

/**
 * The Dolby Vision switch of a file, null when it has none.
 * @param {Json | undefined} video its picture @param {boolean} wanted @param {boolean} converted its sound is converted, which leaves HDR10 @returns {Switch | null}
 */
export function visionSwitch(video, wanted, converted) {
  if (!video?.DOVIPresent) return null;
  if (converted) return { on: false, why: `The PC has to convert this one's sound, and then the picture is HDR10, not ${DOLBY_VISION}.` };
  if (Number(video.DOVIProfile) === FROM_DISCS) return { on: false, why: `This one has the ${DOLBY_VISION} of discs, which the TV can't play. It plays in HDR10.` };
  if (Number(video.DOVIProfile) === ONLY_DOLBY_VISION) return { on: true, why: `This file has only a ${DOLBY_VISION} picture, so it can't be turned off.` };
  return { on: wanted };
}

/** What was turned on, by Plex's id of a movie or a show. @param {string} file */
export function createSwitches(file) {
  const store = createStore(file, { trueHd: /** @type {string[]} */ ([]), dolbyVision: /** @type {string[]} */ ([]), language: /** @type {Record<string, string>} */ ({}) });
  return {
    /** @param {string} id */
    async of(id) {
      const { trueHd, dolbyVision, language } = await store.read();
      return { trueHd: trueHd.includes(id), dolbyVision: dolbyVision.includes(id), language: language[id] ?? '' };
    },
    /** @param {string} id @param {string} language as the title's page names it */
    async speak(id, language) {
      await store.change({ language: { ...(await store.read()).language, [id]: language } });
    },
    /** Turning one on turns the other off: with TrueHD the sound is converted, and that leaves no Dolby Vision. @param {string} id @param {Which} which @param {boolean} on */
    async set(id, which, on) {
      const now = await store.read();
      const without = (/** @type {Which} */ w) => now[w].filter((x) => x !== id);
      const other = which === 'trueHd' ? 'dolbyVision' : 'trueHd';
      await store.change({ [which]: on ? [...without(which), id] : without(which), ...(on ? { [other]: without(other) } : {}) });
    },
  };
}
