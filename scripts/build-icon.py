# build-icon.py - render the LIQPROOF icon.
#
# WHY
#
# The MCP Registry entry is what a judge sees, and an entry without an
# icon is a bare text line in a list. The official schema allows an
# `icons` array, and the icon has to be a square PNG at a stable HTTPS
# URL - the repository's own raw file URL is the cheapest stable URL there
# is, and it costs nothing to keep.
#
# The icon is drawn in the product's own identity: the dashboard's dark
# background, its red "this pool is empty" accent and its monospace type.
# It is the same idea as the product - a receipt with a number on it.
#
# WHAT IT WRITES
#
#   assets/liqproof-icon.png   512x512
#
#   python scripts/build-icon.py
#
# Read-only, offline, no network.

import os

from PIL import Image, ImageDraw, ImageFont

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

S = 512

BG = (10, 10, 15)
PANEL = (17, 17, 26)
LINE = (38, 38, 51)
FG = (242, 242, 246)
DIM = (139, 139, 154)
RED = (255, 59, 92)
GREEN = (34, 197, 94)
AMBER = (255, 176, 32)

img = Image.new("RGB", (S, S), BG)
d = ImageDraw.Draw(img)


def font(name, size):
    path = os.path.join("C:", os.sep, "Windows", "Fonts", name)
    try:
        return ImageFont.truetype(path, size)
    except OSError:
        return ImageFont.load_default()


# ── the receipt ──────────────────────────────────────────────────────────────
M = 56
d.rounded_rectangle([M, M, S - M, S - M], radius=28, fill=PANEL, outline=LINE, width=3)

# the "receipt" body: four rows of a statement
f_label = font("segoeui.ttf", 20)
f_value = font("consolab.ttf", 30)
f_small = font("segoeui.ttf", 17)

rows = [
    ("CLAIMED", "$1.91B", FG),
    ("DEPOSITED", "$0.00", RED),
]
y = M + 52
for label, value, color in rows:
    d.text((M + 34, y), label, font=f_label, fill=DIM)
    d.text((M + 34, y + 24), value, font=f_value, fill=color)
    y += 88

# the verdict line
d.line([(M + 34, y - 4), (S - M - 34, y - 4)], fill=LINE, width=2)
d.text((M + 34, y + 14), "NO RESERVE", font=f_small, fill=RED)

# the chain link: three small squares, the "receipt chain"
for i in range(3):
    x = M + 34 + i * 34
    d.rounded_rectangle([x, S - M - 62, x + 22, S - M - 40], radius=4, fill=GREEN if i == 2 else DIM)

out_dir = os.path.join(ROOT, "assets")
os.makedirs(out_dir, exist_ok=True)
out = os.path.join(out_dir, "liqproof-icon.png")
img.save(out, "PNG", optimize=True)

print("icon: %dx%d, %.1f KB" % (S, S, os.path.getsize(out) / 1024))
print("  wrote assets/liqproof-icon.png")
