// Subtitles that are pictures (PGS, from discs): one packet holds what is on the screen from its time on.
import { crc32, deflateSync } from 'node:zlib';

/** @typedef {{ width: number, height: number, rows: Buffer }} Bitmap rows: a colour's number for each point */
/** @typedef {{ id: number, x: number, y: number }} Shown */
/** @typedef {{ tall: number, fresh: boolean, palette: number, shown: Shown[], palettes: Map<number, Buffer>, bitmaps: Map<number, Bitmap> }} Screen fresh: needs nothing from the ones before */

const PALETTE = 0x14;
const BITMAP = 0x15;
const SCREEN = 0x16;

/** Points of one colour are written once, with how many there are. @param {Buffer} data @param {number} width @param {number} height */
function unpack(data, width, height) {
  const rows = Buffer.alloc(width * height);
  let at = 0;
  let y = 0;
  let x = 0;
  while (at < data.length && y < height) {
    let color = /** @type {number} */ (data[at++]);
    let many = 1;
    if (color === 0) {
      const how = data[at++] ?? 0;
      if (how === 0) {
        y++;
        x = 0;
        continue;
      }
      many = how & 0x3f;
      if (how & 0x40) many = many * 256 + (data[at++] ?? 0);
      if (how & 0x80) color = data[at++] ?? 0;
    }
    if (color) rows.fill(color, y * width + x, y * width + Math.min(width, x + many));
    x += many;
  }
  return rows;
}

/** @param {Buffer} packet @returns {Screen} */
export function readScreen(packet) {
  /** @type {Screen} */
  const screen = { tall: 1080, fresh: false, palette: 0, shown: [], palettes: new Map(), bitmaps: new Map() };
  let part = { id: 0, width: 0, height: 0, data: /** @type {Buffer[]} */ ([]) };
  for (let at = 0; at + 3 <= packet.length; ) {
    const kind = packet[at];
    const b = packet.subarray(at + 3, at + 3 + packet.readUInt16BE(at + 1));
    at += 3 + b.length;
    if (kind === SCREEN && b.length >= 11) {
      screen.tall = b.readUInt16BE(2);
      screen.fresh = b.readUInt8(7) !== 0;
      screen.palette = b.readUInt8(9);
      for (let i = 0, o = 11; i < b.readUInt8(10) && o + 8 <= b.length; i++) {
        screen.shown.push({ id: b.readUInt16BE(o), x: b.readUInt16BE(o + 4), y: b.readUInt16BE(o + 6) });
        o += b.readUInt8(o + 3) & 0x80 ? 16 : 8;
      }
    } else if (kind === PALETTE && b.length >= 2) {
      screen.palettes.set(b.readUInt8(0), b.subarray(2));
    } else if (kind === BITMAP && b.length >= 4) {
      const [first, last] = [b.readUInt8(3) & 0x80, b.readUInt8(3) & 0x40];
      if (first && b.length >= 11) part = { id: b.readUInt16BE(0), width: b.readUInt16BE(7), height: b.readUInt16BE(9), data: [] };
      part.data.push(b.subarray(first ? 11 : 4));
      if (last) screen.bitmaps.set(part.id, { width: part.width, height: part.height, rows: unpack(Buffer.concat(part.data), part.width, part.height) });
    }
  }
  return screen;
}

/** Whether a screen has everything it shows. @param {Screen} s */
export const complete = (s) => s.shown.every((o) => s.bitmaps.has(o.id)) && (!s.shown.length || s.palettes.has(s.palette));

/** Takes what a screen lacks from the one before it. @param {Screen} s @param {Screen} before */
export function fill(s, before) {
  for (const [id, p] of before.palettes) if (!s.palettes.has(id)) s.palettes.set(id, p);
  for (const [id, b] of before.bitmaps) if (!s.bitmaps.has(id)) s.bitmaps.set(id, b);
}

/** Its colours as red, green, blue and how solid. @param {Buffer} palette @param {number} tall */
function colours(palette, tall) {
  const out = Buffer.alloc(256 * 4);
  // Discs in HD count colours in another way than older ones.
  const [r, g1, g2, b] = tall > 576 ? [1.793, 0.533, 0.213, 2.112] : [1.596, 0.813, 0.391, 2.017];
  const byte = (/** @type {number} */ v) => Math.max(0, Math.min(255, Math.round(v)));
  for (let at = 0; at + 5 <= palette.length; at += 5) {
    const [id = 0, y = 0, cr = 0, cb = 0, solid = 0] = palette.subarray(at, at + 5);
    const [l, u, v] = [1.164 * (y - 16), cb - 128, cr - 128];
    out.set([byte(l + r * v), byte(l - g1 * v - g2 * u), byte(l + b * u), solid], id * 4);
  }
  return out;
}

/** @param {number} width @param {number} height @param {Buffer} rgba */
function png(width, height, rgba) {
  const rows = Buffer.alloc(height * (width * 4 + 1));
  for (let y = 0; y < height; y++) rgba.copy(rows, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4);
  const chunk = (/** @type {string} */ kind, /** @type {Buffer} */ data) => {
    const body = Buffer.concat([Buffer.from(kind, 'latin1'), data]);
    const [size, sum] = [Buffer.alloc(4), Buffer.alloc(4)];
    size.writeUInt32BE(data.length);
    sum.writeUInt32BE(crc32(body));
    return Buffer.concat([size, body, sum]);
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), chunk('IHDR', head), chunk('IDAT', deflateSync(rows, { level: 1 })), chunk('IEND', Buffer.alloc(0))]);
}

/** A screen as a picture, cut to what is on it. An empty one is a single clear point. @param {Screen} s */
export function drawScreen(s) {
  const pieces = s.shown.flatMap((o) => {
    const bitmap = s.bitmaps.get(o.id);
    return bitmap?.width && bitmap.height ? [{ ...o, ...bitmap }] : [];
  });
  if (!pieces.length) return png(1, 1, Buffer.alloc(4));
  const [left, top] = [Math.min(...pieces.map((p) => p.x)), Math.min(...pieces.map((p) => p.y))];
  const [width, height] = [Math.max(...pieces.map((p) => p.x + p.width)) - left, Math.max(...pieces.map((p) => p.y + p.height)) - top];
  const rgba = Buffer.alloc(width * height * 4);
  const palette = colours(s.palettes.get(s.palette) ?? Buffer.alloc(0), s.tall);
  for (const p of pieces)
    for (let y = 0; y < p.height; y++)
      for (let x = 0; x < p.width; x++) {
        const colour = /** @type {number} */ (p.rows[y * p.width + x]) * 4;
        if (palette[colour + 3]) palette.copy(rgba, ((y + p.y - top) * width + x + p.x - left) * 4, colour, colour + 4);
      }
  return png(width, height, rgba);
}
