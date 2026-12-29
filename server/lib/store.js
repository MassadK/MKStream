// Small settings files in the data folder. They hold what the owner chose and signed in with, so they stay on this PC.
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

/**
 * One JSON file, read once and written whole. A damaged or missing file counts as empty.
 * @template {object} T @param {string} file @param {T} empty
 */
export function createStore(file, empty) {
  /** @type {Promise<T> | undefined} */
  let value;
  let writing = Promise.resolve();
  const read = () => (value ??= readFile(file, 'utf8').then((t) => ({ ...empty, ...JSON.parse(t.replace(/^\uFEFF/, '')) }), () => ({ ...empty })).catch(() => ({ ...empty })));
  return {
    read,
    /**
     * Changes some of it. Writes follow each other, and the file is swapped in whole.
     * @param {Partial<T> | ((now: T) => Partial<T>)} part what changes, or how to work it out from what is there: two changes at once both count then
     */
    async change(part) {
      const changed = read().then((now) => ({ ...now, ...(typeof part === 'function' ? part(now) : part) }));
      value = changed;
      const next = await changed;
      writing = writing.catch(() => {}).then(async () => {
        await mkdir(dirname(file), { recursive: true });
        await writeFile(`${file}.part`, JSON.stringify(next, null, 2));
        await rename(`${file}.part`, file);
      });
      await writing;
      return next;
    },
  };
}
