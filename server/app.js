// The PC side of MKStream: everything the TV app asks for. It needs the internet only to sign in to
// Plex, and Plex itself uses it for matching and trailers.
import { createServer } from 'node:http';
import { join } from 'node:path';
import { createAnime } from './lib/anime.js';
import { createCaptions } from './lib/captions.js';
import { createLibraries } from './lib/libraries.js';
import { sendFile } from './lib/media.js';
import { createMatching } from './lib/matching.js';
import { createMovie } from './lib/movie.js';
import { createMovies } from './lib/movies.js';
import { createPictures, picturesDir } from './lib/pictures.js';
import { createPlex } from './lib/plex.js';
import { createRatings } from './lib/ratings.js';
import { readBody, sendJson, sendList, sendPicture, sendPiece } from './lib/reply.js';
import { createShow } from './lib/show.js';
import { createShows } from './lib/shows.js';
import { createStreams } from './lib/stream.js';
import { createSubtitleLook } from './lib/subtitle-look.js';
import { createSubtitleSearch } from './lib/subtitle-search.js';
import { createSwitches } from './lib/switches.js';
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
 *   plex?: import('./lib/plex.js').Plex, pictures?: string,
 *   upscale?: import('./lib/upscale.js').Upscale, vision?: import('./lib/vision.js').Vision, ahead?: boolean }} options pictures: the folder they are kept in; ahead: get things ready before they are asked for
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
  ahead = false,
}) {
  const libraries = createLibraries({ plex, file: join(dataDir, 'libraries.json') });
  const ratings = createRatings({ plex, file: join(dataDir, 'ratings.json') });
  const anime = createAnime(join(dataDir, 'anime.json'));
  const movies = createMovies({ plex, libraries, ratings, anime });
  const matching = createMatching({ plex });
  const streams = createStreams({ plex });
  const tools = { streams, captions: createCaptions({ plex }), search: createSubtitleSearch({ plex }), upscale, vision };
  const switches = createSwitches(join(dataDir, 'switches.json'));
  const subtitleLook = createSubtitleLook(join(dataDir, 'subtitle-look.json'));
  const movie = createMovie({ plex, movies, matching, tools, switches });
  const shows = createShows({ plex, libraries, movies, ratings, anime });
  const show = createShow({ plex, shows, matching, tools, switches });
  const picture = createPictures({ plex, dir: pictures });
  /** @param {import('./lib/reply.js').Req} req */
  const body = async (req) => JSON.parse((await readBody(req, SMALL)).toString('utf8'));
  const section = (/** @type {RegExpExecArray} */ m) => /** @type {import('./lib/shows.js').Section} */ (m[1]);
  /** Movies and episodes are played alike. @param {string | undefined} kind */
  const videosOf = (kind) => (/^episode/.test(kind ?? '') ? show.videos : movie);
  const testVideo = createTestVideo({ sampleDir, ownDir: join(dataDir, 'test-video') });
  const tvLog = createTvLog(join(dataDir, 'logs'));

  /** @type {[method: string, path: RegExp, run: (req: import('./lib/reply.js').Req, res: import('./lib/reply.js').Res, match: RegExpExecArray, url: URL) => Promise<void> | void][]} */
  const routes = [
    ['GET', /^\/api\/ping$/, (_req, res) => sendJson(res, 200, { app: 'mkstream', version })],
    ['GET', /^\/api\/status$/, async (_req, res) => {
      const signedIn = await plex.signedIn();
      sendJson(res, 200, { signedIn, chosen: signedIn && (await libraries.chosenOnce()) });
    }],
    ['POST', /^\/api\/plex\/sign-in$/, async (_req, res) => sendJson(res, 200, await plex.startSignIn())],
    ['GET', /^\/api\/plex\/sign-in$/, async (_req, res) => sendJson(res, 200, await plex.checkSignIn())],
    ['GET', /^\/api\/libraries$/, async (_req, res) => sendJson(res, 200, { libraries: await libraries.describe() })],
    ['POST', /^\/api\/libraries$/, async (req, res) => {
      await libraries.choose(await body(req));
      sendJson(res, 200, { ok: true });
    }],

    ['GET', /^\/api\/movies$/, async (_req, res, _m, url) => sendJson(res, 200, await movies.search(url.searchParams))],
    ['GET', /^\/api\/movies\/rows$/, async (_req, res) => sendJson(res, 200, await movies.rows())],
    ['GET', /^\/api\/movies\/filters$/, async (_req, res) => sendJson(res, 200, await movies.filters())],
    ['GET', /^\/api\/movies\/(\d+)$/, async (_req, res, m) => sendJson(res, 200, await movie.page(m[1] ?? ''))],
    ['GET', /^\/api\/movies\/(\d+)\/play$/, async (_req, res, m, url) => sendJson(res, 200, await movie.play(m[1] ?? '', url.searchParams.get('extra') ?? ''))],
    ['POST', /^\/api\/movies\/(\d+)\/progress$/, async (req, res, m) => {
      await movie.progress(m[1] ?? '', await body(req));
      sendJson(res, 200, { ok: true });
    }],
    ['POST', /^\/api\/movies\/(\d+)\/watched$/, async (req, res, m) => {
      await movie.setWatched(m[1] ?? '', (await body(req)).watched === true);
      sendJson(res, 200, { ok: true });
    }],
    ['POST', /^\/api\/movies\/(\d+)\/anime$/, async (req, res, m) => {
      const { id } = await movies.find(m[1] ?? '');
      await anime.correct(id, (await body(req)).anime === true);
      sendJson(res, 200, { ok: true });
    }],
    ['GET', /^\/api\/movies\/(\d+)\/matches$/, async (_req, res, m, url) => sendJson(res, 200, await movie.matches(m[1] ?? '', url.searchParams.get('name') ?? ''))],
    ['POST', /^\/api\/movies\/(\d+)\/match$/, async (req, res, m) => {
      const { guid, name } = await body(req);
      sendJson(res, 200, await movie.match(m[1] ?? '', String(guid ?? ''), String(name ?? '')));
    }],

    ['GET', /^\/api\/(shows|anime)$/, async (_req, res, m, url) => sendJson(res, 200, await shows.search(section(m), url.searchParams))],
    ['GET', /^\/api\/(shows|anime)\/rows$/, async (_req, res, m) => sendJson(res, 200, await shows.rows(section(m)))],
    ['GET', /^\/api\/(shows|anime)\/filters$/, async (_req, res, m) => sendJson(res, 200, await shows.filters(section(m)))],
    ['GET', /^\/api\/shows\/(\d+)$/, async (_req, res, m) => sendJson(res, 200, await show.page(m[1] ?? ''))],
    ['GET', /^\/api\/shows\/(\d+)\/play$/, async (_req, res, m, url) => sendJson(res, 200, await show.extras.play(m[1] ?? '', url.searchParams.get('extra') || '0'))],
    ['POST', /^\/api\/shows\/(\d+)\/watched$/, async (req, res, m) => {
      const { watched, season } = await body(req);
      await show.setWatched(m[1] ?? '', watched === true, String(season ?? ''));
      sendJson(res, 200, { ok: true });
    }],
    ['POST', /^\/api\/shows\/(\d+)\/anime$/, async (req, res, m) => {
      const { id } = await shows.find(m[1] ?? '');
      await anime.correct(id, (await body(req)).anime === true);
      sendJson(res, 200, { ok: true });
    }],
    ['GET', /^\/api\/shows\/(\d+)\/matches$/, async (_req, res, m, url) => sendJson(res, 200, await show.matches(m[1] ?? '', url.searchParams.get('name') ?? ''))],
    ['POST', /^\/api\/shows\/(\d+)\/match$/, async (req, res, m) => {
      const { guid, name } = await body(req);
      sendJson(res, 200, await show.match(m[1] ?? '', String(guid ?? ''), String(name ?? '')));
    }],
    ['GET', /^\/api\/episodes\/(\d+)\/play$/, async (_req, res, m) => sendJson(res, 200, await show.play(m[1] ?? ''))],
    ['POST', /^\/api\/episodes\/(\d+)\/progress$/, async (req, res, m) => {
      await show.videos.progress(m[1] ?? '', await body(req));
      sendJson(res, 200, { ok: true });
    }],

    ['GET', /^\/api\/(movies|episodes)\/(\d+)\/subtitles\/(\d+)$/, async (_req, res, m, url) => {
      const found = await videosOf(m[1]).subtitles(m[2] ?? '', m[3] ?? '', Number(url.searchParams.get('at')) || 0);
      sendJson(res, 200, { done: found.done(), cues: found.cues() });
    }],
    ['GET', /^\/api\/(movies|episodes)\/(\d+)\/subtitles\/(\d+)\/(\d+)$/, async (_req, res, m) => {
      const bytes = await (await videosOf(m[1]).subtitles(m[2] ?? '', m[3] ?? '')).picture(Number(m[4]));
      if (!bytes) return sendJson(res, 404, { error: 'no such picture' });
      sendPicture(res, bytes);
    }],
    ['GET', /^\/api\/(movies|episodes)\/(\d+)\/subtitles\/internet$/, async (_req, res, m) => sendJson(res, 200, await videosOf(m[1]).findSubtitles(m[2] ?? ''))],
    ['POST', /^\/api\/(movies|episodes)\/(\d+)\/subtitles\/internet$/, async (req, res, m) => sendJson(res, 200, await videosOf(m[1]).getSubtitles(m[2] ?? '', String((await body(req)).pick ?? '')))],
    ['GET', /^\/api\/subtitle-look$/, async (_req, res) => sendJson(res, 200, await subtitleLook.read())],
    ['POST', /^\/api\/subtitle-look$/, async (req, res) => sendJson(res, 200, await subtitleLook.change(await body(req)))],
    ['POST', /^\/api\/(movies|shows)\/(\d+)\/(trueHd|dolbyVision)$/, async (req, res, m) => {
      const { id } = await (m[1] === 'shows' ? shows : movies).find(m[2] ?? '');
      await switches.set(id, /** @type {import('./lib/switches.js').Which} */ (m[3]), (await body(req)).on === true);
      sendJson(res, 200, { ok: true });
    }],

    // For the whole show when it is an episode. The player gets the video described anew.
    ['POST', /^\/api\/(movies|shows|episodes)\/(\d+)\/language$/, async (req, res, m) => {
      const [, kind, id = ''] = m;
      const language = String((await body(req)).language ?? '').slice(0, 60);
      await switches.speak(kind === 'episodes' ? await show.showOf(id) : (await (kind === 'shows' ? shows : movies).find(id)).id, language);
      if (kind === 'shows') return sendJson(res, 200, { ok: true });
      videosOf(kind).begunAgain(id);
      sendJson(res, 200, await (kind === 'episodes' ? show : movie).play(id));
    }],
    ['POST', /^\/api\/(movies|episodes)\/(\d+)\/upscale$/, async (req, res, m) => sendJson(res, 200, await videosOf(m[1]).setUpscale(m[2] ?? '', await body(req)))],
    ['GET', /^\/stream\/(movie|episode)\/(\d+)\/upscaled(-pieces)?\.m3u8$/, async (_req, res, m) => sendList(res, await videosOf(m[1]).upscaledList(m[2] ?? '', !!m[3]))],
    ['GET', /^\/stream\/(movie|episode)\/(\d+)\/upscaled\/(\d+)\.ts$/, async (_req, res, m) => {
      // A TV that jumps drops the connection: that piece is no longer made for it.
      const left = new AbortController();
      res.once('close', () => left.abort());
      const bytes = await videosOf(m[1]).upscaledPiece(m[2] ?? '', Number(m[3]), left.signal);
      if (bytes) sendPiece(res, bytes);
      else if (!res.destroyed) sendJson(res, 404, { error: 'no longer made' });
    }],
    ['GET', /^\/stream\/(movie|episode)\/(\d+)\.m3u8$/, async (req, res, m) => sendList(res, req.method === 'HEAD' ? '' : await videosOf(m[1]).converted(m[2] ?? ''))],
    ['GET', /^\/stream\/(?:movie|episode)\/(session\/[\w-]+(?:\/\w[\w.-]*)+)$/, (req, res, m) => streams.piece(req, res, m[1] ?? '')],
    ['GET', /^\/media\/(movie|episode)\/(\d+)\/vision\.mp4$/, (req, res, m) => videosOf(m[1]).sendMp4(req, res, m[2] ?? '')],
    ['GET', /^\/media\/episode\/(\d+)$/, (req, res, m) => show.videos.send(req, res, m[1] ?? '')],
    ['GET', /^\/media\/show\/(\d+)\/extra\/(\d+)$/, (req, res, m) => show.extras.send(req, res, m[1] ?? '', m[2] ?? '')],
    ['GET', /^\/media\/movie\/(\d+)(?:\/extra\/(\d+))?$/, (req, res, m) => movie.send(req, res, m[1] ?? '', m[2] ?? '')],
    ['GET', /^\/pic\/(\d+|match)\/([\w-]+)$/, async (_req, res, m, url) => {
      const [, id = '', kind = ''] = m;
      const source = id === 'match' ? matching.picture(kind) : await (kind === 'still' || (await shows.has(id)) ? show : movie).pictureSource(id, kind);
      if (!source) return sendJson(res, 404, { error: 'no such picture' });
      sendPicture(res, await picture(source, url.searchParams, { logo: kind === 'logo' }));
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
  const later = ahead ? setTimeout(() => movie.prepareAll().catch(() => {}), AHEAD_MS) : undefined;
  server.on('close', () => {
    clearTimeout(later);
    upscale.close();
    vision.close();
  });
  return server;
}
