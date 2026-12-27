# Runs on the TV, sent there over SSH by server/lib/tv.js: python - inStart|ezAdjust
# Opens one of LG's service menus, enters LG's code for it, and then waits for the red button, which closes the menu
# and brings MKStream back. It changes nothing in the menu. Python 2 (what the TV has) and 3.
#
# The code is typed only into a code screen that was just opened: a digit that arrives later could change a setting. So
# an open menu is closed first, nothing is typed when the TV wouldn't ask, and any other key stops the typing.
from __future__ import print_function

import json
import os
import select
import struct
import subprocess
import sys
import time

MENU = 'com.webos.app.factorywin'
APP = 'com.massadk.mkstream'
INPUT = os.environ.get('MKS_INPUT', '/dev/input')
NAMES = os.environ.get('MKS_INPUT_NAMES', '/sys/class/input')
OWNER = os.environ.get('MKS_OWNER_FILE', '/tmp/mkstream-menu.pid')
CODE_SCREEN_S = float(os.environ.get('MKS_CODE_SCREEN_S', '1.8'))  # from the launch until the code screen takes keys
WATCH_S = 2 * 60 * 60

EVENT = struct.Struct('llHHi')  # struct input_event
EV_SYN, EV_KEY = 0, 1
KEY_RED = 398
DIGITS = {'0': 11, '1': 2, '3': 4, '4': 5}
CODE = '0413'


def luna(uri, payload):
    try:
        # Its own empty input: with this script's (the script itself, from the PC) luna-send prints nothing.
        with open(os.devnull) as nothing:
            out = subprocess.check_output(['luna-send', '-n', '1', 'luna://' + uri, json.dumps(payload)],
                                          stdin=nothing, stderr=subprocess.STDOUT)
        return json.loads(out.decode('utf-8', 'replace'))
    except (OSError, ValueError, subprocess.CalledProcessError) as e:
        return {'returnValue': False, 'errorText': str(e)}


def menu_running():
    for pid in filter(str.isdigit, os.listdir('/proc')):
        try:
            with open('/proc/%s/cmdline' % pid, 'rb') as f:
                if os.path.basename(f.read().split(b'\0')[0]) == MENU.encode():
                    return True
        except (IOError, OSError):
            pass  # it ended meanwhile
    return False


def close_menu():
    """True once no menu is left."""
    if not menu_running():
        return True
    luna('com.webos.applicationManager/closeByAppId', {'id': MENU})
    for _ in range(20):
        if not menu_running():
            return True
        time.sleep(0.1)
    return False


def tv_asks_for_code():
    """None when the TV doesn't say."""
    answer = luna('com.webos.service.lowlevelstorage/getData',
                  {'dbgroups': [{'dbid': 'system', 'dataType': 'string', 'items': ['instop_completed']}]})
    try:
        return str(answer['dbgroups'][0]['items']['instop_completed']).lower() == 'true'
    except (KeyError, IndexError, TypeError):
        return None


class Remote(object):
    """The TV's remotes: reads every button, and can press one."""

    def __init__(self):
        self.fds = []
        self.press_fd = None
        for name in sorted(os.listdir(INPUT)):
            if not name.startswith('event'):
                continue
            try:
                with open('%s/%s/device/name' % (NAMES, name)) as f:
                    label = f.read().strip()
            except (IOError, OSError):
                continue
            if 'RCU' not in label and 'Remote' not in label or 'TouchPad' in label:
                continue
            fd = os.open('%s/%s' % (INPUT, name), os.O_RDWR | os.O_NONBLOCK)
            self.fds.append(fd)
            if label == 'LGE RCU':
                self.press_fd = fd

    def pressed(self, timeout):
        """The buttons that went down within the timeout."""
        keys = []
        for fd in select.select(self.fds, [], [], timeout)[0]:
            try:
                data = os.read(fd, EVENT.size * 64)
            except OSError:
                continue
            for at in range(0, len(data) - EVENT.size + 1, EVENT.size):
                _, _, kind, code, value = EVENT.unpack_from(data, at)
                if kind == EV_KEY and value == 1:
                    keys.append(code)
        return keys

    def press(self, code):
        for value in (1, 0):
            os.write(self.press_fd, EVENT.pack(0, 0, EV_KEY, code, value) + EVENT.pack(0, 0, EV_SYN, 0, 0))
            time.sleep(0.08)  # held this long: the code screen misses quicker ones


def quiet(remote, seconds, allowed=None):
    """Waits; False as soon as a button other than `allowed` (our own press, read back) went down."""
    end = time.time() + seconds
    while True:
        left = end - time.time()
        if left <= 0:
            return True
        if any(code != allowed for code in remote.pressed(left)):
            return False


def enter_code(remote):
    if remote.press_fd is None:
        return 'no remote to type with'
    if not quiet(remote, CODE_SCREEN_S):
        return 'a button was pressed'
    for digit in CODE:
        remote.press(DIGITS[digit])
        if not quiet(remote, 0.25, DIGITS[digit]):
            return 'a button was pressed'
    return ''


def foreground():
    return luna('com.webos.applicationManager/getForegroundAppInfo', {'subscribe': False}).get('appId', '')


def watch(remote):
    """Until the menu is gone, another menu is opened, or the red button."""
    mine = str(os.getpid())
    with open(OWNER, 'w') as f:
        f.write(mine)
    end = time.time() + WATCH_S
    while time.time() < end:
        keys = remote.pressed(3)
        with open(OWNER) as f:
            if f.read() != mine:
                return
        # Red does something else once another app is in front.
        if KEY_RED in keys and foreground() in ('', MENU, APP):
            close_menu()
            if foreground() != APP:
                luna('com.webos.applicationManager/launch', {'id': APP})
            return
        if not keys and not menu_running():
            return


def main(menu):
    fresh = close_menu()
    asks = tv_asks_for_code()
    remote = Remote()
    answer = luna('com.webos.applicationManager/launch', {'id': MENU, 'params': {'id': 'executeFactory', 'irKey': menu}})
    if answer.get('returnValue') is not True:
        print(json.dumps({'ok': False, 'error': answer.get('errorText', 'the TV said no')}))
        return
    if not fresh:
        problem = 'the menu was already open'
    elif asks is None:
        problem = "the TV didn't say whether it asks for one"
    else:
        problem = enter_code(remote) if asks else ''
    print(json.dumps({'ok': True, 'typeCode': bool(problem), 'why': problem}))
    sys.stdout.flush()
    # The rest goes on after the PC has its answer.
    if os.fork():
        os._exit(0)
    os.setsid()
    null = os.open(os.devnull, os.O_RDWR)
    for fd in (0, 1, 2):
        os.dup2(null, fd)
    watch(remote)


if len(sys.argv) != 2 or sys.argv[1] not in ('inStart', 'ezAdjust'):
    sys.exit('usage: service_menu.py inStart|ezAdjust')
main(sys.argv[1])
