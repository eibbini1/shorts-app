#!/usr/bin/env python3
"""Index already-rendered local clips so a short can be assembled with zero generation.

Read-only. For each storage/any-local/<session>/motion it picks ONE clip per shot:
  - the accepted take from takes.json when a record exists (source=takes.json), else
  - the newest mp4 for that shot (source=newest-file; NOT review-verified).
Then it prints usable seconds per session and can symlink a session's picks into a folder
ready for `scripts/montage-footage.py --footage <folder>`.

  python3 scripts/clip-library-index.py                    # table of sessions
  python3 scripts/clip-library-index.py --json             # machine-readable
  python3 scripts/clip-library-index.py --link SESSION DIR # symlink picks, ordered by shot
"""
import argparse, json, re, subprocess, sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
LIB = ROOT / "storage" / "any-local"
SHOT_RE = re.compile(r"shot-(\d+)-part-(\d+)-")


def duration(path):
    try:
        out = subprocess.run(
            ["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(path)],
            capture_output=True, text=True, timeout=20).stdout.strip()
        return float(out)
    except Exception:
        return 0.0


def accepted_from_takes(motion):
    """{shot_index: [clip paths]} from takes.json current takes; {} when no record."""
    f = motion / "takes.json"
    if not f.exists():
        return {}
    try:
        reg = json.loads(f.read_text())
    except Exception:
        return {}
    picks = {}
    for shot, rec in reg.items():
        take = (rec.get("completed") or {}).get(str(rec.get("current")))
        if not take:
            continue
        clips = [s["clip"] for s in take.get("segments", []) if s.get("clip")] or [take.get("clip")]
        picks[int(shot)] = [motion.parent / c for c in clips if c]
    return picks


def newest_per_shot(motion):
    best = {}
    for p in motion.glob("shot-*-part-*.mp4"):
        m = SHOT_RE.search(p.name)
        if not m:
            continue
        key = (int(m.group(1)), int(m.group(2)))
        if key not in best or p.stat().st_mtime > best[key].stat().st_mtime:
            best[key] = p
    picks = {}
    for (shot, _part), p in sorted(best.items()):
        picks.setdefault(shot, []).append(p)
    return picks


def index_session(session_dir):
    motion = session_dir / "motion"
    if not motion.is_dir():
        return None
    picks, source = accepted_from_takes(motion), "takes.json"
    if not picks:
        picks, source = newest_per_shot(motion), "newest-file"
    clips = []
    for shot in sorted(picks):
        for p in picks[shot]:
            if p.exists():
                clips.append({"shot": shot, "file": str(p), "seconds": round(duration(p), 2)})
    if not clips:
        return None
    return {"session": session_dir.name, "source": source, "clips": clips,
            "usableSeconds": round(sum(c["seconds"] for c in clips), 1)}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--json", action="store_true")
    ap.add_argument("--min-seconds", type=float, default=0)
    ap.add_argument("--link", nargs=2, metavar=("SESSION", "DIR"))
    a = ap.parse_args()
    sessions = [s for d in sorted(LIB.iterdir()) if d.is_dir() and (s := index_session(d))]
    if a.link:
        name, dest = a.link
        s = next((x for x in sessions if x["session"] == name), None)
        if not s:
            sys.exit(f"unknown session: {name}")
        out = Path(dest)
        out.mkdir(parents=True, exist_ok=True)
        for i, c in enumerate(s["clips"], 1):
            (out / f"{i:02d}-{Path(c['file']).name}").symlink_to(c["file"])
        print(f"linked {len(s['clips'])} clips ({s['usableSeconds']}s, source={s['source']}) -> {out}")
        return
    sessions = [s for s in sessions if s["usableSeconds"] >= a.min_seconds]
    if a.json:
        print(json.dumps(sessions, indent=1))
        return
    for s in sorted(sessions, key=lambda x: -x["usableSeconds"]):
        print(f"{s['usableSeconds']:6.1f}s  {len(s['clips']):2d} clips  {s['source']:<11}  {s['session']}")


if __name__ == "__main__":
    main()
