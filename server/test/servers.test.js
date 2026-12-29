import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { createApp } from '../app.js';
import { createPlex } from '../lib/plex.js';
import { TOKEN, createPretendPlex } from '../tools/pretend-plex.js';

const near = createPretendPlex();
const other = createPretendPlex({ movies: 5, id: 'second', skip: 10 });
/** Something else that answers at an address of the second server. */
const stranger = createServer((req, res) => {
  told.push(String(req.headers['x-plex-token'] ?? ''));
  res.end(JSON.stringify({ MediaContainer: { machineIdentifier: 'somebody-else' } }));
});
/** @type {string[]} */
const told = [];
let dir = '';
let base = '';
let otherPort = 0;
/** What plex.tv lists; null: it can't be reached. @type {object[] | null} */
let listed = null;
/** @type {import('node:http').Server} */
let app;
/** What was to be upscaled. @type {import('../lib/upscale.js').Video[]} */
const upscaled = [];
const upscale = /** @type {import('../lib/upscale.js').Upscale} */ ({ on: async () => false, set: async () => {}, prepare: async (video) => (upscaled.push(video), { from: 0, fromMs: 0, begin: 'list' }), piece: async () => null, stop() {}, close() {} });

/** @param {import('node:http').Server} s */
const open = async (s) => {
  await new Promise((resolve) => s.listen(0, '127.0.0.1', () => resolve(undefined)));
  return `http://127.0.0.1:${/** @type {import('node:net').AddressInfo} */ (s.address()).port}`;
};
const port = (/** @type {string} */ url) => Number(new URL(url).port);
/** @param {string} path */
const get = async (path) => (await fetch(base + path)).json();
/** @param {string} path @param {object} body */
const post = (path, body) => fetch(base + path, { method: 'POST', body: JSON.stringify(body) });
const menu = async () => (await get('/api/servers')).servers.map((/** @type {any} */ s) => [s.name, s.chosen, s.up]);
const at = (/** @type {number} */ p, more = {}) => ({ uri: `https://home.test:${p}`, address: '127.0.0.1', port: p, local: true, relay: false, ...more });

const start = () => {
  const fetchPlex = /** @type {typeof fetch} */ (async (to, init) => {
    if (String(to).startsWith('https://plex.tv/')) {
      if (!listed) throw new Error('offline');
      return Response.json(listed);
    }
    if (String(to).startsWith('https://')) throw new Error('that name leads nowhere');
    return fetch(to, init);
  });
  return createApp({ version: '1', sampleDir: dir, dataDir: dir, pictures: join(dir, 'pictures'), upscale, plex: createPlex({ file: join(dir, 'plex.json'), version: '1', fetchPlex }) });
};

before(async () => {
  dir = await mkdtemp(join(tmpdir(), 'mkstream-'));
  await writeFile(join(dir, 'plex.json'), JSON.stringify({ url: await open(near.server), token: TOKEN }));
  const strange = await open(stranger);
  otherPort = port(await open(other.server));
  const server = { provides: 'server', owned: true, accessToken: TOKEN, presence: true };
  listed = [
    { ...server, name: 'The other one', clientIdentifier: 'second', connections: [at(port(strange)), at(otherPort)] },
    { ...server, name: 'Upstairs', clientIdentifier: 'pretend-1', connections: [] },
    { ...server, name: 'A phone', provides: 'client,player', clientIdentifier: 'phone', connections: [] },
  ];
  app = start();
  base = await open(app);
  await post('/api/libraries', { shown: ['1', '3'], anime: ['3'] });
});
after(async () => {
  app.close();
  for (const s of [near.server, other.server, stranger]) s.close();
  await rm(dir, { recursive: true });
});

test('the menu has the server on this PC first, then the others of the account', async () => {
  assert.deepEqual(await menu(), [['Upstairs', true, true], ['The other one', false, true]]);
  assert.ok(!JSON.stringify(await get('/api/servers')).includes(TOKEN));
  assert.equal((await post('/api/servers', { id: 'nobody' })).status, 404);
});

test('the other one starts with no libraries chosen, and everything is then about it', async () => {
  const first = await get('/api/movies/101');
  assert.equal((await post('/api/servers', { id: 'second' })).status, 200);
  assert.deepEqual(await get('/api/status'), { signedIn: true, chosen: false });
  assert.equal((await get('/api/movies')).total, 0);
  await post('/api/libraries', { shown: ['1'], anime: [] });
  assert.equal((await get('/api/movies')).total, 5);
  const second = await get('/api/movies/101');
  assert.notEqual(second.title, first.title);
  assert.deepEqual(await menu(), [['Upstairs', false, true], ['The other one', true, true]]);
  assert.ok(told.length && told.every((t) => t === ''), 'a stranger at one of its addresses never gets the sign-in');
});

