import type { PrismaClient } from "./client";

/** System worker discovery only; the receiver rechecks the event, the comment and the recipient in tenant scope. */
export async function findPendingAnnotationMentionEvents(db: PrismaClient) {
  const rows = await db.annotationMentionEvent.findMany({
    where: { domainReceivedAt: null, annotation: { project: { deletedAt: null, org: { deletedAt: null } } } },
    select: { id: true, projectId: true, annotation: { select: { project: { select: { orgId: true } } } } },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    take: 50,
  });
  return rows.map(({ id, projectId, annotation }) => ({
    name: "annotation.mentioned" as const,
    data: { eventId: id, orgId: annotation.project.orgId, projectId },
  }));
}
