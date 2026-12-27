// What the app on the TV reports: its log lines, and pictures of the screen (the yellow button). Kept on this PC only.
import { appendFile, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

/** @param {string} dir */
export function createTvLog(dir) {
  return {
    /** JSON lines from the app, one file a day. @param {Buffer} lines @param {Date} [now] */
    async add(lines, now = new Date()) {
      await mkdir(dir, { recursive: true });
      await appendFile(join(dir, `tv-${now.toISOString().slice(0, 10)}.jsonl`), lines);
    },
    /** @param {string} name @param {Buffer} png */
    async picture(name, png) {
      if (!/^[\w-]{1,60}\.png$/.test(name)) throw Object.assign(new Error('bad name'), { status: 400 });
      await mkdir(dir, { recursive: true });
      await writeFile(join(dir, name), png);
    },
  };
}
