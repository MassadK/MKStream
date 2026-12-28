#!/usr/bin/env bash
# Builds the TV app and packs it: tools/build_tv.sh <version> [output folder]. Linux, x86_64.
# The webOS toolchain is downloaded once into MKS_TOOLCHAIN (default ~/.cache/mks/tc).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
VERSION="${1:?usage: tools/build_tv.sh <version> [output folder]}"
OUT="${2:-$ROOT/build-tv}"
TC_URL=https://github.com/openlgtv/buildroot-nc4/releases/download/webos-a38c582/arm-webos-linux-gnueabi_sdk-buildroot-x86_64.tar.gz
TC_SHA256=04ad3311b48b4557a7002aef56ae2e167478e8e129f37daac04649bddf813616
TC_ROOT="${MKS_TOOLCHAIN:-$HOME/.cache/mks/tc}"
TC="$TC_ROOT/arm-webos-linux-gnueabi_sdk-buildroot"

if [ ! -x "$TC/bin/arm-webos-linux-gnueabi-g++" ]; then
  mkdir -p "$TC_ROOT"
  curl -fsSL -o "$TC_ROOT/tc.tar.gz" "$TC_URL"
  echo "$TC_SHA256  $TC_ROOT/tc.tar.gz" | sha256sum -c -
  tar xzf "$TC_ROOT/tc.tar.gz" -C "$TC_ROOT"
  rm "$TC_ROOT/tc.tar.gz"
  "$TC/relocate-sdk.sh"
fi

mkdir -p "$OUT"
cmake -S "$ROOT/app" -B "$OUT/build" -G Ninja -DCMAKE_BUILD_TYPE=Release -DMKS_WERROR=ON \
  -DCMAKE_TOOLCHAIN_FILE="$TC/share/buildroot/toolchainfile.cmake" -DMKS_BUILD_VERSION="$VERSION"
cmake --build "$OUT/build"
"$TC/bin/arm-webos-linux-gnueabi-strip" -o "$OUT/mkstream" "$OUT/build/mkstream"
MKS_STRIP="$TC/bin/arm-webos-linux-gnueabi-strip" "$ROOT/tools/get_node.sh" "$OUT/node"
python3 "$ROOT/tools/pack_ipk.py" "$OUT/mkstream" "$TC/arm-webos-linux-gnueabi/sysroot" \
  "$TC/bin/arm-webos-linux-gnueabi-readelf" "$VERSION" "$OUT/mkstream.ipk" "$OUT/node"
