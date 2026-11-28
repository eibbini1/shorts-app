#!/usr/bin/env node
// Plan-only: prints which motion engines would be tried for a request. Never renders, never spends.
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
const request = {
  prompt: args.prompt ?? 'route planning only',
  mode: args.mode ?? 'i2v_first_frame',
  width: Number(args.width ?? 576), height: Number(args.height ?? 1024),
  fps: Number(args.fps ?? 24), frameCount: Number(args.frames ?? 121),
  audio: 'silent',
  conditioning: [{ kind: 'image', role: 'first-frame', uri: 'plan-only.png', sha256: '0'.repeat(64) }],
};
const context = { allowedPrivacy: (args.privacy ?? 'local').split(','), ...(args.domain ? { domain: args.domain } : {}) };
console.log(JSON.stringify({ request, context, plan: router.plan(request, context) }, null, 2));
