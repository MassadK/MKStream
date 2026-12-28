#!/usr/bin/env python3
"""Draws the app's icons: the line icons (white on transparent), the MKStream name and the IMDb badge (in their own
colours) into app/assets/icons.png, with icons.txt saying where each is: name x y w h, and the app's own icon for the TV's launcher from app/webos/icon.svg.
Run: python3 tools/make_icons.py  (needs: pip install cairosvg pillow)"""
import io
from pathlib import Path

import cairosvg
from PIL import Image

APP = Path(__file__).resolve().parent.parent / "app"
# On a 24 x 24 grid. Drawn at SIZE px: the app shows them at 24 to 46 px, scaled down.
SIZE = 64
FILLED = {"play", "pause", "star", "anime", "skip"}
PATHS = {
    "play": "M7 4l13 8-13 8z",
    "pause": "M6 4h4v16H6zM14 4h4v16h-4z",
    "subtitles": "M3 5h18v14H3zM7 12h5M15 12h2M7 15.500h2M12 15.500h5",
    "movies": "M3 4h18v16H3zM3 9h18M8 4l-2 5M14 4l-2 5M20 4l-2 5",
    "shows": "M3 5h18v12H3zM9 20.500h6",
    "anime": "M12 2.500c.900 5.600 3.900 8.600 9.500 9.500-5.600.900-8.600 3.900-9.500 9.500-.900-5.600-3.900-8.600-9.500-9.500 5.600-.900 8.600-3.900 9.500-9.500z",
    "skip": "M5 5l10 7-10 7zM16.500 5h2.500v14h-2.500z",
    "settings": "M4 7h9M19 7h1M4 17h2M12 17h8M16 4.500v5M9 14.500v5",
    "star": "M12 2.800l2.800 6 6.500.8-4.800 4.500 1.300 6.500L12 17.300l-5.800 3.300 1.300-6.500L2.700 9.600l6.500-.8z",
    "check": "M5 12l5 5 9-10",
    "left": "M15 5l-7 7 7 7",
    "right": "M9 5l7 7-7 7",
    "down": "M5 9l7 7 7-7",
    "search": "M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM21 21l-4.700-4.700",
    "info": "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 11v5.500M12 7.500v.1",
    "file": "M3 6h6l2 2.500h10V19H3z",
    "voice": "M4 9.500v5h3.500l4.500 4v-13l-4.500 4zM15.500 9.500a3.500 3.500 0 0 1 0 5M18 6.500a7.700 7.700 0 0 1 0 11",
    "video": "M3 5h18v14H3zM10 9l5 3-5 3z",
    "internet": "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM3 12h18M12 3c3 2.500 4 5.500 4 9s-1 6.500-4 9c-3-2.500-4-5.500-4-9s1-6.500 4-9z",
    "server": "M4 3h16a2 2 0 0 1 2 2v3.500a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zM11 13.500H4a2 2 0 0 0-2 2V19a2 2 0 0 0 2 2h7.500M6 6.750v.01M6 17.250v.01",  # a number stands at the lower right
    "off": "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM6 6l12 12",
    "stats": "M4 20h16M7 16.500v-4M12 16.500V4.500M17 16.500V9",
    "plus": "M12 5v14M5 12h14",
    "expand": "M14 4h6v6M20 4l-7 7M10 20H4v-6M4 20l7-7",
    "wrench": "M14.500 6.500a4.500 4.500 0 0 1 5.700-3.300l-3 3 .6 2 2 .6 3-3a4.500 4.500 0 0 1-6 5.600L8.500 19.700a2.100 2.100 0 0 1-3-3L13.800 8.400z",
}

