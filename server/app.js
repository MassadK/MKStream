// The PC side of MKStream: everything the TV app asks for. It needs the internet only to sign in to
// Plex, and Plex itself uses it for matching and trailers.
import { createServer } from 'node:http';
import { join } from 'node:path';
import { createLibrary } from './lib/library.js';
import { homeAddresses } from './lib/home-addresses.js';
import { sendFile } from './lib/media.js';
import { picturesDir } from './lib/pictures.js';
import { createPlex } from './lib/plex.js';
import { readBody, sendJson, sendList, sendPicture, sendPiece } from './lib/reply.js';
import { createServers } from './lib/servers.js';
import { createSubtitleLook } from './lib/subtitle-look.js';
import { createSubtitleSites } from './lib/subtitle-sites.js';
import { createSurvey } from './lib/survey.js';
import { decodeText, parseCues } from './lib/subtitles.js';
import { createTestVideo } from './lib/test-video.js';
import { createTvLog } from './lib/tv-log.js';
import { createTv } from './lib/tv.js';
import { createUpscale } from './lib/upscale.js';
import { createVision } from './lib/vision.js';

const SMALL = 64 * 1024;
const BIG = 32 * 1024 * 1024;
/** After a start, what is made ahead of time waits this long. */
const AHEAD_MS = 60_000;

/**
 * @param {{ version: string, sampleDir: string, dataDir: string, tv?: ReturnType<typeof createTv>,
 *   plex?: import('./lib/plex.js').HomePlex, pictures?: string,
 *   upscale?: import('./lib/upscale.js').Upscale, vision?: import('./lib/vision.js').Vision, sites?: import('./lib/subtitle-sites.js').SubtitleSites, ahead?: boolean }} options pictures: the folder they are kept in; ahead: get things ready before they are asked for
 */
