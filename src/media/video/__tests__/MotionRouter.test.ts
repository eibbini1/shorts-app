import { describe, expect, it } from 'vitest';
import { ConfigError } from '../../../shared/errors.js';
import {
  MotionEngineRegistry,
  type MotionEngine,
  type MotionEngineCapabilities,
  type MotionRequest,
  type MotionRunManifest,
} from '../MotionEngine.js';
import { CircuitBreaker, MotionRouter, ProviderRateLimiter, type EnginePolicy } from '../MotionRouter.js';

function caps(engineId: string, overrides: Partial<MotionEngineCapabilities> = {}): MotionEngineCapabilities {
  return {
    engineId,
    provider: engineId,
    model: 'm',
    modelRevision: 'r1',
    adapterVersion: 'a1',
    workerVersion: 'w1',
    modes: ['t2v', 'i2v_first_frame'],
    dimensions: { minWidth: 256, maxWidth: 1920, minHeight: 256, maxHeight: 1920, aspectRatios: ['9:16', '16:9'] },
    duration: { minSeconds: 1, maxSeconds: 10, minFrames: 9, maxFrames: 241, frameStep: 8, frameOffset: 1, frameRates: [24] },
    nativeAudio: false,
    seed: { supported: true, determinism: 'best-effort' },
    ...overrides,
  };
}

const REQUEST: MotionRequest = {
  prompt: 'a clay chef waves',
  mode: 't2v',
  width: 720,
  height: 1280,
  fps: 24,
  frameCount: 121,
  audio: 'silent',
  conditioning: [],
};

function manifest(engineId: string): MotionRunManifest {
  return { version: 1, runId: engineId } as unknown as MotionRunManifest;
}

function engine(id: string, calls: string[], fail = false, overrides: Partial<MotionEngineCapabilities> = {}): MotionEngine {
  return {
    capabilities: caps(id, overrides),
    async generate() {
      calls.push(id);
      if (fail) throw new Error(`${id} failed`);
      return manifest(id);
    },
  };
}

function policy(engineId: string, overrides: Partial<EnginePolicy> = {}): EnginePolicy {
  return { engineId, enabled: true, privacy: 'local', priority: 10, ...overrides };
}

describe('ProviderRateLimiter', () => {
  it('spends and refills tokens with the clock', () => {
    let t = 0;
    const limiter = new ProviderRateLimiter(2, () => t);
    expect(limiter.take()).toBe(true);
    expect(limiter.take()).toBe(true);
    expect(limiter.take()).toBe(false);
    t = 30_000; // one token at 2 per minute
    expect(limiter.take()).toBe(true);
    expect(limiter.take()).toBe(false);
  });
});

describe('CircuitBreaker', () => {
  it('opens, half-opens after cooldown for one probe, then closes on success', () => {
    let t = 0;
    const breaker = new CircuitBreaker(2, 1000, () => t);
    breaker.recordFailure();
    expect(breaker.state()).toBe('closed');
    breaker.recordFailure();
    expect(breaker.state()).toBe('open');
    expect(breaker.allows()).toBe(false);
    t = 1000;
    expect(breaker.state()).toBe('half-open');
    expect(breaker.allows()).toBe(true);
    breaker.beginAttempt();
    expect(breaker.allows()).toBe(false); // only one probe
    breaker.recordSuccess();
    expect(breaker.state()).toBe('closed');
  });

  it('reopens when the half-open probe fails', () => {
    let t = 0;
    const breaker = new CircuitBreaker(1, 1000, () => t);
    breaker.recordFailure();
    t = 1000;
    breaker.beginAttempt();
    breaker.recordFailure();
    expect(breaker.state()).toBe('open');
  });
});

