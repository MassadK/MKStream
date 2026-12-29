import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { after, before, test } from 'node:test';
import { createApp } from '../app.js';
import { createCutter } from '../lib/ts-pieces.js';
import { createUpscale, listOf, makeArgs, planOf } from '../lib/upscale.js';
import { TOKEN, createPretendPlex } from '../tools/pretend-plex.js';

/** One packet of a transport stream. @param {number} pid @param {{ key?: boolean, mark?: number }} [what] */
function packet(pid, { key = false, mark = 0 } = {}) {
  const p = Buffer.alloc(188, 0xff);
  p[0] = 0x47;
  p.writeUInt16BE((key ? 0x4000 : 0) | pid, 1);
  p[3] = key ? 0x30 : 0x10;
  if (key) p.set([1, 0x40], 4);
  p[187] = mark;
  return p;
}
/** A piece as ffmpeg writes it: the tables, a key frame, more. @param {number} n */
const pieceOf = (n) => Buffer.concat([packet(0), packet(0x1000), packet(0x100, { key: true, mark: n }), packet(0x100), packet(0x101)]);

/** A pretend ffmpeg that writes numbered pieces as fast as they are read. */
function pretendFfmpeg() {
  /** @type {{ args: string[], first: number, made: number, killed: boolean }[]} */
  const runs = [];
  const state = { runs, broken: '', slow: false, trials: 0 };
  const spawn = (/** @type {string} */ _program, /** @type {string[]} */ args) => {
    const child = Object.assign(new EventEmitter(), { stdout: new PassThrough({ highWaterMark: 1000 }), stderr: new PassThrough(), kill: () => {} });
    const end = (/** @type {number | null} */ code) => setImmediate(() => child.emit('close', code));
    if (state.broken) {
      child.stderr.write(`${state.broken}\n`);
      end(1);
    } else if (args.at(-1) === '-') {
      state.trials++;
      end(0);
    } else {
      const per = Number(args[args.indexOf('-g') + 1]);
      const count = Math.ceil(Number(args[args.indexOf('-frames:v') + 1]) / per);
      const first = Math.round((Number(args[args.indexOf('-output_ts_offset') + 1]) * 24000) / 1001 / per);
      const run = { args, first, made: 0, killed: false };
      runs.push(run);
      child.kill = () => {
        run.killed = true;
        end(null);
      };
      const go = () => {
        while (!run.killed && run.made < count) {
          const more = child.stdout.write(pieceOf(first + run.made++));
          if (!more) return void child.stdout.once('drain', go);
        }
        if (!run.killed) child.stdout.once('end', () => end(0)).end();
      };
      if (!state.slow) setImmediate(go);
    }
    return /** @type {any} */ (child);
  };
  return { state, spawn };
}

const VIDEO = { id: '7', file: 'S:\\Anime\\one.mkv', lengthMs: 24 * 60_000, fps: 23.976, picture: 0, sound: { index: 2, codec: 'flac', channels: 2 } };
const markOf = (/** @type {Buffer | null} */ piece) => piece?.[2 * 188 + 187];

let dir = '';
/** @type {(() => void)[]} */
const closing = [];
before(async () => void (dir = await mkdtemp(join(tmpdir(), 'mkstream-upscale-'))));
after(async () => {
  for (const close of closing) close();
  await rm(dir, { recursive: true });
});
const upscaler = () => {
  const { state, spawn } = pretendFfmpeg();
  const upscale = createUpscale({ dataDir: dir, spawn });
  closing.push(upscale.close);
  return { state, upscale };
};

test('a stream is cut before the tables of each key frame, whatever chunks it comes in', () => {
  const all = Buffer.concat([0, 1, 2].map(pieceOf));
  for (const size of [1, 187, 500, all.length]) {
    /** @type {Buffer[]} */
    const pieces = [];
    const cutter = createCutter((p) => pieces.push(p));
    for (let at = 0; at < all.length; at += size) cutter.add(all.subarray(at, at + size));
    assert.equal(pieces.length, 2);
    cutter.end();
    assert.deepEqual(pieces, [0, 1, 2].map(pieceOf), String(size));
  }
  assert.throws(() => createCutter(() => {}).add(Buffer.alloc(188)));
});

