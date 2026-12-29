// A pretend Plex server with invented movies and shows, for the tests and for trying the app without a real one:
//   node server/tools/pretend-plex.js [folder with p_*.jpg posters and h_*.jpg artwork] [a Matroska file]
// It answers the way Plex does, shortened lists included, and remembers every change it was asked to make.
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const STREAM = '/video/:/transcode/universal/';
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

// title, year, genres, rating, library (2 TV shows, 3 Anime), episodes in each season, days since the last came, poster, art, summary
/** @type {[string, number, string[], number, string, number[], number, string, string, string][]} */
const SHOWS = [
  ['Glass District', 2022, ['Mystery', 'Drama'], 8.6, '2', [8, 10, 8], 0, 'glass', 'h_glass', 'In a tower where every window faces another, a night cleaner starts keeping notes on the people she sees.'],
  ['Nine Mile Lamp', 2020, ['Drama', 'Mystery'], 7.9, '2', [6, 6, 6, 6, 6], 0, 'light', 'h_cold', 'The lamp can be seen for nine miles. Every season somebody follows it home.'],
  ['The Field Door', 2026, ['Fantasy', 'Drama'], 8.0, '2', [2], 3, 'door', 'h_cloud', 'A door stands in a field. On some mornings it is open.'],
  ['The Understudy', 2025, ['Comedy', 'Drama'], 7.4, '2', [10, 2], 6, 'stage', 'g3', 'He knows every part in the play except his own.'],
  ['Desert Vacancy', 2021, ['Comedy', 'Crime'], 7.1, '2', [8, 8, 8, 3], 12, 'motel', 'e5', 'A motel with no guests, no road and a very full register.'],
  ['Night Freight', 2018, ['Crime', 'Drama'], 8.2, '2', [10, 10], 60, 'night', 's_night2', 'The 2:14 has never carried passengers. Every week it has one more.'],
  ['Twenty Moons', 2017, ['Sci-Fi', 'Drama'], 7.7, '2', [12], 200, 'moonp', 's_astro', 'A girl counts the moons, and one night there is one too many.'],
  ['Comet Homeroom', 2026, ['Animation', 'Slice of life'], 8.8, '3', [9], 0, 'a1', 'h_comet', 'The astronomy club has one telescope, three members and eleven nights until the comet.'],
  ['Cloud Post Office', 2025, ['Animation', 'Slice of life'], 8.4, '3', [12, 12], 1, 'a2', 'h_cloud', 'Letters that were never sent end up above the clouds. Someone still has to deliver them.'],
  ['Ash Road Ronin', 2024, ['Animation', 'Action'], 8.7, '3', [18], 4, 'a3', 'r_ronin', 'He sold his sword for a map. The map only shows where he has already been.'],
  ['Lanterns After Rain', 2026, ['Animation', 'Drama'], 0, '3', [3], 4, 'a4', 'g5', 'Every lantern on the hill belongs to someone who said they would be back.'],
  ['Signal Runner Zero', 2023, ['Animation', 'Sci-Fi'], 8.1, '3', [6], 20, 'a5', 'r_signal', 'The network is down, so the messages go on foot.'],
  ['Moon Lake Inn', 2019, [], 0, '3', [4], 90, 'a6', 'r_inn', ''],
];
const STILLS = ['e1', 'e2', 'e3', 'e4', 'e5', 'e6', 'g1', 'g2', 'g4', 'g6'];
const NAMES = ['The First Window', 'Floor Fourteen', 'Night Shift Rules', 'A Key Nobody Cut', 'The Window Across', 'Nine Days of Light', 'The Elevator Stops', 'What the Cleaner Saw', 'Every Light but One', 'The Long Corridor', 'Someone Upstairs', 'Morning, Finally'];
const LINES = ['The night crew has nine rules. Mara breaks the first one early.', 'A key turns up that opens a floor nobody has heard of.', 'The same light on the fourteenth floor has been on for nine days.', 'Mara takes the elevator up and finds the door already open.'];

