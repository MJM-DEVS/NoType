"""Polly, the cockatoo of the overlay: video frames → two sprite sheets.

    python tools/overlay_art/polly.py            (needs ffmpeg)

Three short clips in source/ show the bird on flat magenta with a locked
camera: talk.mp4 (beak, then the crest rises), loud.mp4 (beak with the crest
up, then sad), think.mp4 (blink, tilted head, cheering). NoType never plays
them. It picks single frames by the voice, so this script

  1. keys the magenta out and takes its spill off the edges,
  2. cuts every chosen frame to the same cell, feet on the same line,
  3. splits the mint parts off: polly.webp holds the bird with a grey crest,
     polly-tint.webp says how much of each pixel takes the accent color.

FRAMES is the order in the sheet; overlay.html names the same ranges (PO).
"""
import subprocess
import tempfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

HERE = Path(__file__).parent
OUT = HERE.parents[1] / "electron" / "assets" / "overlay"
CELL = (192, 220)
CROP = (112, 80, 112 + round(538 * 192 / 220), 618)
COLS = 8
CLOSED, HALF = ("think", 9), ("think", 7)
FRAMES = (
    [("talk", n) for n in (31, 34, 35, 36, 38, 41)]            # 0  crest down, beak shut … open
    + [("loud", n) for n in (1, 9, 11, 12, 13, 16)]            # 6  crest up, beak shut … open
    + [("talk", n) for n in (57, 60, 63, 66, 69, 73)]          # 12 the crest rises
    + [("talk", 31, HALF), ("talk", 31, CLOSED), ("loud", 1, CLOSED)]  # 18 blinks
    + [("think", n) for n in (22, 24, 25, 26, 28, 35)]         # 21 tilts the head, holds, blinks
    + [("think", n) for n in (61, 64, 65, 66, 67, 68, 70, 73, 76, 80, 84)]  # 27 cheers, last four hold
    + [("loud", n) for n in (55, 57, 59, 61, 63, 90)]          # 38 sad
)
# both eyes in the 720 px frame, for blinks borrowed from think.mp4
EYES = ((352, 340, 412, 398), (464, 334, 500, 396))


def key(path):
    """RGBA in 0..1: alpha from how far magenta exceeds green, edge spill removed."""
    a = np.asarray(Image.open(path).convert("RGB")).astype(np.float32) / 255
    bg = np.median(a[:40, :40].reshape(-1, 3), axis=0)
    full = min(bg[0], bg[2]) - bg[1]
    m = np.minimum(a[..., 0], a[..., 2]) - a[..., 1]
    al = 1 - np.clip((m / full - 0.03) / 0.9, 0, 1)
    al = np.where(al > 0.985, 1, np.where(al < 0.08, 0, al))
    c = np.clip((a - (1 - al)[..., None] * bg) / np.maximum(al, 0.08)[..., None], 0, 1)
    s = np.maximum(np.minimum(c[..., 0], c[..., 2]) - c[..., 1], 0)
    c[..., 0] -= s
    c[..., 2] -= s
    return np.dstack([c, al])


def cell(frames, spec):
    a = frames[spec[:2]]
    if len(spec) > 2:
        m = Image.new("L", (a.shape[1], a.shape[0]), 0)
        for box in EYES:
            ImageDraw.Draw(m).ellipse(box, fill=255)
        w = np.asarray(m.filter(ImageFilter.GaussianBlur(3))).astype(np.float32)[..., None] / 255
        a = a * (1 - w) + frames[spec[2]] * w
    p = a.copy()
    p[..., :3] *= a[..., 3:]
    p = np.dstack([np.asarray(Image.fromarray(p[..., i]).crop(CROP).resize(CELL, Image.LANCZOS)) for i in range(4)])
    al = p[..., 3:].clip(0, 1)
    rgb = np.where(al > 0, p[..., :3] / np.maximum(al, 1e-3), 0).clip(0, 1)
    r, g = rgb[..., 0], rgb[..., 1]
    t = np.clip(((g - r) / np.maximum(g, 0.05) - 0.14) / 0.34, 0, 1)
    t = t * t * (3 - 2 * t)
    shade = np.clip(g / 0.84, 0, 1)[..., None]     # the mint's own light and shadow, as grey
    grey = rgb.min(axis=-1, keepdims=True) * 0.4 + rgb * 0.6    # no green cast in the white
    base = grey * (1 - t[..., None]) + shade * t[..., None]
    return np.dstack([base, al]), np.dstack([np.ones_like(rgb), t[..., None] * al])


def main():
    with tempfile.TemporaryDirectory() as tmp:
        for clip in ("talk", "loud", "think"):
            (Path(tmp) / clip).mkdir()
            subprocess.run(["ffmpeg", "-v", "error", "-i", str(HERE / "source" / f"{clip}.mp4"),
                            str(Path(tmp) / clip / "%03d.png")], check=True)
        need = sorted({s[:2] for s in FRAMES} | {s[2] for s in FRAMES if len(s) > 2})
        with ThreadPoolExecutor(8) as ex:
            frames = dict(zip(need, ex.map(lambda s: key(Path(tmp) / s[0] / f"{s[1]:03d}.png"), need)))
            cells = list(ex.map(lambda s: cell(frames, s), FRAMES))
    rows = -(-len(cells) // COLS)
    for name, part, kw in (("polly", 0, {"quality": 86}), ("polly-tint", 1, {"quality": 60, "alpha_quality": 90})):
        sheet = np.zeros((rows * CELL[1], COLS * CELL[0], 4), np.float32)
        for i, c in enumerate(cells):
            y, x = i // COLS * CELL[1], i % COLS * CELL[0]
            sheet[y:y + CELL[1], x:x + CELL[0]] = c[part]
        out = OUT / f"{name}.webp"
        Image.fromarray((sheet * 255).round().astype(np.uint8), "RGBA").save(out, method=6, **kw)
        print(out.name, sheet.shape[1], "x", sheet.shape[0], len(cells), "frames", out.stat().st_size // 1024, "KB")


if __name__ == "__main__":
    main()
