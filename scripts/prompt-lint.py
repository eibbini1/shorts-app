#!/usr/bin/env python3
"""Prompt + story scorer for local scenarios (CPU only, no model calls).

Checks each shot's imagePrompt against FLUX.2 Klein guidance (docs.bfl.ai) and each motionPrompt against
LTX-2.3 guidance (ltx.io prompt guide), then scores the story as one piece (hook -> build -> payoff, continuity).
Official-guide checks are marked [G]; checks that are my own heuristics are marked [H] and are weaker evidence.

Usage: scripts/prompt-lint.py drafts/generated/A.local-scenario.json [B.json ...] [--json] [--min=90]
--min=N prints PASS/FAIL per file and exits 1 if any film scores under N (the render gate).
--min-prompts=N gates only on the guide-based image/motion prompt score (used by make-local-video.sh).
"""
import json, os, re, sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
import still_lessons
from look_profiles import LOOKS, default_studio_for, is_food_text, min_prompt_score_for, scenario_look

NEG = re.compile(r"\b(no|not|without|never)\s+(faces?|text|logos?|people|labels?|watermarks?)\b", re.I)
ANY_NEG = re.compile(r"(?:^|[.,;:]\s*)(?:no|not|without|never|avoid)\b", re.I)
# FLUX.2 Klein guide (docs.bfl.ai, checked 2026-11-16): lighting is "the most important element";
# name source, quality, direction and temperature. Two of the four is the minimum here.
LIGHT_PARTS = {
    "source": re.compile(r"\b(window|daylight|sun\w*|lamp|candle\w*|oven light|natural light|ambient|practical|neon|street ?lights?|lamplight|moon\w*|headlights?|spotlights?|projector|screen light|softbox|key light|firelight|lantern)\b", re.I),
    "quality": re.compile(r"\b(soft|hard|harsh|diffused|direct|gentle|low[- ]key)\b", re.I),
    "direction": re.compile(r"\b(side|back\w*|overhead|rim|top[- ]?light|from (?:the )?(?:left|right|behind|above))\b", re.I),
    "temperature": re.compile(r"\b(warm|cool|golden|amber|blue|tungsten)\b", re.I),
}
QUALITY_TAGS = re.compile(r"\b(8k|4k|masterpiece|ultra[- ]detailed|trending on|best quality)\b", re.I)
CAMERA = re.compile(r"\b(camera locked|camera holds? still|holds still|static camera|tripod|dolly|camera pans?|camera follows?|pans? (?:left|right|up|down|across)|camera tilts?|tracking|handheld|push(?:es)?[- ]in|pull(?:s)? back|zoom|orbit|camera circles)\b", re.I)
CHAOS = re.compile(r"\b(splash(es|ing)?|explod\w+|shatter\w*|crash\w*|tumbl\w+|flies|flying|spray\w*|burst\w*)\b", re.I)
READ_TEXT = re.compile(r"\b(sign|logo|label|caption|lettering|written|words)\b", re.I)
LIGHT = re.compile(r"\b(key light|rim light|backlit|side light|window light|soft light|warm light|diffused|golden)\b", re.I)
LENS = re.compile(r"\b(\d{2,3}mm|f/\d|macro|shallow depth|bokeh)\b", re.I)
SEQUENCE = re.compile(r"\b(then|as|until|while|before|after)\b", re.I)
PRESENT = re.compile(r"\b\w+(s|es)\b")  # crude present-tense signal
# LTX image-to-video enhancer rules (Lightricks, gemma_i2v_system_prompt.txt shipped in storage/tools/ltx-2-mlx):
# present-progressive verbs, restrained language, visual only, no timestamps or cuts, describe only changes.
PROGRESSIVE = re.compile(r"\b(?:is|are)\s+(?:\w+ly\s+)?\w+ing\b", re.I)
HOLD = re.compile(r"\b(camera (?:is )?(?:locked|holds? still|stays? still|static)|locked camera|static (?:camera|frame|shot)|fixed (?:camera|view)|tripod)\b", re.I)
MOVE = re.compile(r"\b(push(?:es|ing)?[- ]in|pushes|pull(?:s|ing)? back|dolly|pans?|panning|tracks?|tracking|tilts?|tilting|orbit\w*|circles?|circling|zoom\w*|rotat\w+)\b", re.I)
DRAMATIC = re.compile(r"\b(epic|dramatic\w*|stunning|breathtaking|mouth-?watering|insanely|incredibl\w+|amazing|spectacular|explosive|mesmeriz\w+|ultimate)\b", re.I)
NON_VISUAL = re.compile(r"\b(aroma\w*|smell\w*|scent\w*|fragran\w+|tast\w+|savou?r\w*|delicious|tasty|flavou?r\w*)\b", re.I)
TIMESTAMP = re.compile(r"\b\d+(?:\.\d+)?\s*(?:-|to)?\s*\d*\s*(?:s|sec|secs|seconds)\b|\[\d|\b\d{1,2}:\d{2}\b", re.I)
OPENER = re.compile(r"^\s*(?:the (?:scene|video|clip|shot) (?:opens|starts|begins))", re.I)
STOP = set("with from into onto over under that this then while until after before their there where which when "
           "slow slowly close camera frame shot view light".split())


