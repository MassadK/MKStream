import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { createApp } from '../app.js';
import { creditsAt } from '../lib/playback.js';
import { nextUp, voicesText } from '../lib/show.js';
import { agoText } from '../lib/words.js';
import { TOKEN, createPretendPlex } from '../tools/pretend-plex.js';

const { server: plexServer, asked, films } = createPretendPlex();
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
/** @param {any} answer @param {string} title */
const rowOf = (answer, title) => answer.rows.find((/** @type {any} */ r) => r.title === title)?.items.map((/** @type {any} */ i) => [i.title, i.note ?? '']);
const chosen = { shown: ['1', '2', '3'], anime: ['3'] };

before(async () => {
  dir = await mkdtemp(join(tmpdir(), 'mkstream-'));
  await writeFile(join(dir, 'plex.json'), JSON.stringify({ url: await open(plexServer), token: TOKEN }));
  app = createApp({ version: '1', sampleDir: dir, dataDir: dir, pictures: join(dir, 'pictures') });
  base = await open(app);
  await post('/api/libraries', chosen);
});
after(async () => {
  app.close();
  plexServer.close();
  await rm(dir, { recursive: true });
});

test('TV shows: what is going on, then what came this week and this month', async () => {
  const all = await get('/api/shows/rows');
  assert.equal(all.total, 7);
  assert.deepEqual(rowOf(all, 'Continue watching'), [['Glass District', 'S2 E5, 24min left'], ['Night Freight', 'S1 E4 is next']]);
  assert.deepEqual(rowOf(all, 'This week').slice(0, 2).map((/** @type {string[]} */ x) => x[1]), ['S3 E8, today', 'S5 E6, today']);
  assert.ok(rowOf(all, 'This month').some((/** @type {string[]} */ x) => x[0] === 'Desert Vacancy' && /^3 episodes, |^2 episodes, /.test(x[1] ?? '')));
  assert.deepEqual(rowOf(all, 'Added before that').map((/** @type {string[]} */ x) => x[0]), ['Night Freight', 'Twenty Moons']);
});

test('Anime has the anime shows and films, wherever they are, and TV shows leaves its library out', async () => {
  const all = await get('/api/anime/rows');
  assert.equal(all.total, 7);
  assert.deepEqual(rowOf(all, 'Anime movies').map((/** @type {string[]} */ x) => x[0]), ['Desert Vacancy']);
  assert.equal(rowOf(all, 'This week').find((/** @type {string[]} */ x) => x[0] === 'Comet Homeroom')[1], 'Episode 9, today');
  assert.ok(!all.rows.some((/** @type {any} */ r) => r.title === 'Animation'));
  const { items } = await get('/api/anime?sort=name');
  assert.deepEqual(items.filter((/** @type {any} */ i) => !i.series).map((/** @type {any} */ i) => i.title), ['Desert Vacancy']);
  const inn = items.find((/** @type {any} */ i) => i.title === 'Moon Lake Inn');
  assert.deepEqual([inn.rating, inn.facts], ['', ['4 episodes', '2019']]);
  assert.ok(!(await get('/api/shows')).items.some((/** @type {any} */ i) => i.title === 'Moon Lake Inn'));
});

test('a card has the IMDb score, and the full list filters', async () => {
  const [first] = (await get('/api/shows?sort=rated')).items;
  assert.deepEqual([first.title, first.rating, first.facts], ['Glass District', '8.6', ['Mystery', '3 seasons', '2022']]);
  assert.deepEqual((await get('/api/shows?watched=yes')).items.map((/** @type {any} */ i) => i.title), ['Nine Mile Lamp']);
  assert.equal((await get('/api/shows?genre=Crime&count=1')).total, 2);
  assert.equal((await get('/api/shows?person=actor:820')).total, 13);
  assert.deepEqual((await get('/api/shows/filters')).decades, ['2020s', '2010s']);
});

