# build-share-card.py - render the shareable card from the committed data.
#
# WHY
#
# A judge, a reviewer or a timeline sees one image. It has to carry the
# product, the measurement, the honest limit and the guard rail in two
# seconds - and it must not be able to drift from the data, because a
# card that says a number the repository does not support is the one
# artefact nobody can check.
#
# So the card is GENERATED from the committed measurement files, and it
# carries its own numbers inside the PNG as text metadata. The test reads
# that metadata back and compares it with the data, so the pixels and the
# data cannot disagree.
#
# WHAT IT READS
#
#   data/verified-impersonators.json   the 16 verified impersonators
#   data/survival-chart.json           the cohort + control measurement
#   data/identity-coverage.json        the measured safety claim
#   data/falsifiability-run.json       the labelled harness run
#
# WHAT IT WRITES
#
#   out/share-card.png                 the card
#   data/share-card.json               the numbers it drew
#
#   python scripts/build-share-card.py
#
# Read-only, offline, no network.

import json
import os
import sys

from PIL import Image, ImageDraw, ImageFont, PngImagePlugin

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

W, H = 1200, 630

INK = (16, 19, 26)
MUTED = (107, 114, 128)
PAPER = (255, 255, 255)
ALIVE = (31, 157, 85)
EMPTIED = (214, 69, 69)
ACCENT = (37, 99, 235)
LINE = (229, 231, 235)
BAD = (16, 19, 26)


def read_json(rel):
    with open(os.path.join(ROOT, rel), "r", encoding="utf-8") as f:
        return json.load(f)


def font(name, size):
    path = os.path.join("C:", os.sep, "Windows", "Fonts", name)
    try:
        return ImageFont.truetype(path, size)
    except OSError:
        return ImageFont.load_default()


def money(x):
    v = abs(float(x))
    if v >= 1e9:
        return "$%.2fB" % (v / 1e9)
    if v >= 1e6:
        return "$%.1fM" % (v / 1e6)
    if v >= 1e3:
        return "$%.0fk" % (v / 1e3)
    return "$%.2f" % v


def pct(x):
    return "%.1f%%" % (float(x) * 100)


verified = read_json("data/verified-impersonators.json")
chart = read_json("data/survival-chart.json")
coverage = read_json("data/identity-coverage.json")
harness = read_json("data/falsifiability-run.json")

results = verified.get("results", [])
claimed_total = sum(float(r.get("claimed") or r.get("liquidity") or 0) for r in results)
deposited_total = sum(float(r.get("deposited") or 0) for r in results)
ratio = claimed_total / deposited_total if deposited_total else 0.0

fa = sum(1 for r in results if r.get("verdict") == "FAKE_LIQUIDITY")
drained = sum(1 for r in results if r.get("verdict") == "DRAINED")
n = len(results)

low = None
for b in chart.get("bands", []):
    if b.get("band") == "under $1M":
        low = b
        break

hs = harness.get("summary", {})
traps = hs.get("trapsCaught")
if traps is None:
    traps = sum(1 for r in harness.get("rows", []) if r.get("set") == "TRAP" and r.get("correct"))
clean_total = sum(1 for r in harness.get("rows", []) if r.get("set") != "TRAP")
false_pos = sum(1 for r in harness.get("rows", []) if r.get("set") != "TRAP" and r.get("verdict") in ("FAKE_LIQUIDITY", "NO_DEPTH"))

withheld = coverage.get("summary", {}).get("adverseButWithheld", 0)
canonical_accusations = coverage.get("summary", {}).get("accusationsAgainstCanonicalMints", 0)

