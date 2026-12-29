// The Plex servers of the signed-in account, and the one that is chosen: the one on this PC, and any other the account can
// use, at home or over the internet. plex.tv says which there are and where; what it said is kept for when it can't be asked.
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

/** @param {string} message @param {number} status */
const problem = (message, status) => Object.assign(new Error(message), { status });

/**
 * @template {{ leave: () => void }} L
 * @param {{ plex: import('./plex.js').HomePlex, file: string, make: (plex: import('./plex.js').Plex, id: string) => L, now?: () => number }} options
 *   make: everything MKStream does with one server; id: '' for the one on this PC
 */
export function createServers({ plex, file, make, now = Date.now }) {
  const store = createStore(file, { chosen: HOME, homeId: '', homeName: 'This PC', others: /** @type {Listed[]} */ ([]) });
  const home = make(plex, '');
  /** @type {Map<string, L>} */
  const made = new Map();
  /** Where each one answered. @type {Map<string, Promise<Where>>} */
  const places = new Map();
  /** Whether each one answered when last tried. @type {Map<string, { at: number, up: boolean }>} */
  const tried = new Map();
  let listAgainAt = 0;
  /** @type {Promise<void> | null} */
  let listing = null;

  /** Asks plex.tv which there are. */
  async function lookUp() {
    const homeId = (await plex.homeId()) || (await store.read()).homeId;
    // Not known which of them is the one here: it would show twice.
    if (!homeId) return;
    const all = await plex.servers();
    const { chosen, others: before } = await store.read();
    const others = all.filter((s) => s.id !== homeId && /^[\w-]+$/.test(s.id)).sort((a, b) => Number(b.owned) - Number(a.owned) || a.name.localeCompare(b.name));
    for (const s of others) if (JSON.stringify(s) !== JSON.stringify(before.find((b) => b.id === s.id))) places.delete(s.id);
    await store.change({ homeId, homeName: all.find((s) => s.id === homeId)?.name ?? 'This PC', others, ...(others.some((s) => s.id === chosen) ? {} : { chosen: HOME }) });
    listAgainAt = now() + LIST_OLD_MS;
  }
  function refresh() {
    listAgainAt = now() + LIST_AGAIN_MS;
    return (listing ??= lookUp().catch((e) => console.error('servers:', e.message)).finally(() => (listing = null)));
  }

  /** The best address it answers at: at home, else over the internet, else through Plex's own (slow) relay. @param {Listed} server @returns {Promise<Where>} */
  async function find({ id, name, token, connections }) {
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
    tried.set(id, { at: now(), up: !!url });
    if (!url) throw problem(`${name} isn't answering.`, 503);
    return { url, token, far: !close };
  }

  /** @param {string} id @returns {Promise<Where>} */
  async function whereIs(id) {
    const server = (await store.read()).others.find((s) => s.id === id);
    if (!server) throw problem('That server is no longer in your Plex account.', 404);
    let place = places.get(id);
    if (!place) {
      const mine = (place = find(server));
      places.set(id, mine);
      mine.catch(() => places.get(id) === mine && places.delete(id));
    }
    return place;
  }

  /** @param {Listed} server */
  function libraryOf({ id, name }) {
    const have = made.get(id);
    if (have) return have;
    const line = plex.line({
      name,
      where: () => whereIs(id),
      lost() {
        places.delete(id);
        tried.set(id, { at: now(), up: false });
      },
      refused: () => void (listAgainAt = 0),
    });
    const one = make(line, id);
    made.set(id, one);
    return one;
  }

  /** The chosen one, the one on this PC when it is gone. */
  async function current() {
    const { chosen, others } = await store.read();
    const other = others.find((s) => s.id === chosen);
    return other ? libraryOf(other) : home;
  }

  return {
    /** The one on this PC. */
    home,
    current,
    /** All of them, the one on this PC first. */
    all: async () => [home, ...(await store.read()).others.map(libraryOf)],

    /** Another sign-in: its servers are asked for again. */
    signedInAgain: () => void (listAgainAt = 0),

    /** For the TV's menu, the one on this PC first. @returns {Promise<Shown[]>} */
    async list() {
      if (!(await plex.signedIn())) return [];
      if (now() >= listAgainAt) {
        const asking = refresh();
        if (!(await store.read()).others.length) await asking;
      }
      const { chosen, homeName, others } = await store.read();
      // The chosen one is always there to be seen.
      const some = [...others].sort((a, b) => Number(b.id === chosen) - Number(a.id === chosen)).slice(0, MOST - 1);
      const shown = others.filter((s) => some.includes(s));
      for (const s of shown) if (now() - (tried.get(s.id)?.at ?? -Infinity) > TRY_AGAIN_MS) void whereIs(s.id).catch(() => {});
      return [
        { id: HOME, name: homeName, chosen: !shown.some((s) => s.id === chosen), up: true },
        ...shown.map((s) => ({ id: s.id, name: s.name, chosen: s.id === chosen, up: tried.get(s.id)?.up ?? true })),
      ];
    },

    /** Everything the TV asks from now on is about this one. @param {string} id */
    async choose(id) {
      const { chosen, others } = await store.read();
      if (id !== HOME && !others.some((s) => s.id === id)) throw problem('That server is no longer in your Plex account.', 404);
      if (id === chosen) return;
      (await current()).leave();
      await store.change({ chosen: id });
    },
  };
}
