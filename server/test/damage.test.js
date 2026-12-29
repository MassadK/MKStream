import assert from 'node:assert/strict';
import { test } from 'node:test';
import { damaged } from '../lib/damage.js';
import { needsPc } from '../lib/versions.js';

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

test('H.264 above the level the TV takes is converted, like 10 bit', () => {
  const file = (/** @type {Record<string, any>} */ picture) => ({ Part: [{ Stream: [{ streamType: 1, codec: 'h264', bitDepth: 8, ...picture }] }] });
  assert.deepEqual([{ level: 51 }, { level: 60 }, { bitDepth: 10 }, { codec: 'av1', level: 60 }].map((p) => needsPc(file(p))), [false, true, true, false]);
});
