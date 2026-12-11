import { describe, expect, it } from "vitest";
import { summarizeQuarantineMetrics, type QuarantineMetricTotals } from "./metrics";

const day = 86_400_000;
const empty: QuarantineMetricTotals = {
  openCount: 0,
  escalatedOpenCount: 0,
  overdueOpenCount: 0,
  resolvedCount: 0,
  dismissedCount: 0,
  resolvedWithinSlaCount: 0,
  resolvedMeanDurationMs: null,
  dismissedMeanDurationMs: null,
};

describe("quarantine metrics", () => {
  it("[SC-QUA-012] uses RESOLVED only for MTTR, reports dismissed separately and returns null with no data", () => {
    expect(summarizeQuarantineMetrics(empty)).toEqual({
      openCount: 0,
      escalatedOpenCount: 0,
      overdueOpenCount: 0,
      resolvedCount: 0,
      dismissedCount: 0,
      mttrMs: null,
      meanTimeToDismissMs: null,
      resolutionRate: null,
      resolvedWithinSlaRate: null,
    });

    const onlyDismissed = summarizeQuarantineMetrics({
      ...empty,
      dismissedCount: 2,
      dismissedMeanDurationMs: 1.5 * day,
    });
    expect(onlyDismissed).toMatchObject({ mttrMs: null, meanTimeToDismissMs: 1.5 * day, resolutionRate: 0 });
    expect(onlyDismissed.resolvedWithinSlaRate).toBeNull();

    const mixed = summarizeQuarantineMetrics({
      ...empty,
      openCount: 4,
      escalatedOpenCount: 2,
      overdueOpenCount: 1,
      resolvedCount: 3,
      resolvedWithinSlaCount: 2,
      resolvedMeanDurationMs: 4 * day,
      dismissedCount: 1,
      dismissedMeanDurationMs: 30 * day,
    });
    expect(mixed).toEqual({
      openCount: 4,
      escalatedOpenCount: 2,
      overdueOpenCount: 1,
      resolvedCount: 3,
      dismissedCount: 1,
      mttrMs: 4 * day,
      meanTimeToDismissMs: 30 * day,
      resolutionRate: 0.75,
      resolvedWithinSlaRate: 0.6667,
    });
  });

  it("[SC-QUA-012] rounds means to whole milliseconds and never reports a negative duration", () => {
    expect(summarizeQuarantineMetrics({ ...empty, resolvedCount: 3, resolvedMeanDurationMs: 10 / 3 }).mttrMs).toBe(3);
    expect(summarizeQuarantineMetrics({ ...empty, dismissedCount: 1, dismissedMeanDurationMs: -5 })).toMatchObject({
      meanTimeToDismissMs: 0,
    });
    expect(summarizeQuarantineMetrics({ ...empty, resolvedMeanDurationMs: 99 }).mttrMs).toBeNull();
  });
});
