#!/bin/sh
# Runs on the TV (sent there by start.cmd and update.cmd). "install": puts /tmp/mkstream.ipk on the TV, then opens it.
# "open": opens what is there. Says what happened, one word or line each: installed, launched, running.
ID=com.massadk.mkstream
LOG=/tmp/mkstream-install.log
KEEP=/tmp/mkstream-data

find_dir() {
  DIR=
  for d in /media/developer/apps/usr/palm/applications/$ID /var/palm/jail/*/usr/palm/applications/$ID; do
    [ -d "$d" ] && DIR=$d && break
  done
}

luna-send -n 1 luna://com.webos.applicationManager/closeByAppId "{\"id\":\"$ID\"}" > /dev/null 2>&1
sleep 1

# What was chosen on the TV lies in the app's folder, which the TV empties for a new version.
put_back() {
  [ -d "$KEEP" ] || return 0
  find_dir
  if [ -n "$DIR" ] && [ ! -d "$DIR/data" ]; then cp -a "$KEEP" "$DIR/data" || return 0; fi
  rm -rf /tmp/mkstream-data
}

if [ "$1" = install ]; then
  # Still there after an install that was cut short: that one is the newest.
  put_back
  find_dir
  if [ -n "$DIR" ] && [ -d "$DIR/data" ]; then
    [ -d "$DIR/data/pictures" ] && rm -rf "$DIR/data/pictures"
    cp -a "$DIR/data" "$KEEP" || { echo "COULD NOT KEEP WHAT WAS CHOSEN ON THE TV"; exit 1; }
  fi
  rm -f $LOG
  luna-send -i luna://com.webos.appInstallService/dev/install '{"id":"com.ares.defaultName","ipkUrl":"/tmp/mkstream.ipk","subscribe":true}' > $LOG 2>&1 &
  P=$!
  i=0
  ok=
  while [ $i -lt 240 ]; do
    if grep -q '"installed"' $LOG; then ok=1; break; fi
    if grep -qiE 'fail|errorCode|"returnValue": ?false' $LOG; then break; fi
    sleep 1
    i=$((i + 1))
  done
  kill $P 2>/dev/null
  rm -f /tmp/mkstream.ipk
  put_back
  if [ -z "$ok" ]; then echo "INSTALL FAILED: $(tail -c 400 $LOG)"; exit 1; fi
  echo installed
fi

find_dir
if [ -z "$DIR" ]; then echo "not on the TV"; exit 1; fi
# Where the app finds the PC.
cp /tmp/mkstream-server.json "$DIR/server.json" && chmod 644 "$DIR/server.json" && rm -f /tmp/mkstream-server.json || { echo "COULD NOT SAVE THE PC'S ADDRESS"; exit 1; }

L=$(luna-send -n 1 luna://com.webos.applicationManager/launch "{\"id\":\"$ID\"}")
echo "$L" | grep -qE '"returnValue": ?true' && echo launched || echo "LAUNCH FAILED: $L"
sleep 8
P=$(pidof mkstream | cut -d' ' -f1)
if [ -n "$P" ]; then
  # These are for the app only: the way to the PC has the key to what is set up there.
  U=$(awk '/^Uid:/ {print $2}' "/proc/$P/status")
  if [ -n "$U" ]; then
    chown "$U" "$DIR/server.json" && chmod 600 "$DIR/server.json"
    [ -d "$DIR/data" ] && chown -R "$U" "$DIR/data"
  fi
  echo running
  exit 0
fi

# It closed again: everything that may say why.
echo "NOT RUNNING"
echo "--- system log ---"
(grep -i "$ID" /var/log/messages 2>/dev/null; logread 2>/dev/null | grep -i "$ID") | tail -n 15
echo "--- the app's own log ---"
for f in /tmp/mkstream.log /tmp/mkstream-server.log /var/palm/jail/*/tmp/mkstream.log; do
  [ -f "$f" ] && echo "($f)" && tail -n 25 "$f"
done
echo "--- libraries ---"
cd "$DIR" && LD_TRACE_LOADED_OBJECTS=1 ./mkstream 2>&1 | grep -i "not found"
ls -la "$DIR" "$DIR/lib" | head -n 20
exit 1
