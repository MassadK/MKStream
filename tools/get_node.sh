#!/usr/bin/env bash
# Node for the TV: tools/get_node.sh <new folder>. Leaves node, the libraries it needs in lib/, and their licences there.
# The TV's own Node is too old, and its programs use another kind of ARM call than Node's builds do ("soft" and "hard"
# floats), so Node brings its own C library. Everything is pinned by checksum. Linux; MKS_STRIP: a strip for ARM.
set -euo pipefail
OUT="$(mkdir -p "$1" && cd "$1" && pwd)"
STRIP="${MKS_STRIP:-arm-linux-gnueabihf-strip}"
CACHE="${MKS_NODE_CACHE:-$HOME/.cache/mks/node}"
NODE=node-v22.24.0-linux-armv7l
UBUNTU=http://archive.ubuntu.com/ubuntu/pool/main

mkdir -p "$CACHE" "$OUT/lib"
WORK="$(mktemp -d)"

get() {  # <address> <sha256>: leaves the file in the cache
  local file="$CACHE/${1##*/}"
  if [ ! -f "$file" ]; then
    curl -fsSL --retry 3 -o "$file.part" "$1"
    echo "$2  $file.part" | sha256sum -c --quiet -
    mv "$file.part" "$file"
  fi
  echo "$2  $file" | sha256sum -c --quiet -
}
library() {  # <address> <sha256> <files in it...>
  get "$1" "$2"
  local at="$WORK/${1##*/}"
  dpkg-deb -x "$CACHE/${1##*/}" "$at"
  for f in "${@:3}"; do install -m 755 "$at/usr/arm-linux-gnueabihf/lib/$f" "$OUT/lib/$f"; done
  local licence
  licence="$(find "$at/usr/share/doc" -name copyright -print -quit)"
  if [ -n "$licence" ]; then install -m 644 "$licence" "$OUT/lib/$(basename "$(dirname "$licence")").txt"; fi
}

get "https://nodejs.org/dist/v22.24.0/$NODE.tar.xz" 94948a384274ed827f2c4cdb0e1c0a903fea0dd115d3b26b7118d40df06c6eb7
tar xJf "$CACHE/$NODE.tar.xz" -C "$WORK" "$NODE/bin/node" "$NODE/LICENSE"
"$STRIP" -o "$OUT/node" "$WORK/$NODE/bin/node"
install -m 644 "$WORK/$NODE/LICENSE" "$OUT/LICENSE"
library "$UBUNTU/c/cross-toolchain-base/libc6-armhf-cross_2.39-0ubuntu8cross1_all.deb" 4c61c413e2cc45ce2c5703a1564d1886f45c98ddbbd33d9f8b05736dee045ce1 \
  ld-linux-armhf.so.3 libc.so.6 libm.so.6 libdl.so.2 libpthread.so.0 libresolv.so.2 libnss_dns.so.2 libnss_files.so.2
library "$UBUNTU/g/gcc-14-cross/libstdc++6-armhf-cross_14-20240412-0ubuntu1cross1_all.deb" ccabe2ee67dfb776ddbf693c69a9a40408e3fbed243f331243c8d0ecb5a3aa1b libstdc++.so.6
library "$UBUNTU/g/gcc-14-cross/libgcc-s1-armhf-cross_14-20240412-0ubuntu1cross1_all.deb" 7c9d5ba79c69b9ea40b0b7b6a429f40e5d5525d72c74dc69545a823773d1de73 libgcc_s.so.1
library "$UBUNTU/g/gcc-14-cross/libatomic1-armhf-cross_14-20240412-0ubuntu1cross1_all.deb" a811378f78501e9fa7b342160398d29ce1aab745938c0024169fda63a235afc4 libatomic.so.1

# Node looks for its loader in /lib, which an app can't write to. Without the first slash it is looked for in the folder it
# is started in: this one (app/src/platform/helper.cpp).
python3 - "$OUT/node" <<'PY'
import sys
path, old = sys.argv[1], b"/lib/ld-linux-armhf.so.3\0"
data = bytearray(open(path, "rb").read())
at = data.find(old, 0, 4096)
if at < 0:
    raise SystemExit("Node names another loader than expected")
data[at:at + len(old)] = old[1:] + b"\0"
open(path, "wb").write(data)
PY
chmod 755 "$OUT/node"
