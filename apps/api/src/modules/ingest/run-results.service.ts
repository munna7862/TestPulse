import { type PrismaClient, type ResultWrite, type TenantTransaction, withResultRunLocks } from "@testpulse/db";
import { fingerprintTest, type ResultsBatchBody } from "@testpulse/shared";
import { ApiError } from "../../lib/api-error";
import type { ApiKeyRequestContext } from "../../plugins/api-key-auth";
import { assertIngestKeyActive } from "./ingest-key";

const statusByReport = { passed: "PASSED", failed: "FAILED", skipped: "SKIPPED", flaky: "FLAKY" } as const;

type ReportedResult = ResultsBatchBody["results"][number];
type PreparedResult = ReportedResult & { identifier: string; title: string };

async function prepareResults(results: ReportedResult[]) {
  const reported = await Promise.all(
    results.map(async (result) => ({
      ...result,
      identifier: await fingerprintTest({
        filePath: result.filePath,
        titlePath: result.titlePath,
        ...(result.runnerProject === undefined ? {} : { runnerProject: result.runnerProject }),
      }),
      title: result.titlePath.at(-1) ?? result.filePath,
    })),
  );
  // Map replacement preserves the latest report for each fingerprint within the batch.
  return [...new Map(reported.map((result) => [result.identifier, result])).values()];
}

async function discoverTestCases(tx: TenantTransaction, projectId: string, results: PreparedResult[], now: Date) {
  const filePaths = [...new Set(results.map((result) => result.filePath))];
  await tx.testSuite.createMany({
    data: filePaths.map((filePath) => ({ projectId, filePath, name: filePath.split("/").at(-1) ?? filePath })),
    skipDuplicates: true,
  });
  const suites = await tx.testSuite.findMany({
    where: { filePath: { in: filePaths } },
    select: { id: true, filePath: true },
  });
  const suiteByPath = new Map(suites.map((suite) => [suite.filePath, suite.id]));
  await tx.testCase.createMany({
    data: results.map((result) => {
      const suiteId = suiteByPath.get(result.filePath);
      if (!suiteId) throw new Error("Discovered test suite is missing");
      return {
        projectId,
        suiteId,
        identifier: result.identifier,
        title: result.title,
        titlePath: result.titlePath,
        runnerProject: result.runnerProject || null,
        lastStatus: statusByReport[result.status],
        lastSeenAt: now,
        tags: result.tags ?? [],
      };
    }),
    skipDuplicates: true,
  });
  const cases = await tx.testCase.findMany({
    where: { identifier: { in: results.map((result) => result.identifier) } },
    select: { id: true, identifier: true, isQuarantined: true },
  });
  return new Map(cases.map((testCase) => [testCase.identifier, testCase]));
}

async function countResults(tx: TenantTransaction, runId: string) {
  const statusCounts = await tx.testResult.groupBy({
    by: ["status"],
    where: { runId },
    _count: { _all: true },
  });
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

export async function ingestResultBatch(
  prisma: PrismaClient,
  ctx: ApiKeyRequestContext,
  runId: string,
  body: ResultsBatchBody,
  clock: () => Date,
) {
  const results = await prepareResults(body.results);
  const stored = await withResultRunLocks(prisma, ctx, runId, async (tx, { run, store }) => {
    const now = clock();
    await assertIngestKeyActive(tx, ctx, now);
    if (!run) throw new ApiError(404, "Run not found.", "RUN_NOT_FOUND");
    if (run.status !== "RUNNING") throw new ApiError(409, "This run is already final.", "RUN_COMPLETED");
    if (body.shardIndex > run.shardTotal) {
      throw new ApiError(400, "The shard index exceeds the run's shard total.", "VALIDATION_ERROR");
    }

    const receipt = await tx.testResultBatch.findFirst({
      where: { runId: run.id, batchId: body.batchId },
      select: { accepted: true },
    });
    if (receipt) {
      return { accepted: receipt.accepted, counters: await countResults(tx, run.id), event: null };
    }

    const cases = await discoverTestCases(tx, ctx.projectId, results, now);
    const rows = results.map((result) => {
      const testCase = cases.get(result.identifier);
      if (!testCase) throw new Error("Discovered test case is missing");
      return {
        result,
        testCase,
        write: {
          testCaseId: testCase.id,
          status: statusByReport[result.status],
          retryCount: result.retryCount,
          durationMs: result.durationMs,
          errorMessage: result.errorMessage ?? null,
          stackTrace: result.stackTrace ?? null,
          shardIndex: body.shardIndex,
          ...(result.tags === undefined ? {} : { tags: result.tags }),
        } satisfies ResultWrite,
      };
    });
    await store(
      rows.map(({ write }) => write),
      now,
    );
    const counters = await countResults(tx, run.id);
    const updated = await tx.testRun.updateMany({
      where: { id: run.id, status: "RUNNING" },
      data: {
        totalCount: counters.total,
        passedCount: counters.passed,
        failedCount: counters.failed,
        skippedCount: counters.skipped,
        flakyCount: counters.flaky,
        quarantinedFailedCount: counters.quarantinedFailed,
        lastActivityAt: now,
      },
    });
    if (updated.count !== 1) throw new ApiError(409, "This run is already final.", "RUN_COMPLETED");
    const accepted = body.results.length;
    await tx.testResultBatch.create({
      data: { projectId: ctx.projectId, runId: run.id, batchId: body.batchId, accepted },
    });
    return {
      accepted,
      counters,
      event: {
        runId: run.id,
        counters,
        ...(run.expectedTestCount === null ? {} : { expectedTestCount: run.expectedTestCount }),
        results: rows.map(({ result, testCase, write }) => ({
          testCaseId: testCase.id,
          title: result.title,
          status: write.status,
          durationMs: write.durationMs,
          quarantined: testCase.isQuarantined,
        })),
      },
    };
  });
  if (!stored) throw new ApiError(401, "Missing or invalid API key.", "INVALID_API_KEY");
  return stored;
}
