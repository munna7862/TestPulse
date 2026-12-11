import type { PrismaClient } from "./client";

/**
 * Job discovery only: `RUNNING` runs with no activity since `cutoff`, oldest first (uses the
 * `[status, lastActivityAt]` index). Callers lock each run in its own project before changing it.
 */
export async function findStaleRuns(db: PrismaClient, cutoff: Date, take = 50) {
  return await db.testRun.findMany({
    where: {
      status: "RUNNING",
      lastActivityAt: { lt: cutoff },
      project: { deletedAt: null, org: { deletedAt: null } },
    },
    select: { id: true, projectId: true, project: { select: { orgId: true } } },
    orderBy: { lastActivityAt: "asc" },
    take,
  });
}
