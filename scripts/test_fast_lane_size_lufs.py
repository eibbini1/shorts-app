import importlib.util
import re
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).parent
spec = importlib.util.spec_from_file_location('flb', HERE / 'fast-lane-build.py')
flb = importlib.util.module_from_spec(spec)
spec.loader.exec_module(flb)


def run_cli(*extra):
    return subprocess.run([sys.executable, str(HERE / 'fast-lane-build.py'), '--clips', '/nonexistent', '--out', '/tmp/x.mp4', *extra],
                          capture_output=True, text=True)


class FastLaneSizeLufsTests(unittest.TestCase):
    def test_plan_gives_hook_mid_and_last_cut_starts(self):
        durs, starts = flb.plan(5, 2.0, 3.0, 4.0)
        self.assertEqual(durs, [2.0, 3.0, 3.0, 3.0, 4.0])
        self.assertEqual(starts, [0, 2.0, 5.0, 8.0, 11.0])

    def test_esc_protects_drawtext_specials(self):
        self.assertEqual(flb.esc("it's 50%: ok"), "it’s 50\\%\\: ok")

    def test_size_rejects_non_vertical_odd_and_malformed(self):
        for bad in ('1920x1080', '721x1281', 'abc', '1080'):
            self.assertNotEqual(run_cli('--size', bad).returncode, 0, bad)

    def test_size_1080x1920_is_not_the_complaint(self):
        r = run_cli('--size', '1080x1920')
        self.assertNotEqual(r.returncode, 0)  # the clips folder does not exist
        self.assertNotRegex(r.stderr + r.stdout, r'(?i)9:16|even|--size')

    def test_set_loudness_hits_the_target(self):
        with tempfile.TemporaryDirectory() as d:
            src = str(Path(d) / 't.mp4')
            subprocess.run(['ffmpeg', '-y', '-v', 'error', '-f', 'lavfi', '-i', 'color=c=black:s=64x64:d=6:r=24',
                            '-f', 'lavfi', '-i', 'sine=f=440:d=6', '-af', 'volume=0.05', '-shortest', '-c:v', 'libx264',
                            '-pix_fmt', 'yuv420p', '-c:a', 'aac', src], check=True)
            flb.set_loudness(src, -16.0)
            out = subprocess.run(['ffmpeg', '-hide_banner', '-nostats', '-i', src, '-vn', '-af', 'ebur128=peak=true', '-f', 'null', '-'],
                                 capture_output=True, text=True).stderr
            lufs = float(re.findall(r'I:\s+(-?[\d.]+) LUFS', out)[-1])
            self.assertAlmostEqual(lufs, -16.0, delta=1.5)


if __name__ == '__main__':
    unittest.main()
