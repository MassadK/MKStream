// The subtitles of a video: files beside it, and tracks inside it. Text becomes timed lines, pictures (from discs) become
// times with a picture each, made when the TV asks for it.
import { readFile } from 'node:fs/promises';
import { assText, decodeText, parseCues, plain } from './subtitles.js';
import { complete, drawScreen, fill, readScreen } from './pgs.js';
import { openMatroska } from './matroska.js';
import { subtitlesOfMp4 } from './mp4.js';
import { languageOf, streams } from './words.js';

/** @typedef {Record<string, any>} Json */
/** @typedef {{ s: number, e: number, t?: string, n?: number }} Cue ms, ms, and its text, or its picture's number */
/** Where one comes from: a file the owner put beside the video, a track inside it, or a site. @typedef {'file' | 'video' | 'internet'} Source */
/** @typedef {{ cues: () => Cue[], done: () => boolean, picture: (n: number) => Promise<Buffer | null> }} Captions done: false while more are still being read */

const TEXT = new Set(['srt', 'subrip', 'ass', 'ssa']);
/** What an MP4 calls its text. */
const IN_MP4 = new Set(['mov_text', 'tx3g']);
const MP4 = new Set(['mp4', 'mov', 'm4v']);
const BESIDE = new Set([...TEXT, 'vtt', 'webvtt']);
/** How long one stays that doesn't say it, when no other follows. */
const LAST_MS = 5000;
/** As far as a screen may lean on the ones before it. */
const LOOK_BACK = 40;
const KEEP = 4;
/** An answer waits this long for the reading to end; the TV asks again for the rest. */
const ANSWER_MS = 3000;
/** Not asked for this long: nobody watches with them any more. */
const LEFT_MS = 30_000;

const problem = (/** @type {string} */ message, /** @type {number} */ status) => Object.assign(new Error(message), { status });
/** @param {Json} s @param {Json} media */
const usable = (s, media) => {
  if (s.key) return BESIDE.has(String(s.codec));
  if (s.index === undefined) return false;
  return MP4.has(String(media.container)) ? IN_MP4.has(String(s.codec)) : media.container === 'mkv' && (TEXT.has(String(s.codec)) || s.codec === 'pgs');
};

/** Those of a video that can't be shown, by their form. @param {Json} media @returns {string[]} */
export const unusable = (media) => streams(media, 3).filter((s) => !usable(s, media)).map((s) => `${s.codec ?? 'unknown'} ${s.key ? 'beside' : 'inside'} ${media.container}`);

/** For one a site offers, which may not say its form yet. @param {Json} s */
export const readable = (s) => !(s.codec || s.format) || BESIDE.has(String(s.codec || s.format));

/** What sets it apart from the full ones, '' for those. @param {Json} s */
export function kindOf(s) {
  const said = `${s.title ?? ''} ${s.displayTitle ?? ''} ${s.extendedDisplayTitle ?? ''}`;
  return s.forced || /forced/i.test(said) ? 'only foreign speech' : s.hearingImpaired || /\bSDH\b|\bCC\b/.test(said) ? 'for hard of hearing' : /comment/i.test(said) ? 'commentary' : '';
}

/** @param {Json} s */
const describe = (s) => ({ language: languageOf(s), kind: kindOf(s), picture: s.codec === 'pgs', source: sourceOf(s) });

/** Plex names the site for one it downloaded itself. @param {Json} s @returns {Source} */
const sourceOf = (s) => (!s.key ? 'video' : s.providerTitle || s.sourceKey ? 'internet' : 'file');

/**
 * Those the TV can show, Arabic first, then English, then the others by name; of one language the full ones first,
 * and of those the text before pictures and the owner's own files before the rest.
 * @param {Json} media @returns {{ id: string, label: string, preferred: boolean, source: Source, picture: boolean }[]} preferred: worth turning on by itself
 */
export function captionsOf(media) {
  const rank = (/** @type {string} */ language) => (language === 'Arabic' ? 0 : language === 'English' ? 1 : 2);
  const kinds = ['', 'for hard of hearing', 'commentary', 'only foreign speech'];
  const sources = ['file', 'video', 'internet'];
  const all = streams(media, 3)
    .filter((s) => usable(s, media))
    .map((s) => ({ id: String(s.id), ...describe(s) }))
    .sort((a, b) => rank(a.language) - rank(b.language) || a.language.localeCompare(b.language) || kinds.indexOf(a.kind) - kinds.indexOf(b.kind) || Number(a.picture) - Number(b.picture) || sources.indexOf(a.source) - sources.indexOf(b.source));
  /** @type {Map<string, number>} */
  const times = new Map();
  return all.map(({ id, language, kind, source, picture }) => {
    const name = kind ? `${language}, ${kind}` : language;
    const nth = (times.get(name) ?? 0) + 1;
    times.set(name, nth);
    return { id, label: nth > 1 ? `${name} ${nth}` : name, preferred: rank(language) < 2 && (kind === '' || kind === 'for hard of hearing'), source, picture };
  });
}

