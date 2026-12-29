import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { inflateSync } from 'node:zlib';
import { createApp } from '../app.js';
import { captionsOf, createCaptions } from '../lib/captions.js';
import { openMatroska } from '../lib/matroska.js';
import { onlySoundOfMp4, plainMp4, subtitlesOfMp4 } from '../lib/mp4.js';
import { bitrateText, sentAsItIs, sentByPlex, sentUpscaled, statsOf } from '../lib/stats.js';
import { animeVoices, languagesOf, pickSound, soundChoice } from '../lib/sound.js';
import { parseCues } from '../lib/subtitles.js';
import { createSubtitleSearch } from '../lib/subtitle-search.js';
import { visionSwitch } from '../lib/switches.js';
import { TOKEN, createPretendPlex } from '../tools/pretend-plex.js';

// A Matroska file made here: a film's picture, text, styled text and picture subtitles.
/** @param {number} n @param {number} [size] */
const uint = (n, size = 4) => {
  const b = Buffer.alloc(size);
  b.writeUIntBE(n, 0, size);
  return b;
};
/** @param {string} id in hex @param {...(Buffer | string)} parts */
const el = (id, ...parts) => {
  const body = Buffer.concat(parts.map((p) => Buffer.from(p)));
  return Buffer.concat([Buffer.from(id, 'hex'), Buffer.from([0x10 | (body.length >>> 24)]), uint(body.length & 0xffffff, 3), body]);
};
/** @param {number} track @param {number} at from its cluster's time @param {Buffer | string} data */
const block = (track, at, data) => Buffer.concat([Buffer.from([0x80 | track]), uint(at, 2), Buffer.from([0]), Buffer.from(data)]);
/** @param {number} number @param {number} type @param {string} codec @param {...Buffer} more */
const track = (number, type, codec, ...more) => el('ae', el('d7', uint(number, 1)), el('83', uint(type, 1)), el('86', codec), ...more);

/** How a file says what stands beside its picture. @param {string} kind @param {number} size */
const mark = (kind, size) => el('41e4', el('41e7', kind), el('41ed', Buffer.alloc(size, 1)));
/** @param {string} kind @param {...(Buffer | string)} parts */
const box = (kind, ...parts) => {
  const body = Buffer.concat(parts.map((p) => Buffer.from(p)));
  return Buffer.concat([uint(body.length + 8), Buffer.from(kind), body]);
};

/** @param {number} kind @param {Buffer} data */
const segment = (kind, data) => Buffer.concat([Buffer.from([kind]), uint(data.length, 2), data]);
/** What a disc shows: one bitmap 4 wide and 2 high, or nothing. @param {boolean} fresh @param {boolean} shown @param {boolean} whole with its colours and points */
const screen = (fresh, shown, whole) =>
  Buffer.concat([
    segment(0x16, Buffer.concat([uint(1920, 2), uint(1080, 2), Buffer.from([0x10, 0, 1, fresh ? 0x80 : 0, 0, 0, shown ? 1 : 0]), shown ? Buffer.from([0, 7, 0, 0, 0, 100, 0, 200]) : Buffer.alloc(0)])),
    ...(whole
      ? [
          segment(0x14, Buffer.from([0, 0, 1, 235, 128, 128, 255])),
          // Points: 4 of colour 1; then 2 clear ones and 2 of colour 1.
          segment(0x15, Buffer.concat([uint(7, 2), Buffer.from([0, 0xc0]), uint(14, 3), uint(4, 2), uint(2, 2), Buffer.from([0, 0x84, 1, 0, 0, 0, 2, 1, 1, 0, 0])])),
        ]
      : []),
    segment(0x80, Buffer.alloc(0)),
  ]);

/** @param {boolean} indexed */
function film(indexed) {
  const picture = Buffer.alloc(300_000, 7);
  const clusters = [
    [0, [el('a3', block(1, 0, picture)), el('a0', el('a1', block(4, 1000, 'Hello <i>there</i>')), el('9b', uint(1500))), el('a0', el('a1', block(5, 1200, '0,0,Default,,0,0,0,,{\\an8}مرحبا\\Nبكم')), el('9b', uint(900))), el('a0', el('a1', block(6, 1000, screen(true, true, true))))]],
    [60_000, [el('a3', block(1, 0, picture)), el('a0', el('a1', block(6, 0, screen(false, true, false)))), el('a0', el('a1', block(4, 500, 'Second, line')), el('9b', uint(2000))), el('a0', el('a1', block(6, 3000, screen(false, false, false))))]],
  ];
  const tracks = el('1654ae6b', el('bf', uint(1234)), track(1, 1, 'V_MPEGH/ISO/HEVC', mark('dvvC', 24), mark('hvcE', 300), mark('hdr1', 9)), track(2, 2, 'A_TRUEHD'), track(3, 2, 'A_AC3'), track(4, 17, 'S_TEXT/UTF8', el('6d80', el('6240', el('5034', el('4254', uint(3, 1)), el('4255', ''))))), track(5, 17, 'S_TEXT/ASS'), track(6, 17, 'S_HDMV/PGS'));
  // Where the index is, at the end of the file.
  const seek = (/** @type {number} */ to) => el('114d9b74', el('4dbb', el('53ab', Buffer.from('1c53bb6b', 'hex')), el('53ac', uint(to))));
  const start = Buffer.concat([seek(0), el('1549a966', el('2ad7b1', uint(1_000_000))), tracks]);
  const cues = [];
  const bodies = [];
  let at = start.length;
  for (const [time, blocks] of /** @type {[number, Buffer[]][]} */ (clusters)) {
    const stamp = el('e7', uint(time));
    let within = stamp.length;
    for (const b of blocks) {
      const n = (b[0] === 0xa3 ? b[5] : b[10]) ?? 0;
      const inside = b.readInt16BE(b[0] === 0xa3 ? 6 : 11);
      cues.push(el('bb', el('b3', uint(time + inside)), el('b7', el('f7', uint(n & 0x7f, 1)), el('f1', uint(at)), el('f0', uint(within)))));
      within += b.length;
    }
    const cluster = el('1f43b675', stamp, ...blocks);
    bodies.push(cluster);
    at += cluster.length;
  }
  if (indexed) seek(at).copy(start);
  return Buffer.concat([el('1a45dfa3', ''), el('18538067', start, ...bodies, ...(indexed ? [el('1c53bb6b', ...cues)] : []))]);
}

