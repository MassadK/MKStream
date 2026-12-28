// What marks the picture of an MP4 file as Dolby Vision, and how to hide it, or its soundtracks but one.
import { openFile } from './matroska.js';

const INTO = new Set(['moov', 'trak', 'mdia', 'minf', 'stbl']);
const MARKS = new Set(['dvcC', 'dvvC', 'dvwC', 'hvcE']);
/** Names a picture has when a player must know Dolby Vision, and the plain ones for the same thing. */
const PLAIN = new Map([['dvh1', 'hvc1'], ['dvhe', 'hev1']]);
/** Before a picture description's own boxes stand its size and the like. */
const DESCRIPTION = 78;
const TOO_BIG = 256 * 1024 * 1024;

/** @param {Buffer} b @returns {Generator<{ kind: string, from: number, at: number, to: number }>} from: the box, at: its contents */
export function* boxes(b, from = 0, to = b.length) {
  while (from + 8 <= to) {
    const small = b.readUInt32BE(from);
    const long = small === 1 && from + 16 <= to;
    const size = long ? Number(b.readBigUInt64BE(from + 8)) : small || to - from;
    if (size < (long ? 16 : 8) || from + size > to) return;
    yield { kind: b.toString('latin1', from + 4, from + 8), from, at: from + (long ? 16 : 8), to: from + size };
    from += size;
  }
}

/** The parts of the file that describe its tracks, and where each begins. @param {import('./matroska.js').File} file */
async function descriptions(file) {
  const handle = await openFile(file);
  try {
    const { size: end } = await handle.stat();
    /** @param {number} at @param {number} length */
    const read = async (at, length) => {
      const b = Buffer.alloc(Math.max(0, Math.min(length, end - at)));
      return b.subarray(0, (await handle.read(b, 0, b.length, at)).bytesRead);
    };
    /** @type {{ at: number, moov: Buffer }[]} */
    const found = [];
    for (let at = 0; at + 8 <= end; ) {
      const head = await read(at, 16);
      const small = head.readUInt32BE(0);
      const size = small === 1 ? Number(head.readBigUInt64BE(8)) : small || end - at;
      if (size < 8) break;
      if (head.toString('latin1', 4, 8) === 'moov' && size < TOO_BIG) found.push({ at, moov: await read(at, size) });
      at += size;
    }
    return found;
  } finally {
    await handle.close();
  }
}

/** Gives the box that begins there another name. @param {number} at @param {string} name @returns {import('./matroska.js').Patch} */
const rename = (at, name) => ({ at: at + 4, bytes: Buffer.from(name, 'latin1') });

/**
 * What to change so a player finds only the HDR10 picture. Nothing moves: the marks become free space.
 * @param {import('./matroska.js').File} file @returns {Promise<import('./matroska.js').Patch[]>}
 */
export async function plainMp4(file) {
  /** @type {import('./matroska.js').Patch[]} */
  const patches = [];
  for (const { at, moov } of await descriptions(file)) {
    const look = (/** @type {number} */ from, /** @type {number} */ to) => {
      for (const box of boxes(moov, from, to)) {
        if (INTO.has(box.kind)) look(box.at, box.to);
        if (box.kind !== 'stsd') continue;
        for (const picture of boxes(moov, box.at + 8, box.to)) {
          if (!PLAIN.has(picture.kind) && ![...PLAIN.values()].includes(picture.kind)) continue;
          for (const mark of boxes(moov, picture.at + DESCRIPTION, picture.to)) if (MARKS.has(mark.kind)) patches.push(rename(at + mark.from, 'free'));
          const plain = PLAIN.get(picture.kind);
          if (plain) patches.push(rename(at + picture.from, plain));
        }
      }
    };
    look(0, moov.length);
  }
  return patches;
}

/**
 * What to change so a player finds only one of the soundtracks: the others become free space.
 * @param {import('./matroska.js').File} file @param {number} index the one to keep, by its place among all tracks @returns {Promise<import('./matroska.js').Patch[] | null>} null when that is no soundtrack
 */
export async function onlySoundOfMp4(file, index) {
  for (const { at, moov } of await descriptions(file)) {
    const [whole] = boxes(moov);
    if (!whole) continue;
    const tracks = [...boxes(moov, whole.at, whole.to)].filter((b) => b.kind === 'trak');
    const isSound = tracks.map((t) => {
      const media = [...boxes(moov, t.at, t.to)].find((b) => b.kind === 'mdia');
      const handler = media && [...boxes(moov, media.at, media.to)].find((b) => b.kind === 'hdlr');
      return !!handler && moov.toString('latin1', handler.at + 8, handler.at + 12) === 'soun';
    });
    if (isSound[index]) return tracks.filter((_, n) => n !== index && isSound[n]).map((t) => rename(at + t.from, 'free'));
  }
  return null;
}
