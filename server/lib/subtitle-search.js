// Finding subtitles on the internet for a video that has none, or none that fit. The sites the owner set up are asked by
// this PC, which keeps what is picked. Without any, Plex does the asking (its site is OpenSubtitles) and lists a picked one
// with the video's own. Looking changes nothing.
import { captionsOf, kindOf, readable } from './captions.js';
import { problem } from './details.js';
import { fingerprint } from './fingerprint.js';
import { decodeText, parseCues } from './subtitles.js';
import { streams } from './words.js';

/** @typedef {Record<string, any>} Json */
/** @typedef {{ id: string, label: string, site: string, release: string, sure: boolean }} Found site: '' for Plex; release: which version of the video it was made for; sure: made for this very file */
/** @typedef {import('./subtitle-sites.js').About} About */
/** @typedef {{ site: import('./subtitle-sites.js').Site, about: About, offer: import('./subtitle-sites.js').Offer }} FromSite */
/** One that was found: Plex's own words for it, or a site's. @typedef {{ video: string, language: string, stream?: Json, from?: FromSite }} Kept */
/** @typedef {(again: boolean) => Promise<{ item: Json, media: Json }>} Look the video as Plex has it, and the file that plays */

/** The owner's languages, in the owner's order. */
const LANGUAGES = /** @type {const} */ ([['ar', 'Arabic', 'ara'], ['en', 'English', 'eng']]);
/** @typedef {(typeof LANGUAGES)[number]} Language */
const MOST = 20;
/** Plex says yes before it has the file, and also when its own site then fails, which only its log tells: it is looked for this long. */
const WAIT_MS = 8000;
const LOOK_AGAIN_MS = 700;
const KEEP = 400;
/** What a site answered is good for a day: its free searches are counted. */
const ANSWER_MS = 24 * 60 * 60_000;

/** Plex's own line fails for everybody at times: what to do then. */
const SET_UP = 'On the PC, localhost:48190/subtitles sets up another site.';

/** The words of a release's name. @param {string} name */
const wordsOf = (name) => new Set(name.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 1));

/** Made for an advert of it, not for it. */
const ADVERT = /\b(trailer|teaser|promo)\b/i;

/** Filmed off a cinema's screen: another cut, whose times fit no other. */
const CINEMA = /\b((hd|hq|p|new)?cam(rip)?|(hd|p)?ts(rip)?|(hd)?tc|telesync|telecine)\b/i;

/** What tells one release from another: the title and the year, or the episode, before it are the same for all. @param {string} release */
const versionOf = (release) => release.replace(/^.*?\b((19|20)\d\d|s\d+e\d+)\b[ ._)\]-]*(?=\w)/i, '');

/** Where Plex says it is known. @param {Json | undefined} item @param {string} site */
const idOf = (item, site) => String((item?.Guid ?? []).map((/** @type {Json} */ g) => String(g.id)).find((/** @type {string} */ g) => g.startsWith(`${site}://`)) ?? '').slice(site.length + 3);

const at = (/** @type {string} */ video) => `/library/metadata/${video}/subtitles`;

