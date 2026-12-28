import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { deflateRawSync } from 'node:zlib';
import { createApp } from '../app.js';
import { createSubtitleSearch } from '../lib/subtitle-search.js';
import { fingerprint } from '../lib/fingerprint.js';
import { isEpisode } from '../lib/subdl.js';
import { createSubtitleSites } from '../lib/subtitle-sites.js';
import { unzip } from '../lib/zip.js';
import { TOKEN, createPretendPlex } from '../tools/pretend-plex.js';

/** @type {string} */
let dir;
/** @type {string} */
let base;
/** @type {ReturnType<typeof createPretendPlex>} */
let plex;
/** @type {ReturnType<typeof createApp>} */
let app;
/** What the invented sites were asked. @type {{ url: URL, method: string, headers: Record<string, string>, body: any }[]} */
const asked = [];
let usedUp = false;

const srt = (/** @type {string} */ text) => Buffer.from(`1\n00:00:01,000 --> 00:00:02,000\n${text}\n`);

/** @param {[name: string, bytes: Buffer][]} files */
function zipOf(files) {
  const [parts, list] = [/** @type {Buffer[]} */ ([]), /** @type {Buffer[]} */ ([])];
  let at = 0;
  for (const [name, bytes] of files) {
    const packed = deflateRawSync(bytes);
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0);
    head.writeUInt16LE(name.length, 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(8, 10);
    entry.writeUInt32LE(packed.length, 20);
    entry.writeUInt16LE(name.length, 28);
    entry.writeUInt32LE(at, 42);
    parts.push(head, Buffer.from(name), packed);
    list.push(entry, Buffer.from(name));
    at += 30 + name.length + packed.length;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, ...list, end]);
}

/** @type {any} */
const fetchSite = async (/** @type {URL} */ url, /** @type {any} */ { method = 'GET', headers = {}, body } = {}) => {
  asked.push({ url, method, headers, body: body && JSON.parse(body) });
  const say = (/** @type {object} */ what, status = 200) => new Response(JSON.stringify(what), { status });
  const q = url.searchParams;
  if (url.host === 'api.subdl.com') {
    if (q.get('api_key') !== 'good') return say({ status: false, error: 'api_key is not valid' }, 403);
    if (q.get('type') === 'tv') return say({ status: true, subtitles: [{ release_name: 'Whole.Season', url: '/subtitle/season.zip?api_key=good', hi: false, episode: null, episode_end: 0 }, { release_name: 'Later', url: '/subtitle/l.zip', episode_from: 3, episode_end: 6 }, { release_name: 'Other', url: '/subtitle/o.zip', episode: 1 }] });
    return say(q.get('languages') === 'AR' ? { status: true, subtitles: [{ release_name: 'Film.WEB-DL', url: '/subtitle/a.zip?api_key=good' }, { release_name: 'Film.HDRip', url: '/subtitle/gone.zip' }, { release_name: 'Film_TRAILER_2', url: '/subtitle/t.zip' }, { release_name: 'Film.CAM', url: 'https://elsewhere.test/b.zip' }] } : { status: false, error: "can't find movie or tv" });
  }
  if (url.pathname === '/subtitle/gone.zip' || (url.pathname === '/subtitle/a.zip' && q.get('api_key') !== 'good')) return say({}, 404);
  if (url.host === 'dl.subdl.com') return new Response(zipOf(url.pathname.endsWith('season.zip') ? [['readme.txt', srt('no')], ['Show.S01E02.srt', srt('second')], ['Show.S01E01.srt', srt('first')]] : [['x/film.srt', srt('مرحبا')]]));
  if (url.pathname.endsWith('/login')) return JSON.parse(body).password === 'right' ? say({ token: 'signed', base_url: 'vip-api.opensubtitles.com' }) : say({}, 401);
  if (headers['Api-Key'] !== 'key2' && url.host.endsWith('opensubtitles.com') && url.host !== 'www.opensubtitles.com') return say({}, 403);
  if (url.pathname.endsWith('/download')) return usedUp ? say({ remaining: 0 }, 406) : say({ link: 'https://www.opensubtitles.com/download/1' });
  if (url.host === 'www.opensubtitles.com') return new Response(srt('Hello'));
  const one = (/** @type {object} */ more, id = 7) => ({ attributes: { release: 'Film.2024.BluRay', download_count: 5, files: [{ file_id: id }], ...more } });
  return say({ data: q.get('languages') === 'ar' ? [one({ ai_translated: true, download_count: 900 }, 8), one({ moviehash_match: true })] : [one({ hearing_impaired: true }, 9), one({}, 10)] });
};

