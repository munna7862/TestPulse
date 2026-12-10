import type { PrismaClient } from "./client";

/** Job discovery only. Delivery reopens a project-scoped client before acting. */
export async function findPendingFlakyStateChanges(db: PrismaClient) {
  return await db.flakyStateChange.findMany({
    where: {
      OR: [{ realtimePublishedAt: null }, { domainReceivedAt: null }],
      project: { deletedAt: null, org: { deletedAt: null } },
    },
    select: { id: true, projectId: true, project: { select: { orgId: true } } },
    orderBy: [{ occurredAt: "asc" }, { id: "asc" }],
    take: 50,
  });
}
