import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createApp } from '../app.js';
import { parseRange } from '../lib/media.js';
import { subtitleLabel } from '../lib/test-video.js';
import { createTv, serviceMenuCommand } from '../lib/tv.js';

const sampleDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'sample');
let dataDir = '';
let base = '';
/** @type {import('node:http').Server} */
let server;

before(async () => {
  dataDir = await mkdtemp(join(tmpdir(), 'mkstream-'));
  server = createApp({ version: '1.2.3', sampleDir, dataDir }).listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${/** @type {import('node:net').AddressInfo} */ (server.address()).port}`;
});
after(async () => {
  server.close();
  await rm(dataDir, { recursive: true });
});

test('the TV finds the PC by its answer', async () => {
  assert.deepEqual(await (await fetch(`${base}/api/ping`)).json(), { app: 'mkstream', version: '1.2.3' });
});

test('the sample is described, its picture and both subtitles are there', async () => {
  const v = await (await fetch(`${base}/api/test-video`)).json();
  assert.ok(v.title && v.durationMs > 0);
  assert.deepEqual(v.subtitles.map((/** @type {{ label: string }} */ s) => s.label), ['Arabic', 'English']);
  assert.equal((await fetch(base + v.art)).headers.get('content-type'), 'image/jpeg');
  for (const s of v.subtitles) assert.ok((await (await fetch(`${base}/api/subtitles/${s.id}`)).json()).cues.length > 5);
  assert.equal((await fetch(`${base}/api/subtitles/9`)).status, 404);
});

test('the video is sent in the pieces asked for', async () => {
  const r = await fetch(`${base}/media/test-video`, { headers: { Range: 'bytes=4-7' } });
  assert.equal(r.status, 206);
  assert.equal(await r.text(), 'ftyp');
  assert.equal((await fetch(`${base}/media/test-video`, { headers: { Range: 'bytes=999999999-' } })).status, 416);
});

test('ranges', () => {
  assert.equal(parseRange(undefined, 100), null);
  assert.deepEqual(parseRange('bytes=10-', 100), { start: 10, end: 99 });
  assert.deepEqual(parseRange('bytes=10-500', 100), { start: 10, end: 99 });
  assert.deepEqual(parseRange('bytes=-10', 100), { start: 90, end: 99 });
  assert.equal(parseRange('bytes=100-', 100), 'bad');
});

test('your own video in data/test-video takes the place of the sample', async () => {
  const own = join(dataDir, 'test-video');
  await mkdir(own, { recursive: true });
  await writeFile(join(own, 'My film.mkv'), 'film');
  await writeFile(join(own, 'My film.ara.srt'), '1\n00:00:01,000 --> 00:00:02,000\nنعم\n');
  const v = await (await fetch(`${base}/api/test-video`)).json();
  assert.equal(v.title, 'My film');
  assert.deepEqual(v.subtitles, [{ id: '0', label: 'Arabic' }]);
  assert.equal(await (await fetch(`${base}/media/test-video`)).text(), 'film');
  await rm(own, { recursive: true });
});

test("a subtitle's language comes from its file name", () => {
  assert.equal(subtitleLabel('the.show.s01e02.ara.full.srt'), 'Arabic');
  assert.equal(subtitleLabel('film.EN.srt'), 'English');
  assert.equal(subtitleLabel('film.srt'), 'film');
});

test("the TV's log and pictures are kept, a picture's name can't leave the folder", async () => {
  await fetch(`${base}/api/tv/report`, { method: 'POST', body: '{"kind":"log"}\n' });
  const [file = ''] = await readdir(join(dataDir, 'logs'));
  assert.equal(await readFile(join(dataDir, 'logs', file), 'utf8'), '{"kind":"log"}\n');
  assert.equal((await fetch(`${base}/api/tv/shot?name=../x.png`, { method: 'POST', body: 'x' })).status, 400);
  assert.equal((await fetch(`${base}/api/tv/shot?name=tv-1.png`, { method: 'POST', body: 'x' })).status, 200);
});

test('the service menu: only the two known ones, and plain words when it fails', async () => {
  const ask = (/** @type {string} */ menu) => fetch(`${base}/api/tv/service-menu`, { method: 'POST', body: JSON.stringify({ menu }) });
  assert.equal((await ask("x'; reboot; '")).status, 400);
  const r = await ask('inStart');
  assert.equal(r.status, 502);
  assert.match((await r.json()).error, /setup\.cmd/);
});

test('the service menu command reaches the TV as written on the cheat sheet', async () => {
  assert.equal(
    serviceMenuCommand('ezAdjust'),
    `luna-send -n 1 luna://com.webos.applicationManager/launch '{"id":"com.webos.app.factorywin","params":{"id":"executeFactory","irKey":"ezAdjust"}}'`,
  );
  const settingsFile = join(dataDir, 'tv.json');
  await writeFile(settingsFile, '\uFEFF{"address":"tv.test","key":"k"}');
  /** @type {string[]} */
  let asked = [];
  const answer = (/** @type {number | null} */ code, /** @type {string} */ out) =>
    createTv({ settingsFile, runCommand: async (_c, args) => ((asked = args), { code, out }) }).openServiceMenu('inStart');
  assert.deepEqual(await answer(0, '{"returnValue":true}'), { ok: true });
  assert.ok(asked.includes('root@tv.test'));
  assert.equal((await answer(0, '{"returnValue":false,"errorText":"no"}')).ok, false);
  assert.equal((await answer(255, 'timed out')).ok, false);
});