/** A show and its episodes, as Plex describes them. @param {number} i */
function show(i) {
  const [title, year, genres, rating, library, seasons, days, poster, art, summary] = /** @type {(typeof SHOWS)[number]} */ (SHOWS[i]);
  const id = 2001 + i;
  const now = Math.floor(Date.now() / 1000);
  const count = seasons.reduce((n, x) => n + x, 0);
  const anime = library === '3';
  let n = 0;
  const episodes = seasons.flatMap((many, s) =>
    Array.from({ length: many }, (_, e) => {
      const at = n++;
      const key = 30_000 + i * 200 + at;
      // As many anime files are: a picture and sound the TV has no player for.
      const tenBit = title === 'Cloud Post Office' && s === 1;
      const duration = (anime ? 24 : 47 + (e % 5)) * 60_000;
      return {
        ratingKey: String(key),
        key: `/library/metadata/${key}`,
        type: 'episode',
        title: anime && title !== 'Cloud Post Office' ? `Episode ${e + 1}` : NAMES[e % NAMES.length],
        summary: LINES[e % LINES.length],
        index: e + 1,
        parentIndex: s + 1,
        parentRatingKey: String(20_000 + i * 20 + s + 1),
        grandparentRatingKey: String(id),
        parentTitle: `Season ${s + 1}`,
        grandparentTitle: title,
        duration,
        // One a week, the last one `days` ago.
        addedAt: now - days * DAY - (count - 1 - at) * 7 * DAY - 60,
        originallyAvailableAt: `${year + s}-03-0${1 + (e % 9)}`,
        thumb: `/library/metadata/${key}/thumb/1?${STILLS[(at + i) % STILLS.length]}`,
        Marker: [{ type: 'intro', startTimeOffset: 4000, endTimeOffset: 20_000 }, { type: 'credits', startTimeOffset: duration - 90_000, endTimeOffset: duration, final: true }],
        Media: [{
          videoResolution: anime ? '1080' : '4k', videoCodec: tenBit ? 'h264' : 'hevc', audioCodec: tenBit ? 'flac' : 'eac3', width: 1280, height: 720, container: 'mp4',
          Part: [{
            key: `/library/parts/${key}/1/file.mp4`, file: `D:\\TV\\${title}\\Season ${s + 1}\\${title} s${s + 1}e${e + 1}.mkv`, size: 2_100_000_000,
            Stream: [
              { id: key * 10, streamType: 1, codec: tenBit ? 'h264' : 'hevc', ...(tenBit ? { bitDepth: 10, profile: 'high 10', frameRate: 23.976 } : {}) },
              { id: key * 10 + 1, streamType: 2, codec: tenBit ? 'flac' : 'eac3', language: anime ? 'Japanese' : 'English', languageCode: anime ? 'jpn' : 'eng', channels: 6, selected: true },
              { id: key * 10 + 2, streamType: 3, codec: 'srt', language: 'Arabic', languageCode: 'ara', key: `/library/streams/${key * 10 + 2}?ar` },
            ],
          }],
        }],
      };
    }),
  );
  return {
    episodes,
    library,
    ratingKey: String(id),
    key: `/library/metadata/${id}/children`,
    guid: `plex://show/${id}`,
    type: 'show',
    title,
    summary,
    year,
    contentRating: 'TV-14',
    addedAt: now - days * DAY - count * 7 * DAY,
    updatedAt: 1000,
    imdb: rating,
    audienceRating: 9.4,
    audienceRatingImage: 'rottentomatoes://image.rating.upright',
    childCount: seasons.length,
    leafCount: count,
    thumb: `/library/metadata/${id}/thumb/1?p_${poster}`,
    art: `/library/metadata/${id}/art/1?${art}`,
    Genre: genres.map((tag) => ({ tag })),
    Country: [{ tag: anime ? 'Japan' : 'Norway' }],
    Role: ['Ada Moreau', 'Joe Tan', 'Lena Sorel', 'Ruth Bell', 'Sami Aziz', 'Milo Brandt'].map((tag, x) => ({ id: 820 + x, tag, role: ['Mara', 'The night guard', 'Ida', 'Floor nine', 'The super', 'A voice'][x], thumb: `https://faces.test/c${x + 1}.jpg` })),
  };
}

