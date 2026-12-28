// A pretend Plex server with invented movies, for the tests and for trying the app without a real one:
//   node server/tools/pretend-plex.js [folder with p_*.jpg posters and h_*.jpg artwork]
// It answers the way Plex does, shortened lists included, and remembers every change it was asked to make.
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const TOKEN = 'pretend-token';
const DAY = 86_400;
const SAMPLE = join(dirname(fileURLToPath(import.meta.url)), '..', 'sample');

// title, year, genres, rating, days since added, resolution, HDR, poster, art, summary
/** @type {[string, number, string[], number, number, string, boolean, string, string, string][]} */
const FILMS = [
  ['Cold Harbor Lights', 2021, ['Thriller', 'Mystery', 'Drama', 'Crime'], 7.7, 1, '4k', true, 'cold', 'h_cold', 'The ferry stops running in November. Four people stay behind on the island, and one of them keeps switching the harbor lights back on.'],
  ['Room Eleven', 2019, ['Thriller', 'Horror'], 7.2, 2, '1080', false, 'key', 'g1', 'A porter finds a key to a room the hotel says it never had.'],
  ['Salt Meridian', 2024, ['Adventure', 'Drama'], 8.1, 2, '4k', true, 'salt', 'h_salt', 'A surveyor carries a flag across a frozen lake to settle a border that both countries have forgotten.'],
  ['The Locksmith Knows', 2024, ['Mystery', 'Crime'], 7.4, 3, '1080', false, 'eye', 'g2', 'She opens doors for a living, and one of them should have stayed shut.'],
  ['Small Boat, Big Water', 2021, ['Family', 'Adventure', 'Comedy'], 6.9, 3, '1080', false, 'whale', 's_ship', 'Two sisters set out to return a whale to the sea it came from.'],
  ['The Field Door', 2023, ['Fantasy', 'Drama'], 7.8, 4, '4k', false, 'door', 'h_cloud', 'A door stands in a field. On some mornings it is open.'],
  ['Low Light, Deep Water', 2022, ['Drama', 'Adventure'], 7.1, 5, '1080', false, 'diver', 'h_cold', 'A diver goes down for the last time and hears someone knock.'],
  ['A Sailor for Winter', 2018, ['Drama', 'Mystery'], 7.5, 6, '1080', false, 'ship', 's_ship', 'An old boatbuilder takes on one last crew, and none of them can sail.'],
  ['Nine Mile Lamp', 2023, ['Mystery', 'Drama'], 7.6, 12, '1080', false, 'light', 'h_cold', 'The lamp can be seen for nine miles. Tonight something at ten miles answers.'],
  ['The Last Long Night', 2022, ['Drama', 'Fantasy'], 7.9, 14, '4k', true, 'redsea', 's_night', 'The sun is late, and a small town decides what to do with the extra hours.'],
  ['goodbye, ground', 2025, ['Sci-Fi', 'Comedy'], 8.0, 18, '4k', true, 'rocket', 's_astro', 'The first tourist on the moon has forgotten to book the way back.'],
  ['The Understudy', 2020, ['Comedy', 'Drama'], 6.8, 22, '1080', false, 'stage', 'g3', 'He knows every part in the play except his own.'],
  ['Night Freight', 2019, ['Crime', 'Thriller', 'Action'], 7.4, 45, '1080', false, 'night', 's_night2', 'The 2:14 has never carried passengers. Tonight it has one.'],
  ['The Ninth Morning', 2017, ['Drama', 'Sci-Fi'], 8.3, 60, '720', false, 'ninth', 's_ninth', 'Every morning is the same one, and he is the only one tired of it.'],
  ['Thirteen Floors Down', 2015, ['Horror', 'Mystery'], 6.4, 90, '1080', false, 'stairs', 'g4', 'The building has twelve floors.'],
  ['One Match Left', 2020, ['Thriller', 'Drama'], 7.0, 120, '1080', false, 'match', 'g5', 'A cabin, a storm, and a single match.'],
  ['Twenty Moons', 2009, ['Sci-Fi', 'Family'], 7.3, 200, 'sd', false, 'moonp', 's_astro', 'A girl counts the moons, and one night there is one too many.'],
  ['Desert Vacancy', 1998, ['Animation', 'Comedy', 'Crime'], 6.7, 300, '720', false, 'motel', 'e5', 'A motel with no guests, no road and a very full register.'],
];

