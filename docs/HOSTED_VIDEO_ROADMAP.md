# Hosted video roadmap: local MLX to hosted GPU (Wan / open models)

Status: PLANNED. Owner approved all phases on 2026-11-17 and clarified on 2026-11-20 that the product goal is idea-agnostic video generation, not food-only. Each paid or install step still needs its own spend cap and go-ahead.
Evidence: research report "Hosted Wan GPU video pipeline" (2026-11-17). Items marked INFERENCE are arithmetic or reasoning, not measurements.

Implementation checkpoint (2026-11-20): the typed `MotionEngine` capability/preflight contract, SQLite spend-reservation ledger, durable hosted-job state repository, provider-neutral hosted dispatcher, and private output-artifact transfer utility are implemented with tests. No concrete model adapter or provider integration is wired.

## Product scope clarification (2026-11-20)

"Any video idea" is the product ambition, not a guarantee that every prompt will succeed. Intended coverage includes cinematic/warm and realistic looks, 2D/3D animation and cartoons, ASMR or voiced outputs, and both landscape and vertical formats. Select representative combinations rather than implying exhaustive coverage. The current 10-shot food set is a domain-specific stress test; its result cannot establish broad capability. Before making a general provider decision, define a representative mixed-domain set based on intended ideas and evaluate results by domain. Keep idea-to-shot planning separate from the shot-to-video `MotionEngine` comparison; audio/voice should be evaluated as separate pipeline dimensions.

## Findings that shape the plan
- Wan 2.2 (Apache 2.0, Jul 2025) is the newest self-hostable Wan. Wan 2.5 to 3.0 are API-only. Open-weights arena leaders are MiniMax H3 and LTX-2.5, not Wan.
- 40-step Wan 2.2 A14B on one B200 is about 373 s per 5 s 720p clip: roughly $23-30 per 60 s video (INFERENCE). Hosted fal Wan 2.2 is about $14.58 at 3 tries per clip. Only a 4-step distilled runtime makes self-hosting cheaper (projected $1.25-2.50, UNMEASURED).
- >=128 GB VRAM is not required: FP8 distilled experts are about 15 GB each and fit 80-96 GB cards.
- No source ranks any model on hands, knives, liquids or food. Our own blind test is the gate.
- Owner is in Jordan: licence territory exclusions of MiniMax H3 and HunyuanVideo 1.5 do not appear to apply (not legal advice; GPU region and H3 branding clause still to read).

## Architecture rule
Keep idea-to-shot planning separate from shot-to-video generation. One `MotionEngine` contract (shot spec in, MP4 + manifest out) with `local-ltx` first and `remote-*` later. The Mac controller owns job state, SQLite spend ledger, audio/voice, finishing, QA, and publish artifacts. A motion adapter does not imply support for every idea, conditioning type, or audio mode.

### Capability registry

Each versioned model adapter declares and validates its actual capabilities: T2V/I2V; first/last-frame and image/video reference conditioning; native audio generation (distinct from separately composed voice/Foley); supported aspect ratios, resolutions, durations/frame counts, and seed support/determinism. Include provider, model, and worker/image version with the declaration. Preflight must reject an unsupported request or explicitly route to a compatible adapter; never silently drop an input or setting. Test capability validation against each pinned provider/model version.

The generic capability types, preflight checks, registry, and versioned artifact manifest contract currently live in [`src/media/video/MotionEngine.ts`](../src/media/video/MotionEngine.ts). This is an unconnected foundation: no adapter is registered yet, so it does not assert real capabilities for local LTX or any hosted provider.

### Documentation-only capability survey (2026-11-20)

The candidate matrix is in [`data/benchmarks/video-engine-capabilities-draft.json`](../data/benchmarks/video-engine-capabilities-draft.json); it is not runtime-enforced and no hosted requests were made. Key distinctions: the stopped Wan 2.2 TI2V-5B ComfyUI PoC used a workflow with T2V/first-frame I2V, while first/last-frame Wan 2.2 is a separate 14B workflow. Fal's standard Wan 2.2 I2V schema accepts an optional end frame; its Turbo endpoints do not expose configurable frame count or duration. Alibaba's Wan 3.0 API documents T2V, first/last frames, reference media, native audio, and asynchronous jobs, but no provider/account or region has been selected.

Do not treat a general reference image as interchangeable with a first-frame anchor. Compare quality only over matched conditioning semantics; unmatched inputs are capability gaps. The previous Phase 1 dollar figures remain research estimates with unclear per-run assumptions, not current quotes; price the exact endpoint and duration and set the approved hard cap before any hosted run.

