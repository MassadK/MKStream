// The way from the helper on the TV to MKStream on the PC, for what only the PC can do: its own videos upscaled or with the
// Dolby Vision of an .mkv, and LG's service menus. While the PC is off, or MKStream isn't running there, the TV does without.
import { readFile } from 'node:fs/promises';
import { request } from 'node:http';
import { readBody } from './reply.js';
import { takeOver, unseal } from './share.js';

/** @typedef {ReturnType<typeof createPc>} Pc */

const WAIT_MS = 1500;
const UP_MS = 20_000;
const DOWN_MS = 30_000;
/** What was chosen on the PC is asked for this often. */
const TAKE_MS = 60_000;
/** Upscaling answers once its first pieces are made. */
const SLOW_MS = 120_000;
const SMALL = 64 * 1024;
const BIG = 32 * 1024 * 1024;

/** The TV's own matter, whatever is open. */
const OWN = /^\/api\/(ping|servers|share|subtitle-look)$/;
/** The PC's whenever it is there. */
const PCS = /^\/(api\/(plex|tv|test-video|subtitles)(\/|$)|media\/test-video$|art\/)/;
/** Answers that name a video for the TV's player. */
const VIDEO = /\/(play|language|upscale)$/;

/** @param {{ settingsFile: string, dataDir: string, now?: () => number }} options settingsFile: put on the TV by start.cmd and update.cmd */
export function createPc({ settingsFile, dataDir, now = Date.now }) {
  const settings = readFile(settingsFile, 'utf8').then((t) => JSON.parse(t.replace(/^\uFEFF/, '')), () => ({}));
  const base = settings.then(({ host, port }) => (host ? `http://${host}:${Number(port) || 48190}` : ''));
  let known = { up: false, until: -Infinity };
  /** @type {Promise<boolean> | null} */
  let asking = null;
  let takeAt = -Infinity;

  /** @param {boolean} is */
  const mark = (is) => ((known = { up: is, until: now() + (is ? UP_MS : DOWN_MS) }), is);

  async function take() {
    takeAt = now() + TAKE_MS;
    const { key } = await settings;
    if (!key) return;
    try {
      const res = await fetch(`${await base}/api/share`, { signal: AbortSignal.timeout(WAIT_MS * 2) });
      if (res.ok) await takeOver(unseal((await res.json()).sealed, key), dataDir);
    } catch (e) {
      console.error(`What is set up on the PC wasn't taken over: ${/** @type {Error} */ (e).message}`);
    }
  }

  async function ask() {
    const at = await base;
    const res = at && (await fetch(`${at}/api/ping`, { signal: AbortSignal.timeout(WAIT_MS) }).then((r) => r.json(), () => null));
    if (!mark(!!res && res.app === 'mkstream')) return false;
    if (now() >= takeAt) await take();
    return true;
  }

  /** Whether MKStream runs on the PC. What was chosen there is then known here too. */
  async function up() {
    if (now() < known.until) return known.up;
    asking ??= ask().finally(() => (asking = null));
    // One that was there a moment ago is asked in the background.
    return known.up ? known.up : asking;
  }

  /** @param {import('./reply.js').Req} req @param {import('./reply.js').Res} res @param {URL} to @param {Buffer | null} body @returns {Promise<boolean>} false: it can't be reached, and nothing was answered */
  function pass(req, res, to, body) {
    return new Promise((resolve) => {
      const { range, 'content-type': type } = req.headers;
      const headers = { ...(range && { range }), ...(type && { 'content-type': type }), ...(body && { 'content-length': body.length }) };
      const out = request(to, { method: req.method, headers }, async (from) => {
        const { connection: _c, 'keep-alive': _k, 'transfer-encoding': _t, ...said } = from.headers;
        const status = from.statusCode ?? 502;
        if (req.method === 'HEAD' || !(VIDEO.test(to.pathname) || to.pathname.endsWith('/plex/sign-in')) || status !== 200) {
          res.writeHead(status, said);
          from.on('error', () => res.destroy());
          from.pipe(res);
          return resolve(true);
        }
        try {
          let answer = await readBody(from, BIG);
          // Signed in there just now: known here before the TV asks on.
          if (to.pathname.endsWith('/plex/sign-in')) await take();
          else {
            // The player gets the video from the PC itself, not by way of this program.
            const video = JSON.parse(answer.toString('utf8'));
            if (typeof video.path === 'string' && video.path.startsWith('/')) answer = Buffer.from(JSON.stringify({ ...video, path: `${to.origin}/home${video.path}` }));
          }
          res.writeHead(status, { ...said, 'content-length': answer.length });
          res.end(answer);
        } catch {
          res.destroy();
        }
        resolve(true);
      });
      // Only until it answers at all: a PC that was just turned off doesn't refuse, it says nothing.
      const slow = setTimeout(() => out.destroy(new Error('no answer')), SLOW_MS);
      out.on('socket', (s) => {
        if (!s.connecting) return;
        const late = setTimeout(() => out.destroy(new Error('no way there')), WAIT_MS);
        s.once('connect', () => clearTimeout(late));
        s.once('close', () => clearTimeout(late));
      });
      out.on('response', () => clearTimeout(slow));
      out.on('error', () => {
        clearTimeout(slow);
        if (res.headersSent) res.destroy();
        else if (!res.destroyed) mark(false);
        resolve(res.headersSent || res.destroyed);
      });
      res.once('close', () => out.destroy());
      out.end(body ?? undefined);
    });
  }

  return {
    up,
    take,

    /**
     * Lets the PC answer, when it is one for the PC and it is there.
     * @param {import('./reply.js').Req} req @param {import('./reply.js').Res} res @param {URL} url @param {() => Promise<boolean>} homeOpen whether the server on the PC is the one that is open
     * @returns {Promise<boolean>} false: it is still to be answered
     */
    async answer(req, res, url, homeOpen) {
      if (OWN.test(url.pathname)) return false;
      if (!(PCS.test(url.pathname) || (await homeOpen())) || !(await up())) return false;
      const body = req.method === 'POST' ? await readBody(req, url.pathname.startsWith('/api/tv/') ? BIG : SMALL) : null;
      return pass(req, res, new URL(`${await base}/home${url.pathname}${url.search}`), body);
    },
  };
}
