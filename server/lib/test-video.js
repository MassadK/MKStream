// The one video this version plays: the sample that comes with MKStream, or your own. To use your own, put a video
// (.mp4 or .mkv) in data/test-video, with its subtitles (.srt or .vtt) beside it.
import { readFile, readdir } from 'node:fs/promises';
import { extname, join, parse } from 'node:path';
import { VIDEO_TYPES } from './media.js';

const SUBTITLE_TYPES = ['.srt', '.vtt'];
const LANGUAGES = { ar: 'Arabic', ara: 'Arabic', arabic: 'Arabic', en: 'English', eng: 'English', english: 'English' };

/** What a subtitle file is called in the player: its language when the name says it. @param {string} file */
export function subtitleLabel(file) {
  const words = parse(file).name.toLowerCase().split(/[.\s_-]+/);
  const known = words.map((w) => LANGUAGES[/** @type {keyof typeof LANGUAGES} */ (w)]).filter(Boolean);
  return known.at(-1) ?? parse(file).name;
}

/** Arabic first, then English, then the rest by name. @param {string} label */
const rank = (label) => (label === 'Arabic' ? 0 : label === 'English' ? 1 : 2);

/** @param {string} dir @returns {Promise<string[]>} */
const list = (dir) => readdir(dir).then((names) => names.sort(), () => []);

/** @param {{ sampleDir: string, ownDir: string }} dirs */
export function createTestVideo({ sampleDir, ownDir }) {
  async function find() {
    const own = await list(ownDir);
    const video = own.find((f) => VIDEO_TYPES.includes(extname(f).toLowerCase()));
    const dir = video ? ownDir : sampleDir;
    const files = video ? own : await list(sampleDir);
    const subtitles = files
      .filter((f) => SUBTITLE_TYPES.includes(extname(f).toLowerCase()))
      .map((f) => ({ file: join(dir, f), label: subtitleLabel(f) }))
      .sort((a, b) => rank(a.label) - rank(b.label) || a.label.localeCompare(b.label));
    return { own: !!video, file: join(dir, video ?? 'sample.mp4'), subtitles };
  }

  return {
    /** The file to play. */
    file: async () => (await find()).file,
    /** What the TV shows and needs to play it. */
    async describe() {
      const v = await find();
      const languages = v.subtitles.map((s) => s.label).join(' and ');
      const facts = languages ? [`Subtitles: ${languages}`] : ['No subtitles'];
      const subtitles = v.subtitles.map((s, i) => ({ path: `/api/subtitles/${i}`, label: s.label, source: 'file' }));
      if (v.own) {
        const about = 'Your own test video, from the data/test-video folder on the PC.';
        return { title: parse(v.file).name, about, facts, path: '/media/test-video', art: '/art/sample.jpg', width: 0, height: 0, durationMs: 0, subtitles };
      }
      const sample = JSON.parse(await readFile(join(sampleDir, 'sample.json'), 'utf8'));
      return { ...sample, facts: [...sample.facts, ...facts], path: '/media/test-video', art: '/art/sample.jpg', subtitles };
    },
    /** One subtitle file's bytes, or null. @param {string} id */
    async subtitle(id) {
      const one = (await find()).subtitles[Number(id)];
      return one ? readFile(one.file) : null;
    },
  };
}
