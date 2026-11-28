"""The live Python LTX command must match the golden fixture that the TypeScript engine is also tested against."""
import importlib.util
import json
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
spec = importlib.util.spec_from_file_location('render_any_local', ROOT / 'scripts/render-any-local.py')
render = importlib.util.module_from_spec(spec)
spec.loader.exec_module(render)
GOLDEN = json.loads((ROOT / 'data/test-fixtures/ltx-command-golden.json').read_text())


class LtxCommandParity(unittest.TestCase):
    def test_matches_golden(self):
        for case in GOLDEN['cases']:
            with self.subTest(case['name']):
                args = render.ltx_args(GOLDEN['model'], GOLDEN['gemma'], case['seed'], case['first'], case['last'],
                                       case['prompt'], case['width'], case['height'], case['frames'], case['fps'], GOLDEN['output'])
                self.assertEqual([str(a) for a in args], case['args'])


if __name__ == '__main__':
    unittest.main()
