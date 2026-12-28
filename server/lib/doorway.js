// A way in for a program on this PC to a video that lies on another Plex server: an address only this PC can open, with a
// secret in it. The program neither gets the sign-in nor knows where that server is. One video at a time.
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';

/** @typedef {(req: import('./reply.js').Req, res: import('./reply.js').Res) => Promise<void>} Relay passes on the part of the file that is asked for */

export function createDoorway() {
  let path = '';
  /** @type {Relay | null} */
  let relay = null;
  /** @type {Promise<number> | null} */
  let port = null;

  const server = createServer(async (req, res) => {
    if (!relay || req.url !== path) return void res.writeHead(404).end();
    try {
      await relay(req, res);
    } catch (e) {
      console.error(`The video can't be read from its server: ${/** @type {Error} */ (e).message}`);
      if (res.headersSent) res.destroy();
      else res.writeHead(502).end();
    }
  });
  // It alone doesn't keep MKStream running.
  server.unref();

  /** @returns {Promise<number>} */
  const listen = () =>
    new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => resolve(/** @type {import('node:net').AddressInfo} */ (server.address()).port));
    });

  return {
    /** Where the video can be read from now on; the one before no longer can. @param {Relay} to */
    async open(to) {
      const at = await (port ??= listen().catch((e) => ((port = null), Promise.reject(e))));
      relay = to;
      path = `/${randomUUID()}`;
      return `http://127.0.0.1:${at}${path}`;
    },
    close() {
      server.close();
      server.closeAllConnections();
    },
  };
}
