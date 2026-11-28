/**
 * Local counterpart of CostReport: Studio's committed take registry (motion/takes.json) already holds the selected
 * take per shot and every completed take with its elapsedSeconds, so accept/reject needs no new persistence.
 * Local cost is GPU wall-seconds, not USD.
 */
export interface TakeRecord {
  take?: number;
  parts?: number;
  elapsedSeconds?: number;
  renderSettings?: { frames?: number; fps?: number };
}

export interface ShotTakes {
  current?: number;
  completed?: Record<string, TakeRecord>;
}

export type TakeRegistry = Record<string, ShotTakes>;

export interface LocalTakeReport {
  shots: number;
  completedTakes: number;
  acceptedTakes: number;
  acceptedVideoSeconds: number;
  /** Wall seconds of accepted takes with timing. */
  acceptedGpuSeconds: number;
  /** Wall seconds of takes that were generated but not selected. */
  wastedGpuSeconds: number;
  /** null until at least one accepted take has both timing and a duration. */
  gpuSecondsPerAcceptedSecond: number | null;
  /** Completed takes without elapsedSeconds (older sessions); excluded from the GPU figures, never guessed. */
  takesWithoutTiming: number;
  /** Selected take has no completed record (not rendered yet or lost). */
  shotsWithoutAcceptedTake: number;
}

export function localTakeReport(registry: TakeRegistry): LocalTakeReport {
  const report: LocalTakeReport = {
    shots: 0, completedTakes: 0, acceptedTakes: 0, acceptedVideoSeconds: 0, acceptedGpuSeconds: 0,
    wastedGpuSeconds: 0, gpuSecondsPerAcceptedSecond: null, takesWithoutTiming: 0, shotsWithoutAcceptedTake: 0,
  };
  let timedAcceptedSeconds = 0;
  for (const shot of Object.values(registry)) {
    report.shots += 1;
    const current = Number.isInteger(shot.current) ? (shot.current as number) : 0;
    const completed = shot.completed ?? {};
    if (!completed[String(current)]) report.shotsWithoutAcceptedTake += 1;
    for (const [key, take] of Object.entries(completed)) {
      report.completedTakes += 1;
      const accepted = Number(key) === current;
      const frames = take.renderSettings?.frames;
      const fps = take.renderSettings?.fps;
      const seconds = typeof frames === 'number' && typeof fps === 'number' && fps > 0
        ? (frames * (take.parts ?? 1)) / fps : 0;
      const timed = typeof take.elapsedSeconds === 'number' && take.elapsedSeconds >= 0;
      if (!timed) report.takesWithoutTiming += 1;
      if (accepted) {
        report.acceptedTakes += 1;
        report.acceptedVideoSeconds += seconds;
        if (timed) {
          report.acceptedGpuSeconds += take.elapsedSeconds as number;
          timedAcceptedSeconds += seconds;
        }
      } else if (timed) {
        report.wastedGpuSeconds += take.elapsedSeconds as number;
      }
    }
  }
  const round = (value: number) => Math.round(value * 100) / 100;
  report.acceptedVideoSeconds = round(report.acceptedVideoSeconds);
  report.acceptedGpuSeconds = round(report.acceptedGpuSeconds);
  report.wastedGpuSeconds = round(report.wastedGpuSeconds);
  report.gpuSecondsPerAcceptedSecond = timedAcceptedSeconds > 0 ? round(report.acceptedGpuSeconds / timedAcceptedSeconds) : null;
  return report;
}
