// The line to the Plex server on this PC, and signing in to it (a code typed at plex.tv/link). Only this file knows the
// sign-in; the TV never gets it.
import { randomUUID } from 'node:crypto';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { Transform } from 'node:stream';
import { createStore } from './store.js';

const PINS = 'https://plex.tv/api/v2/pins';
const TIMEOUT_MS = 30_000;

/** @typedef {Record<string, any>} Json what Plex answers */
/** @typedef {ReturnType<typeof createPlex>} Plex */

/** @param {string} message @param {number} status */
const problem = (message, status) => Object.assign(new Error(message), { status });

/** Lets a file through with some of its bytes changed. @param {import('./matroska.js').Patch[]} patches @param {number} at where in the file it begins */
function patched(patches, at) {
  return new Transform({
    transform(/** @type {Buffer} */ chunk, _encoding, done) {
      for (const p of patches) {
        const from = Math.max(p.at, at);
        const to = Math.min(p.at + p.bytes.length, at + chunk.length);
        if (from < to) p.bytes.copy(chunk, from - at, from - p.at, to - p.at);
      }
      at += chunk.length;
      done(null, chunk);
    },
  });
}

/** @param {{ file: string, version: string, fetchPlex?: typeof fetch }} options file: where the sign-in is kept */
export function createPlex({ file, version, fetchPlex = fetch }) {
  const store = createStore(file, { url: 'http://127.0.0.1:32400', token: '', client: '' });
  /** The code being typed right now. @type {{ id: number, code: string, until: number } | null} */
  let pin = null;

  /** How MKStream names itself to Plex. */
  async function identity() {
    let { client } = await store.read();
    if (!client) ({ client } = await store.change({ client: randomUUID() }));
    return {
      Accept: 'application/json',
      'X-Plex-Client-Identifier': client,
      'X-Plex-Product': 'MKStream',
      'X-Plex-Version': version,
      'X-Plex-Platform': 'webOS',
      'X-Plex-Device': 'LG TV',
      'X-Plex-Device-Name': 'MKStream',
    };
  }

  async function headers() {
    const { token } = await store.read();
    if (!token) throw problem('MKStream is not signed in to Plex yet.', 409);
    return { ...(await identity()), 'X-Plex-Token': token };
  }

  /** @param {string} path @param {Record<string, string | number>} params */
  async function address(path, params) {
    const url = new URL((await store.read()).url.replace(/\/+$/, '') + path);
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, String(v));
    return url;
  }

  /** @param {string} method @param {string} path @param {Record<string, string | number>} params @param {Record<string, string>} [more] headers */
  async function ask(method, path, params, more = {}) {
    const [url, h] = [await address(path, params), { ...(await headers()), ...more }];
    const res = await fetchPlex(url, { method, headers: h, signal: AbortSignal.timeout(TIMEOUT_MS) }).catch(() => {
      throw problem("Plex isn't answering on the PC.", 503);
    });
    if (res.status === 401) throw problem('Plex no longer accepts the sign-in. Sign in again.', 409);
    if (res.status === 404) throw problem('Plex has no such title.', 404);
    if (!res.ok) throw problem(`Plex answered ${res.status}.`, 502);
    return res;
  }

  return {
    signedIn: async () => !!(await store.read()).token,

    /** What Plex answers, without its wrapping. @param {string} path @param {Record<string, string | number>} [params] @returns {Promise<Json>} */
    get: async (path, params = {}) => (await (await ask('GET', path, params)).json()).MediaContainer ?? {},

    /** A request whose answer doesn't matter. @param {'GET' | 'PUT'} method @param {string} path @param {Record<string, string | number>} params */
    async send(method, path, params) {
      await (await ask(method, path, params)).arrayBuffer();
    },

    /** @param {string} path @param {Record<string, string | number>} params @param {Record<string, string>} [more] headers */
    text: async (path, params, more) => (await ask('GET', path, params, more)).text(),

    /** A picture's bytes. @param {string} path @param {Record<string, string | number>} params */
    async bytes(path, params) {
      const res = await ask('GET', path, params);
      return Buffer.from(await res.arrayBuffer());
    },

    /**
     * Passes a video on to the TV, in the pieces it asks for. Plex may point to another address (a trailer on the
     * internet): that one is asked without the sign-in.
     * @param {import('./reply.js').Req} req @param {import('./reply.js').Res} res @param {string} path
     * @param {import('./matroska.js').Patch[]} [patches] bytes the TV gets in place of the file's own
     */
    async relay(req, res, path, patches = []) {
      const h = await headers();
      const go = (/** @type {URL} */ url, /** @type {Record<string, string>} */ sent, /** @type {number} */ hops) => {
        const range = req.headers.range ? { Range: req.headers.range } : {};
        const up = (url.protocol === 'https:' ? httpsRequest : httpRequest)(url, { method: req.method, headers: { ...sent, Accept: '*/*', ...range } }, (from) => {
          const status = from.statusCode ?? 502;
          if (status >= 300 && status < 400 && from.headers.location && hops > 0) {
            from.resume();
            const next = new URL(from.headers.location, url);
            return go(next, next.origin === url.origin ? sent : {}, hops - 1);
          }
          /** @type {Record<string, string>} */
          const out = { 'Accept-Ranges': 'bytes' };
          for (const name of ['content-type', 'content-length', 'content-range']) if (from.headers[name]) out[name] = String(from.headers[name]);
          res.writeHead(status, out);
          from.on('error', () => res.destroy());
          const begins = Number(/^bytes (\d+)-/.exec(out['content-range'] ?? '')?.[1] ?? 0);
          (patches.length ? from.pipe(patched(patches, begins)) : from).pipe(res);
        });
        up.on('error', () => (res.headersSent ? res.destroy() : res.writeHead(502).end()));
        // A TV that jumps or leaves drops the connection: Plex stops sending too.
        res.once('close', () => up.destroy());
        up.end();
      };
      go(await address(path, {}), h, 4);
    },

    /** The code to type at plex.tv/link: the one being waited for, or a new one. */
    async startSignIn() {
      if (!pin || Date.now() > pin.until) {
        const res = await fetchPlex(PINS, { method: 'POST', headers: await identity(), signal: AbortSignal.timeout(TIMEOUT_MS) }).catch(() => null);
        if (!res?.ok) throw problem("The PC couldn't reach plex.tv to sign in. Is it online?", 502);
        const { id, code, expiresIn } = await res.json();
        pin = { id, code, until: Date.now() + (Number(expiresIn) || 900) * 1000 - 5000 };
      }
      return { code: pin.code };
    },

    /** Whether the code was typed. The sign-in is kept only when the Plex on this PC accepts it. */
    async checkSignIn() {
      if (!pin) return { done: await this.signedIn(), expired: false };
      if (Date.now() > pin.until) return (pin = null), { done: false, expired: true };
      const res = await fetchPlex(`${PINS}/${pin.id}`, { headers: await identity(), signal: AbortSignal.timeout(TIMEOUT_MS) }).catch(() => null);
      const token = res?.ok ? (await res.json()).authToken : '';
      if (!token) return { done: false, expired: false };
      const old = (await store.read()).token;
      pin = null;
      await store.change({ token });
      try {
        await this.get('/library/sections');
      } catch (e) {
        await store.change({ token: old });
        throw e;
      }
      return { done: true, expired: false };
    },
  };
}
