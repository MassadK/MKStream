// The Plex servers of the signed-in account, and the one that is chosen: the one on this PC, and any other the account can
// use, at home or over the internet. plex.tv says which there are and where; what it said is kept for when it can't be asked.
// On the TV, "the one on this PC" is still the one on the PC: it is found like the others.
import { createStore } from './store.js';

/** @typedef {import('./plex.js').Listed} Listed */
/** @typedef {import('./plex.js').Where} Where */
/** @typedef {{ id: string, name: string, chosen: boolean, up: boolean }} Shown as the TV's menu shows one; up: it answered when last tried */

/** What the server on this PC is called where another one has its id. */
const HOME = 'home';
/** The menu has room for this many. */
const MOST = 5;
const LIST_OLD_MS = 10 * 60_000;
/** When plex.tv or the server here didn't answer. */
const LIST_AGAIN_MS = 60_000;
const TRY_AGAIN_MS = 60_000;
/** One at home answers at once; its home address leads nowhere when it is somewhere else. */
const NEAR_WAIT_MS = 1500;
const FAR_WAIT_MS = 6000;
/** On the TV: the chosen one gets this long before another one is opened in its place. */
const CHOSEN_WAIT_MS = 4000;

/** @param {string} message @param {number} status */
const problem = (message, status) => Object.assign(new Error(message), { status });

/**
 * @template {{ leave: () => void }} L
 * @param {{ plex: import('./plex.js').HomePlex, file: string, make: (plex: import('./plex.js').Plex, id: string) => L, onTv?: boolean, pcUp?: () => Promise<boolean>, now?: () => number }} options
 *   make: everything MKStream does with one server; id: '' for the one on this PC; onTv: this runs on the TV; pcUp: whether MKStream runs on the PC too
 */
