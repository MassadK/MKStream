// Subtitles from opensubtitles.com. Searching needs the owner's key; signed in, more can be fetched in a day.
import { problem } from './details.js';
import { asker, bytesOf } from './site-line.js';

const API = 'https://api.opensubtitles.com/api/v1';
const NAME = 'OpenSubtitles';
const HEADERS = { 'User-Agent': 'MKStream v1.0', Accept: 'application/json' };
/** A sign-in is good for a day. */
const SIGNED_IN_MS = 12 * 60 * 60_000;

/** @param {{ key: string, name: string, password: string, fetchSite: typeof fetch }} options name, password: '' without a sign-in @returns {import('./subtitle-sites.js').Site} */
export function createOpenSubtitles({ key, name, password, fetchSite }) {
  const send = asker(fetchSite, NAME);
  /** @type {{ token: string, api: string, until: number } | null} */
  let signedIn = null;

  /** @param {string} api @param {string} path @param {Record<string, string | number>} params @param {object | null} [body] @param {string} [token] */
  async function ask(api, path, params, body = null, token = '') {
    const url = new URL(api + path);
    // In order of their names: any other order is sent on to another address first.
    for (const [k, v] of Object.entries(params).sort(([a], [b]) => (a < b ? -1 : 1))) url.searchParams.set(k, String(v).toLowerCase());
    const res = await send(url, {
      method: body ? 'POST' : 'GET',
      headers: { ...HEADERS, 'Api-Key': key, ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    return { status: res.status, said: await res.json().catch(() => null) };
  }

  /** @param {number} status */
  function refused(status) {
    if (status === 401 || status === 403) return problem("OpenSubtitles doesn't accept the key.", 409);
    if (status === 429) return problem('OpenSubtitles is too busy. Try again in a moment.', 429);
    return problem(`OpenSubtitles couldn't answer (${status}).`, 502);
  }

  async function signIn() {
    if (!name) return { token: '', api: API };
    if (signedIn && Date.now() < signedIn.until) return signedIn;
    const { status, said } = await ask(API, '/login', {}, { username: name, password });
    if (status === 400 || status === 401) throw problem("OpenSubtitles doesn't accept the user name and password.", 409);
    if (status !== 200 || !said?.token) throw refused(status);
    // Some accounts have a server of their own.
    const host = String(said.base_url ?? '').replace(/^https?:\/\//, '').replace(/\/.*$/, '');
    signedIn = { token: String(said.token), api: /^[\w-]+\.opensubtitles\.com$/.test(host) ? `https://${host}/api/v1` : API, until: Date.now() + SIGNED_IN_MS };
    return signedIn;
  }

  /** @param {Record<string, string | number>} params @returns {Promise<Record<string, any>[]>} */
  async function search(params) {
    const { status, said } = await ask(API, '/subtitles', params);
    if (status !== 200 || !Array.isArray(said?.data)) throw refused(status);
    return said.data.map((/** @type {any} */ d) => d.attributes ?? {});
  }

  return {
    name: NAME,
    most: 5,
    async check() {
      await search({ imdb_id: 111161, languages: 'en' });
      await signIn();
    },

    async find({ imdb, tmdb, title, year, season, episode, hash }, language) {
      const of = episode < 0 ? '' : 'parent_';
      const what = imdb ? { [`${of}imdb_id`]: Number(imdb.replace(/\D/g, '')) } : tmdb ? { [`${of}tmdb_id`]: tmdb } : { query: title, ...(year && episode < 0 ? { year } : {}) };
      const found = await search({ ...what, ...(episode < 0 ? {} : { season_number: season, episode_number: episode }), ...(hash ? { moviehash: hash } : {}), languages: language });
      return found.flatMap((a) => {
        // One in several pieces was made for a film on several discs.
        const [file, more] = a.files ?? [];
        return !file?.file_id || more ? [] : [{
          ref: String(file.file_id),
          release: String(a.release || file.file_name || ''),
          hearingImpaired: a.hearing_impaired === true,
          forced: a.foreign_parts_only === true,
          rough: a.ai_translated === true || a.machine_translated === true,
          exact: a.moviehash_match === true,
          score: Number(a.download_count ?? 0),
        }];
      });
    },

    async get(ref) {
      const ask1 = async () => {
        const { token, api } = await signIn();
        return ask(api, '/download', {}, { file_id: Number(ref), sub_format: 'srt' }, token);
      };
      let { status, said } = await ask1();
      if (status === 401 && signedIn) {
        signedIn = null;
        ({ status, said } = await ask1());
      }
      if (status === 406 || (status === 429 && said?.remaining !== undefined)) throw problem("OpenSubtitles' free downloads for today are used up. Pick one from SubDL, or try again tomorrow.", 429);
      if (status !== 200 || !said?.link) throw refused(status);
      return { bytes: await bytesOf(await send(new URL(String(said.link)), { headers: { 'User-Agent': HEADERS['User-Agent'] } }), NAME), codec: 'srt' };
    },
  };
}