test('the list covers the whole video in equal pieces', () => {
  const plan = planOf(VIDEO);
  assert.deepEqual(plan, { frames: 34_525, rate: [24000, 1001], perPiece: 48, count: 720 });
  const lines = listOf(plan, 'upscaled').trim().split('\n');
  assert.deepEqual(lines.slice(5, 7), ['#EXTINF:2.002000,', 'upscaled/0.ts']);
  assert.deepEqual(lines.slice(-2), ['upscaled/719.ts', '#EXT-X-ENDLIST']);
  const length = lines.filter((l) => l.startsWith('#EXTINF')).reduce((sum, l) => sum + parseFloat(l.slice(8)), 0);
  assert.ok(Math.abs(length - 24 * 60) < 0.05, String(length));
  assert.deepEqual(planOf({ lengthMs: 1000, fps: 0 }).rate, [24000, 1001]);
  assert.equal(planOf({ lengthMs: 60_000, fps: 25 }).count, 30);
});

test('ffmpeg begins at the piece, on the video\'s own clock, and passes on sound the TV has', () => {
  const plan = planOf(VIDEO);
  const args = makeArgs(VIDEO, VIDEO.file, plan, 100, 'hevc_amf', []);
  const after = (/** @type {string} */ name) => args[args.indexOf(name) + 1];
  assert.equal(after('-ss'), '200.198000');
  assert.equal(after('-output_ts_offset'), '200.200000');
  assert.equal(after('-avoid_negative_ts'), 'disabled');
  assert.equal(after('-frames:v'), String(34_525 - 4800));
  assert.equal(after('-c:a'), 'eac3');
  assert.ok(!after('-vf')?.includes('S:'));
  assert.ok(!args.includes('-reconnect'));
  assert.ok(makeArgs(VIDEO, 'http://127.0.0.1:1/x', plan, 0, 'hevc_amf', []).includes('-reconnect'));
  assert.ok(!makeArgs(VIDEO, VIDEO.file, plan, 0, 'hevc_amf', []).includes('-ss'));
  const dolby = makeArgs({ ...VIDEO, sound: { index: 1, codec: 'ac3', channels: 6 } }, VIDEO.file, plan, 0, 'hevc_amf', []);
  assert.equal(dolby[dolby.indexOf('-c:a') + 1], 'copy');
});

test('pieces are made as they are asked for, a few ahead; a jump starts again there', async () => {
  await mkdir(join(dir, 'whole'), { recursive: true });
  await writeFile(join(dir, 'whole', 'upscale.json'), '{"begin":"both"}');
  const { state, spawn } = pretendFfmpeg();
  const upscale = createUpscale({ dataDir: join(dir, 'whole'), spawn });
  closing.push(upscale.close);
  assert.deepEqual(await upscale.prepare(VIDEO, 60_000), { from: 0, fromMs: 0, begin: 'both' });
  assert.deepEqual(state.runs.map((r) => r.first), [0, 29]);
  // Before it goes to its place the TV asks for the beginning, which is there and disturbs nothing.
  for (const n of [0, 1, 2]) assert.equal(markOf(await upscale.piece(VIDEO, n)), n);
  assert.equal(state.runs.length, 2);
  for (const n of [29, 30, 31, 32]) assert.equal(markOf(await upscale.piece(VIDEO, n)), n);
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.ok((state.runs[1]?.made ?? 0) < 25, `it waits: ${state.runs[1]?.made}`);
  assert.equal(state.runs.length, 2);

  assert.equal(markOf(await upscale.piece(VIDEO, 200)), 200);
  assert.deepEqual(state.runs.map((r) => [r.first, r.killed]), [[0, false], [29, true], [200, false]]);
  // Back to one no longer kept.
  assert.equal(markOf(await upscale.piece(VIDEO, 10)), 10);
  // The last piece, shorter than the others.
  assert.equal(markOf(await upscale.piece(VIDEO, 719)), 719 % 256);
  await assert.rejects(upscale.piece(VIDEO, 720), { status: 404 });
  assert.equal(state.trials, 1);
});

