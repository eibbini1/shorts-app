#!/usr/bin/env python3
"""Keep the local Gemma text model loaded for one draft and answer requests on stdin (JSON lines).

Why: `mlx_lm.generate` reloads 7.5 GB per call, and `mlx_lm.server` in this runtime fails every request with
"There is no Stream(gpu, 0) in current thread" (generation runs on a worker thread). This worker generates on its
main thread with the same chat template and sampler defaults as the `mlx_lm.generate` CLI.

Protocol: one JSON object per line in: {"system": str, "user": str, "max_tokens": int, "temp": float}
          one JSON object per line out: {"text": str} or {"error": str}. A first line {"ready": true} follows loading.
Run with the ltx-2-mlx venv python:  storage/tools/ltx-2-mlx/.venv/bin/python scripts/gemma_worker.py MODEL_DIR
"""
import json
import sys


def main():
    from mlx_lm import generate, load
    from mlx_lm.sample_utils import make_sampler

    model, tokenizer = load(sys.argv[1])
    print(json.dumps({'ready': True}), flush=True)
    for line in sys.stdin:
        if not line.strip():
            continue
        try:
            request = json.loads(line)
            messages = [{'role': 'system', 'content': request['system']}, {'role': 'user', 'content': request['user']}]
            prompt = tokenizer.apply_chat_template(messages, tokenize=False, add_generation_prompt=True)
            prompt = tokenizer.encode(prompt, add_special_tokens=False)
            text = generate(model, tokenizer, prompt, max_tokens=int(request.get('max_tokens', 1800)),
                            sampler=make_sampler(float(request.get('temp', 0.0))), verbose=False)
            print(json.dumps({'text': text}), flush=True)
        except Exception as error:  # report and keep serving; the caller falls back per request
            print(json.dumps({'error': f'{type(error).__name__}: {error}'}), flush=True)


if __name__ == '__main__':
    main()
