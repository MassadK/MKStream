// One question to a subtitle site.
import { problem } from './details.js';

const TIMEOUT_MS = 12_000;
const LARGEST = 8 * 1024 * 1024;

/** One question to a site. What went wrong on the way is told without the address, which may hold a key. @param {typeof fetch} fetchSite @param {string} name */
export const asker = (fetchSite, name) => async (/** @type {URL} */ url, /** @type {RequestInit} */ options = {}) => {
  if (url.protocol !== 'https:') throw problem(`${name} sent an address that can't be used.`, 502);
  return fetchSite(url, { ...options, signal: AbortSignal.timeout(TIMEOUT_MS) }).catch(() => {
    throw problem(`${name} isn't answering.`, 503);
  });
};

/** @param {Response} res @param {string} name */
export async function bytesOf(res, name) {
  if (!res.ok) throw problem(`${name} couldn't send this one (${res.status}).`, 502);
  if (Number(res.headers.get('content-length') ?? 0) > LARGEST) throw problem(`What ${name} sent is no subtitle file.`, 502);
  return Buffer.from(await res.arrayBuffer());
}