test('to begin in the middle, the TV gets a list that begins there, like a video from its beginning', async () => {
  const { state, upscale } = upscaler();
  assert.deepEqual(await upscale.prepare(VIDEO, 60_000), { from: 29, fromMs: 58_058, begin: 'list' });
  const [run] = state.runs;
  assert.equal(state.runs.length, 1, 'nothing else is made first');
  assert.equal(run?.args[run.args.indexOf('-ss') + 1], '58.056000');
  assert.equal(run?.args[run.args.indexOf('-output_ts_offset') + 1], '0.000000');
  const from29 = { ...VIDEO, from: 29 };
  // The pretend one numbers its pieces by their time, which begins at 0 here.
  for (const n of [29, 30, 29, 30, 31]) assert.equal(markOf(await upscale.piece(from29, n)), n - 29);
  assert.equal(state.runs.length, 1);
  // Let go and made again further on, its time still counts from where the list begins.
  assert.equal(markOf(await upscale.piece(from29, 200)), 171);
  // A move makes another list, also to a place that was made already: its times are others.
  assert.equal((await upscale.prepare(VIDEO, 402_000)).from, 200);
  assert.equal(markOf(await upscale.piece({ ...VIDEO, from: 200 }, 200)), 0);
  // The player still asks for one of the list it leaves.
  assert.equal(await upscale.piece(from29, 300), null);
  assert.deepEqual(state.runs.map((r) => r.killed), [true, true, false]);
  const lines = listOf(planOf(VIDEO), 'upscaled-29', 29).split('\n');
  assert.equal(lines[6], 'upscaled-29/29.ts');
  assert.equal(lines.filter((l) => l.endsWith('.ts')).length, 720 - 29);
});

test('a jump the player gives up at once starts nothing', async () => {
  const { state, upscale } = upscaler();
  await upscale.piece(VIDEO, 100);
  const left = new AbortController();
  const first = upscale.piece(VIDEO, 0, left.signal);
  left.abort();
  assert.equal(await first, null);
  assert.equal(markOf(await upscale.piece(VIDEO, 101)), 101);
  assert.equal(state.runs.length, 1);
});

test('a piece the player moved away from is not refused: it waits until the player lets go', async () => {
  const { state, upscale } = upscaler();
  await upscale.piece(VIDEO, 100);
  const left = new AbortController();
  // Far ahead of what is made, so it is waited for while another jump takes its place.
  state.slow = true;
  let answered = false;
  const waiting = upscale.piece(VIDEO, 300, left.signal).then((p) => ((answered = true), p));
  await new Promise((resolve) => setTimeout(resolve, 400));
  state.slow = false;
  assert.equal(markOf(await upscale.piece(VIDEO, 500)), 500 % 256);
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.equal(answered, false);
  left.abort();
  assert.equal(await waiting, null);
  assert.deepEqual(state.runs.map((r) => r.first), [100, 300, 500]);
});

test('one video at a time, and stopping lets the graphics card go', async () => {
  const { state, upscale } = upscaler();
  await upscale.piece(VIDEO, 0);
  await upscale.piece({ ...VIDEO, id: '8' }, 0);
  assert.deepEqual(state.runs.map((r) => r.killed), [true, false]);
  upscale.stop('7');
  assert.equal(state.runs[1]?.killed, false);
  upscale.stop('8');
  assert.equal(state.runs[1]?.killed, true);
});

