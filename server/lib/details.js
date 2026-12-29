// Everything Plex knows about one title, kept for a moment, and its people and extras as a page shows them.
import { markMissing } from './damage.js';
import { lengthText } from './words.js';

/** @typedef {Record<string, any>} Json */
/** @typedef {ReturnType<typeof createDetails>} Details */

const KEEP_MS = 5 * 60_000;
const KEEP = 60;

/** @param {string} message @param {number} status */
export const problem = (message, status) => Object.assign(new Error(message), { status });

/** Those with a file to play. @param {Json} item @returns {Json[]} */
export const extrasOf = (item) => (item.Extras?.Metadata ?? []).filter((/** @type {Json} */ x) => x.Media?.[0]?.Part?.[0]?.key);

/** The cast, then who directed it. @param {Json} item */
function people(item) {
  const one = (/** @type {Json} */ p, /** @type {string} */ kind, /** @type {string} */ role) => ({ id: p.id ? `${kind}:${p.id}` : '', name: String(p.tag), role, thumb: String(p.thumb ?? '') });
  return [
    ...(item.Role ?? []).slice(0, 24).map((/** @type {Json} */ p) => one(p, 'actor', String(p.role ?? ''))),
    ...(item.Director ?? []).map((/** @type {Json} */ p) => one(p, 'director', 'Director')),
  ];
}

/** What the pages of a film and of a show both have. @param {string} id @param {Json} item */
export function aboutTitle(id, item) {
  const v = item.updatedAt ?? 0;
  const extras = extrasOf(item);
  const trailer = extras.findIndex((x) => x.subtype === 'trailer');
  return {
    summary: String(item.summary ?? ''),
    tagline: String(item.tagline ?? ''),
    age: String(item.contentRating ?? ''),
    genres: (item.Genre ?? []).map((/** @type {Json} */ g) => String(g.tag)),
    cast: people(item).map((p, i) => ({ id: p.id, name: p.name, role: p.role, picture: p.thumb ? `/pic/${id}/person-${i}?v=${v}` : '' })),
    extras: extras.map((x, i) => ({ id: String(i), title: String(x.title), length: x.duration ? lengthText(x.duration) : '', picture: x.thumb ? `/pic/${id}/extra-${i}?v=${v}` : '' })),
    trailer: trailer < 0 ? '' : String(trailer),
  };
}

/** Where Plex has the picture of a person or an extra: "person-3", "extra-0". '' for none. @param {Json} item @param {string} kind */
export function partPicture(item, kind) {
  const [, what, n] = /^(person|extra)-(\d+)$/.exec(kind) ?? [];
  return String((what === 'person' ? people(item) : what === 'extra' ? extrasOf(item) : [])[Number(n)]?.thumb ?? '');
}

/** @param {{ plex: import('./plex.js').Plex, gone: string }} options gone: what to say when a title isn't there */
export function createDetails({ plex, gone }) {
  /** @type {Map<string, { at: number, item: Json }>} */
  const kept = new Map();
  return {
    /** @param {string} id @param {boolean} [again] ask Plex even when it is still kept @returns {Promise<Json>} */
    async of(id, again = false) {
      const have = kept.get(id);
      if (have && !again && Date.now() - have.at < KEEP_MS) return have.item;
      const item = (await plex.get(`/library/metadata/${id}`, { includeExtras: 1, includeMarkers: 1 })).Metadata?.[0];
      if (!item) throw problem(gone, 404);
      await markMissing(plex, item, again ? undefined : have?.item);
      kept.delete(id);
      kept.set(id, { at: Date.now(), item });
      if (kept.size > KEEP) kept.delete(/** @type {string} */ (kept.keys().next().value));
      return item;
    },
    /** Only when it is still kept. @param {string} id */
    kept: (id) => kept.get(id)?.item,
    /** @param {string} id */
    forget: (id) => void kept.delete(id),
  };
}
