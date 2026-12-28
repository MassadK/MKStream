// Dolby Vision out of a Matroska file (.mkv). LG's player knows it only in an MP4: the same picture in an .mkv plays as
// HDR10. So the TV is sent an MP4 that exists nowhere: a beginning made here, which says where every frame lies, and then the
// file as it is on the disk. Nothing is converted or copied, and moving through the video works as with any file.
//
// Making the beginning means finding every frame once, which takes as long as the disk needs to go through the file. It is
// kept in the data folder, and made ahead of time.
import { spawn as spawnProgram } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { openMatroska } from './matroska.js';
import { boxes } from './mp4.js';

/** @typedef {ReturnType<typeof createVision>} Vision */
/** @typedef {import('./matroska.js').Frame} Frame */
/** @typedef {{ file: string, picture: number, sound: number }} Source picture, sound: the tracks' places in the file; sound -1 for none */
/** @typedef {{ state: 'ready' } | { state: 'preparing', done: number } | { state: 'failed', why: string }} Progress */
/** @typedef {{ description: Buffer, header: Buffer, media: Buffer }} Shape of a track, as ffmpeg writes it: its stsd, tkhd and the box before the tables */

/** Raised when the beginning is made in another way: those kept are made again. */
const VERSION = 1;
const NS = 1e9;
/** The movie's own clock. */
const CLOCK = 1000;
/** Samples in one frame of the sound the TV takes as it is. @type {Record<string, number>} */
const SOUND_FRAME = { A_AC3: 1536, A_EAC3: 1536, 'A_AAC': 1024 };
/** Matroska rounds times to the millisecond: nearer than this to the steady pace is the steady pace. */
const ROUNDED_NS = 1.6e6;
/** Sound this far from its own pace has a gap. */
const GAP_NS = 20e6;
const RETRY_MS = 10 * 60_000;
const SHARE_MS = 200;

const u32 = (/** @type {number[]} */ ...n) => {
  const b = Buffer.alloc(n.length * 4);
  n.forEach((x, i) => (x < 0 ? b.writeInt32BE(x, i * 4) : b.writeUInt32BE(x, i * 4)));
  return b;
};
const u64 = (/** @type {number} */ n) => {
  const b = Buffer.alloc(8);
  b.writeBigUInt64BE(BigInt(n));
  return b;
};
/** @param {string} kind @param {...Buffer} parts */
function box(kind, ...parts) {
  const size = parts.reduce((n, p) => n + p.length, 8);
  return Buffer.concat([u32(size), Buffer.from(kind, 'latin1'), ...parts]);
}
/** One with a version and flags. @param {string} kind @param {number} version @param {...Buffer} parts */
const full = (kind, version, ...parts) => box(kind, u32(version * 0x1000000), ...parts);

/** Equal ones in a row are written once. @param {ArrayLike<number>} values */
function runs(values) {
  /** @type {number[]} */
  const out = [];
  for (let i = 0; i < values.length; ) {
    let n = 1;
    while (i + n < values.length && values[i + n] === values[i]) n++;
    out.push(n, values[i] ?? 0);
    i += n;
  }
  return Buffer.concat([u32(out.length / 2), listed(out)]);
}
/** @param {ArrayLike<number>} values */
function listed(values) {
  const b = Buffer.allocUnsafe(values.length * 4);
  for (let i = 0; i < values.length; i++) b.writeInt32BE((values[i] ?? 0) | 0, i * 4);
  return b;
}

/**
 * When each picture is read and shown, in ticks of a clock of the track's own. The file has them in the order they are read.
 * @param {number[]} shown ns @param {number} lasts ns of one picture, 0 when the file doesn't say
 */
export function pictureTimes(shown, lasts) {
  const start = shown.reduce((a, b) => Math.min(a, b), Infinity);
  // 41.708333 ms is 1001 of 24000.
  const rate = lasts ? [1001, 1000].map((step) => ({ step, clock: Math.round((step * NS) / lasts) })).find(({ step, clock }) => Math.abs((step * NS) / clock - lasts) < 2 && clock % 1000 === 0) : undefined;
  let { step, clock } = rate ?? { step: 0, clock: 0 };
  let at = step ? shown.map((ns) => Math.round((ns - start) / lasts)) : [];
  const steady = step > 0 && at.every((n, i) => Math.abs(/** @type {number} */ (shown[i]) - start - n * lasts) <= ROUNDED_NS) && new Set(at).size === at.length;
  if (steady) at = at.map((n) => n * step);
  else {
    clock = 90_000;
    step = lasts ? Math.round((lasts * clock) / NS) : clock / 24;
    at = shown.map((ns) => Math.round(((ns - start) * clock) / NS));
  }
  // Read in the order they are shown, only earlier: by as much as the picture that waits longest needs.
  const read = [...at].sort((a, b) => a - b);
  const wait = read.reduce((most, r, i) => Math.max(most, r - /** @type {number} */ (at[i])), 0);
  return { clock, start, wait, lasts: read.map((r, i) => (read[i + 1] ?? r + step) - r), after: at.map((a, i) => a + wait - /** @type {number} */ (read[i])) };
}

