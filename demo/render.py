"""LIQPROOF demo video renderer.

Turns the captured terminal output (demo/raw/*.txt) into a 3-minute MP4:

  - real frames, real ANSI colours, real measurements
  - a typewriter reveal, line by line
  - a burned-in caption per scene
  - an English voice-over (Windows SAPI, produced separately)

Usage:
    python demo/render.py            # frames -> per-scene clips -> video
    python demo/render.py --frames   # frames only
"""
from __future__ import annotations

import argparse
import json
import os
import pathlib
import re
import shutil
import subprocess
import sys

from PIL import Image, ImageDraw, ImageFont

ROOT = pathlib.Path(__file__).resolve().parent.parent
RAW = ROOT / "demo" / "raw"
WORK = pathlib.Path(os.environ.get("TEMP", "/tmp")) / "liqproof-video"

W, H = 1920, 1080
FPS = 30

# -- the terminal theme ---------------------------------------------------------
BG = (13, 17, 23)
CHROME = (22, 27, 34)
FG = (201, 209, 217)
TITLE_FG = (139, 148, 158)
CURSOR = (88, 166, 255)
ACCENT = (63, 185, 80)
DIM = (110, 118, 129)
BAND = (22, 30, 40)

COLORS = {
    30: (72, 79, 88),
    31: (248, 81, 73),
    32: (63, 185, 80),
    33: (210, 153, 34),
    34: (88, 166, 255),
    35: (188, 140, 255),
    36: (57, 197, 207),
    90: (110, 118, 129),
    91: (255, 123, 114),
    92: (86, 211, 100),
    93: (227, 179, 65),
    94: (121, 192, 255),
    95: (210, 168, 255),
    96: (86, 214, 222),
}

MONO = "C:/Windows/Fonts/consola.ttf"
MONO_BOLD = "C:/Windows/Fonts/consolab.ttf"
SANS = "C:/Windows/Fonts/segoeui.ttf"
SANS_BOLD = "C:/Windows/Fonts/segoeuib.ttf"

ANSI = re.compile(r"\x1b\[([0-9;]*)m")
NOISE = re.compile(
    r"\(node:\d+\)|trace-warnings|ExperimentalWarning|NO_COLOR|The 'NO_COLOR' env"
)

BODY_TOP = 84
X0 = 76
CAP_MAX_CHARS = 88
BODY_W = W - 2 * X0
DEFAULT_SIZE = 21


def font(path: str, size: int) -> ImageFont.FreeTypeFont:
    return ImageFont.truetype(path, size)


def parse_ansi(text: str):
    """-> list of lines; each line is a list of (text, colour, bold)."""
    lines = []
    colour, bold = FG, False
    for raw in text.split("\n"):
        if NOISE.search(raw):
            continue
        spans = []
        pos = 0
        for m in ANSI.finditer(raw):
            if m.start() > pos:
                spans.append((raw[pos : m.start()], colour, bold))
            codes = [int(c) for c in m.group(1).split(";") if c != ""] or [0]
            for c in codes:
                if c == 0:
                    colour, bold = FG, False
                elif c == 1:
                    bold = True
                elif c == 2:
                    colour = TITLE_FG
                elif c in COLORS:
                    colour = COLORS[c]
            pos = m.end()
        if pos < len(raw):
            spans.append((raw[pos:], colour, bold))
        lines.append(spans)
    return lines


def read_scene(name: str):
    p = RAW / f"{name}.txt"
    if not p.exists():
        raise SystemExit(f"missing capture: {p}")
    return parse_ansi(p.read_text(encoding="utf-8", errors="replace"))


def wrap_caption(text: str, width: int) -> list[str]:
    words, lines, cur = text.split(), [], ""
    for w in words:
        trial = (cur + " " + w).strip()
        if len(trial) <= width:
            cur = trial
        else:
            if cur:
                lines.append(cur)
            cur = w
    if cur:
        lines.append(cur)
    return lines


