// Reading the subtitles inside a Matroska file (.mkv) without reading the rest of it: most files keep an index of where
// each line is. One without the index is read through from its start, which takes as long as the disk does.
import { open } from 'node:fs/promises';
import { inflateSync } from 'node:zlib';

/** @typedef {{ number: number, type: number, codec: string, prefix: Buffer, packed: boolean, lasts: number }} Track lasts: ns of one frame, 0 when not said */
/** @typedef {{ s: number, e: number, data: Buffer }} Packet one subtitle: from, to (0 when the file doesn't say), what it holds */
/** @typedef {{ s: number, cluster: number, within: number }} Place a packet's time (ms), its cluster, and where it is inside that */
/** @typedef {{ at: number, bytes: Buffer }} Patch other bytes for a place in the file */
/** @typedef {{ found: (p: Packet) => void, go: () => boolean }} Reading go: whether it is still wanted */
/** An open file, as far as it is used here. @typedef {{ stat: () => Promise<{ size: number }>, read: (into: Buffer, offset: number, length: number, position: number) => Promise<{ bytesRead: number }>, close: () => Promise<void> }} Handle */
/** Where a file is, or what opens it. @typedef {string | (() => Promise<Handle>)} File */
/** @typedef {{ track: number, time: number, at: number, size: number, key: boolean }} Frame one picture or piece of sound: when it is shown (ticks), where it lies in the file */
/** @typedef {{ id: number, at: number, size: number }} Element at: where its contents begin; size: Infinity when not said */

const ID = {
  Segment: 0x18538067, SeekHead: 0x114d9b74, Seek: 0x4dbb, SeekID: 0x53ab, SeekPosition: 0x53ac,
  Info: 0x1549a966, TimestampScale: 0x2ad7b1,
  Tracks: 0x1654ae6b, Checksum: 0xbf, TrackEntry: 0xae, BlockAdditionMapping: 0x41e4, BlockAddIDType: 0x41e7, TrackNumber: 0xd7, TrackType: 0x83, CodecID: 0x86,
  ContentEncodings: 0x6d80, ContentEncoding: 0x6240, ContentCompression: 0x5034, ContentCompAlgo: 0x4254, ContentCompSettings: 0x4255,
  Cues: 0x1c53bb6b, CuePoint: 0xbb, CueTime: 0xb3, CueTrackPositions: 0xb7, CueTrack: 0xf7, CueClusterPosition: 0xf1, CueRelativePosition: 0xf0,
  Cluster: 0x1f43b675, Timestamp: 0xe7, SimpleBlock: 0xa3, BlockGroup: 0xa0, Block: 0xa1, BlockDuration: 0x9b, ReferenceBlock: 0xfb,
  DefaultDuration: 0x23e383,
};
const CLUSTER = Buffer.from('1f43b675', 'hex');
const SOUND = 2;
const SUBTITLES = 17;
const WINDOW = 256 * 1024;
/** Enough for a line of text and what stands around it. */
const NEAR = 4 * 1024;
/** Read at each step when only the starts of frames are wanted. */
const HOP = 16 * 1024;
const LACES = 2 * 1024;
const AT_ONCE = 8;
/** A line that began this long before may still be on the screen. */
const BEFORE_MS = 10_000;
/** Larger than any subtitle, or any index. */
const TOO_BIG = 256 * 1024 * 1024;

/** @param {File} file @returns {Promise<Handle>} */
export const openFile = (file) => (typeof file === 'string' ? open(file, 'r') : file());

const broken = () => Object.assign(new Error("The subtitles inside this file can't be read."), { status: 422 });

/** A number as Matroska packs it: how long it is stands in its first bits. @param {Buffer} b @param {number} at @param {boolean} marked keep those bits, as in ids */
function packed(b, at, marked) {
  const first = b[at];
  if (!first) return null;
  const length = Math.clz32(first) - 23;
  if (at + length > b.length) return null;
  let value = marked ? first : first & (0xff >> length);
  let unknown = !marked && value === 0xff >> length;
  for (let i = 1; i < length; i++) {
    const byte = /** @type {number} */ (b[at + i]);
    value = value * 256 + byte;
    unknown &&= byte === 0xff;
  }
  return { value: unknown ? Infinity : value, length };
}