def words(t):
    return len(re.findall(r"[A-Za-z0-9'-]+", t))


def score_image(p, subject_hint, food=True):
    c, notes = 100, []
    n = words(p)
    if n < 30:
        c -= 25; notes.append(f"[G] only {n} words; detailed shots work best at 80-300")
    elif n < 80:
        c -= 8; notes.append(f"[G] {n} words is OK for production; 80+ suits detailed food shots")
    if n > 300:
        c -= 10; notes.append("[G] over 300 words")
    first = p[:140].lower()
    if subject_hint and not any(w in first for w in subject_hint):
        c -= 15; notes.append("[G] the main subject is not in the first ~25 words (earlier words weigh more)")
    if NEG.search(p):
        c -= 10; notes.append("[G] negation ('no faces/text/logos'): describe what you want instead, e.g. 'hands only, clean surface'")
    if re.search(r"\b(do not|don't|avoid|never)\b", p, re.I):
        c -= 10; notes.append("[G] 'do not/avoid' wording: Klein has no negative prompts; say what should be visible")
    if re.search(r"^\s*[{\[]", p) or re.search(r"#[0-9a-f]{6}\b", p, re.I):
        c -= 5; notes.append("[G] JSON prompts and hex colours are documented for FLUX.2 pro/max, not klein; write prose")
    if QUALITY_TAGS.search(p):
        c -= 10; notes.append("[G] quality tags (8k, masterpiece) add nothing; describe light and texture")
    if p.count(",") > n * 0.22:
        c -= 10; notes.append("[G] reads like a keyword list; write flowing prose")
    lit = [name for name, rx in LIGHT_PARTS.items() if rx.search(p)]
    if len(lit) < 2:
        c -= 10; notes.append(f"[G] lighting names only {lit or 'nothing'}; give source, quality, direction and warmth (e.g. 'soft warm window light from the left')")
    if not LENS.search(p):
        c -= 6; notes.append("[G] no camera/depth-of-field cue")
    if food and not re.search(r"\b(macro|close|fill(?:s|ing) most of the frame)\b", p, re.I):
        c -= 6; notes.append("[H] food is not close: say the food is close and fills most of the frame")
    return max(c, 0), notes


def restated(motion, image):
    """Content words of the still prompt that the motion prompt repeats (Lightricks: describe only changes)."""
    def content(t):
        return {w for w in re.findall(r"[a-z]{5,}", t.lower()) if w not in STOP}
    return sorted(content(motion) & content(image))


