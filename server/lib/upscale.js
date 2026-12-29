// Anime enlarged to 4K. The TV's player shows video on a layer apps can't touch, so this PC does it: ffmpeg reads the
// file, Anime4K runs on the graphics card (libplacebo), the card's own encoder writes 4K HEVC, and the TV plays that.
//
// The TV is given the list of the whole video, or of all from where it begins, at once, in pieces of about two seconds, though none is made yet. The one
// it asks for is made then, and those after it: so moving through the video works as with any other, on the video's own
// clock. Pieces are kept in memory, a few ahead; ffmpeg waits when there are enough. One video at a time.
import { spawn as spawnProgram } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDoorway } from './doorway.js';
import { createStore } from './store.js';
import { createCutter } from './ts-pieces.js';

/** @typedef {ReturnType<typeof createUpscale>} Upscale */
/** @typedef {import('node:child_process').ChildProcess} Program */
/**
 * @typedef {{ id: string, file: string | import('./doorway.js').Relay, lengthMs: number, fps: number, picture: number, sound: { index: number, codec: string, channels: number } | null, from?: number, plain?: boolean }} Video
 *   plain: only turned into a picture the TV can play, at its own size;
 *   from: the piece the TV's list begins with, 0 when left out;
 *   id: no other video's, on any server; file: its path, or the way to read it from another server; picture and sound.index: the tracks' numbers in the file, -1 when Plex hasn't looked into it: the first one then
 */
/** @typedef {{ frames: number, rate: [number, number], perPiece: number, count: number }} Plan rate: frames a second, as a fraction */

/**
 * How the TV gets to a place in the middle. "list": the list itself begins there, so for the TV it is a video from its beginning, and every
 * move loads another list. LG's player freezes when it is sent to a place in the list of the whole video: "place" (told while loading),
 * "seek" (sent there once it plays) and "both" are kept to compare, chosen by hand as "begin" in data/upscale.json.
 */
const BEGINS = ['list', 'place', 'seek', 'both'];
export const SIZE = { width: 3840, height: 2160 };
const SHADERS = fileURLToPath(new URL('../anime4k/', import.meta.url));
/** In the order they run. */
const PASSES = ['Anime4K_Clamp_Highlights.glsl', 'Anime4K_Restore_CNN_M.glsl', 'Anime4K_Upscale_CNN_x2_M.glsl'];
const SHADER = 'anime4k.glsl';
const PIECE_S = 2;
/** Films are 24000/1001 pictures a second, not 23.976. @type {[number, number][]} */
const RATES = [[24000, 1001], [24, 1], [25, 1], [30000, 1001], [30, 1], [50, 1], [60000, 1001], [60, 1]];

/** Made ahead of the last one asked for, and kept behind it. */
const AHEAD = 12;
const BEHIND = 4;
/** A piece this near to the ones made is waited for; one further away is a jump. */
const NEAR = 4;
/** A jump is followed when it is still wanted after this long: a player asks for the beginning before it moves. */
const SETTLE_MS = 200;
const PIECE_MS = 40_000;
/** The TV's player asks for the first pieces of a video before it goes where it should begin: made once, on their own. */
const OPENING = 3;
/** Further than those, before it goes: not taken for a jump at once. */
const OPENING_SETTLE_MS = 3000;
/** Openings kept, a few MB each. */
const OPENINGS = 3;
/** A piece the TV still waits for after a jump away from it is made after all. It is never refused: LG's player takes that for the end of the picture. */
const HOLD_MS = 10_000;
/** Nobody asked for a piece in this long: the graphics card is let go. The next ask starts it again. */
const IDLE_MS = 3 * 60_000;
const CHECK_MS = 60_000;

const BITS = ['-b:v', '25M', '-maxrate', '40M', '-bufsize', '50M'];
/** The graphics cards' own encoders: a processor can't keep up with 4K. AMD, NVIDIA, Intel. @type {Record<string, string[]>} */
export const ENCODERS = {
  hevc_amf: ['-usage', 'transcoding', '-quality', 'balanced', '-rc', 'vbr_peak', ...BITS, '-header_insertion_mode', 'idr'],
  hevc_nvenc: ['-preset', 'p4', '-rc', 'vbr', ...BITS, '-forced-idr', '1', '-no-scenecut', '1', '-bf', '0'],
  hevc_qsv: ['-preset', 'faster', ...BITS, '-forced_idr', '1', '-bf', '0'],
};
/** Sound the TV plays, which goes on as it is. */
export const PASSED_ON = new Set(['aac', 'ac3', 'eac3']);