let dir = '';
/** What the PC says of a movie's Dolby Vision as an MP4, and what it was asked. @type {import('../lib/vision.js').Progress} */
let ready = { state: 'ready' };
/** @type {unknown[][]} */
const asked = [];
let base = '';
/** @type {ReturnType<typeof createPretendPlex>} */
let plex;
/** @type {import('node:http').Server} */
let app;
const noSites = { sites: { ready: async () => [] }, saved: { add: async () => '' } };
/** @param {string} path */
const get = async (path) => (await fetch(base + path)).json();
/** @param {string} path @param {object} body */
const post = (path, body) => fetch(base + path, { method: 'POST', body: JSON.stringify(body) });
/** @param {import('node:http').Server} s */
const open = async (s) => {
  await new Promise((resolve) => s.listen(0, '127.0.0.1', () => resolve(undefined)));
  return `http://127.0.0.1:${/** @type {import('node:net').AddressInfo} */ (s.address()).port}`;
};

before(async () => {
  dir = await mkdtemp(join(tmpdir(), 'mkstream-'));
  await writeFile(join(dir, 'indexed.mkv'), film(true));
  await writeFile(join(dir, 'plain.mkv'), film(false));
  plex = createPretendPlex({ disc: join(dir, 'indexed.mkv') });
  await writeFile(join(dir, 'plex.json'), JSON.stringify({ url: await open(plex.server), token: TOKEN }));
  app = createApp({ version: '1', sampleDir: dir, dataDir: dir, pictures: join(dir, 'pictures'), vision: { prepare: async (source, soon) => (asked.push([source, soon]), ready), head: async () => Buffer.from('HEAD'), close() {} } });
  base = await open(app);
  await post('/api/libraries', { shown: ['1', '2'], anime: [] });
});
after(async () => {
  app.close();
  plex.server.close();
  await rm(dir, { recursive: true });
});

