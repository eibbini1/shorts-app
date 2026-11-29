#!/usr/bin/env python3
"""Measured quality gates for a finished short. Read-only: never edits media.

Usage:
  python3 scripts/quality-gate.py VIDEO [--clips DIR_OR_FILES...] [--sources FILE]
      [--earshot-desc "text"] [--min-out-h 1920] [--min-src-h 1920]
      [--lufs-min -23] [--lufs-max -14] [--json]

Each gate prints PASS, FAIL or MANUAL. MANUAL gates need a human or frame review and
are never counted as passed. Exit code 1 if any gate FAILs.
"""
import argparse
import json
import re
import subprocess
import sys
from pathlib import Path

EARSHOT = Path(__file__).resolve().parent.parent / 'storage/tools/earshot-venv/bin/earshot'
VIDEO_EXT = {'.mp4', '.mov', '.webm', '.mkv', '.m4v'}


def run(cmd):
    return subprocess.run(cmd, capture_output=True, text=True)


def probe(path):
    r = run(['ffprobe', '-v', 'error', '-select_streams', 'v:0', '-show_entries',
             'stream=width,height,r_frame_rate:format=duration', '-of', 'json', str(path)])
    if r.returncode != 0:
        raise RuntimeError(f'ffprobe failed for {path}: {r.stderr.strip()}')
    data = json.loads(r.stdout)
    stream = data['streams'][0]
    num, _, den = stream['r_frame_rate'].partition('/')
    fps = float(num) / float(den or 1)
    return {'width': int(stream['width']), 'height': int(stream['height']),
            'fps': round(fps, 2), 'duration': round(float(data['format']['duration']), 2)}


def parse_ebur128(text):
    """Return (integrated LUFS, LRA LU) from the final ebur128 summary, or (None, None)."""
    summary = text[text.rfind('Summary:'):] if 'Summary:' in text else ''
    i = re.search(r'\bI:\s+(-?\d+(?:\.\d+)?)\s+LUFS', summary)
    lra = re.search(r'\bLRA:\s+(-?\d+(?:\.\d+)?)\s+LU\b', summary)
    return (float(i.group(1)) if i else None, float(lra.group(1)) if lra else None)


def loudness(path):
    r = run(['ffmpeg', '-nostats', '-hide_banner', '-i', str(path), '-vn', '-af', 'ebur128', '-f', 'null', '-'])
    return parse_ebur128(r.stderr)


def earshot_match(path, description):
    if not EARSHOT.exists():
        return None
    r = run([str(EARSHOT), 'match', str(path), description])
    text = r.stdout + r.stderr
    z = re.search(r'z (\+?-?\d+(?:\.\d+)?)', text.split('->', 1)[-1]) if '->' in text else None
    return float(z.group(1)) if z else None


def collect_clips(items):
    files = []
    for item in items:
        p = Path(item)
        found = sorted(q for q in p.iterdir() if q.suffix.lower() in VIDEO_EXT) if p.is_dir() else [p]
        files.extend(q.resolve() for q in found)
    return files


def gate(name, status, detail):
    return {'gate': name, 'status': status, 'detail': detail}


def evaluate(video_info, clip_infos, lufs, lra, args, earshot_z=None, sources_text=None, clips=None):
    results = []
    if clip_infos:
        low = [f'{n}: {i["width"]}x{i["height"]}' for n, i in clip_infos if i['height'] < args.min_src_h]
        results.append(gate('G1 source clips >= %d px tall' % args.min_src_h,
                            'FAIL' if low else 'PASS',
                            ('%d of %d below: ' % (len(low), len(clip_infos)) + '; '.join(low[:4])) if low
                            else '%d clips ok' % len(clip_infos)))
    else:
        results.append(gate('G1 source clips', 'MANUAL', 'no --clips given'))
    h = video_info['height']
    results.append(gate('G2 output >= %d px tall' % args.min_out_h, 'PASS' if h >= args.min_out_h else 'FAIL',
                        f'{video_info["width"]}x{h} @ {video_info["fps"]} fps'))
    d = video_info['duration']
    results.append(gate('G3 duration 10-60 s', 'PASS' if 10 <= d <= 60 else 'FAIL', f'{d} s'))
    if lufs is None:
        results.append(gate('G4 loudness', 'FAIL', 'no audio or loudness not measurable'))
    else:
        ok = args.lufs_min <= lufs <= args.lufs_max
        results.append(gate('G4 loudness %g..%g LUFS' % (args.lufs_min, args.lufs_max),
                            'PASS' if ok else 'FAIL', f'{lufs} LUFS, LRA {lra} LU'))
    if args.earshot_desc:
        if earshot_z is None:
            results.append(gate('G5 audio fit (Earshot z >= 4)', 'MANUAL', 'Earshot unavailable or unparsable'))
        else:
            results.append(gate('G5 audio fit (Earshot z >= 4)', 'PASS' if earshot_z >= 4 else 'FAIL', f'z {earshot_z:+.1f}'))
    else:
        results.append(gate('G5 audio fit', 'MANUAL', 'no --earshot-desc given'))
    if args.sources:
        missing = [c.name for c in (clips or []) if c.name not in (sources_text or '')]
        results.append(gate('G6 licence record per clip', 'FAIL' if missing else 'PASS',
                            ('missing: ' + ', '.join(missing[:6])) if missing else 'all clips recorded'))
    else:
        results.append(gate('G6 licence record per clip', 'MANUAL', 'no --sources given'))
    results.append(gate('G7 story, continuity, pacing', 'MANUAL', 'review contact sheet frames; listen by ear'))
    return results


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('video')
    ap.add_argument('--clips', nargs='*', default=[])
    ap.add_argument('--sources')
    ap.add_argument('--earshot-desc')
    ap.add_argument('--min-out-h', type=int, default=1920)
    ap.add_argument('--min-src-h', type=int, default=1920)
    ap.add_argument('--lufs-min', type=float, default=-23.0)
    ap.add_argument('--lufs-max', type=float, default=-14.0)
    ap.add_argument('--json', action='store_true')
    args = ap.parse_args(argv)
    video_info = probe(args.video)
    clips = collect_clips(args.clips)
    clip_infos = [(c.name, probe(c)) for c in clips]
    lufs, lra = loudness(args.video)
    z = earshot_match(args.video, args.earshot_desc) if args.earshot_desc else None
    sources_text = Path(args.sources).read_text() if args.sources else None
    results = evaluate(video_info, clip_infos, lufs, lra, args, z, sources_text, clips)
    if args.json:
        print(json.dumps(results, indent=2))
    else:
        for r in results:
            print(f'{r["status"]:6} {r["gate"]} - {r["detail"]}')
    return 1 if any(r['status'] == 'FAIL' for r in results) else 0


if __name__ == '__main__':
    sys.exit(main())