/** Ends for those that don't say theirs: when the next one begins. @param {{ s: number, e: number }[]} all @param {number} i */
const endOf = (all, i) => {
  const { s, e } = /** @type {{ s: number, e: number }} */ (all[i]);
  return e > s ? e : (all.slice(i + 1, i + 20).find((x) => x.s > s)?.s ?? s + LAST_MS);
};

/**
 * @param {import('./matroska.js').File} file @param {Json} stream @param {number} from where the video is, ms @param {() => boolean} go
 * @param {boolean} far its server is on the internet @returns {Promise<Captions & { end: Promise<void> }>}
 */
async function inside(file, stream, from, go, far) {
  const index = Number(stream.index);
  const mp4 = IN_MP4.has(String(stream.codec));
  const opened = mp4 ? subtitlesOfMp4(file, index).then((m) => ({ ...m, packet: async () => null })) : openMatroska(file);
  const video = await opened.catch((/** @type {any} */ e) => {
    throw e.status ? e : problem("The PC can't open this video's file to read its subtitles.", 404);
  });
  // Without an index the whole video is read for them, which would take the line the video itself plays over.
  if (far && !mp4 && !video.places(index).length) throw problem('These subtitles are inside a video that is far away, and they take too long to read. Look for others.', 409);
  const pictures = stream.codec === 'pgs';
  // Pictures are large: where the index says where they are, each is read when it is wanted.
  const places = pictures ? video.places(index) : [];
  /** @type {import('./matroska.js').Packet[]} */
  const packets = [];
  let done = places.length > 0;
  const end = done
    ? Promise.resolve()
    : video.read(index, from, { go, found: (p) => void packets.push(p) }).then(() => {
        done = true;
      });
  const said = (/** @type {Buffer} */ data) => {
    const text = (mp4 ? decodeText(data) : data.toString('utf8')).replace(/\0+$/, '').replace(/\r\n?/g, '\n');
    return stream.codec === 'ass' || stream.codec === 'ssa' ? assText(text, 8) : plain(text);
  };
  /** Numbered as they were found, so a picture keeps its number while more come. */
  const timed = () => (places.length ? places.map((p, n) => ({ s: p.s, e: 0, n })) : packets.map((p, n) => ({ s: p.s, e: p.e, n }))).sort((a, b) => a.s - b.s);
  /** @param {number} n */
  const screen = async (n) => {
    const place = places[n];
    const packet = place ? await video.packet(index, place) : packets[n];
    return packet ? readScreen(packet.data) : null;
  };
  return {
    end,
    done: () => done,
    cues: () =>
      timed()
        .map((c, i, all) => ({ s: c.s, e: endOf(all, i), ...(pictures ? { n: c.n } : { t: said(/** @type {import('./matroska.js').Packet} */ (packets[c.n]).data) }) }))
        .filter((c) => c.e > c.s && (pictures || c.t)),
    async picture(n) {
      const s = pictures ? await screen(n) : null;
      if (!s) return null;
      for (let k = n - 1, fresh = s.fresh; k >= 0 && k > n - LOOK_BACK && !fresh && !complete(s); k--) {
        const before = await screen(k);
        if (!before) break;
        fill(s, before);
        fresh = before.fresh;
      }
      return drawScreen(s);
    },
  };
}

/** @param {{ plex: import('./plex.js').Plex }} options */
export function createCaptions({ plex }) {
  /** Those read last. @type {Map<string, { asked: number, captions: Promise<Captions & { end: Promise<void> }> }>} */
  const kept = new Map();

  /** @param {Json} stream */
  async function beside(stream) {
    const cues = parseCues(decodeText(stream.keptIn ? await readFile(stream.keptIn) : await plex.bytes(String(stream.key), {})));
    return { cues: () => cues, done: () => true, picture: async () => null, end: Promise.resolve() };
  }

  /** @param {Json} item @param {string} id the track's @param {number} [from] where the video is, ms @returns {Promise<Captions>} */
  return async function captions(item, id, from = 0) {
    const media = (item.Media ?? []).find((/** @type {Json} */ m) => streams(m, 3).some((s) => String(s.id) === id && usable(s, m)));
    if (!media) throw problem('no such subtitles', 404);
    const stream = /** @type {Json} */ (streams(media, 3).find((s) => String(s.id) === id));
    let one = kept.get(id);
    if (!one) {
      const fresh = { asked: Date.now(), captions: /** @type {Promise<Captions & { end: Promise<void> }>} */ (Promise.resolve(null)) };
      const drop = () => void (kept.get(id) === fresh && kept.delete(id));
      const go = () => {
        if (kept.get(id) === fresh && Date.now() - fresh.asked < LEFT_MS) return true;
        drop();
        return false;
      };
      fresh.captions = stream.key ? beside(stream) : plex.far().then((far) => inside(plex.file(media.Part[0]), stream, from, go, far));
      // One that couldn't be read is tried again next time.
      fresh.captions.then((c) => c.end).catch(drop);
      one = fresh;
    }
    one.asked = Date.now();
    kept.delete(id);
    kept.set(id, one);
    if (kept.size > KEEP) kept.delete(/** @type {string} */ (kept.keys().next().value));
    const ready = await one.captions;
    if (!ready.done()) await Promise.race([ready.end, new Promise((resolve) => setTimeout(resolve, ANSWER_MS))]);
    return ready;
  };
}
