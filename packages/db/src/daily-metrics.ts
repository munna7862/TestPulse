import type { PrismaClient } from "./client";
import type { TenantDb } from "./tenant-client";
import type { TenantContext } from "./tenant-scope";

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** The UTC calendar day (`YYYY-MM-DD`) that contains `at`; daily metrics never use a local time zone. */
export function utcDay(at: Date): string {
  return at.toISOString().slice(0, 10);
}

export type DailyMetricCounts = { projectRows: number; testCaseRows: number };

/**
 * Rebuilds one project's daily metric rows for one UTC day from the raw runs and results (P08-S01), so running it
 * again gives the same rows and any drift is replaced. A run belongs to the day it finished; running runs are left
 * out. The all-branches row (`branch = '*'`) is written even when nothing finished that day. A day whose rows
 * counted runs that are gone (retention deleted the raw data) is left as it is and reports no rows written. Run
 * with a tenant transaction: the project join repeats the tenant boundary because raw SQL bypasses model scoping,
 * and a transaction-scoped advisory lock keeps two rebuilds of the same project day from interleaving.
 */
export async function recomputeDailyMetrics(
  tx: Pick<TenantDb, "$queryRaw" | "$executeRaw">,
  scope: TenantContext & { projectId: string },
  day: string,
): Promise<DailyMetricCounts | undefined> {
  if (!DAY.test(day) || Number.isNaN(Date.parse(`${day}T00:00:00.000Z`))) {
    throw new RangeError(`Daily metrics need a UTC day as YYYY-MM-DD, got "${day}".`);
  }
  const { orgId, projectId } = scope;
  const [project] = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT p."id" FROM "Project" p
    WHERE p."id" = ${projectId} AND p."orgId" = ${orgId} AND p."deletedAt" IS NULL
  `;
  if (!project) return undefined;
  await tx.$queryRaw`SELECT 1 FROM (SELECT pg_advisory_xact_lock(hashtextextended(${`daily-metrics:${projectId}:${day}`}, 0))) l`;

  // Retention deletes old raw runs but keeps their daily rows; rebuilding such a day from nothing would erase history.
  const [state] = await tx.$queryRaw<Array<{ hasRuns: boolean; hasMetrics: boolean }>>`
    SELECT
      EXISTS (
        SELECT 1 FROM "TestRun" r
        WHERE r."projectId" = ${projectId} AND r."status" <> 'RUNNING'
          AND r."finishedAt" >= ${day}::date AND r."finishedAt" < ${day}::date + 1
      ) AS "hasRuns",
      EXISTS (
        SELECT 1 FROM "ProjectDailyMetric" m
        WHERE m."projectId" = ${projectId} AND m."date" = ${day}::date AND m."runCount" > 0
      ) AS "hasMetrics"
  `;
  if (state && !state.hasRuns && state.hasMetrics) return { projectRows: 0, testCaseRows: 0 };

  await tx.$executeRaw`DELETE FROM "ProjectDailyMetric" WHERE "projectId" = ${projectId} AND "date" = ${day}::date`;
  await tx.$executeRaw`DELETE FROM "TestCaseDailyMetric" WHERE "projectId" = ${projectId} AND "date" = ${day}::date`;

  const projectRows = await tx.$executeRaw`
    WITH runs AS (
      SELECT r."id", r."branch", r."status", r."durationMs"
      FROM "TestRun" r
      WHERE r."projectId" = ${projectId} AND r."status" <> 'RUNNING'
        AND r."finishedAt" >= ${day}::date AND r."finishedAt" < ${day}::date + 1
    ), results AS (
      SELECT t."runId",
        count(*) AS "total",
        count(*) FILTER (WHERE t."status" = 'PASSED') AS "passed",
        count(*) FILTER (WHERE t."status" = 'FAILED') AS "failed",
        count(*) FILTER (WHERE t."status" = 'FLAKY') AS "flaky",
        count(*) FILTER (WHERE t."status" = 'SKIPPED') AS "skipped"
      FROM "TestResult" t JOIN runs ON runs."id" = t."runId"
      WHERE t."projectId" = ${projectId}
      GROUP BY t."runId"
    )
    INSERT INTO "ProjectDailyMetric" (
      "id", "projectId", "date", "branch", "runCount", "passedRunCount", "failedRunCount", "resultCount",
      "passedResultCount", "failedResultCount", "flakyResultCount", "skippedResultCount", "avgRunDurationMs",
      "p95RunDurationMs"
    )
    SELECT gen_random_uuid()::text, ${projectId}, ${day}::date,
      CASE WHEN GROUPING(runs."branch") = 1 THEN '*' ELSE runs."branch" END,
      count(runs."id")::int,
      (count(runs."id") FILTER (WHERE runs."status" = 'PASSED'))::int,
      (count(runs."id") FILTER (WHERE runs."status" IN ('FAILED', 'TIMED_OUT')))::int,
      COALESCE(sum(results."total"), 0)::int,
      COALESCE(sum(results."passed"), 0)::int,
      COALESCE(sum(results."failed"), 0)::int,
      COALESCE(sum(results."flaky"), 0)::int,
      COALESCE(sum(results."skipped"), 0)::int,
      round(avg(runs."durationMs"))::int,
      percentile_disc(0.95) WITHIN GROUP (ORDER BY runs."durationMs")
    FROM runs LEFT JOIN results ON results."runId" = runs."id"
    GROUP BY GROUPING SETS ((runs."branch"), ())
  `;

  const testCaseRows = await tx.$executeRaw`
    WITH runs AS (
      SELECT r."id" FROM "TestRun" r
      WHERE r."projectId" = ${projectId} AND r."status" <> 'RUNNING'
        AND r."finishedAt" >= ${day}::date AND r."finishedAt" < ${day}::date + 1
    )
    INSERT INTO "TestCaseDailyMetric" (
      "id", "projectId", "testCaseId", "date", "resultCount", "passedCount", "failedCount", "flakyCount",
      "skippedCount", "avgDurationMs"
    )
    SELECT gen_random_uuid()::text, ${projectId}, t."testCaseId", ${day}::date,
      count(*)::int,
      (count(*) FILTER (WHERE t."status" = 'PASSED'))::int,
      (count(*) FILTER (WHERE t."status" = 'FAILED'))::int,
      (count(*) FILTER (WHERE t."status" = 'FLAKY'))::int,
      (count(*) FILTER (WHERE t."status" = 'SKIPPED'))::int,
      round(avg(t."durationMs"))::int
    FROM "TestResult" t JOIN runs ON runs."id" = t."runId"
    WHERE t."projectId" = ${projectId}
    GROUP BY t."testCaseId"
  `;
  return { projectRows, testCaseRows };
}

/**
 * Job discovery only: live projects in live organizations, by id, for the reconciliation and backfill passes.
 * Callers rebuild each project inside its own tenant transaction.
 */
export async function findDailyMetricProjects(db: PrismaClient, afterId?: string, take = 100) {
  return await db.project.findMany({
    where: { deletedAt: null, org: { deletedAt: null }, ...(afterId ? { id: { gt: afterId } } : {}) },
    select: { id: true, orgId: true },
    orderBy: { id: "asc" },
    take,
  });
}