test('a Matroska file gives its subtitles with an index and without one', async () => {
  for (const [name, indexed] of /** @type {[string, boolean][]} */ ([['indexed.mkv', true], ['plain.mkv', false]])) {
    const m = await openMatroska(join(dir, name));
    assert.equal(m.places(3).length, indexed ? 2 : 0);
    /** @type {import('../lib/matroska.js').Packet[]} */
    const found = [];
    await m.read(3, 0, { found: (p) => found.push(p), go: () => true });
    assert.deepEqual(found.sort((a, b) => a.s - b.s).map((p) => [p.s, p.e, p.data.toString()]), [[1000, 2500, 'Hello <i>there</i>'], [60_500, 62_500, 'Second, line']], name);
    /** @type {number[]} */
    const later = [];
    let looks = 0;
    await m.read(3, 60_000, { found: (p) => later.push(p.s), go: () => looks++ < 1 });
    // Stopped after one step. Without any index it can only begin at the start.
    assert.deepEqual(later, [indexed ? 60_500 : 1000], name);
    assert.throws(() => m.places(0));
  }
  await assert.rejects(openMatroska(join(dir, 'plex.json')), /can't be read/);
});

test('a damaged stretch in a file without an index costs only what is in it', async () => {
  const bytes = film(false);
  const second = bytes.indexOf(Buffer.from('1f43b675', 'hex'), bytes.indexOf(Buffer.from('1f43b675', 'hex')) + 4);
  bytes.fill(0, second - 200, second);
  await writeFile(join(dir, 'damaged.mkv'), bytes);
  /** @type {number[]} */
  const found = [];
  await (await openMatroska(join(dir, 'damaged.mkv'))).read(3, 0, { found: (p) => found.push(p.s), go: () => true });
  assert.ok(found.includes(60_500));
});

test('without TrueHD turned on the Dolby track plays as it is; turned on, Plex converts it', async () => {
  const sounds = [{ id: 1, codec: 'truehd', languageCode: 'eng', channels: 8, selected: true }, { id: 2, codec: 'ac3', languageCode: 'eng', channels: 2, title: 'Commentary' }, { id: 3, codec: 'ac3', languageCode: 'eng', channels: 6 }];
  const [hd, talk, dolby] = sounds;
  assert.deepEqual(pickSound([hd, dolby, talk].map((s) => s ?? {}), false), { sound: dolby, convert: false, alone: false, trueHd: { on: false } });
  assert.deepEqual(pickSound(sounds, true), { sound: hd, convert: true, alone: false, trueHd: { on: true } });
  // The TV would play the commentary, which comes first.
  assert.deepEqual([pickSound(sounds, false).convert, pickSound(sounds, false).alone], [false, true]);
  // Nothing to choose: only TrueHD, or none.
  assert.deepEqual(pickSound([hd ?? {}], false), { sound: hd, convert: true, alone: false, trueHd: null });
  assert.deepEqual(pickSound([{ codec: 'dca', languageCode: 'jpn' }, { codec: 'aac', languageCode: 'eng' }], false).convert, true);
  // An anime's own voices in FLAC: the TV would leave them out and play the English ones.
  const flac = { codec: 'flac', languageCode: 'jpn', selected: true };
  assert.deepEqual(pickSound([flac, { codec: 'aac', languageCode: 'eng' }], false), { sound: flac, convert: true, alone: false, trueHd: null });
  // The file marks the English voices as its usual: the TV would begin with those.
  assert.equal(pickSound([{ codec: 'aac', languageCode: 'jpn', selected: true }, { codec: 'aac', languageCode: 'eng', default: true }], false).alone, true);
  assert.equal(pickSound([], false).sound, undefined);
  // Many languages, and Plex has the first one selected: an anime still speaks the Japanese its file marks.
  const dubs = [{ index: 1, codec: 'eac3', languageCode: 'ces', selected: true }, { index: 11, codec: 'eac3', languageCode: 'jpn', default: true }];
  assert.equal(pickSound(dubs, false).sound, dubs[0]);
  assert.equal(pickSound(dubs, false, animeVoices(dubs)).sound, dubs[1]);
  assert.equal(animeVoices([{ languageCode: 'eng', default: true, selected: true }, { languageCode: 'jpn' }]), 'Japanese');
  assert.equal(animeVoices([{ languageCode: 'eng', default: true }, { languageCode: 'jpn', title: 'Commentary' }]), '');
  assert.equal(soundChoice(dubs, dubs[1], ''), "sound: 11 Japanese of 2. Chosen in MKStream: none. Selected in Plex: 1 Czech. The file's default: 11 Japanese");
});

test('the TrueHD switch is kept for the movie, and the converted video comes in pieces without the sign-in', async () => {
  assert.equal((await get('/api/movies/101')).trueHd, null);
  const page = await get('/api/movies/103');
  assert.deepEqual([page.trueHd, page.dolbyVision], [{ on: false }, { on: false }]);
  assert.equal(page.facts.at(-1), '4K Dolby Vision');
  assert.deepEqual(page.file.slice(0, 2), [['Picture', '4K, Dolby Vision, HEVC'], ['Sound', 'English TrueHD Atmos 7.1, English Dolby Digital 5.1']]);
  assert.equal((await get('/api/movies/103/play')).path, '/media/movie/103');
  assert.equal((await post('/api/movies/103/trueHd', { on: true })).status, 200);
  assert.deepEqual((await get('/api/movies/103')).trueHd, { on: true });
  const { path } = await get('/api/movies/103/play');
  assert.equal(path, '/stream/movie/103.m3u8');
  const list = await (await fetch(base + path)).text();
  assert.equal(await (await fetch(base + path)).text(), list, 'asked twice at once, it is one stream');
  assert.ok(!list.includes(TOKEN));
  const next = new URL(/** @type {string} */ (list.split('\n').find((l) => l.startsWith('session/'))), base + path).href;
  assert.equal(await (await fetch(new URL('00001.ts', next))).text(), '00001.ts');
  assert.equal((await fetch(next.replace(/session\/[^/]+/, 'session/other'))).status, 404);
  assert.ok(!plex.asked.some((a) => a.startsWith('PUT')), 'the track was already chosen in Plex');
  // Another movie's end doesn't stop it, its own does.
  await post('/api/movies/101/progress', { state: 'stopped', timeMs: 0 });
  assert.equal((await fetch(new URL('00002.ts', next))).status, 200);
  await post('/api/movies/103/progress', { state: 'stopped', timeMs: 5000 });
  assert.equal((await fetch(new URL('00003.ts', next))).status, 404);
  // Left before the picture came, it stops too, and the place in Plex stays as it was.
  const again = new URL(/** @type {string} */ ((await (await fetch(base + path)).text()).split('\n').find((l) => l.startsWith('session/'))), base + path);
  plex.asked.length = 0;
  await post('/api/movies/103/progress', { state: 'left' });
  assert.equal((await fetch(new URL('00001.ts', again))).status, 404);
  const told = () => plex.asked.filter((a) => a.includes('/:/timeline'));
  // Plex hears that it is over, with the place it had, or it wouldn't convert it again.
  assert.equal(told().length, 1);
  assert.match(told()[0] ?? '', /state=stopped&time=0&/);
  const starts = async () => (await fetch(base + path)).status;
  assert.equal(await starts(), 200);
  // Its end never reached Plex: it is told so, and asked again.
  await post('/api/movies/103/language', { language: '' });
  plex.asked.length = 0;
  assert.equal(await starts(), 200);
  assert.equal(told().length, 1);
  // Left after it counted as watched, it can be opened again too.
  const { durationMs } = await get('/api/movies/103/play');
  await post('/api/movies/103/progress', { state: 'playing', timeMs: durationMs });
  plex.asked.length = 0;
  await post('/api/movies/103/progress', { state: 'stopped', timeMs: durationMs });
  assert.match(told()[0] ?? '', /state=stopped&time=0&/);
  assert.equal(await starts(), 200);
  // One that was sent as it is needs none of this.
  plex.asked.length = 0;
  await post('/api/movies/101/progress', { state: 'left' });
  assert.equal(told().length, 0);
  // What Plex would do, asked without starting anything, and without a name.
  plex.asked.length = 0;
  const why = await get('/stream/movie/103/decision');
  assert.deepEqual(why.plex.streams.map((/** @type {any} */ s) => [s.kind, s.decision, s.codec]), [['picture', 'copy', 'hevc'], ['sound', 'transcode', 'eac3']]);
  assert.equal((await get('/stream/movie/103/decision?way=before')).plex.streams[1].codec, 'mp3');
  assert.equal((await get('/stream/movie/103/decision?can=add-settings(x)')).plex.way, 'own words');
  assert.ok(!/itself|token/i.test(JSON.stringify(why)));
  assert.ok(plex.asked.every((a) => a.includes('/decision?')));
  await post('/api/movies/103/watched', { on: false });
  await post('/api/movies/103/trueHd', { on: false });
  assert.equal((await post('/api/movies/999/trueHd', { on: true })).status, 404);
});

test('Dolby Vision is hidden from the TV unless it is turned on, and nothing else in the file changes', async () => {
  const file = await readFile(join(dir, 'indexed.mkv'));
  // The pretend Plex sends its sample as the file, so what is changed is looked at in the real one.
  const { noDolbyVision } = await openMatroska(join(dir, 'indexed.mkv'));
  const plain = Buffer.from(file);
  for (const p of noDolbyVision) p.bytes.copy(plain, p.at);
  await writeFile(join(dir, 'no-vision.mkv'), plain);
  assert.deepEqual([noDolbyVision.length, plain.length], [3, file.length]);
  const again = await openMatroska(join(dir, 'no-vision.mkv'));
  assert.deepEqual([again.noDolbyVision, again.tracks.length, again.places(3).length], [[], 6, 2]);
  assert.ok(plain.includes('hdr1'), 'HDR marks stay');

  const sent = async (/** @type {string} */ range) => Buffer.from(await (await fetch(`${base}/media/movie/103`, { headers: { Range: range } })).arrayBuffer());
  const sample = await readFile(new URL('../sample/sample.mp4', import.meta.url));
  const [first] = noDolbyVision;
  const at = first?.at ?? 0;
  assert.deepEqual((await sent(`bytes=${at - 3}-${at + 20}`)).subarray(3, 12), first?.bytes);
  assert.deepEqual(await sent(`bytes=${at + 1}-${at + 4}`), first?.bytes.subarray(1, 5), 'also when a piece begins inside it');
  await post('/api/movies/103/dolbyVision', { on: true });
  assert.deepEqual(await sent(`bytes=${at}-${at + 8}`), sample.subarray(at, at + 9));
  // One turns the other off.
  await post('/api/movies/103/trueHd', { on: true });
  const { trueHd, dolbyVision } = await get('/api/movies/103');
  assert.deepEqual([trueHd, dolbyVision], [{ on: true }, { on: false }]);
  await post('/api/movies/103/trueHd', { on: false });
});

test('with Dolby Vision on, an .mkv is sent as an MP4 once that is ready', async () => {
  assert.equal((await get('/api/movies/103/play')).path, '/media/movie/103', 'off: the file as it is');
  await post('/api/movies/103/dolbyVision', { on: true });
  const video = await get('/api/movies/103/play');
  assert.deepEqual([video.path, video.note], ['/media/movie/103/vision.mp4', '']);
  assert.ok(video.stats.some((/** @type {string[]} */ [, v]) => /MP4/.test(v ?? '')));
  const [source, soon] = /** @type {[import('../lib/vision.js').Source, boolean]} */ (asked.at(-1));
  assert.deepEqual([source.file, source.picture, soon], [join(dir, 'indexed.mkv'), 0, true]);
  const film = await readFile(join(dir, 'indexed.mkv'));
  const whole = Buffer.concat([Buffer.from('HEAD'), film]);
  for (const [from, to] of [[0, 2], [2, 9], [4, 20], [5000, 6000]]) {
    const res = await fetch(base + video.path, { headers: { Range: `bytes=${from}-${to}` } });
    assert.equal(res.headers.get('content-range'), `bytes ${from}-${to}/${whole.length}`);
    assert.deepEqual(Buffer.from(await res.arrayBuffer()), whole.subarray(from, (to ?? 0) + 1));
  }
  assert.deepEqual(Buffer.from(await (await fetch(base + video.path)).arrayBuffer()), whole);

  ready = { state: 'preparing', done: 0.4 };
  const early = await get('/api/movies/103/play');
  assert.equal(early.path, '/media/movie/103');
  assert.match(early.note, /40%/);
  assert.deepEqual((await get('/api/movies/103')).dolbyVision, { on: true, wait: true });
  ready = { state: 'failed', why: 'No.' };
  assert.deepEqual((await get('/api/movies/103')).dolbyVision, { on: false, why: 'No.' });
  ready = { state: 'ready' };
  await post('/api/movies/103/dolbyVision', { on: false });
  assert.equal((await fetch(`${base}/media/movie/101/vision.mp4`)).status, 404);
});

test('Dolby Vision in an MP4 file', async () => {
  const picture = (/** @type {string} */ name) => Buffer.concat([box('ftyp', 'isom'), box('mdat', 'xxxx'), box('moov', box('mvhd', 'x'), box('trak', box('mdia', box('minf', box('stbl', box('stsd', uint(0), uint(1), box(name, Buffer.alloc(78), box('hvcC', 'abc'), box('dvvC', Buffer.alloc(24)))))))))]);
  const file = join(dir, 'vision.mp4');
  await writeFile(file, picture('dvh1'));
  const bytes = await readFile(file);
  const patches = await plainMp4(file);
  for (const p of patches) p.bytes.copy(bytes, p.at);
  assert.equal(patches.length, 2);
  assert.deepEqual([bytes.includes('dvh1'), bytes.includes('dvvC'), bytes.includes('hvc1'), bytes.includes('hvcC')], [false, false, true, true]);
});

test('a Dolby Vision switch that cannot be changed says why', () => {
  const video = { DOVIPresent: true, DOVIProfile: 8 };
  assert.equal(visionSwitch({}, true, false), null);
  assert.deepEqual(visionSwitch(video, true, false), { on: true });
  assert.match(visionSwitch(video, true, true)?.why ?? '', /sound/);
  assert.equal(visionSwitch({ ...video, DOVIProfile: 5 }, false, false)?.on, true);
  assert.equal(visionSwitch({ ...video, DOVIProfile: 7 }, true, false)?.on, false);
});

test('a language that was chosen plays: hidden from the TV are only the other soundtracks', async () => {
  const [english, talk, french, hd] = [{ id: 1, codec: 'eac3', languageCode: 'eng', selected: true }, { id: 2, codec: 'ac3', languageCode: 'deu', title: 'Commentary' }, { id: 3, codec: 'ac3', languageCode: 'fra' }, { id: 4, codec: 'truehd', languageCode: 'fra' }];
  const all = [english, talk, french, hd];
  assert.deepEqual(languagesOf(all), ['English', 'French']);
  assert.deepEqual(pickSound(all, false, 'French'), { sound: french, convert: false, alone: true, trueHd: { on: false } });
  assert.deepEqual(pickSound(all, true, 'French'), { sound: hd, convert: true, alone: false, trueHd: { on: true } });
  assert.deepEqual(pickSound(all, true, 'English'), { sound: english, convert: false, alone: false, trueHd: null });
  assert.equal(pickSound(all, false, 'Danish').sound, english);

  const file = await readFile(join(dir, 'indexed.mkv'));
  const { onlySound, noDolbyVision } = await openMatroska(join(dir, 'indexed.mkv'));
  for (const p of [...(onlySound(2) ?? []), ...noDolbyVision]) p.bytes.copy(file, p.at);
  await writeFile(join(dir, 'one-sound.mkv'), file);
  const again = await openMatroska(join(dir, 'one-sound.mkv'));
  assert.deepEqual(again.tracks.map((t) => t.codec), ['V_MPEGH/ISO/HEVC', 'A_AC3', 'S_TEXT/UTF8', 'S_TEXT/ASS', 'S_HDMV/PGS']);
  assert.deepEqual([onlySound(0), onlySound(9), again.noDolbyVision], [null, null, []]);

  const trak = (/** @type {string} */ kind, /** @type {string} */ name) => box('trak', box('mdia', box('hdlr', uint(0), uint(0), kind), box(name, 'x')));
  await writeFile(join(dir, 'sounds.mp4'), Buffer.concat([box('ftyp', 'isom'), box('moov', box('mvhd', 'x'), trak('vide', 'aaaa'), trak('soun', 'bbbb'), trak('soun', 'cccc'))]));
  const bytes = await readFile(join(dir, 'sounds.mp4'));
  const patches = await onlySoundOfMp4(join(dir, 'sounds.mp4'), 2);
  assert.equal(patches?.length, 1);
  assert.ok((patches?.[0]?.at ?? 0) < bytes.indexOf('bbbb') && (patches?.[0]?.at ?? 0) > bytes.indexOf('aaaa'));
  assert.equal(await onlySoundOfMp4(join(dir, 'sounds.mp4'), 0), null);
});

test('the language is kept for the movie, and one the file cannot give alone comes from Plex', async () => {
  assert.deepEqual((await get('/api/movies/101')).languages, { now: 'English', all: ['English', 'French'] });
  assert.equal((await get('/api/movies/103')).languages, null);
  const before = await get('/api/movies/101/play');
  assert.deepEqual([before.path, before.languages.now], ['/media/movie/101', 'English']);
  // The invented file isn't on this disk, so its other sound can't be hidden.
  const after = await (await post('/api/movies/101/language', { language: 'French' })).json();
  assert.deepEqual([after.path, after.languages.now], ['/stream/movie/101.m3u8', 'French']);
  assert.equal((await get('/api/movies/101')).languages.now, 'French');
  await fetch(base + after.path);
  assert.ok(plex.asked.some((a) => a.startsWith('PUT') && a.includes('audioStreamID=1012')));
  await post('/api/movies/101/language', { language: 'English' });
  assert.equal((await post('/api/movies/999/language', { language: 'French' })).status, 404);
  await post('/api/movies/101/progress', { state: 'stopped', timeMs: 0 });
});

test('the right soundtrack is the only one the TV finds, also when it is the first', async () => {
  const film = plex.films[2];
  assert.ok(film);
  const { Stream } = film.Media[0].Part[0];
  const were = [...Stream];
  Stream.splice(0, Stream.length, { id: 1, streamType: 1, index: 0, codec: 'hevc' }, { id: 2, streamType: 2, index: 1, codec: 'eac3', languageCode: 'jpn', selected: true }, { id: 3, streamType: 2, index: 2, codec: 'ac3', languageCode: 'eng' });
  const { path } = await get('/api/movies/103/play');
  assert.equal(path, '/media/movie/103');
  // Something is changed in the file on its way.
  const patch = (await openMatroska(join(dir, 'indexed.mkv'))).onlySound(1)?.[0];
  assert.ok(patch);
  const sent = Buffer.from(await (await fetch(base + path)).arrayBuffer());
  assert.deepEqual(sent.subarray(patch.at, patch.at + patch.bytes.length), patch.bytes);
  Stream.splice(0, Stream.length, ...were);
});

test('sound in DTS is converted too', async () => {
  assert.equal((await get('/api/movies/102/play')).path, '/stream/movie/102.m3u8');
});

test('the subtitles inside a file: named, in order, as text and as pictures', async () => {
  const { subtitles } = await get('/api/movies/103/play');
  assert.deepEqual(subtitles.map((/** @type {any} */ s) => [s.label, s.preferred]), [['Arabic', true], ['English, for hard of hearing', true], ['French', false]]);
  const [arabic, english, french] = await Promise.all(subtitles.map((/** @type {any} */ s) => get(`${s.path}?at=0`)));
  assert.deepEqual(arabic, { done: true, cues: [{ s: 1200, e: 2100, t: 'مرحبا\nبكم' }] });
  assert.deepEqual(english.cues.map((/** @type {any} */ c) => c.t), ['Hello there', 'Second, line']);
  assert.deepEqual(french.cues, [{ s: 1000, e: 60_000, n: 0 }, { s: 60_000, e: 63_000, n: 1 }, { s: 63_000, e: 68_000, n: 2 }]);
  // The second screen takes its picture from the first; the third is empty.
  for (const [n, w, h] of [[0, 4, 2], [1, 4, 2], [2, 1, 1]]) {
    const png = Buffer.from(await (await fetch(`${base}${subtitles[2].path}/${n}`)).arrayBuffer());
    assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [w, h], String(n));
    if (n === 2) continue;
    const at = png.indexOf('IDAT');
    const rows = inflateSync(png.subarray(at + 4, at + 4 + png.readUInt32BE(at - 4)));
    assert.deepEqual([...rows.subarray(1, 5)], [255, 255, 255, 255]);
    assert.deepEqual([rows[17 + 1 + 3], rows[17 + 1 + 11]], [0, 255]);
  }
  assert.equal((await fetch(`${base}${subtitles[2].path}/9`)).status, 404);
  assert.equal((await fetch(`${base}/api/movies/103/subtitles/1036`)).status, 404);
});