### Rent versus own

Use the existing local machine and short-term GPU rental to finish the benchmark before buying hardware. A local GPU becomes attractive only after measured, sustained monthly workloads justify its purchase price, power, support, and depreciation. A 24 GB RTX 3090 is a budget local tier for Wan 2.2 TI2V-5B with offloading; 32 GB is a better forward-looking floor for the documented LTX-2.5 recipe. Neither replaces an 80 GB rental for the published single-GPU Wan 2.2 A14B recipe. Revisit this decision using measured cost per accepted second and actual monthly GPU hours, not gaming benchmarks.

### Low-spend quick comparison

Before the full 12–16-case mixed-domain benchmark, run the three T2V cases listed under `quickPilot` in the draft test set through local LTX and the Wan 2.2 TI2V-5B workflow. Use one attempt per engine/case, 3 seconds at 480p class, blind-score six outputs, and record any failure without automatic retry. This is directional only; it does not assess I2V, audio, or broad category reliability. The owner has limited remaining Runpod credits, so do not start a hosted run until its total spend cap and connected account are confirmed.

Remote workers remain stateless and private, scale to zero, and are reached only through the provider queue—never an exposed ComfyUI. Move media through R2 presigned URLs, never base64.

The local lifecycle foundation is in `src/database/HostedJobsRepository.ts`, `src/media/video/HostedMotionDispatcher.ts`, and `src/media/video/HostedArtifactTransfer.ts`: jobs are bound to spend reservations, idempotency keys are checked against request hashes, submission claims enforce SQLite-backed concurrency limits, retries require definite non-acceptance and remain bounded, and ambiguous jobs remain recoverable. The dispatcher reserves/settles spend, polls or cancels through an adapter, and exposes queue/worker timeout and crash-recovery passes. Artifact URLs are resolved on demand and never persisted; downloads require HTTPS allowlisted hosts, size/time limits, private file permissions, and a recorded SHA-256. Concrete provider adapters, private input-asset staging, and scheduling the timeout/recovery passes remain open.

### Quality and cost decision method

Set and enforce a hard spend cap before any paid experiment. Keep price out of the blind-review packet; score quality against agreed criteria first, then calculate economics from the complete run ledger. Report total billable cost per human-accepted second: include failed and retried generations, storage, and billed GPU startup/warm-up time, divided by seconds in accepted final artifacts. Report queue latency, generation latency, failure rate, and retries separately. Phase 1 has no numeric quality pass threshold yet; agree on one before the comparison rather than inventing it after seeing results.

### Creative learning

Reuse [`scripts/creative-learning.mjs`](../scripts/creative-learning.mjs) and [`docs/CREATIVE_LEARNING_ENGINE.md`](CREATIVE_LEARNING_ENGINE.md); do not add a parallel learning database. Link experiments to exact artifact hashes, model/settings, prompts, domain, and human ratings. Record approved, applicable findings about hooks, camera moves, transitions, sound effects, and prompt structures. Add audience retention only when authorized channel data is available and keep its context/sample limits visible. Learning remains human-reviewed evidence: do not silently train models or change production defaults from noisy results.

### Hosted-job reliability

The first hosted dispatcher must use a stable idempotency key and explicit job states, enforce separate queue and worker timeouts, support cancellation, bound retries to appropriate transient failures, and store artifact checksums. On presigned-URL expiry, refresh access to an existing artifact instead of rerunning paid generation. Enforce per-provider and per-controller concurrency limits. Reserve spend transactionally in SQLite before dispatch; settle or release it idempotently and reconcile uncertain jobs after a controller crash. SQLite is authoritative for one controller; move to a shared transactional ledger before running multiple controllers/writers.

## Phases and gates
| Phase | Work | Cost | Exit gate |
|---|---|---|---|
| 0 | Freeze 12–16 representative blind cases: realistic people, cinematic landscapes, 2D/3D cartoons and characters, product ads, food, action, and educational visuals. Cover both aspect ratios and selected conditioning modes without a full Cartesian grid; retain the existing food set as a narrow stress test. Record a local LTX-2.3 baseline with matched per-case inputs | none | Baseline scored by domain/style/format; test set and acceptance rubric frozen |
| 1 | Build capability registry, `MotionEngine`, crash-safe ledger, manifest, and bounded dispatcher; pilot compatible hosted Wan 2.2/Wan 3.0 options on the same representative cases | Prior research estimates (~$15 standard / ~$4 Turbo per video) are not current quotes; refresh by exact endpoint and duration. Hard cap and approval required per run | Blind quality result by tested category, then measured cost per accepted second; decide per-category routing or no-go |
| 2 | Pinned Docker worker (ComfyUI native I2V/FLF2V or diffusers) with LightX2V 4-step FP8, on 80-96 GB serverless; A/B MiniMax H3 and LTX-2.5 | about $50/month trigger; target under $2.50 per video | Distilled matches 40-step in blind scoring; measured cost under target |
| 3 | H200/B200 or multi-GPU only for a named need (BF16 no offload, longer clips, resident multi-model, latency) | per need | Benchmark ourselves; no published H200 Wan numbers |