/** At its own size there is less to say, and a processor manages too when no graphics card can. */
const PLAIN_BITS = ['-b:v', '16M', '-maxrate', '24M', '-bufsize', '30M'];
const PROCESSOR = { libx264: ['-preset', 'veryfast', '-sc_threshold', '0', '-bf', '0'] };

const problem = (/** @type {string} */ message, /** @type {number} */ status) => Object.assign(new Error(message), { status });

/** How a video is cut: every piece the same number of pictures, the last one what is left. @param {{ lengthMs: number, fps: number }} video @returns {Plan} */
export function planOf({ lengthMs, fps }) {
  const wanted = fps > 0 ? fps : 24000 / 1001;
  const rate = RATES.reduce((best, r) => (Math.abs(r[0] / r[1] - wanted) < Math.abs(best[0] / best[1] - wanted) ? r : best));
  const perPiece = Math.round((rate[0] / rate[1]) * PIECE_S);
  const frames = Math.max(1, Math.floor((lengthMs / 1000) * (rate[0] / rate[1])));
  return { frames, rate, perPiece, count: Math.ceil(frames / perPiece) };
}

/** @param {Plan} plan @param {number} frames */
const seconds = ({ rate }, frames) => (frames * rate[1]) / rate[0];

/** Where a piece begins, for the log. @param {Plan} plan @param {number} n */
const at = (plan, n) => seconds(plan, n * plan.perPiece).toFixed(3);

/** The list of all the pieces, for the TV. @param {Plan} plan @param {string} folder @param {number} [from] the first one in it */
export function listOf(plan, folder, from = 0) {
  const lines = ['#EXTM3U', '#EXT-X-VERSION:3', `#EXT-X-TARGETDURATION:${Math.ceil(seconds(plan, plan.perPiece))}`, '#EXT-X-MEDIA-SEQUENCE:0', '#EXT-X-PLAYLIST-TYPE:VOD'];
  for (let n = from; n < plan.count; n++) {
    const frames = Math.min(plan.perPiece, plan.frames - n * plan.perPiece);
    lines.push(`#EXTINF:${seconds(plan, frames).toFixed(6)},`, `${folder}/${n}.ts`);
  }
  return `${[...lines, '#EXT-X-ENDLIST'].join('\n')}\n`;
}

/** What the TV is given first: one quality, and its size. @param {Plan} plan @param {string} list @param {{ width: number, height: number }} [size] */
export const mainListOf = ({ rate }, list, size = SIZE) =>
  `#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-STREAM-INF:BANDWIDTH=${size === SIZE ? 42000000 : 25000000},RESOLUTION=${size.width}x${size.height},FRAME-RATE=${(rate[0] / rate[1]).toFixed(3)}\n${list}\n`;

/** Enlarged to fill 4K, with black at the sides or above when its shape is another. */
const enlarge = [
  `libplacebo=w=${SIZE.width}`, `h=${SIZE.height}`, 'normalize_sar=1', 'pad_crop_ratio=0', 'upscaler=ewa_lanczossharp', `custom_shader_path=${SHADER}`,
  'colorspace=bt709', 'color_primaries=bt709', 'color_trc=bt709', 'range=tv', 'format=nv12',
].join(':');
/** Some encoders leave the colours out, or claim a level only 8K needs, which a TV may refuse. 4K at 24 pictures a second is within 5.1. */
const LABELS = 'hevc_metadata=level=5.1:colour_primaries=1:transfer_characteristics=1:matrix_coefficients=1:video_full_range_flag=0';
const CARD = ['-init_hw_device', 'vulkan=vk', '-filter_hw_device', 'vk'];
/** The same for one that keeps its size and its own colours. @param {string} encoder */
const plainLabels = (encoder) => (encoder.startsWith('hevc') ? ['-bsf:v', 'hevc_metadata=level=5.1'] : []);
const QUIET = ['-hide_banner', '-nostdin', '-loglevel', 'error'];