test('a video on another server is read through an address only this PC has, a part at a time', async () => {
  const { state, upscale } = upscaler();
  const asked = /** @type {(string | undefined)[]} */ ([]);
  const file = async (/** @type {import('../lib/reply.js').Req} */ req, /** @type {import('../lib/reply.js').Res} */ res) => {
    asked.push(req.headers.range);
    if (asked.length > 1) throw new Error("it isn't answering");
    res.writeHead(206).end('part');
  };
  const input = () => /** @type {string} */ (state.runs.at(-1)?.args[(state.runs.at(-1)?.args.indexOf('-i') ?? 0) + 1]);
  await upscale.piece({ ...VIDEO, file }, 0);
  const first = input();
  assert.match(first, /^http:\/\/127\.0\.0\.1:\d+\/[\w-]{36}$/);
  assert.equal(await (await fetch(first, { headers: { Range: 'bytes=5-8' } })).text(), 'part');
  assert.equal((await fetch(first)).status, 502);
  assert.deepEqual(asked, ['bytes=5-8', undefined]);
  assert.equal((await fetch(new URL('/other', first))).status, 404);
  // After a jump the address is another.
  await upscale.piece({ ...VIDEO, file }, 300);
  assert.notEqual(input(), first);
  assert.equal((await fetch(first)).status, 404);
});

test('for the TV: only anime, remembered once it works, with the reason when it doesn\'t', async () => {
  const { state, upscale } = upscaler();
  const plex = createPretendPlex();
  /** @param {import('node:http').Server} s */
  const open = async (s) => {
    await new Promise((resolve) => s.listen(0, '127.0.0.1', () => resolve(undefined)));
    closing.push(() => s.close());
    return `http://127.0.0.1:${/** @type {import('node:net').AddressInfo} */ (s.address()).port}`;
  };
  const data = join(dir, 'app');
  await mkdir(data);
  await writeFile(join(data, 'plex.json'), JSON.stringify({ url: await open(plex.server), token: TOKEN }));
  const base = await open(createApp({ version: '1', sampleDir: dir, dataDir: data, pictures: join(data, 'pictures'), upscale }));
  const get = async (/** @type {string} */ path) => (await fetch(base + path)).json();
  const post = (/** @type {string} */ path, /** @type {object} */ body) => fetch(base + path, { method: 'POST', body: JSON.stringify(body) });
  await post('/api/libraries', { shown: ['1', '2', '3'], anime: ['3'] });

  // A normal movie, then animation from Japan in the same library.
  assert.equal((await get('/api/movies/102/play')).upscale, null);
  assert.equal((await post('/api/movies/102/upscale', { on: true, atMs: 0 })).status, 404);
  const film = (await get('/api/movies/118/play')).upscale;
  assert.deepEqual(film, { ask: '/api/movies/118/upscale', on: false });

  state.broken = 'No Vulkan device';
  const refused = await post(film.ask, { on: true, atMs: 0 });
  assert.equal(refused.status, 503);
  assert.match((await refused.json()).error, /No Vulkan device/);
  assert.equal((await get('/api/movies/118/play')).upscale.on, false);

  state.broken = '';
  const works = createUpscale({ dataDir: join(dir, 'works'), spawn: pretendFfmpeg().spawn });
  closing.push(works.close);
  const base2 = await open(createApp({ version: '1', sampleDir: dir, dataDir: data, pictures: join(data, 'pictures'), upscale: works }));
  const on = await (await fetch(base2 + film.ask, { method: 'POST', body: JSON.stringify({ on: true, atMs: 30_000 }) })).json();
  assert.deepEqual(on, { path: '/stream/movie/118/upscaled-14.m3u8', fromMs: 28_028, begin: 'list', width: 3840, height: 2160, note: '' });
  const main = await (await fetch(base2 + on.path)).text();
  const list = new URL(/** @type {string} */ (main.trim().split('\n').at(-1)), base2 + on.path);
  const second = new URL(/** @type {string} */ ((await (await fetch(list)).text()).split('\n').find((l) => l.endsWith('upscaled-14/15.ts'))), list);
  assert.equal(markOf(Buffer.from(await (await fetch(second)).arrayBuffer())), 1);

  // It stays on for an anime episode.
  const anime = plex.shows.find((s) => s.library === '3');
  const episode = `/api/episodes/${anime?.episodes[0]?.ratingKey}`;
  assert.equal((await (await fetch(`${base2}${episode}/play`)).json()).upscale.on, true);
  await fetch(`${base2}${episode}/upscale`, { method: 'POST', body: JSON.stringify({ on: false }) });
  assert.equal((await (await fetch(`${base2}${episode}/play`)).json()).upscale.on, false);
  assert.ok((await readFile(join(dir, 'works', 'upscale', 'anime4k.glsl'), 'utf8')).includes('Anime4K'));
});

