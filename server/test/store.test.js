import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createStore } from '../lib/store.js';
import { createSwitches } from '../lib/switches.js';

test('changes made at the same moment all count, in memory and in the file', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'mkstream-'));
  t.after(() => rm(dir, { recursive: true }));
  const file = join(dir, 'x.json');
  const store = createStore(file, { a: 0, b: 0, list: /** @type {number[]} */ ([]) });
  await Promise.all([store.change({ a: 1 }), store.change({ b: 2 }), ...[1, 2, 3].map((n) => store.change((now) => ({ list: [...now.list, n] })))]);
  assert.deepEqual(await store.read(), { a: 1, b: 2, list: [1, 2, 3] });
  assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), await store.read());

  const switches = createSwitches(join(dir, 'switches.json'));
  await Promise.all([switches.set('1', 'trueHd', true), switches.set('2', 'trueHd', true), switches.speak('1', 'Japanese'), switches.speak('2', 'English')]);
  assert.deepEqual([await switches.of('1'), await switches.of('2')], [{ trueHd: true, dolbyVision: false, language: 'Japanese' }, { trueHd: true, dolbyVision: false, language: 'English' }]);
});
