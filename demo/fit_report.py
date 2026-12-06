"""Report the font size the renderer picks for every terminal scene.

    python demo/fit_report.py
"""
from __future__ import annotations

import json
import pathlib

import render

ROOT = pathlib.Path(__file__).resolve().parent.parent


def main():
    story = json.loads((ROOT / "demo" / "storyboard.json").read_text(encoding="utf-8"))
    story = story["scenes"] if isinstance(story, dict) else story
    for s in story:
        if s["type"] != "terminal":
            continue
        lines = render.build_scene_lines(s)
        cap = render.wrap_caption(s.get("caption", ""), render.CAP_MAX_CHARS)
        cap_h = 0 if not cap else 30 + len(cap) * 46 + 26
        bh = render.H - render.BODY_TOP - cap_h - 26
        mono, _mono_b, wrapped, lh = render.fit_scene(
            lines, bh, fixed_size=s.get("size", render.DEFAULT_SIZE)
        )
        print(
            f"{s['id']:<22} src={len(lines):>3} disp={len(wrapped):>3} "
            f"size={mono.size:>2} lh={lh:>2} used={len(wrapped)*lh:>4} body={bh}"
        )


if __name__ == "__main__":
    main()