def score_motion(p, secs, image_prompt='', food=True):
    c, notes = 100, []
    n = words(p)
    need = max(int(secs * 8), 25)
    if n < need:
        c -= 20; notes.append(f"[G/H] {n} words for a {secs}s clip; guide says short prompts make the action rush (my target ~{need}+)")
    if not SEQUENCE.search(p):
        c -= 12; notes.append("[G] no start-to-finish sequence (then / as / until)")
    cams = {m.group(0).lower() for m in CAMERA.finditer(p)}
    if not cams:
        c -= 12; notes.append("[G] no camera instruction")
    elif len(cams) > 2:
        c -= 10; notes.append("[G] several camera behaviours; keep one")
    if CHAOS.search(p):
        c -= 15; notes.append("[G] chaotic physics words (splash/burst): risk of artifacts; prefer ribbon/pour/drip")
    if READ_TEXT.search(p):
        c -= 10; notes.append("[G] readable text/logo wording is unreliable")
    if food and not re.search(r"\b(push(?:es)?[- ]in|zoom|close)\b", p, re.I):
        c -= 6; notes.append("[H] motion is not close on the food: add a slow push in, or a close fixed view")
    if p.count("\n") or p.count(";") > 2:
        c -= 5; notes.append("[G] write one flowing paragraph")
    # LTX guide (docs.ltx.io, checked 2026-11-16): a single shot is about 4-8 present-tense sentences, each with
    # a verb that does something; from a first-frame image prefer one continuous take.
    sentences = [x for x in re.split(r"(?<=[.!?])\s+", p.strip()) if words(x) >= 3]
    if not 3 <= len(sentences) <= 8:
        c -= 6; notes.append(f"[G] {len(sentences)} sentences; LTX suggests about 4-8 for one shot")
    if re.search(r"\b(cut(?:s)? to|hard cut|new angle|switches to)\b", p, re.I):
        c -= 8; notes.append("[G] a cut inside an image-to-video shot; prefer one continuous take")
    if ANY_NEG.search(p):
        c -= 4; notes.append("[H] negations in motion ('No extra fingers'); state the wanted result instead")
    if not PROGRESSIVE.search(p):
        c -= 6; notes.append("[G] no present-progressive verbs; LTX's enhancer writes 'the knife is pressing', 'steam is rising'")
    if HOLD.search(p) and MOVE.search(p):
        c -= 8; notes.append("[G] the camera both holds still and moves; pick one ('the camera holds still' or one slow move)")
    if DRAMATIC.search(p):
        c -= 6; notes.append(f"[G] dramatic wording ({DRAMATIC.search(p).group(0)}); LTX asks for mild, physical description")
    if NON_VISUAL.search(p):
        c -= 6; notes.append(f"[G] non-visual words ({NON_VISUAL.search(p).group(0)}); describe only what is seen")
    if TIMESTAMP.search(p):
        c -= 8; notes.append("[G] timestamps or seconds inside the prompt; clip length comes from the frame count")
    if OPENER.search(p):
        c -= 4; notes.append("[G] starts with 'The scene opens...'; start with the action")
    if image_prompt:
        again = restated(p, image_prompt)
        if len(again) > 6:
            c -= 8; notes.append(f"[G] repeats {len(again)} words from the still ({', '.join(again[:6])}...); describe only what changes")
    return max(c, 0), notes


