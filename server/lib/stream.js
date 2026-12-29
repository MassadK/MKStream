// A video as Plex streams it, for sound the TV can't play: the picture is passed on as it is, the sound becomes Dolby
// Digital Plus. One at a time, as the TV plays one.
import { randomUUID } from 'node:crypto';

/** @typedef {ReturnType<typeof createStreams>} Streams */
/** @typedef {{ id: string, media: number, part: string, sound: import('./sound.js').Json }} Video media: which of its files; part: Plex's number for the file */

const AT = '/video/:/transcode/universal';
/** Plex's own idea of an LG TV would convert the picture too, so it is asked as a player that says itself what it can do. */
const PLAYER = { 'X-Plex-Platform': 'Chrome', 'X-Plex-Product': 'Plex Web', 'X-Plex-Client-Profile-Name': 'generic' };
/**
 * What it can play. Without "replace" Plex keeps a target of its own of the same kind, and ours counts for nothing.
 * @param {boolean} replace @param {number} [channels] the track's: Plex's encoder for Dolby Digital Plus makes 5.1 of stereo, with four silent channels, so stereo becomes Dolby Digital @param {string} [more]
 */
const able = (replace, channels = 6, more = '') =>
  `add-transcode-target(type=videoProfile&context=streaming&protocol=hls&container=mpegts&videoCodec=h264,hevc&audioCodec=${channels > 2 ? 'eac3,' : ''}ac3${replace ? '&replace=true' : ''})` +
  `+add-limitation(scope=videoAudioCodec&scopeName=${channels > 2 ? 'eac3' : 'ac3'}&type=upperBound&name=audio.channels&value=${channels}&replace=true)` +
  // The TV plays HEVC in 10 bit, which Plex would turn into H.264 otherwise, but not H.264 in 10 bit, which Plex may pass on.
  `${replace ? '+add-limitation(scope=videoCodec&scopeName=hevc&type=upperBound&name=video.bitDepth&value=10&replace=true)+add-limitation(scope=videoCodec&scopeName=h264&type=upperBound&name=video.bitDepth&value=8&replace=true)+add-limitation(scope=videoCodec&scopeName=h264&type=upperBound&name=video.level&value=52&replace=true)' : ''}${more}`;
const usual = (/** @type {Video} */ { sound }) => able(true, Math.min(6, Math.max(2, Number(sound.channels) || 6)));
/** Other ways to say it, only to see what Plex makes of them. @type {Record<string, string>} */
const ALSO = {
  before: able(false),
  'ten-bit': able(true, 6, '+add-limitation(scope=videoCodec&scopeName=h264&type=upperBound&name=video.bitDepth&value=10&replace=true)'),
};
/** Plex knows by then what it converts. */
const TELL_MS = 5000;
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

  /** How Plex is asked for a video. @param {string} session @param {Video} video @param {string} [can] @returns {[Record<string, string | number>, Record<string, string>]} */
  const order = (session, video, can = usual(video)) => [
    {
      path: `/library/metadata/${video.id}`, mediaIndex: video.media, partIndex: 0, protocol: 'hls', fastSeek: 1, directPlay: 0, directStream: 1, directStreamAudio: 1,
      videoResolution: '3840x2160', videoQuality: 100, maxVideoBitrate: 200_000, subtitles: 'none', audioBoost: 100, session, transcodeSessionId: session,
    },
    { ...PLAYER, 'X-Plex-Client-Profile-Extra': can, 'X-Plex-Session-Identifier': session },
  ];

  /** @param {string} session @param {Video} video */
  async function begin(session, video) {
    const { part, sound } = video;
    // Plex converts the track chosen in it, the same choice its own players make.
    if (!sound.selected) await plex.send('PUT', `/library/parts/${part}`, { audioStreamID: sound.id, allParts: 1 });
    return plex.text(`${AT}/start.m3u8`, ...order(session, video));
  }

  /** What Plex says of its converting. @param {string} session @returns {Promise<Record<string, any> | null>} */
  async function sessionOf(session) {
    const all = await plex.get('/transcode/sessions').catch(() => null);
    return (all?.TranscodeSession ?? []).find((/** @type {Record<string, any>} */ s) => String(s.key).split('/').at(-1) === session) ?? null;
  }

  /** For the log: whether Plex passes the picture on, as it should. @param {string} session */
  async function tell(session) {
    if (now?.id !== session) return;
    const s = await sessionOf(session);
    if (s) console.log(`converted: picture ${s.videoDecision}, ${s.sourceVideoCodec} to ${s.videoCodec}. Sound ${s.audioDecision}, ${s.sourceAudioCodec} to ${s.audioCodec}, ${s.audioChannels} channels`);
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
        const list = await mine.list;
        setTimeout(() => void tell(id), TELL_MS).unref();
        return list;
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
      return now?.of.startsWith(`${video}/`) ? sessionOf(now.id) : null;
    },

    /** What Plex would do with a video, without starting anything. @param {Video} video @param {string} way one of ALSO @param {string} [can] or what the TV can play in Plex's own words, to try others */
    async decision(video, way, can = '') {
      const id = randomUUID();
      const [params, sent] = order(id, video, can || ALSO[way]);
      const said = JSON.parse(await plex.text(`${AT}/decision`, params, sent)).MediaContainer ?? {};
      const medium = said.Metadata?.[0]?.Media?.[0];
      const only = (/** @type {Record<string, any>} */ s) => ({ kind: s.streamType === 1 ? 'picture' : 'sound', decision: s.decision, codec: s.codec, bitDepth: s.bitDepth, profile: s.profile, level: s.level, channels: s.channels });
      return {
        way: can ? 'own words' : way in ALSO ? way : 'now', chosenInPlex: !!video.sound.selected, general: said.generalDecisionText, converting: said.transcodeDecisionText,
        streams: (medium?.Part?.[0]?.Stream ?? []).filter((/** @type {Record<string, any>} */ s) => s.streamType < 3).map(only),
      };
    },

    stop,
  };
}
