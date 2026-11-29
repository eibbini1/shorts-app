import { ConfigError } from '../../shared/errors.js';
import { ClipFairScheduler, type SchedulerLane, type SchedulerSnapshot } from './ClipFairScheduler.js';

export type GateResource = 'local-gpu' | 'hosted';

export interface StudioJobGateOptions {
  /** Concurrent jobs allowed on the local GPU. The 16 GB Mac must stay at 1. */
  localSlots?: number;
  /** Concurrent hosted jobs; the hosted ledger enforces money, this enforces fan-out. */
  hostedSlots?: number;
}

/**
 * Admission gate for whole Studio jobs, built on the tenant-fair scheduler.
 * With localSlots = 1 it behaves exactly like the existing single-job lock; the extra value is the
 * tenant/lane accounting and a separate hosted resource that does not block local work.
 * It is job-level: per-clip scheduling needs the in-process engine path (MotionRouter/ScenarioDagRunner).
 */
export class StudioJobGate {
  private readonly schedulers: Record<GateResource, ClipFairScheduler<{ jobId: string }>>;
  private readonly slots: Record<GateResource, number>;
  private readonly held = new Map<string, GateResource>();

  constructor(options: StudioJobGateOptions = {}) {
    const local = options.localSlots ?? 1;
    const hosted = options.hostedSlots ?? 4;
    for (const [name, value] of [['localSlots', local], ['hostedSlots', hosted]] as const) {
      if (!Number.isSafeInteger(value) || value <= 0) {
        throw new ConfigError(`${name} must be a positive safe integer.`);
      }
    }
    this.slots = { 'local-gpu': local, hosted };
    this.schedulers = {
      'local-gpu': new ClipFairScheduler({ maxGlobalInFlight: local, maxTenantInFlight: local }),
      hosted: new ClipFairScheduler({ maxGlobalInFlight: hosted, maxTenantInFlight: hosted }),
    };
  }

  hasFreeSlot(resource: GateResource): boolean {
    return this.schedulers[resource].snapshot().globalInFlight < this.slots[resource];
  }

  /** Claims a slot now or returns false. Never queues, so callers keep their existing "busy" message. */
  tryAcquire(
    resource: GateResource,
    jobId: string,
    tenantId: string,
    lane: SchedulerLane = 'interactive',
    estimatedSeconds = 300,
  ): boolean {
    if (this.held.has(jobId) || !this.hasFreeSlot(resource)) return false;
    const scheduler = this.schedulers[resource];
    scheduler.enqueue({ clipId: jobId, tenantId, lane, estimatedGpuSeconds: estimatedSeconds, payload: { jobId } });
    const claimed = scheduler.claimNext();
    if (claimed?.clipId !== jobId) {
      throw new ConfigError('Job gate claimed an unexpected job; the gate must never hold a queue.');
    }
    this.held.set(jobId, resource);
    return true;
  }

  /** Idempotent: releasing an unknown or already released job is a no-op. */
  release(jobId: string, actualSeconds?: number): void {
    const resource = this.held.get(jobId);
    if (!resource) return;
    this.held.delete(jobId);
    this.schedulers[resource].complete(jobId, actualSeconds);
  }

  snapshot(): Record<GateResource, SchedulerSnapshot & { slots: number }> {
    return {
      'local-gpu': { ...this.schedulers['local-gpu'].snapshot(), slots: this.slots['local-gpu'] },
      hosted: { ...this.schedulers.hosted.snapshot(), slots: this.slots.hosted },
    };
  }
}
