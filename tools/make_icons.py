#!/usr/bin/env python3
"""Draws the app's icons: the line icons into app/assets/icons.png (white on transparent, with icons.txt saying where
each is: name x y w h) and the app's own icon for the TV's launcher from app/webos/icon.svg.
Run: python3 tools/make_icons.py  (needs: pip install cairosvg pillow)"""
import io
from pathlib import Path

import cairosvg
from PIL import Image

APP = Path(__file__).resolve().parent.parent / "app"
# On a 24 x 24 grid. Drawn at SIZE px: the app shows them at 24 to 46 px, scaled down.
SIZE = 64
FILLED = {"play", "pause", "star"}
PATHS = {
    "play": "M7 4l13 8-13 8z",
    "pause": "M6 4h4v16H6zM14 4h4v16h-4z",
    "subtitles": "M3 5h18v14H3zM7 12h5M15 12h2M7 15.500h2M12 15.500h5",
    "movies": "M3 4h18v16H3zM3 9h18M8 4l-2 5M14 4l-2 5M20 4l-2 5",
    "settings": "M4 7h9M19 7h1M4 17h2M12 17h8M16 4.500v5M9 14.500v5",
    "star": "M12 2.800l2.800 6 6.500.8-4.800 4.500 1.300 6.500L12 17.300l-5.800 3.300 1.300-6.500L2.700 9.600l6.500-.8z",
    "check": "M5 12l5 5 9-10",
    "left": "M15 5l-7 7 7 7",
    "right": "M9 5l7 7-7 7",
    "search": "M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM21 21l-4.700-4.700",
    "info": "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 11v5.500M12 7.500v.1",
    "wrench": "M14.500 6.500a4.500 4.500 0 0 1 5.700-3.300l-3 3 .6 2 2 .6 3-3a4.500 4.500 0 0 1-6 5.600L8.500 19.700a2.100 2.100 0 0 1-3-3L13.800 8.400z",
}


def png(svg):
    return Image.open(io.BytesIO(cairosvg.svg2png(bytestring=svg.encode()))).convert("RGBA")


def line_icon(name):
    paint = 'fill="#fff"' if name in FILLED else 'fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"'
    return png(f'<svg xmlns="http://www.w3.org/2000/svg" width="{SIZE}" height="{SIZE}" viewBox="0 0 24 24"><path d="{PATHS[name]}" {paint}/></svg>')


def app_icon(w, h, box=None):
    svg = (APP / "webos/icon.svg").read_text()
    if box:
        svg = svg.replace('viewBox="0 0 1000 1000"', f'viewBox="{box}"')
    return Image.open(io.BytesIO(cairosvg.svg2png(bytestring=svg.encode(), output_width=w, output_height=h))).convert("RGBA")


def main():
    step = SIZE + 2
    atlas = Image.new("RGBA", (step * len(PATHS), SIZE))
    where = []
    for i, name in enumerate(PATHS):
        atlas.paste(line_icon(name), (i * step, 0))
        where.append(f"{name} {i * step} 0 {SIZE} {SIZE}")
    atlas.save(APP / "assets/icons.png")
    (APP / "assets/icons.txt").write_text("\n".join(where) + "\n")
    app_icon(80, 80).save(APP / "webos/icon.png")
    # Wide, not LG's 130 x 130: a launcher that fits the picture into a wide tile shows a square one at half the size.
    # Launchers cache by version, so a new picture needs a new version (every build has one).
    app_icon(512, 128, "10 377.500 980 245").save(APP / "webos/largeIcon.png")


if __name__ == "__main__":
    main()