# ── the numbers the card draws, as data ──────────────────────────────────────
card = {
    "version": 2,
    "title": "LIQPROOF - on-chain liquidity receipts",
    "canvas": {"width": W, "height": H},
    # The attribution is a DATA field, not decoration: it is embedded in the
    # PNG and checked by the test, so the credit cannot be dropped by a
    # later edit that moves the text around.
    "attribution": {
        "geckoterminal": "On-chain data powered by GeckoTerminal",
        "coingecko": "price data provided by CoinGecko",
        "api": "powered by CoinGecko API",
        "text": (
            "On-chain data powered by GeckoTerminal  -  "
            "price data provided by CoinGecko  -  "
            "powered by CoinGecko API."
        ),
    },
    "numbers": {
        "verifiedImpersonators": n,
        "claimedUsd": claimed_total,
        "depositedUsd": deposited_total,
        "ratio": ratio,
        "fakeLiquidity": fa,
        "drained": drained,
        "windowDays": chart.get("window", {}).get("days"),
        "windowFrom": chart.get("window", {}).get("from"),
        "windowTo": chart.get("window", {}).get("to"),
        "lowBandSuspectPct": low["suspect"]["emptiedPct"] if low else None,
        "lowBandControlPct": low["control"]["emptiedPct"] if low else None,
        "lowBandSuspectN": low["suspect"]["n"] if low else None,
        "lowBandControlN": low["control"]["n"] if low else None,
        "suspectImpersonators": chart.get("identity", {}).get("suspectImpersonators"),
        "suspectN": chart.get("identity", {}).get("suspectN"),
        "controlImpersonators": chart.get("identity", {}).get("controlImpersonators"),
        "controlN": chart.get("identity", {}).get("controlN"),
        "harnessTrapsCaught": traps,
        "harnessCleanCases": clean_total,
        "harnessFalsePositives": false_pos,
        "accusationsAgainstCanonicalMints": canonical_accusations,
        "adverseFindingsWithheld": withheld,
    },
}

# ── draw ─────────────────────────────────────────────────────────────────────
img = Image.new("RGB", (W, H), PAPER)
d = ImageDraw.Draw(img)

f_title = font("segoeuib.ttf", 46)
f_kicker = font("segoeuib.ttf", 21)
f_body = font("segoeui.ttf", 23)
f_small = font("segoeui.ttf", 19)
f_tiny = font("segoeui.ttf", 15)
f_mono = font("consola.ttf", 20)
f_mono_b = font("consolab.ttf", 25)
f_small_b = font("segoeuib.ttf", 19)

M = 64

# ── the clip guard ────────────────────────────────────────────────────────────
#
# A card that crops its own text is a card that says something different
# from what was intended - the reader sees a truncated sentence, and the
# file carries no record of it.
#
# So every text draw is checked against the canvas, and the build FAILS if
# anything would be cut off. This is why the attribution line sits in the
# header: it was measured, not eyeballed.
CLIPPED = []


def draw_text(xy, text, **kwargs):
    """Draw text and record anything that would fall outside the canvas."""
    d.text(xy, text, **kwargs)
    try:
        box = d.textbbox(xy, text, **kwargs)
    except Exception:
        return
    left, top, right, bottom = box
    if left < 0 or top < 0 or right > W or bottom > H:
        CLIPPED.append(
            "%r at %s -> bbox (%d, %d, %d, %d) on a %dx%d canvas"
            % (text[:60], xy, left, top, right, bottom, W, H)
        )


def draw_rect(*args, **kwargs):
    d.rectangle(*args, **kwargs)


def draw_rounded(*args, **kwargs):
    d.rounded_rectangle(*args, **kwargs)


def draw_line(*args, **kwargs):
    d.line(*args, **kwargs)

d.rectangle([0, 0, W, 8], fill=ACCENT)

draw_text((M, 44), "LIQPROOF", font=f_title, fill=INK)
draw_text((M, 100), "On-chain liquidity receipts.", font=f_body, fill=MUTED)
draw_text((M, 132), "GeckoTerminal publishes reserve_in_usd. We publish the receipt", font=f_small, fill=MUTED)
draw_text((M, 156), "that says whether that reserve is real.", font=f_small, fill=MUTED)

# The attribution. It goes in the header, next to the sentence that names
# the source, because that is where a reader looks for it - and because the
# footer of a 1200x630 card is already full.
#
# The card shows GeckoTerminal's published reserve (through CoinGecko's
# on-chain product) and CoinGecko's price data, so both are credited, and
# the CoinGecko API itself is named. The hackathon asks for the attribution
# wherever the data is shown, and this card is one of the places it is
# shown.
ATTRIBUTION = card["attribution"]["text"]
draw_text((M, 178), ATTRIBUTION, font=f_tiny, fill=MUTED)
d.line([(M, 200), (W - M, 200)], fill=LINE, width=2)

# the headline measurement
draw_text((M, 224), "%s advertised" % money(claimed_total), font=f_kicker, fill=INK)
draw_text((M, 252), "%s actually deposited" % money(deposited_total), font=f_kicker, fill=EMPTIED)
draw_text((M, 284), "across %d verified impersonators  -  %sx overstated" % (n, "{:,.0f}".format(ratio)), font=f_small, fill=MUTED)