/** @param {number} i @param {number} total */
function film(i, total) {
  const base = /** @type {(typeof FILMS)[number]} */ (FILMS[i % FILMS.length]);
  const round = Math.floor(i / FILMS.length);
  const [title, year, genres, rating, days, resolution, hdr, poster, art, summary] = base;
  const id = 101 + i;
  const director = i % 5;
  return {
    ratingKey: String(id),
    key: `/library/metadata/${id}`,
    guid: `plex://movie/${id}`,
    type: 'movie',
    title: round ? `${title} ${round + 1}` : title,
    summary,
    year: Math.max(1950, year - round * 3),
    duration: (95 + ((i * 7) % 50)) * 60_000,
    // Some lists name another site's score: IMDb's is then only in the full details.
    audienceRating: i % 3 ? 9.6 : Math.max(1, rating - round * 0.2),
    audienceRatingImage: i % 3 ? 'rottentomatoes://image.rating.upright' : 'imdb://image.rating',
    imdb: Math.max(1, rating - round * 0.2),
    Country: [{ tag: title === 'Desert Vacancy' ? 'Japan' : 'Norway' }],
    contentRating: 'PG-13',
    tagline: 'Somebody has to turn it off.',
    addedAt: Math.floor(Date.now() / 1000) - days * DAY - round * 400 * DAY - (total - i),
    updatedAt: 1000,
    thumb: `/library/metadata/${id}/thumb/1?p_${poster}`,
    art: `/library/metadata/${id}/art/1?${art}`,
    Genre: genres.map((tag) => ({ tag })),
    Director: [{ id: 900 + director, tag: ['Ines Varga', 'Paul Lind', 'Noor Haddad', 'Amal Osei', 'Kit Moreno'][director] }],
    Role: ['Tomas Reed', 'Hana Okoye', 'Milo Brandt', 'Lena Sorel', 'Ada Moreau', 'Joe Tan', 'Ruth Bell', 'Sami Aziz'].map((tag, n) => ({
      id: 800 + n, tag, role: ['Anders', 'Ruth', 'The keeper', 'Ida', 'Ferry clerk', 'Police officer', 'A guest', 'The captain'][n], ...(n < 7 ? { thumb: `https://faces.test/c${n + 1}.jpg` } : {}),
    })),
    Media: [{
      videoResolution: resolution, videoCodec: resolution === '4k' ? 'hevc' : 'h264', audioCodec: 'eac3', width: 1280, height: 720, container: 'mp4',
      Part: [{
        key: `/library/parts/${id}/1/file.mp4`, file: `D:\\Movies\\${title} (${year})\\${title}.mp4`, size: 9_400_000_000,
        Stream: [
          { id: id * 10, streamType: 1, codec: 'hevc', ...(hdr ? { colorTrc: 'smpte2084' } : {}) },
          { id: id * 10 + 1, streamType: 2, codec: i === 1 ? 'dca' : 'eac3', language: 'English', channels: 6, selected: true },
          { id: id * 10 + 2, streamType: 2, codec: 'aac', language: 'French', channels: 2 },
          { id: id * 10 + 3, streamType: 3, codec: 'srt', language: 'English', key: `/library/streams/${id * 10 + 3}?en` },
          { id: id * 10 + 4, streamType: 3, codec: 'srt', language: 'Arabic', key: `/library/streams/${id * 10 + 4}?ar` },
          { id: id * 10 + 5, streamType: 3, codec: 'pgs', language: 'French' },
        ],
      }],
    }],
    hdr,
  };
}