test('several of one language are told apart, and only full ones turn on by themselves', () => {
  const one = (/** @type {object} */ more) => ({ streamType: 3, codec: 'srt', index: 3, language: 'English', ...more });
  const media = { container: 'mkv', Part: [{ Stream: [one({ id: 1, forced: true }), one({ id: 2 }), one({ id: 3 }), one({ id: 4, language: 'German' }), one({ id: 5, codec: 'dvd_subtitle' })] }] };
  assert.deepEqual(captionsOf(media).map((s) => [s.id, s.label, s.preferred]), [['2', 'English', true], ['3', 'English 2', true], ['1', 'English, only foreign speech', false], ['4', 'German', false]]);
});

test('an ASS file beside a video is read too', () => {
  const text = '[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,0:00:02.50,0:00:04.00,Default,,0,0,0,,{\\i1}One, two{\\i0}\\Nthree\nDialogue: 0,0:00:01.00,0:00:02.00,Sign,,0,0,0,,{\\p1}m 0 0 l 1 1{\\p0}\n';
  assert.deepEqual(parseCues(text), [{ s: 2500, e: 4000, t: 'One, two\nthree' }]);
});

test('where subtitles come from: the owner\'s own files first, then the video\'s, then a site\'s', async () => {
  const one = (/** @type {object} */ more) => ({ streamType: 3, codec: 'srt', language: 'Arabic', ...more });
  const media = { container: 'mkv', Part: [{ Stream: [one({ id: 1, key: '/a', providerTitle: 'OpenSubtitles' }), one({ id: 2, index: 4, codec: 'pgs' }), one({ id: 3, index: 3 }), one({ id: 4, key: '/b' }), one({ id: 5, key: '/c', language: 'English' })] }] };
  assert.deepEqual(captionsOf(media).map((s) => [s.id, s.source, s.picture]), [['4', 'file', false], ['3', 'video', false], ['1', 'internet', false], ['2', 'video', true], ['5', 'file', false]]);
  const { subtitles, hdr } = await get('/api/movies/101/play');
  assert.deepEqual(subtitles.map((/** @type {any} */ s) => [s.label, s.source]), [['Arabic', 'file'], ['Arabic 2', 'internet'], ['English', 'file']]);
  assert.equal(hdr, true);
  assert.equal((await get('/api/movies/102/play')).hdr, false);
});

