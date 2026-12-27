// The PC's own line to the TV (SSH, set up once by setup.cmd). Used when the TV refuses something the app asks for.
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';

/** The menus the app may open, and nothing else. */
const MENUS = new Set(['inStart', 'ezAdjust']);
const TIMEOUT_MS = 15_000;

/** @typedef {{ address: string, key: string }} TvSettings */

/** @param {string} menu The command the TV runs to open one of LG's service menus. */
export function serviceMenuCommand(menu) {
  if (!MENUS.has(menu)) throw Object.assign(new Error('unknown menu'), { status: 400 });
  const payload = JSON.stringify({ id: 'com.webos.app.factorywin', params: { id: 'executeFactory', irKey: menu } });
  return `luna-send -n 1 luna://com.webos.applicationManager/launch '${payload}'`;
}

/** @param {string} command @param {string[]} args @returns {Promise<{ code: number | null, out: string }>} */
function run(command, args) {
  return new Promise((resolve) => {
    const child = spawn(command, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    const timer = setTimeout(() => child.kill(), TIMEOUT_MS);
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (out += d));
    child.on('error', (e) => (clearTimeout(timer), resolve({ code: null, out: e.message })));
    child.on('close', (code) => (clearTimeout(timer), resolve({ code, out: out.trim() })));
  });
}

/** @param {{ settingsFile: string, runCommand?: typeof run }} options */
export function createTv({ settingsFile, runCommand = run }) {
  /** @returns {Promise<TvSettings | null>} */
  const settings = () => readFile(settingsFile, 'utf8').then((t) => JSON.parse(t.replace(/^\uFEFF/, '')), () => null);
  return {
    /** @param {string} menu @returns {Promise<{ ok: boolean, error?: string }>} */
    async openServiceMenu(menu) {
      const command = serviceMenuCommand(menu);
      const tv = await settings();
      if (!tv?.address || !tv.key) return { ok: false, error: 'the PC has no TV settings yet: run setup.cmd' };
      const args = ['-i', tv.key, '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=6', '-o', 'StrictHostKeyChecking=accept-new', `root@${tv.address}`, command];
      const { code, out } = await runCommand('ssh', args);
      if (code !== 0) return { ok: false, error: `the PC couldn't reach the TV (${out.slice(-200) || 'no answer'})` };
      return /"returnValue":\s*true/.test(out) ? { ok: true } : { ok: false, error: out.slice(-200) || 'no answer' };
    },
  };
}
