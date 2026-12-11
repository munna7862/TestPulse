import type { TenantDb } from "./tenant-client";

export type QuarantineMetricTotalsRow = {
  openCount: number;
  escalatedOpenCount: number;
  overdueOpenCount: number;
  resolvedCount: number;
  dismissedCount: number;
  resolvedWithinSlaCount: number;
  resolvedMeanDurationMs: number | null;
  dismissedMeanDurationMs: number | null;
};

/**
 * One pass over a live project's quarantine records. The project join repeats the
 * tenant boundary because raw SQL bypasses the tenant client's model scoping.
 */
export async function readQuarantineMetricTotals(
  tx: Pick<TenantDb, "$queryRaw">,
  scope: { orgId: string; projectId: string },
): Promise<QuarantineMetricTotalsRow> {
  const [row] = await tx.$queryRaw<QuarantineMetricTotalsRow[]>`
    SELECT
      (count(*) FILTER (WHERE q."status" IN ('ACTIVE', 'INVESTIGATING')))::int AS "openCount",
      (count(*) FILTER (WHERE q."status" IN ('ACTIVE', 'INVESTIGATING') AND q."escalatedAt" IS NOT NULL))::int
        AS "escalatedOpenCount",
      (count(*) FILTER (WHERE q."status" IN ('ACTIVE', 'INVESTIGATING') AND q."overdueFlaggedAt" IS NOT NULL))::int
        AS "overdueOpenCount",
      (count(*) FILTER (WHERE q."status" = 'RESOLVED'))::int AS "resolvedCount",
      (count(*) FILTER (WHERE q."status" = 'DISMISSED'))::int AS "dismissedCount",
      (count(*) FILTER (WHERE q."status" = 'RESOLVED' AND q."closedAt" <= q."slaDueAt"))::int
        AS "resolvedWithinSlaCount",
      (avg(EXTRACT(EPOCH FROM (q."closedAt" - q."createdAt")) * 1000)
        FILTER (WHERE q."status" = 'RESOLVED' AND q."closedAt" IS NOT NULL))::float8 AS "resolvedMeanDurationMs",
      (avg(EXTRACT(EPOCH FROM (q."closedAt" - q."createdAt")) * 1000)
        FILTER (WHERE q."status" = 'DISMISSED' AND q."closedAt" IS NOT NULL))::float8 AS "dismissedMeanDurationMs"
    FROM "QuarantineRecord" q
    JOIN "Project" p ON p."id" = q."projectId"
    WHERE q."projectId" = ${scope.projectId}
      AND p."orgId" = ${scope.orgId}
      AND p."deletedAt" IS NULL
  `;
  return {
    openCount: row?.openCount ?? 0,
    escalatedOpenCount: row?.escalatedOpenCount ?? 0,
    overdueOpenCount: row?.overdueOpenCount ?? 0,
    resolvedCount: row?.resolvedCount ?? 0,
    dismissedCount: row?.dismissedCount ?? 0,
    resolvedWithinSlaCount: row?.resolvedWithinSlaCount ?? 0,
    resolvedMeanDurationMs: row?.resolvedMeanDurationMs ?? null,
    dismissedMeanDurationMs: row?.dismissedMeanDurationMs ?? null,
  };
}