test("a show's page: seasons, episodes, and what to watch next", async () => {
  const p = await get('/api/shows/2001');
  assert.deepEqual(p.facts, ['Mystery', '3 seasons', '2022 to 2024', '4K']);
  assert.deepEqual([p.next.label, p.next.resume, p.seen, p.total, p.trailer], ['Resume S2 E5', true, 12, 26, '0']);
  assert.deepEqual(p.seasons.map((/** @type {any} */ s) => [s.name, s.episodes.length]), [['Season 1', 8], ['Season 2', 10], ['Season 3', 8]]);
  const e = p.seasons[1].episodes[4];
  assert.deepEqual([e.title, e.length, e.watched], ['5. The Window Across', '24min left', false]);
  assert.equal((await fetch(`${base}${e.picture}&w=400&h=225`)).status, 200);
  const anime = await get('/api/shows/2008');
  assert.deepEqual([anime.next.label, anime.facts.at(-1), anime.anime, anime.seasons[0].episodes[0].title], ['Play episode 1', 'Subbed', true, 'Episode 1']);
});

test('playing an episode: its opening, its credits and the next one', async () => {
  const p = await get('/api/shows/2001');
  const v = await get(`/api/episodes/${p.next.id}/play`);
  assert.deepEqual([v.title, v.line, v.resumeMs], ['Glass District', 'S2 E5, The Window Across', 1_620_000]);
  assert.equal(v.creditsMs, 51 * 60_000 - 90_000);
  assert.deepEqual(v.intro, { fromMs: 4000, toMs: 20_000 });
  assert.deepEqual([v.next.title, v.next.line], ['6. Nine Days of Light', 'Season 2, 47min']);
  assert.ok((await get(v.subtitles[0].path)).cues.length > 5);
  const r = await fetch(base + v.path, { headers: { Range: 'bytes=4-7' } });
  assert.deepEqual([r.status, await r.text()], [206, 'ftyp']);
  // The last of a season goes on with the next season, the very last with nothing.
  assert.match((await get(`/api/episodes/${p.seasons[0].episodes.at(-1).id}/play`)).next.line, /^Season 2/);
  assert.equal((await get(`/api/episodes/${p.seasons[2].episodes.at(-1).id}/play`)).next, null);
  assert.equal((await get('/api/shows/2001/play?extra=0')).title, 'Trailer');
});

test('an episode seen to the end counts, and the next one is up', async () => {
  asked.length = 0;
  const { next } = await get('/api/shows/2001');
  await post(`/api/episodes/${next.id}/progress`, { state: 'playing', timeMs: 60_000 });
  assert.match(asked[0] ?? '', new RegExp(`timeline\\?ratingKey=${next.id}.*time=60000`));
  await post(`/api/episodes/${next.id}/progress`, { state: 'stopped', timeMs: 51 * 60_000 * 0.95 });
  assert.equal(asked.filter((a) => a.includes('/:/scrobble')).length, 1);
  const p = await get('/api/shows/2001');
  assert.deepEqual([p.next.label, p.seen], ['Play S2 E6', 13]);
});

test('a season or a whole show is marked as watched', async () => {
  const { seasons } = await get('/api/shows/2006');
  await post('/api/shows/2006/watched', { watched: true, season: seasons[0].id });
  assert.deepEqual([(await get('/api/shows/2006')).seen, (await get('/api/shows/2006')).next.label], [10, 'Play S2 E1']);
  await post('/api/shows/2006/watched', { watched: true });
  assert.equal((await get('/api/shows?genre=Crime')).items.find((/** @type {any} */ i) => i.id === '2006').watched, true);
  assert.equal((await get('/api/shows/2006')).next.label, 'Watch again from S1 E1');
  assert.equal((await post('/api/shows/2006/watched', { watched: true, season: '1' })).status, 404);
});