/** @param {{ plex: import('./plex.js').Plex, sites: Pick<import('./subtitle-sites.js').SubtitleSites, 'ready'>, saved: Pick<import('./saved-subtitles.js').SavedSubtitles, 'add'> }} options */
export function createSubtitleSearch({ plex, sites, saved }) {
  /** What was found, by the number the TV knows it by. @type {Map<string, Kept>} */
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

  /** @param {Kept} one @param {Omit<Found, 'id'>} shown @returns {Found} */
  function keep(one, shown) {
    const id = String(++last);
    found.set(id, one);
    if (found.size > KEEP) found.delete(/** @type {string} */ (found.keys().next().value));
    return { id, ...shown };
  }

  /** What the sites need to know of it. @param {Json} item @param {Json} media @returns {Promise<About>} */
  async function aboutOf(item, media) {
    const episode = item.type === 'episode';
    const show = episode && item.grandparentRatingKey ? (await plex.get(`/library/metadata/${item.grandparentRatingKey}`).catch(() => null))?.Metadata?.[0] : null;
    const its = episode ? show : item;
    return {
      imdb: idOf(its, 'imdb'),
      tmdb: idOf(its, 'tmdb'),
      title: String((episode ? item.grandparentTitle : item.title) ?? ''),
      year: Number(its?.year ?? 0),
      season: episode ? Number(item.parentIndex ?? 1) : -1,
      episode: episode ? Number(item.index ?? 0) : -1,
      hash: await fingerprint(plex.file(media.Part[0])).catch(() => ''),
    };
  }

  /** What each site answered, gone with the site when its key changes. @type {WeakMap<object, Map<string, { at: number, offers: import('./subtitle-sites.js').Offer[] }>>} */
  const answers = new WeakMap();

  /** Asks a site, unless it answered the same question lately. @param {import('./subtitle-sites.js').Site} site @param {About} about @param {'ar' | 'en'} language @param {boolean} again ask it all the same */
  async function offersOf(site, about, language, again) {
    const its = answers.get(site) ?? new Map();
    answers.set(site, its);
    const question = JSON.stringify([about, language]);
    const known = its.get(question);
    if (known && !again && Date.now() - known.at < ANSWER_MS) return known.offers;
    const offers = await site.find(about, language);
    its.delete(question);
    its.set(question, { at: Date.now(), offers });
    if (its.size > KEEP) its.delete(its.keys().next().value);
    return offers;
  }

  /** From the sites. @param {string} video @param {Json} item @param {Json} media @param {import('./subtitle-sites.js').Site[]} asked @param {Language[]} languages @param {boolean} again */
  async function findAtSites(video, item, media, asked, languages, again) {
    const about = await aboutOf(item, media);
    const have = new Set(streams(media, 3).map((s) => s.sourceKey).filter(Boolean));
    const file = String(media.Part[0].file ?? '').replace(/^.*[\\/]/, '').replace(/\.\w{2,4}$/, '');
    const words = wordsOf(file);
    const filmed = (/** @type {string} */ name) => CINEMA.test(versionOf(name).replaceAll('_', ' '));
    const close = (/** @type {string} */ release) => [...wordsOf(release)].filter((w) => words.has(w)).length;
    /** @type {Map<string, string>} */
    const problems = new Map();
    const ranked = await Promise.all(languages.map(async ([code, language]) => {
      const offered = await Promise.all(asked.map((site) => offersOf(site, about, code, again).then(
        (offers) => offers.map((offer) => ({ site, offer })),
        (e) => (problems.set(site.name, e.message), []),
      )));
      return offered.flat()
        .filter(({ site, offer }) => !have.has(`${site.name}:${offer.ref}`) && (!ADVERT.test(offer.release.replaceAll('_', ' ')) || ADVERT.test(about.title)))
        .map((x) => ({ ...x, sure: x.offer.exact || (file !== '' && x.offer.release.toLowerCase() === file.toLowerCase()), kind: kindOf({ ...x.offer, title: x.offer.release }), close: close(x.offer.release), filmed: filmed(x.offer.release) !== filmed(file) }))
        // Those made for this very file, last those of a cinema recording (or of no recording, for one), then what people wrote, the full ones, the nearest version, what most people took.
        .sort((x, y) => Number(y.sure) - Number(x.sure) || Number(x.filmed) - Number(y.filmed) || Number(x.offer.rough) - Number(y.offer.rough) || Number(!!x.kind) - Number(!!y.kind) || y.close - x.close || y.offer.score - x.offer.score)
        .map((x) => ({ ...x, code, language }));
    }));
    const shown = asked.flatMap((site) => {
      const [arabic = [], english = []] = LANGUAGES.map(([code]) => ranked.flat().filter((x) => x.site === site && x.code === code));
      // Arabic first, but never so much of it that no English can be picked.
      const first = arabic.slice(0, site.most - Math.min(english.length, Math.floor(site.most / 5)));
      return [...first, ...english.slice(0, site.most - first.length)];
    });
    const list = ranked.flat().filter((x) => shown.includes(x)).map(({ site, offer, sure, kind, code, language }) => keep({ video, language: code, from: { site, about, offer } }, { label: [language, kind, offer.rough ? 'machine translation' : ''].filter(Boolean).join(', '), site: site.name, release: versionOf(offer.release), sure }));
    if (problems.size === asked.length) throw problem([...problems.values()].join(' '), 502);
    return { found: list, note: [...problems.values()].join(' ') };
  }

  /** From Plex. @param {string} video @param {Json} media @param {Language[]} languages */
  async function findAtPlex(video, media, languages) {
    const have = new Set(streams(media, 3).map((s) => s.sourceKey).filter(Boolean));
    const answers = await Promise.allSettled(languages.map(([language]) => ask(video, language)));
    const failed = answers.flatMap((a, i) => (a.status === 'rejected' ? [{ language: languages[i]?.[1], why: a.reason }] : []));
    if (failed.length === languages.length) throw failed[0]?.why;
    return {
      found: answers.flatMap((a, i) => {
        const [code = '', language = ''] = languages[i] ?? [];
        return (a.status === 'fulfilled' ? a.value : [])
          .filter((s) => s.key && readable(s) && !have.has(s.sourceKey))
          // Those made for this very file first, then the full ones, then what most people took.
          .sort((x, y) => Number(isSure(y)) - Number(isSure(x)) || Number(!!kindOf(x)) - Number(!!kindOf(y)) || Number(y.score ?? 0) - Number(x.score ?? 0))
          .slice(0, MOST)
          .map((s) => keep({ video, language: code, stream: s }, { label: [language, kindOf(s)].filter(Boolean).join(', '), site: '', release: versionOf(String(s.title || s.displayTitle || '')), sure: isSure(s) }));
      }),
      note: failed.map((f) => `${f.language} couldn't be searched. ${f.why.message}`).join(' '),
    };
  }

  /** @param {string} video @param {string} language @param {FromSite} from @param {Look} look */
  async function getFromSite(video, language, { site, about, offer }, look) {
    const { bytes, codec } = await site.get(offer.ref, about);
    if (!parseCues(decodeText(bytes)).length) throw problem(`${site.name} sent an empty file. Try another one.`, 502);
    const track = await saved.add(video, {
      codec, languageCode: LANGUAGES.find(([code]) => code === language)?.[2] ?? '', title: offer.release, sourceKey: `${site.name}:${offer.ref}`, site: site.name, hearingImpaired: offer.hearingImpaired, forced: offer.forced,
    }, bytes);
    return { media: (await look(false)).media, track };
  }

  /** @param {string} video @param {string} language @param {Json} stream @param {Look} look */
  async function getFromPlex(video, language, stream, look) {
    const before = new Set(streams((await look(true)).media, 3).map((s) => String(s.id)));
    await fetchOne({ video, language, stream });
    const until = Date.now() + WAIT_MS;
    for (;;) {
      const { media } = await look(true);
      const fresh = streams(media, 3).find((s) => s.key && (!before.has(String(s.id)) || (s.sourceKey && s.sourceKey === stream.sourceKey)));
      if (fresh) {
        if (!captionsOf(media).some((c) => c.id === String(fresh.id))) throw problem("These are in a form the TV can't show. Try another one.", 409);
        return { media, track: String(fresh.id) };
      }
      if (Date.now() > until) throw problem(`Plex's subtitle service didn't send these. ${SET_UP}`, 504);
      await new Promise((resolve) => setTimeout(resolve, LOOK_AGAIN_MS));
    }
  }

  return {
    /** @param {string} video @param {Look} look @param {{ again?: boolean, only?: string }} [how] again: past what the sites said lately; only: one language, "arabic" or "english" @returns {Promise<{ found: Found[], note: string }>} note: what went wrong for a site or a language */
    async find(video, look, { again = false, only = '' } = {}) {
      const one = LANGUAGES.filter(([, language]) => language.toLowerCase() === only);
      const languages = one.length ? one : [...LANGUAGES];
      const { item, media } = await look(false);
      const asked = await sites.ready();
      return asked.length ? findAtSites(video, item, media, asked, languages, again) : findAtPlex(video, media, languages);
    },

    /** Gets one. @param {string} video @param {string} id @param {Look} look @returns {Promise<{ media: Json, track: string }>} track: its number among the video's own */
    async get(video, id, look) {
      const picked = found.get(id);
      if (picked?.video !== video) throw problem('That search is too old. Search again.', 404);
      return picked.from ? getFromSite(video, picked.language, picked.from, look) : getFromPlex(video, picked.language, picked.stream ?? {}, look);
    },
  };
}

/** @param {Json} s */
const isSure = (s) => s.perfectMatch === true || Number(s.perfectMatch) === 1;
