#!/usr/bin/env python3
"""Check a generated still against its shot before spending minutes on LTX motion.

The local vision model is a screening gate, not an editorial approval. A missing
model or ambiguous response fails closed and leaves the still available to fix.
"""
import argparse
import base64
import hashlib
import json
import re
import urllib.request
from datetime import datetime, timezone
from pathlib import Path


MODEL = 'qwen3-vl:4b'
PROMPT_VERSION = 17
URL = 'http://127.0.0.1:11434/api/chat'
# A still frame cannot show temperature, taste or smell. Such criteria (often copied from words like "warm cream")
# would fail every honest image, so they are skipped and listed in the report. Lighting and colour words
# ("warm window light", "warm tones") stay checkable and are not matched.
NON_VISUAL = re.compile(
    r'\b(?:warm|warmth|hot|cold|chilled|taste\w*|delicious|smell\w*|aroma\w*|fragran\w*)\b'
    r'(?!\s+(?:window\s+|golden\s+|ambient\s+)?(?:light|lighting|tone|tones|color|colour|colors|colours|glow|palette|hue|hues|white|orange|amber|pink|red))',
    re.I)

# Judgements a 4B vision model cannot make reliably from one still (lion test produced "Is the audience's reaction
# believable?", "Does the pixelation look convincing?"). Skipped like non-visual criteria and listed in the report.
SUBJECTIVE = re.compile(r'\b(?:believabl\w*|convincing\w*|realistic\w*|diverse|beautiful\w*|appeti[sz]ing|appealing|'
                        r'luxur\w*|high[- ]resolution|cgi|quality|fresh\w*|stunning|natural[- ]looking|looks? (?:good|right|real))\b', re.I)

# A picture cannot prove a place, maker or brand ("A Murano glassblower" was rejected as "not identified as Murano",
# 2026-11-29). Capitalised words after the first word are removed from the question; the visible noun stays.
def visual_only(item):
    words = str(item).split()
    kept = [w for i, w in enumerate(words) if i == 0 or not re.match(r"^[A-Z][a-z]+(?:'s)?[,.]?$", w) or w == 'I']
    text = ' '.join(kept)
    return text if len(text.split()) >= 2 else str(item)


UNCERTAIN_REASON = re.compile(
    r'\b(?:appears?\s+to\s+be|seems?\s+to\s+be|possibly|maybe|perhaps|could\s+be|might\s+be|'
    r'uncertain|unsure|cannot\s+(?:tell|identify)|hard\s+to\s+tell|not\s+clear)\b', re.I)
# One yes/no per question. The older {criticalMatches, missingOrWrong} format made qwen3-vl:4b echo the
# alternative it was asked to rule out ("true" plus "halved baked potato"), which the gate had to treat as
# unusable. A single answer plus a short visible reason was decisive on the same stills (2026-11-16).
SCHEMA = {
    'type': 'object',
    'properties': {
        'answer': {'type': 'string', 'enum': ['yes', 'no']},
        'reason': {'type': 'string', 'maxLength': 80},
    },
    'required': ['answer', 'reason'],
    'additionalProperties': False,
}


def release(model):
    """Unload the vision model early when a check stops before its last question."""
    import http.client
    try:
        connection = http.client.HTTPConnection('127.0.0.1', 11434, timeout=10)
        connection.request('POST', '/api/generate', json.dumps({'model': model, 'keep_alive': 0}),
                           {'Content-Type': 'application/json'})
        connection.getresponse().read()
        connection.close()
    except OSError:
        pass


def _normalize_keep_alive(value):
    if value is None or value == 0 or str(value).strip() == '0':
        return 0
    return str(value).strip()


