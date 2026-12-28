// Finding subtitles on the internet for a video that has none, or none that fit. Plex does the asking (its site is
// OpenSubtitles). Looking changes nothing; one that is picked is fetched by Plex, which then lists it with the video's own.
import { captionsOf, kindOf, readable } from './captions.js';
import { problem } from './details.js';
import { streams } from './words.js';

/** @typedef {Record<string, any>} Json */
/** @typedef {{ id: string, label: string, release: string, sure: boolean }} Found release: which version of the video it was made for; sure: made for this very file */
/** @typedef {(again: boolean) => Promise<{ item: Json, media: Json }>} Look the video as Plex has it, and the file that plays */

/** The owner's languages, in the owner's order. */
const LANGUAGES = [['ar', 'Arabic'], ['en', 'English']];
const MOST = 20;
/** Plex says yes before it has the file, and also when its own site then fails, which only its log tells: it is looked for this long. */
const WAIT_MS = 8000;
const LOOK_AGAIN_MS = 700;
const KEEP = 400;

const at = (/** @type {string} */ video) => `/library/metadata/${video}/subtitles`;

/** @param {{ plex: import('./plex.js').Plex }} options */
export function createSubtitleSearch({ plex }) {
  /** What was found, by the number the TV knows it by. @type {Map<string, { video: string, language: string, stream: Json }>} */
  const found = new Map();
  let last = 0;

  /** @param {string} video @param {string} language @returns {Promise<Json[]>} */
  const ask = async (video, language) => (await plex.get(at(video), { language, hearingImpaired: 0, forced: 0 })).Stream ?? [];

  /** Has Plex fetch it. Its key is only good for a while: a new search gives the same one a new key. @param {{ video: string, language: string, stream: Json }} picked */
  async function fetchOne({ video, language, stream }) {
    // All that Plex's own apps send.
    const go = (/** @type {Json} */ s) =>
      plex.send('PUT', at(video), { key: String(s.key), codec: String(s.codec || s.format || 'srt'), language: String(s.languageCode || (language === 'ar' ? 'ara' : 'eng')), hearingImpaired: s.hearingImpaired ? 1 : 0, forced: s.forced ? 1 : 0, providerTitle: String(s.providerTitle || 'OpenSubtitles') });
    try {
      await go(stream);
    } catch (e) {
      const same = stream.sourceKey && (await ask(video, language)).find((s) => s.sourceKey === stream.sourceKey);
      if (!same) throw e;
      await go(same);
    }
  }

  /** @param {string} video @param {Json} stream @param {string[]} language its code and name @returns {Found} */
  function keep(video, stream, [code = '', language = '']) {
    const id = String(++last);
    found.set(id, { video, language: code, stream });
    if (found.size > KEEP) found.delete(/** @type {string} */ (found.keys().next().value));
    const kind = kindOf(stream);
    return { id, label: kind ? `${language}, ${kind}` : language, release: String(stream.title || stream.displayTitle || ''), sure: isSure(stream) };
  }

  return {
    /** @param {string} video @param {Look} look @returns {Promise<{ found: Found[], note: string }>} note: what went wrong for one of the languages */
    async find(video, look) {
      const { media } = await look(false);
      const have = new Set(streams(media, 3).map((s) => s.sourceKey).filter(Boolean));
      const answers = await Promise.allSettled(LANGUAGES.map(([language = '']) => ask(video, language)));
      const failed = answers.flatMap((a, i) => (a.status === 'rejected' ? [{ language: LANGUAGES[i]?.[1], why: a.reason }] : []));
      if (failed.length === LANGUAGES.length) throw failed[0]?.why;
      return {
        found: answers.flatMap((a, i) =>
          (a.status === 'fulfilled' ? a.value : [])
            .filter((s) => s.key && readable(s) && !have.has(s.sourceKey))
            // Those made for this very file first, then the full ones, then what most people took.
            .sort((x, y) => Number(isSure(y)) - Number(isSure(x)) || Number(!!kindOf(x)) - Number(!!kindOf(y)) || Number(y.score ?? 0) - Number(x.score ?? 0))
            .slice(0, MOST)
            .map((s) => keep(video, s, LANGUAGES[i] ?? [])),
        ),
        note: failed.map((f) => `${f.language} couldn't be searched. ${f.why.message}`).join(' '),
      };
    },

    /** Has Plex fetch one. @param {string} video @param {string} id @param {Look} look @returns {Promise<{ media: Json, track: string }>} track: its number among the video's own */
    async get(video, id, look) {
      const picked = found.get(id);
      if (picked?.video !== video) throw problem('That search is too old. Search again.', 404);
      const before = new Set(streams((await look(true)).media, 3).map((s) => String(s.id)));
      await fetchOne(picked);
      const until = Date.now() + WAIT_MS;
      for (;;) {
        const { media } = await look(true);
        const fresh = streams(media, 3).find((s) => s.key && (!before.has(String(s.id)) || (s.sourceKey && s.sourceKey === picked.stream.sourceKey)));
        if (fresh) {
          if (!captionsOf(media).some((c) => c.id === String(fresh.id))) throw problem("These are in a form the TV can't show. Try another one.", 409);
          return { media, track: String(fresh.id) };
        }
        if (Date.now() > until) throw problem("Plex's online subtitle service didn't send these. Try another one, or try again later.", 504);
        await new Promise((resolve) => setTimeout(resolve, LOOK_AGAIN_MS));
      }
    },
  };
}

/** @param {Json} s */
const isSure = (s) => s.perfectMatch === true || Number(s.perfectMatch) === 1;