def story_score(plan, style, mode="voiced", food=True):
    shots = plan['shots']
    c, notes = 100, []
    narr = [s['narration'] for s in shots]
    asmr = mode == 'asmr'
    if asmr:
        if re.search(r'sits? still|hangs? still', shots[0]['motionPrompt'], re.I):
            c -= 10; notes.append('[R] sound-led film: shot 1 must move from the first frame (references start mid-action); drop "sits still, then"')
    elif not re.search(r"\?|yet|but|\bhow\b|\bwhy\b", narr[0], re.I):
        c -= 10; notes.append("[H] hook has no contrast/question: add 'yet' or a question to line 1")
    end = plan.get('payoff', '')
    last = shots[-1]['motionPrompt'].lower()
    common = {w for w in re.findall(r"[a-z]{4,}", end.lower())} & set(re.findall(r"[a-z]{4,}", last))
    if len(common) < 2:
        c -= 15; notes.append("[H] last motion shot barely matches the promised ending")
    # continuity: nouns shared by all image prompts
    sets = [set(re.findall(r"[a-z]{5,}", s['imagePrompt'].lower())) for s in shots]
    shared = set.intersection(*sets) if sets else set()
    if len(shared) < 8:
        c -= 15; notes.append(f"[H] only {len(shared)} shared descriptor words across shots; repeat set/prop/lighting words for continuity")
    if food and len(shots) >= 4 and not any(re.search(r'top-down|overhead|straight down|flat lay|looking down', s['imagePrompt'], re.I) for s in shots):
        c -= 10; notes.append('[H] no top-down shot: recipe films need at least one overhead view of the food')
    first = set(re.findall(r'[a-z]{4,}', (shots[0]['imagePrompt'] + ' ' + shots[0]['motionPrompt']).lower()))
    if food and not asmr and len({w for w in re.findall(r'[a-z]{4,}', end.lower())} & first) < 2:
        c -= 10; notes.append('[H] shot 1 does not show the finished dish: open on the payoff as the hook')
    if len(shots) < 4 and sum(s['seconds'] for s in shots) >= 12:
        c -= 8; notes.append('[H] fewer than 4 shots in 12+ s: cuts every ~3 s hold attention better than 5 s shots')
    # Each shot must move the story on: a 4B planner once put the whole lion story in shot 1 and repeated the
    # dissolve in shots 2 and 3, which the per-shot scores could not see (2026-11-29).
    def motion_words(t):
        return {w for w in re.findall(r"[a-z]{5,}", t.lower()) if w not in STOP}
    repeats = []
    for i in range(len(shots)):
        for j in range(i + 1, len(shots)):
            a, b = motion_words(shots[i]['motionPrompt']), motion_words(shots[j]['motionPrompt'])
            if a and b and len(a & b) / len(a | b) > 0.35:  # lion: collapsed plan 0.44, good plan <= 0.15
                repeats.append(f'{i + 1}-{j + 1}')
    if repeats:
        c -= 12 * len(repeats); notes.append(f"[H] shots {', '.join(repeats)} repeat the same action; each shot needs its own new physical change")
    ends = [w for w in re.findall(r"[a-z]{4,}", narr[-1].lower())]
    # [R] = learned from the owner's reference Shorts (FnQTdwVznEs fixed-view build; zkfsqqcFN08 fast top-down assembly)
    avg = sum(s['seconds'] for s in shots) / len(shots)
    if avg > 4:
        c -= 10; notes.append(f'[R] shots average {avg:.1f} s: references cut every 1.5-4 s; split long shots')
    noact = [i + 1 for i, s in enumerate(shots) if not re.search(r'\b(hands?|fingers?|chopsticks|fork|spoon|tongs|spatula|skewer)\b', s['motionPrompt'], re.I)]
    if food and noact:
        c -= 8; notes.append(f'[R] shots {noact} show no hand or utensil acting on the food: every shot needs one visible action')
    far = [i + 1 for i, s in enumerate(shots) if not re.search(r'\b(macro|close|fill(?:s|ing) most of the frame)\b', s['imagePrompt'], re.I)]
    if food and far:
        c -= 8; notes.append(f'[R] shots {far} are not framed close: the food must fill most of the frame in every shot')
    if food and not re.search(r'toward the camera|lifts?|slides?|pours?|stretch|twirl|breaks? open|cut', shots[-1]['motionPrompt'], re.I):
        c -= 8; notes.append('[R] final shot has no reveal action (lift toward camera, cut open, pour, stretch)')
    if not asmr and not any(k in narr[-1].lower() for k in ("save", "follow", "try", "next", "tonight", "?")):
        c -= 5; notes.append("[H] final line has no save/follow/try call to action")
    return max(c, 0), notes


