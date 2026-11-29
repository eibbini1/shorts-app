import { ConfigError } from '../../shared/errors.js';
import type { MotionRequest, MotionRunManifest, MotionEngineRegistry } from './MotionEngine.js';

/** Where a provider sends prompts and images. Customer content may only reach allowed classes. */
export type ProviderPrivacyClass = 'local' | 'private-hosted' | 'third-party-shared';

export interface EnginePolicy {
  engineId: string;
  enabled: boolean;
  privacy: ProviderPrivacyClass;
  /** Lower runs first among otherwise equal candidates. */
  priority: number;
  /** Planned price for one clip; undefined means unknown and is rejected when a cost cap is set. */
  estimatedUsdPerClip?: number;
  /** Optional per-domain priority override (lower first), e.g. { cartoon: 0 }. */
  domainPriority?: Readonly<Record<string, number>>;
  /** Requests per minute allowed; omitted means unlimited. */
  requestsPerMinute?: number;
  circuit?: { failureThreshold: number; cooldownMs: number };
}

export interface RouteContext {
  allowedPrivacy: readonly ProviderPrivacyClass[];
  domain?: string;
  maxUsdPerClip?: number;
}

export interface RouteRejection {
  engineId: string;
  reason: string;
}

export interface RoutePlan {
  candidates: string[];
  rejected: RouteRejection[];
}

type Clock = () => number;

/** Token bucket: capacity = requestsPerMinute, refilled continuously. */
export class ProviderRateLimiter {
  private tokens: number;
  private lastRefillMs: number;

  constructor(private readonly requestsPerMinute: number, private readonly now: Clock) {
    if (!Number.isFinite(requestsPerMinute) || requestsPerMinute <= 0) {
      throw new ConfigError('requestsPerMinute must be a positive number.');
    }
    this.tokens = requestsPerMinute;
    this.lastRefillMs = now();
  }

  private refill(): void {
    const nowMs = this.now();
    const elapsed = Math.max(0, nowMs - this.lastRefillMs);
    this.tokens = Math.min(this.requestsPerMinute, this.tokens + (elapsed / 60_000) * this.requestsPerMinute);
    this.lastRefillMs = nowMs;
  }

  canTake(): boolean {
    this.refill();
    return this.tokens >= 1;
  }

  take(): boolean {
    this.refill();
    if (this.tokens < 1) return false;
    this.tokens -= 1;
    return true;
  }
}

/** closed -> open after N consecutive failures; half-open after the cooldown allows one probe. */
export class CircuitBreaker {
  private failures = 0;
  private openedAtMs: number | undefined;
  private probing = false;

  constructor(
    private readonly failureThreshold: number,
    private readonly cooldownMs: number,
    private readonly now: Clock,
  ) {
    if (!Number.isSafeInteger(failureThreshold) || failureThreshold <= 0) {
      throw new ConfigError('failureThreshold must be a positive safe integer.');
    }
    if (!Number.isFinite(cooldownMs) || cooldownMs < 0) {
      throw new ConfigError('cooldownMs must be a non-negative number.');
    }
  }

  state(): 'closed' | 'open' | 'half-open' {
    if (this.openedAtMs === undefined) return 'closed';
    return this.now() - this.openedAtMs >= this.cooldownMs ? 'half-open' : 'open';
  }

  allows(): boolean {
    const state = this.state();
    if (state === 'closed') return true;
    if (state === 'open') return false;
    return !this.probing;
  }

  beginAttempt(): void {
    if (this.state() === 'half-open') this.probing = true;
  }

  recordSuccess(): void {
    this.failures = 0;
    this.openedAtMs = undefined;
    this.probing = false;
  }

  recordFailure(): void {
    this.probing = false;
    this.failures += 1;
    if (this.openedAtMs !== undefined || this.failures >= this.failureThreshold) {
      this.openedAtMs = this.now();
    }
  }
}

