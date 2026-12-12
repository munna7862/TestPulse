import type { TenantDb } from "./tenant-client";
import type { TenantContext } from "./tenant-scope";

export type MttrWeekRow = {
  /** Monday (UTC) of the week; null on the row that totals the whole window. */
  weekStart: Date | null;
  resolvedCount: number;
  meanResolutionMs: number | null;
  medianResolutionMs: number | null;
  dismissedCount: number;
};

/**
 * Quarantine time to resolution for records closed inside an inclusive UTC day range (P08-S04 task 1), by ISO week
 * of `closedAt` plus one total row. Durations are whole milliseconds (float8, since a month overflows int4). Only RESOLVED records count toward the mean and median; DISMISSED records are
 * counted on their own. The project join repeats the tenant boundary for raw SQL.
 */
export async function readMttrWeeks(
  tx: Pick<TenantDb, "$queryRaw">,
  scope: TenantContext & { projectId: string },
  range: { from: string; to: string },
): Promise<MttrWeekRow[]> {
  return tx.$queryRaw<MttrWeekRow[]>`
    SELECT
      date_trunc('week', q."closedAt")::date AS "weekStart",
      (count(*) FILTER (WHERE q."status" = 'RESOLVED'))::int AS "resolvedCount",
      round(avg(EXTRACT(EPOCH FROM (q."closedAt" - q."createdAt")) * 1000) FILTER (WHERE q."status" = 'RESOLVED'))::float8
        AS "meanResolutionMs",
      round((percentile_cont(0.5) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM (q."closedAt" - q."createdAt")) * 1000)
        FILTER (WHERE q."status" = 'RESOLVED'))::numeric)::float8 AS "medianResolutionMs",
      (count(*) FILTER (WHERE q."status" = 'DISMISSED'))::int AS "dismissedCount"
    FROM "QuarantineRecord" q
    JOIN "Project" p ON p."id" = q."projectId"
    WHERE q."projectId" = ${scope.projectId}
      AND p."orgId" = ${scope.orgId}
      AND p."deletedAt" IS NULL
      AND q."status" IN ('RESOLVED', 'DISMISSED')
      AND q."closedAt" >= ${range.from}::date
      AND q."closedAt" < ${range.to}::date + 1
    GROUP BY GROUPING SETS ((date_trunc('week', q."closedAt")::date), ())
    ORDER BY "weekStart" ASC NULLS LAST
  `;
}