test('nothing of a library that was not chosen is served', async () => {
  const { next } = await get('/api/shows/2008');
  await post('/api/libraries', { shown: ['1', '2'], anime: [] });
  for (const path of ['/api/shows/2008', `/api/episodes/${next.id}/play`, `/media/episode/${next.id}`, `/pic/${next.id}/still?w=10&h=10`, '/pic/2008/poster?w=10&h=10', '/api/episodes/101/play']) assert.equal((await fetch(base + path)).status, 404, path);
  assert.equal((await get('/api/anime')).total, films.filter((f) => f.Country[0].tag === 'Japan').length);
  await post('/api/libraries', chosen);
});

test('an episode Plex has not looked into: no length, quality, picture or words', async () => {
  const bare = createPretendPlex();
  const show = bare.shows.find((s) => s.title === 'Moon Lake Inn');
  assert.ok(show);
  Object.assign(show, { thumb: undefined, art: undefined, year: undefined, imdb: 0, Role: [] });
  for (const e of show.episodes) Object.assign(e, { duration: undefined, thumb: undefined, summary: '', Marker: undefined, Media: [{ Part: [{ key: e.Media[0].Part[0].key }] }] });
  const data = await mkdtemp(join(tmpdir(), 'mkstream-'));
  await writeFile(join(data, 'plex.json'), JSON.stringify({ url: await open(bare.server), token: TOKEN }));
  const other = createApp({ version: '1', sampleDir: data, dataDir: data, pictures: join(data, 'pictures') });
  const at = await open(other);
  const ask = async (/** @type {string} */ path, /** @type {object | undefined} */ body = undefined) => fetch(at + path, body && { method: 'POST', body: JSON.stringify(body) });
  try {
    await ask('/api/libraries', chosen);
    const page = await (await ask(`/api/shows/${show.ratingKey}`)).json();
    const [first] = page.seasons[0].episodes;
    assert.deepEqual([first.length, first.picture, page.poster, page.art], ['', '', '', '']);
    assert.doesNotMatch(JSON.stringify(page), /NaN|undefined|null min/);
    const video = await (await ask(`/api/episodes/${first.id}/play`)).json();
    assert.deepEqual([video.durationMs, video.subtitles], [0, []]);
    // The TV's own player says how long it is, so it is marked watched all the same.
    await ask(`/api/episodes/${first.id}/progress`, { state: 'playing', timeMs: 95_000, lengthMs: 100_000 });
    assert.equal((await (await ask(`/api/shows/${show.ratingKey}`)).json()).seasons[0].episodes[0].watched, true);
  } finally {
    other.close();
    bare.server.close();
    await rm(data, { recursive: true });
  }
});

test('what is next, and words', () => {
  const e = (/** @type {number} */ s, /** @type {number} */ n, more = {}) => ({ parentIndex: s, index: n, ...more });
  assert.equal(nextUp([]), undefined);
  assert.equal(nextUp([e(1, 1), e(0, 1)])?.parentIndex, 1);
  // Going back to an old episode goes on from there, past those already seen.
  assert.deepEqual(nextUp([e(1, 1, { viewCount: 1, lastViewedAt: 9 }), e(1, 2, { viewCount: 1, lastViewedAt: 5 }), e(1, 3)]), e(1, 3));
  // One skipped earlier comes back only when nothing after is left.
  assert.deepEqual(nextUp([e(1, 1), e(1, 2, { viewCount: 1, lastViewedAt: 5 })]), e(1, 1));
  assert.equal(creditsAt({ duration: 100, Marker: [{ type: 'credits', startTimeOffset: 10 }] }), 0);
  assert.equal(voicesText({ Part: [{ Stream: [{ streamType: 2, languageCode: 'jpn' }, { streamType: 2, languageCode: 'eng' }, { streamType: 3 }] }] }), 'Subbed and dubbed');
  const noon = new Date(2026, 11, 28, 12).getTime();
  const at = (/** @type {number} */ day) => new Date(2026, 11, day, 23).getTime() / 1000;
  assert.deepEqual([at(27), at(25), at(12)].map((t) => agoText(t, noon)), ['yesterday', 'Friday', '12 Dec']);
});