/** @param {Buffer} b @param {number} at @param {number} start where b begins in the file @returns {Element | null} */
function header(b, at, start) {
  const id = packed(b, at, true);
  const size = id && packed(b, at + id.length, false);
  return size ? { id: id.value, at: start + at + id.length + size.length, size: size.value } : null;
}

/** What is inside an element that was read whole. @param {Buffer} b from: where the element itself begins in b @returns {Generator<{ id: number, data: Buffer, from: number }>} */
function* inside(b) {
  for (let at = 0; at < b.length; ) {
    const h = header(b, at, 0);
    if (!h || h.at + h.size > b.length) return;
    yield { id: h.id, data: b.subarray(h.at, h.at + h.size), from: at };
    at = h.at + h.size;
  }
}

/** The sizes of the frames that share a block, and where the first begins. @param {Buffer} b the block's start @param {number} at after its flags @param {number} kind of lacing @param {number} size the whole block's */
function laced(b, at, kind, size) {
  if (kind === 0) return { from: at, sizes: [size - at] };
  const count = (b[at++] ?? 0) + 1;
  /** @type {number[]} */
  const sizes = [];
  if (kind === 1) {
    for (let i = 1; i < count; i++) {
      let n = 0;
      let byte = 255;
      while (byte === 255) n += byte = b[at++] ?? 0;
      sizes.push(n);
    }
  } else if (kind === 3) {
    for (let i = 1; i < count; i++) {
      const n = packed(b, at, false);
      if (!n) throw broken();
      // The first is a size, the others how much they differ from the one before.
      sizes.push(i === 1 ? n.value : (sizes.at(-1) ?? 0) + n.value - (2 ** (7 * n.length - 1) - 1));
      at += n.length;
    }
  }
  if (kind === 2) return { from: at, sizes: Array.from({ length: count }, () => (size - at) / count) };
  return { from: at, sizes: [...sizes, size - at - sizes.reduce((a, n) => a + n, 0)] };
}

const number = (/** @type {Buffer} */ b) => b.reduce((n, byte) => n * 256 + byte, 0);
/** @param {Buffer} b @param {number} id */
const child = (b, id) => [...inside(b)].find((x) => x.id === id)?.data;

/** What marks a picture as Dolby Vision: its settings, and those of its second layer. */
const DOLBY_VISION = new Set(['dvcC', 'dvvC', 'dvwC', 'hvcE']);

/** Empty space in place of an element, exactly as long. @param {number} size at least 9 */
function space(size) {
  const b = Buffer.from([0xec, 0x01, 0, 0, 0, 0, 0, 0, 0]);
  b.writeUInt32BE(size - b.length, 5);
  return b;
}

/**
 * Hides parts of the file's list of tracks from a player. Nothing moves: each becomes an empty space of its own size.
 * @param {Buffer} tracks the list @param {number} at where it begins in the file
 * @param {(entry: Buffer, n: number) => { from: number, size: number }[]} hide what to hide of a track: where it begins from the track's contents on, -1 for the whole track
 * @returns {Patch[]}
 */
function hideIn(tracks, at, hide) {
  /** @type {Patch[]} */
  const patches = [];
  let sum = -1;
  let n = 0;
  for (const entry of inside(tracks)) {
    // A checksum over the list would no longer fit.
    if (entry.id === ID.Checksum) sum = entry.from;
    if (entry.id !== ID.TrackEntry) continue;
    const start = entry.data.byteOffset - tracks.byteOffset;
    for (const { from, size } of hide(entry.data, n++)) patches.push(from < 0 ? { at: at + entry.from, bytes: space(start - entry.from + entry.data.length) } : { at: at + start + from, bytes: space(size) });
  }
  if (patches.length && sum >= 0) patches.push({ at: at + sum, bytes: Buffer.from([0xec]) });
  return patches;
}

/** Without what marks it as Dolby Vision a player finds only the HDR10 picture under it. @param {Buffer} entry */
const visionMarks = (entry) =>
  [...inside(entry)]
    .filter(({ id, data }) => id === ID.BlockAdditionMapping && DOLBY_VISION.has((child(data, ID.BlockAddIDType) ?? '').toString('latin1')))
    .map(({ data, from }) => ({ from, size: data.byteOffset + data.length - entry.byteOffset - from }));

