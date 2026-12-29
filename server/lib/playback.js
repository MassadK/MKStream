// Playing a film, an episode or an extra, and keeping its place in Plex.
import { captionsOf } from './captions.js';
import { extrasOf, problem } from './details.js';
import { sendFile } from './media.js';
import { openMatroska } from './matroska.js';
import { onlySoundOfMp4, plainMp4 } from './mp4.js';
import { animeVoices, languagesOf, pickSound, soundChoice } from './sound.js';
import { sentAsItIs, sentByPlex, sentUpscaled, statsOf } from './stats.js';
import { visionSwitch } from './switches.js';
import { PASSED_ON, SIZE, listOf, mainListOf, planOf } from './upscale.js';
import { bestMedia, hdrText, languageOf, resolutionText, streams } from './words.js';

/** @typedef {Record<string, any>} Json */
/** @typedef {ReturnType<typeof createPlayback>} Playback */

/** What every kind of video is played with. @typedef {{ streams: import('./stream.js').Streams, captions: ReturnType<typeof import('./captions.js').createCaptions>, saved: import('./saved-subtitles.js').SavedSubtitles, search: ReturnType<typeof import('./subtitle-search.js').createSubtitleSearch>, upscale: import('./upscale.js').Upscale, vision: import('./vision.js').Vision, server: string }} Tools server: its id, as two servers number their videos alike */

/** Watched from here on, as Plex counts it. */
const WATCHED_AT = 0.9;
export const LIBRARY = 'com.plexapp.plugins.library';

/** Where the credits at the end begin, 0 when Plex hasn't found them. @param {Json} item */
export function creditsAt(item) {
  const credits = (item.Marker ?? []).filter((/** @type {Json} */ m) => m.type === 'credits');
  const last = credits.find((/** @type {Json} */ m) => m.final) ?? credits.at(-1);
  // A marker in the first half isn't the end of anything.
  return last && last.startTimeOffset > Number(item.duration ?? 0) / 2 ? Number(last.startTimeOffset) : 0;
}

/** The opening, null when Plex hasn't found it. @param {Json} item */
export function introOf(item) {
  const m = (item.Marker ?? []).find((/** @type {Json} */ x) => x.type === 'intro');
  return m ? { fromMs: Number(m.startTimeOffset), toMs: Number(m.endTimeOffset) } : null;
}

/** From where on it counts as watched. @param {Json} item */
function doneAt(item) {
  const [most, credits] = [Number(item.duration ?? 0) * WATCHED_AT, creditsAt(item)];
  return credits ? Math.min(most, credits) : most;
}

/**
 * @param {{ plex: import('./plex.js').Plex, tools: Tools, api: string, media: string, stream?: string, full: (id: string, again?: boolean) => Promise<Json>,
 *   listed: (id: string) => Promise<Json>, watchedChanged?: (id: string) => Promise<void>, wanted?: (id: string) => Promise<{ trueHd: boolean, dolbyVision: boolean, language?: string }>,
 *   isAnime?: (id: string) => Promise<boolean> }} options
 *   api, media, stream: where the TV finds these, "/api/movies", "/media/movie" and "/stream/movie"; full: everything Plex knows about one, only
 *   when it is in a chosen library; listed: what the lists show of it, corrected here at once
 */
