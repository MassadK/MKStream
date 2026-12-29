// The small print of a video that is playing: what the file is made of, and what the TV gets of it.
import { channelsText, hdrText, pictureCodec, resolutionText, sizeText, soundCodec, soundText, streams } from './words.js';

/** @typedef {Record<string, any>} Json */

/** 58,214 → "58.2 Mbps", 640 → "640 kbps", "" for nothing. @param {unknown} kbps as Plex counts it */
export function bitrateText(kbps) {
  const n = Number(kbps) || 0;
  if (n <= 0) return '';
  return n >= 1000 ? `${(n / 1000).toFixed(1)} Mbps` : `${Math.round(n)} kbps`;
}

const joined = (/** @type {unknown[]} */ words) => words.filter(Boolean).join(', ');

/** What a server's converting is known by, from what Plex says of it. @typedef {{ machine: string, sound?: Json, session?: Json | null }} Converting machine: who does it */

/** "TrueHD 7.1". @param {unknown} codec @param {unknown} channels */
const soundOf = (codec, channels) => [soundCodec(codec), channelsText(Number(channels))].filter(Boolean).join(' ');

/**
 * What the TV is sent, picture and sound apart, and who converts it.
 * @param {string} server the one it comes from @param {string} picture @param {string} sound @param {string} [by]
 * @returns {[string, string][]}
 */
const sentRows = (server, picture, sound, by = '') => /** @type {[string, string][]} */ ([['Server', server], ['Picture sent', picture], ['Sound sent', sound], ['Converted by', by]]).filter(([, value]) => value);

/**
 * Nothing is converted: neither sending an .mkv as an .mp4 nor hiding a mark changes picture or sound.
 * @param {string} server @param {Json} media @param {{ withoutVision?: boolean, repacked?: boolean }} [how]
 */
export function sentAsItIs(server, media, { withoutVision = false, repacked = false } = {}) {
  const [video] = streams(media, 1);
  const hidden = withoutVision && video && hdrText(video) !== hdrText(video, true);
  return sentRows(server, `As it is${repacked ? ', repacked as MP4 by the PC' : hidden ? ', without its Dolby Vision' : ''}`, 'As it is');
}

/** Plex converts the sound, and the picture too if it says so. @param {Converting} converting session: null until Plex tells how it goes */
export function sentByPlex({ machine, sound, session }) {
  const [picture, voice] = [session?.videoDecision === 'transcode', session ? session.audioDecision === 'transcode' : true];
  // Plex names what turns the picture around on a graphics card, and nothing when the processor does. Sound is always the processor's.
  const [reads, writes] = [!!session?.transcodeHwDecoding, !!session?.transcodeHwEncoding];
  const on = reads && writes ? 'graphics hardware' : reads || writes ? 'processor and graphics hardware' : 'processor';
  const how = !session || !(picture || voice) ? '' : picture && voice && on !== 'processor' ? `picture on ${on}, sound on processor` : picture ? on : 'processor';
  // Plex rests once it is far enough ahead of the TV, and then names a speed of 0.
  const speed = session?.throttled ? 'resting, far ahead' : Number(session?.speed) > 0 ? `${Number(session?.speed).toFixed(1)}x speed` : '';
  return sentRows(
    machine,
    picture ? `Converted, ${pictureCodec({ videoCodec: session?.sourceVideoCodec })} to ${pictureCodec({ videoCodec: session?.videoCodec })}` : 'As it is',
    voice ? `Converted, ${soundOf(sound?.codec, sound?.channels)} to ${soundOf(session?.audioCodec ?? (Number(sound?.channels ?? 6) > 2 ? 'eac3' : 'ac3'), session?.audioChannels)}` : 'As it is',
    picture || voice ? joined([machine, how, speed]) : '',
  );
}

/** The PC's own graphics card enlarges it. @param {string} server @param {Json} media @param {Json | undefined} sound @param {boolean} kept whether the sound is passed on */
export function sentUpscaled(server, media, sound, kept) {
  return sentRows(
    server,
    `Converted, ${joined([resolutionText(media), pictureCodec(media)]).replace(',', '')} to 4K HEVC, upscaled`,
    !sound ? '' : kept ? 'As it is' : `Converted, ${soundOf(sound.codec, sound.channels)} to ${soundOf('eac3', Math.min(6, Number(sound.channels ?? 2)))}`,
    kept || !sound ? 'The PC, graphics card' : 'The PC, picture on graphics card, sound on processor',
  );
}

/** This PC turns the picture into one the TV can play. @param {string} server @param {Json} media @param {Json | undefined} sound @param {boolean} kept whether the sound is passed on */
export function sentConverted(server, media, sound, kept) {
  const bits = streams(media, 1)[0]?.bitDepth;
  return sentRows(
    server,
    `Converted, ${pictureCodec(media)}${bits ? ` ${bits} bit` : ''} to HEVC 8 bit, the same size`,
    !sound ? '' : kept ? 'As it is' : `Converted, ${soundOf(sound.codec, sound.channels)} to ${soundOf('eac3', Math.min(6, Number(sound.channels ?? 2)))}`,
    'The PC',
  );
}

/**
 * Name and value, only those Plex knows.
 * @param {Json} media the file @param {Json | undefined} sound the track that plays @param {[string, string][]} sent what the TV gets of it
 * @param {boolean} [withoutVision] whether its Dolby Vision is hidden from the TV
 * @returns {[string, string][]}
 */
export function statsOf(media, sound, sent, withoutVision = false) {
  const [video] = streams(media, 1);
  const size = Number(media.width) > 0 && Number(media.height) > 0 ? `${media.width} x ${media.height}` : '';
  const fps = Number(video?.frameRate) > 0 ? `${Number(Number(video?.frameRate).toFixed(3))} fps` : '';
  /** @type {[string, string][]} */
  const rows = [
    ['Resolution', joined([size, resolutionText(media)])],
    ['Picture', joined([pictureCodec(media), video?.bitDepth ? `${video.bitDepth} bit` : '', fps, video ? hdrText(video, withoutVision) || 'SDR' : ''])],
    ['Bitrate', joined([bitrateText(media.bitrate), video?.bitrate ? `picture ${bitrateText(video.bitrate)}` : ''])],
    ['Sound', joined([sound ? soundText(sound) : '', bitrateText(sound?.bitrate)])],
    ['File', joined([String(media.container ?? '').toUpperCase(), media.Part?.[0]?.size ? sizeText(Number(media.Part[0].size)) : ''])],
    ...sent,
  ];
  return rows.filter(([, value]) => value);
}
