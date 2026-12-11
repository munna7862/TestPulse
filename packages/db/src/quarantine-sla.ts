import type { PrismaClient } from "./client";

export interface DueQuarantineSlaRecord {
  id: string;
  projectId: string;
  orgId: string;
  createdAt: Date;
  slaDueAt: Date;
  warnedAt: Date | null;
  escalatedAt: Date | null;
  overdueFlaggedAt: Date | null;
}

/**
 * System discovery of open quarantines with at least one SLA marker due (80%, 100%, 200% of the span from
 * opening to `slaDueAt`). Callers set markers through a scoped client and recheck every condition there.
 */
export async function findDueQuarantineSlaRecords(db: PrismaClient, now: Date, take = 100) {
  return await db.$queryRaw<DueQuarantineSlaRecord[]>`
    WITH open_records AS (
      SELECT r."id", r."projectId", p."orgId", r."createdAt", r."slaDueAt", r."warnedAt", r."escalatedAt",
             r."overdueFlaggedAt", GREATEST(r."slaDueAt" - r."createdAt", INTERVAL '0') AS span
      FROM "QuarantineRecord" r
      JOIN "Project" p ON p."id" = r."projectId" AND p."deletedAt" IS NULL
      JOIN "Organization" o ON o."id" = p."orgId" AND o."deletedAt" IS NULL
      WHERE r."status" IN ('ACTIVE', 'INVESTIGATING')
        AND (r."warnedAt" IS NULL OR r."escalatedAt" IS NULL OR r."overdueFlaggedAt" IS NULL)
    )
    SELECT "id", "projectId", "orgId", "createdAt", "slaDueAt", "warnedAt", "escalatedAt", "overdueFlaggedAt"
    FROM open_records
    WHERE ("warnedAt" IS NULL AND "createdAt" + span * 0.8 <= ${now})
       OR ("escalatedAt" IS NULL AND "createdAt" + span <= ${now})
       OR ("overdueFlaggedAt" IS NULL AND "createdAt" + span * 2 <= ${now})
    ORDER BY "slaDueAt" ASC, "id" ASC
    LIMIT ${take}
  `;
}

const EVENTS = [
  {
    name: "quarantine.sla_warning",
    pending: { warnedAt: { not: null }, warnedReceivedAt: null },
    order: { warnedAt: "asc" },
    markedAt: (row: Markers) => row.warnedAt,
  },
  {
    name: "quarantine.sla_escalated",
    pending: { escalatedAt: { not: null }, escalatedReceivedAt: null },
    order: { escalatedAt: "asc" },
    markedAt: (row: Markers) => row.escalatedAt,
  },
  {
    name: "quarantine.overdue",
    pending: { overdueFlaggedAt: { not: null }, overdueReceivedAt: null },
    order: { overdueFlaggedAt: "asc" },
    markedAt: (row: Markers) => row.overdueFlaggedAt,
  },
] as const;

type Markers = Pick<DueQuarantineSlaRecord, "warnedAt" | "escalatedAt" | "overdueFlaggedAt">;

/** System discovery of set SLA markers whose domain event has no worker receipt yet, oldest marker first. */
export async function findPendingQuarantineSlaEvents(db: PrismaClient, take = 50) {
  const batches = await Promise.all(
    EVENTS.map(async ({ name, pending, order, markedAt }, rank) => {
      const rows = await db.quarantineRecord.findMany({
        where: { ...pending, project: { deletedAt: null, org: { deletedAt: null } } },
        select: {
          id: true,
          projectId: true,
          warnedAt: true,
          escalatedAt: true,
          overdueFlaggedAt: true,
          project: { select: { orgId: true } },
        },
        orderBy: [order, { id: "asc" }],
        take,
      });
      return rows.map((row) => ({
        name,
        rank,
        at: markedAt(row)?.getTime() ?? 0,
        data: { quarantineId: row.id, orgId: row.project.orgId, projectId: row.projectId },
      }));
    }),
  );
  return batches
    .flat()
    .sort((a, b) => a.at - b.at || a.rank - b.rank || a.data.quarantineId.localeCompare(b.data.quarantineId))
    .slice(0, take)
    .map(({ name, data }) => ({ name, data }));
}
