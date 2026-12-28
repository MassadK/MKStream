import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { createApp } from '../app.js';
import { createPc } from '../lib/pc.js';
import { createPlex } from '../lib/plex.js';
import { seal, unseal } from '../lib/share.js';
import { TOKEN, createPretendPlex } from '../tools/pretend-plex.js';

/** Plex on the PC, and the one that is always on. */
const onPc = createPretendPlex();
const always = createPretendPlex({ movies: 5, id: 'second', skip: 10 });
const KEY = 'only on the TV and the PC';
let dir = '';
/** @type {object[]} */
let listed = [];
/** @type {import('node:http').Server[]} */
const running = [];
/** @type {import('node:http').Server} */
let pc;
let pcAt = '';

/** @param {import('node:http').Server} s */
const open = async (s) => {
  running.push(s);
  await new Promise((resolve) => s.listen(0, '127.0.0.1', () => resolve(undefined)));
  return `http://127.0.0.1:${/** @type {import('node:net').AddressInfo} */ (s.address()).port}`;
};
const portOf = (/** @type {string} */ url) => Number(new URL(url).port);
/** @param {import('node:http').Server} s */
const shut = (s) => new Promise((resolve) => (s.close(resolve), s.closeAllConnections()));
const get = async (/** @type {string} */ url) => (await fetch(url)).json();
const post = (/** @type {string} */ url, /** @type {object} */ body) => fetch(url, { method: 'POST', body: JSON.stringify(body) });
const fetchPlex = /** @type {typeof fetch} */ (async (to, init) => {
  if (String(to).startsWith('https://plex.tv/')) return Response.json(listed);
  if (String(to).startsWith('https://')) throw new Error('that name leads nowhere');
  return fetch(to, init);
});

/** The helper as it starts on the TV. @param {string} name its data folder @param {string} [key] */
async function startTv(name, key = KEY) {
  const dataDir = join(dir, name);
  await mkdir(dataDir, { recursive: true });
  const settingsFile = join(dir, `${name}.server.json`);
  await writeFile(settingsFile, JSON.stringify({ host: '127.0.0.1', port: portOf(pcAt), key }));
  const line = createPc({ settingsFile, dataDir });
  await line.up();
  return open(createApp({ version: '1', sampleDir: dir, dataDir, pictures: join(dataDir, 'pictures'), pc: line, plex: createPlex({ file: join(dataDir, 'plex.json'), version: '1', onTv: true, fetchPlex }) }));
}

before(async () => {
  dir = await mkdtemp(join(tmpdir(), 'mkstream-'));
  const dataDir = join(dir, 'pc');
  await mkdir(dataDir);
  const plexAt = await open(onPc.server);
  await writeFile(join(dataDir, 'plex.json'), JSON.stringify({ url: plexAt, token: TOKEN }));
  await writeFile(join(dataDir, 'tv-key.txt'), `${KEY}\n`);
  const at = (/** @type {string} */ url) => [{ uri: 'https://home.test', address: '127.0.0.1', port: portOf(url), local: true, relay: false }];
  const server = { provides: 'server', owned: true, accessToken: TOKEN };
  listed = [
    { ...server, name: 'Study', clientIdentifier: 'pretend-1', connections: at(plexAt) },
    { ...server, name: 'Always on', clientIdentifier: 'second', connections: at(await open(always.server)) },
  ];
  pc = createApp({ version: '1', sampleDir: dir, dataDir, pictures: join(dataDir, 'pictures'), plex: createPlex({ file: join(dataDir, 'plex.json'), version: '1', fetchPlex }) });
  pcAt = await open(pc);
  await get(`${pcAt}/api/servers`);
  await post(`${pcAt}/api/libraries`, { shown: ['1', '3'], anime: ['3'] });
  await post(`${pcAt}/api/servers`, { id: 'second' });
  await post(`${pcAt}/api/libraries`, { shown: ['1'], anime: [] });
});
after(async () => {
  for (const s of running) if (s.listening) await shut(s);
  await rm(dir, { recursive: true });
});