def lesson_notes(image_prompt):
    """Advice from earlier vision rejections and passing stills of the same shot type; does not change scores."""
    found = still_lessons.lessons_for(image_prompt)
    notes = [f"[L] a {found['shotType']} still was rejected before: {reason[:140]}" for reason in found['rejected']]
    if found['recipe']:
        notes.append(f"[L] a {found['shotType']} still passed with: {found['recipe'][:140]}")
    return notes


def lint(path):
    d = json.load(open(path))
    plan = d['plan']
    title = plan.get('title', Path(path).stem)
    subj = [w for w in re.findall(r"[a-z]{3,}", title.lower()) if w not in ('and', 'the', 'with')]
    rows, total = [], []
    # Food-film [R]/[H] rules apply to food looks; without a look, only when the topic itself is food
    # (a lion scene mentioning one drink is not a food film).
    look = scenario_look(d)
    food = bool(LOOKS[look]['foodDomain']) if look and look != 'custom' else is_food_text(d.get('topic', ''))
    for i, s in enumerate(plan['shots'], 1):
        ic, inotes = score_image(s['imagePrompt'], subj, food)
        mc, mnotes = score_motion(s['motionPrompt'], s['seconds'], s.get('imagePrompt', ''), food)
        rows.append(dict(shot=i, image=ic, motion=mc, notes=inotes + mnotes + lesson_notes(s['imagePrompt'])))
        total += [ic, mc]
    sc, snotes = story_score(plan, d.get('style', ''), d.get('settings', {}).get('presentationMode', 'voiced'), food)
    avg = sum(total) / len(total)
    return dict(file=Path(path).name, title=title, prompt_avg=round(avg), story=sc, overall=round(0.7 * avg + 0.3 * sc), shots=rows, story_notes=snotes)


if __name__ == '__main__':
    args = [a for a in sys.argv[1:] if not a.startswith('--')]
    if not args:
        sys.exit(__doc__)
    results = [lint(a) for a in args]
    if '--json' in sys.argv:
        print(json.dumps(results, indent=2)); sys.exit()
    mins = [int(a.split('=')[1]) for a in sys.argv if a.startswith('--min=')]
    gate = mins[0] if mins else None
    prompt_mins = [a.split('=', 1)[1].strip() for a in sys.argv if a.startswith('--min-prompts=')]
    prompt_gate_raw = prompt_mins[0] if prompt_mins else None
    prompt_failed = False
    for path, r in zip(args, results):
        print(f"\n== {r['file']}  overall {r['overall']}  (prompts {r['prompt_avg']}, story {r['story']})")
        for s in r['shots']:
            print(f"  shot {s['shot']}: image {s['image']}  motion {s['motion']}")
            for n in s['notes'][:4]:
                print(f"     - {n}")
        for n in r['story_notes']:
            print(f"  story: {n}")
        if gate is not None:
            print(f"  GATE {'PASS' if r['overall'] >= gate else 'FAIL'}: {r['overall']} vs minimum {gate}" + ('' if r['overall'] >= gate else ' -> fix the lines above, then rerun'))
        if prompt_gate_raw is not None:
            scenario_data = json.loads(Path(path).read_text(encoding='utf-8-sig'))
            if prompt_gate_raw.lower() == 'auto':
                prompt_gate = min_prompt_score_for(scenario_data, env_override='auto', look=os.environ.get('SHORTS_LOOK'))
            else:
                prompt_gate = int(prompt_gate_raw)
            studio = default_studio_for(scenario_data, look=os.environ.get('SHORTS_LOOK')) or 'luxury-kitchen'
            ok = r['prompt_avg'] >= prompt_gate
            if not ok:
                prompt_failed = True
            print(f"  PROMPT GATE {'PASS' if ok else 'FAIL'}: {r['prompt_avg']} vs minimum {prompt_gate}" +
                  ('' if ok else f' -> run scripts/refine-prompts.py SCENARIO --studio {studio} --in-place, then fix what is left'))
    if gate is not None and any(r['overall'] < gate for r in results):
        sys.exit(1)
    if prompt_failed:
        sys.exit(1)
