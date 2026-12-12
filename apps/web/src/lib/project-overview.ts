import type { AnalyticsDailyPoint } from "@testpulse/shared";

/** Days in each period the overview compares: the last week against the week before it. */
export const OVERVIEW_PERIOD_DAYS = 7;

export function projectOverviewPath(orgSlug: string, projectSlug: string) {
  return `/o/${encodeURIComponent(orgSlug)}/p/${encodeURIComponent(projectSlug)}`;
}

export interface PeriodSummary {
  runCount: number;
  runPassRate: number | null;
  testPassRate: number | null;
}

/** Pass rates over several days, weighted by runs and results the way the API rates one day (skipped results excluded). */
export function summarizePeriod(days: readonly AnalyticsDailyPoint[]): PeriodSummary {
  let runs = 0;
  let passedRuns = 0;
  let rated = 0;
  let passed = 0;
  for (const day of days) {
    runs += day.runCount;
    passedRuns += day.passedRunCount;
    rated += day.resultCount - day.skippedResultCount;
    passed += day.passedResultCount;
  }
  return {
    runCount: runs,
    runPassRate: runs === 0 ? null : passedRuns / runs,
    testPassRate: rated === 0 ? null : passed / rated,
  };
}

/** Splits a window ending on `to` (a UTC day) into the last period and the period before it. */
export function splitPeriods(days: readonly AnalyticsDailyPoint[], to: string) {
  const end = Date.parse(`${to}T00:00:00Z`);
  const start = new Date(end - (OVERVIEW_PERIOD_DAYS - 1) * 86_400_000).toISOString().slice(0, 10);
  return {
    current: summarizePeriod(days.filter((day) => day.date >= start && day.date <= to)),
    previous: summarizePeriod(days.filter((day) => day.date < start)),
  };
}

/** One sentence comparing the test pass rate with the previous period, in percentage points. */
export function passRateComparison(current: PeriodSummary, previous: PeriodSummary): string {
  if (current.testPassRate === null) return "No test results in the last 7 days.";
  if (previous.testPassRate === null) return "No test results in the 7 days before, so there is nothing to compare.";
  const change = current.testPassRate - previous.testPassRate;
  if (Math.abs(change) < 0.0005) return "The same as the 7 days before.";
  const points = (Math.abs(change) * 100).toFixed(1);
  return `${change > 0 ? "Up" : "Down"} ${points} percentage points compared with the 7 days before.`;
}
