"""Guards the model geometry rules (LTX-2.3 card: width/height divisible by 32, frames 8k+1; two-stage
distilled pipeline needs 64; FLUX.2 Klein needs multiples of 16). See docs/MASTER_PROMPTS.md."""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import render_quality  # noqa: E402


class GeometryTest(unittest.TestCase):
    def test_sizes_fit_ltx_and_klein(self):
        for width, height in render_quality.known_sizes():
            for side in (width, height):
                self.assertEqual(side % 64, 0, f'{width}x{height}: {side} is not a multiple of 64')

    def test_default_frames_are_8k_plus_1(self):
        self.assertEqual((render_quality.FRAMES - 1) % 8, 0)

    def test_native_frames_are_8k_plus_1(self):
        for seconds in (1, 1.5, 2, 2.7, 3, 4, 5, 6):
            frames = render_quality.frames_for_seconds(seconds, native=True)
            self.assertEqual((frames - 1) % 8, 0, f'{seconds}s -> {frames}')
            self.assertGreaterEqual(frames, 25)
            self.assertLessEqual(frames, 145)


if __name__ == '__main__':
    unittest.main()