/** How long each piece of sound lasts, in samples: always the same, but for a gap. @param {number[]} heard ns @param {number} samples in one @param {number} clock samples a second */
export function soundTimes(heard, samples, clock) {
  const start = heard[0] ?? 0;
  let at = 0;
  return {
    clock,
    start,
    lasts: heard.map((_, i) => {
      const next = heard[i + 1];
      const wanted = next === undefined ? 0 : ((next - start) * clock) / NS;
      // Pieces that share a block share its time too: only a time ahead of the pace is a gap.
      const step = wanted - (at + samples) > (GAP_NS * clock) / NS ? Math.round(wanted - at) : samples;
      at += step;
      return step;
    }),
  };
}

/** @param {Buffer} b @param {string[]} path @returns {Buffer[]} the contents of every box there */
function at(b, path) {
  const [kind, ...rest] = path;
  return [...boxes(b)].filter((x) => x.kind === kind).flatMap((x) => (rest.length ? at(b.subarray(x.at, x.to), rest) : [b.subarray(x.at, x.to)]));
}

/** How ffmpeg describes the tracks in an MP4 of their first moments. @param {Buffer} mp4 @returns {Shape[]} */
function shapes(mp4) {
  return at(mp4, ['moov', 'trak']).map((trak) => {
    const [description] = at(trak, ['mdia', 'minf', 'stbl', 'stsd']);
    const [header] = at(trak, ['tkhd']);
    const [minf] = at(trak, ['mdia', 'minf']);
    const media = minf && [...boxes(minf)].find((x) => x.kind === 'vmhd' || x.kind === 'smhd');
    if (!description || !header || !minf || !media) throw new Error('ffmpeg wrote something else');
    return { description, header, media: minf.subarray(media.from, media.to) };
  });
}

/**
 * One track of the MP4.
 * @param {{ number: number, shape: Shape, frames: Frame[], times: { clock: number, start: number, wait?: number, lasts: number[], after?: number[] }, picture: boolean, from: number, shift: number }} t
 *   from: when the video begins, ns; shift: how far the file stands behind the beginning made here
 */
function trackBox({ number, shape, frames, times, picture, from, shift }) {
  const length = times.lasts.reduce((a, b) => a + b, 0);
  const late = Math.round(((times.start - from) * CLOCK) / NS);
  const shown = Math.round((length * CLOCK) / times.clock);
  // Version 0 of the header has room for 32 bit times: enough for weeks at this clock.
  const header = Buffer.concat([u32(3), Buffer.alloc(8), u32(number, 0, late + shown), shape.header.subarray(shape.header.length - 60)]);
  const edits = [...(late > 0 ? [u32(late, -1, 0x10000)] : []), u32(shown, times.wait ?? 0, 0x10000)];
  const places = Buffer.allocUnsafe(frames.length * 8);
  frames.forEach((f, i) => places.writeBigUInt64BE(BigInt(f.at + shift), i * 8));
  const keys = picture ? frames.flatMap((f, i) => (f.key ? [i + 1] : [])) : [];
  const tables = box('stbl',
    box('stsd', shape.description),
    full('stts', 0, runs(times.lasts)),
    ...(times.after ? [full('ctts', 0, runs(times.after))] : []),
    ...(picture ? [full('stss', 0, u32(keys.length), listed(keys))] : []),
    full('stsc', 0, u32(1, 1, 1, 1)),
    full('stsz', 0, u32(0, frames.length), listed(frames.map((f) => f.size))),
    full('co64', 0, u32(frames.length), places));
  return box('trak',
    box('tkhd', header),
    box('edts', full('elst', 0, u32(edits.length), ...edits)),
    box('mdia',
      full('mdhd', 1, u64(0), u64(0), u32(times.clock), u64(length), Buffer.from([0x55, 0xc4, 0, 0])),
      full('hdlr', 0, u32(0), Buffer.from(picture ? 'vide' : 'soun'), Buffer.alloc(13)),
      box('minf', shape.media, box('dinf', full('dref', 0, u32(1), box('url ', u32(1)))), tables)));
}

