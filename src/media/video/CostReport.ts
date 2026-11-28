import type { SpendReservation } from '../../database/HostedSpendLedgerRepository.js';

/** A reviewer or quality-gate verdict for one generated clip, keyed by the ledger idempotency key. */
export interface ClipVerdict {
  idempotencyKey: string;
  seconds: number;
  accepted: boolean;
}

export interface ProviderCost {
  provider: string;
  clips: number;
  settledUsd: number;
  acceptedClips: number;
  acceptedSeconds: number;
  /** Spend on rejected clips; the cost of getting accepted ones. */
  wastedUsd: number;
  /** null until at least one accepted second exists. */
  usdPerAcceptedSecond: number | null;
  /** Reservations that are not settled (reserved/uncertain/overrun/released) and are excluded from the figures above. */
  unsettledReservations: number;
  /** Settled reservations with no verdict recorded; their spend is counted but their seconds are not. */
  unreviewedClips: number;
}

export function costPerAcceptedSecond(
  reservations: readonly SpendReservation[],
  verdicts: readonly ClipVerdict[],
): ProviderCost[] {
  const verdictByKey = new Map(verdicts.map((verdict) => [verdict.idempotencyKey, verdict]));
  const byProvider = new Map<string, ProviderCost>();
  for (const reservation of reservations) {
    const row = byProvider.get(reservation.provider) ?? {
      provider: reservation.provider, clips: 0, settledUsd: 0, acceptedClips: 0, acceptedSeconds: 0,
      wastedUsd: 0, usdPerAcceptedSecond: null, unsettledReservations: 0, unreviewedClips: 0,
    };
    byProvider.set(reservation.provider, row);
    if (reservation.status !== 'settled' || reservation.actualUsd === null) {
      row.unsettledReservations += 1;
      continue;
    }
    row.clips += 1;
    row.settledUsd += reservation.actualUsd;
    const verdict = verdictByKey.get(reservation.idempotencyKey);
    if (!verdict) {
      row.unreviewedClips += 1;
    } else if (verdict.accepted) {
      row.acceptedClips += 1;
      row.acceptedSeconds += verdict.seconds;
    } else {
      row.wastedUsd += reservation.actualUsd;
    }
  }
  return [...byProvider.values()]
    .map((row) => ({
      ...row,
      settledUsd: round(row.settledUsd),
      wastedUsd: round(row.wastedUsd),
      usdPerAcceptedSecond: row.acceptedSeconds > 0 ? round(row.settledUsd / row.acceptedSeconds) : null,
    }))
    .sort((a, b) => a.provider.localeCompare(b.provider));
}

function round(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}
