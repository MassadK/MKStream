// The script that runs on the TV, against a pretend TV: a pipe for the remote and a pretend luna-send.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { chmod, mkdir, mkdtemp, open, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../tv/service_menu.py', import.meta.url));
const python = ['python3', 'python'].find((name) => {
  try {
    return Boolean(execFileSync(name, ['--version'], { stdio: 'pipe' }));
  } catch {
    return false;
  }
});
const skip = process.platform !== 'linux' || !python;
const RED = 398;
const UP = 103;

const LUNA = `#!/bin/bash
[ -c /dev/stdin ] || exit 0  # like the TV's: no answer when the script is its input
echo "$3 $4" >> "$TV/calls"
case "$3" in
  *getData) echo "{\\"returnValue\\":true,\\"dbgroups\\":[{\\"dbid\\":\\"system\\",\\"items\\":{\\"instop_completed\\":$ASKS}}]}" ;;
  *getForegroundAppInfo) echo "{\\"returnValue\\":true,\\"appId\\":\\"$FRONT\\"}" ;;
  *closeByAppId) kill $(cat "$TV/menu"); echo '{"returnValue":true}' ;;
  *launch)
    [[ "$4" == *factorywin* ]] && { (exec -a com.webos.app.factorywin sleep 20) > /dev/null 2>&1 & echo $! > "$TV/menu"; }
    echo '{"returnValue":true}' ;;
esac
`;

/** @param {number} code */
const press = (code) => {
  const event = Buffer.alloc(24); // struct input_event, 64 bit
  event.writeUInt16LE(1, 16);
  event.writeUInt16LE(code, 18);
  event.writeInt32LE(1, 20);
  return event;
};

/** @param {{ asks?: boolean, front?: string, during?: number }} tv @param {(tv: { calls: () => Promise<string[]>, press: (code: number) => Promise<unknown> }, answer: any) => Promise<void>} check */
async function onTv({ asks = true, front = 'com.webos.app.factorywin', during }, check) {
  const dir = await mkdtemp(join(tmpdir(), 'mkstream-tv-'));
  await mkdir(join(dir, 'names/event1/device'), { recursive: true });
  await writeFile(join(dir, 'names/event1/device/name'), 'LGE RCU\n');
  await writeFile(join(dir, 'luna-send'), LUNA);
  await chmod(join(dir, 'luna-send'), 0o755);
  execFileSync('mkfifo', [join(dir, 'event1')]);
  const remote = await open(join(dir, 'event1'), 'r+');
  const env = { ...process.env, PATH: `${dir}:${process.env.PATH}`, TV: dir, ASKS: String(asks), FRONT: front, MKS_INPUT: dir, MKS_INPUT_NAMES: join(dir, 'names'), MKS_OWNER_FILE: join(dir, 'owner'), MKS_CODE_SCREEN_S: '0.4' };
  try {
    const child = spawn(python ?? '', ['-', 'inStart'], { env, stdio: ['pipe', 'pipe', 'inherit'] });
    child.stdin.end(await readFile(script));
    let out = '';
    child.stdout.on('data', (d) => (out += d));
    if (during) setTimeout(() => remote.write(press(during)), 250);
    await new Promise((resolve) => child.on('close', resolve));
    const calls = async () => (await readFile(join(dir, 'calls'), 'utf8')).trim().split('\n').map((line) => line.replace(/^luna:\/\/com\.webos\.[a-zA-Z]+(\.[a-z]+)?\//, ''));
    await check({ calls, press: (code) => remote.write(press(code)) }, JSON.parse(out));
  } finally {
    await writeFile(join(dir, 'owner'), 'over'); // ends the script's wait
    await readFile(join(dir, 'menu'), 'utf8').then((pid) => process.kill(Number(pid)), () => {}).catch(() => {});
    await remote.write(press(UP));
    await new Promise((resolve) => setTimeout(resolve, 300));
    await remote.close();
    await rm(dir, { recursive: true });
  }
}
const later = (/** @type {number} */ ms) => new Promise((resolve) => setTimeout(resolve, ms));

test('the code is entered, and red closes the menu and brings MKStream back', { skip }, () =>
  onTv({}, async (tv, answer) => {
    assert.deepEqual(answer, { ok: true, typeCode: false, why: '' });
    assert.ok(!(await tv.calls()).some((c) => c.startsWith('closeByAppId')));
    await tv.press(UP);
    await later(200);
    assert.ok(!(await tv.calls()).some((c) => c.startsWith('closeByAppId')), 'other buttons are left to the menu');
    await tv.press(RED);
    await later(800);
    const calls = await tv.calls();
    assert.ok(calls.some((c) => c === 'closeByAppId {"id": "com.webos.app.factorywin"}'));
    assert.equal(calls.at(-1), 'launch {"id": "com.massadk.mkstream"}');
  }));

test('nothing more is typed once a button is pressed', { skip }, () =>
  onTv({ during: UP }, async (_tv, answer) => assert.deepEqual(answer, { ok: true, typeCode: true, why: 'a button was pressed' })));

test('no code is typed when the TV would not ask for one', { skip }, () =>
  onTv({ asks: false, during: UP }, async (_tv, answer) => assert.deepEqual(answer, { ok: true, typeCode: false, why: '' })));

test('red is left alone when another app is in front', { skip }, () =>
  onTv({ front: 'com.webos.app.home' }, async (tv) => {
    await tv.press(RED);
    await later(500);
    assert.ok(!(await tv.calls()).some((c) => c.startsWith('closeByAppId')));
  }));
