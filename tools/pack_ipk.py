#!/usr/bin/env python3
"""Pack the webOS IPK: the binary, the libraries it needs that the TV may lack, assets, appinfo and art,
and the helper that runs beside the app: server/ with the Node it needs (tools/get_node.sh).

usage: pack_ipk.py <binary> <sysroot> <readelf> <version> <out.ipk> <node folder>
An IPK is an `ar` archive of debian-binary, control.tar.gz and data.tar.gz; the app lives under
usr/palm/applications/<id>. Modes are kept (the binary and libraries must be executable).
"""
import io, json, os, struct, subprocess, sys, tarfile, time, zlib
from pathlib import Path

HERE = Path(__file__).resolve().parent.parent / "app"
SERVER = HERE.parent / "server"
NOT_ON_TV = {"test", "tools"}
APP_ID = "com.massadk.mkstream"
# Only libraries the TV lacks (or has too old) go in the package. Everything else comes from the TV itself:
# a bundled copy of a common library (zlib, libpng...) is found first by the TV's own graphics libraries too, and an
# older copy there stops the app before it starts.
# The TV has freetype, libpng and zlib; it has no libturbojpeg.
# The sysroot's SDL2 has no video driver at all ("wayland not available" on the TV): it is only there to
# link against. The TV's own SDL2 (with LG's Wayland/webOS driver) is used instead.
BUNDLE = {"libturbojpeg.so.0"}  # the TV lacks it; libhelpers is the TV's own (opened at run time)


def needed(readelf, path):
    out = subprocess.run([readelf, "-d", str(path)], capture_output=True, text=True, check=True).stdout
    return [l.split("[", 1)[1].split("]", 1)[0] for l in out.splitlines() if "(NEEDED)" in l]


def find_lib(sysroot, name):
    for d in ("usr/lib", "lib"):
        p = Path(sysroot) / d / name
        if p.exists():
            return p.resolve()
    raise SystemExit(f"library {name} not found in the sysroot")


def bundle(binary, sysroot, readelf):
    todo, libs = needed(readelf, binary), {}
    while todo:
        n = todo.pop()
        if n not in BUNDLE or n in libs:
            continue
        libs[n] = find_lib(sysroot, n)
        todo += needed(readelf, libs[n])
    return libs


def splash_png(w=1920, h=1080, rgb=(0x10, 0x13, 0x14)):
    row = b"\x00" + bytes(rgb) * w
    raw = zlib.compress(row * h, 9)
    def chunk(t, d):
        return struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d) & 0xffffffff)
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0))
            + chunk(b"IDAT", raw) + chunk(b"IEND", b""))


def add(tar, name, data, mode=0o644):
    info = tarfile.TarInfo(name)
    info.size, info.mode, info.mtime = len(data), mode, int(time.time())
    tar.addfile(info, io.BytesIO(data))


def add_dir(tar, name):
    info = tarfile.TarInfo(name)
    info.type, info.mode, info.mtime = tarfile.DIRTYPE, 0o755, int(time.time())
    tar.addfile(info)


def add_folder(tar, folder, name, leave_out=()):
    add_dir(tar, name)
    for p in sorted(folder.rglob("*")):
        rel = p.relative_to(folder)
        if rel.parts[0] in leave_out:
            continue
        if p.is_dir():
            add_dir(tar, f"{name}/{rel.as_posix()}")
        else:
            add(tar, f"{name}/{rel.as_posix()}", p.read_bytes(), 0o755 if os.access(p, os.X_OK) else 0o644)


def ar(members):
    out = b"!<arch>\n"
    for name, data in members:
        head = f"{name:<16}{int(time.time()):<12}{0:<6}{0:<6}{'100644':<8}{len(data):<10}`\n".encode()
        out += head + data + (b"\n" if len(data) % 2 else b"")
    return out


def main():
    binary, sysroot, readelf, version, out, node = sys.argv[1:7]
    libs = bundle(binary, sysroot, readelf)
    root = f"usr/palm/applications/{APP_ID}"
    data = io.BytesIO()
    with tarfile.open(fileobj=data, mode="w:gz") as tar:
        parts = root.split("/")
        for i in range(1, len(parts) + 1):
            add_dir(tar, "./" + "/".join(parts[:i]))
        info = json.loads((HERE / "webos/appinfo.json").read_text().replace("@VERSION@", version))
        add(tar, f"./{root}/appinfo.json", json.dumps(info, indent=2).encode())
        add(tar, f"./{root}/mkstream", Path(binary).read_bytes(), 0o755)
        for art in ("icon.png", "largeIcon.png"):
            add(tar, f"./{root}/{art}", (HERE / "webos" / art).read_bytes())
        add(tar, f"./{root}/splash.png", splash_png())
        add_dir(tar, f"./{root}/lib")
        for n, p in sorted(libs.items()):
            add(tar, f"./{root}/lib/{n}", p.read_bytes(), 0o755)
        add_folder(tar, HERE / "assets", f"./{root}/assets")
        add_folder(tar, SERVER, f"./{root}/server", NOT_ON_TV)
        add_folder(tar, Path(node), f"./{root}/node")
    control = io.BytesIO()
    with tarfile.open(fileobj=control, mode="w:gz") as tar:
        size = len(data.getvalue()) // 1024
        add(tar, "./control", (f"Package: {APP_ID}\nVersion: {version}\nSection: misc\nPriority: optional\n"
                               f"Architecture: arm\nInstalled-Size: {size}\nMaintainer: MKStream\n"
                               f"Description: Movies, TV shows and anime from your own Plex server\nwebOS-Package-Format-Version: 2\n"
                               f"webOS-Packager-Version: x.y.x\n").encode())
    Path(out).write_bytes(ar([("debian-binary", b"2.0\n"), ("control.tar.gz", control.getvalue()),
                              ("data.tar.gz", data.getvalue())]))
    print(f"{out}: {Path(out).stat().st_size // 1024} KB, libraries: {', '.join(sorted(libs))}")


if __name__ == "__main__":
    main()
