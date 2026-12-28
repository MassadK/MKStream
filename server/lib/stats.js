// The small print of a video that is playing: what the file is made of, and what the TV gets of it.
import { hdrText, pictureCodec, resolutionText, sizeText, soundText, streams } from './words.js';

/** @typedef {Record<string, any>} Json */

/** 58,214 → "58.2 Mbps", 640 → "640 kbps", "" for nothing. @param {unknown} kbps as Plex counts it */
export function bitrateText(kbps) {
  const n = Number(kbps) || 0;
  if (n <= 0) return '';
  return n >= 1000 ? `${(n / 1000).toFixed(1)} Mbps` : `${Math.round(n)} kbps`;
}

const joined = (/** @type {unknown[]} */ words) => words.filter(Boolean).join(', ');

/**
 * Name and value, only those Plex knows.
 * @param {Json} media the file @param {Json | undefined} sound the track that plays @param {boolean} converted whether Plex converts the sound
 * @param {boolean} [withoutVision] whether its Dolby Vision is hidden from the TV
 * @param {boolean} [repacked] whether the PC sends the .mkv as an .mp4
 * @returns {[string, string][]}
 */
export function statsOf(media, sound, converted, withoutVision = false, repacked = false) {
  const [video] = streams(media, 1);
  const size = Number(media.width) > 0 && Number(media.height) > 0 ? `${media.width} x ${media.height}` : '';
  const fps = Number(video?.frameRate) > 0 ? `${Number(Number(video?.frameRate).toFixed(3))} fps` : '';
  /** @type {[string, string][]} */
  const rows = [
    ['Resolution', joined([size, resolutionText(media)])],
    ['Picture', joined([pictureCodec(media), video?.bitDepth ? `${video.bitDepth} bit` : '', fps, video ? hdrText(video, withoutVision) || 'SDR' : ''])],
    ['Bitrate', joined([bitrateText(media.bitrate), video?.bitrate ? `picture ${bitrateText(video.bitrate)}` : ''])],
    ['Sound', joined([sound ? soundText(sound) : '', bitrateText(sound?.bitrate)])],
    ['Playing', converted ? 'Sound converted by Plex, picture as it is' : repacked ? 'Sent as MP4 by the PC, picture and sound as they are' : 'The file as it is'],
    ['File', joined([String(media.container ?? '').toUpperCase(), media.Part?.[0]?.size ? sizeText(Number(media.Part[0].size)) : ''])],
  ];
  return rows.filter(([, value]) => value);
}
