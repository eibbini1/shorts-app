import { describe, expect, it } from 'vitest';
import { createMotionRouter, motionRouterEnabled } from '../MotionBootstrap.js';
import type { MotionRequest } from '../MotionEngine.js';

const REQUEST: MotionRequest = {
  prompt: 'a clay chef waves', mode: 'i2v_first_frame', width: 576, height: 1024, fps: 24, frameCount: 121, audio: 'silent',
  conditioning: [{ kind: 'image', role: 'first-frame', uri: 'plan-only.png', sha256: '0'.repeat(64) }],
};
const ENV = { SHORTS_MOTION_ROUTER: '1', SHORTS_LTX_MODEL_DIR: '/m/ltx', SHORTS_LTX_GEMMA_DIR: '/m/gemma' };

describe('MotionBootstrap', () => {
  it('is off by default so the live script path is untouched', () => {
    expect(motionRouterEnabled({})).toBe(false);
    expect(createMotionRouter({ env: {} })).toBeNull();
  });

  it('requires model directories when enabled', () => {
    expect(() => createMotionRouter({ env: { SHORTS_MOTION_ROUTER: '1' } })).toThrow(/SHORTS_LTX_MODEL_DIR/);
  });

  it('accepts placeholder model directories in plan-only mode', () => {
    const router = createMotionRouter({ env: { SHORTS_MOTION_ROUTER: '1' }, planOnly: true });
    expect(router!.plan(REQUEST, { allowedPrivacy: ['local'] }).candidates).toEqual(['ltx-2.3-local']);
  });

  it('plans a local-only route for a compatible request', () => {
    const router = createMotionRouter({ env: ENV });
    const plan = router!.plan(REQUEST, { allowedPrivacy: ['local'] });
    expect(plan.candidates).toEqual(['ltx-2.3-local']);
  });

  it('rejects a local engine when only hosted privacy is allowed', () => {
    const router = createMotionRouter({ env: ENV });
    const plan = router!.plan(REQUEST, { allowedPrivacy: ['private-hosted'] });
    expect(plan.candidates).toEqual([]);
    expect(plan.rejected[0]?.engineId).toBe('ltx-2.3-local');
  });
});

describe('local LTX accepts every size the live pipeline renders', () => {
  const sizes: [number, number][] = [[384, 640], [704, 1280], [640, 384], [1280, 704], [576, 1024]];
  for (const [width, height] of sizes) {
    it(`${width}x${height}`, () => {
      const plan = createMotionRouter({ env: ENV })!.plan({ ...REQUEST, width, height }, { allowedPrivacy: ['local'] });
      expect(plan.candidates).toEqual(['ltx-2.3-local']);
    });
  }

  it('still rejects a square request', () => {
    const plan = createMotionRouter({ env: ENV })!.plan({ ...REQUEST, width: 1024, height: 1024 }, { allowedPrivacy: ['local'] });
    expect(plan.candidates).toEqual([]);
  });
});