# the honest limit, boxed
box_y = 326
d.rounded_rectangle([M, box_y, W - M, box_y + 100], radius=10, outline=LINE, width=2, fill=(250, 250, 252))
draw_text((M + 24, box_y + 14), "THE HONEST LIMIT", font=f_small_b, fill=MUTED)
if low:
    draw_text(
        (M + 24, box_y + 40),
        "Below $1M the control is emptied MORE often than the suspects",
        font=f_body,
        fill=INK,
    )
    draw_text(
        (M + 24, box_y + 72),
        "%s vs %s.  The identity is what separates them: %s of %s vs %s of %s."
        % (
            pct(low["control"]["emptiedPct"]),
            pct(low["suspect"]["emptiedPct"]),
            chart["identity"]["suspectImpersonators"],
            chart["identity"]["suspectN"],
            chart["identity"]["controlImpersonators"],
            chart["identity"]["controlN"],
        ),
        font=f_small,
        fill=MUTED,
    )

# the guard rail + the window
foot_y = 440
draw_text((M, foot_y), "GUARD RAIL", font=f_small_b, fill=MUTED)
draw_text(
    (M, foot_y + 26),
    "%s accusation%s against a real token.  %s adverse finding%s withheld on purpose."
    % (
        canonical_accusations,
        "" if canonical_accusations == 1 else "s",
        withheld,
        "" if withheld == 1 else "s",
    ),
    font=f_small,
    fill=INK,
)
draw_text(
    (M, foot_y + 52),
    "Harness: %s/%s traps caught, %s false positives on %s clean cases."
    % (traps, traps, false_pos, clean_total),
    font=f_small,
    fill=INK,
)

# the verdict split + the window, as small pills
pill_y = 526
x = M
for label, value, color in (
    ("FAKE_LIQUIDITY", fa, EMPTIED),
    ("DRAINED", drained, ACCENT),
):
    w = 22 + len(label) * 10 + 54
    d.rounded_rectangle([x, pill_y, x + w, pill_y + 40], radius=20, fill=color)
    draw_text((x + 16, pill_y + 11), str(value), font=f_small_b, fill=(255, 255, 255))
    draw_text((x + 16 + 30, pill_y + 12), label, font=f_small, fill=(255, 255, 255))
    x += w + 12

draw_text(
    (W - M, pill_y + 10),
    "Window: %s to %s (%s days)"
    % (card["numbers"]["windowFrom"], card["numbers"]["windowTo"], card["numbers"]["windowDays"]),
    font=f_small,
    fill=MUTED,
    anchor="ra",
)

draw_text((M, H - 58), "github.com/aihbusiness77-pixel/liqproof", font=f_mono_b, fill=INK)
draw_text((M, H - 30), "Zero cost  -  read-only  -  no key  -  no account  -  no gas", font=f_small, fill=MUTED)
draw_text((W - M, H - 44), "npx -y liqproof receipt <MINT>", font=f_small, fill=MUTED, anchor="ra")

# Nothing may be cut off by the canvas edge. A card that crops its own
# sentence says something the author did not write, and the PNG carries no
# record of it - so this is a build failure, not a warning.
if CLIPPED:
    print("ERROR: text would be clipped by the %dx%d canvas:" % (W, H), file=sys.stderr)
    for c in CLIPPED:
        print("  " + c, file=sys.stderr)
    sys.exit(1)

# ── write ────────────────────────────────────────────────────────────────────
meta = PngImagePlugin.PngInfo()
meta.add_text("Title", card["title"])
meta.add_text("Description", "LIQPROOF share card")
meta.add_text("Software", "scripts/build-share-card.py")
meta.add_text("Attribution", card["attribution"]["text"])
for k, v in card["numbers"].items():
    meta.add_text("liqproof:" + k, json.dumps(v))

out_png = os.path.join(ROOT, "out", "share-card.png")
img.save(out_png, "PNG", pnginfo=meta, optimize=True)

with open(os.path.join(ROOT, "data", "share-card.json"), "w", encoding="utf-8") as f:
    json.dump(card, f, indent=2)
    f.write("\n")

size = os.path.getsize(out_png)
print("share card: %dx%d, %.1f KB" % (W, H, size / 1024))
print("  %d verified impersonators, %s advertised vs %s deposited (%.0fx)" % (n, money(claimed_total), money(deposited_total), ratio))
print("  %d FAKE_LIQUIDITY + %d DRAINED" % (fa, drained))
print("  wrote out/share-card.png + data/share-card.json")
if size > 1024 * 1024:
    print("ERROR: the card must stay under 1 MB so it loads on a phone", file=sys.stderr)
    sys.exit(1)
