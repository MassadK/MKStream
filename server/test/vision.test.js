import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { after, before, test } from 'node:test';
import { boxes } from '../lib/mp4.js';
import { createVision, pictureTimes, soundTimes } from '../lib/vision.js';

const MS = 1e6;
/** @param {number} n @param {number} [size] */
const uint = (n, size = 4) => {
  const b = Buffer.alloc(size);
  b.writeUIntBE(n, 0, size);
  return b;
};
/** @param {string} id in hex @param {...(Buffer | string)} parts */
const el = (id, ...parts) => {
  const body = Buffer.concat(parts.map((p) => Buffer.from(p)));
  return Buffer.concat([Buffer.from(id, 'hex'), Buffer.from([0x10]), uint(body.length, 3), body]);
};
/** @param {string} kind @param {...(Buffer | string)} parts */
const box = (kind, ...parts) => {
  const body = Buffer.concat(parts.map((p) => Buffer.from(p)));
  return Buffer.concat([uint(body.length + 8), Buffer.from(kind), body]);
};
/** @param {number} track @param {number} at @param {number} flags @param {...(Buffer | string)} data */
const block = (track, at, flags, ...data) => Buffer.concat([Buffer.from([0x80 | track]), uint(at, 2), Buffer.from([flags]), ...data.map((d) => Buffer.from(d))]);

/** Pictures in the order they are read: shown 1st, 4th, 2nd, 3rd. The sound shares blocks, in each of the three ways. */
const film = Buffer.concat([
  el('1a45dfa3', ''),
  el('18538067',
    el('1549a966', el('2ad7b1', uint(1_000_000))),
    el('1654ae6b',
      el('ae', el('d7', uint(1, 1)), el('83', uint(1, 1)), el('86', 'V_MPEGH/ISO/HEVC'), el('23e383', uint(41_708_333))),
      el('ae', el('d7', uint(2, 1)), el('83', uint(2, 1)), el('86', 'A_EAC3'))),
    el('1f43b675', el('e7', uint(0)),
      el('a3', block(1, 0, 0x80, 'KEY')),
      el('a3', block(2, 0, 0x82, Buffer.from([1, 2]), 'aa', 'bbb')),
      el('a3', block(1, 125, 0, 'P4')),
      el('a0', el('a1', block(1, 42, 0, 'B2')), el('fb', uint(1, 1)))),
    el('1f43b675', el('e7', uint(64)),
      el('a3', block(2, 0, 0x84, Buffer.from([1]), 'cc', 'dd')),
      // Two sizes: 2, and one more than that; what is left is the third.
      el('a3', block(2, 64, 0x86, Buffer.from([2, 0x82, 0xc0]), 'ee', 'fff', 'g')),
      el('a3', block(1, 19, 0, 'B3')))),
]);

/** @param {string} entry */
const trak = (entry, media = 'vmhd') =>
  box('trak', box('tkhd', Buffer.alloc(84)), box('mdia', box('minf', box(media, 'x'), box('stbl', box('stsd', uint(0), uint(1), box(entry, Buffer.alloc(24), uint(48000, 2), Buffer.alloc(52), box('dvvC', 'dv')))))));

/** @param {Buffer} b @param {string} path @returns {Buffer[]} */
function find(b, path) {
  const [kind, ...rest] = path.split('/');
  return [...boxes(b)].filter((x) => x.kind === kind).map((x) => b.subarray(x.at, x.to)).flatMap((x) => (rest.length ? find(x, rest.join('/')) : [x]));
}

let dir = '';
before(async () => {
  dir = await mkdtemp(join(tmpdir(), 'mkstream-vision-'));
  await writeFile(join(dir, 'film.mkv'), film);
});
after(() => rm(dir, { recursive: true }));

