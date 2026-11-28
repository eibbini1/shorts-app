import { describe, expect, it } from 'vitest';
import { ConfigError } from '../../../shared/errors.js';
import { StudioJobGate } from '../StudioJobGate.js';

describe('StudioJobGate', () => {
  it('behaves like the single-job lock with one local slot', () => {
    const gate = new StudioJobGate({ localSlots: 1 });
    expect(gate.tryAcquire('local-gpu', 'job-a', 'owner')).toBe(true);
    expect(gate.hasFreeSlot('local-gpu')).toBe(false);
    expect(gate.tryAcquire('local-gpu', 'job-b', 'owner')).toBe(false);
    gate.release('job-a');
    expect(gate.tryAcquire('local-gpu', 'job-b', 'owner')).toBe(true);
  });

  it('keeps hosted jobs off the local slot', () => {
    const gate = new StudioJobGate({ localSlots: 1, hostedSlots: 2 });
    expect(gate.tryAcquire('local-gpu', 'local-1', 'u1')).toBe(true);
    expect(gate.tryAcquire('hosted', 'h-1', 'u1')).toBe(true);
    expect(gate.tryAcquire('hosted', 'h-2', 'u2')).toBe(true);
    expect(gate.tryAcquire('hosted', 'h-3', 'u3')).toBe(false);
    expect(gate.snapshot().hosted.globalInFlight).toBe(2);
    expect(gate.snapshot()['local-gpu'].globalInFlight).toBe(1);
  });

  it('release is idempotent and refuses a duplicate job id', () => {
    const gate = new StudioJobGate();
    expect(gate.tryAcquire('local-gpu', 'job-a', 'owner')).toBe(true);
    expect(gate.tryAcquire('local-gpu', 'job-a', 'owner')).toBe(false);
    gate.release('job-a');
    gate.release('job-a');
    gate.release('never-held');
    expect(gate.snapshot()['local-gpu'].globalInFlight).toBe(0);
  });

  it('records actual GPU seconds per tenant after release', () => {
    const gate = new StudioJobGate();
    gate.tryAcquire('local-gpu', 'job-a', 'owner', 'interactive', 300);
    gate.release('job-a', 120);
    expect(gate.snapshot()['local-gpu'].tenantGpuSecondsUsed.owner).toBe(120);
  });

  it('rejects invalid slot counts', () => {
    expect(() => new StudioJobGate({ localSlots: 0 })).toThrow(ConfigError);
    expect(() => new StudioJobGate({ hostedSlots: 1.5 })).toThrow(ConfigError);
  });
});