def wrap_spans(spans, max_chars: int, src=None):
    """Soft-wrap one terminal line into display lines that fit the width.

    Every display line keeps the CAPTURE line number it came from, so the
    emphasis in storyboard.json can be written in the capture's own
    numbering and still land on the right text after wrapping.
    """
    if not spans:
        return [([], src)]
    out = []
    cur = []
    used = 0
    for text, colour, bold in spans:
        while text:
            room = max_chars - used
            if room <= 0:
                out.append((cur, src))
                cur = []
                used = 0
                room = max_chars
            chunk, text = text[:room], text[room:]
            cur.append((chunk, colour, bold))
            used += len(chunk)
    if cur:
        out.append((cur, src))
    return out or [([], src)]


def build_scene_lines(scene) -> list[list[tuple[str, tuple, bool]]]:
    """The display lines of a scene, honouring its block selection.

    Blank lines are dropped so the block numbers in storyboard.json count
    the lines a reader actually sees.

    Each display line carries the CAPTURE line it came from, so a scene can
    say "emphasise the verdict line" in terms of the capture's own
    numbering. A long capture line wraps into several display lines, and
    without this the emphasis indices would silently drift onto the wrong
    text every time a line wrapped differently.
    """
    raws = scene["raw"]
    if isinstance(raws, str):
        raws = [raws]
    raw_lines = []
    for name in raws:
        for spans in read_scene(name):
            if "".join(t for t, _, _ in spans).strip():
                raw_lines.append(spans)
    blocks = scene.get("blocks")
    if not blocks:
        picked = [(spans, i + 1) for i, spans in enumerate(raw_lines)]
    else:
        picked = []
        prev_end = None
        for start, end in blocks:
            if prev_end is not None and start > prev_end + 1:
                picked.append(([("  ...", DIM, False)], None))
            picked.extend((spans, i + 1) for i, spans in enumerate(raw_lines[start - 1 : end], start - 1))
            prev_end = end
    return picked


def fit_scene(scene_lines, body_height, fixed_size=None):
    """Pick the font size for a scene.

    Every scene uses the same size unless the storyboard asks for another
    one, so the video does not jump between sizes as the scene changes.
    """
    sizes = [fixed_size] if fixed_size else list(range(28, 13, -1))
    best = None
    for size in sizes:
        mono = font(MONO, size)
        mono_b = font(MONO_BOLD, size)
        advance = mono.getlength("M" * 100) / 100
        max_chars = max(20, int(BODY_W / advance))
        line_h = int(size * 1.42)
        wrapped = []
        for spans, src in scene_lines:
            wrapped.extend(wrap_spans(spans, max_chars, src))
        if best is None:
            best = (mono, mono_b, wrapped, line_h)
        if len(wrapped) * line_h <= body_height:
            return mono, mono_b, wrapped, line_h
    return best


def stamp_line(d, spans, x0, y, mono, mono_b, limit=None):
    """Draw one terminal line; returns the x coordinate after the text."""
    x = x0
    for text, colour, bold in spans:
        if limit is not None:
            if limit <= 0:
                break
            if len(text) > limit:
                text = text[:limit]
                limit = 0
            else:
                limit -= len(text)
        f = mono_b if bold else mono
        d.text((x, y), text, font=f, fill=colour)
        x += d.textlength(text, font=f)
    return x