/** @typedef {{ shape: Shape, frames: Frame[], times: Parameters<typeof trackBox>[0]['times'], picture: boolean }} Part */
/** Everything that stands before the file. @param {Part[]} parts @param {number} fileSize */
function beginning(parts, fileSize) {
  const from = Math.min(...parts.map((p) => p.times.start));
  const lasts = Math.max(...parts.map(({ times }) => (times.start - from) / (NS / CLOCK) + (times.lasts.reduce((a, b) => a + b, 0) * CLOCK) / times.clock));
  const matrix = u32(0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000);
  const about = full('mvhd', 0, u32(0, 0, CLOCK, Math.round(lasts), 0x10000), Buffer.from([1, 0]), Buffer.alloc(10), matrix, Buffer.alloc(24), u32(parts.length + 1));
  const kind = box('ftyp', Buffer.from('isom'), u32(0x200), Buffer.from('isomiso2mp41dby1'));
  const all = (/** @type {number} */ shift) => box('moov', about, ...parts.map((p, i) => trackBox({ ...p, number: i + 1, from, shift })));
  // The places depend on how long this is, and how long it is doesn't depend on the places.
  const shift = kind.length + all(0).length + 16;
  return Buffer.concat([kind, all(shift), u32(1), Buffer.from('mdat'), u64(fileSize + 16)]);
}

const problem = (/** @type {string} */ message, /** @type {number} */ status) => Object.assign(new Error(message), { status });

/**
 * @param {{ dataDir: string, spawn?: (program: string, args: string[]) => import('node:child_process').ChildProcess }} options
 */
