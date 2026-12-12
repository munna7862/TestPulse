import type { AnalyticsDailyPoint } from "@testpulse/shared";
import { describe, expect, it } from "vitest";
import { passRateComparison, projectOverviewPath, splitPeriods, summarizePeriod } from "./project-overview";

function day(date: string, runs: number, passedRuns: number, results: number, passed: number, skipped = 0) {
  return {
    date,
    runCount: runs,
    passedRunCount: passedRuns,
    failedRunCount: runs - passedRuns,
    runPassRate: runs ? passedRuns / runs : null,
    resultCount: results,
    passedResultCount: passed,
    failedResultCount: results - passed - skipped,
    flakyResultCount: 0,
    skippedResultCount: skipped,
    testPassRate: results - skipped ? passed / (results - skipped) : null,
    avgRunDurationMs: null,
    p95RunDurationMs: null,
  } satisfies AnalyticsDailyPoint;
}

describe("project overview", () => {
  it("encodes both workspace URL segments", () => {
    expect(projectOverviewPath("acme labs", "web/admin")).toBe("/o/acme%20labs/p/web%2Fadmin");
  });

  it("weights pass rates by runs and rated results, leaving skipped results out", () => {
    expect(summarizePeriod([day("2026-12-11", 1, 1, 10, 10), day("2026-12-12", 3, 1, 30, 10, 10)])).toEqual({
      runCount: 4,
      runPassRate: 0.5,
      testPassRate: 20 / 30,
    });
    expect(summarizePeriod([])).toEqual({ runCount: 0, runPassRate: null, testPassRate: null });
  });

  it("compares the last 7 UTC days with the 7 before them", () => {
    const { current, previous } = splitPeriods(
      [
        day("2026-11-29", 9, 9, 99, 99),
        day("2026-11-30", 2, 2, 20, 18),
        day("2026-12-06", 2, 1, 20, 15),
        day("2026-12-12", 2, 2, 20, 19),
      ],
      "2026-12-12",
    );
    expect(current).toEqual({ runCount: 4, runPassRate: 0.75, testPassRate: 0.85 });
    expect(previous).toEqual({ runCount: 11, runPassRate: 1, testPassRate: 117 / 119 });
    expect(passRateComparison(current, { runCount: 1, runPassRate: 1, testPassRate: 0.8 })).toBe(
      "Up 5.0 percentage points compared with the 7 days before.",
    );
    expect(passRateComparison({ runCount: 1, runPassRate: 1, testPassRate: 0.8 }, current)).toBe(
      "Down 5.0 percentage points compared with the 7 days before.",
    );
    expect(passRateComparison(current, current)).toBe("The same as the 7 days before.");
    expect(passRateComparison(current, { runCount: 0, runPassRate: null, testPassRate: null })).toBe(
      "No test results in the 7 days before, so there is nothing to compare.",
    );
    expect(passRateComparison({ runCount: 0, runPassRate: null, testPassRate: null }, current)).toBe(
      "No test results in the last 7 days.",
    );
  });
});