/** @param {Buffer} entry @returns {Track} */
function track(entry) {
  const t = { number: 0, type: 0, codec: '', prefix: Buffer.alloc(0), packed: false, lasts: 0 };
  for (const { id, data } of inside(entry)) {
    if (id === ID.TrackNumber) t.number = number(data);
    else if (id === ID.TrackType) t.type = number(data);
    else if (id === ID.DefaultDuration) t.lasts = number(data);
    else if (id === ID.CodecID) t.codec = data.toString('latin1').replace(/\0+$/, '');
    else if (id === ID.ContentEncodings) {
      const how = child(child(data, ID.ContentEncoding) ?? Buffer.alloc(0), ID.ContentCompression);
      if (!how) continue;
      const kind = number(child(how, ID.ContentCompAlgo) ?? Buffer.alloc(0));
      if (kind === 0) t.packed = true;
      else if (kind === 3) t.prefix = Buffer.from(child(how, ID.ContentCompSettings) ?? '');
    }
  }
  return t;
}

/**
 * What a file holds. It is open only while something is read from it, so it can be renamed or deleted at any time.
 * @param {File} file
 */
export async function openMatroska(file) {
  /** @type {Promise<Handle> | null} */
  let opened = null;
  let users = 0;
  /** @template T @param {() => Promise<T>} run @returns {Promise<T>} */
  async function using(run) {
    users++;
    const mine = (opened ??= openFile(file));
    try {
      handle = await mine;
      return await run();
    } finally {
      if (--users === 0) {
        opened = null;
        await mine.then((h) => h.close(), () => {});
      }
    }
  }
  /** @type {Handle} */
  let handle;
  let end = 0;

  /** @param {number} at @param {number} length @returns {Promise<Buffer>} shorter at the end of the file */
  async function read(at, length) {
    const b = Buffer.allocUnsafe(Math.max(0, Math.min(length, end - at)));
    let got = 0;
    while (got < b.length) {
      const { bytesRead } = await handle.read(b, got, b.length - got, at + got);
      if (!bytesRead) break;
      got += bytesRead;
    }
    return b.subarray(0, got);
  }

  let near = { at: 0, b: Buffer.alloc(0) };
  /** The element that begins here, keeping what was read around it for the next one. @param {number} at */
  async function element(at) {
    if (at < near.at || at + 12 > near.at + near.b.length) near = { at, b: await read(at, WINDOW) };
    return header(near.b, at - near.at, near.at);
  }
  /** @param {Element} e */
  async function whole(e) {
    if (e.size > TOO_BIG) throw broken();
    if (e.at >= near.at && e.at + e.size <= near.at + near.b.length) return near.b.subarray(e.at - near.at, e.at - near.at + e.size);
    return read(e.at, e.size);
  }

  return using(async () => {
    end = (await handle.stat()).size;
    const top = await element(0);
    const segment = top && (await element(top.at + top.size));
    if (segment?.id !== ID.Segment) throw broken();

    // The parts wanted stand before the first picture, or the list there says where they are.
    /** @type {Map<number, Element>} */
    const parts = new Map();
    let first = end;
    for (let at = segment.at; at < end; ) {
      const e = await element(at);
      if (!e) break;
      if (e.id === ID.Cluster) {
        first = at;
        break;
      }
      parts.set(e.id, e);
      at = e.at + e.size;
    }
    const list = parts.get(ID.SeekHead);
    for (const seek of list ? inside(await whole(list)) : []) {
      const [id, at] = [child(seek.data, ID.SeekID), child(seek.data, ID.SeekPosition)];
      if (!id || !at || parts.has(number(id))) continue;
      const e = await element(segment.at + number(at));
      if (e && e.id === number(id)) parts.set(e.id, e);
    }

    /** @param {number} id */
    const part = async (id) => {
      const e = parts.get(id);
      return e ? whole(e) : Buffer.alloc(0);
    };
    const scale = number(child(await part(ID.Info), ID.TimestampScale) ?? Buffer.alloc(0)) || 1_000_000;
    const ms = (/** @type {number} */ ticks) => Math.round((ticks * scale) / 1e6);
    const trackList = await part(ID.Tracks);
    const listAt = parts.get(ID.Tracks)?.at ?? 0;
    const noDolbyVision = hideIn(trackList, listAt, visionMarks);
    const tracks = [...inside(trackList)].filter((x) => x.id === ID.TrackEntry).map((x) => track(x.data));

    /** Its packet when a block is of the track. @param {Buffer} b @param {number} time the cluster's @param {number} lasts ticks @param {Track} t @returns {Packet | null} */
    const packet = (b, time, lasts, t) => {
      const n = packed(b, 0, false);
      if (n?.value !== t.number || b.length < n.length + 3) return null;
      const from = time + b.readInt16BE(n.length);
      const body = b.subarray(n.length + 3);
      return { s: ms(from), e: lasts ? ms(from + lasts) : 0, data: t.packed ? inflateSync(body) : Buffer.concat([t.prefix, body]) };
    };
    /** @param {Buffer} group @param {number} time @param {Track} t */
    const grouped = (group, time, t) => packet(child(group, ID.Block) ?? Buffer.alloc(0), time, number(child(group, ID.BlockDuration) ?? Buffer.alloc(0)), t);

    /** Every place in the file's index, by track; within: -1 when it only names the cluster. @type {Map<number, Place[]>} */
    const index = new Map();
    for (const point of inside(await part(ID.Cues))) {
      if (point.id !== ID.CuePoint) continue;
      const s = ms(number(child(point.data, ID.CueTime) ?? Buffer.alloc(0)));
      for (const { id, data } of inside(point.data)) {
        if (id !== ID.CueTrackPositions) continue;
        const [of, cluster, within] = [child(data, ID.CueTrack), child(data, ID.CueClusterPosition), child(data, ID.CueRelativePosition)];
        if (!of || !cluster) continue;
        const places = index.get(number(of)) ?? [];
        places.push({ s, cluster: segment.at + number(cluster), within: within ? number(within) : -1 });
        index.set(number(of), places);
      }
    }
    /** Where the track's packets are, empty when the index doesn't say. @param {Track} t */
    const indexed = (t) => {
      const places = index.get(t.number) ?? [];
      return places.every((p) => p.within >= 0) ? places : [];
    };
    /** The last cluster that begins by this moment. @param {number} from ms */
    const clusterAt = (from) => [...index.values()].flat().reduce((best, p) => (p.s <= from ? Math.max(best, p.cluster) : best), first);

    /** @param {Place} place @param {Track} t */
    async function at(place, t) {
      const c = header(await read(place.cluster, 12), 0, place.cluster);
      if (c?.id !== ID.Cluster) throw broken();
      const start = c.at + place.within;
      const b = await read(start, NEAR);
      const h = header(b, 0, start);
      if (!h || (h.id !== ID.BlockGroup && h.id !== ID.SimpleBlock) || h.size > TOO_BIG) throw broken();
      const from = h.at - start;
      const body = from + h.size <= b.length ? b.subarray(from, from + h.size) : await read(h.at, h.size);
      const p = h.id === ID.BlockGroup ? grouped(body, 0, t) : packet(body, 0, 0, t);
      if (!p) return null;
      // The index has the time itself; the block's is counted from its cluster's.
      return { s: place.s, e: p.e ? place.s + (p.e - p.s) : 0, data: p.data };
    }

    /** Where the first cluster from here on begins, or the end of the file. @param {number} from */
    async function nextCluster(from) {
      for (let pos = from; pos < end; pos += WINDOW - CLUSTER.length + 1) {
        const found = (await read(pos, WINDOW)).indexOf(CLUSTER);
        if (found >= 0) return pos + found;
      }
      return end;
    }

    /** Every packet of the track that begins in this part of the file. @param {Track} t @param {number} from @param {number} to @param {Reading} reading */
    async function through(t, from, to, { found, go }) {
      let time = 0;
      for (let pos = from; pos < to; ) {
        const e = await element(pos);
        if (!e) {
          // A damaged stretch: on from the next cluster that is whole.
          if (!go()) return;
          pos = await nextCluster(pos + 1);
          continue;
        }
        if (e.id === ID.Cluster) {
          if (!go()) return;
          pos = e.at;
          continue;
        }
        if (e.id === ID.Timestamp) time = number(await whole(e));
        else if (e.id === ID.SimpleBlock || e.id === ID.BlockGroup) {
          // Which track it is of stands at its very start, so another one's pictures and sound are skipped.
          const inner = e.id === ID.BlockGroup ? await element(e.at) : e;
          const which = inner?.id === ID.Block || inner === e ? packed(await whole({ ...inner, size: Math.min(8, inner.size) }), 0, false)?.value : t.number;
          if (which === t.number) {
            const p = e.id === ID.BlockGroup ? grouped(await whole(e), time, t) : packet(await whole(e), time, 0, t);
            if (p) found(p);
          }
        }
        pos = e.at + e.size;
      }
    }

    /** @param {number} index a track's place among all the file's tracks */
    const subtitles = (index) => {
      const t = tracks[index];
      if (t?.type !== SUBTITLES) throw broken();
      return t;
    };

    return {
      tracks,
      noDolbyVision,
      /** What to change so a player finds only one of the soundtracks; null when that number is no soundtrack. @param {number} index @returns {Patch[] | null} */
      onlySound: (index) => (tracks[index]?.type !== SOUND ? null : hideIn(trackList, listAt, (_entry, n) => (n !== index && tracks[n]?.type === SOUND ? [{ from: -1, size: 0 }] : []))),
      /** Nanoseconds in a tick. */
      scale,
      size: end,

      /**
       * Every frame of some tracks, in the file's order. Only what stands before each is read.
       * @param {Set<number>} wanted the tracks' numbers @param {(f: Frame) => void} found @param {(done: number) => boolean | Promise<boolean>} go told how much is done, 0 to 1; whether it is still wanted
       */
      frames: (wanted, found, go) =>
        using(async () => {
          let time = 0;
          let far = { at: 0, b: Buffer.alloc(0) };
          /** @param {number} at @param {number} length */
          const bytes = async (at, length) => {
            if (at < far.at || at + length > far.at + far.b.length) far = { at, b: await read(at, HOP) };
            return far.b.subarray(at - far.at, at - far.at + length);
          };
          for (let pos = first; pos < end; ) {
            const e = header(await bytes(pos, 12), 0, pos);
            if (!e) throw broken();
            if (e.id === ID.Cluster) {
              if (!(await go(pos / end))) return false;
              pos = e.at;
              continue;
            }
            pos = e.at + e.size;
            if (e.id === ID.Timestamp) time = number(await bytes(e.at, e.size));
            if (e.id !== ID.SimpleBlock && e.id !== ID.BlockGroup) continue;
            let block = e;
            let key = false;
            if (e.id === ID.BlockGroup) {
              key = true;
              let inner = null;
              for (let at = e.at; at < pos; ) {
                const x = header(await bytes(at, 12), 0, at);
                if (!x) throw broken();
                if (x.id === ID.Block) inner = x;
                if (x.id === ID.ReferenceBlock) key = false;
                at = x.at + x.size;
              }
              if (!inner) continue;
              block = inner;
            }
            // Room for the sizes of many small frames that share a block.
            const b = await bytes(block.at, Math.min(LACES, block.size));
            const n = packed(b, 0, false);
            if (!n || !wanted.has(n.value)) continue;
            const flags = b.readUInt8(n.length + 2);
            const { from, sizes } = laced(b, n.length + 3, (flags >> 1) & 3, block.size);
            let at = block.at + from;
            for (const size of sizes) {
              found({ track: n.value, time: time + b.readInt16BE(n.length), at, size, key: e.id === ID.SimpleBlock ? (flags & 0x80) !== 0 : key });
              at += size;
            }
          }
          return true;
        }),

      /** Where each packet of a track is, empty when the file has no index of it. @param {number} index */
      places: (index) => indexed(subtitles(index)),

      /** One of them. @param {number} index @param {Place} place */
      packet: (index, place) => using(() => at(place, subtitles(index))),

      /**
       * Finds all of a track's packets, in any order. It begins near `from` and comes to what is before that last.
       * @param {number} index @param {number} from ms @param {Reading} reading
       */
      read: (index, from, reading) =>
        using(async () => {
          const t = subtitles(index);
          const places = [...indexed(t)];
          if (!places.length) {
            const middle = clusterAt(from);
            await through(t, middle, end, reading);
            return through(t, first, middle, reading);
          }
          // The lines that are wanted now come first: a slow disk takes a while for all of them.
          const now = Math.max(0, places.findIndex((p) => p.s >= from - BEFORE_MS));
          places.push(...places.splice(0, now));
          let next = 0;
          const one = async () => {
            for (let i = next++; i < places.length && reading.go(); i = next++) {
              const p = await at(/** @type {Place} */ (places[i]), t);
              if (p) reading.found(p);
            }
          };
          await Promise.all(Array.from({ length: AT_ONCE }, one));
        }),
    };
  });
}
