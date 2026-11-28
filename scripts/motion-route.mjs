#!/usr/bin/env node
// Plan-only: prints which motion engines would be tried for a request. Never renders, never spends.
// With --scenario FILE [--shot N] [--first-frame IMAGE] it also derives the Story Bible v1 hash from the scenario and
// builds the request from the shot, so the plan reflects a real scenario.
// Usage: SHORTS_MOTION_ROUTER=1 SHORTS_LTX_MODEL_DIR=... SHORTS_LTX_GEMMA_DIR=... node scripts/motion-route.mjs [--width 576 --height 1024 --frames 121 --fps 24 --mode i2v_first_frame --privacy local,private-hosted --domain cartoon]
import { tsImport } from 'tsx/esm/api';

const args = Object.fromEntries(process.argv.slice(2).reduce((pairs, item, i, all) => (item.startsWith('--') ? [...pairs, [item.slice(2), all[i + 1]]] : pairs), []));
const { createMotionRouter } = await tsImport('../src/media/video/MotionBootstrap.ts', import.meta.url);
let router;
try {
  router = createMotionRouter();
} catch (error) {
  console.error(error.message);
  process.exit(2);
}
if (!router) {
  console.error('Motion router is off. Set SHORTS_MOTION_ROUTER=1 to plan routes (nothing is rendered either way).');
  process.exit(1);
}
let request;
let storyBible = null;
if (args.scenario) {
  const fs = await import('node:fs');
  const crypto = await import('node:crypto');
  const { parseScenarioV1, scenarioShotToMotionRequest } = await tsImport('../src/media/video/ScenarioV1.ts', import.meta.url);
  const { storyBibleFromScenario, storyBibleHash, planReferenceReuse } = await tsImport('../src/media/video/StoryBible.ts', import.meta.url);
  const { LOCAL_LTX_CAPABILITIES } = await tsImport('../src/media/video/LocalLtxMotionEngine.ts', import.meta.url);
  const scenario = parseScenarioV1(JSON.parse(fs.readFileSync(args.scenario, 'utf8')));
  const frameFile = args['first-frame'];
  const frame = frameFile
    ? { uri: frameFile, sha256: crypto.createHash('sha256').update(fs.readFileSync(frameFile)).digest('hex') }
    : { uri: 'plan-only.png', sha256: '0'.repeat(64) };
  const bible = storyBibleFromScenario(scenario, frame);
  if (bible) {
    storyBible = { id: bible.id, hash: storyBibleHash(bible), references: planReferenceReuse(bible, LOCAL_LTX_CAPABILITIES) };
  }
  request = scenarioShotToMotionRequest(scenario, Number(args.shot ?? 0), {
    mode: 'i2v_first_frame', capabilities: LOCAL_LTX_CAPABILITIES, frameCount: Number(args.frames ?? 97), // live clips are fixed 97 frames (render_quality.FRAMES)
    conditioning: [{ kind: 'image', role: 'first-frame', uri: frame.uri, sha256: frame.sha256 }],
  });
} else request = {
  prompt: args.prompt ?? 'route planning only',
  mode: args.mode ?? 'i2v_first_frame',
  width: Number(args.width ?? 576), height: Number(args.height ?? 1024),
  fps: Number(args.fps ?? 24), frameCount: Number(args.frames ?? 121),
  audio: 'silent',
  conditioning: [{ kind: 'image', role: 'first-frame', uri: 'plan-only.png', sha256: '0'.repeat(64) }],
};
const context = { allowedPrivacy: (args.privacy ?? 'local').split(','), ...(args.domain ? { domain: args.domain } : {}) };
console.log(JSON.stringify({ request, context, ...(storyBible ? { storyBible } : {}), plan: router.plan(request, context) }, null, 2));
