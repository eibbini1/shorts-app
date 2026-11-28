import importlib.util
import types
import unittest
from pathlib import Path

spec = importlib.util.spec_from_file_location('qg', Path(__file__).with_name('quality-gate.py'))
qg = importlib.util.module_from_spec(spec)
spec.loader.exec_module(qg)

SUMMARY = """[Parsed_ebur128_0 @ 0x1] Summary:

  Integrated loudness:
    I:         -20.7 LUFS
    Threshold: -31.0 LUFS

  Loudness range:
    LRA:        12.2 LU
"""


def args(**kw):
    base = dict(min_src_h=1920, min_out_h=1920, lufs_min=-23.0, lufs_max=-14.0, earshot_desc=None, sources=None)
    base.update(kw)
    return types.SimpleNamespace(**base)


class QualityGateTests(unittest.TestCase):
    def test_parse_ebur128_reads_final_summary(self):
        self.assertEqual(qg.parse_ebur128('I: -5.0 LUFS\n' + SUMMARY), (-20.7, 12.2))
        self.assertEqual(qg.parse_ebur128('no summary here'), (None, None))

    def test_low_resolution_sources_and_output_fail(self):
        info = {'width': 720, 'height': 1280, 'fps': 24.0, 'duration': 26.3}
        res = {r['gate'][:2]: r['status'] for r in qg.evaluate(info, [('a.mp4', {'width': 384, 'height': 640})], -20.7, 12.2, args())}
        self.assertEqual((res['G1'], res['G2'], res['G3'], res['G4']), ('FAIL', 'FAIL', 'PASS', 'PASS'))

    def test_hd_passes_and_manual_gates_never_pass(self):
        info = {'width': 1080, 'height': 1920, 'fps': 30.0, 'duration': 30.0}
        res = {r['gate'][:2]: r['status'] for r in qg.evaluate(info, [('b.mp4', {'width': 1080, 'height': 1920})], -16.0, 5.0, args())}
        self.assertEqual((res['G1'], res['G2'], res['G5'], res['G6'], res['G7']), ('PASS', 'PASS', 'MANUAL', 'MANUAL', 'MANUAL'))

    def test_missing_audio_and_unrecorded_clip_fail(self):
        info = {'width': 1080, 'height': 1920, 'fps': 30.0, 'duration': 30.0}
        res = {r['gate'][:2]: r['status'] for r in qg.evaluate(info, [], None, None, args(sources='x'), None, 'other.mp4', [Path('/t/clip.mp4')])}
        self.assertEqual((res['G4'], res['G6']), ('FAIL', 'FAIL'))


if __name__ == '__main__':
    unittest.main()