## Scoring (Phase 0)
For the existing food stress set, score each shot 0-3 for finger/hand integrity, object permanence through the action, liquid plausibility, texture fidelity, and prompt adherence. These axes are food-specific, not a general rubric. The mixed-domain draft now has 16 cases, five-second/720p-class targets, 24-fps review, shared criteria, case-specific must-pass checks, and a working per-clip acceptance rule: explicit human acceptance, every shared criterion at least 2/3, all case checks met, and no blocking technical defect. This rubric remains a draft pending reviewer validation and adapter parity checks. Blind reviewers see case IDs only. Record model, adapter/version, seed value and determinism, prompt, time, cost, conditioning inputs, retries, and failures in a manifest next to each MP4. Keep visual/motion quality scoring separate from cost calculations.

## Rules
Never expose ComfyUI publicly; no ComfyUI-Manager in the image; pin custom nodes by commit; keys in Keychain or gitignored `.env`; controller-side authoritative budget ledger (provider caps are weak); no paid call without per-run approval. Human-reviewed creative evidence never silently changes production settings.

## Open decisions
1. Provider and monthly cap for Phase 1 (fal vs Alibaba vs both).
2. Meaning of ">128" (VRAM per GPU vs GPU count).
3. Whether to evaluate MiniMax H3 (read full licence, GPU region, branding clause).
4. Validate the 16 drafted cases against real adapter capabilities and conditioning parity, then freeze the benchmark and rubric before generation.

### Local Studio shot simulation (2026-11-23)

At the guided motion review checkpoint, an authenticated owner can open **Simulate hosted motion**,
preview the approved shot and explicitly confirm the simulation. This uses the installed TypeScript
dispatcher and SQLite spend ledger with a local mock adapter. The $0.25 figure is a test price. The
ledger records $0.00 actual cost, and this path produces no clip or external traffic. LTX-2.5 and Wan
2.2 are simulation labels; this exercise does not benchmark or verify either provider model.

The two-step `POST /api/hosted/dry-run` requires a real Studio owner token even in local mode. Requests
use exactly `sessionId`, `shot`, `model`, `capUsd` and `action` (`quote` or `confirm`).
Confirmation includes the quote's `approval`. Studio rereads the approved frame and scenario from
disk on both calls. The signature binds the shot, prompt, scenario, frame, model, dimensions, timing,
audio setting, provider and cap to a single nonce for ten minutes. Server restart expires outstanding
quotes. Consuming the nonce and reserving budget share one SQLite transaction. A failed budget check
leaves the nonce unused; a successful confirmation cannot be replayed. The session cap is fixed at
the first successful reservation. Simulation data lives in `storage/studio-hosted-dry-run.sqlite`.

Run the two `StudioHosted*.test.ts` Vitest suites for the local HTTP and spend regressions. A real
hosted adapter, live pricing and owner approval of the actual provider and maximum cost are separate work.

## Provider routing, Agnes and SVI findings (2026-11-28, Claude, docs only)

Scope: read-only repo inspection plus public-page research. No key was created, no API was called, no dependency installed, no GPU rented. Labels: VERIFIED (read in repo/page), VENDOR CLAIM, INFERENCE, UNVERIFIED.

### What already exists (do not rebuild)
VERIFIED in repo at 6a836f4: `MotionEngine` contract and `MotionEngineRegistry` (capability filter only), `LocalLtxMotionEngine`, `ScenarioDagRunner` (shot DAG with identity/previous-end continuity), `ClipFairScheduler` (tenant-fair deficit round robin with interactive/batch lanes), hosted dispatcher/worker/ledger/artifact transfer, `OutputSpec`. Measured evidence in `docs/AI_HANDOFF.md`: blind 5-shot test (Mac LTX 2.3 best on 3, pod LTX-2.5 fp8 on 2, Wan 2.2 5B on 0); LTX-2.5 distilled fp8 704x1280x121f 81-89 s, about $0.017/clip, 26 GB VRAM; Wan 2.2 TI2V-5B about 449 s, $0.092/clip, 14.6 GB; Mac LTX 2.3 about 1,090-1,220 s per 5 s clip (user log).