def render_terminal(scene, out_dir: pathlib.Path, frames: int, sans, sans_b):
    scene_lines = build_scene_lines(scene)

    cap_lines = wrap_caption(scene.get("caption", ""), CAP_MAX_CHARS)
    cap_h = 0 if not cap_lines else 30 + len(cap_lines) * 46 + 26
    body_height = H - BODY_TOP - cap_h - 26
    body_bottom = H - cap_h - 26

    mono, mono_b, wrapped, line_h = fit_scene(
        scene_lines, body_height, fixed_size=scene.get("size", DEFAULT_SIZE)
    )
    # The emphasis is given in CAPTURE line numbers. It is translated into
    # display line numbers here, because a capture line that wraps becomes
    # several display lines and all of them belong to it.
    emphasis_capture = set(scene.get("emphasis", []))
    emphasis = {
        i + 1 for i, (_spans, src) in enumerate(wrapped) if src in emphasis_capture
    }

    # -- the static layers -------------------------------------------------------
    page = Image.new("RGB", (W, H), BG)

    # the body is stamped incrementally: a completed line never changes
    body = Image.new("RGB", (W, H), BG)
    bd = ImageDraw.Draw(body)

    reveal_frames = max(1, int(frames * 0.70))
    lengths = [sum(len(t) for t, _, _ in spans) for spans, _src in wrapped]
    total_chars = sum(lengths)
    if total_chars:
        line_frames = [max(1, round(reveal_frames * n / total_chars)) for n in lengths]
    else:
        line_frames = [1] * max(1, len(wrapped))

    stamped = 0
    for f in range(frames):
        if f < reveal_frames:
            li, chars = 0, 0
            acc = 0
            for idx, lf in enumerate(line_frames):
                if f < acc + lf:
                    li = idx
                    frac = (f - acc) / max(lf, 1)
                    chars = max(1, int(lengths[idx] * min(1.0, frac * 1.15)))
                    break
                acc += lf
                li = idx + 1
                chars = 0
            if li >= len(wrapped):
                li = len(wrapped) - 1 if wrapped else 0
                chars = lengths[li] if wrapped else 0
        else:
            li = len(wrapped) - 1 if wrapped else 0
            chars = lengths[li] if wrapped else 0

        # stamp every line that is now complete
        while stamped < li:
            y = BODY_TOP + stamped * line_h
            if stamped + 1 in emphasis:
                bd.rectangle([0, y - 4, W, y + line_h - 2], fill=BAND)
                bd.rectangle([0, y - 4, 6, y + line_h - 2], fill=ACCENT)
            stamp_line(bd, wrapped[stamped][0], X0, y, mono, mono_b)
            stamped += 1

        img = page.copy()
        img.paste(body, (0, 0))
        d = ImageDraw.Draw(img)

        # the window chrome sits above everything
        d.rectangle([0, 0, W, 66], fill=CHROME)
        for i, c in enumerate([(255, 95, 86), (255, 189, 46), (39, 201, 63)]):
            d.ellipse([36 + i * 34, 24, 56 + i * 34, 44], fill=c)
        d.text((160, 20), scene.get("window", "liqproof"), font=mono, fill=TITLE_FG)
        if scene.get("badge"):
            bx = W - 60 - d.textlength(scene["badge"], font=sans_b)
            d.text((bx, 22), scene["badge"], font=sans_b, fill=ACCENT)

        # the caption bar
        if cap_lines:
            top = H - cap_h
            d.rectangle([0, top, W, H], fill=CHROME)
            d.rectangle([0, top, 8, H], fill=ACCENT)
            y = top + 28
            for line in cap_lines:
                d.text((X0, y), line, font=sans, fill=(230, 237, 243))
                y += 46

        # the line that is still being typed
        if li < len(wrapped):
            y = BODY_TOP + li * line_h
            if li + 1 in emphasis:
                d.rectangle([0, y - 4, W, y + line_h - 2], fill=BAND)
                d.rectangle([0, y - 4, 6, y + line_h - 2], fill=ACCENT)
            x = stamp_line(d, wrapped[li][0], X0, y, mono, mono_b, limit=chars)
            if f < reveal_frames:
                d.rectangle([x, y + 4, x + 12, y + line_h - 6], fill=CURSOR)

        img.save(out_dir / f"f{f:06d}.png")

    return frames


