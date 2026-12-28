// What marks the picture of an MP4 file as Dolby Vision, and how to hide it, or its soundtracks but one. And its subtitles.
import { openFile } from './matroska.js';

const INTO = new Set(['moov', 'trak', 'mdia', 'minf', 'stbl']);
const MARKS = new Set(['dvcC', 'dvvC', 'dvwC', 'hvcE']);
/** Names a picture has when a player must know Dolby Vision, and the plain ones for the same thing. */
const PLAIN = new Map([['dvh1', 'hvc1'], ['dvhe', 'hev1']]);
/** Before a picture description's own boxes stand its size and the like. */
const DESCRIPTION = 78;
const TOO_BIG = 256 * 1024 * 1024;
const SUBTITLES = new Set(['sbtl', 'text', 'subt']);
/** Larger than any line of text. */
const LONGEST = 64 * 1024;
/** Lines a little before the place where the video is may still be on the screen. */
const BEFORE_MS = 10_000;
const AT_ONCE = 8;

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

/** The box of a kind inside another one. @param {Buffer} b @param {{ at: number, to: number } | undefined} parent @param {string} kind */
const inner = (b, parent, kind) => (parent ? [...boxes(b, parent.at, parent.to)].find((x) => x.kind === kind) : undefined);

/** A table's rows, each of so many numbers. @param {Buffer} b @param {{ at: number, to: number } | undefined} box @param {number} columns @returns {number[][]} */
function rows(b, box, columns) {
  if (!box || box.at + 8 > box.to) return [];
  const count = Math.min(b.readUInt32BE(box.at + 4), Math.floor((box.to - box.at - 8) / (4 * columns)));
  return Array.from({ length: count }, (_, i) => Array.from({ length: columns }, (_, c) => b.readUInt32BE(box.at + 8 + 4 * (i * columns + c))));
}

/** The ticks in a second, as a movie's or a track's header has them. @param {Buffer} b @param {{ at: number } | undefined} box */
const ticksOf = (b, box) => (box ? b.readUInt32BE(box.at + (b[box.at] === 1 ? 20 : 12)) : 0) || 1;

/** How much later than its own clock a track is shown, ms. @param {Buffer} b @param {{ at: number, to: number } | undefined} box @param {number} movie ticks in a second @param {number} track the same */
function delayOf(b, box, movie, track) {
  if (!box) return 0;
  const long = b[box.at] === 1;
  let wait = 0;
  for (let at = box.at + 8; at + (long ? 20 : 12) <= box.to; at += long ? 20 : 12) {
    const begins = long ? Number(b.readBigInt64BE(at + 8)) : b.readInt32BE(at + 4);
    if (begins >= 0) return wait - (begins * 1000) / track;
    wait += ((long ? Number(b.readBigUInt64BE(at)) : b.readUInt32BE(at)) * 1000) / movie;
  }
  return wait;
}

/**
 * The text subtitles of an MP4 file, read like a Matroska file's. Its tables say where every line is.
 * @param {import('./matroska.js').File} file @param {number} index the track's place among all tracks
 */
export async function subtitlesOfMp4(file, index) {
  const broken = () => Object.assign(new Error("The subtitles inside this file can't be read."), { status: 422 });
  const moov = (await descriptions(file))[0]?.moov;
  const [whole] = moov ? boxes(moov) : [];
  if (!moov || !whole) throw broken();
  const trak = [...boxes(moov, whole.at, whole.to)].filter((b) => b.kind === 'trak')[index];
  const mdia = inner(moov, trak, 'mdia');
  const handler = inner(moov, mdia, 'hdlr');
  const stbl = inner(moov, inner(moov, mdia, 'minf'), 'stbl');
  const sizes = inner(moov, stbl, 'stsz');
  if (!handler || !sizes || !SUBTITLES.has(moov.toString('latin1', handler.at + 8, handler.at + 12))) throw broken();

  const ticks = ticksOf(moov, inner(moov, mdia, 'mdhd'));
  const delay = delayOf(moov, inner(moov, inner(moov, trak, 'edts'), 'elst'), ticksOf(moov, inner(moov, whole, 'mvhd')), ticks);
  const far = inner(moov, stbl, 'co64');
  const chunks = far ? rows(moov, far, 2).map(([high = 0, low = 0]) => high * 2 ** 32 + low) : rows(moov, inner(moov, stbl, 'stco'), 1).map(([at = 0]) => at);
  const runs = rows(moov, inner(moov, stbl, 'stsc'), 3);
  const same = moov.readUInt32BE(sizes.at + 4);
  const count = moov.readUInt32BE(sizes.at + 8);
  const sizeOf = (/** @type {number} */ n) => same || (sizes.at + 16 + 4 * n <= sizes.to ? moov.readUInt32BE(sizes.at + 12 + 4 * n) : 0);
  const lasting = rows(moov, inner(moov, stbl, 'stts'), 2);

  /** @type {{ s: number, e: number, at: number, size: number }[]} */
  const lines = [];
  let [n, time, step, left, run] = [0, 0, 0, lasting[0]?.[0] ?? 0, 0];
  for (let c = 0; c < chunks.length && n < count; c++) {
    while ((runs[run + 1]?.[0] ?? Infinity) <= c + 1) run++;
    let at = chunks[c] ?? 0;
    for (let k = runs[run]?.[1] ?? 0; k > 0 && n < count; k--, n++) {
      while (!left && step < lasting.length) left = lasting[++step]?.[0] ?? 0;
      const lasts = lasting[step]?.[1] ?? 0;
      const size = sizeOf(n);
      const ms = (/** @type {number} */ t) => Math.round((t * 1000) / ticks + delay);
      // Two bytes say how long the text is: nothing else is a pause between two lines.
      if (size > 2 && size < LONGEST) lines.push({ s: ms(time), e: ms(time + lasts), at, size });
      time += lasts;
      left--;
      at += size;
    }
  }

  return {
    places: () => lines,
    /** @param {number} _index @param {number} from ms @param {import('./matroska.js').Reading} reading */
    async read(_index, from, { found, go }) {
      const handle = await openFile(file);
      try {
        // The lines that are wanted now come first: a slow disk takes a while for all of them.
        const now = Math.max(0, lines.findIndex((l) => l.e >= from - BEFORE_MS));
        const order = [...lines.slice(now), ...lines.slice(0, now)];
        let next = 0;
        const one = async () => {
          for (let i = next++; i < order.length && go(); i = next++) {
            const { s, e, at, size } = /** @type {(typeof lines)[number]} */ (order[i]);
            const b = Buffer.alloc(size);
            const { bytesRead } = await handle.read(b, 0, size, at);
            const text = b.subarray(2, 2 + b.readUInt16BE(0));
            if (bytesRead === size && text.length) found({ s, e, data: text });
          }
        };
        await Promise.all(Array.from({ length: AT_ONCE }, one));
      } finally {
        await handle.close();
      }
    },
  };
}
