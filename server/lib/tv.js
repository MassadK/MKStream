// The PC's own line to the TV (SSH, set up once by setup.cmd). It opens LG's service menus, which takes more rights on
// the TV than an app has: typing LG's code, and listening for the button that comes back to MKStream.
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';

/** The menus the app may open, and nothing else. */
const MENUS = new Set(['inStart', 'ezAdjust']);
const TIMEOUT_MS = 15_000;
/** Runs on the TV. */
const SCRIPT = new URL('../tv/service_menu.py', import.meta.url);

/** @typedef {{ address: string, key: string }} TvSettings */

/** @param {string} command @param {string[]} args @param {string} input @returns {Promise<{ code: number | null, out: string }>} */
function run(command, args, input) {
  return new Promise((resolve) => {
    const child = spawn(command, args, { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '';
    const timer = setTimeout(() => child.kill(), TIMEOUT_MS);
    child.stdin.on('error', () => {}); // it ended early: its output says why
    child.stdin.end(input);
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
    /**
     * `typeCode`: the menu is open, but LG's code is left to the person (`why`).
     * @param {string} menu @returns {Promise<{ ok: boolean, error?: string, typeCode?: boolean, why?: string }>}
     */
    async openServiceMenu(menu) {
      if (!MENUS.has(menu)) throw Object.assign(new Error('unknown menu'), { status: 400 });
      const tv = await settings();
      if (!tv?.address || !tv.key) return { ok: false, error: 'the PC has no TV settings yet: run setup.cmd' };
      const args = ['-i', tv.key, '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=6', '-o', 'StrictHostKeyChecking=accept-new', `root@${tv.address}`, `python - ${menu}`];
      const { code, out } = await runCommand('ssh', args, await readFile(SCRIPT, 'utf8'));
      const answer = out.split('\n').findLast((line) => line.startsWith('{'));
      if (answer) return JSON.parse(answer);
      return { ok: false, error: code === 0 ? out.slice(-200) || 'no answer' : `the PC couldn't reach the TV (${out.slice(-200) || 'no answer'})` };
    },
  };
}