/**
 * Chooses among registered engines using capability, privacy class, cost cap, circuit state and rate limit.
 * Each candidate is attempted at most once per request; there is no automatic retry of the same engine.
 */
export class MotionRouter {
  private readonly policies = new Map<string, EnginePolicy>();
  private readonly limiters = new Map<string, ProviderRateLimiter>();
  private readonly breakers = new Map<string, CircuitBreaker>();

  constructor(
    private readonly registry: MotionEngineRegistry,
    policies: readonly EnginePolicy[],
    private readonly now: Clock = Date.now,
  ) {
    for (const policy of policies) {
      if (this.policies.has(policy.engineId)) {
        throw new ConfigError(`Duplicate routing policy for engine "${policy.engineId}".`);
      }
      this.policies.set(policy.engineId, policy);
      if (policy.requestsPerMinute !== undefined) {
        this.limiters.set(policy.engineId, new ProviderRateLimiter(policy.requestsPerMinute, now));
      }
      if (policy.circuit) {
        this.breakers.set(
          policy.engineId,
          new CircuitBreaker(policy.circuit.failureThreshold, policy.circuit.cooldownMs, now),
        );
      }
    }
  }

  plan(request: MotionRequest, context: RouteContext): RoutePlan {
    const rejected: RouteRejection[] = [];
    const accepted: EnginePolicy[] = [];
    const compatible = new Set(this.registry.compatibleEngineIds(request));

    for (const policy of this.policies.values()) {
      const reject = (reason: string) => rejected.push({ engineId: policy.engineId, reason });
      if (!compatible.has(policy.engineId)) {
        reject('not registered or request unsupported by its capabilities');
      } else if (!policy.enabled) {
        reject('disabled by policy');
      } else if (!context.allowedPrivacy.includes(policy.privacy)) {
        reject(`privacy class "${policy.privacy}" is not allowed for this request`);
      } else if (context.maxUsdPerClip !== undefined && policy.estimatedUsdPerClip === undefined) {
        reject('price unknown while a cost cap is set');
      } else if (
        context.maxUsdPerClip !== undefined &&
        policy.estimatedUsdPerClip !== undefined &&
        policy.estimatedUsdPerClip > context.maxUsdPerClip
      ) {
        reject('estimated price exceeds the per-clip cap');
      } else if (this.breakers.get(policy.engineId)?.allows() === false) {
        reject('circuit open after repeated failures');
      } else if (this.limiters.get(policy.engineId)?.canTake() === false) {
        reject('rate limit exhausted');
      } else {
        accepted.push(policy);
      }
    }

    const rank = (policy: EnginePolicy): number =>
      (context.domain !== undefined ? policy.domainPriority?.[context.domain] : undefined) ?? policy.priority;
    accepted.sort((a, b) => rank(a) - rank(b) || a.engineId.localeCompare(b.engineId));
    return { candidates: accepted.map((p) => p.engineId), rejected };
  }

  async generate(request: MotionRequest, context: RouteContext): Promise<MotionRunManifest> {
    const plan = this.plan(request, context);
    if (plan.candidates.length === 0) {
      throw new ConfigError('No motion engine can take this request.', { rejected: plan.rejected });
    }
    const failures: RouteRejection[] = [];
    for (const engineId of plan.candidates) {
      const limiter = this.limiters.get(engineId);
      if (limiter && !limiter.take()) {
        failures.push({ engineId, reason: 'rate limit exhausted' });
        continue;
      }
      const breaker = this.breakers.get(engineId);
      breaker?.beginAttempt();
      try {
        const manifest = await this.registry.generate(engineId, request);
        breaker?.recordSuccess();
        return manifest;
      } catch (error) {
        breaker?.recordFailure();
        failures.push({ engineId, reason: error instanceof Error ? error.message : String(error) });
      }
    }
    throw new ConfigError('Every eligible motion engine failed.', { failures, rejected: plan.rejected });
  }
}