test('subtitles from the internet: Arabic first, looking changes nothing, and the one picked joins the video', async () => {
  const { subtitles, subtitleSearch: at } = await get('/api/movies/102/play');
  assert.deepEqual(subtitles, []);
  const changes = plex.asked.length;
  const { found, note } = await get(at);
  assert.equal(note, '');
  assert.deepEqual(found.map((/** @type {any} */ f) => [f.label, f.sure]), [['Arabic', true], ['Arabic', false], ['English', true], ['English', false], ['English', false], ['English, for hard of hearing', false]]);
  assert.match(found[0].release, /BluRay\.x264$/);
  assert.equal(plex.asked.length, changes);

  const added = await (await post(at, { pick: found[0].id })).json();
  assert.deepEqual(added.subtitles.map((/** @type {any} */ s) => [s.path, s.label, s.source, s.preferred]), [[added.chosen, 'Arabic', 'internet', true]]);
  assert.ok((await get(added.chosen)).cues.length > 0);
  assert.equal(plex.asked.filter((a) => a.startsWith('PUT') && a.includes('/subtitles')).length, 1);
  assert.equal((await get('/api/movies/102/play')).subtitles.length, 1);
  // It isn't offered again.
  assert.equal((await get(at)).found.length, 5);
  // Not one that was found for another video.
  assert.equal((await post('/api/movies/101/subtitles/internet', { pick: found[1].id })).status, 404);
  assert.equal((await get('/api/movies/118/subtitles/internet')).found.length, 0);
  assert.equal((await get('/api/movies/101/play?extra=0')).subtitleSearch, '');
});