def render_card(scene, out_dir: pathlib.Path, frames: int, sans, sans_b):
    for f in range(frames):
        img = Image.new("RGB", (W, H), BG)
        d = ImageDraw.Draw(img)

        d.rectangle([0, 0, W, 10], fill=ACCENT)

        title = scene.get("title", "")
        if title:
            size = 110
            while d.textlength(title, font=font(SANS_BOLD, size)) > W - 220 and size > 40:
                size -= 4
            d.text((110, 250), title, font=font(SANS_BOLD, size), fill=(240, 246, 252))

        y = 250 + (140 if title else 0)
        sub = scene.get("subtitle", "")
        if sub:
            d.text((110, y), sub, font=font(SANS, 46), fill=ACCENT)
            y += 92

        for bullet in scene.get("bullets", []):
            d.ellipse([114, y + 18, 130, y + 34], fill=ACCENT)
            d.text((154, y), bullet, font=font(SANS, 38), fill=(201, 209, 217))
            y += 70

        if scene.get("footer"):
            d.rectangle([0, H - 140, W, H], fill=CHROME)
            d.rectangle([0, H - 140, 8, H], fill=ACCENT)
            d.text((110, H - 102), scene["footer"], font=font(SANS_BOLD, 34), fill=(230, 237, 243))

        img.save(out_dir / f"f{f:06d}.png")
    return frames


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--frames", action="store_true", help="frames only, no encoding")
    ap.add_argument("--only", default=None, help="render one scene id")
    ap.add_argument("--storyboard", default=str(ROOT / "demo" / "storyboard.json"))
    ap.add_argument("--timeline", default=str(ROOT / "demo" / "timeline.json"))
    args = ap.parse_args()

    story = json.loads(pathlib.Path(args.storyboard).read_text(encoding="utf-8"))
    story = story["scenes"] if isinstance(story, dict) else story
    timeline = json.loads(pathlib.Path(args.timeline).read_text(encoding="utf-8"))
    durations = {s["id"]: s["duration"] for s in timeline["scenes"]}

    sans = font(SANS, 33)
    sans_b = font(SANS_BOLD, 34)

    clips = WORK / "clips"
    if WORK.exists():
        shutil.rmtree(WORK)
    clips.mkdir(parents=True, exist_ok=True)

    meta = []
    total = 0.0
    for scene in story:
        if args.only and scene["id"] != args.only:
            continue
        dur = durations[scene["id"]]
        frames = int(round(dur * FPS))
        out_dir = clips / scene["id"]
        out_dir.mkdir(parents=True, exist_ok=True)

        if scene["type"] == "card":
            render_card(scene, out_dir, frames, sans, sans_b)
        else:
            render_terminal(scene, out_dir, frames, sans, sans_b)

        meta.append({"id": scene["id"], "frames": frames, "duration": frames / FPS})
        total += frames / FPS
        print(f"  {scene['id']:<22} {frames:>5} frames  {frames/FPS:>6.2f}s")

    (WORK / "meta.json").write_text(json.dumps(meta, indent=1), encoding="utf-8")
    print(f"\n  total frames {sum(m['frames'] for m in meta)}  = {total:.1f}s")
    if total > 180:
        print("  WARNING: longer than the 3-minute limit")

    if args.frames or args.only:
        return

    # -- encode every clip -------------------------------------------------------
    print("\n  encoding clips")
    for m in meta:
        clip_dir = clips / m["id"]
        mp4 = clips / f"{m['id']}.mp4"
        subprocess.run(
            [
                "ffmpeg", "-y", "-loglevel", "error",
                "-framerate", str(FPS),
                "-i", str(clip_dir / "f%06d.png"),
                "-c:v", "libx264", "-preset", "slow", "-crf", "20",
                "-pix_fmt", "yuv420p", "-r", str(FPS),
                str(mp4),
            ],
            check=True,
        )
        print(f"    {m['id']:<22} {mp4.stat().st_size/1024:>8.0f} KB")

    concat = WORK / "concat.txt"
    concat.write_text(
        "\n".join(f"file '{(clips / (m['id'] + '.mp4')).as_posix()}'" for m in meta),
        encoding="utf-8",
    )
    silent = WORK / "video-only.mp4"
    subprocess.run(
        ["ffmpeg", "-y", "-loglevel", "error", "-f", "concat", "-safe", "0",
         "-i", str(concat), "-c", "copy", str(silent)],
        check=True,
    )

    audio = ROOT / "demo" / "audio" / "narration.wav"
    out = ROOT / "demo" / "liqproof-demo.mp4"
    cmd = ["ffmpeg", "-y", "-loglevel", "error", "-i", str(silent)]
    if audio.exists():
        # loudness-normalise the narration, then pad it to the video length
        cmd += [
            "-i", str(audio),
            "-filter_complex",
            "[1:a]loudnorm=I=-16:TP=-1.5:LRA=11,apad=whole_dur="
            + f"{total:.3f}[a]",
            "-map", "0:v", "-map", "[a]",
            "-c:a", "aac", "-b:a", "160k", "-ar", "48000", "-t", f"{total:.3f}",
        ]
    cmd += ["-c:v", "copy", "-movflags", "+faststart", str(out)]
    subprocess.run(cmd, check=True)

    print(f"\n  wrote {out}  ({out.stat().st_size/1024/1024:.1f} MB, {total:.1f}s)")


if __name__ == "__main__":
    main()