export function createVision({ dataDir, spawn = (program, args) => spawnProgram(program, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }) }) {
  const folder = join(dataDir, 'dolby-vision');
  /** @type {Map<string, { source: Source, done: number, why: string, at: number, ready: boolean, soon: boolean }>} */
  const known = new Map();
  /** @type {{ key: string, head: Promise<Buffer> } | null} */
  let last = null;
  /** Waiting to be made, the most wanted first. @type {string[]} */
  const queue = [];
  let working = false;
  let closed = false;

  /** @param {Source} s */
  async function keyOf({ file, picture, sound }) {
    const { size, mtimeMs } = await stat(file);
    return createHash('sha1').update(JSON.stringify([VERSION, file, size, Math.round(mtimeMs), picture, sound])).digest('hex');
  }
  const place = (/** @type {string} */ key) => join(folder, `${key}.head`);

  /** The first moments as an MP4: ffmpeg knows how each kind of picture and sound is described. @param {Source} s @returns {Promise<Buffer>} */
  const sampled = ({ file, picture, sound }) =>
    new Promise((resolve, reject) => {
      const args = ['-hide_banner', '-nostdin', '-loglevel', 'error', '-i', file, '-map', `0:${picture}`, ...(sound < 0 ? [] : ['-map', `0:${sound}`]), '-map_metadata', '-1', '-map_chapters', '-1',
        '-c', 'copy', '-t', '1', '-strict', 'unofficial', '-movflags', 'empty_moov+delay_moov+default_base_moof', '-f', 'mp4', 'pipe:1'];
      const child = spawn(process.env.FFMPEG || 'ffmpeg', args);
      /** @type {Buffer[]} */
      const out = [];
      let said = '';
      const timer = setTimeout(() => child.kill(), 60_000);
      child.stdout?.on('data', (d) => out.push(d));
      child.stderr?.on('data', (d) => (said = (said + d).slice(-2000)));
      child.on('error', (e) => (clearTimeout(timer), reject(e)));
      child.on('close', (code) => (clearTimeout(timer), code === 0 ? resolve(Buffer.concat(out)) : reject(new Error(said.trim().split('\n').at(-1) || 'ffmpeg stopped'))));
    });

  /** @param {string} key */
  async function make(key) {
    const it = known.get(key);
    if (!it) return;
    const { source } = it;
    const m = await openMatroska(source.file);
    const [video, audio] = [m.tracks[source.picture], source.sound < 0 ? undefined : m.tracks[source.sound]];
    if (video?.codec !== 'V_MPEGH/ISO/HEVC' || (source.sound >= 0 && !audio)) throw new Error('its picture is of another kind');
    const samples = audio ? SOUND_FRAME[audio.codec.split('/')[0] ?? ''] : 0;
    if (samples === undefined) throw new Error(`its sound is ${audio?.codec}`);
    // Frames must lie in the file just as the TV needs them.
    if ([video, audio].some((t) => t && (t.packed || t.prefix.length))) throw new Error('its frames are stored in a packed way');
    const [look, sound] = shapes(await sampled(source));
    if (!look || (audio && !sound)) throw new Error('ffmpeg left a track out');
    if (!/dv[cv]C/.test(look.description.toString('latin1'))) throw new Error('ffmpeg found no Dolby Vision in it');
    /** @type {Map<number, Frame[]>} */
    const frames = new Map([[video.number, []], ...(audio ? /** @type {[number, Frame[]][]} */ ([[audio.number, []]]) : [])]);
    let since = Date.now();
    const whole = await m.frames(new Set(frames.keys()), (f) => frames.get(f.track)?.push(f), async (done) => {
      it.done = done;
      // Ahead of time it leaves the disk free half of the time: something may be playing from it.
      if (!it.soon && Date.now() - since > SHARE_MS) {
        await new Promise((resolve) => setTimeout(resolve, SHARE_MS));
        since = Date.now();
      }
      return !closed;
    });
    if (!whole) return;
    const ofPicture = frames.get(video.number) ?? [];
    const ofSound = (audio && frames.get(audio.number)) ?? [];
    if (!ofPicture.length) throw new Error('no picture was found in it');
    const ns = (/** @type {Frame} */ f) => f.time * m.scale;
    /** @type {Part[]} */
    const parts = [{ shape: look, frames: ofPicture, times: pictureTimes(ofPicture.map(ns), video.lasts), picture: true }];
    // A sound's clock stands in its description, after 8 bytes of the list, 8 of the box, and 24 of what comes before.
    if (sound && ofSound.length) parts.push({ shape: sound, frames: ofSound, times: soundTimes(ofSound.map(ns), samples, sound.description.readUInt16BE(40)), picture: false });
    const head = beginning(parts, m.size);
    await mkdir(folder, { recursive: true });
    await writeFile(`${place(key)}.part`, head);
    await rename(`${place(key)}.part`, place(key));
    it.ready = true;
  }

  async function work() {
    if (working) return;
    working = true;
    for (let key = queue.shift(); key && !closed; key = queue.shift()) {
      const it = known.get(key);
      await make(key).catch((e) => {
        if (it) Object.assign(it, { why: e.code === 'ENOENT' ? 'The file or ffmpeg is missing on the PC.' : `The PC can't prepare it: ${e.message}.`, at: Date.now() });
        console.error(`Dolby Vision can't be prepared: ${e.message}`);
      });
    }
    working = false;
  }

  /**
   * How far a file is, and begins to make it when that wasn't done yet.
   * @param {Source} source @param {boolean} [soon] it is wanted now: before the others, and at full speed @returns {Promise<Progress>}
   */
  async function prepare(source, soon = true) {
    /** @type {string} */
    let key;
    try {
      key = await keyOf(source);
    } catch {
      return { state: 'failed', why: "The PC can't open this file itself, so it plays in HDR10." };
    }
    let it = known.get(key);
    if (!it || (it.why && Date.now() - it.at > RETRY_MS)) {
      it = { source, done: 0, why: '', at: 0, soon, ready: await stat(place(key)).then(() => true, () => false) };
      known.set(key, it);
      if (!it.ready) queue.push(key);
    }
    if (it.ready) return { state: 'ready' };
    if (it.why) return { state: 'failed', why: it.why };
    it.soon ||= soon;
    const waits = queue.indexOf(key);
    if (soon && waits > 0) queue.unshift(...queue.splice(waits, 1));
    void work();
    return { state: 'preparing', done: it.done };
  }

  return {
    prepare,

    /** What stands before the file to make it an MP4. @param {Source} source */
    async head(source) {
      const key = await keyOf(source);
      if (last?.key !== key) last = { key, head: readFile(place(key)) };
      const mine = last;
      return mine.head.catch(async () => {
        if (last === mine) last = null;
        known.delete(key);
        await rm(place(key), { force: true });
        throw problem("The Dolby Vision version isn't ready yet.", 409);
      });
    },

    close() {
      closed = true;
    },
  };
}