test('what the PC hands over is sealed, and only with a key', async () => {
  const { sealed } = await get(`${pcAt}/api/share`);
  assert.ok(!Buffer.from(sealed, 'base64').toString('latin1').includes(TOKEN));
  assert.ok(unseal(sealed, KEY)['plex.json']?.includes(TOKEN));
  assert.throws(() => unseal(sealed, 'another'));
  assert.deepEqual(unseal(seal({ a: 'b' }, 'k'), 'k'), { a: 'b' });
  const other = await startTv('stranger', 'another');
  assert.deepEqual((await get(`${other}/api/servers`)).servers, []);
  assert.equal((await fetch(`${other}/api/share`)).status, 404);
});

test("with the PC on, the PC's titles come from the PC and the rest from the TV itself", async () => {
  const tv = await startTv('tv');
  // The PC has the other one open; the TV starts on the PC's.
  assert.deepEqual((await get(`${tv}/api/servers`)).servers, [
    { id: 'home', name: 'Study', chosen: true, up: true },
    { id: 'second', name: 'Always on', chosen: false, up: true },
  ]);
  assert.equal((await get(`${tv}/api/movies`)).total, 18);
  const { path } = await get(`${tv}/api/movies/104/play`);
  assert.equal(path, `${pcAt}/home/media/movie/104`);
  const r = await fetch(path, { headers: { Range: 'bytes=4-7' } });
  assert.deepEqual([r.status, await r.text()], [206, 'ftyp']);
  assert.equal((await post(`${tv}/api/movies/104/progress`, { state: 'playing', timeMs: 60_000 })).status, 200);
  assert.equal(onPc.asked.length, 1);

  await post(`${tv}/api/servers`, { id: 'second' });
  assert.deepEqual(await get(`${tv}/api/status`), { signedIn: true, chosen: true });
  assert.equal((await get(`${tv}/api/movies`)).total, 5);
  assert.equal((await get(`${tv}/api/movies/104/play`)).path, '/media/movie/104');
  await post(`${tv}/api/servers`, { id: 'home' });
});

test('a choice made on the PC reaches the TV, and one made on the TV stays until then', async () => {
  const tv = await startTv('choices');
  const color = async () => (await get(`${tv}/api/subtitle-look`)).color;
  await post(`${pcAt}/api/subtitle-look`, { color: '#112233' });
  const again = createPc({ settingsFile: join(dir, 'choices.server.json'), dataDir: join(dir, 'choices') });
  await again.up();
  assert.equal(await color(), '#112233');
  await post(`${tv}/api/subtitle-look`, { color: '#445566' });
  await again.take();
  assert.equal(await color(), '#445566');
  await post(`${tv}/api/servers`, { id: 'second' });
  await again.take();
  assert.equal(JSON.parse(await readFile(join(dir, 'choices', 'servers.json'), 'utf8')).chosen, 'second');
});

test('the PC goes off while the TV is on: its Plex is asked straight away if it is still there', async () => {
  const tv = await startTv('tv');
  assert.equal((await get(`${tv}/api/movies`)).total, 18);
  await shut(pc);
  assert.equal((await get(`${tv}/api/movies`)).total, 18);
  assert.equal((await get(`${tv}/api/movies/104/play`)).path, '/media/movie/104');
  assert.equal((await post(`${tv}/api/movies/104/watched`, { watched: true })).status, 200);
});

test('with the PC off, the TV opens on the server that is on and plays from it', async () => {
  await shut(onPc.server);
  const tv = await startTv('tv');
  assert.deepEqual(await get(`${tv}/api/status`), { signedIn: true, chosen: true });
  assert.equal((await get(`${tv}/api/movies`)).total, 5);
  assert.deepEqual((await get(`${tv}/api/servers`)).servers.map((/** @type {any} */ s) => [s.name, s.chosen, s.up]), [['Study', false, false], ['Always on', true, true]]);
  await post(`${tv}/api/movies/104/anime`, { anime: true });
  const { path, upscale } = await get(`${tv}/api/movies/104/play`);
  assert.equal(upscale, null);
  const r = await fetch(tv + path, { headers: { Range: 'bytes=4-7' } });
  assert.deepEqual([r.status, await r.text()], [206, 'ftyp']);
  assert.equal((await post(`${tv}/api/tv/service-menu`, { menu: 'inStart' })).status, 502);
  // Only for now: the choice itself is kept.
  assert.equal(JSON.parse(await readFile(join(dir, 'tv', 'servers.json'), 'utf8')).chosen, 'home');
});