test('what is watched and chosen on one stays on that one, though their titles have the same numbers', async () => {
  near.asked.length = other.asked.length = 0;
  await post('/api/movies/104/anime', { anime: true });
  await post('/api/movies/104/progress', { state: 'playing', timeMs: 60_000 });
  assert.equal((await get('/api/movies/104')).anime, true);
  assert.equal(other.asked.length, 1);
  await post('/api/servers', { id: 'home' });
  assert.equal((await get('/api/movies')).total, 18);
  assert.equal((await get('/api/movies/104')).anime, false);
  assert.deepEqual(near.asked, []);
});

test('a file that is not on this PC is read from its server, and only what needs the PC is left out', async () => {
  await post('/api/servers', { id: 'second' });
  const v = await get('/api/movies/104/play');
  // The PC can upscale it all the same: it reads it from there.
  assert.equal((await post(v.upscale.ask, { on: true })).status, 200);
  const [video] = upscaled;
  assert.equal(video?.id, 'second/104');
  const way = createServer((req, res) => typeof video?.file === 'function' && video.file(req, res));
  const part = await fetch(await open(way), { headers: { Range: 'bytes=4-7' } });
  assert.deepEqual([part.status, await part.text()], [206, 'ftyp']);
  way.close();
  await post('/api/movies/103/dolbyVision', { on: true });
  const { dolbyVision } = await get('/api/movies/103');
  assert.deepEqual([dolbyVision.on, /isn't on this PC/.test(dolbyVision.why)], [false, true]);
  assert.equal((await get('/api/movies/103/play')).path, '/media/movie/103');
  assert.equal((await fetch(`${base}/media/movie/103/vision.mp4`)).status, 404);
  const r = await fetch(base + v.path, { headers: { Range: 'bytes=4-7' } });
  assert.deepEqual([r.status, await r.text()], [206, 'ftyp']);
  const sample = await readFile(new URL('../sample/sample.mp4', import.meta.url));
  const line = createPlex({ file: join(dir, 'plex.json'), version: '1' }).line({ name: 'x', where: async () => ({ url: `http://127.0.0.1:${otherPort}`, token: TOKEN }) });
  const file = await line.file({ key: '/library/parts/104/1/file.mp4', file: '/not/here.mp4', size: sample.length })();
  const into = Buffer.alloc(10);
  assert.deepEqual([(await file.stat()).size, (await file.read(into, 2, 8, 100)).bytesRead], [sample.length, 8]);
  assert.deepEqual(into.subarray(2), sample.subarray(100, 108));
});

test('the survey sorts the videos of every server by how they would be sent, without starting or naming any', async () => {
  other.asked.length = near.asked.length = 0;
  let found = await get('/survey');
  for (let i = 0; found.running !== false && i < 200; i++) {
    await new Promise((resolve) => setTimeout(resolve, 50));
    found = await get('/survey');
  }
  assert.deepEqual([found.running, found.problems], [false, {}]);
  const many = (/** @type {number} */ n, /** @type {RegExp} */ way) => found.groups.filter((/** @type {any} */ g) => g.server === n && way.test(g.way)).reduce((/** @type {number} */ sum, /** @type {any} */ g) => sum + g.many, 0);
  assert.equal(found.looked, many(0, /./) + many(1, /./));
  assert.ok(many(0, /by this PC/) > 0 && many(0, /^as it is/) > many(0, /by this PC/));
  const [tenBit] = found.groups.filter((/** @type {any} */ g) => /by this PC/.test(g.way));
  assert.match(tenBit.picture, /h264, high 10, 10 bit/);
  assert.equal(tenBit.plex.plex.streams[1].codec, 'eac3');
  assert.ok(!/Cloud|Harbor|token|\\\\/i.test(JSON.stringify(found)));
  assert.ok([...other.asked, ...near.asked].every((a) => a.includes('/decision?')), 'nothing is started or changed');
});

test('the choice is kept, also when plex.tv is away; a server that is gone or off can be left', async () => {
  const was = listed;
  listed = null;
  app.close();
  app = start();
  base = await open(app);
  assert.deepEqual(await menu(), [['Upstairs', false, true], ['The other one', true, true]]);
  assert.equal((await get('/api/movies')).total, 5);
  other.server.close();
  other.server.closeAllConnections();
  assert.equal((await fetch(`${base}/api/movies/102`)).status, 503);
  assert.deepEqual((await menu())[1], ['The other one', true, false]);
  await post('/api/servers', { id: 'home' });
  assert.equal((await get('/api/movies')).total, 18);
  listed = was;
});
