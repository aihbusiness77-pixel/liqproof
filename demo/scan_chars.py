"""Report the non-ASCII characters in every file the demo folder holds.

The project is English-only and ASCII-clean wherever the text is authored
by us. The captured terminal output is verbatim chain data and keeps its
own punctuation, so this script separates the two.

    python demo/scan_chars.py
"""
from __future__ import annotations

import pathlib
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent

AUTHORED = [
    "demo/capture.mjs",
    "demo/mcp-demo.mjs",
    "demo/render.py",
    "demo/build_audio.py",
    "demo/preview.py",
    "demo/fit_report.py",
    "demo/scan_chars.py",
    "demo/tts.ps1",
    "demo/storyboard.json",
    "demo/timeline.json",
]

CAPTURED = sorted((ROOT / "demo" / "raw").glob("*.txt"))


def report(path: pathlib.Path, label: str) -> int:
    t = path.read_text(encoding="utf-8", errors="replace")
    chars = sorted({c for c in t if ord(c) > 127})
    desc = " ".join(f"U+{ord(c):04X} {c!r}" for c in chars)
    print(f"{label:<12} {path.name:<26} non_ascii={len(chars):>2}  {desc}")
    return len(chars)


def main() -> int:
    bad = 0
    print("-- authored files: these must be ASCII-clean --")
    for rel in AUTHORED:
        p = ROOT / rel
        if not p.exists():
            continue
        bad += report(p, "AUTHORED")
    print()
    print("-- captured output: verbatim chain data, its own punctuation --")
    for p in CAPTURED:
        report(p, "CAPTURED")
    print()
    print(f"authored files with non-ASCII characters: {bad}")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