def review(image, prompt, must_show=(), must_not_show=(), model=MODEL, cache_dir=None, questions=(),
           keep_alive_after=0):
    image = Path(image)
    raw_image = image.read_bytes()
    key = hashlib.sha256(raw_image + json.dumps([PROMPT_VERSION, prompt, list(must_show), list(must_not_show),
                                                list(questions), model],
                                                sort_keys=True).encode()).hexdigest()[:20]
    report_path = Path(cache_dir or image.parent) / f'vision-{key}.json'
    if report_path.is_file():
        saved = json.loads(report_path.read_text())
        if saved.get('status') != 'unavailable':
            return saved, report_path
    first_clause = prompt.split('.', 1)[0][:180]
    first_clause = re.sub(r'^(?:extreme )?(?:macro|wide|close-up) (?:view|shot) of ', '', first_clause,
                          flags=re.I)
    checks = ([('required', visual_only(item)) for item in must_show]
              + [('forbidden', visual_only(item)) for item in must_not_show]
              + [('direct', visual_only(item)) for item in questions])
    if not any(kind != 'forbidden' for kind, _ in checks):
        checks.insert(0, ('required', first_clause))
    # Skip criteria a still cannot answer, but never skip them all: keep the original list if nothing else remains.
    unjudgeable = lambda item: NON_VISUAL.search(item) or SUBJECTIVE.search(item)
    skipped = [item for _, item in checks if unjudgeable(item)]
    kept = [(kind, item) for kind, item in checks if not unjudgeable(item)]
    if kept:
        checks = kept
    else:
        skipped = []
    final_keep_alive = _normalize_keep_alive(keep_alive_after)
    image_b64 = base64.b64encode(raw_image).decode()
    outcomes = []
    diagnostics = []
    for kind, item in checks:
        question = (item[:300] if kind == 'direct' else
                    f'Does this image show {item[:180]}?' if kind == 'required' else
                    f'Is {item[:180]} visible in this image?')
        uncertainty_answer = 'yes' if kind == 'forbidden' else 'no'
        question += (f' Answer yes or no from what is visible; if uncertain, answer {uncertainty_answer}. '
                     'Use a factual reason of at most 10 words. Return only the JSON verdict; no analysis. /no_think')
        wanted = 'no' if kind == 'forbidden' else 'yes'
        last = (kind, item) == checks[-1]
        # Release the 3.4 GB vision model when requested (default 0 on standalone runs); multi-shot batches
        # pass a warm TTL (e.g. '2m') for intermediate stills and '0' on the final still before LTX motion.
        body = {'model': model, 'stream': False, 'think': False, 'format': SCHEMA,
                'keep_alive': final_keep_alive if last else '30s',
                # Qwen3-VL can spend its first tokens thinking even with
                # think=false. Leave enough room for the bounded JSON verdict.
                'options': {'temperature': 0, 'num_predict': 4096, 'num_ctx': 8192},
                'messages': [{'role': 'user', 'content': question, 'images': [image_b64]}]}
        request = urllib.request.Request(URL, data=json.dumps(body).encode(),
                                         headers={'Content-Type': 'application/json'})
        try:
            with urllib.request.urlopen(request, timeout=240) as response:
                result = json.load(response)
            raw = result.get('message', {}).get('content', '')
            diagnostics.append({'criterion': item, 'doneReason': result.get('done_reason'),
                                'generatedTokens': result.get('eval_count'),
                                'thinkingCharacters': len(result.get('message', {}).get('thinking', ''))})
            if not raw or result.get('done_reason') == 'length':
                raise ValueError('local vision model returned no complete verdict')
            answer = json.loads(raw)
            if answer.get('answer') not in ('yes', 'no') or not isinstance(answer.get('reason'), str):
                raise ValueError('local vision model returned an invalid verdict')
            outcomes.append({'criterion': item, 'kind': kind, 'expected': wanted, 'answer': answer})
            uncertain = bool(UNCERTAIN_REASON.search(answer['reason']))
            if answer['answer'] != wanted or uncertain:
                if final_keep_alive == 0:
                    release(model)
                verdict = {'criticalMatches': False,
                           'missingOrWrong': [
                               f"{item}: {'uncertain visual match: ' if uncertain else ''}{answer['reason'][:200]}".strip()
                           ]}
                status = 'review-required'
                break
        except (OSError, ValueError, json.JSONDecodeError) as error:
            verdict = {'criticalMatches': False, 'missingOrWrong': [str(error)]}
            status = 'unavailable'
            break
    else:
        verdict = {'criticalMatches': True, 'missingOrWrong': []}
        status = 'pass'
    report = {'checkedAt': datetime.now(timezone.utc).isoformat(), 'model': model,
              'image': str(image), 'imageSha256': hashlib.sha256(raw_image).hexdigest(),
              'status': status, 'verdict': verdict, 'checks': outcomes, 'skippedNotVisibleInAStill': skipped, 'diagnostics': diagnostics,
              'note': 'Local vision is a pre-motion screen; inspect the still and rendered motion yourself.'}
    report_path.parent.mkdir(parents=True, exist_ok=True)
    report_path.write_text(json.dumps(report, indent=2) + '\n')
    return report, report_path


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--image', required=True, type=Path)
    parser.add_argument('--prompt', required=True)
    parser.add_argument('--must-show', action='append', default=[])
    parser.add_argument('--must-not-show', action='append', default=[])
    parser.add_argument('--question', action='append', default=[], help='Short direct visual question for a reviewed shot')
    parser.add_argument('--model', default=MODEL)
    parser.add_argument('--cache-dir', type=Path)
    parser.add_argument('--keep-alive-after', default='0',
                        help="Ollama keep_alive TTL after the last question ('0' unloads immediately; e.g. '2m' keeps warm across a still batch)")
    args = parser.parse_args()
    report, path = review(args.image, args.prompt, args.must_show, args.must_not_show,
                          args.model, args.cache_dir, args.question, keep_alive_after=args.keep_alive_after)
    print(f"Still vision gate: {report['status']} | {path}")
    for issue in report['verdict']['missingOrWrong']:
        print('REVIEW:', issue)
    return 0 if report['status'] == 'pass' else 1


if __name__ == '__main__':
    raise SystemExit(main())
