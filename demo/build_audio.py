"""Build the narration track and the scene timeline.

For every scene in the storyboard:
  1. synthesise the voice-over with Windows SAPI (demo/tts.ps1)
  2. measure it
  3. set the scene duration to the audio length plus a short tail
  4. place the scene's audio at the scene's start offset in one track

The result is demo/audio/narration.wav and demo/timeline.json.

    python demo/build_audio.py
"""
from __future__ import annotations

import json
import pathlib
import subprocess
import sys
import wave

ROOT = pathlib.Path(__file__).resolve().parent.parent
DEMO = ROOT / "demo"
AUDIO = DEMO / "audio"
RATE = 22050
WIDTH = 2

MIN_DURATION = {
    "01-title": 9.0,
    "02-hero-receipt": 20.0,
    "03-timeline": 17.0,
    "04-control-jup": 16.0,
    "05-control-chz": 16.0,
    "06-scan": 14.0,
    "07-export-verify": 14.0,
    "08-safety": 15.0,
    "09-mcp": 16.0,
    "10-close": 9.0,
}

TAIL = 0.55  # silence after the last word of a scene


def wav_duration(path: pathlib.Path) -> float:
    with wave.open(str(path), "rb") as w:
        return w.getnframes() / float(w.getframerate())


def wav_frames(path: pathlib.Path) -> bytes:
    with wave.open(str(path), "rb") as w:
        assert w.getnchannels() == 1 and w.getsampwidth() == WIDTH
        return w.readframes(w.getnframes())


def main() -> int:
    story = json.loads((DEMO / "storyboard.json").read_text(encoding="utf-8"))
    story = story["scenes"] if isinstance(story, dict) else story
    AUDIO.mkdir(parents=True, exist_ok=True)

    scenes = story["scenes"] if isinstance(story, dict) else story
    tracks = []
    for scene in scenes:
        text = scene.get("voice", "").strip()
        if not text:
            tracks.append((scene["id"], 0.0, b""))
            continue
        wav = AUDIO / f"{scene['id']}.wav"
        subprocess.run(
            [
                "powershell", "-NoProfile", "-ExecutionPolicy", "Bypass",
                "-File", str(DEMO / "tts.ps1"),
                "-Text", text,
                "-Out", str(wav),
                "-Voice", "Microsoft David Desktop",
            ],
            check=True,
            capture_output=True,
        )
        dur = wav_duration(wav)
        tracks.append((scene["id"], dur, wav_frames(wav)))
        print(f"  {scene['id']:<22} voice {dur:>6.2f}s")

    # the scene timeline: every scene is as long as its own narration
    timeline = []
    cursor = 0.0
    for scene, (sid, dur, _frames) in zip(scenes, tracks):
        length = max(MIN_DURATION.get(sid, 8.0), dur + TAIL)
        timeline.append(
            {
                "id": sid,
                "start": round(cursor, 3),
                "duration": round(length, 3),
                "voice": round(dur, 3),
            }
        )
        cursor += length

    total = cursor
    print(f"\n  total {total:.1f}s of {len(scenes)} scenes")
    if total > 180:
        print("  ERROR: longer than the 3-minute limit")
        return 1

    # one continuous track, each scene's audio at its own start offset
    out = AUDIO / "narration.wav"
    with wave.open(str(out), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(WIDTH)
        w.setframerate(RATE)
        cursor = 0.0
        for entry, (_sid, dur, frames) in zip(timeline, tracks):
            gap = entry["start"] - cursor
            if gap > 0:
                w.writeframes(b"\x00" * int(round(gap * RATE)) * WIDTH)
                cursor += gap
            w.writeframes(frames)
            cursor += len(frames) / float(RATE)
        # pad to the full video length, so the audio is never shorter
        tail = total - cursor
        if tail > 0:
            w.writeframes(b"\x00" * int(round(tail * RATE)) * WIDTH)

    (DEMO / "timeline.json").write_text(
        json.dumps({"fps": 30, "total": round(total, 3), "scenes": timeline}, indent=1),
        encoding="utf-8",
    )
    print(f"  wrote {out} and demo/timeline.json")
    return 0


if __name__ == "__main__":
    sys.exit(main())
