import type { PrismaClient } from "./client";

/** System worker discovery only; the attempt rechecks the delivery and its tenant with a scoped client. */
export async function findDueWebhookDeliveries(db: PrismaClient, now: Date, take = 100) {
  const rows = await db.webhookDelivery.findMany({
    where: {
      status: "PENDING",
      nextAttemptAt: { lte: now },
      webhook: { active: true },
      project: { deletedAt: null, org: { deletedAt: null } },
    },
    select: { id: true, attempt: true, projectId: true, project: { select: { orgId: true } } },
    orderBy: [{ nextAttemptAt: "asc" }, { id: "asc" }],
    take,
  });
  return rows.map(({ id, attempt, projectId, project }) => ({
    attempt,
    data: { orgId: project.orgId, projectId, deliveryId: id },
  }));
}