const get = async (/** @type {string} */ path) => (await fetch(base + path)).json();
const post = (/** @type {string} */ path, /** @type {object} */ body, type = 'application/json') => fetch(base + path, { method: 'POST', headers: { 'Content-Type': type }, body: JSON.stringify(body) });
const open = async (/** @type {import('node:http').Server} */ s) => {
  await new Promise((resolve) => s.listen(0, '127.0.0.1', () => resolve(undefined)));
  return `http://127.0.0.1:${/** @type {import('node:net').AddressInfo} */ (s.address()).port}`;
};

before(async () => {
  dir = await mkdtemp(join(tmpdir(), 'mkstream-'));
  plex = createPretendPlex();
  await writeFile(join(dir, 'plex.json'), JSON.stringify({ url: await open(plex.server), token: TOKEN }));
  app = createApp({ version: '1', sampleDir: dir, dataDir: dir, pictures: join(dir, 'pictures'), sites: createSubtitleSites({ file: join(dir, 'subtitle-sites.json'), fetchSite }) });
  base = await open(app);
  await post('/api/libraries', { shown: ['1', '2'], anime: [] });
});
after(async () => {
  app.close();
  plex.server.close();
  await rm(dir, { recursive: true });
});

test('a key is kept only when the site takes it, and is never shown again', async () => {
  assert.match(await (await fetch(`${base}/subtitles`)).text(), /<form data-site="subdl">/);
  const bad = await post('/api/subtitle-sites', { site: 'subdl', key: 'wrong' });
  assert.deepEqual([bad.status, (await bad.json()).error], [409, "SubDL doesn't accept the key."]);
  assert.equal((await post('/api/subtitle-sites', { site: 'subdl', key: 'good' }, 'text/plain')).status, 415);
  assert.equal((await get('/api/subtitle-sites')).subdl, false);
  assert.deepEqual(await (await post('/api/subtitle-sites', { site: 'subdl', key: ' good ' })).json(), { subdl: true, openSubtitles: false, signedIn: false });

  const half = await post('/api/subtitle-sites', { site: 'openSubtitles', key: 'key2', name: 'me' });
  assert.equal(half.status, 400);
  const wrong = await post('/api/subtitle-sites', { site: 'openSubtitles', key: 'key2', name: 'me', password: 'wrong' });
  assert.match((await wrong.json()).error, /user name and password/);
  assert.equal((await post('/api/subtitle-sites', { site: 'openSubtitles', key: 'key2', name: 'me', password: 'right' })).status, 200);
  assert.doesNotMatch(JSON.stringify(await get('/api/subtitle-sites')), /good|key2|right/);
});

