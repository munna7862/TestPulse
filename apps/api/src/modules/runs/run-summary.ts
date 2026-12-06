import type { TestRun } from "@testpulse/db";

export const runSummaryFields = {
  id: true,
  projectId: true,
  runNumber: true,
  branch: true,
  commitSha: true,
  status: true,
  ciProvider: true,
  createdAt: true,
  startedAt: true,
  finishedAt: true,
  lastActivityAt: true,
  durationMs: true,
  expectedTestCount: true,
  shardTotal: true,
  shardsCompleted: true,
  totalCount: true,
  passedCount: true,
  failedCount: true,
  skippedCount: true,
  flakyCount: true,
  quarantinedFailedCount: true,
} as const;

export function runSummary({
  createdAt,
  startedAt,
  finishedAt,
  lastActivityAt,
  totalCount,
  passedCount,
  failedCount,
  skippedCount,
  flakyCount,
  quarantinedFailedCount,
  ...row
}: Pick<TestRun, keyof typeof runSummaryFields>) {
  return {
    ...row,
    createdAt: createdAt.toISOString(),
    startedAt: startedAt.toISOString(),
    finishedAt: finishedAt?.toISOString() ?? null,
    lastActivityAt: lastActivityAt.toISOString(),
    counters: {
      total: totalCount,
      passed: passedCount,
      failed: failedCount,
      skipped: skippedCount,
      flaky: flakyCount,
      quarantinedFailed: quarantinedFailedCount,
    },
  };
}
