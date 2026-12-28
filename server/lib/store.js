// Small settings files in the data folder. They hold what the owner chose and signed in with, so they stay at home.
import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

/**
 * One JSON file, written whole, and read again when something else changed it. A damaged or missing file counts as empty.
 * @template {object} T @param {string} file @param {T} empty
 */
export function createStore(file, empty) {
  /** @type {Promise<T> | undefined} */
  let value;
  let writing = Promise.resolve();
  let waiting = 0;
  let seen = 0;
  const changed = async () => (await stat(file).catch(() => null))?.mtimeMs ?? 0;
  const load = () => (value ??= readFile(file, 'utf8').then((t) => ({ ...empty, ...JSON.parse(t.replace(/^\uFEFF/, '')) }), () => ({ ...empty })).catch(() => ({ ...empty })));
  async function read() {
    // While this program writes, what it holds is newer than the file.
    if (!waiting) {
      const at = await changed();
      if (!waiting && at !== seen) [seen, value] = [at, undefined];
    }
    return load();
  }
  return {
    read,
    /** Changes some of it. Writes follow each other, and the file is swapped in whole. @param {Partial<T>} part */
    async change(part) {
      await read();
      waiting++;
      try {
        const mine = (value = load().then((v) => ({ ...v, ...part })));
        const next = await mine;
        writing = writing.catch(() => {}).then(async () => {
          await mkdir(dirname(file), { recursive: true });
          await writeFile(`${file}.part`, JSON.stringify(next, null, 2));
          await rename(`${file}.part`, file);
          seen = await changed();
        });
        await writing;
        return next;
      } finally {
        waiting--;
      }
    },
  };
}
