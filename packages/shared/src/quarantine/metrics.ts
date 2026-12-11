/** Raw per-project totals that the database computes in one pass. */
export interface QuarantineMetricTotals {
  openCount: number;
  escalatedOpenCount: number;
  overdueOpenCount: number;
  resolvedCount: number;
  dismissedCount: number;
  resolvedWithinSlaCount: number;
  /** Mean `closedAt − createdAt` over RESOLVED records, in milliseconds; null when none have closed. */
  resolvedMeanDurationMs: number | null;
  /** Mean `closedAt − createdAt` over DISMISSED records, in milliseconds; null when none have closed. */
  dismissedMeanDurationMs: number | null;
}

export interface QuarantineMetrics {
  openCount: number;
  escalatedOpenCount: number;
  overdueOpenCount: number;
  resolvedCount: number;
  dismissedCount: number;
  /** Mean time to resolution over RESOLVED records only; null when none exist. */
  mttrMs: number | null;
  /** Mean time to dismissal, reported separately from MTTR; null when none exist. */
  meanTimeToDismissMs: number | null;
  /** Share of closed records that were RESOLVED rather than DISMISSED; null when none are closed. */
  resolutionRate: number | null;
  /** Share of RESOLVED records closed on or before their SLA due date; null when none exist. */
  resolvedWithinSlaRate: number | null;
}

const wholeMs = (value: number | null) => (value === null ? null : Math.max(0, Math.round(value)));
const rate = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 10_000) / 10_000 : null);

/** No data yields null, never 0, so an empty project is not reported as instantly resolving. */
export function summarizeQuarantineMetrics(totals: QuarantineMetricTotals): QuarantineMetrics {
  const { openCount, escalatedOpenCount, overdueOpenCount, resolvedCount, dismissedCount } = totals;
  return {
    openCount,
    escalatedOpenCount,
    overdueOpenCount,
    resolvedCount,
    dismissedCount,
    mttrMs: resolvedCount > 0 ? wholeMs(totals.resolvedMeanDurationMs) : null,
    meanTimeToDismissMs: dismissedCount > 0 ? wholeMs(totals.dismissedMeanDurationMs) : null,
    resolutionRate: rate(resolvedCount, resolvedCount + dismissedCount),
    resolvedWithinSlaRate: rate(totals.resolvedWithinSlaCount, resolvedCount),
  };
}