/** @param {{ movies?: number, pictures?: string }} [options] @returns {{ server: import('node:http').Server, films: Record<string, any>[], asked: string[] }} */
export function createPretendPlex({ movies = 18, pictures = '' } = {}) {
  /** @type {Record<string, any>[]} */
  const films = Array.from({ length: movies }, (_, i) => film(i, movies));
  if (films[0]) Object.assign(films[0], { viewOffset: 2_400_000, lastViewedAt: 2000 });
  for (const i of [1, 14]) if (films[i]) Object.assign(films[i], { viewCount: 1, lastViewedAt: 1_741_000_000 });
  const COLLECTION = { id: 700, tag: 'Harbor stories' };
  for (const i of [0, 7, 8]) if (films[i]) films[i].Collection = [COLLECTION];
  const genres = [...new Set(films.flatMap((f) => f.Genre.map((/** @type {any} */ g) => g.tag)))].sort();
  /** Everything it was asked that changes something. @type {string[]} */
  const asked = [];

  /** As Plex lists a movie: only its first genres and people, and no word on HDR. @param {any} f */
  const brief = ({ hdr, imdb, Country, tagline, Media, Collection, ...f }) => ({ ...f, Genre: f.Genre.slice(0, 2), Role: f.Role.slice(0, 3), Media: Media.map((/** @type {any} */ m) => ({ ...m, Part: m.Part.map((/** @type {any} */ { Stream, ...p }) => p) })) });
  const extras = [['Trailer', 'trailer', 't4', 130], ['On the set', 'behindTheScenes', 't5', 1080], ['Deleted scenes', 'deletedScene', 't6', 540], ['The ending', 'featurette', 't2', 720]].map(([title, subtype, thumb, s], i) => ({
    ratingKey: String(5000 + i), title, subtype, duration: Number(s) * 1000, thumb: `/library/metadata/${5000 + i}/thumb/1?${thumb}`, Media: [{ width: 1280, height: 720, Part: [{ key: `/library/parts/${5000 + i}/1/file.mp4` }] }],
  }));

  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://plex');
    const { pathname: path, searchParams: q } = url;
    const say = (/** @type {object} */ container) => res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ MediaContainer: container }));
    const none = (status = 404) => void res.writeHead(status).end();
    if (req.headers['x-plex-token'] !== TOKEN) return none(401);
    if (path.startsWith('/:/') || req.method === 'PUT') asked.push(`${req.method} ${path}?${q}`);

    if (path === '/library/sections') {
      const one = (/** @type {string} */ key, /** @type {string} */ title, /** @type {string} */ type) => ({ key, title, type, agent: 'tv.plex.agents.movie', language: 'en-US', contentChangedAt: 1 });
      return say({ Directory: [one('1', 'Movies', 'movie'), one('2', 'TV shows', 'show'), one('3', 'Anime', 'show'), one('4', 'Home videos', 'movie'), one('5', 'Music', 'artist')] });
    }
    const section = /^\/library\/sections\/(\d+)\/(all|genre|country)$/.exec(path);
    if (section) {
      if (section[2] === 'genre') return say({ Directory: genres.map((title, i) => ({ key: String(i + 1), title })) });
      if (section[2] === 'country') return say({ Directory: [{ key: '1', title: 'Japan' }, { key: '2', title: 'Norway' }] });
      if (section[1] !== '1') return say({ totalSize: 3, Metadata: section[1] === '4' && q.get('X-Plex-Container-Size') !== '0' ? [{ ...brief(film(0, 1)), ratingKey: '999', title: 'Private one' }] : [] });
      const has = (/** @type {any[] | undefined} */ tags, /** @type {string} */ id) => (tags ?? []).some((t) => String(t.id) === id);
      const some = films.filter((f) =>
        [...q].every(([k, v]) => {
          if (k === 'genre') return f.Genre.some((/** @type {any} */ g) => g.tag === genres[Number(v) - 1]);
          if (k === 'country') return f.Country[0].tag === (v === '1' ? 'Japan' : 'Norway');
          if (k === 'hdr') return f.hdr;
          if (k === 'actor') return has(f.Role, v);
          if (k === 'director') return has(f.Director, v);
          return k === 'collection' ? has(f.Collection, v) : true;
        }),
      );
      const from = Number(q.get('X-Plex-Container-Start') ?? 0);
      return say({ totalSize: some.length, Metadata: some.slice(from, from + Number(q.get('X-Plex-Container-Size') ?? some.length)).map(brief) });
    }
    const details = (/** @type {any} */ { hdr, imdb, ...f }) => ({ ...f, Rating: [{ image: 'imdb://image.rating', type: 'audience', value: imdb }, { image: 'rottentomatoes://image.rating.ripe', type: 'critic', value: 8.8 }] });
    const several = /^\/library\/metadata\/(\d+(?:,\d+)+)$/.exec(path)?.[1]?.split(',');
    if (several) return say({ Metadata: films.filter((x) => several.includes(x.ratingKey)).map(details) });
    const one = /^\/library\/metadata\/(\d+)(?:\/(matches|match))?$/.exec(path);
    const f = one && films.find((x) => x.ratingKey === one[1]);
    if (one && !f) return none();
    if (one?.[2] === 'matches') {
      const typed = q.get('title');
      const names = typed ? [[typed, q.get('year') || '1984'], [`${typed} Returns`, '1992']] : [[f?.title, f?.year], ['The Harbor', 2011], ['Harbor Lights', 1996]];
      return say({ SearchResult: names.map(([name, year], i) => ({ guid: !typed && !i ? f?.guid : `plex://movie/match-${name}-${year}`, name, year: Number(year), score: 100 - i * 10, summary: 'What Plex says this one is about, in a sentence or two that can run on.', thumb: `https://posters.test/${['p_light', 'p_ship', 'p_night'][i]}.jpg` })) });
    }
    if (one?.[2] === 'match' && f) {
      Object.assign(f, { guid: q.get('guid'), title: q.get('name') });
      return void res.writeHead(200).end();
    }
    if (f) return say({ Metadata: [{ ...details(f), Extras: { Metadata: extras } }] });

    if (path === '/:/scrobble' || path === '/:/unscrobble' || path === '/:/timeline') return void res.writeHead(200).end();
    if (path === '/photo/:/transcode') {
      const name = /([\w]+)(?:\.jpg)?$/.exec(q.get('url') ?? '')?.[1] ?? '';
      const bytes = (pictures && (await readFile(join(pictures, `${name}.jpg`)).catch(() => null))) || (await readFile(join(SAMPLE, 'sample.jpg')));
      return void res.writeHead(200, { 'Content-Type': 'image/jpeg' }).end(bytes);
    }
    if (path.startsWith('/library/streams/')) return void res.writeHead(200).end(await readFile(join(SAMPLE, `sample.${url.search.slice(1)}.srt`)));
    if (path.startsWith('/library/parts/')) {
      const bytes = await readFile(join(SAMPLE, 'sample.mp4'));
      const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? '');
      if (!range) return void res.writeHead(200, { 'Content-Type': 'video/mp4', 'Content-Length': bytes.length }).end(bytes);
      const [from, to] = [Number(range[1]), range[2] ? Number(range[2]) : bytes.length - 1];
      return void res.writeHead(206, { 'Content-Type': 'video/mp4', 'Content-Length': to - from + 1, 'Content-Range': `bytes ${from}-${to}/${bytes.length}` }).end(bytes.subarray(from, to + 1));
    }
    none();
  });
  return { server, films, asked };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  createPretendPlex({ movies: 260, pictures: process.argv[2] }).server.listen(32499, '127.0.0.1', () => console.log('A pretend Plex is on port 32499.'));
}
