#!/usr/bin/env python3
"""Makes the test video that comes with MKStream (server/sample/sample.mp4 and its picture sample.jpg): a drawn night
scene that drifts by, the time written in it, and a beep with a white dot every 10 seconds, so the player, seeking and
subtitle timing can be judged by eye and ear. Run: python3 tools/make_sample.py  (needs: ffmpeg, pip install pillow)"""
import math
import random
import subprocess
import tempfile
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "server/sample"
FONT = ROOT / "app/assets/fonts/Poppins-SemiBold.ttf"
W, H, SECONDS, FPS = 1920, 1080, 90, 24
HORIZON = 720


def ridge(width, base, height, seed):
    """A mountain line: sines of whole periods, so nothing jumps."""
    rnd = random.Random(seed)
    waves = [(rnd.uniform(0.4, 1) / k ** 0.9, k, rnd.uniform(0, 6.3)) for k in range(1, 60)]
    total = [sum(a * math.sin(2 * math.pi * k * x / width + p) for a, k, p in waves) for x in range(0, width + 1, 3)]
    low, high = min(total), max(total)
    return [(i * 3, base - height * (v - low) / (high - low)) for i, v in enumerate(total)]


def sky():
    im = Image.new("RGB", (1, H))
    for y in range(H):
        t = min(1, y / HORIZON)
        im.putpixel((0, y), (int(8 + 60 * t), int(18 + 92 * t), int(40 + 118 * t)))
    im = im.resize((W, H))
    d = ImageDraw.Draw(im)
    rnd = random.Random(4)
    for _ in range(170):
        x, y, s = rnd.uniform(0, W), rnd.uniform(0, 480), rnd.choice([1, 1, 1.6])
        d.ellipse((x - s, y - s, x + s, y + s), fill=(205, 222, 240))
    glow = Image.new("L", (W // 4, H // 4))
    ImageDraw.Draw(glow).ellipse((330, 20, 420, 110), fill=150)
    glow = glow.filter(ImageFilter.GaussianBlur(26)).resize((W, H))
    im.paste((190, 214, 236), mask=glow)
    ImageDraw.Draw(im).ellipse((1420, 180, 1580, 340), fill=(228, 236, 243))
    return im


def hills(width, base, height, seed, colour):
    im = Image.new("RGBA", (width, H))
    ImageDraw.Draw(im).polygon([(0, H), *ridge(width, base, height, seed), (width, H)], fill=colour)
    return im


def water():
    im = Image.new("RGBA", (W, H))
    d = ImageDraw.Draw(im)
    d.rectangle((0, HORIZON + 90, W, H), fill=(9, 26, 48, 255))
    rnd = random.Random(9)
    for _ in range(260):
        y = rnd.uniform(HORIZON + 100, H)
        near = (y - HORIZON) / (H - HORIZON)
        x, w = rnd.gauss(1500, 60 + 200 * near), rnd.uniform(20, 120) * (0.4 + near)
        d.line((x - w, y, x + w, y), fill=(150, 184, 214, int(40 + 90 * rnd.random())), width=2)
    return im


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory() as tmp:
        t = Path(tmp)
        far, near = hills(2700, 760, 420, 11, (22, 48, 84, 255)), hills(3700, 860, 300, 5, (6, 16, 30, 255))
        back, front = sky(), water()
        for name, im in (("sky", back), ("far", far), ("near", near), ("water", front)):
            im.save(t / f"{name}.png")
        still = back.convert("RGBA")
        for im, x in ((far, -300), (near, -700), (front, 0)):
            still.alpha_composite(im.crop((-x, 0, -x + W, H)))
        still.convert("RGB").save(OUT / "sample.jpg", quality=88)
        beat = "lt(mod(t\\,10)\\,0.25)*gte(t\\,9)"
        graph = (f"[0][1]overlay=x='-(2700-{W})*t/{SECONDS}':y=0[a];[a][3]overlay=0:0[b];"
                 f"[b][2]overlay=x='-(3700-{W})*t/{SECONDS}':y=40,"
                 f"drawtext=fontfile={FONT}:text='%{{eif\\:t/60\\:d}}\\:%{{eif\\:mod(t\\,60)\\:d\\:2}}':x=96:y=170:fontsize=64:fontcolor=white@0.85,"
                 f"drawbox=x=300:y=186:w=40:h=40:color=white:t=fill:enable='{beat}',format=yuv420p[v]")
        images = [a for n in ("sky", "far", "near", "water") for a in ("-loop", "1", "-framerate", str(FPS), "-i", str(t / f"{n}.png"))]
        subprocess.run(["ffmpeg", "-y", "-loglevel", "error", *images,
                        "-f", "lavfi", "-i", f"aevalsrc='0.25*sin(2*PI*880*t)*{beat}':s=48000",
                        "-filter_complex", graph, "-map", "[v]", "-map", "4:a", "-t", str(SECONDS), "-r", str(FPS),
                        "-c:v", "libx264", "-preset", "medium", "-crf", "24", "-profile:v", "high", "-level", "4.1", "-g", str(FPS * 2),
                        "-c:a", "aac", "-b:a", "96k", "-ac", "2", "-movflags", "+faststart", str(OUT / "sample.mp4")], check=True)


if __name__ == "__main__":
    main()
