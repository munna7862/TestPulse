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

/** Recover accepted queue jobs after Redis loss, without replaying completion-domain dispatch. */
export async function findPendingFlakyAnalyses(db: PrismaClient) {
  return await db.testRun.findMany({
    where: {
      flakyAnalysisPending: true,
      status: { in: ["PASSED", "FAILED"] },
      finishedAt: { not: null },
      project: { deletedAt: null, org: { deletedAt: null } },
    },
    select: { id: true, projectId: true, project: { select: { orgId: true } } },
    orderBy: { id: "asc" },
    take: 50,
  });
}
