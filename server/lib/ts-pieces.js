// Cuts an MPEG transport stream, as it comes, into pieces that each begin with a key frame of the picture.

const PACKET = 188;
const SYNC = 0x47;
/** The first stream ffmpeg writes: the picture. */
const PICTURE = 0x100;
/** The tables that say what is in the stream. ffmpeg repeats them before every frame when asked to. */
const TABLES = new Set([0x0000, 0x0011, 0x1000]);

/** The first packet of a picture that can be shown without the ones before it. @param {Buffer} p */
function beginsKeyFrame(p) {
  const pid = p.readUInt16BE(1) & 0x1fff;
  const [starts, extra] = [(p.readUInt8(1) & 0x40) !== 0, (p.readUInt8(3) & 0x20) !== 0 && p.readUInt8(4) > 0];
  return pid === PICTURE && starts && extra && (p.readUInt8(5) & 0x40) !== 0;
}

/** @param {(piece: Buffer) => void} made */
export function createCutter(made) {
  /** Less than a packet, from the end of the last chunk. */
  let rest = Buffer.alloc(0);
  /** @type {Buffer[]} */
  let piece = [];
  /** Tables just read: they belong with the frame that follows. @type {Buffer[]} */
  let tables = [];
  let begun = false;

  function flush() {
    if (begun) made(Buffer.concat(piece));
    piece = [];
  }

  return {
    /** @param {Buffer} chunk */
    add(chunk) {
      const all = rest.length ? Buffer.concat([rest, chunk]) : chunk;
      const whole = all.length - (all.length % PACKET);
      for (let at = 0; at < whole; at += PACKET) {
        const p = all.subarray(at, at + PACKET);
        if (p[0] !== SYNC) throw new Error('not a transport stream');
        if (TABLES.has(p.readUInt16BE(1) & 0x1fff)) {
          tables.push(p);
          continue;
        }
        if (beginsKeyFrame(p)) {
          flush();
          begun = true;
        }
        piece.push(...tables, p);
        tables = [];
      }
      rest = Buffer.from(all.subarray(whole));
    },
    /** The stream is over: what is left is the last piece. */
    end: flush,
  };
}
