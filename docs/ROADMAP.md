# Roadmap

Updated 2026-11-22. Read [AI_HANDOFF.md](AI_HANDOFF.md) for the active render and review branch. See [the food Short review](FOOD_SHORTS_REVIEW_20261114.md) for sampled hooks and their evidence limits.

For tool choices, see [the local montage assessment](MONTAGE_TOOLS_20261114.md).

| Phase | State | Evidence and next gate |
| --- | --- | --- |
| 0: inventory and baseline | Complete | 16-second Juuni Ban and 30-second hotel hot-dog baselines retained locally. |
| 1: continuity and captions | Verified on a prior 30-second film | Chained references, locked visual descriptors, phrase captions and quieter tails. Sampled review found continuity gains; rich physical action is still limited. |
| 2: chef | 2D composite verified; 3D on-plate prototype | Juuni Ban on-plate placement sampled. The pipeline option now requires an explicit placement check. General per-shot tracking and occlusion remain open. |
| 3: mastering | Technical path verified | 1080 export, measured loudness, dissolves and a common film grade. One-command final export and final-file QA passed on the 30-second hotel hot dog. Listening review remains open. Native 720 motion remains the default. |
| 4: trend intelligence | Implemented; source validation ongoing | Wikipedia and YouTube signals rank together, including YouTube-only topics. A signal is an idea lead, not proof of a trend or rights to reuse footage/music. |
| 5: full local film | In progress | Byakuya and hotel hot dog each have an exact 30-second technically passing final cut. Editorial review remains open. November cinnamon loaf is rendering. |

