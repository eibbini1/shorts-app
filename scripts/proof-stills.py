#!/usr/bin/env python3
"""Render each scenario's shot-1 first frame with local FLUX.2 Klein and run the still vision gate on it.

Same seed and size for every scenario, so old and new planner output can be compared on real pictures.
Sequential on purpose (one GPU model at a time on a 16 GB Mac).

  python3 scripts/proof-stills.py OUT_DIR SCENARIO.json [SCENARIO.json ...] [--seed 1201] [--size 384x640]
Writes OUT_DIR/<scenario>-shot1.png and OUT_DIR/results.json; prints one line per scenario.
"""
import argparse
import json
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('out', type=Path)
    p.add_argument('scenarios', nargs='+', type=Path)
    p.add_argument('--seed', type=int, default=1201)
    p.add_argument('--size', default='384x640')
    a = p.parse_args()
    width, height = (int(v) for v in a.size.split('x'))
    a.out.mkdir(parents=True, exist_ok=True)
    results = []
    for scenario in a.scenarios:
        shot = json.loads(scenario.read_text(encoding='utf-8-sig'))['plan']['shots'][0]
        image = a.out / f'{scenario.name.split(".")[0]}-shot1.png'
        t = time.monotonic()
        if not image.is_file():
            subprocess.run([sys.executable, str(ROOT / 'scripts/create-flux-image.py'), '--prompt', shot['imagePrompt'],
                            '--seed', str(a.seed), '--width', str(width), '--height', str(height), '--output', str(image)],
                           cwd=ROOT, check=True, stdout=subprocess.DEVNULL)
        flux_s = round(time.monotonic() - t)
        checks = shot.get('visualChecks') or {}
        command = [sys.executable, str(ROOT / 'scripts/check-still-vision.py'), '--image', str(image),
                   '--prompt', shot['imagePrompt'], '--cache-dir', str(a.out / 'vision-cache'), '--keep-alive-after', '0']
        for key, flag in (('mustShow', '--must-show'), ('mustNotShow', '--must-not-show'), ('questions', '--question')):
            for value in checks.get(key, []):
                command += [flag, value]
        t = time.monotonic()
        review = subprocess.run(command, cwd=ROOT, capture_output=True, text=True)
        tail = ' '.join((review.stdout + review.stderr).split())[-300:]
        row = {'scenario': scenario.name, 'image': str(image), 'fluxSeconds': flux_s,
               'visionSeconds': round(time.monotonic() - t), 'passed': review.returncode == 0, 'detail': tail}
        results.append(row)
        print(f"{scenario.name}: {'PASS' if row['passed'] else 'REJECT'} (flux {flux_s}s, vision {row['visionSeconds']}s) {tail[-160:]}",
              flush=True)
    (a.out / 'results.json').write_text(json.dumps(results, indent=2) + '\n')
    passed = sum(r['passed'] for r in results)
    print(f'{passed}/{len(results)} first frames passed the vision gate on the first try')


if __name__ == '__main__':
    main()