/** @param {Buffer} out @param {number} [code] */
const pretend = (out, code = 0) => () => {
  const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), kill() {} });
  child.stdout.end(out);
  child.stdout.on('end', () => setImmediate(() => child.emit('close', code)));
  return /** @type {import('node:child_process').ChildProcess} */ (/** @type {unknown} */ (child));
};
/** @param {ReturnType<typeof createVision>} v @param {import('../lib/vision.js').Source} source */
async function done(v, source) {
  let p = await v.prepare(source);
  while (p.state === 'preparing') {
    await new Promise((resolve) => setTimeout(resolve, 5));
    p = await v.prepare(source);
  }
  return p;
}

test('the MP4 names every frame where it lies in the file', async () => {
  const source = { file: join(dir, 'film.mkv'), picture: 0, sound: 1 };
  const v = createVision({ dataDir: dir, spawn: pretend(box('moov', trak('hev1'), trak('ec-3', 'smhd'))) });
  assert.deepEqual(await done(v, source), { state: 'ready' });
  const head = await v.head(source);
  const whole = Buffer.concat([head, film]);
  assert.deepEqual([...boxes(whole)].map((b) => b.kind), ['ftyp', 'moov', 'mdat']);

  const frames = find(whole, 'moov/trak/mdia/minf/stbl').map((stbl) => {
    const [sizes = head, places = head] = [find(stbl, 'stsz')[0], find(stbl, 'co64')[0]];
    return Array.from({ length: sizes.readUInt32BE(8) }, (_, i) => {
      const at = Number(places.readBigUInt64BE(8 + i * 8));
      return whole.toString('latin1', at, at + sizes.readUInt32BE(12 + i * 4));
    });
  });
  assert.deepEqual(frames, [['KEY', 'P4', 'B2', 'B3'], ['aa', 'bbb', 'cc', 'dd', 'ee', 'fff', 'g']]);
  assert.deepEqual(find(whole, 'moov/trak/mdia/minf/stbl/stss')[0]?.subarray(4), Buffer.concat([uint(1), uint(1)]), 'one picture to begin at');
  assert.ok(find(whole, 'moov/trak/mdia/minf/stbl/stsd')[0]?.includes('dvvC'));

  // Kept: another start needs no ffmpeg.
  const later = createVision({ dataDir: dir, spawn: () => assert.fail('asked again') });
  assert.deepEqual(await later.prepare(source), { state: 'ready' });
  assert.deepEqual(await later.head(source), head);
});

test('what stands in the way is said', async () => {
  const log = console.error;
  console.error = () => {};
  const source = { file: join(dir, 'film.mkv'), picture: 0, sound: -1 };
  const said = await done(createVision({ dataDir: join(dir, 'other'), spawn: pretend(Buffer.alloc(0), 1) }), source);
  console.error = log;
  assert.match(said.state === 'failed' ? said.why : '', /ffmpeg stopped/);
  const missing = await createVision({ dataDir: dir }).prepare({ ...source, file: join(dir, 'gone.mkv') });
  assert.equal(missing.state, 'failed');
});

test('pictures keep a steady pace, read before they are shown', () => {
  const t = pictureTimes([0, 125 * MS, 42 * MS, 83 * MS], 41_708_333);
  assert.deepEqual([t.clock, t.wait, t.lasts, t.after], [24000, 1001, [1001, 1001, 1001, 1001], [1001, 3003, 0, 0]]);
  // Without a pace the file's own times are used.
  const odd = pictureTimes([0, 40 * MS, 100 * MS], 0);
  assert.deepEqual([odd.clock, odd.wait, odd.lasts.slice(0, 2)], [90_000, 0, [3600, 5400]]);
});

test('sound follows its own count, but for a gap', () => {
  assert.deepEqual(soundTimes([0, 32 * MS, 64 * MS], 1536, 48000).lasts, [1536, 1536, 1536]);
  assert.deepEqual(soundTimes([0, 0, 64 * MS, 196 * MS], 1536, 48000).lasts, [1536, 1536, 6336, 1536]);
});
