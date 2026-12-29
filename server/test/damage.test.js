import assert from 'node:assert/strict';
import { mkdtemp, open, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { damaged, markMissing } from '../lib/damage.js';
import { bestMedia, needsPc } from '../lib/versions.js';

const opened = (/** @type {Buffer} */ bytes) => async () => ({
  stat: async () => ({ size: bytes.length }),
  read: async (/** @type {Buffer} */ into, /** @type {number} */ offset, /** @type {number} */ length, /** @type {number} */ at) => ({ bytesRead: bytes.copy(into, offset, at, at + length) }),
  close: async () => {},
});

test('a file that never arrived whole is seen', async () => {
  const whole = Buffer.alloc(200_000, 7);
  assert.equal(await damaged(opened(whole)), false);
  assert.equal(await damaged(opened(Buffer.from([0, 0]))), true);
  assert.equal(await damaged(opened(Buffer.alloc(200_000))), true);
  assert.equal(await damaged(opened(Buffer.concat([whole.subarray(0, 120_000), Buffer.alloc(80_000)]))), true);
});

test('a whole file goes before a sharper one still being downloaded, and that stays so while it plays', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'mks-damage-'));
  const [whole, coming] = [join(dir, 'whole.mkv'), join(dir, 'coming.mkv')];
  await writeFile(whole, Buffer.alloc(1_000_000, 7));
  const handle = await open(coming, 'w');
  await handle.truncate(1_000_000);
  await handle.close();
  const item = () => ({ Media: [{ id: 1, videoResolution: '4k', Part: [{ file: coming }] }, { id: 2, videoResolution: '1080', Part: [{ file: whole }] }, { id: 3, videoResolution: '720', Part: [{ file: join(dir, 'gone.mkv') }] }] });
  const plex = /** @type {any} */ ({ ownFiles: true });
  const [first, later, anew, away] = [item(), item(), item(), item()];
  await markMissing(plex, first);
  assert.deepEqual([first.Media.map((/** @type {any} */ m) => m.missing), bestMedia(first)?.id], [[true, false, false], 2]);
  await writeFile(coming, Buffer.alloc(1_000_000, 7));
  await markMissing(plex, later, first);
  assert.equal(bestMedia(later)?.id, 2);
  await markMissing(plex, anew);
  assert.equal(bestMedia(anew)?.id, 1);
  await markMissing(/** @type {any} */ ({ ownFiles: false }), away);
  assert.equal(bestMedia(away)?.id, 1);
  await rm(dir, { recursive: true });
});

test('a file Plex can read, though not whole, goes before one it knows nothing of', () => {
  const known = { id: 1, videoResolution: '720', missing: true, Part: [{ Stream: [{ streamType: 1, codec: 'h264' }] }] };
  assert.equal(bestMedia({ Media: [{ id: 2, videoResolution: '1080', missing: false, Part: [{}] }, known] })?.id, 1);
});

test('H.264 above the level the TV takes is converted, like 10 bit', () => {
  const file = (/** @type {Record<string, any>} */ picture) => ({ Part: [{ Stream: [{ streamType: 1, codec: 'h264', bitDepth: 8, ...picture }] }] });
  assert.deepEqual([{ level: 51 }, { level: 60 }, { bitDepth: 10 }, { codec: 'av1', level: 60 }].map((p) => needsPc(file(p))), [false, true, true, false]);
});
