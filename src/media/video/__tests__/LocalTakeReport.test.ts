import { describe, expect, it } from 'vitest';
import { localTakeReport } from '../LocalTakeReport.js';

const settings = { frames: 97, fps: 24 };

describe('localTakeReport', () => {
  it('counts the selected take as accepted and other takes as wasted GPU time', () => {
    const report = localTakeReport({
      '0': { current: 1, completed: { '0': { take: 0, parts: 1, elapsedSeconds: 200, renderSettings: settings }, '1': { take: 1, parts: 1, elapsedSeconds: 240, renderSettings: settings } } },
      '1': { current: 0, completed: { '0': { take: 0, parts: 2, elapsedSeconds: 500, renderSettings: settings } } },
    });
    expect(report).toMatchObject({
      shots: 2, completedTakes: 3, acceptedTakes: 2, wastedGpuSeconds: 200, acceptedGpuSeconds: 740, takesWithoutTiming: 0,
    });
    expect(report.acceptedVideoSeconds).toBeCloseTo((97 + 194) / 24, 1);
    expect(report.gpuSecondsPerAcceptedSecond).toBeCloseTo(740 / ((97 + 194) / 24), 1);
  });

  it('never guesses missing timing and reports unrendered selections', () => {
    const report = localTakeReport({
      '0': { current: 0, completed: { '0': { take: 0, parts: 1, renderSettings: settings } } },
      '1': { current: 2, completed: { '0': { take: 0, parts: 1, elapsedSeconds: 100, renderSettings: settings } } },
    });
    expect(report.takesWithoutTiming).toBe(1);
    expect(report.shotsWithoutAcceptedTake).toBe(1);
    expect(report.gpuSecondsPerAcceptedSecond).toBeNull();
    expect(report.wastedGpuSeconds).toBe(100);
  });

  it('is empty-safe', () => {
    expect(localTakeReport({}).gpuSecondsPerAcceptedSecond).toBeNull();
  });
});