export function createApp({
  version,
  sampleDir,
  dataDir,
  tv = createTv({ settingsFile: join(dataDir, 'tv.json') }),
  plex = createPlex({ file: join(dataDir, 'plex.json'), version }),
  pictures = picturesDir(dataDir),
  upscale = createUpscale({ dataDir }),
  vision = createVision({ dataDir }),
  sites = createSubtitleSites({ file: join(dataDir, 'subtitle-sites.json') }),
  ahead = false,
}) {
  const servers = createServers({ plex, file: join(dataDir, 'servers.json'), make: (line, id) => createLibrary({ plex: line, id, dir: id ? join(dataDir, 'servers', id) : dataDir, pictures, upscale, vision, sites }) });
  const subtitleLook = createSubtitleLook(join(dataDir, 'subtitle-look.json'));
  /** @param {import('./lib/reply.js').Req} req */
  const body = async (req) => JSON.parse((await readBody(req, SMALL)).toString('utf8'));
  const section = (/** @type {RegExpExecArray} */ m) => /** @type {import('./lib/shows.js').Section} */ (m[1]);
  const testVideo = createTestVideo({ sampleDir, ownDir: join(dataDir, 'test-video') });
  const tvLog = createTvLog(join(dataDir, 'logs'));
  const survey = createSurvey({ servers: async () => (await servers.all()).map((l) => l.survey) });
  /** @param {import('./lib/reply.js').Req} req */
  const fromHere = (req) => /^(::1|(::ffff:)?127\.\d+\.\d+\.\d+)$/.test(req.socket.remoteAddress ?? '');

  /** on: the server that is chosen. @type {[method: string, path: RegExp, run: (req: import('./lib/reply.js').Req, res: import('./lib/reply.js').Res, match: RegExpExecArray, url: URL, on: import('./lib/library.js').Library) => Promise<void> | void][]} */
  const routes = [
    ['GET', /^\/api\/ping$/, (_req, res) => sendJson(res, 200, { app: 'mkstream', version })],
    ['GET', /^\/api\/status$/, async (_req, res, _m, _url, on) => {
      const signedIn = await plex.signedIn();
      sendJson(res, 200, { signedIn, chosen: signedIn && (await on.libraries.chosenOnce()) });
    }],
    ['POST', /^\/api\/plex\/sign-in$/, async (_req, res) => sendJson(res, 200, await plex.startSignIn())],
    ['GET', /^\/api\/plex\/sign-in$/, async (_req, res) => {
      const answer = await plex.checkSignIn();
      if (answer.done) servers.signedInAgain();
      sendJson(res, 200, answer);
    }],
    ['GET', /^\/api\/servers$/, async (_req, res) => sendJson(res, 200, { servers: await servers.list() })],
    ['POST', /^\/api\/servers$/, async (req, res) => {
      await servers.choose(String((await body(req)).id ?? ''));
      sendJson(res, 200, { ok: true });
    }],
    ['GET', /^\/api\/libraries$/, async (_req, res, _m, _url, on) => sendJson(res, 200, { libraries: await on.libraries.describe() })],
    ['POST', /^\/api\/libraries$/, async (req, res, _m, _url, on) => {
      await on.libraries.choose(await body(req));
      sendJson(res, 200, { ok: true });
    }],

    ['GET', /^\/api\/movies$/, async (_req, res, _m, url, on) => sendJson(res, 200, await on.movies.search(url.searchParams))],
    ['GET', /^\/api\/movies\/rows$/, async (_req, res, _m, _url, on) => sendJson(res, 200, await on.movies.rows())],
    ['GET', /^\/api\/movies\/filters$/, async (_req, res, _m, _url, on) => sendJson(res, 200, await on.movies.filters())],
    ['GET', /^\/api\/movies\/(\d+)$/, async (_req, res, m, _url, on) => sendJson(res, 200, await on.movie.page(m[1] ?? ''))],
    ['GET', /^\/api\/movies\/(\d+)\/play$/, async (_req, res, m, url, on) => sendJson(res, 200, await on.movie.play(m[1] ?? '', url.searchParams.get('extra') ?? ''))],
    ['POST', /^\/api\/movies\/(\d+)\/progress$/, async (req, res, m, _url, on) => {
      await on.movie.progress(m[1] ?? '', await body(req));
      sendJson(res, 200, { ok: true });
    }],
    ['POST', /^\/api\/movies\/(\d+)\/watched$/, async (req, res, m, _url, on) => {
      await on.movie.setWatched(m[1] ?? '', (await body(req)).watched === true);
      sendJson(res, 200, { ok: true });
    }],
    ['POST', /^\/api\/movies\/(\d+)\/anime$/, async (req, res, m, _url, on) => {
      const { id } = await on.movies.find(m[1] ?? '');
      await on.anime.correct(id, (await body(req)).anime === true);
      sendJson(res, 200, { ok: true });
    }],
    ['GET', /^\/api\/movies\/(\d+)\/matches$/, async (_req, res, m, url, on) => sendJson(res, 200, await on.movie.matches(m[1] ?? '', url.searchParams.get('name') ?? ''))],
    ['POST', /^\/api\/movies\/(\d+)\/match$/, async (req, res, m, _url, on) => {
      const { guid, name } = await body(req);
      sendJson(res, 200, await on.movie.match(m[1] ?? '', String(guid ?? ''), String(name ?? '')));
    }],

    ['GET', /^\/api\/(shows|anime)$/, async (_req, res, m, url, on) => sendJson(res, 200, await on.shows.search(section(m), url.searchParams))],
    ['GET', /^\/api\/(shows|anime)\/rows$/, async (_req, res, m, _url, on) => sendJson(res, 200, await on.shows.rows(section(m)))],
    ['GET', /^\/api\/(shows|anime)\/filters$/, async (_req, res, m, _url, on) => sendJson(res, 200, await on.shows.filters(section(m)))],
    ['GET', /^\/api\/shows\/(\d+)$/, async (_req, res, m, _url, on) => sendJson(res, 200, await on.show.page(m[1] ?? ''))],
    ['GET', /^\/api\/shows\/(\d+)\/play$/, async (_req, res, m, url, on) => sendJson(res, 200, await on.show.extras.play(m[1] ?? '', url.searchParams.get('extra') || '0'))],
    ['POST', /^\/api\/shows\/(\d+)\/watched$/, async (req, res, m, _url, on) => {
      const { watched, season } = await body(req);
      await on.show.setWatched(m[1] ?? '', watched === true, String(season ?? ''));
      sendJson(res, 200, { ok: true });
    }],
    ['POST', /^\/api\/shows\/(\d+)\/anime$/, async (req, res, m, _url, on) => {
      const { id } = await on.shows.find(m[1] ?? '');
      await on.anime.correct(id, (await body(req)).anime === true);
      sendJson(res, 200, { ok: true });
    }],
    ['GET', /^\/api\/shows\/(\d+)\/matches$/, async (_req, res, m, url, on) => sendJson(res, 200, await on.show.matches(m[1] ?? '', url.searchParams.get('name') ?? ''))],
    ['POST', /^\/api\/shows\/(\d+)\/match$/, async (req, res, m, _url, on) => {
      const { guid, name } = await body(req);
      sendJson(res, 200, await on.show.match(m[1] ?? '', String(guid ?? ''), String(name ?? '')));
    }],
    ['GET', /^\/api\/episodes\/(\d+)\/play$/, async (_req, res, m, _url, on) => sendJson(res, 200, await on.show.play(m[1] ?? ''))],
    ['POST', /^\/api\/episodes\/(\d+)\/progress$/, async (req, res, m, _url, on) => {
      await on.show.videos.progress(m[1] ?? '', await body(req));
      sendJson(res, 200, { ok: true });
    }],

    ['GET', /^\/api\/(movies|episodes)\/(\d+)\/subtitles\/(\d+)$/, async (_req, res, m, url, on) => {
      const found = await on.videosOf(m[1]).subtitles(m[2] ?? '', m[3] ?? '', Number(url.searchParams.get('at')) || 0);
      sendJson(res, 200, { done: found.done(), cues: found.cues() });
    }],
    ['GET', /^\/api\/(movies|episodes)\/(\d+)\/subtitles\/(\d+)\/(\d+)$/, async (_req, res, m, _url, on) => {
      const bytes = await (await on.videosOf(m[1]).subtitles(m[2] ?? '', m[3] ?? '')).picture(Number(m[4]));
      if (!bytes) return sendJson(res, 404, { error: 'no such picture' });
      sendPicture(res, bytes);
    }],
    ['GET', /^\/api\/(movies|episodes)\/(\d+)\/subtitles\/internet$/, async (_req, res, m, url, on) => sendJson(res, 200, await on.videosOf(m[1]).findSubtitles(m[2] ?? '', { again: url.searchParams.has('again'), only: url.searchParams.get('only') ?? '' }))],
    ['POST', /^\/api\/(movies|episodes)\/(\d+)\/subtitles\/internet$/, async (req, res, m, _url, on) => sendJson(res, 200, await on.videosOf(m[1]).getSubtitles(m[2] ?? '', String((await body(req)).pick ?? '')))],
    // The page where the owner types the keys for the sites, on the PC or a phone at home.
    ['GET', /^\/subtitles$/, (req, res) => sendFile(req, res, join(import.meta.dirname, 'pages', 'subtitles.html'), undefined, 'text/html; charset=utf-8')],
    ['GET', /^\/api\/subtitle-sites$/, async (req, res) => sendJson(res, 200, { ...(await sites.describe()), addresses: homeAddresses(req.socket.localPort) })],
    ['POST', /^\/api\/subtitle-sites$/, async (req, res) => {
      // Another site's page, open in the same browser, can't send this kind.
      if (!/^application\/json\b/.test(req.headers['content-type'] ?? '')) return sendJson(res, 415, { error: 'only JSON' });
      sendJson(res, 200, await sites.set(await body(req)));
    }],
    ['GET', /^\/api\/(movies|episodes)\/(\d+)\/sent$/, async (_req, res, m, url, on) => sendJson(res, 200, { stats: await on.videosOf(m[1]).sent(m[2] ?? '', url.searchParams.has('upscaled'), url.searchParams.has('plain')) })],
    ['GET', /^\/api\/subtitle-look$/, async (_req, res) => sendJson(res, 200, await subtitleLook.read())],
    ['POST', /^\/api\/subtitle-look$/, async (req, res) => sendJson(res, 200, await subtitleLook.change(await body(req)))],
    ['POST', /^\/api\/(movies|shows)\/(\d+)\/(trueHd|dolbyVision)$/, async (req, res, m, _url, on) => {
      const { id } = await (m[1] === 'shows' ? on.shows : on.movies).find(m[2] ?? '');
      await on.switches.set(id, /** @type {import('./lib/switches.js').Which} */ (m[3]), (await body(req)).on === true);
      sendJson(res, 200, { ok: true });
    }],

    // For the whole show when it is an episode. The player gets the video described anew.
    ['POST', /^\/api\/(movies|shows|episodes)\/(\d+)\/language$/, async (req, res, m, _url, on) => {
      const [, kind, id = ''] = m;
      const language = String((await body(req)).language ?? '').slice(0, 60);
      await on.switches.speak(kind === 'episodes' ? await on.show.showOf(id) : (await (kind === 'shows' ? on.shows : on.movies).find(id)).id, language);
      if (kind === 'shows') return sendJson(res, 200, { ok: true });
      on.videosOf(kind).begunAgain(id);
      sendJson(res, 200, await (kind === 'episodes' ? on.show : on.movie).play(id));
    }],
    ['POST', /^\/api\/(movies|episodes)\/(\d+)\/upscale$/, async (req, res, m, _url, on) => sendJson(res, 200, await on.videosOf(m[1]).setUpscale(m[2] ?? '', await body(req)))],
    ['POST', /^\/api\/(movies|episodes)\/(\d+)\/converted$/, async (req, res, m, _url, on) => sendJson(res, 200, await on.videosOf(m[1]).convertHere(m[2] ?? '', await body(req)))],
    ['GET', /^\/stream\/(movie|episode)\/(\d+)\/(upscaled|plain)(-pieces)?(?:-(\d+))?\.m3u8$/, async (_req, res, m, _url, on) => sendList(res, await on.videosOf(m[1]).madeList(m[2] ?? '', m[3] === 'plain', !!m[4], Number(m[5] ?? 0)))],
    ['GET', /^\/stream\/(movie|episode)\/(\d+)\/(upscaled|plain)(?:-(\d+))?\/(\d+)\.ts$/, async (_req, res, m, _url, on) => {
      // A TV that jumps drops the connection: that piece is no longer made for it.
      const left = new AbortController();
      res.once('close', () => left.abort());
      const bytes = await on.videosOf(m[1]).madePiece(m[2] ?? '', Number(m[5]), left.signal, Number(m[4] ?? 0), m[3] === 'plain');
      if (bytes) sendPiece(res, bytes);
      else if (!res.destroyed) sendJson(res, 404, { error: 'no longer made' });
    }],
    // Only for this PC itself, like the next one: http://localhost:48190/survey, asked again until it isn't running. ?again=1 begins anew.
    ['GET', /^\/survey$/, (req, res, _m, url) => (fromHere(req) ? sendJson(res, 200, survey.look(url.searchParams.has('again')) ?? {}) : sendJson(res, 404, { error: 'not found' }))],
    // Only for this PC itself: http://localhost:48190/stream/episode/1/decision, also with ?way=before or ten-bit, or ?can= and a whole profile, encoded.
    ['GET', /^\/stream\/(movie|episode)\/(\d+)\/decision$/, async (req, res, m, url, on) => {
      if (!fromHere(req)) return sendJson(res, 404, { error: 'not found' });
      sendJson(res, 200, await on.videosOf(m[1]).decision(m[2] ?? '', url.searchParams.get('way') ?? 'now', url.searchParams.get('can') ?? ''));
    }],
    ['GET', /^\/stream\/(movie|episode)\/(\d+)\.m3u8$/, async (req, res, m, _url, on) => sendList(res, req.method === 'HEAD' ? '' : await on.videosOf(m[1]).converted(m[2] ?? ''))],
    ['GET', /^\/stream\/(?:movie|episode)\/(session\/[\w-]+(?:\/\w[\w.-]*)+)$/, (req, res, m, _url, on) => on.streams.piece(req, res, m[1] ?? '')],
    ['GET', /^\/media\/(movie|episode)\/(\d+)\/vision\.mp4$/, (req, res, m, _url, on) => on.videosOf(m[1]).sendMp4(req, res, m[2] ?? '')],
    ['GET', /^\/media\/episode\/(\d+)$/, (req, res, m, _url, on) => on.show.videos.send(req, res, m[1] ?? '')],
    ['GET', /^\/media\/show\/(\d+)\/extra\/(\d+)$/, (req, res, m, _url, on) => on.show.extras.send(req, res, m[1] ?? '', m[2] ?? '')],
    ['GET', /^\/media\/movie\/(\d+)(?:\/extra\/(\d+))?$/, (req, res, m, _url, on) => on.movie.send(req, res, m[1] ?? '', m[2] ?? '')],
    ['GET', /^\/pic\/(\d+|match)\/([\w-]+)$/, async (_req, res, m, url, on) => {
      const [, id = '', kind = ''] = m;
      const source = id === 'match' ? on.matching.picture(kind) : await (kind === 'still' || (await on.shows.has(id)) ? on.show : on.movie).pictureSource(id, kind);
      if (!source) return sendJson(res, 404, { error: 'no such picture' });
      sendPicture(res, await on.picture(source, url.searchParams, { logo: kind === 'logo' }));
    }],

    ['GET', /^\/api\/test-video$/, async (_req, res) => sendJson(res, 200, await testVideo.describe())],
    ['GET', /^\/api\/subtitles\/(\d+)$/, async (_req, res, m) => {
      const bytes = await testVideo.subtitle(m[1] ?? '');
      if (!bytes) return sendJson(res, 404, { error: 'no such subtitles' });
      sendJson(res, 200, { cues: parseCues(decodeText(bytes)) });
    }],
    ['GET', /^\/media\/test-video$/, async (req, res) => sendFile(req, res, await testVideo.file())],
    ['GET', /^\/art\/sample\.jpg$/, (req, res) => sendFile(req, res, join(sampleDir, 'sample.jpg'))],
    ['POST', /^\/api\/tv\/service-menu$/, async (req, res) => {
      const { menu } = await body(req);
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

  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? '/', 'http://pc');
      const method = req.method === 'HEAD' ? 'GET' : req.method;
      for (const [m, path, run] of routes) {
        const match = m === method && path.exec(url.pathname);
        if (match) return await run(req, res, match, url, await servers.current());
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
  const later = ahead ? setTimeout(() => servers.home.movie.prepareAll().catch(() => {}), AHEAD_MS) : undefined;
  server.on('close', () => {
    clearTimeout(later);
    upscale.close();
    vision.close();
  });
  return server;
}
