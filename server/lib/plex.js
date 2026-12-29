// The line to a Plex server: the one on this PC, or another one of the same Plex account. And signing in (a code typed at
// plex.tv/link). The sign-in stays on this PC; the TV never gets it.
import { randomUUID } from 'node:crypto';
import { open, stat } from 'node:fs/promises';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { Transform } from 'node:stream';
import { createStore } from './store.js';

const PINS = 'https://plex.tv/api/v2/pins';
const RESOURCES = 'https://plex.tv/api/v2/resources?includeHttps=1&includeRelay=1';
const TIMEOUT_MS = 30_000;
/** How often a video may be somewhere else. */
const HOPS = 4;

/** @typedef {Record<string, any>} Json what Plex answers */
/** @typedef {ReturnType<typeof createLine>} Plex one server, as the rest of MKStream sees it */
/** @typedef {ReturnType<typeof createPlex>} HomePlex the one on this PC, and the account */
/** @typedef {{ url: string, token: string, far?: boolean }} Where far: over the internet */
/** @typedef {{ name: string, ownFiles?: boolean, machine?: string, where: () => Promise<Where>, lost?: () => void, refused?: () => void }} Server
 *    ownFiles: its files are this PC's; lost, refused: it didn't answer, or didn't take the sign-in */
/** @typedef {{ id: string, name: string, owned: boolean, token: string, connections: { uri: string, address: string, port: number, local: boolean, relay: boolean }[] }} Listed a server as plex.tv lists it */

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

/**
 * What can be asked of one server.
 * @param {{ server: Server, identity: () => Promise<Record<string, string>>, fetchPlex: typeof fetch }} options
 */
function createLine({ server, identity, fetchPlex }) {
  async function headers() {
    const { token } = await server.where();
    if (!token) throw problem('MKStream is not signed in to Plex yet.', 409);
    return { ...(await identity()), 'X-Plex-Token': token };
  }

  /** @param {string} path @param {Record<string, string | number>} params */
  async function address(path, params) {
    const url = new URL((await server.where()).url.replace(/\/+$/, '') + path);
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, String(v));
    return url;
  }

  /** @param {string} method @param {string} path @param {Record<string, string | number>} params @param {Record<string, string>} [more] headers */
  async function ask(method, path, params, more = {}) {
    const [url, h] = [await address(path, params), { ...(await headers()), ...more }];
    const res = await fetchPlex(url, { method, headers: h, signal: AbortSignal.timeout(TIMEOUT_MS) }).catch(() => {
      server.lost?.();
      throw problem(`${server.name} isn't answering.`, 503);
    });
    if (res.status === 401) {
      server.refused?.();
      throw problem(`${server.name} no longer accepts the sign-in. Sign in again.`, 409);
    }
    if (res.status === 404) throw problem('Plex has no such title.', 404);
    if (!res.ok) throw Object.assign(problem(`Plex answered ${res.status}.`, 502), { answered: res.status });
    return res;
  }

  /** Whether this PC can open a video's own file: the same path, and the same file there. @param {Json | undefined} part */
  async function here(part) {
    if (!part?.file) return false;
    if (server.ownFiles) return true;
    // A network path in another server's list could send this PC anywhere.
    if (/^[\\/]{2}/.test(String(part.file))) return false;
    return (await stat(String(part.file)).catch(() => null))?.size === Number(part.size);
  }

  return {
    /** What Plex answers, without its wrapping. @param {string} path @param {Record<string, string | number>} [params] @returns {Promise<Json>} */
    async get(path, params = {}) {
      const res = await ask('GET', path, params);
      // Cut off part way, or too slow for the time there is.
      const said = await res.json().catch(() => {
        throw problem(`${server.name} stopped in the middle of its answer.`, 503);
      });
      return said.MediaContainer ?? {};
    },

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
        up.on('error', () => {
          if (res.destroyed) return;
          if (hops === HOPS) server.lost?.();
          if (res.headersSent) res.destroy();
          else res.writeHead(502).end();
        });
        // A TV that jumps or leaves drops the connection: Plex stops sending too.
        res.once('close', () => up.destroy());
        up.end();
      };
      go(await address(path, {}), h, HOPS);
    },

    here,

    /** Which machine it is, as the player's small print names it. */
    machine: server.machine ?? server.name,

    /** Whether every file it lists is on this PC. */
    ownFiles: server.ownFiles === true,

    /** Whether it is reached over the internet. */
    far: async () => (await server.where()).far === true,

    /** Opens a video's file for reading: from the disk when it is there, else from the server, a part at a time. @param {Json} part @returns {() => Promise<import('./matroska.js').Handle>} */
    file: (part) => async () => {
      if (await here(part)) return open(String(part.file), 'r');
      return {
        stat: async () => ({ size: Number(part.size) }),
        async read(into, offset, length, position) {
          const res = await ask('GET', String(part.key), {}, { Accept: '*/*', Range: `bytes=${position}-${position + length - 1}` });
          // A server that sends all of it from the start isn't read to the end.
          if (res.status !== 206) return void (await res.body?.cancel()), { bytesRead: 0 };
          return { bytesRead: Buffer.from(await res.arrayBuffer()).copy(into, offset, 0, length) };
        },
        close: async () => {},
      };
    },
  };
}

