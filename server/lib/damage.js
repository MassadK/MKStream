// Files that never arrived whole: a download that stopped leaves an almost empty file, or one whose missing parts are zeros.
import { streams } from './words.js';

/** @typedef {Record<string, any>} Json */

/** No video is this small. */
const LEAST = 10_000;
const SAMPLE = 4096;
/** The beginning, and places all over the file. A video never has this many zeros in a row there. */
const PLACES = [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9];

/** Plex couldn't make anything of it, or hasn't looked yet. @param {Json} media */
export const unknown = (media) => !streams(media, 1).length && !streams(media, 2).length;

/** Whether parts of a file are missing. @param {() => Promise<import('./matroska.js').Handle>} open */
export async function damaged(open) {
  const handle = await open();
  try {
    const { size } = await handle.stat();
    if (size < LEAST) return true;
    const sample = Buffer.alloc(SAMPLE);
    for (const place of PLACES) {
      const { bytesRead } = await handle.read(sample, 0, SAMPLE, Math.floor(size * place));
      if (bytesRead && sample.subarray(0, bytesRead).every((b) => b === 0)) return true;
    }
    return false;
  } finally {
    await handle.close();
  }
}
