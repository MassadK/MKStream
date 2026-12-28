// Small helpers for answering a request.

/** @typedef {import('node:http').IncomingMessage} Req @typedef {import('node:http').ServerResponse} Res */

/** @param {Res} res @param {number} status @param {unknown} body */
export function sendJson(res, status, body) {
  const text = JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(text), 'Cache-Control': 'no-store' });
  res.end(text);
}

/** The list a video stream starts from. @param {Res} res @param {string} text */
export function sendList(res, text) {
  res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl', 'Cache-Control': 'no-store', ...(text ? { 'Content-Length': Buffer.byteLength(text) } : {}) });
  res.end(text);
}

/** One piece of a video stream. @param {Res} res @param {Buffer} bytes */
export function sendPiece(res, bytes) {
  res.writeHead(200, { 'Content-Type': 'video/mp2t', 'Cache-Control': 'no-store', 'Content-Length': bytes.length });
  res.end(bytes);
}

/** @param {Res} res @param {Buffer} bytes a JPEG or a PNG */
export function sendPicture(res, bytes) {
  res.writeHead(200, { 'Content-Type': bytes[0] === 0x89 ? 'image/png' : 'image/jpeg', 'Content-Length': bytes.length });
  res.end(bytes);
}

/** Bodies that were read, for when a request is answered in another way after all. @type {WeakMap<Req, Buffer>} */
const bodies = new WeakMap();

/** The whole body of a request, refused past `limit` bytes. @param {Req} req @param {number} limit @returns {Promise<Buffer>} */
export async function readBody(req, limit) {
  const had = bodies.get(req);
  if (had) return had;
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw Object.assign(new Error('too big'), { status: 413 });
    chunks.push(chunk);
  }
  const body = Buffer.concat(chunks);
  bodies.set(req, body);
  return body;
}
