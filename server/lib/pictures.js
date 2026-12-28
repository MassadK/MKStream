// Posters, artwork, logos and faces at the exact size the TV asks for: made by Plex once, then kept.
import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, rename, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const CAP_BYTES = 2 * 1024 ** 3;
/** A TV has little room, and MKStream shares it with every other app. */
const TV_CAP_BYTES = 50 * 1024 ** 2;
const PRUNE_EVERY = 500;
const MAX_SIDE = 2000;
const DAY_MS = 24 * 3600_000;

/** On Windows the user's own app folder (the system drive, usually the fastest), else the data folder. @param {string} dataDir */
export const picturesDir = (dataDir) =>
  process.platform === 'win32' && process.env.LOCALAPPDATA ? join(process.env.LOCALAPPDATA, 'MKStream', 'pictures') : join(dataDir, 'pictures');

/** @param {{ plex: import('./plex.js').Plex, dir: string, of?: string, onTv?: boolean, capBytes?: number }} options of: which server's, as two may name theirs alike */
export function createPictures({ plex, dir, of = '', onTv = false, capBytes = onTv ? TV_CAP_BYTES : CAP_BYTES }) {
  /** @type {Map<string, Promise<Buffer>>} */
  const making = new Map();
  let made = 0;

  /** The pictures used longest ago go once the folder is over its size. */
  async function prune() {
    const files = await Promise.all(
      (await readdir(dir).catch(() => [])).map(async (name) => {
        const s = await stat(join(dir, name)).catch(() => null);
        return { name, size: s?.size ?? 0, at: s?.mtimeMs ?? 0 };
      }),
    );
    let total = files.reduce((n, f) => n + f.size, 0);
    for (const f of files.sort((a, b) => a.at - b.at)) {
      if (total <= capBytes) break;
      await rm(join(dir, f.name), { force: true }).catch(() => {});
      total -= f.size;
    }
  }

  /** @param {string} source @param {number} w @param {number} h @param {boolean} logo @param {string} file */
  async function make(source, w, h, logo, file) {
    // A logo keeps its see-through background and fits inside the size; everything else covers it.
    const shape = logo ? { minSize: 0, upscale: 0, format: 'png' } : { minSize: 1, upscale: 1, format: 'jpeg', quality: 88 };
    const bytes = await plex.bytes('/photo/:/transcode', { url: source, width: w, height: h, ...shape });
    // A full drive: the picture is shown all the same.
    await mkdir(dir, { recursive: true })
      .then(() => writeFile(`${file}.part`, bytes))
      .then(() => rename(`${file}.part`, file))
      .catch(() => {});
    if (made++ % (onTv ? PRUNE_EVERY / 5 : PRUNE_EVERY) === 0) void prune();
    return bytes;
  }

  /**
   * @param {string} source where Plex has it @param {URLSearchParams} size @param {{ logo?: boolean }} [options]
   * @returns {Promise<Buffer>}
   */
  return async function picture(source, size, { logo = false } = {}) {
    const side = (/** @type {string} */ name) => Math.min(MAX_SIDE, Math.max(1, Math.round(Number(size.get(name)) || 0)));
    const [w, h] = [side('w'), side('h')];
    const key = createHash('sha1').update(`${of && `${of}|`}${source}|${w}x${h}|${logo}`).digest('hex');
    const file = join(dir, key);
    const kept = await readFile(file).catch(() => null);
    if (kept?.length) {
      const s = await stat(file).catch(() => null);
      if (s && Date.now() - s.mtimeMs > DAY_MS) void utimes(file, new Date(), new Date()).catch(() => {});
      return kept;
    }
    const running = making.get(key) ?? make(source, w, h, logo, file).finally(() => making.delete(key));
    making.set(key, running);
    return running;
  };
}