Provider routing, scheduler wiring, Agnes and SVI evaluation (2026-11-28): see [the hosted roadmap](HOSTED_VIDEO_ROADMAP.md#provider-routing-agnes-and-svi-findings-2026-11-28-claude-docs-only). Status: PLANNED, no spend.

## Native resolution benchmark

On the 16 GB M1, a 25-frame 1024×1920 MLX LTX output took 657 seconds. A 97-frame clip is estimated near 40 minutes, and six clips near four hours. This was visibly sharper than a Lanczos-upscaled 720p film, but remains opt-in. Compare a same-prompt result and total runtime before replacing FLUX, Gemma, Kokoro or LTX. Cloud generation remains optional and off by default.

## Next practical upgrades

1. Finish the cinnamon film, inspect its final picture/sound and compare its opening to the Byakuya and hot-dog cuts. Require final-file QA plus owner editorial review as the release gate.
2. Integrate duration-preserving speed ramps and music ducking only after a measured test keeps narration and captions in sync.
3. Improve action variety and reference consistency shot by shot. A new video model should first win a same-prompt benchmark on this Mac.
4. Compare the automatic 10-second ASMR prototype against a voiced treatment. Keep captions off when there is no voice, and score a visible opening rather than a spoken hook.

## Faster runs without weaker gates

The render now prepares Kokoro narration and the original soundtrack concurrently; both finish and the silence gate runs **before** the first model clip. `--cache-only` reuses approved stills and clips and fails on a cache miss rather than unexpectedly starting a long model job. This is useful for changing narration and timing while retaining the shot prompts. The dominant cost remains MLX LTX motion generation, which runs one clip at a time on the 16 GB unified-memory Mac. FLUX stills are also sequential when `--chain-images` is used because each still depends on the previous one. Parallel FLUX/LTX jobs may cause memory pressure and retry costs, so the next speed work is measuring per-shot elapsed time and a same-prompt test of fewer frames or faster settings before changing the default. Final-file QA and story checks remain mandatory.

## ArtCraft finishing path (2026-11-16)

- VERIFIED: a full 10-second `--editor artcraft` run passed six final-file technical QA checks. On a Mac with matching CLIs, `auto` selects PhotoCraft still prep, SoundCraft mastering and FilmCraft 1080x1920 export; voiced films get the 1080 caption layer. This does not certify creative quality or native 1080 detail. Details: `docs/ARTCRAFT_LOCAL_INTEGRATION.md`.
- NEXT: (1) owner judges voiced red-curry and the still-prep A/B; (2) SoundCraft voice chain + three-track mix; (3) EffectCraft captions animation and price counter; (4) stub-CLI tests and version pin; (5) make ArtCraft the default only after one voiced and one silent film are approved.
- ArtCraft does not generate footage or shorten FLUX/LTX time.
- 2026-11-16: master-prompt refiner + prompt gate, yes/no still gate, one-kitchen studio plates (`docs/MASTER_PROMPTS.md`). Next: first full film from the studio plates.
- 2026-11-16: final-film pre-review (contact sheet, shot questions on final frames, loudness) and one-command editorial review recorder. Next: owner reviews; re-render weak shots toward 90.

## Studio roadmap (2026-11-17)
- VERIFIED: look selector, themes, plan/render flow in the browser, 10 s Night-cartoon fox video rendered (10.005 s, 1080x1920, H.264+AAC).
- IMPLEMENTED BUT UNTESTED end to end: First frames step (stills-only + Regenerate), live render timer, done chime, blind compare (no scoring sheet), learning log ratings.
- PLANNED: rain/splash/footstep sound cues in add-sfx.py; reference loader (own stills as `shot-0N.png`, one anchor character image) with ffprobe checks; reference shelf; blind scoring sheet with separate key file; queue the next idea while a render runs; plan-vs-prompt match check; rule/prompt improvements driven by the learning log; viewer/loader per `Studio media viewer and loader` research (custom native-video controller, node:sqlite index, ffmpeg thumbnails).
- BLOCKED / needs owner: PR #21 push (gh account), commit of PR #20 work, hosted-video Phase 1 provider and cap, food benchmark resume (Mac plugged in).

## Later goal (stated by the owner 2026-11-17): Google Flow-style capability
- PLANNED: a studio "rich with capability to create anything described", comparable to Google Flow, on top of the Seedance-level goal. Not started.
- Needs: a gap analysis against Flow's CURRENT feature set from fresh sources (not memory), then a mapping to what the local Mac pipeline can and cannot do. Local M1 16 GB (LTX-2.3, ~4.5 min per 5 s clip) will not match it; hosted GPUs (Phase 1, needs owner decision on provider and monthly cap) are the likely route.
- Already moving that way: guided plans with self-repair, first-frames review, per-shot retake, chained frames for scene continuity, private/relative access for testing and learning.

## Plan after PRs #33 and #34 (2026-11-22, Claude)

State: PR #34 (soft story gates, High render quality, "Another take", reaper hardening, assembly fix) and PR #33 (public npm registry) are merged to `main` (GitHub, 17:02 UTC). Tests recorded by the PR author: watchdog 12/12, Vitest 181/181, gate tests 15/15, learning signals 5/5, TypeScript and Studio builds. No full render was run on the merged code.

- VERIFIED: a full Studio High run (704x1280, 97 frames, two shots, 10 s) on the 16 GB M1 produced a 10.0 s file with audio and passing technical QA. Costs: plan ~4 min, first frames 4.5-8.5 min each, LTX motion 14-15 min per clip, assembly+sound+QA ~2 min. Peak Metal 11.46 GB (footprint 15.6 GB): never run two heavy jobs at once.
- VERIFIED: the Studio's own render estimate ("about 10:28") understates High quality.
- VERIFIED LIMIT: shot 1 ignored the planned flip and cheese melt; hand motion reads AI in all clips. Technical QA passing says nothing about cinematic quality. Owner picture/audio review of the burger export is still pending.
- VERIFIED: qwen3-vl:4b and qwen3-vl:8b both scored every Test A clip 5/5 on motion and realism (owner scored realism 1, 3, 4). Absolute-score VLM judging is not usable as built. 3 clips only; method failure, not a final verdict on VLM judges.
- IMPLEMENTED BUT UNTESTED: restart orphan recovery (leader-dead and SIGKILL escalation, per the PR author); no live restart against a production orphan.
- OPERATIONAL: the running Studio server (started 14:55) predates the merged backend changes. Restart it with its launch/auth environment preserved before relying on them.

Recommended next, in order:
1. Owner reviews the burger export (`outputs/guided-20261122-164055-924093-20261122-180504.sfx.mp4`) for picture and sound, then restart the Studio server to load the merged backend. Closes the open gate from #34.
2. Small PR: make the render estimate quality-aware (High is ~14-15 min per clip, not Standard timing) and fail fast on over-length idea text.
3. Pairwise judge test (same 3 Test A clips, A/B and B/A, no download) before any model decision. If it also fails to track the owner's scores, stop using a VLM for realism and rely on owner ratings plus pixel proxies.
4. Owner scores v5 on the Test A page; grow the golden set toward 60-100 pairs before trusting any automatic judge (Wilson intervals, both orders).
5. Motion fidelity, the real gap: use "Another take" (up to 3 seeds per shot) and keep hand-contact shots out of food plans where a still-life macro shot works; owner compares seeds blind.
6. Optional, needs approval: FLUX 3 Image Klein vs FLUX.2 klein 4B on the same shot-5 stills (download, FLUX Kommunity License, untested on this Mac).
7. Housekeeping needing the owner: delete the HF token `runpod-bench`; decide whether to keep `qwen3-vl:8b` (6.2 GB on disk, no current use); delete the merged local branch `warn-not-block` when ready.
8. Later goal (unchanged, BLOCKED on owner): hosted GPU provider and monthly cap for Seedance/Flow-class capability; the local M1 will not match it.

### Decisions and actions taken (2026-11-22 20:30, Claude, per owner's instruction to act without further asks)
- DECIDED: remove `qwen3-vl:8b` (6.2 GB). Done with `ollama rm`; `qwen3-vl:4b` stays for the existing still-vs-shot yes/no check. Neither size separated the Test A clips, and the pairwise run showed pure position bias (first-listed clip won in both orders, 4 of 4 requests, one pair only; the other pairs and 8B were not run). Realism is judged by the owner's ratings plus pixel proxies; no VLM realism judge is used.
- DONE: Studio server restarted from `main` (merged #34 backend); the burger project and video reload correctly. Merged local branch `warn-not-block` deleted.
- DONE: draft PRs #35 (this plan) and #36 (quality-aware render estimate) marked ready for review. Merging them was blocked by a permission check in the session; they need a merge click (or an explicit merge instruction).
- NOT DONE (security setting): deleting the Hugging Face token `runpod-bench` needs the owner's HF account.
- NOT DONE: FLUX 3 Image Klein A/B (download size unknown; mflux support not verified); over-long idea fail-fast (original failing input unknown).

## 2026-11-24 additions
- Garlic Crunch 10 s ad: rendered and mixed locally (VERIFIED by frames); sound judged by measurement only, awaiting owner listening. Next: smooth crust split, landing-sound accent.
- Learning loop: still rejections and passing recipes are now logged (IMPLEMENTED, tested); planner integration PLANNED.
- Optional Gemini TTS voice provider for Arabic/English: researched, PLANNED, needs owner approval.

