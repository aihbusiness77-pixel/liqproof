"""Print the exact lines each storyboard scene will show.

Used to verify the block ranges by eye before rendering frames.

    python demo/preview.py
"""
from __future__ import annotations

import json
import pathlib

import render

ROOT = pathlib.Path(__file__).resolve().parent.parent


def main():
    story = json.loads((ROOT / "demo" / "storyboard.json").read_text(encoding="utf-8"))
    story = story["scenes"] if isinstance(story, dict) else story
    for scene in story["scenes"]:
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
        for i, spans in enumerate(lines, 1):
            plain = "".join(t for t, _, _ in spans)
            print(f"{i:>3} | {plain}")
        print()


if __name__ == "__main__":
    main()
