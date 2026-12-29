// Files that never arrived whole: a download that stopped leaves an almost empty file, or one whose missing parts are zeros.
import { stat } from 'node:fs/promises';
import { streams } from './words.js';

/** @typedef {Record<string, any>} Json */

/** No video is this small. */
const LEAST = 10_000;
const SAMPLE = 4096;
/** The beginning, and places all over the file. A video never has this many zeros in a row there. */
const PLACES = [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9];

/** Plex couldn't make anything of it, or hasn't looked yet. @param {Json} media */
export const unknown = (media) => !streams(media, 1).length && !streams(media, 2).length;

/** A file being downloaded has its full size from the start, but takes up only what has arrived. */
const WHOLE = 0.999;

/** Whether a file on this PC's disk is still missing something. @param {string} file */
export async function partial(file) {
  const { size, blocks } = await stat(file);
  return blocks !== undefined && blocks * 512 < size * WHOLE;
}

/**
 * Marks a title's files that aren't whole yet ("missing"), which Plex doesn't know. The file that plays must not change while it does, so
 * what was known of one stays when `before` is given.
 * @param {import('./plex.js').Plex} plex @param {Json} item @param {Json} [before] the same title, as it was marked last
 */
export async function markMissing(plex, item, before) {
  await Promise.all((item.Media ?? []).map(async (/** @type {Json} */ media) => {
    const was = before?.Media?.find((/** @type {Json} */ m) => m.id !== undefined && m.id === media.id);
    const parts = was ? [] : (media.Part ?? []).filter((/** @type {Json} */ p) => plex.ownFiles && p.file);
    // One that can't be looked at counts as whole.
    media.missing = was ? was.missing : (await Promise.all(parts.map((/** @type {Json} */ p) => partial(String(p.file)).catch(() => false)))).includes(true);
  }));
}

/** Whether parts of a file are missing, seen in what it holds. @param {() => Promise<import('./matroska.js').Handle>} open */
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