/** @param {{ file: string, version: string, fetchPlex?: typeof fetch }} options file: where the sign-in is kept */
export function createPlex({ file, version, fetchPlex = fetch }) {
  const store = createStore(file, { url: 'http://127.0.0.1:32400', token: '', client: '' });
  /** The code being typed right now. @type {{ id: number, code: string, until: number } | null} */
  let pin = null;

  /** How MKStream names itself to Plex. */
  async function identity() {
    let { client } = await store.read();
    if (!client) ({ client } = await store.change((now) => ({ client: now.client || randomUUID() })));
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

  const home = createLine({ server: { name: 'Plex on the PC', machine: 'The PC', ownFiles: true, where: store.read }, identity, fetchPlex });

  return {
    ...home,

    signedIn: async () => !!(await store.read()).token,

    /** The line to another server of this account. @param {Server} server */
    line: (server) => createLine({ server, identity, fetchPlex }),

    /** Who answers at an address: a server's own id, '' for nobody. It isn't told the sign-in. @param {string} url @param {number} waitMs */
    async whoIsAt(url, waitMs) {
      const res = await fetchPlex(`${url}/identity`, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(waitMs) }).catch(() => null);
      return res?.ok ? String((await res.json().catch(() => null))?.MediaContainer?.machineIdentifier ?? '') : '';
    },

    /** The id of the server on this PC, '' when it doesn't answer. */
    async homeId() {
      return this.whoIsAt((await store.read()).url.replace(/\/+$/, ''), 5000);
    },

    /** Every server this account can use, its own and those shared with it. @returns {Promise<Listed[]>} */
    async servers() {
      const { token } = await store.read();
      if (!token) return [];
      const res = await fetchPlex(RESOURCES, { headers: { ...(await identity()), 'X-Plex-Token': token }, signal: AbortSignal.timeout(10_000) }).catch(() => null);
      if (!res?.ok) throw problem("The PC couldn't ask plex.tv for your servers.", 502);
      return /** @type {Json[]} */ (await res.json())
        .filter((r) => String(r.provides).split(',').includes('server') && r.clientIdentifier && r.accessToken)
        .map((r) => ({
          id: String(r.clientIdentifier),
          name: String(r.name),
          owned: r.owned === true,
          token: String(r.accessToken),
          connections: (r.connections ?? []).map((/** @type {Json} */ c) => ({ uri: String(c.uri), address: String(c.address), port: Number(c.port), local: c.local === true, relay: c.relay === true })),
        }));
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
      if (!pin) {
        // Without a code to wait for (MKStream was started again meanwhile), the TV has to show a new one.
        const done = await this.signedIn();
        return { done, expired: !done };
      }
      if (Date.now() > pin.until) return (pin = null), { done: false, expired: true };
      const res = await fetchPlex(`${PINS}/${pin.id}`, { headers: await identity(), signal: AbortSignal.timeout(TIMEOUT_MS) }).catch(() => null);
      const token = res?.ok ? (await res.json()).authToken : '';
      if (!token) return { done: false, expired: false };
      const old = (await store.read()).token;
      pin = null;
      await store.change({ token });
      try {
        await home.get('/library/sections');
      } catch (e) {
        await store.change({ token: old });
        throw e;
      }
      return { done: true, expired: false };
    },
  };
}
