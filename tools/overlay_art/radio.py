"""Radio front for the overlay: case renders → electron/assets/overlay/radio-*.webp.

    python tools/overlay_art/radio.py

The three cases are the same render in three finishes, so one set of positions
(eye, dial window, tubes) fits them all. Positions in overlay.html are CSS
pixels in the 704×83 box that BOX cuts out here.
"""
from pathlib import Path

import numpy as np
from PIL import Image

HERE = Path(__file__).parent
OUT = HERE.parents[1] / "electron" / "assets" / "overlay"
BOX = (13, 13, 2791, 13 + round(83 * 2778 / 704))
SIZE = (1760, 208)  # 2.5 pixels per CSS pixel
CASES = {"walnut": "radio-walnut.png", "white": "radio-white.png", "petrol": "radio-petrol.png"}

for name, src in CASES.items():
    im = Image.open(HERE / "source" / src).convert("RGBA")
    a = np.asarray(im).astype(np.float32)
    # the model leaves a haze of 1..12 / 255 around the object
    a[..., 3] = np.clip((a[..., 3] - 14) * 255 / 241, 0, 255)
    a[a[..., 3] == 0] = 0
    # premultiplied resize, or the edge picks up the color behind the alpha
    p = a.copy()
    p[..., :3] *= a[..., 3:] / 255
    chans = [Image.fromarray(p[..., i]).crop(BOX).resize(SIZE, Image.LANCZOS) for i in range(4)]
    q = np.dstack([np.asarray(c) for c in chans]).clip(0, 255)
    q[..., :3] = np.where(q[..., 3:] > 0, q[..., :3] * 255 / np.maximum(q[..., 3:], 1), 0)
    out = OUT / f"radio-{name}.webp"
    Image.fromarray(q.clip(0, 255).round().astype(np.uint8), "RGBA").save(out, quality=88, method=6)
    print(out.name, out.stat().st_size // 1024, "KB")
