// What the owner chose on the PC, handed to the helper on the TV so that nothing has to be set up twice: the sign-in, the
// subtitle sites' keys, the libraries and the switches. It is sealed with a key that only update.cmd and start.cmd put on
// the TV, because anything on the home network can ask the PC for it.
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { mkdir, readFile, readdir, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

/** @typedef {Record<string, string>} Files what is in each, by its place in the data folder */

/** Of the server on the PC and of the whole app. */
const SHARED = ['plex.json', 'subtitle-sites.json', 'subtitle-look.json', 'servers.json'];
/** Of every server, in a folder of its own for each but the one on the PC. */
const OF_SERVER = ['libraries.json', 'anime.json', 'switches.json', 'ratings.json'];
const NAME = /^(servers\/[\w-]+\/)?[a-z-]+\.json$/;
/** Which of the PC's files were taken over, and what was in them then. */
const TAKEN = 'from-pc.json';

const keyOf = (/** @type {string} */ secret) => createHash('sha256').update(secret).digest();
const text = (/** @type {string} */ file) => readFile(file, 'utf8').catch(() => '');
/** @param {string} t @returns {Record<string, any> | null} */
function parsed(t) {
  try {
    const v = JSON.parse(t.replace(/^\uFEFF/, ''));
    return v && typeof v === 'object' ? v : null;
  } catch {
    return null;
  }
}

/** @param {Files} files @param {string} secret */
export function seal(files, secret) {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', keyOf(secret), iv);
  const body = Buffer.concat([c.update(JSON.stringify(files), 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]).toString('base64');
}

/** Throws when it was sealed with another key. @param {string} sealed @param {string} secret @returns {Files} */
export function unseal(sealed, secret) {
  const b = Buffer.from(sealed, 'base64');
  const d = createDecipheriv('aes-256-gcm', keyOf(secret), b.subarray(0, 12), { authTagLength: 16 });
  d.setAuthTag(b.subarray(12, 28));
  return JSON.parse(Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8'));
}

/** @param {string} dataDir @returns {Promise<Files>} */
export async function collect(dataDir) {
  const servers = await readdir(join(dataDir, 'servers')).catch(() => []);
  const names = [...SHARED, ...OF_SERVER, ...servers.flatMap((id) => OF_SERVER.map((f) => `servers/${id}/${f}`))].filter((n) => NAME.test(n));
  const all = await Promise.all(names.map(async (n) => [n, await text(join(dataDir, n))]));
  return Object.fromEntries(all.filter(([, t]) => parsed(t ?? '')));
}

/**
 * Takes over what changed on the PC since last time. What was changed only on the TV stays.
 * @param {Files} files @param {string} dataDir
 */
export async function takeOver(files, dataDir) {
  const before = parsed(await text(join(dataDir, TAKEN))) ?? {};
  const now = { ...before };
  const write = async (/** @type {string} */ name, /** @type {string} */ t) => {
    const file = join(dataDir, name);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(`${file}.new`, t);
    await rename(`${file}.new`, file);
  };
  for (const [name, t] of Object.entries(files)) {
    const said = parsed(t);
    if (!NAME.test(name) || !said) continue;
    // Which server is open is each one's own matter.
    if (name === 'servers.json') delete said.chosen;
    const mark = createHash('sha1').update(JSON.stringify(said)).digest('hex');
    if (before[name] === mark) continue;
    await write(name, JSON.stringify({ ...(name === 'servers.json' ? parsed(await text(join(dataDir, name))) : {}), ...said }, null, 2));
    now[name] = mark;
  }
  if (JSON.stringify(now) !== JSON.stringify(before)) await write(TAKEN, JSON.stringify(now));
}
