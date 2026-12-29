import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { createApp } from '../app.js';
import { isAnime } from '../lib/anime.js';
import { searches } from '../lib/matching.js';
import { createPlex } from '../lib/plex.js';
import { TOKEN, createPretendPlex } from '../tools/pretend-plex.js';
import { imdbScore, lengthText, watchedText } from '../lib/words.js';

const { server: plexServer, films, asked } = createPretendPlex();
let dir = '';
let base = '';
/** @type {import('node:http').Server} */
let app;

/** @param {import('node:http').Server} s */
const open = async (s) => {
  await new Promise((resolve) => s.listen(0, '127.0.0.1', () => resolve(undefined)));
  return `http://127.0.0.1:${/** @type {import('node:net').AddressInfo} */ (s.address()).port}`;
};
/** @param {string} path */
const get = async (path) => (await fetch(base + path)).json();
/** @param {string} path @param {object} body */
const post = (path, body) => fetch(base + path, { method: 'POST', body: JSON.stringify(body) });
const titles = (/** @type {{ items: { title: string }[] }} */ list) => list.items.map((i) => i.title);

before(async () => {
  dir = await mkdtemp(join(tmpdir(), 'mkstream-'));
  const url = await open(plexServer);
  await writeFile(join(dir, 'plex.json'), JSON.stringify({ url }));
  // plex.tv, where the code is typed: the second look finds it typed.
  let looks = 0;
  const fetchPlex = /** @type {typeof fetch} */ (async (to, init) => {
    if (!String(to).startsWith('https://plex.tv/')) return fetch(to, init);
    return Response.json(init?.method === 'POST' ? { id: 7, code: 'AB12', expiresIn: 900 } : { authToken: ++looks > 1 ? TOKEN : null });
  });
  app = createApp({ version: '1', sampleDir: dir, dataDir: dir, pictures: join(dir, 'pictures'), plex: createPlex({ file: join(dir, 'plex.json'), version: '1', fetchPlex }) });
  base = await open(app);
});
after(async () => {
  app.close();
  plexServer.close();
  await rm(dir, { recursive: true });
});

test('signing in with a code, then nothing is shown until libraries are chosen', async () => {
  assert.deepEqual(await get('/api/status'), { signedIn: false, chosen: false });
  assert.equal((await fetch(`${base}/api/movies`)).status, 200);
  assert.equal((await fetch(`${base}/api/libraries`)).status, 409);
  assert.deepEqual(await get('/api/plex/sign-in'), { done: false, expired: true }, 'no code to wait for, as after a restart: a new one is needed');
  assert.deepEqual(await (await post('/api/plex/sign-in', {})).json(), { code: 'AB12' });
  assert.deepEqual(await get('/api/plex/sign-in'), { done: false, expired: false });
  assert.deepEqual(await get('/api/plex/sign-in'), { done: true, expired: false });
  assert.deepEqual(await get('/api/status'), { signedIn: true, chosen: false });
  assert.equal((await get('/api/movies')).total, 0);
});

test('the picker lists movie and TV libraries, and only a chosen one is used', async () => {
  const { libraries } = await get('/api/libraries');
  assert.deepEqual(libraries.map((/** @type {any} */ l) => [l.name, l.count, l.shown]), [['Movies', 18, false], ['TV shows', 7, false], ['Anime', 6, false], ['Home videos', 3, false]]);
  await post('/api/libraries', { shown: ['1', '3', '77'], anime: ['3', '2'] });
  const again = (await get('/api/libraries')).libraries;
  assert.deepEqual(again.map((/** @type {any} */ l) => [l.shown, l.anime]), [[true, false], [false, false], [true, true], [false, false]]);
  assert.equal((await get('/api/movies')).total, 18);
  for (const path of ['/api/movies/999', '/pic/999/poster?w=10&h=10', '/media/movie/999', '/api/movies/999/play']) assert.equal((await fetch(base + path)).status, 404, path);
  assert.equal((await post('/api/movies/999/watched', { watched: true })).status, 404);
});

test('rows: going on, this week, this month, before, then genres', async () => {
  const all = await get('/api/movies/rows');
  assert.deepEqual(all.rows.slice(0, 5).map((/** @type {any} */ r) => [r.title, r.note]), [['Continue watching', '1 movie'], ['This week', '8 movies'], ['This month', '4 movies'], ['Added before that', 'The newest of them'], ['Drama', '10 movies']]);
  // Crime is Cold Harbor Lights' fourth genre: Plex's list doesn't name it.
  assert.deepEqual(titles(await get('/api/movies?genre=Crime&sort=name')), ['Cold Harbor Lights', 'Desert Vacancy', 'Night Freight', 'The Locksmith Knows']);
  assert.ok(!all.rows.some((/** @type {any} */ r) => r.title === 'Family'), 'too few for a row');
});

