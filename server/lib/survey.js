// How every video in the chosen libraries would be sent to the TV, sorted by kind: to find those that are converted without
// need, or can't play. It only looks: nothing is started, and no name is kept, just how many and an id to look closer at.

/** @typedef {Record<string, any>} Json */
/** @typedef {{ kind: 'movie' | 'episode', id: string, item: Json }} Video */
/** @typedef {{ way: string, picture: string, sound: string, subtitles: string[], notes: string[], decide: boolean }} Plan decide: Plex converts it, so Plex is asked what it would make of it */
/** What the survey needs of one server. @typedef {{ videos: () => AsyncIterable<Video>, plan: (v: Video) => Promise<Plan>, decision: (v: Video) => Promise<Json> }} Source */
/** @typedef {{ server: number, way: string, picture: string, sound: string, many: number, example: string, plex?: Json }} Group */

/** @param {{ servers: () => Promise<Source[]> }} options servers: the one on this PC first */
export function createSurvey({ servers }) {
  /** @type {{ running: boolean, looked: number, problems: Record<string, number>, groups: Group[], subtitles: Record<string, number>, notes: Record<string, number> } | null} */
  let state = null;

  async function run() {
    const now = (state = { running: true, looked: 0, problems: {}, groups: [], subtitles: {}, notes: {} });
    const count = (/** @type {Record<string, number>} */ where, /** @type {string} */ what) => void (where[what] = (where[what] ?? 0) + 1);
    const wrong = (/** @type {number} */ n, /** @type {any} */ e) => count(now.problems, `server ${n}: ${String(e?.message ?? e).slice(0, 80)}`);
    /** @type {{ group: Group, video: Video, source: Source }[]} */
    const ask = [];
    for (const [n, source] of (await servers()).entries()) {
      try {
        // One after another: somebody may be watching from the same server.
        for await (const video of source.videos()) {
          now.looked++;
          try {
            const { way, picture, sound, subtitles, notes, decide } = await source.plan(video);
            for (const s of subtitles) count(now.subtitles, `server ${n}: ${s}`);
            for (const s of notes) count(now.notes, `server ${n}: ${s}`);
            const same = now.groups.find((g) => g.server === n && g.way === way && g.picture === picture && g.sound === sound);
            if (same) same.many++;
            else {
              const group = { server: n, way, picture, sound, many: 1, example: `${video.kind}/${video.id}` };
              now.groups.push(group);
              if (decide) ask.push({ group, video, source });
            }
          } catch (e) {
            wrong(n, e);
          }
        }
      } catch (e) {
        wrong(n, e);
      }
    }
    for (const { group, video, source } of ask) group.plex = await source.decision(video).catch((e) => ({ problem: String(e.message) }));
    now.groups.sort((a, b) => a.server - b.server || b.many - a.many);
    now.running = false;
  }

  return {
    /** How far it is, or what it found. The first ask begins it. @param {boolean} [again] */
    look(again = false) {
      if (!state || (again && !state.running)) void run().catch((e) => state && Object.assign(state, { running: false, stopped: String(e.message) }));
      return state;
    },
  };
}
