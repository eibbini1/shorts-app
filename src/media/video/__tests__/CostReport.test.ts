import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { __resetDbForTests, getDb } from '../../../database/connection.js';
import { HostedSpendLedgerRepository } from '../../../database/HostedSpendLedgerRepository.js';
import { costPerAcceptedSecond } from '../CostReport.js';

describe('costPerAcceptedSecond', () => {
  let ledger: HostedSpendLedgerRepository;
  beforeEach(() => {
    __resetDbForTests();
    ledger = new HostedSpendLedgerRepository(getDb(':memory:'));
  });
  afterEach(() => __resetDbForTests());

  const spend = (key: string, provider: string, usd: number, settle = true) => {
    ledger.reserve({ runId: 'r', idempotencyKey: key, provider, maximumChargeUsd: 0.5, capUsd: 10 });
    if (settle) ledger.settle(key, usd);
  };

  it('divides settled spend by accepted seconds and counts rejected spend as waste', () => {
    spend('a', 'ltx', 0.02);
    spend('b', 'ltx', 0.02);
    spend('c', 'wan', 0.09);
    const report = costPerAcceptedSecond(ledger.listReservations('r'), [
      { idempotencyKey: 'a', seconds: 5, accepted: true },
      { idempotencyKey: 'b', seconds: 5, accepted: false },
      { idempotencyKey: 'c', seconds: 5, accepted: true },
    ]);
    expect(report).toEqual([
      expect.objectContaining({ provider: 'ltx', clips: 2, acceptedClips: 1, acceptedSeconds: 5, wastedUsd: 0.02, usdPerAcceptedSecond: 0.008 }),
      expect.objectContaining({ provider: 'wan', usdPerAcceptedSecond: 0.018 }),
    ]);
  });

  it('keeps cost per second null when nothing is accepted and flags unsettled or unreviewed spend', () => {
    spend('a', 'ltx', 0.02);
    spend('b', 'ltx', 0, false);
    const [row] = costPerAcceptedSecond(ledger.listReservations('r'), []);
    expect(row).toMatchObject({ clips: 1, unreviewedClips: 1, unsettledReservations: 1, usdPerAcceptedSecond: null, settledUsd: 0.02 });
  });
});
