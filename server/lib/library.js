// Everything MKStream does with one Plex server: its libraries, titles, playing and pictures. What the owner chose there is
// kept in a folder of its own, because two servers number their titles alike.
import { join } from 'node:path';
import { createAnime } from './anime.js';
import { createCaptions } from './captions.js';
import { markMissing } from './damage.js';
import { createLibraries } from './libraries.js';
import { createMatching } from './matching.js';
import { createMovie } from './movie.js';
import { createMovies } from './movies.js';
import { createPictures } from './pictures.js';
import { createRatings } from './ratings.js';
import { createSavedSubtitles } from './saved-subtitles.js';
import { createShow } from './show.js';
import { createShows } from './shows.js';
import { createStreams } from './stream.js';
import { createSubtitleSearch } from './subtitle-search.js';
import { createSwitches } from './switches.js';

/** @typedef {ReturnType<typeof createLibrary>} Library */
/** Titles asked for at once, for the survey. */
const TOGETHER = 20;

/**
 * @param {{ plex: import('./plex.js').Plex, id: string, dir: string, pictures: string, upscale: import('./upscale.js').Upscale, vision: import('./vision.js').Vision, sites: import('./subtitle-sites.js').SubtitleSites }} options
 *   id: '' for the server on this PC; dir: where its choices are kept
 */
export function createLibrary({ plex, id, dir, pictures, upscale, vision, sites }) {
  const libraries = createLibraries({ plex, file: join(dir, 'libraries.json') });
  const ratings = createRatings({ plex, file: join(dir, 'ratings.json') });
  const anime = createAnime(join(dir, 'anime.json'));
  const movies = createMovies({ plex, libraries, ratings, anime });
  const matching = createMatching({ plex });
  const streams = createStreams({ plex });
  const saved = createSavedSubtitles(join(dir, 'subtitles'));
  const tools = { streams, captions: createCaptions({ plex }), saved, search: createSubtitleSearch({ plex, sites, saved }), upscale, vision, server: id };
  const switches = createSwitches(join(dir, 'switches.json'));
  const movie = createMovie({ plex, movies, matching, tools, switches });
  const shows = createShows({ plex, libraries, movies, ratings, anime });
  const show = createShow({ plex, shows, matching, tools, switches });

  /** Every video of the chosen libraries, with all Plex knows of it. @returns {AsyncGenerator<import('./survey.js').Video>} */
  async function* everything() {
    /** @param {'movie' | 'episode'} kind @param {string[]} ids @returns {AsyncGenerator<import('./survey.js').Video>} */
    async function* inFull(kind, ids) {
      for (let i = 0; i < ids.length; i += TOGETHER) {
        const { Metadata = [] } = await plex.get(`/library/metadata/${ids.slice(i, i + TOGETHER).join(',')}`);
        for (const item of Metadata) {
          await markMissing(plex, item);
          yield { kind, id: String(item.ratingKey), item };
        }
      }
    }
    yield* inFull('movie', (await movies.all()).map((m) => m.id));
    for (const showId of await shows.ids()) yield* inFull('episode', (await show.episodesOf(showId)).map((e) => String(e.ratingKey)));
  }
  /** @param {import('./survey.js').Video} v */
  const player = (v) => (v.kind === 'episode' ? show.videos : movie);

  return {
    /** @type {import('./survey.js').Source} */
    survey: { videos: everything, plan: (v) => player(v).plan(v.id, v.item), decision: (v) => player(v).decision(v.id, 'now') },
    libraries,
    anime,
    movies,
    matching,
    streams,
    switches,
    movie,
    shows,
    show,
    picture: createPictures({ plex, dir: pictures, of: id }),

    /** Movies and episodes are played alike. @param {string | undefined} kind */
    videosOf: (kind) => (/^episode/.test(kind ?? '') ? show.videos : movie),

    /** Another server is chosen: what was still playing here is over. */
    leave() {
      streams.stop();
      upscale.stop();
    },
  };
}
