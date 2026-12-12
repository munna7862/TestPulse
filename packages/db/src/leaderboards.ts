import type { TenantDb } from "./tenant-client";
import type { TenantContext } from "./tenant-scope";

export type LeaderboardKind = "failing" | "slowest" | "flakiest";

export type LeaderboardRow = {
  testCaseId: string;
  title: string;
  resultCount: number;
  failedCount: number;
  flakyCount: number;
  avgDurationMs: number | null;
  lastFailedOn: Date | null;
  lastFlakyOn: Date | null;
  flakyScore: number;
};

/**
 * One leaderboard over a project's test case daily rows for an inclusive UTC day range (P08-S03). Ties break by
 * title, then id, so the order never changes between reads. Cases with nothing to rank (no failures, no flaky
 * results, no timed results) are left out. The project join repeats the tenant boundary for raw SQL.
 */
export async function readLeaderboard(
  tx: Pick<TenantDb, "$queryRaw">,
  scope: TenantContext & { projectId: string },
  range: { from: string; to: string },
  kind: LeaderboardKind,
  limit: number,
): Promise<LeaderboardRow[]> {
  const rows = await tx.$queryRaw<LeaderboardRow[]>`
    WITH totals AS (
      SELECT m."testCaseId",
        sum(m."resultCount")::int AS "resultCount",
        sum(m."failedCount")::int AS "failedCount",
        sum(m."flakyCount")::int AS "flakyCount",
        round(sum(m."avgDurationMs"::bigint * m."resultCount") FILTER (WHERE m."avgDurationMs" IS NOT NULL)
          / NULLIF(sum(m."resultCount") FILTER (WHERE m."avgDurationMs" IS NOT NULL), 0))::int AS "avgDurationMs",
        max(m."date") FILTER (WHERE m."failedCount" > 0) AS "lastFailedOn",
        max(m."date") FILTER (WHERE m."flakyCount" > 0) AS "lastFlakyOn"
      FROM "TestCaseDailyMetric" m
      JOIN "Project" p ON p."id" = m."projectId"
      WHERE m."projectId" = ${scope.projectId} AND p."orgId" = ${scope.orgId} AND p."deletedAt" IS NULL
        AND m."date" >= ${range.from}::date AND m."date" <= ${range.to}::date
      GROUP BY m."testCaseId"
    )
    SELECT t."testCaseId", c."title", t."resultCount", t."failedCount", t."flakyCount", t."avgDurationMs",
      t."lastFailedOn", t."lastFlakyOn", c."flakyScore"
    FROM totals t
    JOIN "TestCase" c ON c."id" = t."testCaseId" AND c."projectId" = ${scope.projectId}
    WHERE CASE ${kind}::text
      WHEN 'failing' THEN t."failedCount" > 0
      WHEN 'flakiest' THEN t."flakyCount" > 0
      ELSE t."avgDurationMs" IS NOT NULL
    END
    ORDER BY
      CASE ${kind}::text WHEN 'failing' THEN t."failedCount" WHEN 'flakiest' THEN t."flakyCount" ELSE t."avgDurationMs" END
        DESC,
      CASE WHEN ${kind}::text = 'flakiest' THEN c."flakyScore" ELSE 0 END DESC,
      c."title" ASC,
      c."id" ASC
    LIMIT ${limit}
  `;
  return rows;
}
