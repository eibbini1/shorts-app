#!/usr/bin/env python3
"""Tests for scripts/clip-library-index.py (loaded by path because of the hyphen)."""
import importlib.util, json, tempfile, unittest
from pathlib import Path

spec = importlib.util.spec_from_file_location("idx", Path(__file__).with_name("clip-library-index.py"))
idx = importlib.util.module_from_spec(spec)
spec.loader.exec_module(idx)


class IndexTests(unittest.TestCase):
    def make(self, root, names):
        motion = Path(root) / "sess" / "motion"
        motion.mkdir(parents=True)
        for n in names:
            (motion / n).write_bytes(b"x")
        return motion

    def test_newest_file_picks_one_clip_per_shot(self):
        with tempfile.TemporaryDirectory() as d:
            m = self.make(d, ["shot-00-part-00-a.mp4", "shot-01-part-00-b.mp4"])
            old = m / "shot-00-part-00-old.mp4"
            old.write_bytes(b"x")
            import os
            os.utime(old, (1, 1))
            picks = idx.newest_per_shot(m)
            self.assertEqual(sorted(picks), [0, 1])
            self.assertEqual(picks[0][0].name, "shot-00-part-00-a.mp4")

    def test_takes_json_wins_over_files(self):
        with tempfile.TemporaryDirectory() as d:
            m = self.make(d, ["shot-00-part-00-a.mp4", "shot-00-part-00-chosen.mp4"])
            (m / "takes.json").write_text(json.dumps({"0": {"current": 1, "completed": {
                "1": {"segments": [{"clip": "motion/shot-00-part-00-chosen.mp4"}]}}}}))
            picks = idx.accepted_from_takes(m)
            self.assertEqual(picks[0][0].name, "shot-00-part-00-chosen.mp4")

    def test_missing_or_corrupt_takes_returns_empty(self):
        with tempfile.TemporaryDirectory() as d:
            m = self.make(d, [])
            self.assertEqual(idx.accepted_from_takes(m), {})
            (m / "takes.json").write_text("{not json")
            self.assertEqual(idx.accepted_from_takes(m), {})

    def test_empty_session_is_not_indexed(self):
        with tempfile.TemporaryDirectory() as d:
            self.make(d, [])
            self.assertIsNone(idx.index_session(Path(d) / "sess"))


if __name__ == "__main__":
    unittest.main()
