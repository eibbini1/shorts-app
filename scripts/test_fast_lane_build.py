#!/usr/bin/env python3
"""Tests for the pure helpers in scripts/fast-lane-build.py."""
import importlib.util, json, tempfile, unittest
from pathlib import Path

spec = importlib.util.spec_from_file_location("flb", Path(__file__).with_name("fast-lane-build.py"))
flb = importlib.util.module_from_spec(spec)
spec.loader.exec_module(flb)


class FastLaneTests(unittest.TestCase):
    def test_plan_hook_then_cuts_then_reveal(self):
        durs, starts = flb.plan(9, 2.0, 3.0, 3.333)
        self.assertEqual(durs[0], 2.0)
        self.assertEqual(starts[1], 2.0)
        self.assertEqual(starts[8], 23.0)
        self.assertAlmostEqual(sum(durs), 26.333, places=3)

    def test_escape_keeps_drawtext_safe(self):
        out = flb.esc("it's 50%: ok")
        self.assertNotIn("'", out)
        self.assertIn("\\:", out)
        self.assertIn("\\%", out)

    def test_foley_requires_documentation_and_file(self):
        with tempfile.TemporaryDirectory() as d:
            sc = Path(d) / "s.json"
            sc.write_text(json.dumps({"audioPlan": {"foleySamples": {
                "room": {"file": "assets/foley/public-domain/ambient-kitchen.ogg", "license": "CC0",
                         "sourceUrl": "https://x", "recordedAction": "kitchen"},
                "bad": {"file": "assets/foley/public-domain/ambient-kitchen.ogg"}}}}))
            got = flb.foley(str(sc))
            self.assertEqual(list(got), ["room"])
            self.assertEqual(flb.foley(None), {})


class ZoomRegressionTests(unittest.TestCase):
    def test_script_never_uses_zoompan_which_froze_frames(self):
        src = Path(flb.__file__ if hasattr(flb, "__file__") and flb.__file__ else __file__).with_name("fast-lane-build.py").read_text()
        code = "\n".join(l for l in src.splitlines() if not l.strip().startswith("#"))
        self.assertNotIn("zoompan=", code)
        self.assertIn("eval=frame", code)


if __name__ == "__main__":
    unittest.main()