# The name inside app/webos/icon.svg, and how large it is kept: the app shows it up to this size.
NAME_BOX, NAME_SIZE = "28 427 944 146", (660, 102)
# IMDb's letters, from Simple Icons (CC0), 24 wide.
IMDB_SIZE = (128, 64)
IMDB = "M4.7954 8.2603v7.3636H2.8899V8.2603h1.9055zm6.5367 0v7.3636H9.6707v-4.9704l-.6711 4.9704H7.813l-.6986-4.8618-.0066 4.8618h-1.668V8.2603h2.468c.0748.4476.1492.9694.2307 1.5734l.2712 1.8713.4407-3.4447h2.4817zm2.9772 1.3289c.0742.0404.122.108.1417.2034.0279.0953.0345.3118.0345.6442v2.8548c0 .4881-.0345.7867-.0955.8954-.0609.1152-.2304.1695-.5018.1695V9.5211c.204 0 .3457.0205.4211.0681zm-.0211 6.0347c.4543 0 .8006-.0265 1.0245-.0742.2304-.0477.4204-.1357.5694-.2648.1556-.1218.2642-.298.3251-.5219.0611-.2238.1021-.6648.1021-1.3224v-2.5832c0-.6986-.0271-1.1668-.0742-1.4039-.041-.237-.1431-.4543-.3126-.6437-.1695-.1973-.4198-.3324-.7456-.421-.3191-.0808-.8542-.1285-1.7694-.1285h-1.4244v7.3636h2.3051zm5.14-1.7827c0 .3523-.0199.5762-.0544.6708-.033.0947-.1894.1424-.3046.1424-.1086 0-.19-.0477-.2238-.1351-.041-.0887-.0609-.2986-.0609-.6238v-1.9469c0-.3324.0199-.5423.0543-.6237.0338-.0808.1086-.122.2171-.122.1153 0 .2709.0412.3114.1425.041.0947.0609.2986.0609.6032v1.8926zm-2.4747-5.5809v7.3636h1.7157l.1152-.4675c.1556.1894.3251.3324.5152.4271.1828.0881.4608.1357.678.1357.3047 0 .5629-.0748.7802-.237.2165-.1562.3589-.3462.4198-.5628.0543-.2173.0887-.543.0887-.9841v-2.0675c0-.4409-.0139-.7324-.0344-.8681-.0199-.1357-.0742-.2781-.1695-.4204-.1021-.1425-.2437-.251-.4272-.3325-.1834-.0742-.3999-.1152-.6576-.1152-.2172 0-.4952.0477-.6846.1285-.1835.0887-.353.2238-.5086.4007V8.2603h-1.8309z"


def png(svg):
    return Image.open(io.BytesIO(cairosvg.svg2png(bytestring=svg.encode()))).convert("RGBA")


def line_icon(name):
    paint = 'fill="#fff"' if name in FILLED else 'fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"'
    return png(f'<svg xmlns="http://www.w3.org/2000/svg" width="{SIZE}" height="{SIZE}" viewBox="0 0 24 24"><path d="{PATHS[name]}" {paint}/></svg>')


def name_picture():
    """The name alone, cut close, from the app's own icon."""
    svg = (APP / "webos/icon.svg").read_text().replace('<rect width="1000" height="1000" fill="#1a1a1a"/>', "")
    return png(svg.replace('viewBox="0 0 1000 1000"', f'viewBox="{NAME_BOX}" width="{NAME_SIZE[0]}" height="{NAME_SIZE[1]}"'))


def imdb_badge():
    return png(f'<svg xmlns="http://www.w3.org/2000/svg" width="{IMDB_SIZE[0]}" height="{IMDB_SIZE[1]}" viewBox="0 6 24 12"><rect y="6" width="24" height="12" rx="2" fill="#f5c518"/><path d="{IMDB}"/></svg>')


def app_icon(w, h, box=None):
    svg = (APP / "webos/icon.svg").read_text()
    if box:
        svg = svg.replace('viewBox="0 0 1000 1000"', f'viewBox="{box}"')
    return Image.open(io.BytesIO(cairosvg.svg2png(bytestring=svg.encode(), output_width=w, output_height=h))).convert("RGBA")


def main():
    step = SIZE + 2
    atlas = Image.new("RGBA", (step * len(PATHS), SIZE + 2 + NAME_SIZE[1]))
    where = []
    for i, name in enumerate(PATHS):
        atlas.paste(line_icon(name), (i * step, 0))
        where.append(f"{name} {i * step} 0 {SIZE} {SIZE}")
    x = 0
    for name, picture in (("name", name_picture()), ("imdb", imdb_badge())):
        atlas.paste(picture, (x, SIZE + 2))
        where.append(f"{name} {x} {SIZE + 2} {picture.width} {picture.height}")
        x += picture.width + 2
    atlas.save(APP / "assets/icons.png")
    (APP / "assets/icons.txt").write_text("\n".join(where) + "\n")
    app_icon(80, 80).save(APP / "webos/icon.png")
    # Wide, not LG's 130 x 130: a launcher that fits the picture into a wide tile shows a square one at half the size.
    # Launchers cache by version, so a new picture needs a new version (every build has one).
    app_icon(512, 128, "10 377.500 980 245").save(APP / "webos/largeIcon.png")


if __name__ == "__main__":
    main()
