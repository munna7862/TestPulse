import { createTenantDb, type PrismaClient, type TenantTransaction } from "@testpulse/db";
import { RUN_SUMMARY_LIST_LIMIT, type RunSummary, type RunSummaryTest } from "@testpulse/shared";
import { ApiError } from "../../lib/api-error";
import type { ApiKeyRequestContext } from "../../plugins/api-key-auth";
import { assertIngestKeyActive } from "./ingest-key";

const resultSelect = {
  testCaseId: true,
  testCase: { select: { title: true, suite: { select: { filePath: true } } } },
} as const;

/** Reads the CI-side summary of one run in the key's project (ingestion §5). */
export async function readRunSummary(
  db: PrismaClient,
  ctx: ApiKeyRequestContext,
  runId: string,
  appUrl: string,
  now: Date,
): Promise<RunSummary> {
  return createTenantDb(db, ctx).$transaction(
    async (tx) => {
      await assertIngestKeyActive(tx, ctx, now);
      const project = await tx.project.findFirst({
        where: { id: ctx.projectId, deletedAt: null, org: { deletedAt: null } },
        select: { slug: true, org: { select: { slug: true } } },
      });
      const run = project ? await tx.testRun.findFirst({ where: { id: runId } }) : null;
      if (!project || !run) throw new ApiError(404, "Run not found.", "RUN_NOT_FOUND");

      const projectPath = `/o/${encodeURIComponent(project.org.slug)}/p/${encodeURIComponent(project.slug)}`;
      const toTest = (result: SummaryResult): RunSummaryTest => ({
        title: result.testCase.title,
        filePath: result.testCase.suite.filePath,
        testCaseUrl: new URL(`${projectPath}/tests/${result.testCaseId}`, appUrl).href,
      });

      const [failures, quarantined, flaky] = await Promise.all([
        newFailures(tx, run),
        listResults(tx, run.id, { status: "FAILED", testCase: { isQuarantined: true } }),
        listResults(tx, run.id, { status: "FLAKY" }),
      ]);
      return {
        runId: run.id,
        runNumber: run.runNumber,
        status: run.status,
        counters: {
          total: run.totalCount,
          passed: run.passedCount,
          failed: run.failedCount,
          skipped: run.skippedCount,
          flaky: run.flakyCount,
          quarantinedFailed: run.quarantinedFailedCount,
        },
        ...(run.durationMs === null ? {} : { durationMs: run.durationMs }),
        newFailures: failures.map(toTest),
        quarantinedFailures: quarantined.map(toTest),
        flaky: flaky.map(toTest),
        dashboardUrl: new URL(`${projectPath}/runs/${run.runNumber}`, appUrl).href,
      };
    },
    { isolationLevel: "RepeatableRead" },
  );
}

type SummaryResult = Awaited<ReturnType<typeof listResults>>[number];
type ResultFilter = { status: "FAILED" | "FLAKY"; testCase?: { isQuarantined: boolean } };

function listResults(tx: TenantTransaction, runId: string, where: ResultFilter, take = RUN_SUMMARY_LIST_LIMIT) {
  return tx.testResult.findMany({
    where: { runId, ...where },
    select: resultSelect,
    orderBy: [{ testCase: { title: "asc" } }, { testCaseId: "asc" }],
    take,
  });
}

/**
 * Failed, non-quarantined results whose test case did not also fail in its latest result
 * from an earlier run. A case seen for the first time counts as a new failure.
 */
async function newFailures(tx: TenantTransaction, run: { id: string; createdAt: Date }) {
  const found: SummaryResult[] = [];
  let skip = 0;
  // Read in pages so long-failing cases don't crowd out new ones from the capped list.
  while (found.length < RUN_SUMMARY_LIST_LIMIT) {
    const page = await tx.testResult.findMany({
      where: { runId: run.id, status: "FAILED", testCase: { isQuarantined: false } },
      select: resultSelect,
      orderBy: [{ testCase: { title: "asc" } }, { testCaseId: "asc" }],
      skip,
      take: 200,
    });
    if (page.length === 0) break;
    skip += page.length;
    const previous = await tx.testResult.findMany({
      where: {
        testCaseId: { in: page.map((result) => result.testCaseId) },
        runId: { not: run.id },
        createdAt: { lt: run.createdAt },
      },
      distinct: ["testCaseId"],
      orderBy: [{ testCaseId: "asc" }, { createdAt: "desc" }, { id: "desc" }],
      select: { testCaseId: true, status: true },
    });
    const failedBefore = new Set(
      previous.filter((result) => result.status === "FAILED").map((result) => result.testCaseId),
    );
    found.push(...page.filter((result) => !failedBefore.has(result.testCaseId)));
  }
  return found.slice(0, RUN_SUMMARY_LIST_LIMIT);
}
