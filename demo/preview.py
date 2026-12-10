"""Print the exact lines each storyboard scene will show.

Used to verify the block ranges by eye before rendering frames.

    python demo/preview.py
"""
from __future__ import annotations

import json
import pathlib
import sys

import render

ROOT = pathlib.Path(__file__).resolve().parent.parent

# The captures carry box-drawing characters and em dashes. The Windows
# console defaults to cp1252, which cannot print them, and the preview
# would die on the first terminal line. UTF-8 with replacement is the
# honest fallback: the preview is for a human to read, not a machine to
# parse.
if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")


def main():
    story = json.loads((ROOT / "demo" / "storyboard.json").read_text(encoding="utf-8"))
    # The storyboard is either an object with a "scenes" key or a bare list
    # of scenes. Unwrap it ONCE - indexing the unwrapped list a second time
    # is the bug this line used to have.
    scenes = story["scenes"] if isinstance(story, dict) else story
    for scene in scenes:
        if scene["type"] == "card":
            print("=" * 78)
            print(f"{scene['id']}  [card]")
            print("=" * 78)
            print(scene.get("title", ""))
            print(scene.get("subtitle", ""))
            for b in scene.get("bullets", []):
                print(f"  - {b}")
            print(scene.get("footer", ""))
            print()
            continue

        print("=" * 78)
        print(f"{scene['id']}  raw={scene['raw']}")
        print("=" * 78)
        lines = render.build_scene_lines(scene)
        emphasis = set(scene.get("emphasis", []))
        for i, (spans, src) in enumerate(lines, 1):
            plain = "".join(t for t, _, _ in spans)
            mark = ">>" if src in emphasis else "  "
            # The source is the CAPTURE line number, which is what the
            # storyboard's emphasis list uses. Showing it here means a
            # human can check the emphasis without counting by hand.
            tag = "" if src is None else f" (capture line {src})"
            print(f"{mark}{i:>3} | {plain}{tag}")
        print()


if __name__ == "__main__":
    main()
