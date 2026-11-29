# Master prompts for the local models

Checked 2026-11-16 against the vendors' own guides. Re-check when a model is upgraded; these rules are what
`scripts/refine-prompts.py` writes and `scripts/prompt-lint.py` scores (`[G]` = from a guide, `[H]` = our heuristic).

## Stills: FLUX.2 Klein 4B (MFLUX)

Source: Black Forest Labs, [FLUX.2 klein prompting guide](https://docs.bfl.ai/guides/prompting_guide_flux2_klein).

- Klein does **no prompt upsampling**: what you write is what you get.
- Write **prose, not tags**, in this order: subject and action → setting → details → lighting → atmosphere.
  Earlier words weigh more, so the food and the hand's action come first.
- 30-80 words for most production stills; 80-300 for detailed product/food shots. Every sentence adds something visible.
- **Lighting is the most important element**: name source, quality, direction and warmth
  ("soft warm window light from the left"). The lint needs at least two of the four.
- End with optional `Style: ...` and `Mood: ...` notes for a consistent look across shots.
- **No negative prompts.** "no text, no logos, no extra fingers" are not exclusions; describe the wanted result.
- **Edits** (a still made from a studio plate or an earlier still): describe the change and the target state
  ("Replace the whole garlic with diced shallots"), not the whole picture again.

- Camera words Klein understands (BFL camera cheat sheet): "100mm macro lens at f/2.8" (shallow, food close-ups),
  "85mm at f/2" (compressed, soft background), "35mm at f/8 directly from above" (overhead, all sharp).
- No JSON prompts or hex colours for klein (BFL documents those for FLUX.2 pro/max only); English prose only.
- No readable text on stills; titles and captions are added in Remotion.
- Runtime (verified in mflux 0.24 source): 4 steps; guidance defaults to 1.0 for the distilled klein checkpoint and any
  other value is refused. Up to 4 reference images for edits; size multiples of 16.
- Edits also say what must stay the same ("Keep the plate, the light and the framing unchanged").

## Motion: LTX-2.3 distilled (MLX), image to video

Sources: Lightricks, [LTX prompting guide](https://docs.ltx.io/open-source-model/usage-guides/prompting-guide), and
Lightricks' own image-to-video enhancer prompt shipped with our runtime:
`storage/tools/ltx-2-mlx/packages/ltx-core-mlx/src/ltx_core_mlx/text_encoders/gemma/encoders/prompts/gemma_i2v_system_prompt.txt`
(re-checked 2026-11-29). `prompt-lint.py` scores each rule; `refine-prompts.py` applies the mechanical ones.

- **Describe only what changes** from the first frame. "Don't reiterate established visual details. Inaccurate
  descriptions may cause scene cuts." The lint flags a motion prompt that repeats more than 6 content words of its still.
- **Present-progressive verbs** ("the knife is pressing", "steam is rising") joined by **as / then / while**.
- One present-tense paragraph; for our 2-4 s clips about 3-5 sentences of real motion. No filler sentences.
- **One camera behaviour.** Use the shot's or studio's requested move (pushes in, pulls back, tracks, pans across,
  circles around, tilts); if none is requested, write "the camera holds still". Never both ("locked camera with a push in").
- **Restrained, visual-only wording**: no "epic/stunning/mouthwatering", no taste or smell, no emotions.
- **No timestamps, seconds or cuts** inside a clip; length comes from the frame count. Do not start with "The scene opens".
- Optional leading `Style: ...` (useful for cartoon/Crumb shots). Avoid readable text, chaotic physics, crowded frames.
- **No negative prompts**: the distilled model runs at CFG 1, so a negative prompt has no effect.
- Geometry (tested by `scripts/test_render_geometry.py`): width/height multiples of 64 (384x640, 704x1280), frames 8k+1
  (default 97), 24 fps. FLUX stills are made at the same size, so nothing is cropped or stretched.

## Vision corrections (still retries)

- A rejected still gets one positive emphasis line (`Automatic frame correction N: the <subject> is unmistakable and
  fills most of the frame, clearly showing <mustShow>.`). It **replaces** earlier corrections instead of stacking.
- `create-flux-image.py` sends FLUX the emphasis line **first** (Klein weighs early words most); the vision model's
  rejection reason is logged to `storage/learning/still-rejections.jsonl` and is never sent to FLUX.

## Kitchen studio

One kitchen stays fixed; the food changes. `data/studios/luxury-kitchen.json` holds the set, lighting, lens,
camera move, mood and three reference plates (`prep`, `pan`, `oven`). A scenario with `"studio"` and per-shot
`"studioFrame"` makes `render-any-local.py` edit that plate into each still (unless the shot has its own still,
`--anchor-image` or `--chain-images`).

## Workflow

```bash
python3 scripts/refine-prompts.py drafts/generated/ID.local-scenario.json --studio luxury-kitchen --in-place
python3 scripts/prompt-lint.py drafts/generated/ID.local-scenario.json --min=85
npm run video:local -- --scenario drafts/generated/ID.local-scenario.json --editor artcraft
```

The refiner keeps the writer's food, actions and story; it removes negative clauses and fills only what is
missing (set, lighting, lens, camera move, mood, studio plate). Story notes (hook, overhead shot, payoff) stay
the writer's job. The local still gate (`check-still-vision.py`, qwen3-vl:4b) then asks one yes/no question
per shot before any LTX time is spent.