test("the score is always IMDb's, also where Plex's list names another site's", async () => {
  const { items } = await get('/api/movies');
  assert.equal(items.length, 18);
  for (const i of items) assert.equal(i.rating, /** @type {any} */ (films.find((f) => f.ratingKey === i.id)).imdb.toFixed(1), i.title);
  assert.equal(imdbScore({ audienceRating: 9.6, audienceRatingImage: 'rottentomatoes://image.rating.upright', rating: 9 }), '');
  assert.equal(imdbScore({ rating: 7, ratingImage: 'imdb://image.rating' }), '7.0');
});

test('anime films are recognized in a normal library, and can be corrected', async () => {
  assert.deepEqual(titles(await get('/api/movies?genre=Anime')), ['Desert Vacancy']);
  assert.deepEqual([(await get('/api/movies/118')).anime, (await get('/api/movies/101')).anime], [true, false]);
  await post('/api/movies/118/anime', { anime: false });
  await post('/api/movies/101/anime', { anime: true });
  assert.deepEqual(titles(await get('/api/movies?genre=Anime')), ['Cold Harbor Lights']);
  assert.equal((await get('/api/movies/101')).facts[0], 'Anime');
  await post('/api/movies/118/anime', { anime: true });
  await post('/api/movies/101/anime', { anime: false });
  assert.equal((await post('/api/movies/999/anime', { anime: true })).status, 404);
  assert.ok(isAnime({ genres: ['Anime'], countries: [] }) && isAnime({ library: { anime: true }, genres: [], countries: [] }));
  assert.ok(!isAnime({ genres: ['Animation'], countries: ['France'] }));
});

test('a film library marked as anime stays out of the Movies lists, but its films open', async () => {
  await post('/api/libraries', { shown: ['1', '3', '4'], anime: ['3', '4'] });
  assert.equal((await get('/api/movies')).total, 18);
  assert.equal((await fetch(`${base}/api/movies/999/watched`, { method: 'POST', body: '{"watched":false}' })).status, 200);
  await post('/api/libraries', { shown: ['1', '3'], anime: ['3'] });
  assert.equal((await fetch(`${base}/api/movies/999`)).status, 404);
});

test('a card has what a poster needs', async () => {
  const [first] = (await get('/api/movies?sort=new')).items;
  assert.deepEqual([first.title, first.facts, first.rating, first.watched], ['Cold Harbor Lights', ['Thriller', '1h 35min', '2021', '4K HDR'], '7.7', false]);
  assert.ok(first.progress > 0.4 && first.progress < 0.45);
  assert.match(first.poster, /^\/pic\/101\/poster\?v=/);
});

test('sorting and filters', async () => {
  assert.equal(titles(await get('/api/movies?sort=name'))[0], 'A Sailor for Winter');
  assert.equal(titles(await get('/api/movies?sort=rated'))[0], 'The Ninth Morning');
  const f = await get('/api/movies/filters');
  assert.deepEqual(f.decades, ['2020s', '2010s', '2000s', '1990s']);
  assert.deepEqual(f.qualities, ['4K', '1080p', 'Lower']);
  assert.deepEqual(titles(await get('/api/movies?genre=Sci-Fi|Horror&decade=2010s&sort=name')), ['Room Eleven', 'The Ninth Morning', 'Thirteen Floors Down']);
  assert.deepEqual(titles(await get('/api/movies?watched=yes&sort=name')), ['Room Eleven', 'Thirteen Floors Down']);
  assert.deepEqual(await get('/api/movies?quality=4K&count=1'), { total: 5, items: [] });
  assert.equal((await get('/api/movies?person=director:900')).total, 4);
});

test("a movie's page", async () => {
  const m = await get('/api/movies/101');
  assert.deepEqual([m.resumeMs, m.directors, m.trailer, m.collection.name, m.age], [2_400_000, ['Ines Varga'], '0', 'Harbor stories', 'PG-13']);
  assert.deepEqual(titles(m.collection), ['A Sailor for Winter', 'Cold Harbor Lights', 'Nine Mile Lamp']);
  assert.deepEqual([m.rating, m.anime], ['7.7', false]);
  assert.deepEqual(m.file.slice(0, 4), [['Picture', '4K, HDR10, HEVC'], ['Sound', 'English Dolby Digital Plus 5.1, French AAC stereo'], ['Subtitles', 'English, Arabic, French'], ['Size', '9.4 GB']]);
  assert.equal(m.fileName, 'Cold Harbor Lights.mp4');
  assert.equal(m.cast.at(-1).role, 'Director');
});