/** A quarter of a second through everything that is needed: whether this PC can do it. @param {string} encoder @param {string[]} settings */
const trialArgs = (encoder, settings) => [...QUIET, ...CARD, '-f', 'lavfi', '-i', 'color=s=640x360:r=24:d=0.25', '-vf', enlarge, '-c:v', encoder, ...settings, '-bsf:v', LABELS, '-f', 'null', '-'];

const plainTrialArgs = (/** @type {string} */ encoder, /** @type {string[]} */ settings) => [...QUIET, '-f', 'lavfi', '-i', 'color=s=1920x1080:r=24:d=0.25', '-vf', 'format=nv12', '-c:v', encoder, ...settings, ...PLAIN_BITS, ...plainLabels(encoder), '-f', 'null', '-'];

/** Reading over the network goes on after a short break, and doesn't hang for ever. */
const OVER_NETWORK = ['-reconnect', '1', '-reconnect_on_network_error', '1', '-reconnect_delay_max', '5', '-rw_timeout', '30000000'];

/**
 * ffmpeg's orders for the video from one piece on, sent to its output. It runs in the shader's folder, so no Windows path, with
 * its colon, goes into the filter.
 * @param {Omit<Video, 'file'>} video @param {string} input its path or address @param {Plan} plan @param {number} first the piece @param {string} encoder @param {string[]} settings
 */
export function makeArgs(video, input, plan, first, encoder, settings) {
  const skipped = first * plan.perPiece;
  const at = seconds(plan, skipped);
  const { sound } = video;
  const rate = plan.rate.join('/');
  const kept = sound && PASSED_ON.has(sound.codec);
  const { plain } = video;
  return [
    ...QUIET,
    ...(plain ? [] : CARD),
    // Files round their times to the millisecond: a little earlier, or the first picture is missed.
    ...(first > 0 ? ['-ss', (at - 0.002).toFixed(6)] : []),
    ...(/^https?:/.test(input) ? OVER_NETWORK : []),
    '-i', input,
    '-map', video.picture < 0 ? '0:v:0' : `0:${video.picture}`,
    ...(sound ? ['-map', sound.index < 0 ? '0:a:0?' : `0:${sound.index}`] : []),
    '-map_metadata', '-1', '-map_chapters', '-1',
    // The picture may end before the sound: its last frame stays, so every piece in the list comes.
    '-vf', `fps=${rate}:start_time=0,tpad=stop=-1:stop_mode=clone,${plain ? 'format=nv12' : enlarge}`,
    // The sound has to end with the picture.
    '-frames:v', String(plan.frames - skipped), '-t', (seconds(plan, plan.frames - skipped) + 0.001).toFixed(6),
    '-c:v', encoder, ...settings, ...(plain ? PLAIN_BITS : []), '-g', String(plan.perPiece), ...(plain ? plainLabels(encoder) : ['-bsf:v', LABELS]),
    ...(!sound ? [] : kept ? ['-c:a', 'copy'] : ['-c:a', 'eac3', '-b:a', sound.channels > 2 ? '640k' : '256k', ...(sound.channels > 6 ? ['-ac', '6'] : [])]),
    '-output_ts_offset', (at - seconds(plan, (video.from ?? 0) * plan.perPiece)).toFixed(6),
    // Sound may begin a moment before the picture. From the start of the file that would push the whole run later than the others.
    '-avoid_negative_ts', 'disabled',
    '-mpegts_flags', '+pat_pmt_at_frames',
    '-f', 'mpegts', 'pipe:1',
  ];
}

/** What ffmpeg said last, on one line. @param {string} text */
const lastWords = (text) => (text.split(/\r?\n|\r/).map((l) => l.trim()).filter(Boolean).at(-1) ?? '').slice(0, 200);

/**
 * @param {{ dataDir: string, encoders?: Record<string, string[]>, spawn?: (program: string, args: string[], folder: string) => Program }} options
 *   encoders and spawn: others for tests
 */