/** A disc's file: TrueHD sound with a Dolby track beside it, and everything inside. @param {number} id @param {string} file */
const disc = (id, file) => ({
  container: 'mkv', audioCodec: 'truehd',
  Part: [{
    id, key: `/library/parts/${id}/1/file.mkv`, file, size: 60_000_000_000,
    Stream: [
      { id: id * 10, index: 0, streamType: 1, codec: 'hevc', colorTrc: 'smpte2084', DOVIPresent: true, DOVIProfile: 8 },
      { id: id * 10 + 1, index: 1, streamType: 2, codec: 'truehd', extendedDisplayTitle: 'English (TrueHD Atmos 7.1)', language: 'English', languageCode: 'eng', channels: 8, default: true, selected: true },
      { id: id * 10 + 2, index: 2, streamType: 2, codec: 'ac3', language: 'English', languageCode: 'eng', channels: 6 },
      { id: id * 10 + 3, index: 3, streamType: 3, codec: 'srt', language: 'English', languageCode: 'eng', hearingImpaired: true },
      { id: id * 10 + 4, index: 4, streamType: 3, codec: 'ass', language: 'Arabic', languageCode: 'ara' },
      { id: id * 10 + 5, index: 5, streamType: 3, codec: 'pgs', language: 'French', languageCode: 'fra' },
      { id: id * 10 + 6, index: 0, streamType: 3, codec: 'eia_608', language: 'English' },
    ],
  }],
});

/** @param {number} i @param {number} total @param {number} [skip] another server has other films under the same numbers */
function film(i, total, skip = 0) {
  const base = /** @type {(typeof FILMS)[number]} */ (FILMS[(i + skip) % FILMS.length]);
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
      videoResolution: resolution, videoCodec: resolution === '4k' ? 'hevc' : 'h264', audioCodec: 'eac3', width: 1280, height: 720, container: 'mp4', bitrate: 24_150,
      Part: [{
        key: `/library/parts/${id}/1/file.mp4`, file: `D:\\Movies\\${title} (${year})\\${title}.mp4`, size: 9_400_000_000,
        Stream: [
          { id: id * 10, streamType: 1, codec: 'hevc', bitDepth: 10, frameRate: 23.976, bitrate: 23_500, ...(hdr ? { colorTrc: 'smpte2084' } : {}) },
          { id: id * 10 + 1, streamType: 2, codec: i === 1 ? 'dca' : 'eac3', language: 'English', channels: 6, selected: true },
          { id: id * 10 + 2, streamType: 2, codec: 'aac', language: 'French', channels: 2 },
          { id: id * 10 + 3, streamType: 3, codec: 'srt', language: 'English', key: `/library/streams/${id * 10 + 3}?en` },
          { id: id * 10 + 4, streamType: 3, codec: 'srt', language: 'Arabic', key: `/library/streams/${id * 10 + 4}?ar` },
          { id: id * 10 + 6, streamType: 3, codec: 'srt', language: 'Arabic', key: `/library/streams/${id * 10 + 6}?ar`, providerTitle: 'OpenSubtitles' },
          { id: id * 10 + 5, streamType: 3, codec: 'pgs', language: 'French' },
        ],
      }],
    }],
    hdr,
  };
}