export function createPlayback({ plex, tools: { streams: converted, captions, saved, search, upscale, vision: repacked, server }, api, media: mediaAt, stream: streamAt = '', full: inPlex, listed, watchedChanged = async () => {}, wanted = async () => ({ trueHd: false, dolbyVision: false }), isAnime = async () => false }) {
  /** @param {string} id @param {boolean} [again] */
  const full = async (id, again) => saved.addTo(id, await inPlex(id, again));
  /** Those that reached the end in this play. @type {Set<string>} */
  const finished = new Set();

  /** @param {string} id @param {boolean} on */
  async function setWatched(id, on) {
    const item = await listed(id);
    await plex.send('GET', on ? '/:/scrobble' : '/:/unscrobble', { key: id, identifier: LIBRARY });
    delete item.viewOffset;
    item.viewCount = on ? (item.viewCount ?? 0) + 1 : 0;
    if (on) item.lastViewedAt = Math.floor(Date.now() / 1000);
    await watchedChanged(id);
  }

  /** The file to play, its sound, and what to change in it so the TV plays that one. @param {string} id @param {Json} item */
  async function chosen(id, item) {
    const media = bestMedia(item);
    const { trueHd, dolbyVision, language } = await wanted(id);
    const sounds = media ? streams(media, 2) : [];
    const { alone, ...sound } = pickSound(sounds, trueHd, language || (sounds.length > 1 && (await isAnime(id)) ? animeVoices(sounds) : ''));
    // The TV picks among several in its own way, so it finds only the right one.
    const others = media && sound.sound && !sound.convert && sounds.length > 1 ? await hidden(media, 'sound', Number(sound.sound.index ?? -1)) : [];
    // They can't be hidden, and the TV would surely take another: Plex sends the right one.
    const convert = sound.convert || (alone && !others);
    // Turning Dolby Vision on turns TrueHD off, so only sound that can't do without converting stands in its way.
    const vision = visionSwitch(media && streams(media, 1)[0], dolbyVision, convert && !sound.trueHd?.on);
    const here = await plex.here(media?.Part?.[0]);
    // Out of an .mkv it takes going through the whole file, which only the PC's own disk is fast enough for.
    const away = vision && !vision.why && !here && media.container === 'mkv';
    const all = languagesOf(sounds);
    return { media, here, ...sound, convert, vision: away ? { on: false, why: "This one isn't on this PC, so it plays in HDR10." } : vision, others: others ?? [], languages: all.length > 1 && sound.sound ? { now: languageOf(sound.sound), all } : null };
  }

  /**
   * The file's tracks for an MP4 with its Dolby Vision, null when it needs none: the TV knows Dolby Vision in an .mp4, but plays an .mkv as HDR10.
   * @param {Awaited<ReturnType<typeof chosen>>} choice @returns {import('./vision.js').Source | null}
   */
  function mp4Of({ media, here, sound, vision }) {
    const picture = media && streams(media, 1)[0];
    if (!vision || (vision.why && !vision.on) || media.container !== 'mkv' || !here) return null;
    return { file: String(media.Part[0].file), picture: Number(picture?.index ?? 0), sound: sound ? Number(sound.index ?? 1) : -1 };
  }

  /** What to change in the files played last, by where they are and what is hidden. @type {Map<string, Promise<import('./matroska.js').Patch[] | null>>} */
  const patches = new Map();
  /**
   * Hides a file's Dolby Vision, or its soundtracks but one. null when that can't be done.
   * @param {Json} media @param {'vision' | 'sound'} what @param {number} [index] the soundtrack that stays
   */
  function hidden(media, what, index = -1) {
    const file = String(media.Part?.[0]?.file ?? '');
    // A better copy may take the place of a file, under the same name.
    const key = `${what}/${index}/${media.Part?.[0]?.size ?? ''}/${file}`;
    const [mkv, mp4] = [media.container === 'mkv', ['mp4', 'mov'].includes(String(media.container))];
    const own = plex.file(media.Part?.[0] ?? {});
    const find = async () => {
      if (what === 'vision') return mkv ? (await openMatroska(own)).noDolbyVision : plainMp4(own);
      return mkv ? (await openMatroska(own)).onlySound(index) : mp4 ? onlySoundOfMp4(own, index) : null;
    };
    const found = patches.get(key) ?? find();
    patches.delete(key);
    patches.set(key, found);
    if (patches.size > 40) patches.delete(/** @type {string} */ (patches.keys().next().value));
    return found.catch((e) => {
      patches.delete(key);
      console.error(`${what === 'vision' ? "Dolby Vision can't be turned off" : "The other soundtracks can't be hidden"}: ${e.message}`);
      return null;
    });
  }

  /** The TV's own word for how long a video is, where Plex has none. @type {Map<string, number>} */
  const lengths = new Map();

  /** @param {string} id */
  const upscaledId = (id) => `${server}/${id}`;

  /** Which of the asks to upscale a video is the last one: it takes a while, and may be taken back meanwhile. @type {Map<string, number>} */
  const upscaleAsks = new Map();
  /** @param {string} id @returns {number} */
  const newAsk = (id) => (upscaleAsks.set(id, (upscaleAsks.get(id) ?? 0) + 1), upscaleAsks.get(id) ?? 0);
  /** @param {string} id */
  const stopUpscale = (id) => (newAsk(id), upscale.stop(upscaledId(id)));

  /** What upscaling needs to know of an anime video. @param {string} id @param {number} [from] the piece the TV's list begins with */
  async function enlarged(id, from = 0) {
    const item = await full(id);
    const { media, here, sound } = await chosen(id, item);
    const part = media?.Part?.[0];
    if (!part?.key || !(await isAnime(id))) throw problem('Upscale is for anime.', 404);
    const [picture] = streams(media, 1);
    if (hdrText(picture)) throw problem("This one is in HDR, and upscaling would lose that. It plays as it is.", 409);
    const lengthMs = Number(media.duration ?? item.duration) || lengths.get(id) || 0;
    if (!lengthMs) throw problem("The length of this video isn't known yet. Try again once it plays.", 409);
    return {
      tall: Number(media.height ?? 0),
      video: {
        id: upscaledId(id),
        from,
        file: here ? String(part.file) : (/** @type {import('./reply.js').Req} */ req, /** @type {import('./reply.js').Res} */ res) => plex.relay(req, res, String(part.key)),
        lengthMs,
        fps: Number(picture?.frameRate ?? 0),
        picture: Number(picture?.index ?? -1),
        sound: sound ? { index: Number(sound.index ?? -1), codec: String(sound.codec), channels: Number(sound.channels ?? 2) } : picture ? null : { index: -1, codec: '', channels: 2 },
      },
    };
  }

  /** What Plex is being told of videos that ended, so none is started before it knows. */
  let freeing = Promise.resolve();
  /**
   * Tells Plex that a video isn't playing any more, with the place it has there now. Until then Plex refuses to convert the same video again.
   * @param {string} id
   */
  function free(id) {
    const told = freeing.then(async () => {
      const item = await full(id, true);
      await plex.send('GET', '/:/timeline', { ratingKey: id, key: `/library/metadata/${id}`, identifier: LIBRARY, state: 'stopped', time: Number(item.viewOffset ?? 0), duration: Number(item.duration ?? 0) });
    });
    freeing = told.catch(() => {});
    return told;
  }

  /** @param {string} id @returns {Promise<import('./stream.js').Video>} */
  async function toConvert(id) {
    const item = await full(id);
    const { media, sound } = await chosen(id, item);
    if (!media?.Part?.[0] || !sound) throw problem('Plex has no file for this one.', 404);
    return { id, media: item.Media.indexOf(media), part: String(media.Part[0].id), sound };
  }

  /** Its subtitles as the TV gets them. @param {string} id @param {Json} media */
  const tracks = (id, media) => captionsOf(media).map((s) => ({ path: `${api}/${id}/subtitles/${s.id}`, label: s.label, preferred: s.preferred, source: s.source, picture: s.picture }));

  /** @param {string} id @returns {import('./subtitle-search.js').Look} */
  const playing = (id) => async (again) => {
    const item = await full(id, again);
    const media = bestMedia(item);
    if (!media?.Part?.[0]) throw problem('Plex has no file for this one.', 404);
    return { item, media };
  };

  return {
    setWatched,

    /** How the converting that runs for it goes, for the small print. @param {string} id @param {boolean} upscaled the TV plays the upscaled one */
    async sent(id, upscaled) {
      const { media, sound } = await chosen(id, await full(id));
      if (upscaled) return sentUpscaled(plex.machine, media, sound, !!sound && PASSED_ON.has(String(sound.codec)));
      return sentByPlex({ machine: plex.machine, sound, session: await converted.converting(id) });
    },

    /** Subtitles for it on the internet. @param {string} id @param {{ again?: boolean, only?: string }} [how] */
    findSubtitles: (id, how) => search.find(id, playing(id), how),

    /** Adds one of those found to the video. @param {string} id @param {string} pick chosen: the new one's path */
    async getSubtitles(id, pick) {
      const { media, track } = await search.get(id, pick, playing(id));
      // A site that is out of order sends a few words in place of the subtitles.
      if (!(await captions(await full(id), track)).cues().length) throw problem('The site sent an empty file. Try another one.', 502);
      return { subtitles: tracks(id, media), chosen: `${api}/${id}/subtitles/${track}` };
    },

    /**
     * Turns upscaling on or off, for this video and the next ones. On, it answers once the first pieces are made.
     * @param {string} id @param {{ on?: unknown, atMs?: unknown, lengthMs?: unknown }} asked
     */
    async setUpscale(id, { on, atMs, lengthMs }) {
      if (on !== true) {
        stopUpscale(id);
        return upscale.set(false).then(() => ({}));
      }
      const ask = newAsk(id);
      if (Number(lengthMs) > 0) lengths.set(id, Math.round(Number(lengthMs)));
      const { video, tall } = await enlarged(id);
      const { from, fromMs, begin } = await upscale.prepare(video, Number(atMs) || 0);
      if (ask !== upscaleAsks.get(id)) {
        upscale.stop(upscaledId(id));
        throw problem('Upscaling was turned off.', 409);
      }
      await upscale.set(true);
      return { path: `${streamAt}/${id}/upscaled${from ? `-${from}` : ''}.m3u8`, fromMs, begin, ...SIZE, note: tall >= SIZE.height * 0.9 ? 'This one is already 4K, so upscaling adds little.' : '' };
    },

    /** The lists the TV plays the upscaled video from. @param {string} id @param {boolean} pieces the list of the pieces, not the first one @param {number} from the piece it begins with */
    async upscaledList(id, pieces, from) {
      const plan = planOf((await enlarged(id)).video);
      const name = (/** @type {string} */ what) => `${what}${from ? `-${from}` : ''}`;
      // What Plex converted for it until now is over.
      if (!pieces) converted.stop(id);
      return pieces ? listOf(plan, name('upscaled'), from) : mainListOf(plan, `${name('upscaled-pieces')}.m3u8`);
    },

    /** @param {string} id @param {number} n @param {AbortSignal} left the TV went away @param {number} from the piece its list begins with */
    upscaledPiece: async (id, n, left, from) => upscale.piece((await enlarged(id, from)).video, n, left),

    /** For the title's page: the switches and languages it has, null for those it hasn't. @param {string} id @param {Json} item */
    async switches(id, item) {
      const choice = await chosen(id, item);
      const { trueHd, vision, languages } = choice;
      const source = mp4Of(choice);
      // Also while it is off, so it is ready when it is turned on.
      const got = source && (await repacked.prepare(source, vision?.on));
      if (got?.state === 'failed') return { trueHd, languages, dolbyVision: { on: false, why: got.why } };
      return { trueHd, languages, dolbyVision: got?.state === 'preparing' ? { ...vision, wait: true } : vision };
    },

    /** Gets a video's Dolby Vision ready that may be wanted soon. @param {string} id @param {boolean} [always] also when it is turned off */
    async ahead(id, always = false) {
      const choice = await chosen(id, await full(id));
      const source = choice.vision?.on || always ? mp4Of(choice) : null;
      if (source) await repacked.prepare(source, false);
    },

    /** Sends the file as an MP4 with its Dolby Vision. @param {import('./reply.js').Req} req @param {import('./reply.js').Res} res @param {string} id */
    async sendMp4(req, res, id) {
      const source = mp4Of(await chosen(id, await full(id)));
      if (!source) throw problem('This one is played as it is.', 404);
      await sendFile(req, res, source.file, await repacked.head(source), 'video/mp4');
    },

    /** Something about it was chosen anew: what the PC makes of it for the TV begins again. @param {string} id */
    begunAgain(id) {
      converted.stop(id);
      stopUpscale(id);
    },

    /** What Plex would convert of it, and what the file is made of: to find out why. @param {string} id @param {string} way */
    async decision(id, way) {
      const video = await toConvert(id);
      const item = await full(id);
      const [picture] = streams(item.Media[video.media], 1);
      const { codec, profile, level, bitDepth, refFrames, width, height, bitrate } = picture ?? {};
      return { file: { container: item.Media[video.media].container, codec, profile, level, bitDepth, refFrames, width, height, bitrate, sound: video.sound.codec, channels: video.sound.channels }, plex: await converted.decision(video, way) };
    },

    /** The list that Plex's converted stream starts from. @param {string} id */
    async converted(id) {
      const video = await toConvert(id);
      await freeing;
      return converted.start(video).catch(async (e) => {
        if (e.answered !== 400) throw e;
        // It still counts as playing, because its end never reached Plex: the TV was unplugged, or the PC started again.
        console.log(`Plex refused to convert ${id}: told it that the last play is over, and asked again.`);
        await free(id);
        return converted.start(video);
      });
    },

    /** What the TV's player needs. @param {string} id @param {string} [extra] an extra's number, '' for the video itself */
    async play(id, extra = '') {
      const item = await full(id, extra === '');
      const what = extra === '' ? item : extrasOf(item)[Number(extra)];
      const media = what && (extra === '' ? bestMedia(what) : what.Media[0]);
      if (!media?.Part?.[0]) throw problem('Plex has no file for this one.', 404);
      const choice = extra === '' ? await chosen(id, item) : null;
      const { sound, convert, vision, languages } = choice ?? { sound: streams(media, 2)[0], convert: false, vision: null, languages: null };
      const sounds = streams(media, 2);
      if (choice && sounds.length > 1) console.log(soundChoice(sounds, sound, (await wanted(id)).language ?? ''));
      const source = choice && vision?.on ? mp4Of(choice) : null;
      const got = source && (await repacked.prepare(source, true));
      const asMp4 = got?.state === 'ready';
      const withoutVision = !!vision && (!vision.on || (!!got && !asMp4));
      const own = `${id}${extra === '' ? '' : `/extra/${extra}`}`;
      return {
        title: String(what.title),
        path: asMp4 ? `${mediaAt}/${id}/vision.mp4` : convert ? `${streamAt}/${id}.m3u8` : `${mediaAt}/${own}`,
        art: '',
        facts: [resolutionText(media)].filter(Boolean),
        about: '',
        width: Number(media.width ?? 0),
        height: Number(media.height ?? 0),
        durationMs: Number(media.duration ?? what.duration ?? 0),
        resumeMs: extra === '' ? Number(item.viewOffset ?? 0) : 0,
        progress: extra === '' ? `${api}/${id}/progress` : '',
        note: got?.state === 'preparing' ? `The PC is still getting the Dolby Vision ready (${Math.round(got.done * 100)}%). It plays in HDR10 this time.` : got?.state === 'failed' ? got.why : '',
        upscale: extra === '' && (await isAnime(id)) ? { ask: `${api}/${id}/upscale`, on: (await upscale.on()) && !hdrText(streams(media, 1)[0]) } : null,
        subtitles: extra === '' ? tracks(id, media) : [],
        subtitleSearch: extra === '' ? `${api}/${id}/subtitles/internet` : '',
        languages,
        hdr: hdrText(streams(media, 1)[0], withoutVision) !== '',
        stats: statsOf(media, sound, convert ? sentByPlex({ machine: plex.machine, sound }) : sentAsItIs(plex.machine, media, { withoutVision, repacked: asMp4 }), withoutVision),
      };
    },

    /** Sends the file itself. @param {import('./reply.js').Req} req @param {import('./reply.js').Res} res @param {string} id @param {string} [extra] */
    async send(req, res, id, extra = '') {
      const item = await full(id);
      const { media, vision, others } = extra === '' ? await chosen(id, item) : { media: extrasOf(item)[Number(extra)]?.Media[0], vision: null, others: [] };
      const key = media?.Part?.[0]?.key;
      if (!key) throw problem('Plex has no file for this one.', 404);
      await plex.relay(req, res, String(key), [...others, ...((vision && !vision.on && (await hidden(media, 'vision'))) || [])]);
    },

    /** One of its subtitles, as timed lines or timed pictures. @param {string} id @param {string} track @param {number} [from] where the video is, ms */
    subtitles: async (id, track, from) => captions(await full(id), track, from),

    /** The TV says where it is, so Plex can go on from there on any device. @param {string} id @param {{ state?: unknown, timeMs?: unknown, lengthMs?: unknown }} told */
    async progress(id, told) {
      const ended = told.state === 'left' || told.state === 'stopped';
      const wasConverted = ended && converted.stop(id);
      if (ended) stopUpscale(id);
      // Left before its picture came: its place stays where it was.
      if (told.state === 'left') return wasConverted ? free(id) : undefined;
      const [item, all] = [await listed(id), await full(id)];
      const state = ['playing', 'paused', 'stopped'].includes(String(told.state)) ? String(told.state) : 'playing';
      // Plex knows no length for a file it hasn't looked into: the TV's player does.
      const duration = Number(item.duration) || Math.max(0, Math.round(Number(told.lengthMs) || 0));
      const time = Math.max(0, Math.round(Number(told.timeMs) || 0));
      const done = duration > 0 && time >= doneAt({ ...all, duration });
      // It counts as watched already: a place in its credits would bring it back to Continue watching.
      if (done && finished.has(id)) return wasConverted ? free(id) : undefined;
      await plex.send('GET', '/:/timeline', { ratingKey: id, key: `/library/metadata/${id}`, identifier: LIBRARY, state, time, duration });
      if (done) {
        finished.add(id);
        return setWatched(id, true).catch((e) => {
          // Tried again with the next word from the TV.
          finished.delete(id);
          throw e;
        });
      }
      finished.delete(id);
      item.viewOffset = time;
      item.lastViewedAt = Math.floor(Date.now() / 1000);
    },
  };
}
