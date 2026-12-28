// How OpenSubtitles knows a video file: its size and its first and last 64 KB, added up.
import { openFile } from './matroska.js';

const PIECE = 64 * 1024;

/** @param {import('./matroska.js').File} file @returns {Promise<string>} '' when it is too small or can't be read whole */
export async function fingerprint(file) {
  const handle = await openFile(file);
  try {
    const { size } = await handle.stat();
    if (!(size >= 2 * PIECE)) return '';
    let sum = BigInt(size);
    for (const at of [0, size - PIECE]) {
      const b = Buffer.alloc(PIECE);
      if ((await handle.read(b, 0, PIECE, at)).bytesRead !== PIECE) return '';
      for (let i = 0; i < PIECE; i += 8) sum += b.readBigUInt64LE(i);
    }
    return BigInt.asUintN(64, sum).toString(16).padStart(16, '0');
  } finally {
    await handle.close();
  }
}
