// Sends a file to the TV's player, which asks for it in pieces (HTTP ranges).
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { extname } from 'node:path';
import { pipeline } from 'node:stream';

const TYPES = { '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mkv': 'video/x-matroska', '.jpg': 'image/jpeg' };
export const VIDEO_TYPES = ['.mp4', '.m4v', '.mkv'];

/**
 * The bytes a Range header asks for: null = the whole file, 'bad' = outside it.
 * @param {string | undefined} header @param {number} size @returns {{ start: number, end: number } | null | 'bad'}
 */
export function parseRange(header, size) {
  const m = /^bytes=(\d*)-(\d*)$/.exec(header ?? '');
  if (!m || (!m[1] && !m[2])) return null;
  // "bytes=-500" is the last 500 bytes.
  const start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
  const end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
  return start > end || start >= size ? 'bad' : { start, end };
}

/**
 * @param {import('./reply.js').Req} req @param {import('./reply.js').Res} res @param {string} file
 * @param {Buffer} [head] sent before the file, as if it were its beginning @param {string} [type] what the two are together
 */
export async function sendFile(req, res, file, head = Buffer.alloc(0), type = '') {
  const size = head.length + (await stat(file)).size;
  const range = parseRange(req.headers.range, size);
  if (range === 'bad') {
    res.writeHead(416, { 'Content-Range': `bytes */${size}` }).end();
    return;
  }
  const { start, end } = range ?? { start: 0, end: size - 1 };
  /** @type {Record<string, string | number>} */
  const headers = {
    'Content-Type': type || (TYPES[/** @type {keyof typeof TYPES} */ (extname(file).toLowerCase())] ?? 'application/octet-stream'),
    'Content-Length': end - start + 1,
    'Accept-Ranges': 'bytes',
  };
  if (range) headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
  res.writeHead(range ? 206 : 200, headers);
  if (req.method === 'HEAD') return void res.end();
  if (start < head.length) {
    const part = head.subarray(start, end + 1);
    if (end < head.length) return void res.end(part);
    res.write(part);
  }
  // A TV that jumps drops the connection: not an error.
  pipeline(createReadStream(file, { start: Math.max(0, start - head.length), end: end - head.length }), res, () => {});
}
