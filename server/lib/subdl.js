// Subtitles from subdl.com. Each comes in a .zip, sometimes with a whole season in it.
import { problem } from './details.js';
import { asker, bytesOf } from './site-line.js';
import { unzip } from './zip.js';

const API = 'https://api.subdl.com/api/v1/subtitles';
const FILES = 'https://dl.subdl.com';
const HOST = new URL(FILES).host;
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

/** Whether it can have this episode in it; a whole season often doesn't say. @param {Record<string, any>} s @param {number} episode */
function holds(s, episode) {
  if (episode < 0) return true;
  if (Number(s.episode)) return Number(s.episode) === episode;
  const [from, to] = [Number(s.episode_from), Number(s.episode_end)];
  return !(from && to) || (episode >= from && episode <= to);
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
    most: 10,
    check: async () => void (await ask(KNOWN)),

    async find({ imdb, tmdb, title, year, season, episode }, language) {
      const what = imdb ? { imdb_id: imdb } : tmdb ? { tmdb_id: tmdb } : { film_name: title, ...(year && episode < 0 ? { year } : {}) };
      const found = await ask({ ...what, type: episode < 0 ? 'movie' : 'tv', ...(episode < 0 ? {} : { season_number: season, episode_number: episode }), languages: language.toUpperCase(), subs_per_page: 30 });
      // Its addresses hold the owner's key: only the path is kept.
      const byPath = new Map(found.filter((s) => s.url && holds(s, episode)).map((s) => [new URL(String(s.url), FILES), s]).filter(([url]) => url.host === HOST).map(([url, s]) => [url.pathname, s]));
      return [...byPath].map(([ref, s]) => ({
        ref,
        release: String(s.release_name || s.name || ''),
        hearingImpaired: s.hi === true || s.hi === 1,
        forced: false,
        rough: false,
        exact: false,
        // One made for the episode alone before a whole season.
        score: episode >= 0 && Number(s.episode) === episode ? 1 : 0,
      }));
    },

    async get(ref, { season, episode }) {
      const url = new URL(ref, FILES);
      let res = await send(url, { headers: { 'x-api-key': key } });
      if (!res.ok) {
        // Some are only sent to the address as the site gave it, with the key in it.
        await res.body?.cancel();
        url.searchParams.set('api_key', key);
        res = await send(url);
      }
      if (res.status === 404) throw problem("SubDL lists this one but doesn't have it any more. Try another one.", 502);
      const files = unzip(await bytesOf(res, NAME)).filter((f) => FORMS.test(f.name) && !f.name.startsWith('__MACOSX'));
      const one = episode < 0 || files.length === 1 ? files[0] : files.find((f) => isEpisode(f.name.replace(/^.*[\\/]/, ''), season, episode));
      if (!one) throw problem(files.length ? "This one doesn't have this episode in it. Try another one." : "This one is in a form the TV can't show. Try another one.", 409);
      try {
        return { bytes: one.read(), codec: String(FORMS.exec(one.name)?.[1]).toLowerCase() };
      } catch {
        throw problem('This one arrived damaged. Try another one.', 502);
      }
    },
  };
}
