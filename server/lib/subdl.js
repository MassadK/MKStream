// Subtitles from subdl.com. Each comes in a .zip, sometimes with a whole season in it.
import { problem } from './details.js';
import { asker, bytesOf } from './site-line.js';
import { unzip } from './zip.js';

const API = 'https://api.subdl.com/api/v1/subtitles';
const FILES = 'https://dl.subdl.com';
const NAME = 'SubDL';
const FORMS = /\.(srt|ass|ssa|vtt)$/i;
/** A well-known film, to see whether a key works. */
const KNOWN = { imdb_id: 'tt0111161', type: 'movie', languages: 'EN' };

/** Whether a file's name says it is this episode: S01E02, 1x02, or E02 alone. @param {string} name @param {number} season @param {number} episode */
export function isEpisode(name, season, episode) {
  const both = /s(\d{1,2})[ ._-]*e(\d{1,4})|\b(\d{1,2})x(\d{1,4})\b/i.exec(name);
  if (both) return Number(both[1] ?? both[3]) === season && Number(both[2] ?? both[4]) === episode;
  const one = /\b(?:e|ep|episode)[ ._-]*(\d{1,4})\b/i.exec(name) ?? /[ _]-[ _](\d{1,4})(?!\d)/.exec(name);
  return Number(one?.[1]) === episode;
}

/** @param {{ key: string, fetchSite: typeof fetch }} options @returns {import('./subtitle-sites.js').Site} */
export function createSubdl({ key, fetchSite }) {
  const send = asker(fetchSite, NAME);

  /** @param {Record<string, string | number>} params @returns {Promise<Record<string, any>[]>} */
  async function ask(params) {
    const url = new URL(API);
    for (const [k, v] of Object.entries({ api_key: key, ...params })) url.searchParams.set(k, String(v));
    const res = await send(url);
    const said = await res.json().catch(() => null);
    const error = String(said?.error ?? said?.message ?? '');
    if (res.status === 401 || res.status === 403 || /api.?key|auth/i.test(error)) throw problem('SubDL doesn\'t accept the key.', 409);
    if (res.status === 429 || /limit|quota/i.test(error)) throw problem("SubDL's free searches for today are used up.", 429);
    // A film it doesn't know is an error there.
    if (/find|found/i.test(error)) return [];
    if (!res.ok || !said || said.status === false) throw problem(`SubDL couldn't search (${res.status}).`, 502);
    return said.subtitles ?? [];
  }

  return {
    name: NAME,
    check: async () => void (await ask(KNOWN)),

    async find({ imdb, tmdb, title, year, season, episode }, language) {
      const what = imdb ? { imdb_id: imdb } : tmdb ? { tmdb_id: tmdb } : { film_name: title, ...(year && episode < 0 ? { year } : {}) };
      const found = await ask({ ...what, type: episode < 0 ? 'movie' : 'tv', ...(episode < 0 ? {} : { season_number: season, episode_number: episode }), languages: language.toUpperCase(), subs_per_page: 30 });
      return [...new Map(found.filter((s) => s.url).map((s) => [String(s.url), s])).values()].map((s) => ({
        ref: String(s.url),
        release: String(s.release_name || s.name || ''),
        hearingImpaired: s.hi === true || s.hi === 1,
        forced: false,
        rough: false,
        exact: false,
        score: 0,
      }));
    },

    async get(ref, { season, episode }) {
      const url = new URL(ref, FILES);
      if (url.host !== new URL(FILES).host) throw problem("SubDL sent an address that can't be used.", 502);
      const files = unzip(await bytesOf(await send(url), NAME)).filter((f) => FORMS.test(f.name) && !f.name.startsWith('__MACOSX'));
      const one = episode < 0 || files.length === 1 ? files[0] : files.find((f) => isEpisode(f.name.replace(/^.*[\\/]/, ''), season, episode));
      if (!one) throw problem(files.length ? "This one doesn't have this episode in it. Try another one." : "This one is in a form the TV can't show. Try another one.", 409);
      return { bytes: one.read(), codec: String(FORMS.exec(one.name)?.[1]).toLowerCase() };
    },
  };
}
