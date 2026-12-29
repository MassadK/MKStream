// Subtitles this PC got from a site, kept in the data folder: the owner's film folders and Plex are left as they are. They
// stand among a video's own as if Plex had listed them.
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createStore } from './store.js';
import { bestMedia } from './versions.js';

/** @typedef {Record<string, any>} Json */
/** @typedef {{ n: number, codec: string, languageCode: string, title: string, sourceKey: string, site: string, hearingImpaired: boolean, forced: boolean }} Saved n: its number, and its file's name */
/** @typedef {ReturnType<typeof createSavedSubtitles>} SavedSubtitles */

/** Far above the numbers Plex gives its own. */
const FIRST = 1e12;

/** @param {string} dir */
export function createSavedSubtitles(dir) {
  const store = createStore(join(dir, 'list.json'), { last: 0, byVideo: /** @type {Record<string, Saved[]>} */ ({}) });
  let writing = Promise.resolve('');
  const fileOf = (/** @type {Saved} */ s) => join(dir, `${s.n}.${s.codec}`);
  return {
    /** A video as Plex describes it, with those kept here added. @param {string} video @param {Json} item @returns {Promise<Json>} */
    async addTo(video, item) {
      const its = (await store.read()).byVideo[video] ?? [];
      const best = its.length ? bestMedia(item) : null;
      if (!best?.Part?.[0]) return item;
      const more = its.map(({ n, site, ...s }) => ({ ...s, id: FIRST + n, streamType: 3, key: 'kept', keptIn: fileOf({ n, site, ...s }), providerTitle: site }));
      const [part, ...parts] = best.Part;
      const media = { ...best, Part: [{ ...part, Stream: [...(part.Stream ?? []), ...more] }, ...parts] };
      return { ...item, Media: item.Media.map((/** @type {Json} */ m) => (m === best ? media : m)) };
    },

    /** @param {string} video @param {Omit<Saved, 'n'>} what @param {Buffer} bytes @returns {Promise<string>} its number among the video's own */
    add(video, what, bytes) {
      const mine = writing.catch(() => '').then(async () => {
        const { last, byVideo } = await store.read();
        const one = { ...what, n: last + 1 };
        await mkdir(dir, { recursive: true });
        await writeFile(fileOf(one), bytes);
        await store.change({ last: one.n, byVideo: { ...byVideo, [video]: [...(byVideo[video] ?? []).filter((s) => s.sourceKey !== what.sourceKey), one] } });
        return String(FIRST + one.n);
      });
      writing = mine;
      return mine;
    },
  };
}