export function createServers({ plex, file, make, onTv = false, pcUp = async () => false, now = Date.now }) {
  const store = createStore(file, { chosen: HOME, homeId: '', homeName: 'This PC', others: /** @type {Listed[]} */ ([]), self: /** @type {Listed | null} */ (null) });
  /** @type {Map<string, L>} */
  const made = new Map();
  /** Where each one answered. @type {Map<string, Promise<Where>>} */
  const places = new Map();
  /** Whether each one answered when last tried. @type {Map<string, { at: number, up: boolean }>} */
  const tried = new Map();
  const home = make(onTv ? lineTo(HOME, 'Plex on the PC') : plex, '');
  /** On the TV: which one is open in place of the chosen one, '' for none. @type {Promise<string> | null} */
  let instead = null;
  let listAgainAt = 0;
  /** @type {Promise<void> | null} */
  let listing = null;

  /** Asks plex.tv which there are. */
  async function lookUp() {
    const known = (await plex.homeId()) || (await store.read()).homeId;
    // Not known which of them is the one here: it would show twice.
    if (!known && !onTv) return;
    const all = await plex.servers();
    const homeId = known || ((all.find((s) => s.owned) ?? all[0])?.id ?? '');
    if (!homeId) return;
    const { chosen, others: before } = await store.read();
    const self = all.find((s) => s.id === homeId) ?? null;
    const others = all.filter((s) => s.id !== homeId && /^[\w-]+$/.test(s.id)).sort((a, b) => Number(b.owned) - Number(a.owned) || a.name.localeCompare(b.name));
    if (JSON.stringify(self) !== JSON.stringify((await store.read()).self)) places.delete(HOME);
    for (const s of others) if (JSON.stringify(s) !== JSON.stringify(before.find((b) => b.id === s.id))) places.delete(s.id);
    await store.change({ homeId, homeName: self?.name ?? 'This PC', self, others, ...(others.some((s) => s.id === chosen) ? {} : { chosen: HOME }) });
    listAgainAt = now() + LIST_OLD_MS;
  }
  function refresh() {
    listAgainAt = now() + LIST_AGAIN_MS;
    return (listing ??= lookUp().catch((e) => console.error('servers:', e.message)).finally(() => (listing = null)));
  }

  /** The best address it answers at: at home, else over the internet, else through Plex's own (slow) relay. @param {Listed} server @param {string} as its id here @returns {Promise<Where>} */
  async function find({ id, name, token, connections }, as) {
    const at = async (/** @type {string} */ url, /** @type {number} */ wait) => ((await plex.whoIsAt(url, wait)) === id ? url : Promise.reject(new Error('not there')));
    const first = (/** @type {string[]} */ urls, /** @type {number} */ wait) => Promise.any(urls.map((u) => at(u, wait))).catch(() => '');
    const secure = connections.filter((c) => c.uri.startsWith('https://'));
    const near = connections.filter((c) => c.local && !c.relay);
    // Many routers don't let a name lead to a home address, which Plex's secure ones do: the plain address then.
    const [local, plain, remote] = [
      first(secure.filter((c) => near.includes(c)).map((c) => c.uri), NEAR_WAIT_MS),
      first(near.map((c) => `http://${c.address.includes(':') ? `[${c.address}]` : c.address}:${c.port}`), NEAR_WAIT_MS),
      first(secure.filter((c) => !c.local && !c.relay).map((c) => c.uri), FAR_WAIT_MS),
    ];
    const close = (await local) || (await plain);
    const url = close || (await remote) || (await first(secure.filter((c) => c.relay).map((c) => c.uri), FAR_WAIT_MS));
    tried.set(as, { at: now(), up: !!url });
    if (!url) throw problem(`${name} isn't answering.`, 503);
    return { url, token, far: !close };
  }

  /** @param {string} id @returns {Promise<Where>} */
  async function whereIs(id) {
    const { others, self } = await store.read();
    const server = id === HOME ? self : others.find((s) => s.id === id);
    if (!server) throw problem('That server is no longer in your Plex account.', 404);
    let place = places.get(id);
    if (!place) {
      const mine = (place = find(server, id));
      places.set(id, mine);
      mine.catch(() => places.get(id) === mine && places.delete(id));
    }
    return place;
  }

  /** @param {string} id @param {string} name */
  function lineTo(id, name) {
    return plex.line({
      name,
      ...(id === HOME && { machine: 'The PC' }),
      where: () => whereIs(id),
      lost() {
        places.delete(id);
        tried.set(id, { at: now(), up: false });
      },
      refused: () => void (listAgainAt = 0),
    });
  }

  /** @param {Listed} server */
  function libraryOf({ id, name }) {
    const one = made.get(id) ?? make(lineTo(id, name), id);
    made.set(id, one);
    return one;
  }

  /** Whether one can be used now. @param {string} id */
  const answers = async (id) => (id === HOME && (await pcUp())) || whereIs(id).then(() => true, () => false);

  /** With the PC off, the TV opens on a server that is there. */
  async function findInstead() {
    if (!(await store.read()).self && (await plex.signedIn())) await refresh();
    const { chosen, others, self } = await store.read();
    const all = [...(self ? [HOME] : []), ...others.map((s) => s.id)];
    if (!all.includes(chosen)) return '';
    const rest = Promise.any(all.filter((id) => id !== chosen).map(async (id) => ((await answers(id)) ? id : Promise.reject(new Error('not there'))))).catch(() => '');
    const late = new Promise((resolve) => setTimeout(resolve, CHOSEN_WAIT_MS, false).unref());
    if (await Promise.race([answers(chosen), late])) return '';
    const other = await rest;
    // The network may not be there yet, right after the TV is turned on.
    if (!other) instead = null;
    return other;
  }

  /** The id of the one that is open. */
  async function open() {
    if (onTv) instead ??= findInstead();
    const { chosen, others } = await store.read();
    const id = (await instead) || chosen;
    return others.some((s) => s.id === id) ? id : HOME;
  }

  /** The chosen one, the one on this PC when it is gone. */
  async function current() {
    const id = await open();
    const other = (await store.read()).others.find((s) => s.id === id);
    return other ? libraryOf(other) : home;
  }

  return {
    /** The one on this PC. */
    home,
    current,
    homeOpen: async () => (await open()) === HOME,

    /** Another sign-in: its servers are asked for again. */
    signedInAgain: () => void (listAgainAt = 0),

    /** For the TV's menu, the one on this PC first. @returns {Promise<Shown[]>} */
    async list() {
      if (!(await plex.signedIn())) return [];
      if (now() >= listAgainAt) {
        const asking = refresh();
        if (!(await store.read()).others.length) await asking;
      }
      const { homeName, others, self } = await store.read();
      const chosen = await open();
      // The chosen one is always there to be seen.
      const some = [...others].sort((a, b) => Number(b.id === chosen) - Number(a.id === chosen)).slice(0, MOST - 1);
      const shown = others.filter((s) => some.includes(s));
      const looked = [...(onTv && self ? [HOME] : []), ...shown.map((s) => s.id)];
      for (const id of looked) if (now() - (tried.get(id)?.at ?? -Infinity) > TRY_AGAIN_MS) void whereIs(id).catch(() => {});
      return [
        { id: HOME, name: homeName, chosen: !shown.some((s) => s.id === chosen), up: !onTv || (await pcUp()) || (tried.get(HOME)?.up ?? true) },
        ...shown.map((s) => ({ id: s.id, name: s.name, chosen: s.id === chosen, up: tried.get(s.id)?.up ?? true })),
      ];
    },

    /** Everything the TV asks from now on is about this one. @param {string} id */
    async choose(id) {
      const { chosen, others } = await store.read();
      if (id !== HOME && !others.some((s) => s.id === id)) throw problem('That server is no longer in your Plex account.', 404);
      const [was, left] = [await open(), await current()];
      instead = Promise.resolve('');
      if (id === chosen && id === was) return;
      left.leave();
      await store.change({ chosen: id });
    },
  };
}