test('both sites stand in one list, Arabic first, and a picked one joins the video without Plex', async () => {
  const at = '/api/movies/102/subtitles/internet';
  const { found, note } = await get(at);
  assert.equal(note, '');
  assert.deepEqual(found.map((/** @type {any} */ f) => [f.label, `${f.site}, ${f.release}`, f.sure]), [
    ['Arabic', 'OpenSubtitles, BluRay', true], ['Arabic', 'SubDL, Film.WEB-DL', false], ['Arabic', 'SubDL, Film.HDRip', false], ['Arabic, machine translation', 'OpenSubtitles, BluRay', false],
    ['English', 'OpenSubtitles, BluRay', false], ['English, for hard of hearing', 'OpenSubtitles, BluRay', false],
  ]);
  const added = await (await post(at, { pick: found[1].id })).json();
  assert.deepEqual(added.subtitles.map((/** @type {any} */ s) => [s.path, s.label, s.source]), [[added.chosen, 'Arabic', 'internet']]);
  assert.deepEqual((await get(added.chosen)).cues, [{ s: 1000, e: 2000, t: 'مرحبا' }]);
  const second = await (await post(at, { pick: found[4].id })).json();
  assert.deepEqual((await get(second.chosen)).cues, [{ s: 1000, e: 2000, t: 'Hello' }]);
  assert.ok(asked.some((a) => a.url.href === 'https://vip-api.opensubtitles.com/api/v1/download' && a.headers.Authorization === 'Bearer signed' && a.body.file_id === 10));
  // They are still there later, aren't offered again, and Plex was told nothing.
  assert.equal((await get('/api/movies/102/play')).subtitles.length, 2);
  assert.equal((await get('/api/movies/101/play')).subtitles.length, 3);
  // The sites aren't asked twice for the same, unless the owner wants it.
  const before = asked.length;
  assert.equal((await get(at)).found.length, 4);
  assert.equal(asked.length, before);
  await get(`${at}?again=1`);
  assert.equal(asked.length, before + 4);
  assert.equal(plex.asked.filter((a) => a.includes('/subtitles')).length, 0);
  // SubDL writes the key into its addresses: it goes no further.
  assert.doesNotMatch(await readFile(join(dir, 'subtitles', 'list.json'), 'utf8') + JSON.stringify(added), /api_key|good/);
  const gone = await (await post(at, { pick: found[2].id })).json();
  assert.match(gone.error, /doesn't have it any more/);
  assert.doesNotMatch(gone.error, /good/);
  usedUp = true;
  assert.match((await (await post(at, { pick: found[5].id })).json()).error, /used up/);
});

test("an episode is asked for by its show, and taken out of a whole season's file", async () => {
  const show = plex.shows.find((s) => s.library === '2');
  const [, episode] = show?.episodes ?? [];
  assert.ok(episode);
  const at = `/api/episodes/${episode.ratingKey}/subtitles/internet`;
  asked.length = 0;
  const { found } = await get(at);
  assert.deepEqual([...new Set(found.filter((/** @type {any} */ f) => f.site === 'SubDL').map((/** @type {any} */ f) => f.release))], ['Whole.Season']);
  const pick = found.find((/** @type {any} */ f) => f.release === 'Whole.Season');
  const q = asked.find((a) => a.url.host === 'api.opensubtitles.com')?.url.searchParams;
  assert.deepEqual([q?.get('season_number'), q?.get('episode_number'), q?.get('query')], ['1', '2', String(show?.title).toLowerCase()]);
  const { chosen } = await (await post(at, { pick: pick.id })).json();
  assert.equal((await get(chosen)).cues[0].t, 'second');
});

test('a search shows ten from one site and five from the other, with English among them', async () => {
  const site = (/** @type {string} */ name, /** @type {number} */ most, /** @type {Record<string, number>} */ has) => ({
    name, most, check: async () => {}, get: async () => ({ bytes: srt('x'), codec: 'srt' }),
    find: async (/** @type {any} */ _about, /** @type {string} */ language) => Array.from({ length: has[language] ?? 0 }, (_, i) => ({ ref: `${language}${i}`, release: `R${i}`, hearingImpaired: false, forced: false, rough: false, exact: false, score: 100 - i })),
  });
  const look = async () => ({ item: { type: 'movie', title: 'Film' }, media: { Part: [{ Stream: [] }] } });
  const count = async (/** @type {Record<string, number>} */ a, /** @type {Record<string, number>} */ b, only = '') => {
    const search = createSubtitleSearch({ plex: /** @type {any} */ ({ file: () => join(dir, 'none') }), sites: { ready: async () => [site('A', 10, a), site('B', 5, b)] }, saved: { add: async () => '' } });
    const { found } = await search.find('1', look, { only });
    return ['A', 'B'].flatMap((s) => ['Arabic', 'English'].map((l) => found.filter((f) => f.site === s && f.label === l).length));
  };
  assert.deepEqual(await count({ ar: 20, en: 30 }, { ar: 9, en: 9 }), [8, 2, 4, 1]);
  assert.deepEqual(await count({ ar: 3, en: 30 }, { ar: 0, en: 9 }), [3, 7, 0, 5]);
  assert.deepEqual(await count({ ar: 20, en: 0 }, { ar: 1, en: 1 }), [10, 0, 1, 1]);
  // With one language, all the places are its own.
  assert.deepEqual(await count({ ar: 20, en: 30 }, { ar: 9, en: 9 }, 'arabic'), [10, 0, 5, 0]);
  assert.deepEqual(await count({ ar: 20, en: 30 }, { ar: 9, en: 9 }, 'english'), [0, 10, 0, 5]);
});

test('one made for a cinema recording comes last, however many took it', async () => {
  const releases = ['Film.2025.1080p.HDCAM.x264-A', 'Film_2025_TS_B', 'Film.2025.720p.WEB-DL-C', 'The.Cam.2025.BluRay-D'];
  const site = { name: 'A', most: 10, check: async () => {}, get: async () => ({ bytes: srt('x'), codec: 'srt' }), find: async () => releases.map((release, i) => ({ ref: `${i}`, release, hearingImpaired: false, forced: false, rough: false, exact: false, score: 100 - i })) };
  const search = createSubtitleSearch({ plex: /** @type {any} */ ({ file: () => join(dir, 'none') }), sites: { ready: async () => [site] }, saved: { add: async () => '' } });
  const order = async (/** @type {string} */ file) => (await search.find('1', async () => ({ item: { type: 'movie', title: 'Film' }, media: { Part: [{ file, Stream: [] }] } }), { only: 'arabic' })).found.map((f) => f.release.slice(-1));
  assert.deepEqual(await order('/films/Other.mkv'), ['C', 'D', 'A', 'B']);
  assert.deepEqual((await order('/films/Other.2025.HDCAM.mkv')).slice(0, 2), ['A', 'B']);
});

test('a site can be removed, with its password, and the other goes on', async () => {
  await post('/api/subtitle-sites', { site: 'openSubtitles', key: '' });
  const { found } = await get('/api/movies/103/subtitles/internet');
  assert.ok(found.every((/** @type {any} */ f) => f.site === 'SubDL'));
  assert.equal(JSON.parse(await readFile(join(dir, 'subtitle-sites.json'), 'utf8')).openSubtitlesPassword, '');
});

test('an episode is told by its file name, and a video by its fingerprint', async () => {
  assert.deepEqual(['Show.S01E02.srt', 'show 1x02.srt', '[Group] Show - 02 [1080p].srt', 'Show.S02E02.srt', 'Show.S01E12.srt', 'Show Ep 2.srt', 'Show 1080p.srt'].map((n) => isEpisode(n, 1, 2)), [true, true, true, false, false, true, false]);
  assert.deepEqual(unzip(Buffer.from('no zip at all, only words')), []);
  const bytes = Buffer.alloc(200_000);
  bytes.writeUInt8(1, 0);
  bytes.writeUInt8(2, 199_992);
  await writeFile(join(dir, 'video'), bytes);
  assert.equal(await fingerprint(join(dir, 'video')), (200_003).toString(16).padStart(16, '0'));
  await writeFile(join(dir, 'video'), 'short');
  assert.equal(await fingerprint(join(dir, 'video')), '');
});
