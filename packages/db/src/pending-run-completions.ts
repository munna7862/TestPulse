import type { PrismaClient } from "./client";

/** Job discovery only. Callers open a scoped client before operating on each run. */
export async function findPendingRunCompletions(db: PrismaClient) {
  return await db.testRun.findMany({
    where: { completionDispatchPending: true, project: { deletedAt: null, org: { deletedAt: null } } },
    select: { id: true, projectId: true, project: { select: { orgId: true } } },
    orderBy: { id: "asc" },
    take: 50,
  });
}
