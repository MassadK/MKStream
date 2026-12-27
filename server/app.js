// The PC side of MKStream: everything the TV app asks for. It never needs the internet.
import { createServer } from 'node:http';
import { join } from 'node:path';
import { sendFile } from './lib/media.js';
import { readBody, sendJson } from './lib/reply.js';
import { decodeText, parseCues } from './lib/subtitles.js';
import { createTestVideo } from './lib/test-video.js';
import { createTvLog } from './lib/tv-log.js';
import { createTv } from './lib/tv.js';

const SMALL = 64 * 1024;
const BIG = 32 * 1024 * 1024;

/** @param {{ version: string, sampleDir: string, dataDir: string, tv?: ReturnType<typeof createTv> }} options */
export function createApp({ version, sampleDir, dataDir, tv = createTv({ settingsFile: join(dataDir, 'tv.json') }) }) {
  const testVideo = createTestVideo({ sampleDir, ownDir: join(dataDir, 'test-video') });
  const tvLog = createTvLog(join(dataDir, 'logs'));

  /** @type {[method: string, path: RegExp, run: (req: import('./lib/reply.js').Req, res: import('./lib/reply.js').Res, match: RegExpExecArray, url: URL) => Promise<void> | void][]} */
  const routes = [
    ['GET', /^\/api\/ping$/, (_req, res) => sendJson(res, 200, { app: 'mkstream', version })],
    ['GET', /^\/api\/test-video$/, async (_req, res) => sendJson(res, 200, await testVideo.describe())],
    ['GET', /^\/api\/subtitles\/(\d+)$/, async (_req, res, m) => {
      const bytes = await testVideo.subtitle(m[1] ?? '');
      if (!bytes) return sendJson(res, 404, { error: 'no such subtitles' });
      sendJson(res, 200, { cues: parseCues(decodeText(bytes)) });
    }],
    ['GET', /^\/media\/test-video$/, async (req, res) => sendFile(req, res, await testVideo.file())],
    ['GET', /^\/art\/sample\.jpg$/, (req, res) => sendFile(req, res, join(sampleDir, 'sample.jpg'))],
    ['POST', /^\/api\/tv\/service-menu$/, async (req, res) => {
      const { menu } = JSON.parse((await readBody(req, SMALL)).toString('utf8'));
      const result = await tv.openServiceMenu(String(menu));
      sendJson(res, result.ok ? 200 : 502, result);
    }],
    ['POST', /^\/api\/tv\/report$/, async (req, res) => {
      await tvLog.add(await readBody(req, BIG));
      sendJson(res, 200, { ok: true });
    }],
    ['POST', /^\/api\/tv\/shot$/, async (req, res, _m, url) => {
      await tvLog.picture(url.searchParams.get('name') ?? '', await readBody(req, BIG));
      sendJson(res, 200, { ok: true });
    }],
  ];

  return createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? '/', 'http://pc');
      const method = req.method === 'HEAD' ? 'GET' : req.method;
      for (const [m, path, run] of routes) {
        const match = m === method && path.exec(url.pathname);
        if (match) return await run(req, res, match, url);
      }
      sendJson(res, 404, { error: 'nothing here' });
    } catch (e) {
      const error = /** @type {Error & { status?: number }} */ (e);
      const status = error.status ?? (error instanceof SyntaxError ? 400 : 500);
      if (status === 500) console.error(error);
      if (res.headersSent) res.destroy();
      else sendJson(res, status, { error: error.message });
    }
  });
}
