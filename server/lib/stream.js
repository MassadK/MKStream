// A video as Plex streams it, for sound the TV can't play: the picture is passed on as it is, the sound becomes Dolby
// Digital Plus. One at a time, as the TV plays one.
import { randomUUID } from 'node:crypto';

/** @typedef {ReturnType<typeof createStreams>} Streams */
/** @typedef {{ id: string, media: number, part: string, sound: import('./sound.js').Json }} Video media: which of its files; part: Plex's number for the file */

const AT = '/video/:/transcode/universal';
/** Plex's own idea of an LG TV would convert the picture too, so it is asked as a player that says itself what it can do. */
const PLAYER = {
  'X-Plex-Platform': 'Chrome',
  'X-Plex-Product': 'Plex Web',
  'X-Plex-Client-Profile-Name': 'generic',
  'X-Plex-Client-Profile-Extra':
    'add-transcode-target(type=videoProfile&context=streaming&protocol=hls&container=mpegts&videoCodec=h264,hevc&audioCodec=eac3,ac3)' +
    '+add-limitation(scope=videoAudioCodec&scopeName=eac3&type=upperBound&name=audio.channels&value=6&replace=true)',
};
/** A player may ask for the same start twice. */
const SAME_MS = 10_000;
const PING_MS = 30_000;
/** Left paused this long, it is given up; Play then starts it again. */
const IDLE_MS = 60 * 60_000;

/** @param {{ plex: import('./plex.js').Plex }} options */
export function createStreams({ plex }) {
  /** @type {{ id: string, of: string, at: number, used: number, list: Promise<string>, timer: NodeJS.Timeout } | null} */
  let now = null;

  /** @param {string} [video] only when it is this one's @returns {boolean} whether something ran */
  function stop(video) {
    if (!now || (video && !now.of.startsWith(`${video}/`))) return false;
    const { id, timer } = now;
    now = null;
    clearInterval(timer);
    // Plex may have ended it by itself.
    void plex.send('GET', `${AT}/stop`, { session: id }).catch(() => {});
    return true;
  }

  /** @param {string} session @param {Video} video */
  async function begin(session, { id, media, part, sound }) {
    // Plex converts the track chosen in it, the same choice its own players make.
    if (!sound.selected) await plex.send('PUT', `/library/parts/${part}`, { audioStreamID: sound.id, allParts: 1 });
    return plex.text(
      `${AT}/start.m3u8`,
      {
        path: `/library/metadata/${id}`, mediaIndex: media, partIndex: 0, protocol: 'hls', fastSeek: 1, directPlay: 0, directStream: 1, directStreamAudio: 1,
        videoResolution: '3840x2160', videoQuality: 100, maxVideoBitrate: 200_000, subtitles: 'none', audioBoost: 100, session, transcodeSessionId: session,
      },
      { ...PLAYER, 'X-Plex-Session-Identifier': session },
    );
  }

  return {
    /** The list a player starts from. @param {Video} video */
    async start(video) {
      const of = `${video.id}/${video.media}/${video.sound.id}`;
      if (now?.of === of && Date.now() - now.at < SAME_MS) return now.list;
      stop();
      const id = randomUUID();
      const timer = setInterval(() => {
        if (now && Date.now() - now.used > IDLE_MS) stop();
        else void plex.send('GET', `${AT}/ping`, { session: id }).catch(() => {});
      }, PING_MS);
      timer.unref();
      const mine = (now = { id, of, at: Date.now(), used: Date.now(), list: begin(id, video), timer });
      try {
        return await mine.list;
      } catch (e) {
        if (now === mine) stop();
        throw e;
      }
    },

    /** A piece of it, as the list names it: "session/…/base/00012.ts". @param {import('./reply.js').Req} req @param {import('./reply.js').Res} res @param {string} piece */
    async piece(req, res, piece) {
      if (!now || !piece.startsWith(`session/${now.id}/`)) return void res.writeHead(404).end();
      now.used = Date.now();
      await plex.relay(req, res, `${AT}/${piece}`);
    },

    /** What Plex says of its converting, null when it converts nothing for this video or doesn't say. @param {string} video @returns {Promise<Record<string, any> | null>} */
    async converting(video) {
      const id = now?.of.startsWith(`${video}/`) ? now.id : '';
      const all = id ? await plex.get('/transcode/sessions').catch(() => null) : null;
      return (all?.TranscodeSession ?? []).find((/** @type {Record<string, any>} */ s) => String(s.key).split('/').at(-1) === id) ?? null;
    },

    stop,
  };
}
