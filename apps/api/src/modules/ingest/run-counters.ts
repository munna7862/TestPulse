import type { TenantTransaction } from "@testpulse/db";

export async function countResults(tx: TenantTransaction, runId: string) {
  const statusCounts = await tx.testResult.groupBy({ by: ["status"], where: { runId }, _count: { _all: true } });
  const byStatus = new Map(statusCounts.map((entry) => [entry.status, entry._count._all]));
  const passed = byStatus.get("PASSED") ?? 0;
  const failed = byStatus.get("FAILED") ?? 0;
  const skipped = byStatus.get("SKIPPED") ?? 0;
  const flaky = byStatus.get("FLAKY") ?? 0;
  const quarantinedFailed =
    failed === 0
      ? 0
      : await tx.testResult.count({
          where: { runId, status: "FAILED", testCase: { isQuarantined: true } },
        });
  return { total: passed + failed + skipped + flaky, passed, failed, skipped, flaky, quarantinedFailed };
}

export function runCounterColumns(counters: Awaited<ReturnType<typeof countResults>>) {
  return {
    totalCount: counters.total,
    passedCount: counters.passed,
    failedCount: counters.failed,
    skippedCount: counters.skipped,
    flakyCount: counters.flaky,
    quarantinedFailedCount: counters.quarantinedFailed,
  };
}