export function createUpscale({ dataDir, encoders = ENCODERS, spawn = (program, args, cwd) => spawnProgram(program, args, { cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }) }) {
  const folder = join(dataDir, 'upscale');
  const wanted = createStore(join(dataDir, 'upscale.json'), { on: false, begin: 'list' });
  const doorway = createDoorway();

  /** @typedef {{ at: number, program: string, encoder: string, why: string }} Able */
  /** What this PC can do, for upscaling and for plain converting. @type {Map<boolean, Able>} */
  const able = new Map();
  /** @type {Map<boolean, Promise<Able>>} */
  const checking = new Map();
  /** @param {boolean} [plain] @returns {Record<string, string[]>} */
  const encodersFor = (plain) => (plain ? { ...encoders, ...PROCESSOR } : encoders);

  /** @param {string} program @param {string[]} args @returns {Promise<{ ok: boolean, missing: boolean, said: string }>} */
  const trial = (program, args) =>
    new Promise((resolve) => {
      const child = spawn(program, args, folder);
      let said = '';
      const timer = setTimeout(() => child.kill(), 30_000);
      child.stdout?.resume();
      child.stderr?.on('data', (d) => (said = (said + d).slice(-4000)));
      child.on('error', (e) => (clearTimeout(timer), resolve({ ok: false, missing: /** @type {NodeJS.ErrnoException} */ (e).code === 'ENOENT', said: e.message })));
      child.on('close', (code) => (clearTimeout(timer), resolve({ ok: code === 0, missing: false, said })));
    });

  /** Whether this PC can do it and with what. Once it can, it isn't asked again. @param {boolean} [plain] @returns {Promise<Able>} */
  function check(plain = false) {
    const known = able.get(plain);
    if (known && (known.encoder || Date.now() - known.at < CHECK_MS)) return Promise.resolve(known);
    const say = (/** @type {Able} */ now) => (able.set(plain, now), now);
    const asking = checking.get(plain) ?? (async () => {
      await mkdir(folder, { recursive: true });
      await writeFile(join(folder, SHADER), (await Promise.all(PASSES.map((n) => readFile(join(SHADERS, n), 'utf8')))).join('\n'));
      const program = process.env.FFMPEG || 'ffmpeg';
      let why = '';
      for (const [encoder, settings] of Object.entries(encodersFor(plain))) {
        const { ok, missing, said } = await trial(program, (plain ? plainTrialArgs : trialArgs)(encoder, settings));
        if (ok) return say({ at: Date.now(), program, encoder, why: '' });
        // The first is this PC's own card more often than not: what it said is worth the most.
        why ||= missing ? 'ffmpeg is missing on the PC.' : lastWords(said) || 'ffmpeg stopped.';
        if (missing) break;
      }
      console.error(`${plain ? 'Converting' : 'Upscale'} can't run on this PC: ${why}`);
      return say({ at: Date.now(), program, encoder: '', why });
    })().finally(() => checking.delete(plain));
    checking.set(plain, asking);
    return asking;
  }

  /**
   * One run of ffmpeg, from one piece to the end of the video or to a jump.
   * @typedef {{ id: string, from: number, plain: boolean, plan: Plan, child: Program, pieces: Map<number, Buffer>, first: number, next: number, asked: number, at: number,
   *   over: boolean, said: string, waiting: Set<() => void> }} Run next: the piece being made; asked: the last one the TV wanted
   */
  /** @type {Run | null} */
  let now = null;
  /** The first pieces of the videos upscaled last, for as long as they stay the same video. @type {Map<string, Buffer[]>} */
  const openings = new Map();
  /** The one being made. @type {{ id: string, child: Program } | null} */
  let opening = null;
  const openingKey = (/** @type {Video} */ v) => `${v.id}/${v.lengthMs}/${v.sound?.index}`;
  /** Whether a run makes the pieces of this very list. @param {Run | null} run @param {Video} video @returns {run is Run} */
  const serves = (run, video) => !!run && run.id === video.id && run.from === (video.from ?? 0) && run.plain === !!video.plain;
  /** What the TV was told last to play. A player that was sent elsewhere may still ask for a piece of the list it leaves: that starts nothing. @type {{ id: string, from: number, plain: boolean } | null} */
  let told = null;
  const leftBehind = (/** @type {Video} */ video) => !!told && told.id === video.id && (told.from !== (video.from ?? 0) || told.plain !== !!video.plain);
  /** The last start, so that two never run at once. */
  let turn = Promise.resolve();

  const idle = setInterval(() => {
    if (now && Date.now() - now.at > IDLE_MS) stop();
  }, 15_000);
  idle.unref();

  /** @param {Run} run */
  const wake = (run) => {
    for (const go of run.waiting) go();
    run.waiting.clear();
  };

  /** ffmpeg goes on only while the TV is near: it waits when its output isn't read. @param {Run} run */
  const pace = (run) => void (run.next - run.asked > AHEAD ? run.child.stdout?.pause() : run.child.stdout?.resume());

  /** @param {string} [id] only when it is this video's @param {boolean} [plain] and only what is made in this way */
  function stop(id, plain) {
    if (opening && (!id || opening.id === id)) opening.child.kill();
    if (!now || (id && now.id !== id) || (plain !== undefined && now.plain !== plain)) return;
    const run = now;
    now = null;
    run.over = true;
    run.child.kill();
    wake(run);
  }

  /** Makes the first pieces, when they aren't kept. Without them it goes on too. @param {Video} video @param {string} program @param {string} encoder */
  async function makeOpening(video, program, encoder) {
    const key = openingKey(video);
    if (openings.has(key)) return;
    const plan = planOf(video);
    const input = typeof video.file === 'string' ? video.file : await doorway.open(video.file);
    const child = spawn(program, makeArgs(video, input, { ...plan, frames: OPENING * plan.perPiece }, 0, encoder, encoders[encoder] ?? []), folder);
    const mine = (opening = { id: video.id, child });
    /** @type {Buffer[]} */
    const pieces = [];
    const cutter = createCutter((p) => pieces.push(p));
    child.stdout?.on('data', (/** @type {Buffer} */ d) => cutter.add(d));
    child.stderr?.resume();
    const code = await new Promise((resolve) => {
      child.on('error', () => resolve(-1));
      child.on('close', resolve);
    });
    if (opening === mine) opening = null;
    if (code !== 0) return;
    cutter.end();
    if (pieces.length < OPENING) return;
    openings.set(key, pieces);
    if (openings.size > OPENINGS) openings.delete(/** @type {string} */ (openings.keys().next().value));
  }

  /** @param {Video} video @param {number} first @param {boolean} [withOpening] the TV is about to load it, not at its beginning */
  async function begin(video, first, withOpening = false) {
    const { program, encoder, why } = await check(video.plain);
    if (!encoder) throw problem(`The PC can't ${video.plain ? 'convert' : 'upscale'}: ${why}`, 503);
    stop();
    if (withOpening) await makeOpening(video, program, encoder);
    const plan = planOf(video);
    const input = typeof video.file === 'string' ? video.file : await doorway.open(video.file);
    const child = spawn(program, makeArgs(video, input, plan, first, encoder, encodersFor(video.plain)[encoder] ?? []), folder);
    /** @type {Run} */
    const run = { id: video.id, from: video.from ?? 0, plain: !!video.plain, plan, child, pieces: new Map(), first, next: first, asked: first, at: Date.now(), over: false, said: '', waiting: new Set() };
    now = run;
    console.log(`${video.plain ? 'converting' : 'upscale'}: made from piece ${first} on (${at(plan, first)} s) by ${encoder}`);
    const cutter = createCutter((piece) => {
      run.pieces.set(run.next++, piece);
      wake(run);
      pace(run);
    });
    child.stdout?.on('data', (/** @type {Buffer} */ d) => now === run && cutter.add(d));
    child.stderr?.on('data', (d) => (run.said = (run.said + d).slice(-4000).replaceAll(input, 'the video')));
    child.on('error', (e) => (run.said += `\n${e.message}`));
    child.on('close', (code) => {
      if (now !== run) return;
      // Cut off part way, the last piece isn't whole.
      if (code === 0) cutter.end();
      else console.error(`${video.plain ? 'Converting' : 'Upscale'} stopped: ${lastWords(run.said) || `ffmpeg ended with ${code}`}`);
      run.over = true;
      wake(run);
    });
  }

  /** The run that makes this piece, a new one when none does. @param {Video} video @param {number} n @param {AbortSignal} left @param {boolean} starts the TV hasn't loaded it yet */
  async function runFor(video, n, left, starts) {
    const makes = () => (serves(now, video) && (now.pieces.has(n) || (!now.over && n >= now.first && n >= now.next && n < now.next + NEAR)) ? now : null);
    if (makes()) return makes();
    if (leftBehind(video)) return null;
    if (serves(now, video)) {
      const until = Date.now() + (!video.from && n < OPENING + NEAR && openings.has(openingKey(video)) ? OPENING_SETTLE_MS : SETTLE_MS);
      while (!left.aborted && Date.now() < until) await new Promise((resolve) => setTimeout(resolve, 50));
    }
    const before = turn;
    let done = () => {};
    turn = new Promise((resolve) => (done = () => resolve(undefined)));
    try {
      await before;
      if (!makes() && !left.aborted && !leftBehind(video)) await begin(video, n, starts && !video.from && n >= OPENING);
      return makes();
    } finally {
      done();
    }
  }

  /**
   * One piece of the video for the TV, made when it isn't there yet; null when nobody wants it any more.
   * @param {Video} video @param {number} n @param {AbortSignal} [left] the TV went away
   */
  async function piece(video, n, left = new AbortController().signal) {
    const began = Date.now();
    const first = video.from ? undefined : openings.get(openingKey(video))?.[n];
    const say = (/** @type {string} */ what) => console.log(`${video.plain ? 'converting' : 'upscale'}: piece ${n} ${what} after ${Date.now() - began} ms`);
    if (first) return say('sent, of the opening,'), first;
    for (;;) {
      const made = await attempt(video, n, left);
      if (made) return say('sent'), made;
      if (left.aborted || !serves(now, video)) return say('no longer wanted'), null;
      say('held, as the TV moved elsewhere,');
      const until = Date.now() + HOLD_MS;
      while (!left.aborted && Date.now() < until) await new Promise((resolve) => setTimeout(resolve, 100));
      if (left.aborted || !serves(now, video)) return say('no longer wanted'), null;
    }
  }

  /** The same, null also when a jump took its place. @param {Video} video @param {number} n @param {AbortSignal} [left] @param {boolean} [starts] */
  async function attempt(video, n, left = new AbortController().signal, starts = false) {
    if (n >= planOf(video).count) throw problem('no such piece', 404);
    const run = await runFor(video, n, left, starts);
    if (!run || left.aborted) return null;
    run.asked = n;
    run.at = Date.now();
    for (const k of run.pieces.keys()) if (k < n - BEHIND) run.pieces.delete(k);
    pace(run);
    const until = Date.now() + PIECE_MS;
    while (!run.pieces.has(n)) {
      if (left.aborted || (run.over && now !== run)) return null;
      if (run.over) throw problem(`The PC stopped ${video.plain ? 'converting' : 'upscaling'}: ${lastWords(run.said) || 'ffmpeg ended early.'}`, 502);
      if (Date.now() > until) throw problem('The PC took too long.', 504);
      await new Promise((resolve) => {
        const timer = setTimeout(resolve, 1000);
        run.waiting.add(() => (clearTimeout(timer), resolve(undefined)));
      });
    }
    return run.pieces.get(n) ?? null;
  }

  return {
    /** Whether the owner has it turned on. */
    on: async () => (await wanted.read()).on,
    /** @param {boolean} on */
    set: async (on) => void (await wanted.change({ on })),

    /** Makes the first pieces from here, so the TV can begin at once. @param {Video} video @param {number} atMs @returns where its list begins, and how the TV gets to its place */
    async prepare(video, atMs) {
      const plan = planOf(video);
      const n = Math.min(plan.count - 1, Math.max(0, Math.floor(atMs / 1000 / seconds(plan, plan.perPiece))));
      const kept = (await wanted.read()).begin;
      const begin = BEGINS.includes(kept) && !video.plain ? kept : 'list';
      const from = begin === 'list' ? n : 0;
      const its = { ...video, from };
      told = { id: video.id, from, plain: !!video.plain };
      const ready = (await attempt(its, n, undefined, true)) && (n + 1 === plan.count || (await attempt(its, n + 1)));
      if (!ready) throw problem('Something else began to play.', 409);
      return { from, fromMs: Math.round(seconds(plan, from * plan.perPiece) * 1000), begin };
    },

    piece,
    stop,
    close() {
      clearInterval(idle);
      stop();
      doorway.close();
    },
  };
}
