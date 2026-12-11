import type { PrismaClient } from "./client";

/** System worker discovery only; receipt must recheck event and tenant using a scoped client. */
export async function findPendingQuarantineLifecycleEvents(db: PrismaClient) {
  const rows = await db.quarantineTransition.findMany({
    where: {
      domainReceivedAt: null,
      project: { deletedAt: null, org: { deletedAt: null } },
      OR: [
        { fromStatus: null, toStatus: "ACTIVE" },
        { fromStatus: { in: ["ACTIVE", "INVESTIGATING"] }, toStatus: { in: ["RESOLVED", "DISMISSED"] } },
      ],
    },
    select: {
      id: true,
      toStatus: true,
      projectId: true,
      project: { select: { orgId: true } },
    },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    take: 50,
  });

  return rows.map(({ id, toStatus, projectId, project }) => ({
    name: toStatus === "ACTIVE" ? ("quarantine.created" as const) : ("quarantine.closed" as const),
    data: { eventId: id, orgId: project.orgId, projectId },
  }));
}
