# Quality gates for finished shorts

Rule: no further enhancement of a video until its gates are measured. A gate that FAILs is fixed
or the video is dropped. MANUAL gates are never counted as passed. Run:

    python3 scripts/quality-gate.py VIDEO --clips CLIPS_DIR [--sources FILE] --earshot-desc "target sound"

| Gate | Measured with | Pass rule |
|---|---|---|
| G1 source clips | ffprobe on every input clip | each clip at least 1920 px tall (portrait), not upscaled from smaller footage |
| G2 output size | ffprobe | at least 1080x1920 |
| G3 duration | ffprobe | 10-60 s |
| G4 loudness | ffmpeg ebur128 | -23 to -14 LUFS integrated; LRA reported |
| G5 audio fit | Earshot `match` | target description scores z of +4 or higher; event count and tags reported |
| G6 licence record | SOURCES file lookup | every clip and sound has source URL, licence, creator and SHA256 recorded |
| G7 story, continuity, pacing | contact-sheet frames and listening by ear | MANUAL: each caption matches its shot, props and setting stay consistent (or the video is an openly labelled montage), hook in the first 1-2 s, cuts every 2-3 s |

Notes
- Earshot reliability (its own docs): loudness, timing and "is this kind of sound" are reliable;
  tags inside a busy mix, genre and mood are hints only; taste and speech are not judged.
- Baseline, 2026-11-28, `fast-lane-smoky-burger-v7-asmr.mp4` (VERIFIED by running the script):
  G1 FAIL (9 of 9 clips 384x640), G2 FAIL (720x1280), G3 PASS (26.33 s), G4 PASS (-23.0 LUFS, at
  the lower limit), G5 PASS (z +5.1), G6 and G7 MANUAL. Frame review found props changing between
  shots and incomplete actions, so G7 would not pass.
- The script is IMPLEMENTED and unit tested (`scripts/test_quality_gate.py`, 4 tests). The Earshot
  parser has run only against real output for the burger videos.