/** @param {{ movies?: number, pictures?: string, disc?: string, id?: string, skip?: number }} [options] disc: a Matroska file, for the third movie; id: the server's own @returns {{ server: import('node:http').Server, films: Record<string, any>[], shows: ReturnType<typeof show>[], asked: string[] }} */
export function createPretendPlex({ movies = 18, pictures = '', disc: discFile = '', id: serverId = 'pretend-1', skip = 0 } = {}) {
  /** @type {Record<string, any>[]} */
  const films = Array.from({ length: movies }, (_, i) => film(i, movies, skip));
  if (films[0]) Object.assign(films[0], { viewOffset: 2_400_000, lastViewedAt: 2000 });
  if (films[2]) Object.assign(films[2].Media[0], disc(103, discFile));
  if (films[1]) films[1].Media[0].Part[0].Stream = films[1].Media[0].Part[0].Stream.filter((/** @type {any} */ s) => s.streamType !== 3);
  for (const i of [1, 14]) if (films[i]) Object.assign(films[i], { viewCount: 1, lastViewedAt: 1_741_000_000 });
  const shows = SHOWS.map((_, i) => show(i));
  /** Marks the first ones as seen, a minute apart. @param {number} i @param {number} many @param {number} [left] how far the next one got */
  const see = (i, many, left = 0) => {
    const { episodes } = /** @type {{ episodes: Record<string, any>[] }} */ (shows[i]);
    episodes.slice(0, many).forEach((e, n) => Object.assign(e, { viewCount: 1, lastViewedAt: 5000 + i + n * 60 }));
    if (left) Object.assign(episodes[many] ?? {}, { viewOffset: left, lastViewedAt: 9000 });
  };
  see(0, 12, 1_620_000);
  see(1, 30);
  see(5, 3);
  see(8, 20, 180_000);
  const COLLECTION = { id: 700, tag: 'Harbor stories' };
  for (const i of [0, 7, 8]) if (films[i]) films[i].Collection = [COLLECTION];
  const genres = [...new Set(films.flatMap((f) => f.Genre.map((/** @type {any} */ g) => g.tag)))].sort();
  /** Everything it was asked that changes something. @type {string[]} */
  const asked = [];
  let session = '';
  /** Videos that count as playing: Plex refuses to convert one of them again. @type {Set<string>} */
  const held = new Set();

  /** As Plex lists a movie: only its first genres and people, and no word on HDR. @param {any} f */
  const brief = ({ hdr, imdb, Country, tagline, Media, Collection, ...f }) => ({ ...f, Genre: f.Genre.slice(0, 2), Role: f.Role.slice(0, 3), Media: Media.map((/** @type {any} */ m) => ({ ...m, Part: m.Part.map((/** @type {any} */ { Stream, ...p }) => p) })) });
  const seenIn = (/** @type {any} */ s) => s.episodes.filter((/** @type {any} */ e) => e.viewCount).length;
  const briefShow = (/** @type {any} */ { episodes, library, imdb, Country, ...s }) => ({ ...s, viewedLeafCount: seenIn({ episodes }), Genre: s.Genre.slice(0, 2), Role: s.Role.slice(0, 3) });
  const briefEpisode = (/** @type {any} */ { Marker, ...e }) => ({ ...e, Media: e.Media.map((/** @type {any} */ m) => ({ ...m, Part: m.Part.map((/** @type {any} */ { Stream, ...p }) => p) })) });
  const kindsOf = (/** @type {string} */ library) => [...new Set(shows.filter((s) => s.library === library).flatMap((s) => s.Genre.map((g) => g.tag)))].sort();
  const extras = [['Trailer', 'trailer', 't4', 130], ['On the set', 'behindTheScenes', 't5', 1080], ['Deleted scenes', 'deletedScene', 't6', 540], ['The ending', 'featurette', 't2', 720]].map(([title, subtype, thumb, s], i) => ({
    ratingKey: String(5000 + i), title, subtype, duration: Number(s) * 1000, thumb: `/library/metadata/${5000 + i}/thumb/1?${thumb}`, Media: [{ width: 1280, height: 720, Part: [{ key: `/library/parts/${5000 + i}/1/file.mp4` }] }],
  }));

  /** What a site has for a video: more of them in English, and nothing for the last film. @param {string} id @param {string} language */
  const online = (id, language) =>
    (language === 'ar' ? ['WEB-DL.1080p', 'BluRay.x264'] : ['BluRay.2160p.REMUX', 'WEB-DL.1080p', 'HDRip', 'BluRay.1080p.SDH']).slice(0, id === films.at(-1)?.ratingKey ? 0 : 9).map((release, i) => ({
      id: 9000 + i, key: `/library/streams/online/${language}-${i}`, streamType: 3, codec: 'srt', language: language === 'ar' ? 'العربية' : 'English', languageCode: language === 'ar' ? 'ara' : 'eng', title: `${[...films, ...shows.flatMap((s) => s.episodes)].find((x) => x.ratingKey === id)?.title.replaceAll(' ', '.')}.${release}`,
      providerTitle: 'OpenSubtitles', sourceKey: `site-${id}-${language}-${i}`, score: String(900 - i * 100), perfectMatch: i === 1 ? '1' : '0', hearingImpaired: release.endsWith('SDH'), fails: release === 'HDRip',
    }));

  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://plex');
    const { pathname: path, searchParams: q } = url;
    const say = (/** @type {object} */ container) => res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ MediaContainer: container }));
    const none = (status = 404) => void res.writeHead(status).end();
    if (path === '/identity') return say({ machineIdentifier: serverId });
    if (req.headers['x-plex-token'] !== TOKEN) return none(401);
    if (path.startsWith('/:/') || path.startsWith(STREAM) || req.method === 'PUT') asked.push(`${req.method} ${path}?${q}`);

    if (path === '/library/sections') {
      const one = (/** @type {string} */ key, /** @type {string} */ title, /** @type {string} */ type) => ({ key, title, type, agent: 'tv.plex.agents.movie', language: 'en-US', contentChangedAt: 1 });
      return say({ Directory: [one('1', 'Movies', 'movie'), one('2', 'TV shows', 'show'), one('3', 'Anime', 'show'), one('4', 'Home videos', 'movie'), one('5', 'Music', 'artist')] });
    }
    const section = /^\/library\/sections\/(\d+)\/(all|genre|country|onDeck)$/.exec(path);
    if (section && (section[1] === '2' || section[1] === '3')) {
      const theirs = shows.filter((s) => s.library === section[1]);
      const kinds = kindsOf(section[1]);
      const page = (/** @type {any[]} */ all) => {
        const from = Number(q.get('X-Plex-Container-Start') ?? 0);
        return say({ totalSize: all.length, Metadata: all.slice(from, from + Number(q.get('X-Plex-Container-Size') ?? all.length)) });
      };
      if (section[2] === 'genre') return say({ Directory: kinds.map((title, i) => ({ key: String(i + 1), title })) });
      if (section[2] === 'country') return say({ Directory: [{ key: '1', title: 'Japan' }] });
      if (section[2] === 'onDeck') {
        const next = theirs.filter((s) => s.episodes.some((/** @type {any} */ e) => e.viewCount || e.viewOffset)).map((s) => s.episodes.find((/** @type {any} */ e) => !e.viewCount));
        return say({ Metadata: next.filter((e) => e !== undefined).map(briefEpisode) });
      }
      if (q.get('type') === '4') return page(theirs.flatMap((s) => s.episodes).sort((a, b) => b.addedAt - a.addedAt).map(briefEpisode));
      return page(theirs.filter((s) => {
        const [genre, country, actor] = [q.get('genre'), q.get('country'), q.get('actor')];
        return (!genre || s.Genre.some((g) => g.tag === kinds[Number(genre) - 1])) && (!country || s.Country[0]?.tag === 'Japan') && (!actor || s.Role.some((r) => String(r.id) === actor));
      }).map(briefShow));
    }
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
    const details = (/** @type {any} */ { hdr, imdb, episodes, library, ...f }) => ({ ...f, Rating: [...(imdb ? [{ image: 'imdb://image.rating', type: 'audience', value: imdb }] : []), { image: 'rottentomatoes://image.rating.ripe', type: 'critic', value: 8.8 }] });
    const several = /^\/library\/metadata\/(\d+(?:,\d+)+)$/.exec(path)?.[1]?.split(',');
    if (several) return say({ Metadata: [...films, ...shows, ...shows.flatMap((x) => x.episodes)].filter((x) => several.includes(x.ratingKey)).map((x) => (x.type === 'episode' ? x : details(x))) });
    const leaves = /^\/library\/metadata\/(\d+)\/allLeaves$/.exec(path);
    if (leaves) return say({ Metadata: shows.find((s) => s.ratingKey === leaves[1])?.episodes.map(briefEpisode) ?? [] });
    const sub = /^\/library\/metadata\/(\d+)\/subtitles$/.exec(path);
    if (sub && req.method === 'GET') return void setTimeout(() => say({ Stream: online(String(sub[1]), q.get('language') ?? 'en') }), 300);
    if (sub && req.method === 'PUT') {
      const [, language = '', n] = /online\/(\w+)-(\d+)$/.exec(q.get('key') ?? '') ?? [];
      const picked = online(String(sub[1]), language)[Number(n)];
      const its = [...films, ...shows.flatMap((s) => /** @type {Record<string, any>[]} */ (s.episodes))].find((x) => x.ratingKey === sub[1])?.Media[0].Part[0].Stream;
      if (!picked || !its) return none();
      // As Plex does when its own site fails: yes, and nothing more.
      if (picked.fails) return void res.writeHead(200).end();
      // Like Plex, it answers first and has the file a little later.
      setTimeout(() => its.push({ ...picked, id: 90_000 + its.length + Number(sub[1]) * 100, key: `/library/streams/${sub[1]}${its.length}?${language}` }), 500);
      return void res.writeHead(200).end();
    }
    const one = /^\/library\/metadata\/(\d+)(?:\/(matches|match))?$/.exec(path);
    const episode = one && shows.flatMap((s) => s.episodes).find((e) => e.ratingKey === one[1]);
    if (episode) return say({ Metadata: [episode] });
    const f = one && [...films, ...shows].find((x) => x.ratingKey === one[1]);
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

    if (path === '/:/scrobble' || path === '/:/unscrobble') {
      // A show or a season marks all of its episodes.
      const key = q.get('key') ?? '';
      for (const s of shows) for (const e of /** @type {Record<string, any>[]} */ (s.episodes)) {
        if (![e.ratingKey, e.parentRatingKey, e.grandparentRatingKey].includes(key)) continue;
        delete e.viewOffset;
        if (path === '/:/scrobble') Object.assign(e, { viewCount: (e.viewCount ?? 0) + 1, lastViewedAt: Math.floor(Date.now() / 1000) });
        else delete e.viewCount;
      }
      return void res.writeHead(200).end();
    }
    if (path === '/:/timeline') {
      if (q.get('state') === 'stopped') held.delete(q.get('key') ?? '');
      return void res.writeHead(200).end();
    }
    if (path === '/transcode/sessions') return say({ size: session ? 1 : 0, ...(session ? { TranscodeSession: [{ key: `/transcode/sessions/${session}`, videoDecision: 'copy', audioDecision: 'transcode', sourceVideoCodec: 'hevc', videoCodec: 'hevc', sourceAudioCodec: 'dca', audioCodec: 'eac3', audioChannels: 6, speed: 6.24, transcodeHwRequested: true }] } : {}) });
    if (path.startsWith(STREAM)) {
      const what = path.slice(STREAM.length);
      if (what === 'decision') {
        const own = String(req.headers['x-plex-client-profile-extra']).includes('audioCodec=eac3,ac3&replace=true');
        return say({ generalDecisionText: 'Direct play not available; Conversion OK.', transcodeDecisionText: 'Direct stream', Metadata: [{ title: 'Kept to itself', Media: [{ Part: [{ file: '/kept/to/itself.mkv', Stream: [{ streamType: 1, decision: 'copy', codec: 'hevc', bitDepth: 10 }, { streamType: 2, decision: 'transcode', codec: own ? 'eac3' : 'mp3', channels: 6 }] }] }] }] });
      }
      if (what === 'start.m3u8' && held.has(q.get('path') ?? '')) return none(400);
      if (what === 'start.m3u8') {
        session = q.get('session') ?? '';
        held.add(q.get('path') ?? '');
      }
      if (what === 'stop') session = '';
      // Not for a player it only knows as an LG TV.
      if (what === 'start.m3u8' && req.headers['x-plex-client-profile-name'] !== 'generic') return none(400);
      if (what === 'start.m3u8') return void res.writeHead(200).end(`#EXTM3U\n#EXT-X-STREAM-INF:PROGRAM-ID=1,BANDWIDTH=1\nsession/${q.get('session')}/base/index.m3u8\n`);
      return void res.writeHead(200, { 'Content-Type': 'video/mp2t' }).end(what.split('/').at(-1));
    }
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
      if (from >= bytes.length) return none(416);
      return void res.writeHead(206, { 'Content-Type': 'video/mp4', 'Content-Length': Math.min(to + 1, bytes.length) - from, 'Content-Range': `bytes ${from}-${Math.min(to, bytes.length - 1)}/${bytes.length}` }).end(bytes.subarray(from, to + 1));
    }
    none();
  });
  return { server, films, shows, asked };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  createPretendPlex({ movies: 260, pictures: process.argv[2], disc: process.argv[3] }).server.listen(32499, '127.0.0.1', () => console.log('A pretend Plex is on port 32499.'));
  createPretendPlex({ movies: 40, pictures: process.argv[2], id: 'pretend-2', skip: 10 }).server.listen(32498, '127.0.0.1', () => console.log('Another one is on port 32498.'));
}