describe('MotionRouter', () => {
  it('orders by priority and domain override, and rejects unsupported requests', () => {
    const calls: string[] = [];
    const registry = new MotionEngineRegistry();
    registry.register(engine('local', calls));
    registry.register(engine('hosted', calls));
    registry.register(engine('audio-only', calls, false, { modes: ['i2v_first_frame'] }));
    const router = new MotionRouter(registry, [
      policy('local', { priority: 1 }),
      policy('hosted', { priority: 2, privacy: 'private-hosted', domainPriority: { cartoon: 0 } }),
      policy('audio-only'),
    ]);
    const ctx = { allowedPrivacy: ['local', 'private-hosted'] as const };
    expect(router.plan(REQUEST, ctx).candidates).toEqual(['local', 'hosted']);
    expect(router.plan(REQUEST, { ...ctx, domain: 'cartoon' }).candidates).toEqual(['hosted', 'local']);
    expect(router.plan(REQUEST, ctx).rejected.map((r) => r.engineId)).toContain('audio-only');
  });

  it('keeps customer content off third-party shared providers', () => {
    const registry = new MotionEngineRegistry();
    registry.register(engine('local', []));
    registry.register(engine('shared', []));
    const router = new MotionRouter(registry, [
      policy('local', { priority: 5 }),
      policy('shared', { priority: 0, privacy: 'third-party-shared' }),
    ]);
    const plan = router.plan(REQUEST, { allowedPrivacy: ['local', 'private-hosted'] });
    expect(plan.candidates).toEqual(['local']);
    expect(plan.rejected[0]?.reason).toContain('privacy');
  });

  it('enforces the per-clip cost cap and rejects unknown prices when a cap is set', () => {
    const registry = new MotionEngineRegistry();
    registry.register(engine('cheap', []));
    registry.register(engine('dear', []));
    registry.register(engine('unknown', []));
    const router = new MotionRouter(registry, [
      policy('cheap', { estimatedUsdPerClip: 0.02 }),
      policy('dear', { estimatedUsdPerClip: 0.5 }),
      policy('unknown'),
    ]);
    const plan = router.plan(REQUEST, { allowedPrivacy: ['local'], maxUsdPerClip: 0.1 });
    expect(plan.candidates).toEqual(['cheap']);
    expect(plan.rejected.map((r) => r.engineId).sort()).toEqual(['dear', 'unknown']);
  });

  it('falls through to the next engine once per engine and opens the circuit after repeats', async () => {
    const calls: string[] = [];
    const registry = new MotionEngineRegistry();
    registry.register(engine('flaky', calls, true));
    registry.register(engine('steady', calls));
    const router = new MotionRouter(registry, [
      policy('flaky', { priority: 1, circuit: { failureThreshold: 2, cooldownMs: 60_000 } }),
      policy('steady', { priority: 2 }),
    ]);
    const ctx = { allowedPrivacy: ['local'] as const };
    await router.generate(REQUEST, ctx);
    await router.generate(REQUEST, ctx);
    expect(calls).toEqual(['flaky', 'steady', 'flaky', 'steady']);
    expect(router.plan(REQUEST, ctx).candidates).toEqual(['steady']); // flaky circuit now open
    await router.generate(REQUEST, ctx);
    expect(calls.slice(-1)).toEqual(['steady']);
  });

  it('skips a rate-limited provider and errors clearly when nothing is eligible', async () => {
    let t = 0;
    const calls: string[] = [];
    const registry = new MotionEngineRegistry();
    registry.register(engine('limited', calls));
    const router = new MotionRouter(registry, [policy('limited', { requestsPerMinute: 1 })], () => t);
    const ctx = { allowedPrivacy: ['local'] as const };
    await router.generate(REQUEST, ctx);
    await expect(router.generate(REQUEST, ctx)).rejects.toBeInstanceOf(ConfigError);
    t = 60_000;
    await router.generate(REQUEST, ctx);
    expect(calls).toEqual(['limited', 'limited']);
  });

  it('rejects duplicate policies', () => {
    const registry = new MotionEngineRegistry();
    expect(() => new MotionRouter(registry, [policy('a'), policy('a')])).toThrow(ConfigError);
  });
});
