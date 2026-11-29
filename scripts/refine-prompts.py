#!/usr/bin/env python3
"""Rewrite a scenario's shot prompts into the master format the local models were documented to read best.

FLUX.2 Klein (docs.bfl.ai prompting guide, checked 2026-11-16): no prompt upsampling, no negative prompts,
subject and action first, then setting, details, lighting (source, quality, direction, warmth), atmosphere,
and optional "Style:" / "Mood:" notes at the end.
LTX (docs.ltx.io prompting guide, checked 2026-11-16): one present-tense paragraph of about 4-8 sentences,
each with an action verb, camera movement described relative to the subject, one continuous take from a
first-frame image, and a sound line.

The refiner never invents food, actions or story. It keeps every positive sentence the writer gave, removes
negative clauses (which these models do not use as exclusions), and fills missing prompt details from the
scenario's explicit setting first, then the studio preset: set, lighting, lens, camera move and mood.
Run scripts/prompt-lint.py on the result.

  python3 scripts/refine-prompts.py SCENARIO.json [--studio luxury-kitchen] [--output OUT.json | --in-place]
"""
import argparse
import importlib.util
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('prompt_lint', ROOT / 'scripts/prompt-lint.py')
lint = importlib.util.module_from_spec(spec)
spec.loader.exec_module(lint)

NEG_CLAUSE = re.compile(r'(?:^|(?<=[.;,]))\s*(?:and\s+)?(?:no|not|without|never|avoid)\b[^.;,]*[.;,]?', re.I)
STATE_STOP_WORDS = {'held', 'fully', 'inside', 'outside', 'just', 'before', 'after', 'resting', 'rests',
                    'positioned', 'located', 'placed', 'with', 'the', 'and', 'from', 'over', 'under'}


def sentences(text):
    return [s.strip() for s in re.split(r'(?<=[.!?])\s+', text.strip()) if s.strip()]


def strip_negations(text):
    kept = []
    for sentence in sentences(text):
        cleaned = NEG_CLAUSE.sub(' ', sentence)
        cleaned = re.sub(r'\s+([,.;])', r'\1', re.sub(r'\s{2,}', ' ', cleaned)).strip(' ,;')
        if lint.words(cleaned) >= 3:
            kept.append(cleaned if cleaned.endswith(('.', '!', '?')) else cleaned + '.')
    return ' '.join(kept)


def lighting_parts(text):
    return [name for name, rx in lint.LIGHT_PARTS.items() if rx.search(text)]

def matches_start_state(prompt, state):
    terms = {word for word in re.findall(r'[a-z]{4,}', state.lower()) if word not in STATE_STOP_WORDS}
    if not terms:
        return True
    prompt_terms = set(re.findall(r'[a-z]{4,}', prompt.lower()))
    return len(terms & prompt_terms) >= min(2, len(terms))

def bounded_prompt(text, limit=1000):
    parts = sentences(text)
    while len(' '.join(parts)) > limit and len(parts) > 1:
        parts.pop()
    result = ' '.join(parts)
    if len(result) > limit:
        raise ValueError('The main shot sentence exceeds the schema limit; shorten it before refinement.')
    return result

CORRECTION_MARK = '\n\nAutomatic frame correction'
SOUND_SENTENCE = re.compile(r'\b(sound|sounds|audible|noise|noises|silence|silent|heard|hearing|crackling sound|whisper\w*)\b', re.I)


def refine_image(prompt, studio, requested_set=None, start_state=None):
    # Earlier automatic vision corrections are dropped: the planned prompt is refined, not the patch text.
    text = strip_negations(str(prompt).split(CORRECTION_MARK, 1)[0])
    # A still cannot contain sound: drop sentences about what is heard (lion test, 2026-11-29).
    text = ' '.join(x for x in sentences(text) if not SOUND_SENTENCE.search(x)) or text
    if start_state and not matches_start_state(text, start_state):
        state = start_state.rstrip('.!?')
        text = f'First frame: {state}.'
    extra = []
    setting = requested_set or studio.get('set', '')
    set_words = set(re.findall(r'[a-z]{5,}', setting.lower()))
    if set_words and sum(w in text.lower() for w in set_words) < min(3, len(set_words)):
        extra.append('The setting is ' + setting.rstrip('.')[0].lower() + setting.rstrip('.')[1:] + '.')
    requested_lighting = lighting_parts(requested_set or '')
    if len(set(lighting_parts(text) + requested_lighting)) < 2 and studio.get('lighting'):
        extra.append(studio['lighting'].rstrip('.') + '.')
    if not lint.LENS.search(text) and studio.get('camera'):
        extra.append(studio['camera'].rstrip('.') + '.')
    tail = []
    if studio.get('style') and 'Style:' not in text:
        tail.append(f"Style: {studio['style'].rstrip('.')}.")
    if studio.get('mood') and 'Mood:' not in text:
        tail.append(f"Mood: {studio['mood'].rstrip('.')}.")
    return bounded_prompt(' '.join([text] + extra + tail))


def drop_words(text, pattern):
    return re.sub(r'\s{2,}', ' ', pattern.sub('', text)).replace(' ,', ',').replace(' .', '.').strip()