test('the text subtitles inside an MP4 are listed and read, wherever its pieces lie', async () => {
  const table = (/** @type {string} */ name, /** @type {number[]} */ ...numbers) => box(name, uint(0), ...numbers.map((n) => uint(n)));
  const line = (/** @type {Buffer} */ text) => Buffer.concat([Buffer.from([text.length >> 8, text.length & 255]), text]);
  const none = line(Buffer.alloc(0));
  const lines = [none, line(Buffer.from('Hello\rthere')), none, Buffer.concat([line(Buffer.from('مرحبا')), box('styl', 'x')]), line(Buffer.from('\ufeffHi', 'utf16le'))];
  // Two pieces with something else between them: three lines, then two.
  const [first, second] = [Buffer.concat(lines.slice(0, 3)), Buffer.concat(lines.slice(3))];
  const start = box('ftyp', 'isom');
  const at = start.length + 8;
  const trak = (/** @type {string} */ kind, /** @type {Buffer[]} */ ...tables) =>
    box('trak', box('edts', table('elst', 2, 500, 0xffffffff, 65536, 9000, 0, 65536)), box('mdia', table('mdhd', 0, 0, 100, 0), box('hdlr', uint(0), uint(0), kind), box('minf', box('stbl', ...tables))));
  const file = join(dir, 'text.mp4');
  await writeFile(file, Buffer.concat([
    start, box('mdat', first, 'picture', second),
    box('moov', table('mvhd', 0, 0, 1000, 0), trak('vide'), trak('sbtl', table('stts', 2, 2, 100, 3, 200), table('stsz', 0, lines.length, ...lines.map((l) => l.length)), table('stsc', 2, 1, 3, 1, 2, 2, 1), table('stco', 2, at, at + first.length + 7))),
  ]));
  const media = { container: 'mp4', Part: [{ file, Stream: [{ id: 7, streamType: 3, codec: 'mov_text', index: 1, languageCode: 'eng' }, { id: 8, streamType: 3, codec: 'dvd_subtitle', index: 2 }] }] };
  assert.deepEqual(captionsOf(media).map((s) => [s.id, s.label, s.source]), [['7', 'English', 'video']]);
  const captions = createCaptions({ plex: /** @type {any} */ ({ far: async () => false, file: () => file }) });
  // Half a second later than its own clock, as the file asks.
  assert.deepEqual((await captions({ Media: [media] }, '7')).cues(), [{ s: 1500, e: 2500, t: 'Hello\nthere' }, { s: 4500, e: 6500, t: 'مرحبا' }, { s: 6500, e: 8500, t: 'Hi' }]);
  await assert.rejects(subtitlesOfMp4(file, 0), /can't be read/);
});

test('a language is known by its code, and an old find is searched for again', async () => {
  const one = (/** @type {object} */ more) => ({ streamType: 3, codec: 'srt', key: '/a', ...more });
  assert.deepEqual(captionsOf({ Part: [{ Stream: [one({ id: 1, language: 'English', languageCode: 'eng' }), one({ id: 2, language: 'العربية', languageCode: 'ara' }), one({ id: 3, language: 'Français', languageCode: 'fra' }), one({ id: 4, languageCode: '??' })] }] }).map((s) => s.label), ['Arabic', 'English', 'French', 'Unknown']);

  /** @type {any[]} */
  const its = [];
  let round = 0;
  const search = createSubtitleSearch({ ...noSites, plex: /** @type {any} */ ({
    get: async (/** @type {string} */ _p, /** @type {any} */ q) => ({ Stream: q.language === 'ar' ? [{ key: `/s/${++round}`, sourceKey: '/site/5', codec: 'srt' }] : [] }),
    send: async (/** @type {string} */ _m, /** @type {string} */ _p, /** @type {any} */ q) => {
      if (q.key !== '/s/2') throw new Error('Plex has no such title.');
      its.push(one({ id: 9, language: 'العربية', languageCode: 'ara', sourceKey: '/site/5' }));
    },
  }) });
  const look = async () => ({ item: {}, media: { Part: [{ Stream: [...its] }] } });
  const { found } = await search.find('1', look);
  assert.equal((await search.get('1', found[0]?.id ?? '', look)).track, '9');
});

test('one language that fails leaves the other, and both failing says why', async () => {
  const stream = { key: '/s/1', codec: 'srt', title: 'A' };
  const failing = (/** @type {string[]} */ bad) => createSubtitleSearch({ ...noSites, plex: /** @type {any} */ ({ get: async (/** @type {string} */ _p, /** @type {any} */ q) => {
    if (bad.includes(q.language)) throw new Error('Plex answered 500.');
    return { Stream: [stream, { ...stream, codec: 'vobsub' }] };
  } }) });
  const look = async () => ({ item: {}, media: { Part: [{ Stream: [] }] } });
  const { found, note } = await failing(['ar']).find('1', look);
  assert.deepEqual([found.map((f) => f.label), note], [['English'], "Arabic couldn't be searched. Plex answered 500."]);
  await assert.rejects(failing(['ar', 'en']).find('1', look), /Plex answered 500/);
});

test('the look of subtitles is kept, and nonsense is left out', async () => {
  const usual = { color: '#ffffff', own: '', brightness: 100, hdrBrightness: 60, font: 'clean', search: 'both' };
  assert.deepEqual(await get('/api/subtitle-look'), usual);
  await post('/api/subtitle-look', { color: '#ffd84a', own: '#12ab9f', hdrBrightness: 45, font: 'classic', search: 'arabic' });
  const look = { ...usual, color: '#ffd84a', own: '#12ab9f', hdrBrightness: 45, font: 'classic', search: 'arabic' };
  assert.deepEqual(await get('/api/subtitle-look'), look);
  await post('/api/subtitle-look', { brightness: 5 });
  assert.deepEqual(await get('/api/subtitle-look'), look);
});

test('the small print of a video', () => {
  assert.deepEqual([bitrateText(58_214), bitrateText(640), bitrateText(undefined)], ['58.2 Mbps', '640 kbps', '']);
  const media = { videoResolution: '4k', videoCodec: 'hevc', width: 3840, height: 1600, container: 'mkv', bitrate: 58_214, Part: [{ size: 60e9, Stream: [{ streamType: 1, colorTrc: 'smpte2084', bitDepth: 10, frameRate: 23.976 }] }] };
  assert.deepEqual(statsOf(media, { codec: 'truehd', channels: 8, language: 'English' }, [['Server', 'The PC']]), [
    ['Resolution', '3840 x 1600, 4K'], ['Picture', 'HEVC, 10 bit, 23.976 fps, HDR10'], ['Bitrate', '58.2 Mbps'], ['Sound', 'English TrueHD 7.1'],
    ['File', 'MKV, 60 GB'], ['Server', 'The PC'],
  ]);
  // With its Dolby Vision hidden, the TV gets what is under it.
  const vision = { Part: [{ Stream: [{ streamType: 1, DOVIPresent: true, colorTrc: 'smpte2084' }] }] };
  assert.deepEqual([false, true].map((hidden) => statsOf(vision, undefined, [], hidden)[0]), [['Picture', 'Dolby Vision'], ['Picture', 'HDR10']]);
  // A file Plex hasn't looked into.
  assert.deepEqual(statsOf({}, undefined, []), []);
});

test('the small print says what is converted, and by what', async () => {
  const media = { videoCodec: 'h264', videoResolution: '1080', Part: [{ Stream: [{ streamType: 1, DOVIPresent: true, colorTrc: 'smpte2084' }] }] };
  const sound = { codec: 'truehd', channels: 8 };
  assert.deepEqual(sentAsItIs('Pi', media, { withoutVision: true }), [['Server', 'Pi'], ['Picture sent', 'As it is, without its Dolby Vision'], ['Sound sent', 'As it is']]);
  assert.match(sentAsItIs('Pi', media, { repacked: true })[1]?.[1] ?? '', /repacked as MP4/);
  const session = { videoDecision: 'transcode', audioDecision: 'transcode', sourceVideoCodec: 'hevc', videoCodec: 'h264', audioCodec: 'eac3', audioChannels: 6, speed: 0 };
  assert.deepEqual(sentByPlex({ machine: 'Pi', sound, session }).slice(1), [['Picture sent', 'Converted, HEVC to H.264'], ['Sound sent', 'Converted, TrueHD 7.1 to Dolby Digital Plus 5.1'], ['Converted by', 'Pi, processor']]);
  assert.equal(sentByPlex({ machine: 'Pi', sound, session: { ...session, transcodeHwDecoding: 'vaapi', transcodeHwEncoding: 'vaapi' } })[3]?.[1], 'Pi, picture on graphics hardware, sound on processor');
  assert.equal(sentByPlex({ machine: 'Pi', sound, session: { ...session, audioDecision: 'copy', transcodeHwEncoding: 'vaapi' } })[3]?.[1], 'Pi, processor and graphics hardware');
  assert.equal(sentByPlex({ machine: 'Pi', sound, session: { ...session, videoDecision: 'copy', throttled: true } })[3]?.[1], 'Pi, processor, resting, far ahead');
  assert.deepEqual(sentUpscaled('The PC', media, { codec: 'dca', channels: 6 }, false).slice(1), [['Picture sent', 'Converted, 1080p H.264 to 4K HEVC, upscaled'], ['Sound sent', 'Converted, DTS 5.1 to Dolby Digital Plus 5.1'], ['Converted by', 'The PC, picture on graphics card, sound on processor']]);

  // Until the TV has begun, Plex has nothing to tell.
  const { stats, path } = await get('/api/movies/102/play');
  assert.deepEqual(stats.slice(-2), [['Sound sent', 'Converted, DTS 5.1 to Dolby Digital Plus'], ['Converted by', 'The PC']]);
  await fetch(base + path);
  assert.deepEqual((await get('/api/movies/102/sent')).stats, [['Server', 'The PC'], ['Picture sent', 'As it is'], ['Sound sent', 'Converted, DTS 5.1 to Dolby Digital Plus 5.1'], ['Converted by', 'The PC, processor, 6.2x speed']]);
});
