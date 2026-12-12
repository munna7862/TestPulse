import type { PrismaClient } from "./client";

/**
 * Job discovery only: live projects in live organizations with their retention setting and plan, by id, for the
 * retention sweep. Callers delete each project's expired data through its own tenant client.
 */
export async function findRetentionProjects(db: PrismaClient, afterId?: string, take = 100) {
  return await db.project.findMany({
    where: { deletedAt: null, org: { deletedAt: null }, ...(afterId ? { id: { gt: afterId } } : {}) },
    select: { id: true, orgId: true, retentionDays: true, org: { select: { planTier: true } } },
    orderBy: { id: "asc" },
    take,
  });
}