### Exact remaining gaps (each checked by grep for consumers)
| # | Gap | Evidence | Smallest fix |
|---|---|---|---|
| G1 | Typed engines are parallel to the live path | `LocalLtxMotionEngine` and `MotionEngineRegistry` have no consumer outside their own files and tests; live renders go `make-local-video.sh` -> `render-any-local.py` -> `ltx-2-mlx` | Register local LTX in a bootstrap and call it from `render-any-local.py` behind a flag; same outputs |
| G2 | Scheduler and DAG are unwired | `ClipFairScheduler` and `ScenarioDagRunner` have zero non-test importers; Studio still returns "A studio job is already running." | Flagged clip queue in Studio with local cap = 1 (no behaviour change on the Mac) and separate hosted lanes |
| G3 | No routing policy | Registry only answers "which engines accept this request" | `MotionRouter`: capability filter, then privacy class, provider health/quota, price, per-domain preference |
| G4 | No concrete hosted adapter, no private input staging, recovery/timeout passes unscheduled | Roadmap checkpoint 2026-11-20 still true | One adapter only, after a provider is chosen and capped |
| G5 | Cost per accepted second cannot be computed | Ledger records spend; acceptance rubric is still a draft | Report script joining ledger rows to manifest acceptance records |
| G6 | Cross-provider consistency has no contract | Handoff: Story Bible contract is unversioned; reference reuse not capability-gated | Versioned Story Bible v1 plus "canonical conditioning = approved first frame" rule |
| G7 | No concurrency benchmark | `scripts/gpu-bench` has no concurrency or load option (grep found none) | $0 load generator against a mock engine first; real GPU runs need approval |