test('pictures come at the size asked, and are kept', async () => {
  const { poster } = (await get('/api/movies/101'));
  const r = await fetch(`${base}${poster}&w=220&h=330`);
  assert.equal(r.headers.get('content-type'), 'image/jpeg');
  const bytes = Buffer.from(await r.arrayBuffer());
  assert.deepEqual(Buffer.from(await (await fetch(`${base}${poster}&w=220&h=330`)).arrayBuffer()), bytes);
  assert.equal((await fetch(`${base}/pic/101/logo?w=10&h=10`)).status, 404);
  assert.equal((await fetch(`${base}/pic/101/person-0?w=10&h=10`)).status, 200);
});

test('playing: the file in pieces, readable subtitles with Arabic first', async () => {
  const v = await get('/api/movies/101/play');
  assert.deepEqual([v.title, v.resumeMs, v.note], ['Cold Harbor Lights', 2_400_000, '']);
  assert.deepEqual(v.subtitles.map((/** @type {any} */ s) => s.label), ['Arabic', 'Arabic 2', 'English']);
  assert.ok((await get(v.subtitles[0].path)).cues.length > 5);
  const r = await fetch(base + v.path, { headers: { Range: 'bytes=4-7' } });
  assert.deepEqual([r.status, await r.text()], [206, 'ftyp']);
  const trailer = await get('/api/movies/101/play?extra=0');
  assert.deepEqual([trailer.title, trailer.path, trailer.progress], ['Trailer', '/media/movie/101/extra/0', '']);
  assert.equal((await fetch(`${base}/api/movies/101/play?extra=9`)).status, 404);
});

test("the place in a movie goes to Plex, and near the end it counts as watched, once", async () => {
  asked.length = 0;
  const tell = (/** @type {number} */ timeMs) => post('/api/movies/103/progress', { state: 'playing', timeMs });
  await tell(60_000);
  assert.match(asked[0] ?? '', /^GET \/:\/timeline\?ratingKey=103.*state=playing&time=60000&duration=/);
  assert.ok((await get('/api/movies?sort=new')).items.find((/** @type {any} */ i) => i.id === '103').progress > 0);
  const length = /** @type {any} */ (films[2]).duration;
  await tell(length * 0.95);
  await tell(length * 0.96);
  assert.equal(asked.filter((a) => a.includes('/:/scrobble')).length, 1);
  assert.match(asked.at(-1) ?? '', /scrobble/, 'no place in the credits is told after it: that would bring the movie back');
  const card = (await get('/api/movies')).items.find((/** @type {any} */ i) => i.id === '103');
  assert.deepEqual([card.watched, card.progress], [true, 0]);
  await post('/api/movies/103/watched', { watched: false });
  assert.match(asked.at(-1) ?? '', /unscrobble\?key=103/);
});

test('Fix match: looking changes nothing, choosing tells Plex and waits for it', async () => {
  asked.length = 0;
  const own = await get('/api/movies/104/matches');
  assert.deepEqual(own.items.map((/** @type {any} */ i) => i.current), [true, false, false]);
  assert.equal((await fetch(`${base}${own.items[1].picture}&w=80&h=120`)).status, 200);
  const typed = await get('/api/movies/104/matches?name=Dune%201984');
  assert.deepEqual(typed.items.map((/** @type {any} */ i) => `${i.name} (${i.year})`), ['Dune (1984)', 'Dune Returns (1992)', 'Dune 1984 (1984)', 'Dune 1984 Returns (1992)']);
  assert.deepEqual(asked, []);
  const [pick] = typed.items;
  assert.deepEqual(await (await post('/api/movies/104/match', { guid: pick.guid, name: pick.name })).json(), { done: true, gone: false });
  assert.match(asked[0] ?? '', /^PUT \/library\/metadata\/104\/match\?guid=/);
  assert.equal((await get('/api/movies/104')).title, 'Dune');
  assert.ok(titles(await get('/api/movies')).includes('Dune'));
});

test('the sign-in never leaves the PC', async () => {
  assert.match(await readFile(join(dir, 'plex.json'), 'utf8'), new RegExp(TOKEN));
  for (const path of ['/api/status', '/api/movies', '/api/movies/101', '/api/movies/101/play', '/api/libraries']) assert.ok(!(await (await fetch(base + path)).text()).includes(TOKEN), path);
});

test('words', () => {
  assert.equal(lengthText(7_080_000), '1h 58min');
  assert.equal(watchedText(0, 0), 'Not yet');
  assert.equal(watchedText(1, 1_741_000_000), 'Once, in March 2025');
  assert.deepEqual(searches('Blade Runner 2049', 2026), [{ title: 'Blade Runner 2049', year: '' }]);
  assert.deepEqual(searches(' 1917 ', 2026), [{ title: '1917', year: '' }]);
});
