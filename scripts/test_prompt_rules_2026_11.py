"""Rules added 2026-11-29 from Lightricks' gemma_i2v_system_prompt.txt (shipped in storage/tools/ltx-2-mlx) and
BFL's FLUX.2 klein guide: linter checks, the FLUX model prompt after vision corrections, and the repair line."""
import importlib.util
import sys
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))


def load(name, file):
    spec = importlib.util.spec_from_file_location(name, HERE / file)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


lint = load('prompt_lint', 'prompt-lint.py')
from flux_prompt import model_prompt  # noqa: E402

GOOD = ('The silver spoon is pressing down onto the caramel crust. As the spoon presses, the sugar shell is cracking '
        'into thin glassy shards, then the spoon is sinking into the soft cream beneath. Small flakes of caramel are '
        'sliding off the edge. The camera holds still in a tight macro close-up while the warm side light glints '
        'on the broken shards.')
STILL = ('A thick slice of creme brulee cheesecake on a matte black ceramic plate, its amber caramelised sugar crust '
         'glossy and unbroken, a silver spoon resting at the edge. 100mm macro lens at f/2.8, warm softbox from the left.')


def notes(prompt, secs=3, still=''):
    return ' '.join(lint.score_motion(prompt, secs, still)[1])


class MotionRules(unittest.TestCase):
    def test_good_prompt_has_no_new_rule_notes(self):
        text = notes(GOOD, 3, STILL)
        for marker in ('present-progressive', 'holds still and moves', 'dramatic', 'non-visual', 'timestamps',
                       'repeats'):
            self.assertNotIn(marker, text)

    def test_simple_present_is_flagged(self):
        self.assertIn('present-progressive', notes('The knife presses into the crust as it cracks.'))

    def test_locked_camera_with_push_in_is_flagged(self):
        self.assertIn('holds still and moves', notes('Locked camera with a slow push in. The knife is pressing.'))

    def test_dramatic_non_visual_and_timestamps(self):
        text = notes('An epic shot. The delicious burger is turning for 2 seconds as cheese is melting.')
        self.assertIn('dramatic', text)
        self.assertIn('non-visual', text)
        self.assertIn('timestamps', text)

    def test_restating_the_still_is_flagged(self):
        restated = ('A thick slice of creme brulee cheesecake on a matte black ceramic plate, amber caramelised sugar '
                    'crust glossy, silver spoon resting, as the spoon is pressing.')
        self.assertIn('repeats', notes(restated, 3, STILL))


class ImageRules(unittest.TestCase):
    def test_do_not_wording_is_flagged(self):
        _, found = lint.score_image('Macro of a burger crust; do not substitute the mistaken object.', ['burger'])
        self.assertTrue(any('do not' in n for n in found))


class ModelPrompt(unittest.TestCase):
    BASE = 'Macro close-up of a garlic crust on a toasted bun, warm light from the left.'

    def test_plain_prompt_unchanged(self):
        self.assertEqual(model_prompt(self.BASE), self.BASE)

    def test_new_correction_moves_to_front(self):
        stored = self.BASE + '\n\nAutomatic frame correction 2: the burger is unmistakable and fills most of the frame.'
        self.assertEqual(model_prompt(stored),
                         'The burger is unmistakable and fills most of the frame. ' + self.BASE)

    def test_old_corrections_are_dropped(self):
        stored = (self.BASE + '\n\nAutomatic frame correction 2: the subject is X. Clearly show Y. The previous image '
                  'was rejected because Z. do not substitute.\n\nAutomatic frame correction 2: the subject is X.')
        self.assertEqual(model_prompt(stored), self.BASE)


class RepairLine(unittest.TestCase):
    def test_repair_replaces_and_stays_positive(self):
        render = load('render_any_local', 'render-any-local.py')
        once = render.repair_still_prompt('Base prompt.', 'Smoky Burger', 'a garlic crust', 'No bun visible', 2)
        twice = render.repair_still_prompt(once, 'Smoky Burger', 'a garlic crust', 'Still wrong', 3)
        self.assertEqual(twice.count('Automatic frame correction'), 1)
        self.assertTrue(twice.startswith('Base prompt.'))
        self.assertNotRegex(twice.lower(), r'\b(do not|rejected|no bun|still wrong)\b')
        self.assertIn('clearly showing a garlic crust', twice)




class LionFindings(unittest.TestCase):
    def test_refine_image_drops_sound_sentences(self):
        refine = load('refine_prompts', 'refine-prompts.py')
        out = refine.refine_image('A lion is pixelating in a cinema aisle under blue screen light from the left. '
                                  'The digitized crackling sound is prominent. 85mm lens.', {})
        self.assertNotIn('sound', out.lower())
        self.assertIn('pixelating', out)

    def test_vision_gate_skips_subjective_checks(self):
        vision = load('check_still_vision', 'check-still-vision.py')
        for text in ("Is the audience's reaction believable?", 'Does the pixelation effect look convincing?',
                     'Is the lion realistic?'):
            self.assertTrue(vision.SUBJECTIVE.search(text), text)
        self.assertIsNone(vision.SUBJECTIVE.search('Is the lion standing in the aisle?'))




class StoryRepeat(unittest.TestCase):
    def test_repeated_action_across_shots_is_flagged(self):
        same = 'The lion dissolves into digital static while the headset glitches and the crowd ducks. The camera holds still.'
        plan = {'payoff': 'x', 'shots': [{'narration': 'Why?', 'imagePrompt': 'a', 'motionPrompt': same, 'seconds': 3},
                                         {'narration': 'Then', 'imagePrompt': 'b', 'motionPrompt': same, 'seconds': 3}]}
        _, found = lint.story_score(plan, '', 'voiced', food=False)
        self.assertTrue(any('repeat the same action' in n for n in found))




class VisualOnlyChecks(unittest.TestCase):
    def test_place_names_are_removed_from_checks(self):
        vision = load('check_still_vision_v17', 'check-still-vision.py')
        self.assertEqual(vision.visual_only('A Murano glassblower'), 'A glassblower')
        self.assertEqual(vision.visual_only('Is the VR headset visible?'), 'Is the VR headset visible?')
        self.assertEqual(vision.visual_only('A mantis shrimp'), 'A mantis shrimp')


if __name__ == '__main__':
    unittest.main()