test('a picture the TV has no player for is converted here at its own size, beside upscaling', async () => {
  const plan = planOf(VIDEO);
  const args = makeArgs({ ...VIDEO, plain: true }, VIDEO.file, plan, 0, 'hevc_amf', []);
  assert.ok(!args.join(' ').includes('libplacebo') && !args.includes('-init_hw_device'));
  assert.ok(!makeArgs({ ...VIDEO, plain: true }, VIDEO.file, plan, 0, 'libx264', []).includes('-bsf:v'));

  const { state, spawn } = pretendFfmpeg();
  const upscale = createUpscale({ dataDir: join(dir, 'plain'), spawn });
  closing.push(upscale.close);
  const plex = createPretendPlex();
  /** @param {import('node:http').Server} s */
  const open = async (s) => {
    await new Promise((resolve) => s.listen(0, '127.0.0.1', () => resolve(undefined)));
    closing.push(() => s.close());
    return `http://127.0.0.1:${/** @type {import('node:net').AddressInfo} */ (s.address()).port}`;
  };
  const data = join(dir, 'plain-app');
  await mkdir(data);
  await writeFile(join(data, 'plex.json'), JSON.stringify({ url: await open(plex.server), token: TOKEN }));
  const base = await open(createApp({ version: '1', sampleDir: dir, dataDir: data, pictures: join(data, 'pictures'), upscale }));
  const get = async (/** @type {string} */ path) => (await fetch(base + path)).json();
  const post = (/** @type {string} */ path, /** @type {object} */ body) => fetch(base + path, { method: 'POST', body: JSON.stringify(body) });
  await post('/api/libraries', { shown: ['3'], anime: ['3'] });
  const episodes = plex.shows.find((s) => s.title === 'Cloud Post Office')?.episodes ?? [];
  const [first, last] = [episodes[0]?.ratingKey, episodes.at(-1)?.ratingKey];
  assert.equal((await get(`/api/episodes/${first}/play`)).prepare, '', 'HEVC plays as it is');
  assert.equal((await post(`/api/episodes/${first}/converted`, { atMs: 0 })).status, 404);

  const play = await get(`/api/episodes/${last}/play`);
  assert.equal(play.prepare, `/api/episodes/${last}/converted`);
  assert.equal(play.path, `/stream/episode/${last}.m3u8`, 'Plex does it when this PC fails');
  assert.ok(play.stats.some((/** @type {string[]} */ [, v]) => v === 'Converted, H.264 10 bit to HEVC 8 bit, the same size'));
  const made = await (await post(play.prepare, { atMs: 30_000 })).json();
  assert.deepEqual(made, { path: `/stream/episode/${last}/plain-14.m3u8`, fromMs: 28_028, begin: 'list', width: 1280, height: 720, note: '' });
  const main = await (await fetch(base + made.path)).text();
  assert.match(main, /RESOLUTION=1280x720/);
  const list = new URL(/** @type {string} */ (main.trim().split('\n').at(-1)), base + made.path);
  const piece = new URL(/** @type {string} */ ((await (await fetch(list)).text()).split('\n').find((l) => l.endsWith('plain-14/14.ts'))), list);
  assert.equal(markOf(Buffer.from(await (await fetch(piece)).arrayBuffer())), 0);
  // Upscaling turned off stops only that.
  await post(play.upscale.ask, { on: false });
  assert.equal(state.runs[0]?.killed, false);
  assert.equal((await fetch(piece)).status, 200);
  // Upscaled, the same video is another one.
  await post(play.upscale.ask, { on: true, atMs: 30_000 });
  assert.deepEqual(state.runs.map((r) => r.killed), [true, false]);
  assert.equal((await fetch(piece)).status, 404);
  await post(`/api/episodes/${last}/progress`, { state: 'left' });
  assert.equal(state.runs[1]?.killed, true);
});