def refine_motion(prompt, studio):
    """Apply Lightricks' image-to-video rules (gemma_i2v_system_prompt.txt): one camera behaviour, restrained and
    visual-only wording, no timestamps. Filler sentences are not added: LTX reads padding as content."""
    text = strip_negations(prompt)
    parts = []
    for sentence in sentences(text):
        if lint.NON_VISUAL.search(sentence) or lint.TIMESTAMP.search(sentence):
            continue  # taste/smell or 'for 2 seconds': nothing visible to animate
        if lint.HOLD.search(sentence) and lint.MOVE.search(sentence):
            # 'locked camera with a slow push in': keep the move, drop the contradiction.
            sentence = re.sub(r'\b(?:locked|static|fixed) camera with an? slow push[- ]in', 'the camera slowly pushes in', sentence, flags=re.I)
            sentence = re.sub(r'\b(?:locked|static|fixed) camera(?: with)?\s*', 'the camera with ', sentence, flags=re.I)
            sentence = sentence[0].upper() + sentence[1:]
        parts.append(drop_words(sentence, lint.DRAMATIC))
    text = ' '.join(p for p in parts if lint.words(p) >= 2)
    extra = []
    current = lambda: ' '.join([text] + extra)
    if not lint.CAMERA.search(current()) and not re.search(r'\bcamera\b', current(), re.I):
        # Lightricks: do not invent camera motion. The studio's own camera move counts as requested;
        # without one, say the camera holds still rather than leaving it unspecified.
        extra.append((studio.get('cameraMove') or 'The camera holds still').rstrip('.') + '.')
    if not lint.SEQUENCE.search(current()):
        extra.append('Then the movement settles into its visible end state.')
    if not re.search(r'continuous (?:take|motion)|one take', current(), re.I):
        extra.append('One continuous take.')
    return bounded_prompt(current())


FRAME_HINTS = (('oven', r'\b(?:in|inside|into|out of|from)\s+(?:the|a|an)\s+(?:\w+\s+)?oven(?!-safe\b)\b|\boven (?:door|rack|entrance)\b|\bopen (?:\w+ )?oven\b'),
               ('pan', r'\b(?:in|into) the (?:\w+ )?(?:skillet|pan|saucepan)\b|\b(?:stove|hob|sizzl\w*|sear\w*)\b'))


def pick_frame(shot, frames):
    """Kitchen plate for this shot: oven, pan or prep, from what the shot shows."""
    state = shot.get('sceneState') or {}
    text = ' '.join(str(shot.get(key, '')) for key in ('imagePrompt', 'motionPrompt')) + ' '
    text += ' '.join(str(state.get(key, '')) for key in ('before', 'action'))
    for name, pattern in FRAME_HINTS:
        if name in frames and re.search(pattern, text, re.I):
            return name
    return 'prep' if 'prep' in frames else None


def refine(data, studio):
    changes = []
    frames = studio.get('referenceFrames') or {}
    requested_set = (data.get('creativeBrief') or {}).get('set') or (data.get('storyArc') or {}).get('setting')
    for number, shot in enumerate(data['plan']['shots'], 1):
        inferred_frame = pick_frame(shot, frames) if frames else None
        if inferred_frame and shot.get('studioFrame') != inferred_frame:
            previous_frame = shot.get('studioFrame')
            shot['studioFrame'] = inferred_frame
            changes.append({'shot': number, 'field': 'studioFrame', 'before': previous_frame, 'after': inferred_frame})
        for key, fn in (('imagePrompt', refine_image), ('motionPrompt', refine_motion)):
            new = fn(shot[key], studio, requested_set, (shot.get('sceneState') or {}).get('before')) if key == 'imagePrompt' else fn(shot[key], studio)
            if new != shot[key]:
                changes.append({'shot': number, 'field': key, 'before': shot[key], 'after': new})
                shot[key] = new
    return changes


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument('scenario', type=Path)
    p.add_argument('--studio', help='data/studios/ID.json (default: the scenario\'s "studio" field)')
    out = p.add_mutually_exclusive_group()
    out.add_argument('--output', type=Path)
    out.add_argument('--in-place', action='store_true')
    args = p.parse_args()
    data = json.loads(args.scenario.read_text(encoding='utf-8-sig'))
    studio_id = args.studio or data.get('studio')
    studio = {}
    if studio_id:
        path = ROOT / 'data/studios' / f'{studio_id}.json'
        if not re.fullmatch(r'[a-z0-9-]+', studio_id) or not path.is_file():
            p.error(f'Unknown studio: {studio_id}')
        studio = json.loads(path.read_text())
        data['studio'] = studio_id
    before = lint.lint(str(args.scenario))
    changes = refine(data, studio)
    target = args.scenario if args.in_place else (args.output or args.scenario.with_name(
        args.scenario.name.replace('.local-scenario.json', '.refined.local-scenario.json')))
    data['promptRefinement'] = {'tool': 'scripts/refine-prompts.py', 'studio': studio_id,
                                'changedFields': len(changes),
                                'note': 'Negative clauses removed; missing setting comes from the scenario first, '
                                        'then studio details fill gaps. Food, actions and story are the writer\'s.'}
    target.write_text(json.dumps(data, indent=2, ensure_ascii=False) + '\n')
    after = lint.lint(str(target))
    print(f'Refined {len(changes)} prompt fields -> {target}')
    print(f"Prompt score {before['prompt_avg']} -> {after['prompt_avg']}; overall {before['overall']} -> {after['overall']}"
          f" (story {after['story']}: story notes are for the writer, not the refiner)")
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