### Agnes Video Generator
- Two different things share the name. The open-source "Agnes Video Generator" (lcy362/agnes-video-generator, MIT) is only a Python UI that calls Agnes AI's hosted API. The model lives at Agnes AI (Singapore, `apihub.agnes-ai.com`).
- VERIFIED (Agnes's own model catalog on GitHub, AgnesAI-Labs/AgnesAI-Models): video model `agnes-video-v2.0`; `POST /v1/videos`, poll `GET /agnesapi?video_id=`; text-to-video, image-to-video, multi-image and "keyframe animation" listed; first/last-frame, audio, max resolution, duration and fps NOT stated; Free/default video RPM 2 public / 1 actual; Starter/Plus/Pro 500 video-seconds per day; Starter $4, Plus $10, Pro $50 per month; the page says its values are reference values, not contractual limits. Commercial rights to outputs: NOT STATED.
- CONFLICTING third-party wrapper docs: model name `agnes-video-2.5-flash`, 16 requests/minute, 1152x768 at 121 frames/24 fps (about 5 s), image-to-video and seed undocumented, shared free queue that returns 503 at peak, "limited-time free" label. Treat the rate limit and model name as UNVERIFIED until our own key lists them via `GET /v1/models`.
- Security: one wrapper repo ships a shared API key inside its script. Never use a key from a repository.
- Decision: Agnes is $0 in cash, not in risk. Measured pod cost for LTX-2.5 is about $0.017 per 5 s clip (compute only, excludes idle, cold start, retries), so a 6-clip video is about $0.10 of raw compute; Agnes would save cents while adding a 1-2 RPM queue, no documented seed or end frame, unknown output rights, and sending customer prompts and images to a third party (privacy terms unread). Role: optional, flagged, lowest-priority lane for non-customer drafts and overflow, only after terms are read. It is not a production backbone and not a cost lever.
- Gate before any integration (all $0, needs the owner to create a key): read the platform terms for output ownership/commercial use and data retention; `GET /v1/models`; one T2V and one I2V call from a non-customer FLUX still; record latency, 503 rate, whether the same prompt+seed repeats, output fps/resolution/audio; run the existing still/QA gates on the result.

### Stable Video Infinity (SVI)
- VERIFIED (GitHub README, EPFL VITA): code MIT; weights on Hugging Face `vita-video-gen/svi-model` (a mirror card shows MIT; the GitHub page states no weights licence, so confirm on the original card). LoRA-only on Wan: main branch Wan 2.1 I2V 14B 480P, `svi_wan22` branch Wan 2.2, a Wan 2.2-5B preview; no LTX support. Tested on an A100 80 GB; no consumer VRAM figure. Only the SVI-Shot workflow is open; quantization and step distillation reportedly hurt SVI-Film. SVI LoRAs need modified padding and do not work in the stock Wan workflow. Continuity uses motion frames (1 for Shot, 5 for Film) plus reference-image padding, with per-clip prompts.
- VENDOR CLAIM (Atlas Cloud blog, hardware not read): 15 s video in 33 s on one GPU using SVI on TurboWan.
- Fit: it fixes drift inside one long take. Our product is mostly cut 5 s shots; the cross-shot problem is identity and prop continuity, already covered locally by the identity bible, shared first-frame anchor, previous-end anchor and character sheets. SVI runs only on Wan, which lost our blind test 0/5 and needs 80 GB for the 14B recipe. Verdict: EXPERIMENTAL, behind a flag, no build work now. If a paid Wan pod session is already approved for another reason, add one 3-clip chained probe (same character, per-clip prompts) and score identity with the existing look-drift and face-check tools against the current anchor baseline. Do not rent GPU for SVI alone.

### Licence and hardware flags
- LTX-2.x community licence: free under $10M annual revenue, commercial licence above (ltx.io FAQ, Hugging Face discussion; multi-tenant hosting is commercial use). One university page calls LTX-2.3 Apache 2.0; that conflicts with the licence file and is UNVERIFIED. Read the LTX-2.5 LICENSE before any customer-facing hosted run.
- LightX2V (Apache-2.0 code, Apache-2.0 distilled Wan weights per their cards) and FastVideo/FastWan (Apache-2.0 incl. weights, vendor-stated) are permissive, but both accelerate Wan-family models; Wan is currently our weakest engine, so their gains do not transfer to LTX. LTX-2.5 distilled already uses 7 steps.
- NVIDIA GeForce software licence text forbids datacenter deployment (RTX 3090/4090/5090). Renting from a provider is the provider's licensing; self-hosting GeForce cards to serve customers from a colo is not safe to assume.
- NVFP4 and SageAttention3 need Blackwell (RTX 50/B200). RunPod prices seen in search snippets are inconsistent across pages (RTX 4090 about $0.69-0.89/h, RTX 5090 about $0.99-1.89/h, H100 SXM $2.69-3.99/h): re-quote before any budget.

### Throughput statement (measured vs not)
Per-clip wall time fell from about 1,090-1,220 s (Mac, LTX 2.3, user log) to 81-89 s (pod, LTX-2.5 fp8): roughly 12-15x. This compares different models, frame counts and hardware and is indicative only; no accepted-video or concurrency measurement exists. Published acceleration numbers (LightX2V 50x, FastWan 98x denoise, SageAttention 1.7-1.8x on a 4090, NVIDIA's B200 combination grid 1.07x-1.43x per technique) are vendor or paper figures on other models and are not multiplied or promised for this app.

### Next implementation plan (ordered by value; no spend until step 6)
1. G2 flagged scheduler wiring in Studio (local cap 1) so hosted lanes can run concurrently; tests with the mock engine.
2. G3 `MotionRouter` plus per-provider token bucket and circuit breaker (needed for any rate-limited or 503-prone provider); seed the preference table from the blind-test results, default stays local LTX.
3. G1 register local LTX through the registry in the live path behind a flag, verifying byte-identical command lines.
4. G5 cost-per-accepted-second report from ledger plus acceptance records.
5. G6 Story Bible v1 contract; reference reuse only when the engine's capability declares it.
6. Approval-gated: Agnes $0 probe (owner key + terms), first concrete hosted adapter (LTX-2.5 fp8 on a 32 GB+ card, capped), then the 1/2/4/8/16 concurrency benchmark using the existing 16-case draft set in portrait and landscape, after the mock-engine run validates fairness and backpressure. SVI probe only piggybacks an existing Wan session.
Rollback for every step: feature flag off restores the current `make-local-video.sh` path.


**Status update 2026-11-28 21:10:** plan steps 1–5 are implemented behind flags (see `docs/AI_HANDOFF.md`, entry of the same time). G3 router, G5 cost report and G6 Story Bible v1 are VERIFIED at unit level; G1 parity is VERIFIED by a shared golden fixture; G2 gate is VERIFIED for admission only. G4 (hosted adapter) and G7 (concurrency benchmark) remain PLANNED and need approved spend.
